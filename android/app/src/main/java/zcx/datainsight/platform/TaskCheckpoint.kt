package zcx.datainsight.platform

import org.json.JSONException
import org.json.JSONObject

/** 任务的续跑策略：有中间产物的从断点继续，没有中间产物的按检查点元数据幂等重放。 */
internal enum class TaskResumeMode { STAGE_RESUME, IDEMPOTENT_REPLAY }

internal data class TaskSpec(
    val workflow: String,
    val title: String,
    val resumeMode: TaskResumeMode,
    val stages: List<String> = emptyList(),
)

/** 全部工作流的任务目录：每个入口都登记标题、续跑策略与阶段名，未登记的工作流按幂等重放兜底。 */
internal object TaskCatalog {
    private val specs = listOf(
        TaskSpec("ACTION", "数据动作", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("execute", "verify")),
        TaskSpec("ANALYSIS", "报告分析", TaskResumeMode.STAGE_RESUME, listOf("prepare", "run", "publish")),
        TaskSpec("ARCHIVE", "报告归档", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("write")),
        TaskSpec("CATALOG", "能力目录", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("load")),
        TaskSpec("DATASET", "数据集管理", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("load", "delete")),
        TaskSpec("DATASET_IMPORT", "数据集导入", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("copy", "parse", "import", "attach")),
        TaskSpec("DIAGNOSTICS", "诊断导出", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("collect", "export")),
        TaskSpec("EXPORT_FILE", "导出文件", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("render", "write")),
        TaskSpec("EXPORT_SAVE", "保存导出", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("render", "save")),
        TaskSpec("FOLLOWUP", "报告追问", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("prepare", "run", "archive")),
        TaskSpec("IMPORT_PASTE", "粘贴导入", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("parse", "import")),
        TaskSpec("LOCAL_MODEL", "本机模型", TaskResumeMode.STAGE_RESUME, listOf("load_spec", "download", "verify", "ready")),
        TaskSpec("MODEL_ACCESS", "模型接入", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("probe", "save")),
        TaskSpec("MODEL_VERIFY", "模型验证", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("ping")),
        TaskSpec("OCR", "图片识别", TaskResumeMode.STAGE_RESUME, listOf("store", "recognize", "preview", "import")),
        TaskSpec("REPORT_PUBLISH", "报告落地", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("archive", "session")),
        TaskSpec("ROLE", "列角色", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("set")),
        TaskSpec("SESSION", "会话管理", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("load", "write")),
        TaskSpec("SHARE", "分享", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("prepare")),
        TaskSpec("SHARE_LINK", "分享链接", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("create")),
        TaskSpec("STUDIO", "Studio 连接", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("connect")),
        TaskSpec("TEXT_FOLLOWUP", "正文追问", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("load_material", "run", "answer")),
        TaskSpec("TEXT_RECORD", "正文记录", TaskResumeMode.IDEMPOTENT_REPLAY, listOf("load")),
        TaskSpec("TEXT_REVIEW", "章节综述", TaskResumeMode.STAGE_RESUME, listOf("load_material", "run", "archive")),
        TaskSpec("TEXT_SUMMARY", "正文总结", TaskResumeMode.STAGE_RESUME, listOf("load_material", "run", "archive")),
    )
    private val byWorkflow = specs.associateBy { it.workflow }

    val workflows: Set<String> get() = byWorkflow.keys

    fun spec(workflow: String): TaskSpec =
        byWorkflow[workflow] ?: TaskSpec(workflow, workflow, TaskResumeMode.IDEMPOTENT_REPLAY)

    fun known(workflow: String): Boolean = byWorkflow.containsKey(workflow)
}

/** 一条任务的持久化断点：阶段、尝试次数、错误码、是否可续跑与恢复所需的私有元数据。 */
internal data class TaskCheckpoint(
    val taskId: String,
    val workflow: String,
    val correlationId: String?,
    val title: String,
    val stage: String,
    val status: String,
    val resumable: Boolean,
    val resumeMode: String,
    val attempt: Int,
    val done: Long,
    val total: Long,
    val errorCode: String?,
    val retryable: Boolean,
    val errorMessage: String?,
    val createdAt: Long,
    val updatedAt: Long,
    val metadata: Map<String, String> = emptyMap(),
) {
    val canResume: Boolean
        get() = resumable && status != STATUS_RUNNING && status != STATUS_COMPLETED

    companion object {
        const val STATUS_RUNNING = "RUNNING"
        const val STATUS_INTERRUPTED = "INTERRUPTED"
        const val STATUS_FAILED = "FAILED"
        const val STATUS_CANCELLED = "CANCELLED"
        const val STATUS_COMPLETED = "COMPLETED"
    }
}

internal object TaskCheckpointCodec {
    private const val MAX_METADATA_VALUE = 8000
    private const val MAX_MESSAGE = 400

    fun encode(checkpoint: TaskCheckpoint): String {
        val json = JSONObject()
            .put("taskId", checkpoint.taskId)
            .put("workflow", checkpoint.workflow)
            .put("correlationId", checkpoint.correlationId ?: JSONObject.NULL)
            .put("title", checkpoint.title)
            .put("stage", checkpoint.stage)
            .put("status", checkpoint.status)
            .put("resumable", checkpoint.resumable)
            .put("resumeMode", checkpoint.resumeMode)
            .put("attempt", checkpoint.attempt)
            .put("done", checkpoint.done)
            .put("total", checkpoint.total)
            .put("errorCode", checkpoint.errorCode ?: JSONObject.NULL)
            .put("retryable", checkpoint.retryable)
            .put("errorMessage", checkpoint.errorMessage?.take(MAX_MESSAGE) ?: JSONObject.NULL)
            .put("createdAt", checkpoint.createdAt)
            .put("updatedAt", checkpoint.updatedAt)
        val meta = JSONObject()
        for ((key, value) in checkpoint.metadata) meta.put(key, value.take(MAX_METADATA_VALUE))
        json.put("metadata", meta)
        return json.toString()
    }

    @Suppress("SwallowedException") // 损坏的检查点文件按缺席处理，不阻断启动。
    fun decode(text: String): TaskCheckpoint? = try {
        val json = JSONObject(text)
        val metaJson = json.optJSONObject("metadata") ?: JSONObject()
        val metadata = linkedMapOf<String, String>()
        for (key in metaJson.keys()) metadata[key] = metaJson.optString(key)
        TaskCheckpoint(
            taskId = json.getString("taskId"),
            workflow = json.getString("workflow"),
            correlationId = json.optString("correlationId").takeIf { it.isNotEmpty() && !json.isNull("correlationId") },
            title = json.optString("title"),
            stage = json.optString("stage"),
            status = json.getString("status"),
            resumable = json.optBoolean("resumable", true),
            resumeMode = json.optString("resumeMode", TaskResumeMode.IDEMPOTENT_REPLAY.name),
            attempt = json.optInt("attempt", 1),
            done = json.optLong("done", 0),
            total = json.optLong("total", 0),
            errorCode = json.optString("errorCode").takeIf { it.isNotEmpty() && !json.isNull("errorCode") },
            retryable = json.optBoolean("retryable", false),
            errorMessage = json.optString("errorMessage").takeIf { it.isNotEmpty() && !json.isNull("errorMessage") },
            createdAt = json.optLong("createdAt", 0),
            updatedAt = json.optLong("updatedAt", 0),
            metadata = metadata,
        )
    } catch (e: JSONException) {
        null
    }
}
