package zcx.datainsight.platform.amoo

/**
 * AMOO 跨项目互斥租约的裁决（`docs/02-architecture/amoo-lease-protocol.md` v1 · D3-D-064）。纯函数，两仓各实现一份、用例逐条一致。
 *
 * 只交换"忙/闲"四列，不含任何内容。对方读不到（未安装 / 未升级 / 无权限）**不等于**对方空闲——交 [LeaseDecision.Unknown]，
 * 调用方转去做兜底检测（协议 §5），不许当成"可以开跑"。
 */
data class Lease(val holder: String, val since: Long, val expiresAt: Long, val turnId: String = "") {
    fun heldAt(now: Long): Boolean = holder.isNotEmpty() && expiresAt > now
}

sealed class LeaseDecision {
    /** 自己持有，可以开跑。 */
    object Mine : LeaseDecision()

    /** 对方先到：撤销本地租约，本轮回 `DEVICE_BUSY`。 */
    data class Yield(val peer: String) : LeaseDecision()

    /** 对方状态读不到：不下结论，交兜底检测。 */
    object Unknown : LeaseDecision()
}

object AmooLease {
    const val VERSION = 1
    const val TTL_MS = 180_000L

    fun acquire(self: String, now: Long, turnId: String): Lease = Lease(self, now, now + TTL_MS, turnId)

    fun renew(lease: Lease, now: Long): Lease = lease.copy(expiresAt = now + TTL_MS)

    /** 释放 = 本地租约清空（holder 空串）；崩溃没走到这里也无妨，TTL 到期即失效。 */
    fun released(): Lease = Lease("", 0L, 0L)

    /** [peer] 为 null = 对方 provider 读不到。 */
    fun decide(mine: Lease, peer: Lease?, now: Long): LeaseDecision {
        if (peer == null) return LeaseDecision.Unknown
        if (!peer.heldAt(now) || peer.holder == mine.holder) return LeaseDecision.Mine
        val peerFirst = peer.since < mine.since || (peer.since == mine.since && peer.holder < mine.holder)
        return if (peerFirst) LeaseDecision.Yield(peer.holder) else LeaseDecision.Mine
    }
}
