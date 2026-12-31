package zcx.datainsight.presentation.datasets

import zcx.datainsight.copy

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import java.io.ByteArrayInputStream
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
import org.robolectric.Shadows
import zcx.datainsight.AppUiState
import zcx.datainsight.AppViewModel
import zcx.datainsight.HostApplication
import zcx.datainsight.platform.AgentProfile
import zcx.datainsight.platform.DeviceCap
import zcx.datainsight.platform.DeviceCapWording
import zcx.datainsight.platform.SampleFlowCoordinator
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.InProcessAgents
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.ReimportShape
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.domain.repository.DatasetImportOutcome
import zcx.datainsight.platform.domain.repository.DatasetImportShape
import zcx.datainsight.platform.domain.repository.DatasetListing
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase

/** 1.2.30 M2-2：DatasetController 重导、文件/分享导入各路由、样例动线与删除异常分支。 */
@RunWith(RobolectricTestRunner::class)
class DatasetControllerExtraTest {
    private class FakeRepo : DatasetRepository {
        override fun list(query: String): DatasetListing = DatasetListing(emptyList(), emptyList(), used = 0, capacity = 10, directory = "sandbox")
        override fun importMaterial(name: String, bytes: ByteArray): DatasetImportOutcome = DatasetImportOutcome.Rejected("no")
        override fun importProse(name: String, text: String): DatasetImportOutcome = DatasetImportOutcome.Rejected("no")
        override fun reimport(datasetId: String, shape: DatasetImportShape): DatasetImportOutcome = DatasetImportOutcome.Rejected("no")
        override fun delete(datasetId: String): Boolean = false
        override fun find(datasetId: String): Dataset? = null
        override fun loadAnalysisInput(datasetId: String): AnalysisInput? = null
    }

    private class FakeHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        private val app: HostApplication,
        override val accessPrefs: FilePrefsStore,
        override val sandbox: DatasetSandbox,
        override val loadDatasetsUseCase: LoadDatasetsUseCase,
        override val sampleFlow: SampleFlowCoordinator,
    ) : DatasetHost {
        var importResult: ImportResult = ImportResult.Rejected("不应调用")
        var mixedResult: ImportResult = ImportResult.Rejected("不应调用")
        var importThrows: Throwable? = null
        var deleteThrows: Throwable? = null
        var deleted: String? = null
        var selectedDataset: String? = null
        var selectedAgent: String? = null
        var runs = 0
        val recognized = mutableListOf<Pair<String, Boolean>>()
        override fun app(): Application = app
        override fun hostApplication(): HostApplication = app
        override fun migrateOnce(): MigrationReport = MigrationReport(emptyList(), emptyList(), alreadyDone = true)
        override suspend fun runImport(name: String, payload: String, prose: Boolean, metrics: DatasetMetrics): ImportResult {
            importThrows?.let { throw it }
            return importResult
        }
        override suspend fun runImportMixed(name: String, csv: String, proseText: String, metrics: DatasetMetrics): ImportResult = mixedResult
        override suspend fun deleteDatasetNow(datasetId: String): Boolean {
            deleteThrows?.let { throw it }
            deleted = datasetId
            return true
        }
        override fun selectDataset(datasetId: String) { selectedDataset = datasetId }
        override fun selectAgent(agentId: String) { selectedAgent = agentId }
        override fun runAgentAnalysis() { runs += 1 }
        override fun recognizeImage(uri: Uri, chinese: Boolean) { recognized.add(uri.toString() to chinese) }
    }

    private class Ctx(
        val controller: DatasetController,
        val state: MutableStateFlow<AppUiState>,
        val host: FakeHost,
        val app: HostApplication,
        val dir: File,
    )

    private fun setup(agents: List<AgentProfile> = listOf(InProcessAgents.profile())): Ctx {
        val app = ApplicationProvider.getApplicationContext<HostApplication>()
        val dir = Files.createTempDirectory("di-ds-extra").toFile().apply { mkdirs() }
        val state = MutableStateFlow(AppUiState())
        val sandbox = DatasetSandbox(File(dir, "sandbox"))
        val host = FakeHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            accessPrefs = FilePrefsStore(File(dir, "prefs")),
            sandbox = sandbox,
            loadDatasetsUseCase = LoadDatasetsUseCase(FakeRepo()),
            sampleFlow = SampleFlowCoordinator { agents },
        )
        return Ctx(DatasetController(host), state, host, app, dir)
    }

    private suspend fun waitUntil(tag: String, cond: () -> Boolean) {
        withTimeout(5000) { while (!cond()) delay(10) }
    }

    private fun register(ctx: Ctx, uri: Uri, bytes: ByteArray) {
        Shadows.shadowOf(ctx.app.contentResolver).registerInputStream(uri, ByteArrayInputStream(bytes))
    }

    @Test
    fun `importDataset 异常路径写可读错误并复位运行位`() = runBlocking {
        val ctx = setup()
        ctx.host.importThrows = IllegalStateException("磁盘坏")
        ctx.controller.importDataset("坏材料", "名称,值\nA,1")
        waitUntil("error") { !ctx.state.value.running && ctx.state.value.runError != null }
        assertTrue(ctx.state.value.runError.orEmpty().contains("磁盘坏"))
        assertTrue(ctx.state.value.fileImportNotice.isEmpty())
    }

    @Test
    fun `reimportDataset 进行中忽略 拒绝报错 成功给回执`() = runBlocking {
        val ctx = setup()
        ctx.state.value = ctx.state.value.copy(fileImporting = true)
        ctx.controller.reimportDataset("ds_000000000001", ReimportShape.TABLE)
        delay(30)
        assertNull(ctx.state.value.fileImportError)
        assertTrue(ctx.state.value.fileImporting)

        ctx.state.value = ctx.state.value.copy(fileImporting = false)
        ctx.controller.reimportDataset("ds_000000000001", ReimportShape.TABLE)
        waitUntil("rejected") { !ctx.state.value.fileImporting && ctx.state.value.fileImportError != null }
        assertTrue(ctx.state.value.fileImportNotice.isEmpty())

        val ok = ctx.host.sandbox.import("data.csv", "名称,值\nA,1", 1000L, metrics = DatasetMetrics(tableCount = 1)) as ImportResult.Ok
        ctx.host.sandbox.attachSource(ok.entry.id, "data.csv", "名称,值\nA,1".toByteArray())
        ctx.state.value = ctx.state.value.copy(fileImportError = null)
        ctx.controller.reimportDataset(ok.entry.id, ReimportShape.TABLE)
        waitUntil("success") { !ctx.state.value.fileImporting && ctx.state.value.fileImportNotice.isNotEmpty() }
        assertNull(ctx.state.value.fileImportError)
        assertTrue(ctx.state.value.fileImportNotice.contains("已按表格重导"))
    }

    @Test
    fun `importFile 表格与正文成功走本机解析并在结束后清理收件箱副本`() = runBlocking {
        val ctx = setup()
        val csvUri = Uri.parse("content://di/sales.csv")
        val csv = "名称,值\nA,1\nB,2"
        register(ctx, csvUri, csv.toByteArray())
        val tableOk = ctx.host.sandbox.import("sales.csv", csv, 1000L, metrics = DatasetMetrics(tableCount = 1)) as ImportResult.Ok
        ctx.host.importResult = tableOk
        ctx.controller.importFile(csvUri)
        waitUntil("table notice") { !ctx.state.value.fileImporting && ctx.state.value.fileImportNotice.isNotEmpty() }
        assertNull(ctx.state.value.fileImportError)
        assertTrue(ctx.state.value.fileImportNotice.contains("已导入"))
        assertFalse(File(ctx.app.filesDir, "inbox/sales.csv").exists())

        val textUri = Uri.parse("content://di/notes.md")
        val text = "第一段正文内容足够长。\n\n第二段正文内容也足够长。"
        register(ctx, textUri, text.toByteArray())
        val proseOk = ctx.host.sandbox.importProse("notes.md", text, 1001L) as ImportResult.Ok
        ctx.host.importResult = proseOk
        ctx.controller.importFile(textUri)
        waitUntil("prose notice") { !ctx.state.value.fileImporting && ctx.state.value.fileImportNotice.contains("已按正文导入") }
        assertNull(ctx.state.value.fileImportError)
    }

    @Test
    fun `importFile 图片路由直接识别 不设导入位`() = runBlocking {
        val ctx = setup()
        val uri = Uri.parse("content://di/photo.png")
        ctx.controller.importFile(uri, chinese = false)
        waitUntil("recognized") { ctx.host.recognized.isNotEmpty() }
        assertEquals(listOf(uri.toString() to false), ctx.host.recognized)
        assertFalse(ctx.state.value.fileImporting)
        assertTrue(ctx.state.value.fileImportNotice.isEmpty())
    }

    @Test
    fun `importFile 拒绝 来源打不开 与进行中重入`() = runBlocking {
        val ctx = setup()
        ctx.state.value = ctx.state.value.copy(fileImporting = true)
        ctx.controller.importFile(Uri.parse("content://di/photo.png"))
        delay(30)
        assertTrue(ctx.host.recognized.isEmpty())
        ctx.state.value = ctx.state.value.copy(fileImporting = false)

        val badUri = Uri.parse("content://di/bad.csv")
        register(ctx, badUri, "名称,值\nA,1".toByteArray())
        ctx.host.importResult = ImportResult.Rejected("坏表格")
        ctx.controller.importFile(badUri)
        waitUntil("rejected") { !ctx.state.value.fileImporting && ctx.state.value.fileImportError != null }
        assertTrue(ctx.state.value.fileImportError.orEmpty().contains("坏表格"))

        ctx.state.value = ctx.state.value.copy(fileImportError = null)
        ctx.controller.importFile(Uri.parse("content://di/missing.csv"))
        waitUntil("copy error") { !ctx.state.value.fileImporting && ctx.state.value.fileImportError != null }
        assertTrue(ctx.state.value.fileImportError.orEmpty().isNotBlank())
    }

    @Test
    fun `handleShare 路由未受信 不支持 图片 与文本`() = runBlocking {
        val ctx = setup()
        ctx.controller.handleShare(Uri.parse("file:///tmp/a.csv"), null)
        assertEquals(DeviceCapWording.Share.UNTRUSTED_URI, ctx.state.value.fileImportNotice)

        ctx.state.value = ctx.state.value.copy(fileImportNotice = "")
        ctx.controller.handleShare(Uri.parse("content://di/a.bin"), null)
        waitUntil("unsupported") { ctx.state.value.fileImportNotice == DeviceCapWording.Share.route(DeviceCap.ShareRoute.UNSUPPORTED) }

        ctx.controller.handleShare(Uri.parse("content://di/pic.png"), null)
        waitUntil("image") { ctx.host.recognized.isNotEmpty() }
        assertEquals(listOf("content://di/pic.png" to true), ctx.host.recognized)

        val text = "分享的一段正文内容。\n\n第二段内容。"
        val textUri = Uri.parse("content://di/note.txt")
        register(ctx, textUri, text.toByteArray())
        val ok = ctx.host.sandbox.importProse("分享", text, 1002L) as ImportResult.Ok
        ctx.host.importResult = ok
        ctx.controller.handleShare(textUri, text)
        waitUntil("text share") { ctx.state.value.fileImportNotice.contains("分享") || ctx.state.value.runError != null }
        assertTrue(ctx.state.value.runError ?: "", ctx.state.value.runError == null)
        assertTrue(ctx.state.value.fileImportNotice.isNotEmpty())
    }

    @Test
    fun `deleteDataset 异常写错误并复位`() = runBlocking {
        val ctx = setup()
        ctx.host.deleteThrows = IllegalStateException("删不掉")
        ctx.controller.deleteDataset("ds_000000000001")
        waitUntil("delete error") { !ctx.state.value.running && ctx.state.value.runError != null }
        assertTrue(ctx.state.value.runError.orEmpty().contains("删除数据集失败"))
        assertTrue(ctx.state.value.runError.orEmpty().contains("删不掉"))
    }

    @Test
    fun `样例导入成功交给智能体并在消费后复位 失败则留在原地`() = runBlocking {
        val ctx = setup()
        val ok = ctx.host.sandbox.import(
            AppViewModel.SAMPLE_NAME, AppViewModel.SAMPLE_CSV, 1000L, metrics = DatasetMetrics(tableCount = 1),
        ) as ImportResult.Ok
        ctx.host.importResult = ok
        ctx.controller.importSampleAndAnalyze()
        waitUntil("handoff") {
            ctx.state.value.sampleImportSucceeded && !ctx.state.value.sampleImporting && ctx.host.runs == 1
        }
        assertEquals(ok.entry.id, ctx.host.selectedDataset)
        assertEquals(InProcessAgents.profile().id, ctx.host.selectedAgent)
        assertEquals(1, ctx.host.runs)
        assertTrue(ctx.controller.consumeSampleImport())
        assertFalse(ctx.controller.consumeSampleImport())
        assertFalse(ctx.state.value.sampleImportSucceeded)

        val failing = setup(agents = emptyList())
        val ok2 = failing.host.sandbox.import(
            AppViewModel.SAMPLE_NAME, AppViewModel.SAMPLE_CSV, 1000L, metrics = DatasetMetrics(tableCount = 1),
        ) as ImportResult.Ok
        failing.host.importResult = ok2
        failing.controller.importSampleAndAnalyze()
        waitUntil("stay error") { !failing.state.value.sampleImporting && failing.state.value.sampleImportError.isNotEmpty() }
        assertFalse(failing.state.value.sampleImportSucceeded)
        assertEquals(0, failing.host.runs)
        assertFalse(failing.controller.consumeSampleImport())
        failing.controller.dismissSampleImportError()
        assertEquals("", failing.state.value.sampleImportError)

        val rejected = setup()
        rejected.host.importResult = ImportResult.Rejected("样例损坏")
        rejected.controller.importSampleAndAnalyze()
        waitUntil("rejected sample") { !rejected.state.value.sampleImporting && rejected.state.value.sampleImportError.isNotEmpty() }
        assertTrue(rejected.state.value.sampleImportError.contains("样例损坏"))
    }
}
