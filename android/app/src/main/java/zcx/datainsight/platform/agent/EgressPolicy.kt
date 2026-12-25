package zcx.datainsight.platform.agent

/**
 * 外发同意降级闸（上游请求②「brief 增不发样本行选项」答复前的硬边界，契约 §7②）。
 *
 * 上游 `buildDatasetBrief` 现无条件 push 样本段（DatasetBrief.kt:716-741），没有「不发样本行」开关。
 * 因此「外发同意关闭」且「brief 仍带样本行」且「上游不能抑制样本」三者同时成立时**不许发请求**——
 * 宁可这条通道不可用，也不把用户明确拒绝外发的样本行悄悄送出去。同意开着、或 brief 本就不带样本、
 * 或上游已能抑制，三者任一成立才放行。
 */
object EgressPolicy {
    fun maySend(consentGranted: Boolean, briefHasSampleRows: Boolean, upstreamCanSuppressSamples: Boolean): Boolean =
        consentGranted || !briefHasSampleRows || upstreamCanSuppressSamples

    /** 需要用户同意的出站通道：本机（LOCAL）与确定性路径不出站；远端 API / Studio / AMOO 都要先过同意闸。 */
    fun egressChannel(plan: ChannelPlan): Channel? = when (plan) {
        is ChannelPlan.Deterministic -> null
        is ChannelPlan.Classic -> plan.channel.takeIf { it != Channel.LOCAL }
        is ChannelPlan.FactNarration -> plan.channel.takeIf { it != Channel.LOCAL }
    }
}
