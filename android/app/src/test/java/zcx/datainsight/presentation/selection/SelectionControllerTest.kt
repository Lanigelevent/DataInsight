package zcx.datainsight.presentation.selection

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.ColumnChoice
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.FilePrefsStore

@RunWith(RobolectricTestRunner::class)
class SelectionControllerTest {
    private class FakeHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        override val prefs: SharedPreferences,
        override val accessPrefs: FilePrefsStore,
    ) : SelectionHost {
        override val runIdentity = RunIdentityCoordinator()
        override val activeClients = ActiveClients()
        override var inProcessCanceled: Boolean = false
        override var roleMemory: Map<String, Map<String, String>> = emptyMap()
        var roleFailure = true
        override suspend fun loadRoleDataset(datasetId: String): com.stragent.core.dataset.Dataset? = null
        override fun reportSpecs(snapshot: AppUiState): List<AnalysisOption> = listOf(
            AnalysisOption("industry", "行业", listOf("ecomm", "retail"), "ecomm"),
        )
    }

    private fun setup(state: AppUiState = AppUiState()): Pair<SelectionController, FakeHost> {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-selection-test").toFile()
        val prefs = app.getSharedPreferences("selection-test-${System.nanoTime()}", Context.MODE_PRIVATE)
        val host = FakeHost(
            stateFlow = MutableStateFlow(state),
            scope = CoroutineScope(Dispatchers.Unconfined),
            prefs = prefs,
            accessPrefs = FilePrefsStore(File(dir, "prefs")),
        )
        return SelectionController(host) to host
    }

    @Test
    fun `停止同时取消在途客户端并置取消位`() {
        val (controller, host) = setup()
        controller.stopAgentRun()
        assertTrue(host.inProcessCanceled)
    }

    @Test
    fun `换选择作废轮次并清运行位 换数据集同时清画像态`() {
        val (controller, host) = setup()
        host.stateFlow.value = AppUiState(agentRunning = true, followupRunning = true, roleLoading = true)
        controller.onSelectionChanged()
        assertEquals(1, host.runIdentity.selectionRound)
        assertFalse(host.stateFlow.value.agentRunning)
        assertFalse(host.stateFlow.value.followupRunning)
        controller.onDatasetChanged()
        assertEquals(1, host.runIdentity.datasetRound)
        assertFalse(host.stateFlow.value.roleLoading)
    }

    @Test
    fun `selectAgent 与 setAgentGoal 更新状态`() {
        val (controller, host) = setup()
        controller.selectAgent("a1")
        assertEquals("a1", host.stateFlow.value.selectedAgentId)
        controller.setAgentGoal("看趋势")
        assertEquals("看趋势", host.stateFlow.value.agentGoal)
    }

    @Test
    fun `selectAnalysisOption 落状态与 prefs 且同值不重复作废`() {
        val (controller, host) = setup()
        controller.selectAnalysisOption("industry", "retail")
        assertEquals("retail", host.stateFlow.value.analysisChoices["industry"])
        assertEquals(1, host.runIdentity.selectionRound)
        controller.selectAnalysisOption("industry", "retail")
        assertEquals(1, host.runIdentity.selectionRound)
    }

    @Test
    fun `selectReportEngine 只在可选清单内切换并作废旧报告`() {
        val (controller, host) = setup(
            AppUiState(
                reportEngines = listOf("classic", "editorial"),
                selectedReportEngineId = "classic",
                agentReportRound = 3,
            ),
        )
        controller.selectReportEngine("not-exist")
        assertEquals("classic", host.stateFlow.value.selectedReportEngineId)
        controller.selectReportEngine("editorial")
        assertEquals("editorial", host.stateFlow.value.selectedReportEngineId)
        assertEquals(0, host.stateFlow.value.agentReportRound)
    }

    @Test
    fun `selectDataset 清空上一轮并触发画像失败可读错误`() = runBlocking {
        val (controller, host) = setup(
            AppUiState(
                selectedDatasetId = "old",
                agentReportRound = 2,
                roleColumns = listOf(ColumnChoice("a", "text", null, 0)),
            ),
        )
        controller.selectDataset("ds_new")
        assertEquals("ds_new", host.stateFlow.value.selectedDatasetId)
        assertEquals(0, host.stateFlow.value.agentReportRound)
        withTimeout(3000) { while (host.stateFlow.value.roleLoading || host.stateFlow.value.roleError.isBlank()) delay(10) }
        assertTrue(host.stateFlow.value.roleError.contains("列画像没算出来"))
        assertTrue(host.stateFlow.value.roleColumns.isEmpty())
    }

    @Test
    fun `selectRole 落 prefs 并更新角色选择 非法角色忽略`() {
        val (controller, host) = setup(
            AppUiState(
                selectedDatasetId = "ds_1",
                roleColumns = listOf(
                    ColumnChoice("sales", "number", null, 0),
                    ColumnChoice("store", "text", null, 0),
                ),
            ),
        )
        controller.selectRole("not-a-role", "sales")
        assertTrue(host.roleMemory.isEmpty())
        controller.selectRole("metric", "sales")
        assertEquals("sales", host.roleMemory["ds_1"]?.get("metric"))
        assertEquals("sales", host.stateFlow.value.roleChoices["metric"])
    }
}
