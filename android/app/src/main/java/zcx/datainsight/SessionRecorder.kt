package zcx.datainsight

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import zcx.datainsight.platform.AgentReport

/** 一轮分析成功后写进会话的三步：补结论一条 → 挂报告 → 刷新列表。 */
internal class SessionRecorder(
    private val appendAssistant: suspend (String, String) -> Unit,
    private val attachReport: (String, String) -> Unit,
    private val refresh: () -> Unit,
) {
    suspend fun record(sessionId: String?, report: AgentReport, reportId: String) {
        if (sessionId.isNullOrBlank()) return
        withContext(Dispatchers.IO) {
            appendAssistant(
                sessionId,
                "分析完成（进程内）：${report.calls} 步调用，${report.failed} 步失败。" +
                    if (report.agentName.isNotBlank()) " 智能体：${report.agentName}" else "",
            )
            if (reportId.isNotBlank()) attachReport(sessionId, reportId)
            refresh()
        }
    }
}
