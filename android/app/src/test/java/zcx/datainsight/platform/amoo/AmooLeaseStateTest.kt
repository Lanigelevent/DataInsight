package zcx.datainsight.platform.amoo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** 本机租约状态机：provider 读的就是这份快照；续约不动先到身份。 */
class AmooLeaseStateTest {

    @Before
    fun reset() {
        AmooLeaseState.release()
    }

    @Test
    fun `初始是未持有（provider 仍可读，四列为空）`() {
        val lease = AmooLeaseState.snapshot()
        assertEquals("", lease.holder)
        assertEquals(0L, lease.since)
        assertEquals(0L, lease.expiresAt)
        assertEquals("", lease.turnId)
    }

    @Test
    fun `acquire 写入持有人与 TTL`() {
        val lease = AmooLeaseState.acquire(now = 1_000L, turnId = "t-1")
        assertEquals(AmooLeaseState.HOLDER, lease.holder)
        assertEquals(1_000L, lease.since)
        assertEquals(1_000L + AmooLease.TTL_MS, lease.expiresAt)
        assertEquals("t-1", lease.turnId)
        assertEquals(lease, AmooLeaseState.snapshot())
    }

    @Test
    fun `续约只推 expiresAt，since 与 turnId 不动`() {
        val first = AmooLeaseState.acquire(now = 1_000L, turnId = "t-1")
        val renewed = AmooLeaseState.renew(now = 50_000L)
        assertEquals(first.since, renewed.since)
        assertEquals(first.turnId, renewed.turnId)
        assertEquals(50_000L + AmooLease.TTL_MS, renewed.expiresAt)
    }

    @Test
    fun `renewIfHeld 不凭空造租约，持有时延长 TTL 且身份不变`() {
        val idle = AmooLeaseState.renewIfHeld(now = 1_000L)
        assertEquals("", idle.holder)
        assertFalse(idle.heldAt(1_000L))
        val first = AmooLeaseState.acquire(now = 1_000L, turnId = "t-2")
        val renewed = AmooLeaseState.renewIfHeld(now = 120_000L)
        assertEquals(AmooLeaseState.HOLDER, renewed.holder)
        assertEquals(first.since, renewed.since)
        assertEquals(first.turnId, renewed.turnId)
        assertEquals(120_000L + AmooLease.TTL_MS, renewed.expiresAt)
    }

    @Test
    fun `release 后快照回到未持有，且 TTL 过期即视为不持有`() {
        val held = AmooLeaseState.acquire(now = 1_000L)
        assertTrue(held.heldAt(1_000L))
        assertFalse(held.heldAt(1_000L + AmooLease.TTL_MS))
        AmooLeaseState.release()
        assertFalse(AmooLeaseState.snapshot().heldAt(1_000L))
    }
}
