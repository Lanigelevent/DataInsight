package zcx.datainsight.cap.device

import android.content.Context
import android.net.Uri
import android.util.Log
import zcx.datainsight.BuildConfig
import zcx.datainsight.platform.agent.AmooBridgeGate
import zcx.datainsight.platform.agent.AmooGateState
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.amoo.AmooFallback
import zcx.datainsight.platform.amoo.AmooLease
import zcx.datainsight.platform.amoo.AmooLeaseState
import zcx.datainsight.platform.amoo.FallbackVerdict
import zcx.datainsight.platform.amoo.Lease
import zcx.datainsight.platform.amoo.LeaseDecision
import java.io.File
import androidx.core.net.toUri

/** 一次租约现读：readable=false 时 lease 为 null，error 写第一行原因（不含任何内容）。 */
data class LeaseRead(val readable: Boolean, val lease: Lease?, val error: String?)

/**
 * 5.3 AMOO 桥接的**现场身份**探针（CY ①）：在应用自己的权限下现读两端 provider 与闸态，
 * 压成一行 `[amoo-lease] v1 ...` 落 logcat，供设备回归现取。
 *
 * 纪律：
 *  - 旗标关 ⇒ **零设备动作**（不查任何 provider），只回 BLOCKED（CY ②）；
 *  - 只读：不 acquire 真租约、不写设置、不动 Plutrol 的租约；
 *  - 行里只有四列与闸态，不含提示词/回答/用户内容。
 */
object AmooBridgeProbe {
    const val TAG = "DataInsight"
    const val PREFIX = "[amoo-lease] v1"
    const val PEER_AUTHORITY = "com.plutrol.relay.amoo-lease"

    data class Reading(
        val gate: AmooGateState,
        val a11yOn: Boolean,
        val switchOn: Boolean,
        val self: LeaseRead,
        val peer: LeaseRead,
        val decision: LeaseDecision?,
        val fallback: FallbackVerdict?,
    ) {
        fun line(): String {
            val fallbackText = when (val f = fallback) {
                null -> "-"
                is FallbackVerdict.Clear -> "CLEAR"
                is FallbackVerdict.Blocked -> "BLOCKED:" + f.error.code
                FallbackVerdict.Unknown -> "UNKNOWN"
            }
            val decisionText = when (val d = decision) {
                null -> "-"
                LeaseDecision.Mine -> "MINE"
                is LeaseDecision.Yield -> "YIELD:" + d.peer
                LeaseDecision.Unknown -> "UNKNOWN"
            }
            return "$PREFIX gate=${gate.name} a11y=${if (a11yOn) "on" else "off"} switch=${if (switchOn) "on" else "off"} " +
                "self=${describe(self)} peer=${describe(peer)} decision=$decisionText fallback=$fallbackText"
        }
    }

    private fun describe(read: LeaseRead): String = when {
        !read.readable -> "unreadable:" + oneLine(read.error)
        read.lease == null || read.lease.holder.isEmpty() -> "idle"
        else -> "held:" + read.lease.holder + "@" + read.lease.expiresAt
    }

    private fun oneLine(text: String?): String =
        (text ?: "unknown").replace('\n', ' ').replace('\r', ' ').take(120)

    fun read(context: Context, authority: String): LeaseRead = try {
        val cursor = context.contentResolver.query("content://$authority".toUri(), COLUMNS, null, null, null)
        cursor.use { c ->
            if (c == null) {
                LeaseRead(false, null, "cursor=null")
            } else if (!c.moveToFirst()) {
                LeaseRead(true, AmooLease.released(), null)
            } else {
                LeaseRead(
                    true,
                    Lease(
                        holder = c.getString(c.getColumnIndexOrThrow("holder")).orEmpty(),
                        since = c.getLong(c.getColumnIndexOrThrow("since")),
                        expiresAt = c.getLong(c.getColumnIndexOrThrow("expiresAt")),
                        turnId = c.getString(c.getColumnIndexOrThrow("turnId")).orEmpty(),
                    ),
                    null,
                )
            }
        }
    } catch (e: Exception) {
        LeaseRead(false, null, e.javaClass.simpleName + ": " + e.message)
    }

    /**
     * 现读一次。旗标关时提前返回且**不做任何查询**；旗标开时只读两端 provider，
     * 用一次性的合成租约（不落状态）跑协议判定；对方读不到才去问兜底信号。
     */
    fun probe(context: Context, flagEnabled: Boolean, switchOn: Boolean): Reading {
        val a11yOn = DeviceReadiness.accessibilityOn(context)
        val gate = AmooBridgeGate.evaluate(
            flagEnabled = flagEnabled,
            installed = DeviceReadiness.amooInstalled(context),
            accessibilityOn = a11yOn,
            switchOn = switchOn,
        )
        if (!flagEnabled) {
            return Reading(gate.state, a11yOn, switchOn, LeaseRead(false, null, "not-run"), LeaseRead(false, null, "not-run"), null, null)
        }
        val self = read(context, AmooLeaseProvider.AUTHORITY)
        val peer = read(context, PEER_AUTHORITY)
        val now = System.currentTimeMillis()
        val decision = AmooLease.decide(AmooLease.acquire(AmooLeaseState.HOLDER, now, "probe"), peer.lease, now)
        val fallback = if (decision == LeaseDecision.Unknown) {
            AmooFallback.evaluate(ScreenDigestService.instance?.readSignals())
        } else {
            null
        }
        return Reading(gate.state, a11yOn, switchOn, self, peer, decision, fallback)
    }

    /** 启动时落一行；旗标关直接不进入（不产生设备侧动作，也不刷日志）。 */
    fun logOnce(context: Context) {
        if (!BuildConfig.AMOO_BRIDGE_ENABLED) return
        val switchOn = runCatching {
            FilePrefsStore(File(context.filesDir, "agent/prefs")).get(ModelSources.KEY_AMOO, "") == "on"
        }.getOrDefault(false)
        val line = probe(context, BuildConfig.AMOO_BRIDGE_ENABLED, switchOn).line()
        Log.i(TAG, line)
    }

    private val COLUMNS = arrayOf("holder", "since", "expiresAt", "turnId")
}
