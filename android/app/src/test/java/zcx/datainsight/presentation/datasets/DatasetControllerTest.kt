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
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.domain.repository.DatasetImportOutcome
import zcx.datainsight.platform.domain.repository.DatasetListing
import zcx.datainsight.platform.domain.repository.DatasetImportShape
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase
import zcx.datainsight.platform.SampleFlowCoordinator

@RunWith(RobolectricTestRunner::class)
class DatasetControllerTest {
    private class FakeRepo : DatasetRepository {
        var fail = false
        var listing = DatasetListing(
            items = listOf(Dataset(id = "ds_1", name = "样例", rows = 2, columns = 1, importedAtMs = 1L)),
            problems = emptyList(),
            used = 1,
            capacity = 10,
            directory = "sandbox",
        )
        override fun list(query: String): DatasetListing {
            if (fail) error("BOOM")
            return listing
        }
        override fun importMaterial(name: String, bytes: ByteArray): DatasetImportOutcome =
            DatasetImportOutcome.Rejected("no")
        override fun importProse(name: String, text: String): DatasetImportOutcome =
            DatasetImportOutcome.Rejected("no")
        override fun reimport(datasetId: String, shape: DatasetImportShape): DatasetImportOutcome =
            DatasetImportOutcome.Rejected("no")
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
        var deleted: String? = null
        override fun app(): Application = app
        override fun hostApplication(): HostApplication = app
        override fun migrateOnce(): MigrationReport = MigrationReport(emptyList(), emptyList(), alreadyDone = true)
        override suspend fun runImport(name: String, payload: String, prose: Boolean, metrics: DatasetMetrics): ImportResult =
            error("不应调用")
        override suspend fun runImportMixed(name: String, csv: String, proseText: String, metrics: DatasetMetrics): ImportResult =
            error("不应调用")
        override suspend fun deleteDatasetNow(datasetId: String): Boolean {
            deleted = datasetId
            return true
        }
        override fun selectDataset(datasetId: String) = Unit
        override fun selectAgent(agentId: String) = Unit
        override fun runAgentAnalysis() = Unit
        override fun recognizeImage(uri: Uri, chinese: Boolean) = Unit
    }

    private fun setup(): Triple<DatasetController, MutableStateFlow<AppUiState>, Pair<FakeHost, FakeRepo>> {
        val app = ApplicationProvider.getApplicationContext<HostApplication>()
        val dir = Files.createTempDirectory("di-dataset-test").toFile()
        val state = MutableStateFlow(AppUiState())
        val repo = FakeRepo()
        val host = FakeHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            accessPrefs = FilePrefsStore(File(dir, "prefs")),
            sandbox = DatasetSandbox(File(dir, "sandbox")),
            loadDatasetsUseCase = LoadDatasetsUseCase(repo),
        )
        return Triple(DatasetController(host), state, host to repo)
    }

    @Test
    fun `dismissRunError 清掉错误横幅`() {
        val (controller, state, _) = setup()
        state.value = state.value.copy(runError = "旧错")
        controller.dismissRunError()
        assertEquals(null, state.value.runError)
    }

    @Test
    fun `loadDatasets 把沙箱清单映射进状态`() = runBlocking {
        val (controller, state, _) = setup()
        controller.loadDatasets("")
        withTimeout(3000) { while (state.value.datasetsLoading || state.value.datasets.isEmpty()) delay(10) }
        assertEquals(listOf("ds_1"), state.value.datasets.map { it.datasetId })
        assertEquals(1, state.value.sandboxUsed)
        assertEquals(10, state.value.sandboxCapacity)
        assertEquals("sandbox", state.value.sandboxDir)
        assertEquals(null, state.value.datasetsError)
    }

    @Test
    fun `loadDatasets 失败时给出可读错误并复位加载位`() = runBlocking {
        val (controller, state, pair) = setup()
        pair.second.fail = true
        controller.loadDatasets("")
        withTimeout(3000) { while (state.value.datasetsLoading || state.value.datasetsError == null) delay(10) }
        assertTrue(state.value.datasetsError.orEmpty().contains("读取数据集清单失败"))
        assertFalse(state.value.datasetsLoading)
    }

    @Test
    fun `deleteDataset 走删除并重读清单`() = runBlocking {
        val (controller, state, pair) = setup()
        controller.deleteDataset("ds_1")
        withTimeout(3000) { while (state.value.running || pair.first.deleted == null) delay(10) }
        assertEquals("ds_1", pair.first.deleted)
        assertFalse(state.value.running)
        assertEquals(null, state.value.runError)
    }

    @Test
    fun `deleteProblemRecord 读不出时可见报错并触发重读`() = runBlocking {
        val (controller, state, _) = setup()
        controller.deleteProblemRecord("missing")
        withTimeout(3000) { while (state.value.runError == null) delay(10) }
        assertNotNull(state.value.runError)
    }
}
