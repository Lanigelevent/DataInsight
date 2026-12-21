package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.amoo.AmooFallback
import zcx.datainsight.platform.amoo.AmooLease
import zcx.datainsight.platform.amoo.FallbackSignals
import zcx.datainsight.platform.amoo.Lease

/** D3-D-063 ⑤ 的纯客户端：旗标、长度、让行、兜底、驱动各一条。 */
class AmooScreenLlmClientTest {

    private val message = listOf("user" to "把这份数据总结一下")

    private class FakePort(
        var peer: Lease? = AmooLease.released(),
        var signals: FallbackSignals? = FallbackSignals(AmooFallback.SELF_PKG, false, false),
        var outcome: AmooDriveOutcome = AmooDriveOutcome("答案正文", false),
    ) : AmooScreenPort {
        var drives = 0
        override fun peerLease(): Lease? = peer
        override fun fallbackSignals(): FallbackSignals? = signals
        override fun drive(promptWithMarker: String, marker: String): AmooDriveOutcome {
            drives++
            return outcome
        }
    }

    private fun failure(block: () -> Unit): String {
        try {
            block()
        } catch (e: LlmTransportException) {
            return e.message.orEmpty()
        }
        throw AssertionError("期望失败但没有抛")
    }

    @Test
    fun `实验功能开关关着就大声失败且不驱动`() {
        val port = FakePort()
        val msg = failure { AmooScreenLlmClient(port, flagEnabled = false).chat("amoo", message, 0.0, 0) }
        assertTrue(msg.contains("实验功能开关未启用"))
        assertEquals(0, port.drives)
    }

    @Test
    fun `提示词超过 7600 字不发`() {
        val port = FakePort()
        val long = listOf("user" to "x".repeat(7601))
        val msg = failure { AmooScreenLlmClient(port, flagEnabled = true).chat("amoo", long, 0.0, 0) }
        assertTrue(msg.contains("超过它的长度上限"))
        assertEquals(0, port.drives)
    }

    @Test
    fun `对方先到就让行且不驱动`() {
        val now = System.currentTimeMillis()
        val port = FakePort(peer = Lease("com.plutrol.relay", now - 1_000, now + 60_000, "p1"))
        val msg = failure { AmooScreenLlmClient(port, flagEnabled = true).chat("amoo", message, 0.0, 0) }
        assertTrue(msg.contains("手机正被别的应用使用"))
        assertEquals(0, port.drives)
    }

    @Test
    fun `对方读不到且兜底也读不到就拒跑`() {
        val port = FakePort(peer = null, signals = null)
        val msg = failure { AmooScreenLlmClient(port, flagEnabled = true).chat("amoo", message, 0.0, 0) }
        assertTrue(msg.contains("确认不了别的应用是否正在用 AMOO"))
        assertEquals(0, port.drives)
    }

    @Test
    fun `对方空闲且兜底干净就驱动一次并交回答案`() {
        val port = FakePort(outcome = AmooDriveOutcome("答案正文", truncated = true))
        val result = AmooScreenLlmClient(port, flagEnabled = true).chat("amoo", message, 0.0, 0)
        assertEquals("答案正文", result.text)
        assertEquals("amoo", result.model)
        assertTrue(result.truncated)
        assertEquals(1, port.drives)
    }

    @Test
    fun `兜底命中草稿就拒跑（不覆盖别人写了一半的东西）`() {
        val port = FakePort(peer = null, signals = FallbackSignals(AmooFallback.AMOO_PKG, amooDraftNonEmpty = true, foreignOverlay = false))
        val msg = failure { AmooScreenLlmClient(port, flagEnabled = true).chat("amoo", message, 0.0, 0) }
        assertTrue(msg.contains("草稿"))
        assertEquals(0, port.drives)
    }

    @Test
    fun `驱动失败时不留下本机租约`() {
        val port = object : AmooScreenPort {
            override fun peerLease(): Lease = AmooLease.released()
            override fun fallbackSignals(): FallbackSignals = FallbackSignals(AmooFallback.SELF_PKG, false, false)
            override fun drive(promptWithMarker: String, marker: String): AmooDriveOutcome = throw LlmTransportException("驱动坏了")
        }
        failure { AmooScreenLlmClient(port, flagEnabled = true).chat("amoo", message, 0.0, 0) }
        assertFalse(zcx.datainsight.platform.amoo.AmooLeaseState.snapshot().heldAt(System.currentTimeMillis()))
    }

    @Test
    fun `驱动成功时落一行成功账且让行不落账`() {
        val rows = mutableListOf<Triple<Boolean, Int, String?>>()
        AmooScreenLlmClient(FakePort(), flagEnabled = true) { _, tokens, ok, code, _, _ ->
            rows.add(Triple(ok, tokens, code))
        }.chat("amoo", message, 0.0, 0)
        assertEquals(1, rows.size)
        assertEquals(true, rows.single().first)
        assertTrue("token 估算要为正", rows.single().second > 0)
        assertEquals(null, rows.single().third)

        val now = System.currentTimeMillis()
        val busy = FakePort(peer = Lease("com.plutrol.relay", now - 1_000, now + 60_000, "p1"))
        var busyRows = 0
        failure {
            AmooScreenLlmClient(busy, flagEnabled = true) { _, _, _, _, _, _ -> busyRows++ }
                .chat("amoo", message, 0.0, 0)
        }
        assertEquals("让行不是发起过的调用，不落 usage 行", 0, busyRows)
    }

    @Test
    fun `驱动失败也落一行失败账`() {
        val rows = mutableListOf<Pair<Boolean, String?>>()
        val port = object : AmooScreenPort {
            override fun peerLease(): Lease = AmooLease.released()
            override fun fallbackSignals(): FallbackSignals = FallbackSignals(AmooFallback.SELF_PKG, false, false)
            override fun drive(promptWithMarker: String, marker: String): AmooDriveOutcome = throw LlmTransportException("驱动坏了")
        }
        failure {
            AmooScreenLlmClient(port, flagEnabled = true) { _, _, ok, code, _, _ -> rows.add(ok to code) }
                .chat("amoo", message, 0.0, 0)
        }
        assertEquals("失败也要留下一行（两本账才对得上）", 1, rows.size)
        assertEquals(false, rows.single().first)
        assertTrue(rows.single().second.orEmpty().isNotEmpty())
    }
}
