package zcx.datainsight.platform.amoo

/**
 * 协议 §5 的兜底检测：对端 provider 读不到时，**拒跑不抢**。
 *
 * 三个信号由无障碍服务现读；任一读不到交 null —— 读不到不等于"没有占用"，按 [FallbackVerdict.Unknown]
 * 拒绝本轮（与 D-064 的"读不到≠空闲"同一口径）。三命中各自回协议约定的错误码。
 */
data class FallbackSignals(
    val foregroundPkg: String?,
    val amooDraftNonEmpty: Boolean?,
    val foreignOverlay: Boolean?,
)

sealed class FallbackVerdict {
    /** 三个信号都读到且都没命中：可以开跑。 */
    object Clear : FallbackVerdict()

    /** 命中：回对应错误码，本轮拒跑。 */
    data class Blocked(val error: AmooError, val detail: String) : FallbackVerdict()

    /** 有信号读不到：不下结论，本轮拒跑。 */
    object Unknown : FallbackVerdict()
}

object AmooFallback {
    const val SELF_PKG = "zcx.datainsight"
    const val AMOO_PKG = "com.stepos.ailauncher"

    fun evaluate(signals: FallbackSignals?): FallbackVerdict {
        if (signals == null) return FallbackVerdict.Unknown
        val foreground = signals.foregroundPkg ?: return FallbackVerdict.Unknown
        if (foreground != SELF_PKG && foreground != AMOO_PKG) {
            return FallbackVerdict.Blocked(AmooError.DEVICE_BUSY, "前台是 $foreground")
        }
        when (signals.amooDraftNonEmpty) {
            null -> return FallbackVerdict.Unknown
            true -> return FallbackVerdict.Blocked(AmooError.INPUT_BUSY, "AMOO 输入框里有没发出去的草稿")
            false -> Unit
        }
        return when (signals.foreignOverlay) {
            true -> FallbackVerdict.Blocked(AmooError.DEVICE_BUSY, "屏上存在不属于本应用的遮罩")
            false -> FallbackVerdict.Clear
            null -> FallbackVerdict.Unknown
        }
    }
}
