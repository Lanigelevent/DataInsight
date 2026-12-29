package zcx.datainsight.presentation.runsupport

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.RequestTag
import zcx.datainsight.platform.RequestKind
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.domain.model.DatasetProblem
import zcx.datainsight.platform.domain.repository.DatasetImportOutcome
import zcx.datainsight.platform.domain.repository.DatasetListing
import zcx.datainsight.platform.domain.repository.DatasetImportShape
import zcx.datainsight.platform.domain.repository.DatasetRepository
import com.stragent.core.csv.ColumnType

@RunWith(RobolectricTestRunner::class)
class RunSupportControllerTest {
    private class FakeRepo : DatasetRepository {
        override fun list(query: String): DatasetListing = DatasetListing(emptyList(), emptyList(), 0, 10, "")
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
        override val runIdentity: RunIdentityCoordinator,
        override val localServices: LocalServices,
        override val datasetRepository: DatasetRepository,
        private val app: Application,
        var input: AnalysisInput? = null,
        var fail: Boolean = false,
    ) : RunSupportHost {
        override var inProcessCanceled: Boolean = false
        var cached: JSONArray? = null
        override fun app(): Application = app
        override suspend fun loadAnalysisInput(datasetId: String): AnalysisInput? {
            if (fail) error("BOOM")
            return input
        }
        override fun refreshSessionCache(jsonArrayOfSessions: JSONArray) { cached = jsonArrayOfSessions }
    }

    private fun host(input: AnalysisInput? = null): FakeHost {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-run-support-test").toFile()
        return FakeHost(
            stateFlow = MutableStateFlow(AppUiState()),
            runIdentity = RunIdentityCoordinator(),
            localServices = LocalServices(dir),
            datasetRepository = FakeRepo(),
            app = app,
            input = input,
        )
    }

    @Test
    fun `beginAnalysisRun 清理上一轮运行态`() {
        val h = host()
        h.stateFlow.value = AppUiState(
            agentRunning = false,
            agentError = "旧错",
            agentStreamText = "旧流",
            agentStreamDamaged = true,
        )
        val c = RunSupportController(h)
        c.beginAnalysisRun()
        assertTrue(h.stateFlow.value.agentRunning)
        assertNull(h.stateFlow.value.agentError)
        assertEquals("", h.stateFlow.value.agentStreamText)
        assertFalse(h.stateFlow.value.agentStreamDamaged)
    }

    @Test
    fun `loadAnalysisDataset 映射输入并在读取失败时返回 null`() = runBlocking {
        val input = AnalysisInput(
            name = "样例",
            importedAtMs = 5L,
            columns = listOf("a"),
            rows = listOf(listOf("1")),
            columnTypes = listOf(ColumnType.NUMBER),
        )
        val h = host(input)
        val c = RunSupportController(h)
        val ds = c.loadAnalysisDataset("ds_1")
        assertNotNull(ds)
        assertEquals("样例", ds?.name)
        assertEquals(1, ds?.rows?.size)

        h.fail = true
        assertNull(c.loadAnalysisDataset("ds_1"))
    }

    @Test
    fun `未取消不落停止 取消后落停止并写状态`() {
        val h = host()
        val c = RunSupportController(h)
        val tag = RequestTag(RequestKind.Followup, 0, 1, "ds_1")
        assertFalse(c.stopFollowupIfCancelled(tag))
        h.inProcessCanceled = true
        assertTrue(c.stopFollowupIfCancelled(tag))
        assertFalse(h.stateFlow.value.followupRunning)
        assertTrue(h.stateFlow.value.agentStopped.orEmpty().contains("已停止"))
    }

    @Test
    fun `recordFollowupMessages 空会话直接返回`() = runBlocking {
        val h = host()
        val c = RunSupportController(h)
        val answer = AgentAnswer(
            agentId = "a", agentName = "智能体", datasetId = "ds_1", datasetName = "样例",
            question = "问题", answer = "答案", reused = false, rerun = false,
            calls = 0, failed = 0, generatedAt = "t",
        )
        c.recordFollowupMessages(null, "问题", answer)
        c.recordFollowupMessages("  ", "问题", answer)
    }

    @Test
    fun `无用量台账时 usageWindowLine 返回空串`() {
        val h = host()
        val c = RunSupportController(h)
        assertEquals("", c.usageWindowLine(System.currentTimeMillis()))
    }
}
