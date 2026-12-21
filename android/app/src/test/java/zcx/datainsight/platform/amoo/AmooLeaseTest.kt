package zcx.datainsight.platform.amoo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 协议 §6 的对表用例：两仓各实现一份 `decide`，这组用例逐条一致。 */
class AmooLeaseTest {
    private val di = "zcx.datainsight"
    private val pl = "com.plutrol.relay"

    @Test
    fun `对方空闲或从未持有 ⇒ 自己持有`() {
        val mine = AmooLease.acquire(di, now = 1_000, turnId = "t1")
        assertEquals(LeaseDecision.Mine, AmooLease.decide(mine, AmooLease.released(), now = 1_000))
    }

    @Test
    fun `对方先到且未过期 ⇒ 退让并点名对方`() {
        val mine = AmooLease.acquire(di, now = 2_000, turnId = "t1")
        val peer = AmooLease.acquire(pl, now = 1_500, turnId = "p1")
        assertEquals(LeaseDecision.Yield(pl), AmooLease.decide(mine, peer, now = 2_000))
    }

    @Test
    fun `自己先到 ⇒ 自己持有（对方会在它那边退让）`() {
        val mine = AmooLease.acquire(di, now = 1_000, turnId = "t1")
        val peer = AmooLease.acquire(pl, now = 1_200, turnId = "p1")
        assertEquals(LeaseDecision.Mine, AmooLease.decide(mine, peer, now = 1_200))
    }

    @Test
    fun `对方租约已过期 ⇒ 接手`() {
        val peer = AmooLease.acquire(pl, now = 0, turnId = "p1")
        val now = AmooLease.TTL_MS + 1
        val mine = AmooLease.acquire(di, now = now, turnId = "t1")
        assertFalse(peer.heldAt(now))
        assertEquals(LeaseDecision.Mine, AmooLease.decide(mine, peer, now))
    }

    @Test
    fun `同一毫秒平局 ⇒ 包名字典序小者胜（两边算出同一个结论）`() {
        val a = AmooLease.acquire(pl, now = 5_000, turnId = "p1")
        val b = AmooLease.acquire(di, now = 5_000, turnId = "t1")
        // "com.plutrol.relay" < "zcx.datainsight"
        assertEquals(LeaseDecision.Yield(pl), AmooLease.decide(b, a, now = 5_000))
        assertEquals(LeaseDecision.Mine, AmooLease.decide(a, b, now = 5_000))
    }

    @Test
    fun `对方读不到 ⇒ Unknown，不许当成空闲`() {
        val mine = AmooLease.acquire(di, now = 1_000, turnId = "t1")
        assertEquals(LeaseDecision.Unknown, AmooLease.decide(mine, null, now = 1_000))
    }

    @Test
    fun `续约把到期推后、释放后不再持有`() {
        val lease = AmooLease.acquire(di, now = 0, turnId = "t1")
        val renewed = AmooLease.renew(lease, now = 100_000)
        assertEquals(100_000 + AmooLease.TTL_MS, renewed.expiresAt)
        assertTrue(renewed.heldAt(AmooLease.TTL_MS + 1))
        assertFalse(AmooLease.released().heldAt(0))
    }
}
