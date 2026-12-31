package zcx.datainsight.presentation.export

import zcx.datainsight.copy

import android.app.Application
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.action.ActionApproval
import zcx.datainsight.platform.action.ActionEffectLedger
import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.action.ActionEffectState
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.action.ActionPreflight
import zcx.datainsight.platform.action.ActionPreflightDecision
import zcx.datainsight.platform.action.DataActionCommand
import zcx.datainsight.platform.action.DataActionContract
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.action.FileActionEffectStore
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.export.ExportDataset
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.presentation.access.AccessSnapshot

/** 1.2.30 M2-2：ExportController 文本/归档/报告/数据集导出、保存、诊断包与密钥收集分支。 */
@RunWith(RobolectricTestRunner::class)
class ExportControllerMoreTest {
    private class FakeHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        private val app: Application,
        override val localServices: LocalServices,
        override val sandbox: DatasetSandbox,
        override val actionExecutor: DataActionExecutor,
        private val dir: File,
    ) : ExportHost {
        var accessKey: String? = null
        var renderThrows: Throwable? = null
        var saveThrows: Throwable? = null
        var buildCalls = 0
        var saves = 0
        private var seq = 0
        override fun app(): Application = app
        override suspend fun accessSnapshot(): AccessSnapshot =
            AccessSnapshot(null, "", "", accessKey?.let { KeyReceipt.Present("fp", it) } ?: KeyReceipt.Absent, false)
        override fun ensureMigrated(): MigrationReport = MigrationReport(emptyList(), emptyList(), alreadyDone = true)
        override fun studioInProcessReady(): Boolean = false
        override fun actionCommand(verb: DataActionVerb, target: DataActionTarget, contentDigest: String): DataActionCommand =
            DataActionCommand("inv-${seq++}", verb, target, contentDigest, 0L)
        override fun actionApproval(): ActionApproval = ActionApproval("ap", 0L, Long.MAX_VALUE, true)
        override fun markActionFailed(start: ActionExecutionStart.Approved, cause: Throwable) = Unit
        override fun refreshActionEffects() = Unit
        override suspend fun executeExportSave(export: ExportFileResult, uri: Uri): ActionEffectReceipt {
            saveThrows?.let { throw it }
            saves++
            return ActionEffectReceipt(
                schemaVersion = DataActionContract.SCHEMA_VERSION,
                invocationId = "inv-save",
                verb = DataActionVerb.EXPORT,
                target = DataActionTarget(DataActionTargetType.FILE, export.filename),
                contentDigest = export.digest,
                state = ActionEffectState.APPLIED,
                requestedAt = 0L,
                startedAt = 0L,
                finishedAt = 1L,
                reasonCode = null,
                evidence = null,
            )
        }
        override fun renderExport(formatId: String, document: SanitizedReportDocument, dataset: ExportDataset?): ByteArray {
            renderThrows?.let { throw it }
            return byteArrayOf(1, 2, 3)
        }
        override suspend fun executeExportBuild(
            target: DataActionTarget,
            contentDigest: String,
            build: () -> Pair<ExportFileResult?, String?>,
        ): Pair<ExportFileResult?, String?> {
            buildCalls++
            return build()
        }
    }

    private class Ctx(
        val controller: ExportController,
        val state: MutableStateFlow<AppUiState>,
        val host: FakeHost,
        val app: Application,
        val dir: File,
    )

    private fun setup(): Ctx {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-export-more").toFile().apply { mkdirs() }
        val state = MutableStateFlow(AppUiState())
        val ledger = ActionEffectLedger(FileActionEffectStore(File(dir, "effects")))
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> ActionPreflightDecision.Approved })
        val host = FakeHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            localServices = LocalServices(dir),
            sandbox = DatasetSandbox(File(dir, "sandbox")),
            actionExecutor = executor,
            dir = dir,
        )
        return Ctx(ExportController(host), state, host, app, dir)
    }

    private suspend fun waitUntil(tag: String, cond: () -> Boolean) {
        withTimeout(5000) { while (!cond()) delay(10) }
    }

    private fun report(datasetId: String = "") = AgentReport(
        agentId = "a", agentName = "智能体", datasetId = datasetId, datasetName = "销售",
        goal = "", report = "## 结论\n\n正文", steps = emptyList(), calls = 0, failed = 0,
        degraded = false, generatedAt = "t",
    )

    @Test
    fun `正文记录与归档导出 数据表被拒 正文格式成功 进行中忽略`() = runBlocking {
        val ctx = setup()
        val view = TextRecordView.of("ds_1", "季度综述", "第一段正文。\n\n第二段正文。")
        ctx.controller.exportTextRecordFile(view, ExportFormat.CSV)
        assertTrue(ctx.state.value.exportFileError.orEmpty().contains("正文记录没有数据表可导"))
        assertNull(ctx.state.value.exportFile)

        ctx.state.value = ctx.state.value.copy(exporting = true, exportFileError = null)
        ctx.controller.exportTextRecordFile(view, ExportFormat.MD)
        delay(30)
        assertNull(ctx.state.value.exportFile)
        assertNull(ctx.state.value.exportFileError)

        ctx.state.value = ctx.state.value.copy(exporting = false)
        ctx.controller.exportTextRecordFile(view, ExportFormat.MD)
        waitUntil("text export") { !ctx.state.value.exporting && ctx.state.value.exportFile != null }
        assertNull(ctx.state.value.exportFileError)
        assertEquals("季度综述", ctx.state.value.exportFile!!.title)

        val archived = ArchivedReport("r1", 1L, "归档标题", "规则", "## 结论\n\n正文")
        ctx.state.value = AppUiState()
        ctx.controller.exportArchivedFile(archived, ExportFormat.CSV)
        assertTrue(ctx.state.value.exportFileError.orEmpty().contains("历史归档只存了报告正文"))
        ctx.state.value = AppUiState(exporting = true)
        ctx.controller.exportArchivedFile(archived, ExportFormat.MD)
        delay(30)
        assertNull(ctx.state.value.exportFile)
        ctx.state.value = AppUiState()
        ctx.controller.exportArchivedFile(archived, ExportFormat.MD)
        waitUntil("archive export") { !ctx.state.value.exporting && ctx.state.value.exportFile != null }
        assertNull(ctx.state.value.exportFileError)
        assertEquals("归档标题", ctx.state.value.exportFile!!.title)
    }

    @Test
    fun `报告导出校验无数据集 缺数据集 与 XLSX 成功路径`() = runBlocking {
        val ctx = setup()
        ctx.controller.exportReportFile(report(), ExportFormat.CSV)
        assertTrue(ctx.state.value.exportFileError.orEmpty().contains("没有关联数据集"))

        ctx.state.value = AppUiState()
        ctx.controller.exportReportFile(report("ds_000000000001"), ExportFormat.CSV)
        waitUntil("missing dataset") { !ctx.state.value.exporting && ctx.state.value.exportFileError != null }
        assertTrue(ctx.state.value.exportFileError.orEmpty().contains("这份数据集已经不在本机"))

        ctx.state.value = AppUiState()
        val ok = ctx.host.sandbox.import("销售.csv", "名称,值\nA,1", 1000L, metrics = DatasetMetrics(tableCount = 1)) as ImportResult.Ok
        ctx.controller.exportReportFile(report(ok.entry.id), ExportFormat.XLSX)
        waitUntil("xlsx export") { !ctx.state.value.exporting && ctx.state.value.exportFile != null }
        val file = ctx.state.value.exportFile!!
        assertNull(ctx.state.value.exportFileError)
        assertEquals(listOf("报告", "数据"), file.sheets)
        assertTrue(file.rawData)
        assertNotNull(file.sanitization)
        assertTrue(file.file.isFile)
    }

    @Test
    fun `数据集导出成功给原文标记 渲染异常转成可读错误`() = runBlocking {
        val ctx = setup()
        val ok = ctx.host.sandbox.import("销售.csv", "名称,值\nA,1", 1000L, metrics = DatasetMetrics(tableCount = 1)) as ImportResult.Ok
        ctx.state.value = AppUiState(
            datasets = listOf(
                DatasetSummary(ok.entry.id, "销售表", 1, 2, 1000L, false, format = "csv"),
            ),
        )
        ctx.controller.exportDatasetFile(ok.entry.id, ExportFormat.CSV)
        waitUntil("dataset export") { !ctx.state.value.exporting && (ctx.state.value.exportFile != null || ctx.state.value.exportFileError != null) }
        assertNull("dataset export error: ${ctx.state.value.exportFileError}", ctx.state.value.exportFileError)
        val file = ctx.state.value.exportFile!!
        assertTrue(file.rawData)
        assertNull(file.sanitization)
        assertEquals("销售表", file.title)

        ctx.state.value = AppUiState()
        ctx.host.renderThrows = IllegalStateException("渲染炸了")
        ctx.controller.exportDatasetFile(ok.entry.id, ExportFormat.CSV)
        waitUntil("render error") { !ctx.state.value.exporting && (ctx.state.value.exportFile != null || ctx.state.value.exportFileError != null) }
        assertTrue(ctx.state.value.exportFileError.orEmpty().contains("渲染炸了"))
        assertNull(ctx.state.value.exportFile)
    }

    @Test
    fun `保存导出件成功 失败 进行中保护与关闭回执`() = runBlocking {
        val ctx = setup()
        val export = ExportFileResult(
            format = "md", filename = "a.md", mime = "text/markdown", bytes = 3,
            file = File(ctx.dir, "a.md").apply { writeBytes(byteArrayOf(1, 2, 3)) },
            title = "标题", digest = "d".repeat(64),
        )
        val uri = Uri.parse("content://di/out.md")
        ctx.controller.saveExportTo(uri)
        assertNull(ctx.state.value.exportFileError)

        ctx.state.value = AppUiState(exportFile = export, exportSaving = true)
        ctx.controller.saveExportTo(uri)
        delay(30)
        assertEquals(0, ctx.host.saves)

        ctx.state.value = AppUiState(exportFile = export)
        ctx.controller.saveExportTo(uri)
        waitUntil("saved") { ctx.state.value.exportSaved }
        assertNull(ctx.state.value.exportFileError)
        assertEquals(1, ctx.host.saves)

        ctx.state.value = AppUiState(exportFile = export)
        ctx.host.saveThrows = IllegalStateException("写不进去")
        ctx.controller.saveExportTo(uri)
        waitUntil("save error") { !ctx.state.value.exportSaving && ctx.state.value.exportFileError != null }
        assertFalse(ctx.state.value.exportSaved)
        assertTrue(ctx.state.value.exportFileError.orEmpty().contains("保存失败"))
        assertTrue(ctx.state.value.exportFileError.orEmpty().contains("写不进去"))

        ctx.controller.dismissExportFile()
        assertNull(ctx.state.value.exportFile)
        assertNull(ctx.state.value.exportFileError)
        assertFalse(ctx.state.value.exportSaved)
    }

    @Test
    fun `密钥收集包含模型 Key 与宿主令牌文件`() = runBlocking {
        val ctx = setup()
        ctx.host.accessKey = "sk-secret-value"
        File(ctx.app.filesDir, "host-token").apply {
            parentFile?.mkdirs()
            writeText("host-token-value")
        }
        val secrets = ctx.controller.reportExportSecrets()
        assertTrue(secrets.contains("sk-secret-value"))
        assertTrue(secrets.contains("host-token-value"))
    }

    @Test
    fun `本机无 logcat 时候如实返回原因 诊断开关可复位`() {
        val ctx = setup()
        val reading = ctx.controller.readOwnLogcat()
        assertTrue(reading.text.isEmpty())
        assertTrue(reading.note.isNotBlank())

        ctx.state.value = AppUiState(diagnostics = zcx.datainsight.platform.DiagnosticsReport("f", "n", 1, 1, emptyList(), true, 0, 0), diagnosticsError = "旧错")
        ctx.controller.dismissDiagnostics()
        assertNull(ctx.state.value.diagnostics)
        assertNull(ctx.state.value.diagnosticsError)

        ctx.state.value = AppUiState(diagnosing = true, diagnosticsError = "旧错")
        ctx.controller.exportDiagnostics()
        assertEquals("旧错", ctx.state.value.diagnosticsError)
    }

    @Test
    fun `诊断包导出成功产出回执`() = runBlocking {
        val ctx = setup()
        ctx.controller.exportDiagnostics()
        waitUntil("diagnostics") { !ctx.state.value.diagnosing && (ctx.state.value.diagnostics != null || ctx.state.value.diagnosticsError != null) }
        val report = ctx.state.value.diagnostics
        assertNotNull(ctx.state.value.diagnosticsError ?: "应有回执", report)
        assertTrue(report!!.entries > 0)
        assertTrue(report.redacted)
        assertTrue(File(report.file).isFile)
    }
}
