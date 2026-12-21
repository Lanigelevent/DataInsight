package zcx.datainsight.platform.analysis

import com.stragent.core.ai.BodyDelta
import com.stragent.core.ai.ChapterProgress
import com.stragent.core.dataset.Dataset
import com.stragent.core.ports.LlmClient
import java.io.File
import zcx.datainsight.platform.InProcessAnalysis
import zcx.datainsight.platform.InProcessFollowup
import zcx.datainsight.platform.InProcessFollowupRequest
import zcx.datainsight.platform.InProcessOutcome
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.agent.AgentHost

/** 一轮进程内分析的调用参数：状态机在编排层，这里只承载"跑这一轮"所需的一切。 */
internal data class AnalysisRunCall(
    val agentDir: File,
    val client: LlmClient,
    val dataset: Dataset,
    val request: InProcessRequest,
    val onBody: (BodyDelta) -> Unit,
    val onProgress: (String, ChapterProgress?) -> Unit,
    val narration: ((String) -> String?)? = null,
)

/** 一轮追问的调用参数；dataset 为 null = 读不到材料，交 core 如实处理。 */
internal data class FollowupRunCall(
    val agentDir: File,
    val client: LlmClient,
    val dataset: Dataset?,
    val request: InProcessFollowupRequest,
)

/** 进程内分析的核心调用端口：只负责"把一轮跑完/问一句"，不碰状态机。 */
internal interface AnalysisRunPort {
    suspend fun run(call: AnalysisRunCall): InProcessOutcome

    suspend fun followup(call: FollowupRunCall): InProcessFollowup
}

internal class AgentHostAnalysisRunPort : AnalysisRunPort {
    override suspend fun run(call: AnalysisRunCall): InProcessOutcome = InProcessAnalysis(
        AgentHost(call.agentDir, call.client, onBody = call.onBody, onProgress = call.onProgress),
        datasetOf = { call.dataset },
        narration = call.narration,
    ).run(call.request)

    override suspend fun followup(call: FollowupRunCall): InProcessFollowup = InProcessAnalysis(
        AgentHost(call.agentDir, call.client),
        datasetOf = { call.dataset },
    ).followup(call.request)
}

