package zcx.datainsight.presentation.archives

import zcx.datainsight.copy

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.data.ReportHistoryFiles
import zcx.datainsight.platform.data.ReportHistoryStore

@RunWith(RobolectricTestRunner::class)
class ArchivesControllerTest {
    private fun archived(id: String = "id-1", savedAt: Long = 10L) = ArchivedReport(
        id = id,
        savedAt = savedAt,
        title = "标题",
        subtitle = "规则",
        markdown = "## 结论\n\n正文",
    )

    private fun report() = AgentReport(
        agentId = "a",
        agentName = "智能体",
        datasetId = "ds_1",
        datasetName = "样例",
        goal = "",
        report = "正文",
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "t",
    )

    private fun setup(): Triple<ArchivesController, MutableStateFlow<AppUiState>, android.content.SharedPreferences> {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-archives-test").toFile()
        val prefs = app.getSharedPreferences("archives-test-${System.nanoTime()}", android.content.Context.MODE_PRIVATE)
        val state = MutableStateFlow(AppUiState())
        val files = ReportHistoryFiles(File(dir, "reports"))
        val store = ReportHistoryStore(
            files = files,
            legacyLoad = { emptyList() },
            onChanged = { history -> state.value = state.value.copy(reportHistory = history) },
        )
        var remembered: AgentReport? = null
        val controller = ArchivesController(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            storage = ArchivesStorage(
                prefs = prefs,
                historyStore = store,
                localServices = LocalServices(dir),
            ),
            onRemember = { remembered = it; "report-id" },
            onRoleMemoryLoaded = {},
        )
        return Triple(controller, state, prefs)
    }

    @Test
    fun `rememberReport 委托返回同一枚 id`() = runBlocking {
        val (controller, _, _) = setup()
        assertEquals("report-id", controller.rememberReport(report()))
    }

    @Test
    fun `rememberArchive 落盘并更新状态 delete 与 clear 生效`() = runBlocking {
        val (controller, state, _) = setup()
        controller.rememberArchive(archived("a"))
        controller.rememberArchive(archived("b", savedAt = 20L))
        assertEquals(listOf("b", "a"), state.value.reportHistory.map { it.id })

        controller.deleteArchivedReport("a")
        withTimeout(3000) { while (state.value.reportHistory.any { it.id == "a" }) delay(10) }
        assertEquals(listOf("b"), state.value.reportHistory.map { it.id })

        controller.clearReportHistory()
        withTimeout(3000) { while (state.value.reportHistory.isNotEmpty()) delay(10) }
        assertTrue(state.value.reportHistory.isEmpty())
    }

    @Test
    fun `completeOnboarding 写 prefs 并置状态`() {
        val (controller, state, prefs) = setup()
        controller.completeOnboarding()
        assertTrue(state.value.onboardingCompleted)
        assertTrue(prefs.getBoolean(zcx.datainsight.AppViewModel.KEY_ONBOARDING, false))
    }

    @Test
    fun `会话缓存刷新 移除 清空同步 prefs 与状态`() {
        val (controller, state, prefs) = setup()
        controller.refreshSessionCache(JSONArray())
        assertTrue(state.value.sessionListLoaded)
        assertTrue(state.value.sessionCache.isEmpty())
        assertEquals("[]", prefs.getString(zcx.datainsight.AppViewModel.KEY_SESSION_CACHE, ""))
        controller.removeSessionFromCache("none")
        controller.clearSessionCache()
        assertTrue(state.value.sessionCache.isEmpty())
    }

    @Test
    fun `loadArchives 读回历史与引导标记并置 loaded`() = runBlocking {
        val (controller, state, prefs) = setup()
        prefs.edit().putBoolean(zcx.datainsight.AppViewModel.KEY_ONBOARDING, true).commit()
        controller.rememberArchive(archived("a"))
        controller.loadArchives()
        withTimeout(3000) { while (!state.value.reportHistoryLoaded) delay(10) }
        assertEquals(listOf("a"), state.value.reportHistory.map { it.id })
        assertTrue(state.value.onboardingCompleted)
        assertFalse(state.value.sessionListError != null)
    }
}
