package zcx.datainsight.presentation.datasets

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
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.HostApplication
import zcx.datainsight.platform.SampleFlowCoordinator
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.domain.repository.DatasetImportOutcome
import zcx.datainsight.platform.domain.repository.DatasetImportShape
import zcx.datainsight.platform.domain.repository.DatasetListing
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase

/** 1.2.29 M2-2：DatasetController 粘贴导入三档与失败/取消入口直测。 */
@RunWith(RobolectricTestRunner::class)
class DatasetControllerMoreTest {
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
    ) : DatasetHost {
        override val sampleFlow = SampleFlowCoordinator { emptyList() }
        var importResult: ImportResult = ImportResult.Rejected("不应调用")
        var mixedResult: ImportResult = ImportResult.Rejected("不应调用")
        override fun app(): Application = app
        override fun hostApplication(): HostApplication = app
        override fun migrateOnce(): MigrationReport = MigrationReport(emptyList(), emptyList(), alreadyDone = true)
        override suspend fun runImport(name: String, payload: String, prose: Boolean, metrics: DatasetMetrics): ImportResult = importResult
        override suspend fun runImportMixed(name: String, csv: String, proseText: String, metrics: DatasetMetrics): ImportResult = mixedResult
        override suspend fun deleteDatasetNow(datasetId: String): Boolean = true
        override fun selectDataset(datasetId: String) = Unit
        override fun selectAgent(agentId: String) = Unit
        override fun runAgentAnalysis() = Unit
        override fun recognizeImage(uri: Uri, chinese: Boolean) = Unit
    }

    private fun setup(): Triple<DatasetController, MutableStateFlow<AppUiState>, FakeHost> {
        val app = ApplicationProvider.getApplicationContext<HostApplication>()
        val dir = Files.createTempDirectory("di-ds-more").toFile().apply { mkdirs() }
        val state = MutableStateFlow(AppUiState())
        val sandbox = DatasetSandbox(File(dir, "sandbox"))
        val host = FakeHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            accessPrefs = FilePrefsStore(File(dir, "prefs")),
            sandbox = sandbox,
            loadDatasetsUseCase = LoadDatasetsUseCase(FakeRepo()),
        )
        return Triple(DatasetController(host), state, host)
    }

    private suspend fun waitDone(state: MutableStateFlow<AppUiState>, tag: String) {
        withTimeout(5000) { while (state.value.running) delay(10) }
        assertFalse(tag, state.value.running)
    }

    @Test
    fun `importDataset 表格成功给出回执并刷新清单`() = runBlocking {
        val (controller, state, host) = setup()
        val csv = "名称,值\nA,1\nB,2"
        val seeded = host.sandbox.import("销售.csv", csv, 1000L, metrics = DatasetMetrics(tableCount = 1)) as ImportResult.Ok
        host.importResult = seeded
        controller.importDataset("销售.csv", csv)
        waitDone(state, "应结束导入")
        assertTrue(state.value.runError ?: "", state.value.runError == null)
        assertTrue(state.value.fileImportNotice, state.value.fileImportNotice.contains("销售.csv"))
    }

    @Test
    fun `importDataset 粘贴正文成功走正文回执`() = runBlocking {
        val (controller, state, host) = setup()
        val text = "第一段正文内容没有表格结构。\n\n第二段正文内容也没有表格结构。"
        val seeded = host.sandbox.importProse("笔记", text, 1000L) as ImportResult.Ok
        host.importResult = seeded
        controller.importDataset("笔记", text)
        waitDone(state, "应结束导入")
        assertTrue(state.value.runError ?: "", state.value.runError == null)
        assertTrue(state.value.fileImportNotice, state.value.fileImportNotice.contains("笔记"))
    }

    @Test
    fun `importDataset 被拒时写错误并清空通知`() = runBlocking {
        val (controller, state, host) = setup()
        host.importResult = ImportResult.Rejected("格式不支持")
        controller.importDataset("坏材料", "名称,值\nA,1")
        waitDone(state, "应结束导入")
        assertTrue(state.value.runError.orEmpty().contains("格式不支持"))
        assertTrue(state.value.fileImportNotice.isEmpty())
    }

    @Test
    fun `importDataset 空内容给可读错误且不调用导入`() = runBlocking {
        val (controller, state, host) = setup()
        controller.importDataset("空", "   ")
        waitDone(state, "应结束导入")
        assertNotNull(state.value.runError)
        assertTrue(state.value.fileImportNotice.isEmpty())
    }

    @Test
    fun `dismissFileImportNotice 与 setRecordPageOpen 更新状态`() {
        val (controller, state, _) = setup()
        state.value = state.value.copy(fileImportNotice = "已导入")
        controller.dismissFileImportNotice()
        assertTrue(state.value.fileImportNotice.isEmpty())
        controller.setRecordPageOpen(true)
        assertTrue(state.value.recordPageOpen)
        controller.setRecordPageOpen(false)
        assertFalse(state.value.recordPageOpen)
    }
}
