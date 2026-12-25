package zcx.datainsight.platform.amoo

import java.util.UUID

/**
 * 本机租约的进程内状态（D-064 · `zcx.datainsight.amoo-lease` 的数据源）。
 *
 * provider 每次 query 读 [snapshot]；AMOO 一轮在开始 / 子步骤 / 收尾分别 [acquire] / [renew] / [release]。
 * 崩溃没走到 [release] 也无妨：TTL 到期后 [Lease.heldAt] 为 false，对方按"未持有"接手。
 */
object AmooLeaseState {
    const val HOLDER = "zcx.datainsight"

    private val lock = Any()
    private var lease: Lease = AmooLease.released()

    fun acquire(now: Long, turnId: String = UUID.randomUUID().toString()): Lease = synchronized(lock) {
        lease = AmooLease.acquire(HOLDER, now, turnId)
        lease
    }

    /** 子步骤续约：只推 expiresAt，`since` 与 `turnId` 不动（先到者身份不变）。 */
    fun renew(now: Long): Lease = synchronized(lock) {
        lease = AmooLease.renew(lease, now)
        lease
    }

    /** 长驱动轮询时续约；未持有时不凭空造出一条租约。 */
    fun renewIfHeld(now: Long): Lease = synchronized(lock) {
        if (lease.holder.isNotEmpty()) lease = AmooLease.renew(lease, now)
        lease
    }

    fun release() = synchronized(lock) {
        lease = AmooLease.released()
    }

    fun snapshot(): Lease = synchronized(lock) { lease }
}
