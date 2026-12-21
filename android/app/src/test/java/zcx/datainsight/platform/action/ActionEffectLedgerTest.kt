package zcx.datainsight.platform.action

import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LEDGER_SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val LEDGER_SHA256_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
private const val LEDGER_THREAD_TIMEOUT_MS = 5_000L

private class MemoryActionEffectStore(var text: String = "") : ActionEffectStore {
    var rejectRead = false
    var rejectSave = false

    @Synchronized
    override fun <T> transact(update: (String) -> ActionEffectStoreUpdate<T>): T {
        if (rejectRead) throw IOException("读取失败")
        val result = update(text)
        if (rejectSave) throw IOException("保存失败，旧数据未改动")
        if (result.text != text) text = result.text
        return result.value
    }
}

class ActionEffectLedgerTest {
    private val store = MemoryActionEffectStore()
    private val ledger = ActionEffectLedger(store, clock = { 0L })

    @Test
    fun `先落 STARTED 重复 invocation 拒绝且重启不丢`() {
        val command = command("i-1", "dataset-1")
        val started = ledger.start(command, at = 10L)
        assertEquals(ActionEffectState.STARTED, started.state)
        assertEquals(started, ActionEffectLedger(store).get("i-1"))
        val before = store.text
        assertThrows(DuplicateActionInvocationException::class.java) { ledger.start(command, at = 11L) }
        assertEquals(before, store.text)
    }

    @Test
    fun `同一目标未确认时阻断新写 不同目标可继续`() {
        ledger.start(command("i-1", "dataset-1"), at = 10L)
        assertThrows(ActionTargetBusyException::class.java) { ledger.start(command("i-2", "dataset-1"), at = 11L) }
        ledger.start(command("i-3", "dataset-2"), at = 11L)
        ledger.unknown("i-1", at = 12L, reasonCode = "TIMEOUT")
        assertThrows(ActionTargetBusyException::class.java) { ledger.start(command("i-4", "dataset-1"), at = 13L) }
        ledger.reconcile("i-1", ActionEffectState.NOT_APPLIED, at = 14L, evidence = failureEvidence())
        ledger.start(command("i-5", "dataset-1"), at = 15L)
        assertEquals(2, ledger.unresolved().size)
    }

    @Test
    fun `重启把遗留 STARTED 转 UNKNOWN 不自动重跑`() {
        ledger.start(command("i-1", "dataset-1"), at = 10L)
        val restored = ActionEffectLedger(store, clock = { 20L })
        val recovered = restored.recoverInterrupted()
        assertEquals(listOf("i-1"), recovered.map { it.invocationId })
        assertEquals(ActionEffectState.UNKNOWN, restored.get("i-1")?.state)
        assertEquals(ActionEffectLedger.PROCESS_INTERRUPTED, restored.get("i-1")?.reasonCode)
        assertThrows(ActionTargetBusyException::class.java) { restored.start(command("i-2", "dataset-1"), at = 21L) }
        assertTrue(restored.recoverInterrupted(at = 22L).isEmpty())
    }

    @Test
    fun `重启把 MODEL_CALL 直接收口为未生效并释放目标`() {
        ledger.start(command("m-1", "dataset-1", DataActionVerb.MODEL_CALL, DataActionTargetType.DATASET), at = 10L)
        val restored = ActionEffectLedger(store, clock = { 20L })
        val recovered = restored.recoverInterrupted(at = 21L)
        val receipt = requireNotNull(restored.get("m-1"))
        assertEquals(listOf("m-1"), recovered.map { it.invocationId })
        assertEquals(ActionEffectState.NOT_APPLIED, receipt.state)
        assertEquals(ActionEffectLedger.PROCESS_INTERRUPTED, receipt.reasonCode)
        assertEquals(ActionEffectEvidenceType.FAILURE_OBSERVED, receipt.evidence?.type)
        assertTrue(requireNotNull(receipt.evidence).digest.matches(Regex("[0-9a-f]{64}")))
        assertTrue(restored.unresolved().isEmpty())
        restored.start(command("m-2", "dataset-1", DataActionVerb.MODEL_CALL, DataActionTargetType.DATASET), at = 22L)
    }

    @Test
    fun `升级后存量 UNKNOWN 的 MODEL_CALL 也会被自动收口`() {
        ledger.start(command("m-1", "dataset-1", DataActionVerb.MODEL_CALL, DataActionTargetType.DATASET), at = 10L)
        ledger.unknown("m-1", at = 11L, reasonCode = ActionEffectLedger.PROCESS_INTERRUPTED)
        assertThrows(ActionTargetBusyException::class.java) {
            ledger.start(command("m-2", "dataset-1", DataActionVerb.MODEL_CALL, DataActionTargetType.DATASET), at = 12L)
        }
        val restored = ActionEffectLedger(store, clock = { 20L })
        val recovered = restored.recoverInterrupted(at = 21L)
        val receipt = requireNotNull(restored.get("m-1"))
        assertEquals(listOf("m-1"), recovered.map { it.invocationId })
        assertEquals(ActionEffectState.NOT_APPLIED, receipt.state)
        assertEquals(ActionEffectState.NOT_APPLIED, receipt.reconciliation?.resolution)
        assertEquals(ActionEffectLedger.PROCESS_INTERRUPTED, receipt.reconciliation?.reasonCode)
        assertTrue(restored.unresolved().isEmpty())
        restored.start(command("m-3", "dataset-1", DataActionVerb.MODEL_CALL, DataActionTargetType.DATASET), at = 22L)
    }

    @Test
    fun `数据写动作中断仍转 UNKNOWN 不被自动收口`() {
        listOf(DataActionVerb.IMPORT, DataActionVerb.DELETE, DataActionVerb.EXPORT, DataActionVerb.SHARE).forEach { verb ->
            val isolated = MemoryActionEffectStore()
            ActionEffectLedger(isolated, clock = { 0L })
                .start(command("d-$verb", "dataset-1", verb, DataActionTargetType.DATASET), at = 10L)
            val restored = ActionEffectLedger(isolated, clock = { 20L })
            restored.recoverInterrupted(at = 21L)
            val receipt = requireNotNull(restored.get("d-$verb"))
            assertEquals(verb, receipt.verb)
            assertEquals(ActionEffectState.UNKNOWN, receipt.state)
            assertEquals(ActionEffectLedger.PROCESS_INTERRUPTED, receipt.reasonCode)
            assertThrows(ActionTargetBusyException::class.java) {
                restored.start(command("d2-$verb", "dataset-1", verb, DataActionTargetType.DATASET), at = 22L)
            }
        }
    }

    @Test
    fun `中断自动收口的证据摘要由 invocation 确定性导出`() {
        fun digestFor(invocationId: String): String {
            val isolated = MemoryActionEffectStore()
            ActionEffectLedger(isolated, clock = { 0L })
                .start(command(invocationId, "dataset-1", DataActionVerb.MODEL_CALL, DataActionTargetType.DATASET), at = 10L)
            val restored = ActionEffectLedger(isolated, clock = { 20L })
            restored.recoverInterrupted(at = 21L)
            return requireNotNull(requireNotNull(restored.get(invocationId)).evidence).digest
        }
        assertEquals(digestFor("m-1"), digestFor("m-1"))
        assertNotEquals(digestFor("m-1"), digestFor("m-2"))
    }

    @Test
    fun `Applied 与 NotApplied 是带证据终态 不能反向改结论`() {
        ledger.start(command("i-1", "dataset-1"), at = 10L)
        val applied = ledger.applied("i-1", at = 20L, evidence = evidence())
        assertEquals(ActionEffectState.APPLIED, applied.state)
        assertEquals(20L, applied.finishedAt)
        assertThrows(IllegalArgumentException::class.java) { ledger.notApplied("i-1", at = 21L, evidence = evidence()) }
        ledger.start(command("i-2", "dataset-2"), at = 21L)
        val notApplied = ledger.notApplied("i-2", at = 22L, evidence = failureEvidence())
        assertEquals(ActionEffectState.NOT_APPLIED, notApplied.state)
        assertTrue(ledger.unresolved().isEmpty())
    }

    @Test
    fun `UNKNOWN 只能通过带证据核对收口 非 UNKNOWN 拒绝核对`() {
        ledger.start(command("i-1", "dataset-1"), at = 10L)
        assertThrows(IllegalArgumentException::class.java) { ledger.reconcile("i-1", ActionEffectState.APPLIED, at = 11L, evidence = evidence()) }
        ledger.unknown("i-1", at = 12L, reasonCode = "TIMEOUT")
        val resolved = ledger.reconcile("i-1", ActionEffectState.APPLIED, at = 13L, evidence = evidence())
        assertEquals(ActionEffectState.APPLIED, resolved.state)
        assertEquals(ActionEffectState.APPLIED, resolved.reconciliation?.resolution)
        assertThrows(IllegalArgumentException::class.java) { ledger.reconcile("i-1", ActionEffectState.NOT_APPLIED, at = 14L, evidence = failureEvidence()) }
    }

    @Test
    fun `终态保存失败保留 STARTED 调用方可显式落 UNKNOWN`() {
        ledger.start(command("i-1", "dataset-1"), at = 10L)
        val before = store.text
        store.rejectSave = true
        assertThrows(IOException::class.java) { ledger.applied("i-1", at = 20L, evidence = evidence()) }
        store.rejectSave = false
        assertEquals(before, store.text)
        assertEquals(ActionEffectState.STARTED, ledger.get("i-1")?.state)
        val unknown = ledger.unknown("i-1", at = 21L, reasonCode = "TERMINAL_WRITE_FAILED")
        assertEquals(ActionEffectState.UNKNOWN, unknown.state)
        assertNull(unknown.evidence)
    }

    @Test
    fun `容量只裁最老终态 未确认项不删 旧 invocation 围栏拒绝复用`() {
        val small = ActionEffectLedger(store, capacity = 2, fenceCapacity = 4, clock = { 0L })
        small.start(command("i-1", "dataset-1"), at = 1L)
        small.applied("i-1", at = 2L, evidence = evidence())
        small.start(command("i-2", "dataset-2"), at = 3L)
        small.notApplied("i-2", at = 4L, evidence = failureEvidence())
        small.start(command("i-3", "dataset-3"), at = 5L)
        assertEquals(listOf("i-2", "i-3"), small.history().map { it.invocationId })
        assertThrows(DuplicateActionInvocationException::class.java) { small.start(command("i-1", "dataset-9"), at = 6L) }
        small.applied("i-3", at = 6L, evidence = evidence())
        small.start(command("i-4", "dataset-4"), at = 7L)
        small.notApplied("i-4", at = 8L, evidence = failureEvidence())
        small.start(command("i-5", "dataset-5"), at = 9L)
        small.applied("i-5", at = 10L, evidence = evidence())
        small.start(command("i-6", "dataset-6"), at = 11L)
        small.applied("i-6", at = 12L, evidence = evidence())
        val before = store.text
        assertThrows(ActionEffectCapacityException::class.java) { small.start(command("i-7", "dataset-7"), at = 13L) }
        assertEquals(before, store.text)
        assertEquals(listOf("i-5", "i-6"), small.history().map { it.invocationId })
    }

    @Test
    fun `容量全被未确认项占用时拒绝新增而不是删账`() {
        val small = ActionEffectLedger(store, capacity = 1, clock = { 0L })
        small.start(command("i-1", "dataset-1"), at = 1L)
        val before = store.text
        assertThrows(ActionEffectCapacityException::class.java) { small.start(command("i-2", "dataset-2"), at = 2L) }
        assertEquals(before, store.text)
        small.recoverInterrupted(at = 3L)
        assertThrows(ActionEffectCapacityException::class.java) { small.start(command("i-3", "dataset-3"), at = 4L) }
        assertEquals(listOf("i-1"), small.unresolved().map { it.invocationId })
    }

    @Test
    fun `空白尾随垃圾未知 schema 与重复 invocation 都按损坏处理并保留原字节`() {
        listOf(" ", "{} trailing").forEach { text ->
            store.text = text
            assertThrows(ActionEffectLedgerCorruptException::class.java) { ledger.history() }
            assertEquals(text, store.text)
        }
        store.text = ""
        val receipt = ledger.start(command("i-1", "dataset-1"), at = 1L)
        val duplicate = JSONObject(ActionEffectLedgerCodec.write(ActionEffectLedgerState(1, listOf(receipt, receipt), emptyList())))
        val original = duplicate.toString()
        store.text = original
        assertThrows(ActionEffectLedgerCorruptException::class.java) { ledger.history() }
        assertEquals(original, store.text)
        val unknownSchema = JSONObject(original).put("schemaVersion", 99).toString()
        store.text = unknownSchema
        assertThrows(ActionEffectLedgerCorruptException::class.java) { ledger.history() }
        assertEquals(unknownSchema, store.text)
    }

    @Test(timeout = LEDGER_THREAD_TIMEOUT_MS)
    fun `共享事务存储的并发登记无丢失`() {
        val other = ActionEffectLedger(store, clock = { 0L })
        concurrently(
            { ledger.start(command("i-1", "dataset-1"), at = 1L) },
            { other.start(command("i-2", "dataset-2"), at = 1L) },
        )
        assertEquals(setOf("i-1", "i-2"), ledger.history().map { it.invocationId }.toSet())
        assertFalse(store.text.contains("payload"))
    }

    private fun command(invocationId: String, targetId: String) = DataActionCommand(
        invocationId = invocationId,
        verb = DataActionVerb.EXPORT,
        target = DataActionTarget(DataActionTargetType.FILE, targetId),
        contentDigest = LEDGER_SHA256_A,
        requestedAt = 0L,
    )

    private fun command(
        invocationId: String,
        targetId: String,
        verb: DataActionVerb,
        targetType: DataActionTargetType,
    ) = DataActionCommand(
        invocationId = invocationId,
        verb = verb,
        target = DataActionTarget(targetType, targetId),
        contentDigest = LEDGER_SHA256_A,
        requestedAt = 0L,
    )

    private fun evidence() = ActionEffectEvidence(ActionEffectEvidenceType.FILE_HASH_READBACK, LEDGER_SHA256_B)

    private fun failureEvidence() = ActionEffectEvidence(ActionEffectEvidenceType.FAILURE_OBSERVED, LEDGER_SHA256_B)

    private fun concurrently(first: () -> ActionEffectReceipt, second: () -> ActionEffectReceipt): List<ActionEffectReceipt> {
        val executor = Executors.newFixedThreadPool(2)
        val barrier = CyclicBarrier(2)
        return try {
            val tasks = listOf(first, second).map { work ->
                executor.submit(Callable { barrier.await(LEDGER_THREAD_TIMEOUT_MS, TimeUnit.MILLISECONDS); work() })
            }
            tasks.map { it.get(LEDGER_THREAD_TIMEOUT_MS, TimeUnit.MILLISECONDS) }
        } finally {
            executor.shutdownNow()
        }
    }
}
