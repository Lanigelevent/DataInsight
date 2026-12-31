package zcx.datainsight.ui.screens

import androidx.compose.runtime.Composable
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelRoutes
import zcx.datainsight.ui.NoteBanner

/** 自动路由的实际落点：本机就绪只走本机，云端兜底必须让用户看见。 */
@Composable
internal fun ModelRouteNote(state: AppUiState) {
    val autoRoute = state.modelChoices.firstOrNull { it.id == ModelRoutes.AUTO_ID && it.id == state.selectedModelId } ?: return
    val text = when (state.accessChannel) {
        Channel.LOCAL.slug -> "本机模型已就绪：本轮只走本机（离线简略报告；复杂/长文建议改用云端或 Step Studio）"
        Channel.OPENAI.slug -> "本机模型未就绪：本轮使用云端兜底（API Key · ${state.accessModel.ifBlank { "默认模型" }}）"
        Channel.STUDIO.slug -> "本机模型未就绪：本轮使用云端兜底（Step Studio · ${state.accessModel.ifBlank { "auto" }}）"
        else -> autoRoute.blockedReason ?: "本机与云端都未就绪"
    }
    NoteBanner(text)
}
