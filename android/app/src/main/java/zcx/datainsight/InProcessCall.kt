package zcx.datainsight

import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness

/** 进程内分析请求的输入束：把 6 个同来同往的依赖字段收成一份，避免长参数列表。 */
internal data class InProcessCall(
    val datasetId: String,
    val datasetDigest: String,
    val snapshot: AppUiState,
    val access: AccessSnapshot,
    val readiness: ChannelReadiness,
    val plan: ChannelPlan,
)
