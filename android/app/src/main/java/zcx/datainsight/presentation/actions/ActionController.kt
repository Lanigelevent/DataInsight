package zcx.datainsight.presentation.actions


import zcx.datainsight.copy
import android.app.Application
import android.net.Uri
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.AppUiState
import zcx.datainsight.actionSha
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportShare
import zcx.datainsight.platform.ExportStore
import zcx.datainsight.platform.FileDigests
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.TextShare
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.action.ActionApproval
import zcx.datainsight.platform.action.ActionEffectEvidence
import zcx.datainsight.platform.action.ActionEffectEvidenceType
import zcx.datainsight.platform.action.ActionEffectLedger
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.action.ActionFailureCode
import zcx.datainsight.platform.action.ActionPreflight
import zcx.datainsight.platform.action.ActionPreflightDecision
import zcx.datainsight.platform.action.ActionTargetBusyException
import zcx.datainsight.platform.action.DataActionCommand
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.action.FileActionEffectStore
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.hasAnyFile
import zcx.datainsight.platform.export.ReportSanitizer
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource
import zcx.datainsight.platform.export.SharePreviewState
import zcx.datainsight.platform.export.ShareTextPolicy
import zcx.datainsight.platform.readSession

internal interface ActionHost {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    fun app(): Application
    val sandbox: DatasetSandbox
    val actionExecutor: DataActionExecutor
    val localServices: LocalServices
    fun migrateOnce(): MigrationReport
    suspend fun exportSecrets(): List<String>
    var pendingShare: SanitizedReportDocument?
}

internal class ActionController(private val host: ActionHost) {
    private val stateFlow get() = host.stateFlow
    private val scope get() = host.scope
    private val app get() = host.app()
    private val sandbox get() = host.sandbox
    private val actionExecutor get() = host.actionExecutor
    private val localServices get() = host.localServices
    private var pendingShare
        get() = host.pendingShare
        set(value) { host.pendingShare = value }

fun createActionExecutor(): DataActionExecutor {
    val ledger = ActionEffectLedger(FileActionEffectStore(File(app.filesDir, "agent/action-effects")))
    return DataActionExecutor(ledger, ActionPreflight { command, _, _ -> preflightAction(command) })
}

private fun preflightAction(command: DataActionCommand): ActionPreflightDecision = try {
    val approved = when (command.verb) {
        DataActionVerb.IMPORT -> true
        DataActionVerb.DELETE, DataActionVerb.MODEL_CALL ->
            sandbox.contentDigest(command.target.id) == command.contentDigest
        DataActionVerb.EXPORT -> if (command.target.type == DataActionTargetType.DATASET) {
            sandbox.contentDigest(command.target.id) == command.contentDigest
        } else true
        DataActionVerb.SHARE -> if (command.target.type == DataActionTargetType.FILE) {
            val app = app
            val file = ExportStore.resolve(app, command.target.id)
            FileDigests.sha256(file) == command.contentDigest
        } else true
    }
    if (approved) ActionPreflightDecision.Approved else ActionPreflightDecision.Denied(ActionFailureCode.PREFLIGHT_DENIED)
} catch (e: Exception) {
    WorkflowErrors.report(
        workflow = "ACTION",
        stage = "preflight",
        cause = e,
        userMessage = "动作执行前重验失败：${e.message ?: e.javaClass.simpleName}",
        correlationId = command.target.id,
        fields = mapOf("verb" to command.verb.name),
    )
    ActionPreflightDecision.Denied(ActionFailureCode.PREFLIGHT_DENIED)
}

fun actionApproval(): ActionApproval {
    val now = System.currentTimeMillis()
    return ActionApproval(UUID.randomUUID().toString(), now, now + 40_000L, true)
}

fun actionCommand(
    verb: DataActionVerb,
    target: DataActionTarget,
    contentDigest: String,
): DataActionCommand = DataActionCommand(UUID.randomUUID().toString(), verb, target, contentDigest, System.currentTimeMillis())


suspend fun recoverActionEffects() = withContext(Dispatchers.IO) {
    try {
        actionExecutor.recoverInterrupted()
        refreshActionEffects()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        val failure = WorkflowErrors.report(
            workflow = "ACTION",
            stage = "recover",
            cause = e,
            userMessage = "恢复未完成动作账本失败：${e.message ?: e.javaClass.simpleName}",
        )
        stateFlow.update { it.copy(actionError = failure.userMessage) }
    }
}

fun refreshActionEffects() {
    scope.launch {
        try {
            val effects = withContext(Dispatchers.IO) { actionExecutor.unresolved() }
            stateFlow.update { it.copy(actionEffects = effects, actionEffectsLoaded = true) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            WorkflowErrors.report(
                workflow = "ACTION",
                stage = "refresh_effects",
                cause = e,
                userMessage = "刷新未完成动作回执失败：${e.message ?: e.javaClass.simpleName}",
            )
        }
    }
}

fun reconcileActionEffect(invocationId: String, applied: Boolean) {
    scope.launch {
        try {
            withContext(Dispatchers.IO) {
                val at = System.currentTimeMillis()
                val digest = actionSha("$invocationId:${if (applied) "APPLIED" else "NOT_APPLIED"}:$at")
                actionExecutor.reconcile(
                    invocationId,
                    if (applied) zcx.datainsight.platform.action.ActionEffectState.APPLIED
                    else zcx.datainsight.platform.action.ActionEffectState.NOT_APPLIED,
                    ActionEffectEvidence(ActionEffectEvidenceType.MANUAL_CONFIRMATION, digest),
                )
            }
            refreshActionEffects()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "ACTION",
                stage = "reconcile",
                cause = e,
                userMessage = "核对失败，请重试",
                correlationId = invocationId,
                fields = mapOf("applied" to applied),
            )
            stateFlow.update { it.copy(actionError = failure.userMessage) }
        }
    }
}

fun markActionFailed(start: ActionExecutionStart.Approved, cause: Throwable) {
    runCatching { actionExecutor.fail(start.receipt, ActionFailureCode.EXECUTION_FAILED, cause) }
        .onFailure {
            WorkflowErrors.report(
                workflow = "ACTION",
                stage = "fail_receipt",
                cause = it,
                userMessage = "动作失败回执未落账：${it.message ?: it.javaClass.simpleName}",
                correlationId = start.receipt.invocationId,
            )
        }
    refreshActionEffects()
}

suspend fun executeImport(
    name: String,
    payload: String,
    prose: Boolean = false,
    metrics: DatasetMetrics = DatasetMetrics(),
): ImportResult = withContext(Dispatchers.IO) {
    host.migrateOnce()
    val digest = actionSha(payload)
    val command = actionCommand(
        DataActionVerb.IMPORT,
        DataActionTarget(DataActionTargetType.DATASET, "import:$digest"),
        digest,
    )
    when (val start = actionExecutor.begin(command, actionApproval())) {
        is ActionExecutionStart.Rejected -> ImportResult.Rejected("动作未执行：${start.code.name}")
        is ActionExecutionStart.Approved -> {
            try {
                val result = if (prose) sandbox.importProse(name, payload, System.currentTimeMillis(), metrics = metrics)
                    else sandbox.import(name, payload, System.currentTimeMillis(), metrics = metrics)
                when (result) {
                    is ImportResult.Ok -> {
                        val readback = sandbox.contentDigest(result.entry.id)
                        require(readback == digest) { "导入后读回的内容摘要不一致" }
                        actionExecutor.complete(
                            start.receipt,
                            ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, readback),
                        )
                        result
                    }
                    is ImportResult.Rejected -> {
                        markActionFailed(start, IllegalStateException(result.reason))
                        result
                    }
                }
            } catch (e: CancellationException) {
                markActionFailed(start, e)
                throw e
            } catch (e: Exception) {
                markActionFailed(start, e)
                throw e
            } finally {
                refreshActionEffects()
            }
        }
    }
}

/**
 * T3-b：混合导入也走统一执行器。动作账的 digest 覆盖**两半**（盐与沙箱编号同形 `mixedSalt`），
 * 导入后读回的 `contentDigest` 才能与它逐字对上——只算一半会让回执在混合记录上永远不一致。
 */
suspend fun executeImportMixed(
    name: String,
    csv: String,
    proseText: String,
    metrics: DatasetMetrics = DatasetMetrics(),
): ImportResult = withContext(Dispatchers.IO) {
    host.migrateOnce()
    val digest = actionSha(zcx.datainsight.platform.dataset.mixedSalt(proseText, csv))
    val command = actionCommand(
        DataActionVerb.IMPORT,
        DataActionTarget(DataActionTargetType.DATASET, "import:$digest"),
        digest,
    )
    when (val start = actionExecutor.begin(command, actionApproval())) {
        is ActionExecutionStart.Rejected -> ImportResult.Rejected("动作未执行：${start.code.name}")
        is ActionExecutionStart.Approved -> {
            try {
                val result = sandbox.importMixed(name, proseText, csv, System.currentTimeMillis(), metrics = metrics)
                when (result) {
                    is ImportResult.Ok -> {
                        val readback = sandbox.contentDigest(result.entry.id)
                        require(readback == digest) { "导入后读回的内容摘要不一致" }
                        actionExecutor.complete(
                            start.receipt,
                            ActionEffectEvidence(ActionEffectEvidenceType.DATASET_READBACK, readback),
                        )
                        result
                    }
                    is ImportResult.Rejected -> {
                        markActionFailed(start, IllegalStateException(result.reason))
                        result
                    }
                }
            } catch (e: CancellationException) {
                markActionFailed(start, e)
                throw e
            } catch (e: Exception) {
                markActionFailed(start, e)
                throw e
            } finally {
                refreshActionEffects()
            }
        }
    }
}

suspend fun executeDelete(datasetId: String): Boolean = withContext(Dispatchers.IO) {
    host.migrateOnce()
    val digest = sandbox.contentDigest(datasetId) ?: error("没删掉：沙箱里读不到编号 $datasetId，清单没动。")
    val command = actionCommand(
        DataActionVerb.DELETE,
        DataActionTarget(DataActionTargetType.DATASET, datasetId),
        digest,
    )
    when (val start = actionExecutor.begin(command, actionApproval())) {
        is ActionExecutionStart.Rejected -> error("删除未执行：${start.code.name}")
        is ActionExecutionStart.Approved -> try {
            val removed = sandbox.remove(datasetId)
            require(!sandbox.hasAnyFile(datasetId)) { "删除后仍有残留文件，效果未确认" }
            require(removed || digest == sandbox.contentDigest(datasetId)) { "删除结果与目标状态不一致" }
            actionExecutor.complete(
                start.receipt,
                ActionEffectEvidence(ActionEffectEvidenceType.TARGET_ABSENT, actionSha("$datasetId:absent")),
            )
            true
        } catch (e: Exception) {
            markActionFailed(start, e)
            throw e
        } finally {
            refreshActionEffects()
        }
    }
}

suspend fun executeExportBuild(
    target: DataActionTarget,
    contentDigest: String,
    build: () -> Pair<ExportFileResult?, String?>,
): Pair<ExportFileResult?, String?> = withContext(Dispatchers.IO) {
    val command = actionCommand(DataActionVerb.EXPORT, target, contentDigest)
    when (val start = actionExecutor.begin(command, actionApproval())) {
        is ActionExecutionStart.Rejected -> null to "导出未执行：${start.code.name}"
        is ActionExecutionStart.Approved -> try {
            val (file, error) = build()
            if (file == null) {
                markActionFailed(start, IllegalStateException(error ?: "导出失败"))
                null to error
            } else {
                require(file.digest.isNotBlank()) { "导出件缺少内容摘要" }
                actionExecutor.complete(
                    start.receipt,
                    ActionEffectEvidence(ActionEffectEvidenceType.FILE_HASH_READBACK, file.digest),
                )
                file to null
            }
        } catch (e: Exception) {
            markActionFailed(start, e)
            throw e
        } finally {
            refreshActionEffects()
        }
    }
}

suspend fun executeExportSave(export: ExportFileResult, uri: Uri) = withContext(Dispatchers.IO) {
    val app = app
    val command = actionCommand(
        DataActionVerb.EXPORT,
        DataActionTarget(DataActionTargetType.FILE, export.filename),
        export.digest,
    )
    when (val start = actionExecutor.begin(command, actionApproval())) {
        is ActionExecutionStart.Rejected -> error("保存未执行：${start.code.name}")
        is ActionExecutionStart.Approved -> try {
            ExportStore.copyTo(app, export.file, uri)
            actionExecutor.complete(
                start.receipt,
                ActionEffectEvidence(ActionEffectEvidenceType.FILE_HASH_READBACK, export.digest),
            )
        } catch (e: Exception) {
            markActionFailed(start, e)
            throw e
        } finally {
            refreshActionEffects()
        }
    }
}

fun shareExportFile(export: ExportFileResult) {
    scope.launch {
        try {
            withContext(Dispatchers.IO) {
                val command = actionCommand(
                    DataActionVerb.SHARE,
                    DataActionTarget(DataActionTargetType.FILE, export.filename),
                    export.digest,
                )
                when (val start = actionExecutor.begin(command, actionApproval())) {
                    is ActionExecutionStart.Rejected -> error("分享未执行：${start.code.name}")
                    is ActionExecutionStart.Approved -> try {
                        val outcome = ExportShare.share(app, export.file, export.mime, export.title)
                        require(outcome is zcx.datainsight.platform.ExportShareOutcome.HandedOff) { "系统分享面板未交接" }
                        actionExecutor.complete(
                            start.receipt,
                            ActionEffectEvidence(ActionEffectEvidenceType.SYSTEM_HANDOFF, actionSha("${export.digest}:handoff")),
                        )
                    } catch (e: Exception) {
                        markActionFailed(start, e)
                        throw e
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "SHARE",
                stage = "handoff",
                cause = e,
                userMessage = e.message ?: "分享失败",
            )
            stateFlow.update { it.copy(actionError = failure.userMessage) }
        } finally {
            refreshActionEffects()
        }
    }
}

/**
 * 统一带走前的脱敏（G-4，2026-12-29）：复制 / 分享 / 加密分享与文件导出走同一把尺子
 * （[ReportSanitizer]：凭据 + PII + 具体密钥值）；秘密值只从本机读取，不落盘。
 */
suspend fun sanitizeOutgoing(
    title: String,
    markdown: String,
    source: SanitizedSource = SanitizedSource.REPORT,
): SanitizedReportDocument = withContext(Dispatchers.IO) {
    ReportSanitizer.sanitize(
        title = title,
        markdown = markdown,
        secrets = host.exportSecrets(),
        source = source,
    )
}

/**
 * 分享一段文本：**先脱敏、再预览、确认后才交系统面板**（MA-3.2）。
 *
 * 加密分享链接是已经封装好的导引（`datainsight://share...`），不再过预览——
 * 链接里是密文，预览它没有意义；它本身也不含报告原文。
 */
fun shareText(title: String, text: String) {
    if (ShareTextPolicy.isPrebuiltLink(text)) {
        shareTextNow(title, text)
        return
    }
    if (stateFlow.value.sharePreparing) return
    scope.launch {
        stateFlow.update { it.copy(sharePreparing = true, actionError = null) }
        val document = try {
            withContext(Dispatchers.IO) {
                ReportSanitizer.sanitize(
                    title = title.ifBlank { "分享" },
                    markdown = text,
                    secrets = host.exportSecrets(),
                    source = SanitizedSource.REPORT,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "SHARE",
                stage = "sanitize",
                cause = e,
                userMessage = e.message ?: "分享前脱敏失败",
            )
            stateFlow.update { it.copy(sharePreparing = false, actionError = failure.userMessage) }
            return@launch
        }
        pendingShare = document
        stateFlow.update {
            it.copy(
                sharePreparing = false,
                sharePreview = SharePreviewState(document.title, document.summary, document.preview),
            )
        }
    }
}

/** 预览确认后才把整份脱敏文本交给系统分享面板（动作回执与原先同一条 SHARE）。 */
fun confirmSharePreview() {
    val document = pendingShare ?: return
    pendingShare = null
    stateFlow.update { it.copy(sharePreview = null) }
    shareTextNow(document.title, document.markdown)
}

fun dismissSharePreview() {
    pendingShare = null
    stateFlow.update { it.copy(sharePreview = null) }
}

private fun shareTextNow(title: String, text: String) {
    scope.launch {
        try {
            withContext(Dispatchers.IO) {
                val digest = actionSha(text)
                val command = actionCommand(
                    DataActionVerb.SHARE,
                    DataActionTarget(DataActionTargetType.SHARE_TARGET, digest),
                    digest,
                )
                when (val start = actionExecutor.begin(command, actionApproval())) {
                    is ActionExecutionStart.Rejected -> error("分享未执行：${start.code.name}")
                    is ActionExecutionStart.Approved -> try {
                        val outcome = TextShare.share(app, title, text)
                        require(outcome is zcx.datainsight.platform.ExportShareOutcome.HandedOff) { "系统分享面板未交接" }
                        actionExecutor.complete(
                            start.receipt,
                            ActionEffectEvidence(ActionEffectEvidenceType.SYSTEM_HANDOFF, actionSha("$digest:handoff")),
                        )
                    } catch (e: Exception) {
                        markActionFailed(start, e)
                        throw e
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "SHARE",
                stage = "handoff",
                cause = e,
                userMessage = e.message ?: "分享失败",
            )
            stateFlow.update { it.copy(actionError = failure.userMessage) }
        } finally {
            refreshActionEffects()
        }
    }
}

suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved? = withContext(Dispatchers.IO) {
    val digest = sandbox.contentDigest(datasetId) ?: return@withContext null
    val command = actionCommand(
        DataActionVerb.MODEL_CALL,
        DataActionTarget(DataActionTargetType.DATASET, datasetId),
        digest,
    )
    /* 盘上还有未确认动作时 begin 会抛：分析入口是协程顶层，不兜住就是 FATAL（2026-12-04 AVD 实测）。
     * 这里退回 null 并点名去设置页核对，不把"先核对再重跑"变成一次闪退。
     * 2026-12-07 收口（D-068）：被杀后遗留的 MODEL_CALL 会在启动时自动判未生效，重启即可解除。 */
    val start = try {
        actionExecutor.begin(command, actionApproval())
    } catch (e: ActionTargetBusyException) {
        val failure = WorkflowErrors.report(
            workflow = "ACTION",
            stage = "model_preflight",
            cause = e,
            userMessage = "还有未确认的动作：${e.message}。若是应用被杀后的残留，重启应用会自动收口这一条；仍持续出现请从设置页导出诊断包排查。",
            correlationId = datasetId,
        )
        stateFlow.update { it.copy(agentError = failure.userMessage) }
        return@withContext null
    }
    when (start) {
        is ActionExecutionStart.Approved -> start
        is ActionExecutionStart.Rejected -> {
            val failure = WorkflowErrors.report(
                workflow = "ACTION",
                stage = "model_preflight",
                cause = null,
                userMessage = "模型动作未执行：${start.code.name}",
                correlationId = datasetId,
                code = start.code.name,
                nextStep = "检查数据动作回执或重新选择后再试。",
            )
            stateFlow.update { it.copy(agentError = failure.userMessage) }
            null
        }
    }
}

suspend fun verifyFollowupArchived(sessionId: String?, answer: String): String? = withContext(Dispatchers.IO) {
    if (sessionId.isNullOrBlank()) return@withContext null
    val session = localServices.readSession(sessionId) ?: return@withContext null
    val messages = session.optJSONArray("messages") ?: return@withContext null
    val found = (0 until messages.length()).any { index ->
        val message = messages.optJSONObject(index)
        val role = message?.optString("role")
        val content = message?.optString("content")
        role == "assistant" && content == answer
    }
    if (found) actionSha("$sessionId:$answer") else null
}

/* I-7（2026-12-29）：回执落盘走文件锁 + force，切到 IO 线程；调用方本就是协程，签名改 suspend。 */
suspend fun completeModelAction(start: ActionExecutionStart.Approved, archivedDigest: String) {
    try {
        withContext(Dispatchers.IO) {
            actionExecutor.complete(
                start.receipt,
                ActionEffectEvidence(ActionEffectEvidenceType.MODEL_RESULT_ARCHIVED, archivedDigest),
            )
        }
    } catch (e: Exception) {
        val failure = WorkflowErrors.report(
            workflow = "ACTION",
            stage = "complete_receipt",
            cause = e,
            userMessage = "模型结果已产出，但动作回执未确认",
            correlationId = start.receipt.invocationId,
        )
        markActionFailed(start, e)
        stateFlow.update { it.copy(actionError = failure.userMessage) }
        return
    }
    refreshActionEffects()
}

/* I-7（2026-12-29）：与 completeModelAction 同批切 IO。 */
suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) {
    val evidence = ActionEffectEvidence(
        ActionEffectEvidenceType.FAILURE_OBSERVED,
        actionSha("MODEL_CALL_FAILED:${start.receipt.invocationId}:${cause.javaClass.simpleName}"),
    )
    runCatching { withContext(Dispatchers.IO) { actionExecutor.failNotApplied(start.receipt, evidence) } }
        .onFailure {
            val failure = WorkflowErrors.report(
                workflow = "ACTION",
                stage = "fail_not_applied",
                cause = it,
                userMessage = "模型调用失败，动作回执未收口：${it.message ?: it.javaClass.simpleName}",
                correlationId = start.receipt.invocationId,
            )
            stateFlow.update { s -> s.copy(actionError = failure.userMessage) }
        }
    refreshActionEffects()
}
}
