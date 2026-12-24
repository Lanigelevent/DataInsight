package zcx.datainsight.platform

import java.io.FileNotFoundException
import java.io.IOException
import java.io.InterruptedIOException
import kotlinx.coroutines.CancellationException
import org.json.JSONException
import zcx.datainsight.platform.action.ActionTargetBusyException
import zcx.datainsight.platform.agent.LlmTransportException
import zcx.datainsight.platform.agent.FailureKind
import zcx.datainsight.platform.agent.ModelErrorPolicy

/** 一次工作流错误的可排查快照；用户面只读 userMessage/nextStep，日志与诊断包读全部字段。 */
data class WorkflowFailure(
    val workflow: String,
    val stage: String,
    val code: String,
    val userMessage: String,
    val nextStep: String = "",
    val retryable: Boolean = false,
    val causeType: String? = null,
    val causeMessage: String? = null,
    val correlationId: String? = null,
    val atMs: Long = 0,
)

/**
 * 所有用户工作流共用的错误分类与落日志入口。
 * - 只记元数据/异常类型与截断后的 message，不写正文、提示词或凭据；
 * - CancellationException 记 INFO(workflow_cancelled)，不冒充失败；
 * - 模型错误复用 ModelErrorPolicy 分类，数据动作忙复用 ActionTargetBusyException。
 */
object WorkflowErrors {
    data class Classification(
        val code: String,
        val retryable: Boolean,
        val nextStep: String,
    )

    private val HTTP_CODE = Regex("HTTP\\s+(\\d{3})")
    private val TIMEOUT_TEXT = Regex("(?i)超时|timeout")
    private val NEXT_STEPS = mapOf(
        "CANCELLED" to "已取消：需要时重新发起这一轮。",
        "NETWORK" to "检查网络或模型服务连接后重试。",
        "TIMEOUT" to "模型/服务响应超时，可重试或续跑当前任务。",
        "AUTH" to "请检查 API Key 或重新登录模型通道。",
        "RATE_LIMIT" to "模型通道限流，稍后重试。",
        "SERVER" to "模型服务暂时不可用，稍后重试。",
        "CONTEXT_LIMIT" to "材料或提示词超过模型上下文，请缩短材料或降低篇幅。",
        "BAD_REQUEST" to "请求被模型通道拒绝，请检查模型与参数配置。",
        "PARSE" to "输入或返回格式无法解析，请检查格式后重试。",
        "STORAGE" to "检查存储空间、目录权限后重试。",
        "BUSY" to "该目标上已有动作在运行，等前一个动作结束后重试。",
        "INTERNAL" to "内部异常已记录，可导出诊断包排查后重试。",
    )

    fun classify(cause: Throwable?): Classification {
        if (cause is CancellationException) return of("CANCELLED", retryable = false)
        if (cause is ActionTargetBusyException) return of("BUSY", retryable = true)
        val message = cause?.message.orEmpty()
        if (cause is InterruptedIOException || TIMEOUT_TEXT.containsMatchIn(message)) {
            return of("TIMEOUT", retryable = true)
        }
        val http = HTTP_CODE.find(message)?.groupValues?.getOrNull(1)?.toIntOrNull()
        if (cause is LlmTransportException || http != null) return classifyModel(http, message)
        return classifyLocal(cause)
    }

    private fun classifyModel(http: Int?, message: String): Classification {
        val code = when (ModelErrorPolicy.classify(http, message)) {
            FailureKind.AUTH -> "AUTH"
            FailureKind.RATE_LIMIT -> "RATE_LIMIT"
            FailureKind.TIMEOUT -> "TIMEOUT"
            FailureKind.SERVER -> "SERVER"
            FailureKind.CONTEXT_TOO_LONG -> "CONTEXT_LIMIT"
            FailureKind.BAD_REQUEST -> "BAD_REQUEST"
            FailureKind.TRANSPORT -> if (message.contains("取消")) "CANCELLED" else "NETWORK"
        }
        val retryable = code == "NETWORK" || code == "TIMEOUT" || code == "RATE_LIMIT" || code == "SERVER"
        return of(code, retryable)
    }

    private fun classifyLocal(cause: Throwable?): Classification = when {
        cause is IOException || cause is FileNotFoundException || cause is SecurityException ->
            of("STORAGE", retryable = false)
        cause is JSONException || cause is IllegalArgumentException ->
            of("PARSE", retryable = false)
        else -> of("INTERNAL", retryable = false)
    }

    private fun of(code: String, retryable: Boolean): Classification =
        Classification(code, retryable, NEXT_STEPS.getValue(code))

    @Suppress("LongParameterList") // 字段与日志 Schema 逐项对应，拆对象会藏掉调用点必须给出的工作流/阶段/码。
    fun report(
        workflow: String,
        stage: String,
        cause: Throwable?,
        userMessage: String,
        correlationId: String? = null,
        nextStep: String? = null,
        retryable: Boolean? = null,
        code: String? = null,
        fields: Map<String, Any?> = emptyMap(),
    ): WorkflowFailure {
        val classified = classify(cause)
        val resolvedCode = code ?: classified.code
        val resolvedRetryable = retryable ?: classified.retryable
        val resolvedNext = nextStep ?: classified.nextStep
        val failure = WorkflowFailure(
            workflow = workflow,
            stage = stage,
            code = resolvedCode,
            userMessage = userMessage,
            nextStep = resolvedNext,
            retryable = resolvedRetryable,
            causeType = cause?.javaClass?.simpleName,
            causeMessage = cause?.message?.take(400),
            correlationId = correlationId,
            atMs = System.currentTimeMillis(),
        )
        val activeTaskId = TaskCheckpoints.activeTaskId(workflow, correlationId)
        val payload = linkedMapOf<String, Any?>(
            "workflow" to workflow,
            "stage" to stage,
            "code" to resolvedCode,
            "retryable" to resolvedRetryable,
            "nextStep" to resolvedNext,
            "correlationId" to correlationId,
            "taskId" to activeTaskId,
        ).apply { putAll(fields) }
        AppRuntimeLog.log(
            event = if (resolvedCode == "CANCELLED") "workflow_cancelled" else "workflow_error",
            level = if (resolvedCode == "CANCELLED") "INFO" else "ERROR",
            fields = payload,
            error = cause,
        )
        if (resolvedCode == "CANCELLED") {
            TaskCheckpoints.cancelActive(workflow, correlationId, stage, userMessage)
        } else {
            val failed = TaskCheckpoints.failActive(workflow, correlationId, resolvedCode, resolvedRetryable, userMessage, stage)
            if (failed == null) {
                TaskCheckpoints.recordFailure(workflow, correlationId, stage, resolvedCode, resolvedRetryable, userMessage)
            }
        }
        return failure
    }
}
