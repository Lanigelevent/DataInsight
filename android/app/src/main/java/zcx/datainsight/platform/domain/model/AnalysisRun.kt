package zcx.datainsight.platform.domain.model

/** 一轮分析运行：目标、设定与终态；计时字段只在有读数时非空。 */
data class AnalysisRun(
    val datasetId: String,
    val goal: String,
    val choices: Map<String, String>,
    val status: RunStatus,
    val startedAtMs: Long? = null,
    val finishedAtMs: Long? = null,
) {
    val isTerminal: Boolean
        get() = status in RunStatus.terminal
}

enum class RunStatus {
    IDLE,
    RUNNING,
    SUCCEEDED,
    FAILED,
    STOPPED,
    ;

    companion object {
        val terminal: Set<RunStatus> = setOf(SUCCEEDED, FAILED, STOPPED)
    }
}
