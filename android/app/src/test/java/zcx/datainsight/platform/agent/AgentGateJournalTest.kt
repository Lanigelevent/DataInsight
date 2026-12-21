package zcx.datainsight.platform.agent

import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BEFORE_DEADLINE = 39_999L
private const val AFTER_DEADLINE = 41_000L
private const val RECEIVED_AT = 1L
private const val STARTED_AT = 2L
private const val FINISHED_AT = 3L
private const val FINGERPRINT_LENGTH = 16
private const val TWO_WORKERS = 2
private const val THREAD_TIMEOUT_MS = 5_000L

private class GateFixture {
    var now = 0L
    fun gate(registry: Map<String, ActionTier> = AgentActionGate.DEFAULT_REGISTRY) = AgentActionGate(registry, { now })
}

private fun AgentActionGate.userRequest(action: String, summary: String = "动作摘要", runId: String = "run") =
    request(action, summary, GateSource(runId, true))

private fun token(outcome: GateOutcome?): ActionAuthorization = (outcome as GateOutcome.Allowed).token

/** 同时竞争同一把闸门锁，不用 sleep、不依赖调度顺序。 */
private fun <T> concurrently(first: () -> T, second: () -> T): List<T> {
    val executor = Executors.newFixedThreadPool(TWO_WORKERS)
    val barrier = CyclicBarrier(TWO_WORKERS)
    return try {
        val tasks = listOf(first, second).map { work ->
            executor.submit(Callable { barrier.await(THREAD_TIMEOUT_MS, TimeUnit.MILLISECONDS); work() })
        }
        tasks.map { it.get(THREAD_TIMEOUT_MS, TimeUnit.MILLISECONDS) }
    } finally {
        executor.shutdownNow()
    }
}

private class MemoryJournalStore(var text: String = "") : JournalStore {
    var rejectSave = false
    var rejectLoad = false
    var saves = 0

    override fun load(): String {
        if (rejectLoad) throw IOException("读取失败")
        return text
    }

    override fun save(text: String) {
        if (rejectSave) throw IOException("原子替换失败，旧数据未改动")
        this.text = text
        saves++
    }
}

private fun legacyEntry(runId: String = "r1", state: String = "RECEIVED", at: Long = RECEIVED_AT): JSONObject = JSONObject()
    .put("runId", runId).put("action", "model.send.openai").put("tier", "CONFIRM")
    .put("state", state).put("at", at).put("device", "fingerprint")

/** 原有六项覆盖随 token/来源/完成历史 API 调整，不再把 Allowed 当可直接重复执行的单例。 */
class AgentGateJournalTest {
    private val fixture = GateFixture()

    @Test
    fun `SAFE 直接放行且仍要消费 token 未登记一律拒绝`() {
        val gate = fixture.gate()
        val permit = token(gate.request("dataset.read", "读数据").second)
        assertTrue(permit.consume("dataset.read", permit.runId))
        assertFalse(permit.consume("dataset.read", permit.runId))
        assertTrue(gate.request("device.shell", "执行命令").second is GateOutcome.Denied)
    }

    @Test
    fun `CONFIRM 放行拒绝超时三种结论`() {
        val gate = fixture.gate()
        val approved = gate.userRequest("model.send.openai").first
        assertNull(gate.poll(approved))
        assertTrue(gate.resolve(approved, true))
        assertTrue(token(gate.poll(approved)).consume("model.send.openai", "run"))
        val denied = gate.userRequest("dataset.delete").first
        assertTrue(gate.resolve(denied, false))
        assertTrue(gate.poll(denied) is GateOutcome.Denied)
        val timedOut = gate.userRequest("model.send.amoo").first
        fixture.now = AgentActionGate.TIMEOUT_MS
        assertTrue((gate.poll(timedOut) as GateOutcome.Denied).reason.contains("40 秒"))
    }

    @Test
    fun `通知拒绝先到 UI 批准后到不覆盖 多条排队只展示队首`() {
        val gate = fixture.gate()
        val first = gate.userRequest("report.share").first
        val second = gate.userRequest("model.send.studio").first
        assertEquals(first, gate.head?.id)
        assertTrue(gate.resolve(first, false))
        assertFalse(gate.resolve(first, true))
        assertTrue(gate.poll(first) is GateOutcome.Denied)
        assertEquals(second, gate.head?.id)
    }

    @Test
    fun `审计行不含摘要参数或未登记动作携带的 PII`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.openai", "发送 手机号 13800000000 的表").first
        gate.resolve(id, true)
        gate.poll(id)
        assertTrue(gate.audit.single().contains("model.send.openai\tCONFIRM\t放行"))
        gate.request("手机号13800000000", "正文")
        assertTrue(gate.audit.none { it.contains("13800000000") || it.contains("手机号") || it.contains("正文") })
    }

    @Test
    fun `收下开始完成后活任务移出而历史保留 进程重建只报未收尾任务`() {
        val store = MemoryJournalStore()
        val fingerprint = ExecJournal.fingerprint("android-id-x")
        val journal = ExecJournal(store, fingerprint)
        journal.received("r1", "model.send.openai", ActionTier.CONFIRM, RECEIVED_AT, userTriggered = true)
        journal.started("r1", STARTED_AT)
        journal.received("r2", "report.deterministic", ActionTier.SAFE, FINISHED_AT)
        journal.completed("r2", FINISHED_AT)
        val restored = ExecJournal(store, fingerprint)
        assertEquals(listOf("r1"), restored.unfinished().map { it.runId })
        assertEquals(ExecState.STARTED, restored.unfinished().single().state)
        assertEquals(TWO_WORKERS, restored.history().size)
        assertEquals(FINGERPRINT_LENGTH, fingerprint?.length)
    }

    @Test
    fun `SAFE 的结果只交付一次不可从 poll 重取`() {
        val gate = fixture.gate()
        val (id, outcome) = gate.request("report.deterministic", "确定性报告")
        assertTrue(outcome is GateOutcome.Allowed)
        assertNull(gate.poll(id))
        assertFalse(gate.resolve(id, true))
    }
}

class GateDeadlineTest {
    private val fixture = GateFixture()

    @Test
    fun `41 秒点击批准直接拒绝`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.openai").first
        fixture.now = AFTER_DEADLINE
        assertFalse(gate.resolve(id, true))
        assertTrue(gate.poll(id) is GateOutcome.Denied)
        assertNull(gate.poll(id))
    }

    @Test
    fun `恰好 40 秒点击批准拒绝`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.studio").first
        fixture.now = AgentActionGate.TIMEOUT_MS
        assertFalse(gate.resolve(id, true))
        assertTrue(gate.poll(id) is GateOutcome.Denied)
    }

    @Test
    fun `截止前批准但 41 秒才 poll 仍拒绝`() {
        val gate = fixture.gate()
        val id = gate.userRequest("report.share").first
        fixture.now = BEFORE_DEADLINE
        assertTrue(gate.resolve(id, true))
        fixture.now = AFTER_DEADLINE
        assertTrue(gate.poll(id) is GateOutcome.Denied)
    }

    @Test
    fun `截止前批准并取走 token 但到截止才执行消费拒绝`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.openai").first
        fixture.now = BEFORE_DEADLINE
        gate.resolve(id, true)
        val permit = token(gate.poll(id))
        fixture.now = AgentActionGate.TIMEOUT_MS
        assertFalse(permit.consume("model.send.openai", "run"))
        assertFalse(permit.consume("model.send.openai", "run"))
    }

    @Test
    fun `单调时钟回退不能延长授权`() {
        fixture.now = STARTED_AT
        val gate = fixture.gate()
        val id = gate.userRequest("dataset.delete").first
        fixture.now = RECEIVED_AT
        assertFalse(gate.resolve(id, true))
        assertTrue(gate.poll(id) is GateOutcome.Denied)
    }
}

class GateSourceSessionTest {
    private val fixture = GateFixture()

    @Test
    fun `模型外发和 AMOO 无本轮用户来源不能排队`() {
        val gate = fixture.gate()
        listOf("model.send.openai", "model.send.studio", "model.send.amoo").forEach { action ->
            assertTrue(gate.request(action, "发送").second is GateOutcome.Denied)
            assertTrue(gate.request(action, "发送", GateSource("run", false)).second is GateOutcome.Denied)
            assertTrue(gate.request(action, "发送", GateSource("", true)).second is GateOutcome.Denied)
        }
        assertNull(gate.head)
    }

    @Test
    fun `误把模型登记成 SAFE 也不得自动外发`() {
        val gate = fixture.gate(mapOf("model.send.amoo" to ActionTier.SAFE))
        assertTrue(gate.request("model.send.amoo", "发送").second is GateOutcome.Denied)
        assertTrue(gate.userRequest("model.send.amoo").second is GateOutcome.Denied)
    }

    @Test
    fun `DEEP 不因用户发起而自动放行`() {
        val gate = fixture.gate(mapOf("registered.deep" to ActionTier.DEEP))
        val (id, outcome) = gate.userRequest("registered.deep")
        assertNull(outcome)
        assertNull(gate.poll(id))
        assertEquals(ActionTier.DEEP, gate.head?.tier)
        gate.resolve(id, false)
        assertTrue(gate.poll(id) is GateOutcome.Denied)
    }

    @Test
    fun `实例重启 id 不复用 旧通知不影响新 run`() {
        val oldGate = fixture.gate()
        val oldId = oldGate.userRequest("model.send.openai", runId = "old-run").first
        val newGate = fixture.gate()
        val newId = newGate.userRequest("model.send.openai", runId = "new-run").first
        assertNotEquals(oldId, newId)
        assertFalse(newGate.resolve(oldId, true))
        assertNull(newGate.poll(oldId))
        assertFalse(newGate.cancel(oldId))
        assertNull(newGate.poll(newId))
        assertEquals("new-run", newGate.head?.source?.runId)
        assertTrue(newGate.resolve(newId, false))
        assertTrue(newGate.poll(newId) is GateOutcome.Denied)
    }

    @Test
    fun `旧 run 超时通知不能批准同实例的新 run`() {
        val gate = fixture.gate()
        val oldId = gate.userRequest("report.share", runId = "old-run").first
        fixture.now = AFTER_DEADLINE
        val newId = gate.userRequest("report.share", runId = "new-run").first
        assertFalse(gate.resolve(oldId, true))
        assertTrue(gate.poll(oldId) is GateOutcome.Denied)
        assertNull(gate.poll(newId))
        assertEquals(newId, gate.head?.id)
    }
}

class GateTokenCancellationTest {
    private val fixture = GateFixture()

    @Test
    fun `通知批准先到 UI 拒绝后到 保留第一决定且 token 只消费一次`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.openai").first
        assertTrue(gate.resolve(id, true))
        assertFalse(gate.resolve(id, false))
        val permit = token(gate.poll(id))
        assertNull(gate.poll(id))
        assertFalse(gate.resolve(id, true))
        assertTrue(permit.consume("model.send.openai", "run"))
        assertFalse(permit.consume("model.send.openai", "run"))
    }

    @Test
    fun `token 绑定 action runId 与来源`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.studio", runId = "r1").first
        gate.resolve(id, true)
        val permit = token(gate.poll(id))
        assertEquals("model.send.studio", permit.action)
        assertEquals("r1", permit.runId)
        assertEquals(GateSource("r1", true), permit.source)
        assertFalse(permit.consume("model.send.openai", "r1"))
        assertFalse(permit.consume("model.send.studio", "r2"))
        assertTrue(permit.consume("model.send.studio", "r1"))
    }

    @Test
    fun `待确认取消后迟到批准拒绝并清理队首`() {
        val gate = fixture.gate()
        val id = gate.userRequest("dataset.delete").first
        assertTrue(gate.cancel(id))
        assertFalse(gate.resolve(id, true))
        assertNull(gate.poll(id))
        assertNull(gate.head)
        assertFalse(gate.cancel(id))
    }

    @Test
    fun `批准后取消不可取 token`() {
        val gate = fixture.gate()
        val id = gate.userRequest("report.share").first
        gate.resolve(id, true)
        assertTrue(gate.cancel(id))
        assertNull(gate.poll(id))
        assertFalse(gate.resolve(id, true))
    }

    @Test
    fun `已取走未消费的 token 取消后不可执行`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.openai").first
        gate.resolve(id, true)
        val permit = token(gate.poll(id))
        assertTrue(gate.cancel(id))
        assertFalse(permit.consume("model.send.openai", "run"))
        assertFalse(gate.cancel(id))
    }

    @Test
    fun `SAFE token 同样可以取消`() {
        val gate = fixture.gate()
        val (id, outcome) = gate.request("dataset.read", "读数据")
        val permit = token(outcome)
        assertTrue(gate.cancel(id))
        assertFalse(permit.consume("dataset.read", permit.runId))
    }

    @Test
    fun `AMOO token 不能代替外部跨 app 租约检验`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.amoo", runId = "r1").first
        gate.resolve(id, true)
        val permit = token(gate.poll(id))
        assertFalse(permit.consume("model.send.amoo", "r1"))
        assertFalse(permit.consume("model.send.amoo", "r1", AmooLeaseCheck { false }))
        assertTrue(permit.consume("model.send.amoo", "r1", AmooLeaseCheck { it == "r1" }))
        assertFalse(permit.consume("model.send.amoo", "r1", AmooLeaseCheck { true }))
    }

    @Test
    fun `外部租约检验期间到截止不能消费授权`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.amoo").first
        gate.resolve(id, true)
        val permit = token(gate.poll(id))
        val lease = AmooLeaseCheck { fixture.now = AgentActionGate.TIMEOUT_MS; true }
        assertFalse(permit.consume("model.send.amoo", "run", lease))
        assertFalse(permit.consume("model.send.amoo", "run", AmooLeaseCheck { true }))
    }

    @Test
    fun `租约回调重入取消不能继续消费已撤销的授权`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.amoo").first
        gate.resolve(id, true)
        val permit = token(gate.poll(id))
        val lease = AmooLeaseCheck { gate.cancel(id); true }
        assertFalse(permit.consume("model.send.amoo", "run", lease))
        assertFalse(permit.consume("model.send.amoo", "run", AmooLeaseCheck { true }))
    }
}

class GateConcurrencyTest {
    private val fixture = GateFixture()

    @Test(timeout = THREAD_TIMEOUT_MS)
    fun `UI 和通知同时 resolve 仅一个决定获准`() {
        val gate = fixture.gate()
        val id = gate.userRequest("report.share").first
        val accepted = concurrently({ gate.resolve(id, true) }, { gate.resolve(id, false) })
        assertEquals(1, accepted.count { it })
        val outcome = gate.poll(id)
        if (accepted.first()) assertTrue(outcome is GateOutcome.Allowed) else assertTrue(outcome is GateOutcome.Denied)
        assertNull(gate.poll(id))
        assertEquals(1, gate.audit.size)
    }

    @Test(timeout = THREAD_TIMEOUT_MS)
    fun `并发 poll 只交付一个结果`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.openai").first
        gate.resolve(id, true)
        val outcomes = concurrently({ gate.poll(id) }, { gate.poll(id) })
        assertEquals(1, outcomes.count { it is GateOutcome.Allowed })
        assertEquals(1, outcomes.count { it == null })
        assertEquals(1, gate.audit.size)
    }

    @Test(timeout = THREAD_TIMEOUT_MS)
    fun `并发双 consume 仅一次授权`() {
        val gate = fixture.gate()
        val id = gate.userRequest("model.send.studio").first
        gate.resolve(id, true)
        val permit = token(gate.poll(id))
        val consumed = concurrently(
            { permit.consume("model.send.studio", "run") }, { permit.consume("model.send.studio", "run") },
        )
        assertEquals(1, consumed.count { it })
        assertFalse(permit.consume("model.send.studio", "run"))
    }
}

class JournalLifecycleTest {
    private val store = MemoryJournalStore()
    private val journal = ExecJournal(store, null)

    @Test
    fun `started 保留 receivedAt 两个时刻独立持久化`() {
        journal.received("r1", "model.send.openai", ActionTier.CONFIRM, RECEIVED_AT, userTriggered = true)
        journal.started("r1", STARTED_AT)
        journal.started("r1", FINISHED_AT)
        val entry = ExecJournal(store, null).unfinished().single()
        assertEquals(RECEIVED_AT, entry.receivedAt)
        assertEquals(STARTED_AT, entry.startedAt)
        assertNull(entry.finishedAt)
        assertEquals(true, entry.userTriggered)
    }

    @Test
    fun `completed 留历史结果来源和时刻且不能被复活或改结论`() {
        journal.received("r1", "model.send.openai", ActionTier.CONFIRM, RECEIVED_AT, userTriggered = true)
        journal.started("r1", STARTED_AT)
        journal.completed("r1", FINISHED_AT, ExecResult.FAILED)
        journal.completed("r1", FINISHED_AT, ExecResult.SUCCEEDED)
        journal.started("r1", FINISHED_AT)
        assertTrue(journal.unfinished().isEmpty())
        val entry = journal.history().single()
        assertEquals(ExecState.COMPLETED, entry.state)
        assertEquals(ExecResult.FAILED, entry.result)
        assertEquals(RECEIVED_AT, entry.receivedAt)
        assertEquals(STARTED_AT, entry.startedAt)
        assertEquals(FINISHED_AT, entry.finishedAt)
        assertEquals(true, entry.userTriggered)
    }

    @Test
    fun `重复 received 不能覆盖原来源和已开始时刻`() {
        journal.received("r1", "model.send.openai", ActionTier.CONFIRM, RECEIVED_AT, userTriggered = true)
        journal.started("r1", STARTED_AT)
        val original = store.text
        assertThrows(IllegalStateException::class.java) {
            journal.received("r1", "dataset.read", ActionTier.SAFE, FINISHED_AT)
        }
        assertEquals(original, store.text)
    }

    @Test
    fun `旧 STARTED 账保留开始时刻但不伪造已丢失的 receivedAt 和用户来源`() {
        store.text = JSONArray().put(legacyEntry(state = "STARTED", at = STARTED_AT)).toString()
        val entry = journal.unfinished().single()
        assertNull(entry.receivedAt)
        assertEquals(STARTED_AT, entry.startedAt)
        assertNull(entry.userTriggered)
        journal.completed("r1", FINISHED_AT, ExecResult.CANCELLED)
        assertNull(journal.history().single().receivedAt)
        assertEquals(ExecResult.CANCELLED, journal.history().single().result)
    }

    @Test
    fun `androidId 缺失明确未知并在账本写入 null 不编默认指纹`() {
        assertNull(ExecJournal.fingerprint(null))
        assertNull(ExecJournal.fingerprint(""))
        assertNull(ExecJournal.fingerprint(" "))
        journal.received("r1", "dataset.read", ActionTier.SAFE, RECEIVED_AT)
        assertNull(journal.history().single().device)
        assertTrue(JSONArray(store.text).getJSONObject(0).isNull("device"))
    }

    @Test
    fun `账本拒绝把未登记参数当动作记录`() {
        assertThrows(IllegalArgumentException::class.java) {
            journal.received("r1", "正文手机号13800000000", ActionTier.SAFE, RECEIVED_AT)
        }
        assertEquals("", store.text)
    }
}

class JournalCorruptionTest {
    private val store = MemoryJournalStore()
    private val journal = ExecJournal(store, null)

    @Test
    fun `整账损坏显式报错且 received started completed 都保留原字符串`() {
        val original = "{坏账正文13800000000"
        store.text = original
        assertThrows(CorruptJournalException::class.java) { journal.unfinished() }
        assertThrows(CorruptJournalException::class.java) {
            journal.received("r2", "dataset.read", ActionTier.SAFE, RECEIVED_AT)
        }
        assertThrows(CorruptJournalException::class.java) { journal.started("r1", STARTED_AT) }
        val failure = assertThrows(CorruptJournalException::class.java) { journal.completed("r1", FINISHED_AT) }
        assertFalse(failure.message.orEmpty().contains("13800000000"))
        assertNull(failure.cause)
        assertEquals(original, store.text)
        assertEquals(0, store.saves)
    }

    @Test
    fun `一行未知 state 不得把其他有效行一并读空或覆盖`() {
        val original = JSONArray().put(legacyEntry()).put(legacyEntry("r2", "FUTURE_STATE")).toString()
        store.text = original
        assertThrows(CorruptJournalException::class.java) { journal.history() }
        assertThrows(CorruptJournalException::class.java) { journal.completed("r1", FINISHED_AT) }
        assertEquals(original, store.text)
        assertEquals(0, store.saves)
    }

    @Test
    fun `仅不存在的空串是空账 空白串和尾随垃圾不是空账`() {
        assertTrue(journal.history().isEmpty())
        listOf(" ", "[] trailing", "{}").forEach { text ->
            store.text = text
            assertThrows(CorruptJournalException::class.java) { journal.history() }
            assertEquals(text, store.text)
        }
    }

    @Test
    fun `错误时间类型与重复 runId 明确损坏而非强转或丢行`() {
        val wrongTime = legacyEntry().put("at", "1")
        val duplicates = JSONArray().put(legacyEntry()).put(legacyEntry())
        listOf(JSONArray().put(wrongTime).toString(), duplicates.toString()).forEach { text ->
            store.text = text
            assertThrows(CorruptJournalException::class.java) { journal.unfinished() }
            assertEquals(text, store.text)
        }
    }

    @Test
    fun `保存失败保留完整旧数据 不产生半条开始或完成行`() {
        journal.received("r1", "model.send.openai", ActionTier.CONFIRM, RECEIVED_AT, userTriggered = true)
        val original = store.text
        store.rejectSave = true
        assertThrows(IOException::class.java) { journal.started("r1", STARTED_AT) }
        assertThrows(IOException::class.java) { journal.completed("r1", FINISHED_AT) }
        assertThrows(IOException::class.java) {
            journal.received("r2", "dataset.read", ActionTier.SAFE, FINISHED_AT)
        }
        assertEquals(original, store.text)
        assertEquals(ExecState.RECEIVED, journal.unfinished().single().state)
    }

    @Test
    fun `读取 IO 失败向上传播不假装空账`() {
        store.rejectLoad = true
        assertThrows(IOException::class.java) { journal.history() }
        assertThrows(IOException::class.java) {
            journal.received("r1", "dataset.read", ActionTier.SAFE, RECEIVED_AT)
        }
        assertEquals(0, store.saves)
    }
}

class JournalCapacityTest {
    private val store = MemoryJournalStore()
    private val journal = ExecJournal(store, null)

    @Test
    fun `第 65 条 fail closed 点名且已有 64 个活任务不被淘汰`() {
        repeat(ExecJournal.CAP) { index ->
            journal.received("r$index", "dataset.read", ActionTier.SAFE, index.toLong())
        }
        val original = store.text
        val failure = assertThrows(JournalCapacityException::class.java) {
            journal.received("overflow-run", "dataset.read", ActionTier.SAFE, FINISHED_AT)
        }
        assertEquals("overflow-run", failure.rejectedRunId)
        assertTrue(failure.message.orEmpty().contains("overflow-run"))
        assertEquals(ExecJournal.CAP, failure.activeRunIds.size)
        assertEquals(original, store.text)
        assertEquals((0 until ExecJournal.CAP).map { "r$it" }, journal.unfinished().map { it.runId })
    }

    @Test
    fun `已存在 65 条旧账全部可读 拒绝新条但允许旧任务完成`() {
        val old = JSONArray()
        repeat(ExecJournal.CAP + 1) { old.put(legacyEntry("r$it")) }
        store.text = old.toString()
        val original = store.text
        assertEquals(ExecJournal.CAP + 1, journal.unfinished().size)
        assertThrows(JournalCapacityException::class.java) {
            journal.received("new-run", "dataset.read", ActionTier.SAFE, RECEIVED_AT)
        }
        assertEquals(original, store.text)
        journal.started("r0", STARTED_AT)
        journal.completed("r0", FINISHED_AT)
        assertEquals(ExecJournal.CAP, journal.unfinished().size)
        assertEquals(ExecJournal.CAP + 1, journal.history().size)
    }

    @Test
    fun `完成历史也占容量 满账不能偷偷抹来源换位置`() {
        val small = ExecJournal(store, null, cap = 1)
        small.received("r1", "dataset.read", ActionTier.SAFE, RECEIVED_AT)
        small.completed("r1", FINISHED_AT)
        val original = store.text
        assertThrows(JournalCapacityException::class.java) {
            small.received("r2", "dataset.read", ActionTier.SAFE, FINISHED_AT)
        }
        assertEquals(original, store.text)
        assertEquals("r1", small.history().single().runId)
        assertTrue(small.unfinished().isEmpty())
    }

    @Test(timeout = THREAD_TIMEOUT_MS)
    fun `共享同一存储的并发登记无丢失`() {
        val other = ExecJournal(store, null)
        concurrently(
            { journal.received("r1", "dataset.read", ActionTier.SAFE, RECEIVED_AT) },
            { other.received("r2", "dataset.read", ActionTier.SAFE, STARTED_AT) },
        )
        assertEquals(setOf("r1", "r2"), journal.unfinished().map { it.runId }.toSet())
    }
}
