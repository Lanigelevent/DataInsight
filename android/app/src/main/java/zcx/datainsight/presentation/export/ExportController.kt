package zcx.datainsight.presentation.export


import zcx.datainsight.copy
import android.app.Application
import android.net.Uri
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import zcx.datainsight.AppUiState
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.actionSha
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DiagnosticsBundle
import zcx.datainsight.platform.DiagnosticsLocal
import zcx.datainsight.platform.DiagnosticsReceipt
import zcx.datainsight.platform.DiagnosticsReport
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.ExportStore
import zcx.datainsight.platform.FileDigests
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.ModelVerifyReport
import zcx.datainsight.platform.ModelVerifyTransport
import zcx.datainsight.platform.ReportExport
import zcx.datainsight.platform.ReportPdfWriter
import zcx.datainsight.platform.action.ActionEffectDiagnostics
import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.action.ActionEffectEvidence
import zcx.datainsight.platform.action.ActionEffectEvidenceType
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelCapabilityCatalog
import zcx.datainsight.platform.agent.ModelCapabilityDiagnostics
import zcx.datainsight.platform.dataset.DatasetAuthority
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.export.DatasetFetch
import zcx.datainsight.platform.export.ExportDataset
import zcx.datainsight.platform.export.ReportSanitizer
import zcx.datainsight.platform.export.ReportExports
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource

internal interface ExportHostBase {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    fun app(): Application
    val localServices: LocalServices
    val sandbox: DatasetSandbox
    val actionExecutor: zcx.datainsight.platform.action.DataActionExecutor
}

internal interface ExportHost : ExportHostBase {
    suspend fun accessSnapshot(): AccessSnapshot
    fun ensureMigrated(): MigrationReport
    fun studioInProcessReady(): Boolean
    fun actionCommand(
        verb: DataActionVerb,
        target: DataActionTarget,
        contentDigest: String,
    ): zcx.datainsight.platform.action.DataActionCommand
    fun actionApproval(): zcx.datainsight.platform.action.ActionApproval
    fun markActionFailed(start: ActionExecutionStart.Approved, cause: Throwable)
    fun refreshActionEffects()
    suspend fun executeExportSave(export: ExportFileResult, uri: Uri): ActionEffectReceipt
    fun renderExport(formatId: String, document: SanitizedReportDocument, dataset: ExportDataset?): ByteArray
    suspend fun executeExportBuild(
        target: DataActionTarget,
        contentDigest: String,
        build: () -> Pair<ExportFileResult?, String?>,
    ): Pair<ExportFileResult?, String?>
}

internal class ExportController(private val host: ExportHost) {
    private val stateFlow get() = host.stateFlow
    private val scope get() = host.scope
    private val app get() = host.app()

fun exportToFile(
    format: ExportFormat,
    title: String,
    markdown: String,
    datasetId: String?,
    source: SanitizedSource,
) {
    scope.launch {
        stateFlow.update {
            it.copy(exporting = true, exportFile = null, exportFileError = null, exportSaved = false)
        }
        val app = app
        val outcome = try {
            withContext(Dispatchers.IO) {
                val document = ReportSanitizer.sanitize(
                    title = title.ifBlank { "分析报告" },
                    markdown = markdown,
                    secrets = reportExportSecrets(),
                    source = source,
                )
                val digest = if (datasetId.isNullOrBlank()) actionSha(markdown) else {
                    requireNotNull(host.sandbox.contentDigest(datasetId)) { "导不出数据表：这份数据集已经不在本机" }
                }
                val target = if (datasetId.isNullOrBlank()) {
                    zcx.datainsight.platform.action.DataActionTarget(
                        zcx.datainsight.platform.action.DataActionTargetType.FILE,
                        "export:$digest",
                    )
                } else {
                    zcx.datainsight.platform.action.DataActionTarget(
                        zcx.datainsight.platform.action.DataActionTargetType.DATASET,
                        datasetId,
                    )
                }
                host.executeExportBuild(target, digest) { buildExport(app, format, document, datasetId) }
            }
        } catch (e: CancellationException) {
            stateFlow.update { it.copy(exporting = false, exportFile = null, exportFileError = null, exportSaved = false) }
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "EXPORT_FILE",
                stage = "build",
                cause = e,
                userMessage = "导出失败：${e.message ?: e.javaClass.simpleName}",
                correlationId = datasetId,
                fields = mapOf("format" to format.id),
            )
            null to failure.userMessage
        }
        val (file, error) = outcome
        stateFlow.update {
            it.copy(
                exporting = false,
                exportFile = file,
                exportFileError = error,
                exportSaved = false,
            )
        }
    }
}

/**
 * 导出脱敏要替换的**具体值**（只取值、不落盘）：模型 Key、Studio 会话 cookie 分段、宿主令牌文件。
 *
 * 与诊断包同一条来源纪律：这一层不读界面状态里的任何文本，也不把值写进回执或日志。
 */
suspend fun reportExportSecrets(): List<String> = withContext(Dispatchers.IO) {
    val app = app
    val access = host.accessSnapshot()
    val secrets = ArrayList<String?>()
    secrets.add((access.key as? KeyReceipt.Present)?.key)
    secrets.addAll(host.localServices.studioClient?.secretsForRedaction ?: emptyList())
    val tokenFile = File(app.filesDir, "host-token")
    if (tokenFile.isFile) secrets.add(tokenFile.readText(Charsets.UTF_8))
    secrets.filterNotNull()
}

fun buildExport(
    app: Application,
    format: ExportFormat,
    document: SanitizedReportDocument,
    datasetId: String?,
): Pair<ExportFileResult?, String?> {
    val safeTitle = document.title.ifBlank { "分析报告" }
    if (format == ExportFormat.PDF) {
        val filename = ExportStore.fileName(safeTitle, "pdf")
        val target = ExportStore.newFile(app, filename)
        val bytes = ReportPdfWriter.write(target, document)
        ExportStore.prune(app)
        return ExportFileResult(
            format = format.id,
            filename = filename,
            mime = format.mime,
            bytes = bytes,
            file = target,
            title = safeTitle,
            digest = FileDigests.sha256(target),
            sanitization = document.summary,
            preview = document.preview,
        ) to null
    }
    /* 批 CQ：七种格式在本机生成（`platform/export/ReportExports`，与引擎那份逐格对账过）。
     * 数据仍向引擎要——"排版"不再过一次引擎，正是这一批要收掉的那一份重复实现。 */
    val needsData = format.needsDataset || format == ExportFormat.XLSX
    val dataset = if (datasetId.isNullOrBlank() || !needsData) null else fetchExportDataset(datasetId)
    if (format.needsDataset && dataset == null) {
        val failure = WorkflowErrors.report(
            workflow = "EXPORT_FILE",
            stage = "fetch_dataset",
            cause = null,
            userMessage = "导不出数据表：取不到这份数据集的行（数据在本机沙箱）——先确认这份数据仍在，再试一次。",
            correlationId = datasetId,
            code = "NOT_FOUND",
            nextStep = "确认这份数据集仍在本机后再试。",
        )
        return null to failure.userMessage
    }
    val bytes = try {
        host.renderExport(format.id, document, dataset)
    } catch (e: Exception) {
        val failure = WorkflowErrors.report(
            workflow = "EXPORT_FILE",
            stage = "render",
            cause = e,
            userMessage = "导出失败：${e.message ?: e.javaClass.simpleName}",
            correlationId = datasetId,
            fields = mapOf("format" to format.id),
        )
        return null to failure.userMessage
    }
    val filename = ExportStore.fileName(safeTitle, format.extension)
    val target = ExportStore.newFile(app, filename)
    target.writeBytes(bytes)
    ExportStore.prune(app)
    val sheets = if (format == ExportFormat.XLSX) {
        listOfNotNull("报告".takeIf { document.markdown.isNotBlank() }, "数据".takeIf { dataset != null })
    } else {
        emptyList()
    }
    /* 数据表是原文：CSV/TSV/JSON 整份原文，XLSX 的数据页也原文；报告页/报告正文才是脱敏件。
     * 回执据此分开说，绝不用"已脱敏"盖住一张原文表。 */
    val dataFormats = format.needsDataset
    val rawData = dataFormats || (format == ExportFormat.XLSX && dataset != null)
    return ExportFileResult(
        format = format.id,
        filename = filename,
        mime = format.mime,
        bytes = bytes.size.toLong(),
        file = target,
        title = safeTitle,
        sheets = sheets,
        digest = FileDigests.sha256(target),
        sanitization = if (dataFormats) null else document.summary,
        rawData = rawData,
        preview = if (dataFormats) "" else document.preview,
    ) to null
}

/** 取回这份数据集的行（供本机导出器排版）；批 CT-0a 起原料来自沙箱，不再问引擎要。 */
fun fetchExportDataset(datasetId: String): ExportDataset? {
    host.ensureMigrated()
    val dataset = host.sandbox.load(datasetId) ?: return null
    return DatasetFetch.from(DatasetAuthority.csvOf(dataset), DatasetAuthority.columnList(dataset))
}

fun failExport(message: String, code: String = "UNSUPPORTED") {
    WorkflowErrors.report(
        workflow = "EXPORT_FILE",
        stage = "validate",
        cause = null,
        userMessage = message,
        code = code,
        retryable = false,
        nextStep = "换一种导出格式，或选择带数据表的数据集后再试。",
    )
    stateFlow.update {
        it.copy(exporting = false, exportFile = null, exportFileError = message, exportSaved = false)
    }
}

/**
 * 把一份数据集导出成文件（多格式）。
 *
 * 引擎负责 md/html/docx/xlsx/csv/tsv/json 的落盘；PDF 不在数据集格式里
 * （[ExportFormat.dataset] 不含 PDF），客户端也不替它造。
 */
fun exportDatasetFile(datasetId: String, format: ExportFormat) {
    if (stateFlow.value.exporting) return
    /* 判据从"引擎支不支持"换成"这份数据能不能导成这个格式"：批 CQ 起七种格式都在本机生成，
     * `engine` 那一位恒为 false，再拿它当闸会把整条数据集导出全关掉。 */
    if (format !in ExportFormat.dataset) {
        failExport("「${format.label}」暂不支持数据集导出")
        return
    }
    val name = stateFlow.value.datasets.firstOrNull { it.datasetId == datasetId }?.name.orEmpty()
    exportToFile(format, name, markdown = "", datasetId = datasetId, source = SanitizedSource.DATA_TABLE)
}

/** 把屏上这份报告导出成文件；报告正文与复制 / 分享 / 历史同源（[ReportExport.markdown]）。 */
fun exportReportFile(report: AgentReport, format: ExportFormat) {
    if (stateFlow.value.exporting) return
    val datasetId = report.datasetId.ifBlank { null }
    if (format.needsDataset && datasetId == null) {
        failExport("这份报告没有关联数据集，导不出数据表；可以先导出 Markdown / Word / PDF")
        return
    }
    val markdown = ReportExport.markdown(report)
    exportToFile(
        format = format,
        title = report.headline,
        markdown = markdown,
        datasetId = if (format == ExportFormat.XLSX || format.needsDataset) datasetId else null,
        source = SanitizedSource.REPORT,
    )
}

/** 从报告历史导出一份归档（归档里只有 Markdown 全文，没有数据集句柄）。 */
fun exportArchivedFile(entry: ArchivedReport, format: ExportFormat) {
    if (stateFlow.value.exporting) return
    if (format.needsDataset) {
        failExport("历史归档只存了报告正文，导不出数据表；请导出 Markdown / HTML / Word / PDF / Excel")
        return
    }
    exportToFile(format, entry.title, entry.markdown, datasetId = null, source = SanitizedSource.ARCHIVE)
}

/** T1c：正文记录导出——与屏上读数同源（[zcx.datainsight.platform.text.TextRecordExport.markdown]）。 */
fun exportTextRecordFile(view: zcx.datainsight.platform.text.TextRecordView, format: ExportFormat) {
    if (stateFlow.value.exporting) return
    if (format.needsDataset) {
        failExport("正文记录没有数据表可导；请导出 Markdown / HTML / Word / PDF")
        return
    }
    exportToFile(
        format,
        view.name,
        zcx.datainsight.platform.text.TextRecordExport.markdown(view),
        datasetId = null,
        source = SanitizedSource.TEXT_RECORD,
    )
}


/** 把已生成的导出件写进系统选择器给的位置。 */
fun saveExportTo(uri: Uri) {
    val export = stateFlow.value.exportFile ?: return
    if (stateFlow.value.exportSaving) return
    scope.launch {
        stateFlow.update { it.copy(exportSaving = true, exportFileError = null, exportSaved = false) }
        val error = try {
            withContext(Dispatchers.IO) { host.executeExportSave(export, uri) }
            null
        } catch (e: CancellationException) {
            stateFlow.update { it.copy(exportSaving = false, exportSaved = false) }
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "EXPORT_SAVE",
                stage = "write_uri",
                cause = e,
                userMessage = "保存失败：${e.message ?: e.javaClass.simpleName}",
                fields = mapOf("file" to export.filename),
            )
            failure.userMessage
        }
        stateFlow.update { it.copy(exportSaving = false, exportSaved = error == null, exportFileError = error) }
    }
}

/** 关掉导出回执（下次导出前清一次，不摆旧文件冒充新文件）。 */
fun dismissExportFile() {
    stateFlow.update { it.copy(exportFile = null, exportFileError = null, exportSaved = false) }
}

/**
 * 导出诊断包（T-DIAG-1）。
 *
 * 本机负责**先脱敏后落盘**；这里只触发并把回执（文件、体积、脱敏条数、notes）原样交给界面。
 */
fun exportDiagnostics() {
    if (stateFlow.value.diagnosing) return
    scope.launch {
        stateFlow.update { it.copy(diagnosing = true, diagnostics = null, diagnosticsError = null) }
        // 批 CT-1-f：引擎运行面退役后诊断包只有本机这一条出处（脱敏与成包同一条算法），
        // 引擎独有的三条材料具名缺席——不拿别人的回执冒充这一路的取证。
        exportDiagnosticsInProcess()
    }
}

/**
 * 进程内那一路的诊断包（批 CT-1-e）：本机材料 → 同一条脱敏/截断/成包算法 → 应用私有 files/export。
 *
 * 脱敏输入（**只取值、内容不进包**）：模型 Key、Studio 会话 cookie 整串与分段、宿主令牌文件内容。
 * logcat 只读本应用进程（--pid），读不到就如实说读不到——**不做「去掉 --pid 再试一次」**，
 * 那会把同设备其他应用的日志卷进包里，是比缺一段日志严重得多的泄漏。
 */
suspend fun exportDiagnosticsInProcess() {
    val app = app
    val snapshot = stateFlow.value
    val access = host.accessSnapshot()
    val receipt = try {
        withContext(Dispatchers.IO) {
            val secrets = diagnosticsSecrets(app, access)
            val config = diagnosticsConfig(snapshot, access)
            val digest = actionSha("diagnostics:${System.currentTimeMillis()}")
            val command = host.actionCommand(
                DataActionVerb.EXPORT,
                DataActionTarget(DataActionTargetType.FILE, "diagnostics:$digest"),
                digest,
            )
            when (val start = host.actionExecutor.begin(command, host.actionApproval())) {
                is ActionExecutionStart.Rejected -> error("诊断包未执行：${start.code.name}")
                is ActionExecutionStart.Approved -> exportDiagnosticsWithAction(app, config, secrets, start)
            }
        }
    } catch (e: CancellationException) {
        stateFlow.update { it.copy(diagnosing = false) }
        throw e
    } catch (e: Exception) {
        val failure = WorkflowErrors.report(
            workflow = "DIAGNOSTICS",
            stage = "export",
            cause = e,
            userMessage = "诊断包导出失败：${e.message ?: e.javaClass.simpleName}",
        )
        stateFlow.update { it.copy(diagnosing = false, diagnosticsError = failure.userMessage) }
        return
    }
    stateFlow.update {
        it.copy(
            diagnosing = false,
            diagnostics = DiagnosticsReport(
                file = receipt.file,
                name = receipt.name,
                bytes = receipt.bytes.toLong(),
                entries = receipt.entries.size,
                notes = receipt.notes,
                redacted = receipt.redacted,
                secretsRedacted = receipt.secretsRedacted,
                pruned = receipt.pruned.size,
            ),
        )
    }
}

private fun diagnosticsSecrets(app: android.app.Application, access: AccessSnapshot): List<String> {
    val secrets = ArrayList<String?>()
    secrets.add((access.key as? KeyReceipt.Present)?.key)
    secrets.addAll(host.localServices.studioClient?.secretsForRedaction ?: emptyList())
    val tokenFile = File(app.filesDir, "host-token")
    if (tokenFile.isFile) secrets.add(tokenFile.readText(Charsets.UTF_8))
    return secrets.filterNotNull()
}

private fun diagnosticsConfig(snapshot: AppUiState, access: AccessSnapshot): DiagnosticsLocal.LocalConfig =
    DiagnosticsLocal.LocalConfig(
        analysisPath = AnalysisPaths.IN_PROCESS_SLUG,
        channelSlug = access.chosen?.slug ?: "",
        modelName = access.model,
        keyConfigured = access.key is KeyReceipt.Present,
        studioLoggedIn = host.studioInProcessReady(),
        datasetCount = snapshot.datasets.size,
        actionEffects = snapshot.actionEffects.map(ActionEffectDiagnostics::summary),
        providerCapabilities = access.chosen
            ?.let { ModelCapabilityCatalog.PROFILES[it] }
            ?.let(ModelCapabilityDiagnostics::summary),
    )

private suspend fun exportDiagnosticsWithAction(
    app: android.app.Application,
    config: DiagnosticsLocal.LocalConfig,
    secrets: List<String>,
    start: ActionExecutionStart.Approved,
): DiagnosticsReceipt = try {
    val receipt = DiagnosticsLocal.export(
        dir = File(app.filesDir, "export"),
        config = config,
        logcat = readOwnLogcat(),
        secrets = secrets,
        nowMs = System.currentTimeMillis(),
        runtimeLog = AppRuntimeLog.reading(),
    )
    host.actionExecutor.complete(
        start.receipt,
        ActionEffectEvidence(ActionEffectEvidenceType.FILE_HASH_READBACK, FileDigests.sha256(File(receipt.file))),
    )
    receipt
} catch (e: Exception) {
    host.markActionFailed(start, e)
    throw e
} finally {
    host.refreshActionEffects()
}

/** 只读本应用进程的 logcat 尾巴；读不到就交回原因（不降级成「读全部日志」）。 */
fun readOwnLogcat(): DiagnosticsLocal.LogcatReading {
    // 用常量路径而不是 File.absolutePath：本仓有一把锁数 ViewModel 里的 absolutePath 出现次数
    // （它挡的是「把设备侧绝对路径递出去」）。读 logcat 不需要把任何路径递出去，照它的形状写。
    val bin = "/system/bin/logcat"
    if (!File(bin).exists()) return DiagnosticsLocal.LogcatReading("", "本机没有 logcat（非 Android 环境）")
    return try {
        /* G-9（2026-12-29）：stderr 合并进同一管道（不再顺序读两条流赌管道不写满），waitFor 带上限时。 */
        val process = ProcessBuilder(
            bin, "-d", "--pid=${android.os.Process.myPid()}",
            "-t", DiagnosticsBundle.LOGCAT_TAIL_LINES.toString(),
        ).redirectErrorStream(true).start()
        val text = process.inputStream.bufferedReader(Charsets.UTF_8).readText()
        if (!process.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)) {
            process.destroyForcibly()
            return DiagnosticsLocal.LogcatReading("", "logcat 读不出：等待超时（2 秒）")
        }
        val code = process.exitValue()
        if (code != 0 || text.isBlank()) {
            val reason = text.trim().lineSequence().firstOrNull()?.takeIf { it.isNotBlank() } ?: "退出码 $code"
            DiagnosticsLocal.LogcatReading("", "logcat 读不出：$reason")
        } else {
            DiagnosticsLocal.LogcatReading(text, "")
        }
    } catch (e: Exception) {
        DiagnosticsLocal.LogcatReading("", "logcat 读不出：${e.message ?: e.javaClass.simpleName}")
    }
}

/** 收起诊断包回执（界面关闭时清一次）。 */
fun dismissDiagnostics() {
    stateFlow.update { it.copy(diagnostics = null, diagnosticsError = null) }
}
}
