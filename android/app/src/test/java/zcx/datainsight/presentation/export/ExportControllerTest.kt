package zcx.datainsight.presentation.export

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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.action.ActionApproval
import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.action.ActionPreflight
import zcx.datainsight.platform.action.ActionPreflightDecision
import zcx.datainsight.platform.action.DataActionCommand
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.action.ActionEffectLedger
import zcx.datainsight.platform.action.FileActionEffectStore
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.export.ExportDataset
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource
import zcx.datainsight.presentation.access.AccessSnapshot

@RunWith(RobolectricTestRunner::class)
class ExportControllerTest {
    private class FakeHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        private val app: Application,
        override val localServices: LocalServices,
        override val sandbox: DatasetSandbox,
        override val actionExecutor: DataActionExecutor,
    ) : ExportHost {
        override fun app(): Application = app
        override suspend fun accessSnapshot(): AccessSnapshot =
            AccessSnapshot(chosen = null, base = "", model = "", key = KeyReceipt.Absent, amooEnabled = false)
        override fun ensureMigrated(): MigrationReport = MigrationReport(emptyList(), emptyList(), alreadyDone = true)
        override fun studioInProcessReady(): Boolean = false
        override fun actionCommand(
            verb: DataActionVerb,
            target: DataActionTarget,
            contentDigest: String,
        ): DataActionCommand = DataActionCommand("inv-1", verb, target, contentDigest, 0L)
        override fun actionApproval(): ActionApproval = ActionApproval("ap-1", 0L, Long.MAX_VALUE, true)
        override fun markActionFailed(start: ActionExecutionStart.Approved, cause: Throwable) = Unit
        override fun refreshActionEffects() = Unit
        override suspend fun executeExportSave(export: ExportFileResult, uri: Uri): ActionEffectReceipt =
            throw IllegalStateException("not used")
        override fun renderExport(formatId: String, document: SanitizedReportDocument, dataset: ExportDataset?): ByteArray =
            byteArrayOf(1, 2, 3)
        override suspend fun executeExportBuild(
            target: DataActionTarget,
            contentDigest: String,
            build: () -> Pair<ExportFileResult?, String?>,
        ): Pair<ExportFileResult?, String?> = build()
    }

    private fun setup(): Pair<ExportController, MutableStateFlow<AppUiState>> {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-export-test").toFile()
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
        )
        return ExportController(host) to state
    }

    private fun report() = AgentReport(
        agentId = "a",
        agentName = "智能体",
        datasetId = "",
        datasetName = "",
        goal = "",
        report = "正文",
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "t",
    )

    @Test
    fun `导出报告需要数据表但无关联数据集时给出可读错误`() {
        val (controller, state) = setup()
        controller.exportReportFile(report(), ExportFormat.CSV)
        assertTrue(state.value.exportFileError.orEmpty().contains("没有关联数据集"))
        assertNull(state.value.exportFile)
        controller.dismissExportFile()
        assertNull(state.value.exportFileError)
    }

    @Test
    fun `归档只存正文 数据表格式被拒`() {
        val (controller, state) = setup()
        val entry = ArchivedReport(id = "a", savedAt = 1, title = "t", subtitle = "s", markdown = "正文")
        controller.exportArchivedFile(entry, ExportFormat.CSV)
        assertTrue(state.value.exportFileError.orEmpty().contains("历史归档只存了报告正文"))
    }

    @Test
    fun `数据集不支持的格式给出可读错误`() {
        val (controller, state) = setup()
        controller.exportDatasetFile("ds_1", ExportFormat.PDF)
        assertTrue(state.value.exportFileError.orEmpty().contains("暂不支持数据集导出"))
    }

    @Test
    fun `无导出件时保存直接返回`() {
        val (controller, state) = setup()
        controller.saveExportTo(Uri.parse("content://example/x"))
        assertNull(state.value.exportFile)
        assertNull(state.value.exportFileError)
    }

    @Test
    fun `报告文本导出先脱敏再落回执`() = runBlocking {
        val (controller, state) = setup()
        controller.exportToFile(
            format = ExportFormat.MD,
            title = "回访 13800138000",
            markdown = "客户 13800138000 的正文",
            datasetId = null,
            source = SanitizedSource.REPORT,
        )
        withTimeout(5000) { while (state.value.exporting || state.value.exportFile == null) delay(10) }
        val file = state.value.exportFile
        assertNotNull(file)
        assertNull(state.value.exportFileError)
        assertTrue((file!!.sanitization?.totalHits ?: 0) >= 1)
        assertTrue(file.safetyLines.isNotEmpty())
    }
}
