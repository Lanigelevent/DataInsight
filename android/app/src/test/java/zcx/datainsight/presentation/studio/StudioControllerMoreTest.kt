package zcx.datainsight.presentation.studio

import zcx.datainsight.copy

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
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelOption

/** 1.2.30 M2-2：StudioController 未接线失败、重入保护、模型切换与自证分支。 */
@RunWith(RobolectricTestRunner::class)
class StudioControllerMoreTest {
    private class FakeHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        override val localServices: LocalServices,
        var access: AccessSnapshot = AccessSnapshot(null, "", "", KeyReceipt.Absent, false),
    ) : StudioHost {
        var reloads = 0
        override suspend fun reloadAccessSources() { reloads++ }
        override suspend fun currentAccessSnapshot(): AccessSnapshot = access
        override fun readinessFor(access: AccessSnapshot): zcx.datainsight.platform.agent.ChannelReadiness =
            zcx.datainsight.platform.agent.ChannelReadiness(false, false, false, false)
        override fun clientForPlan(
            plan: zcx.datainsight.platform.agent.ChannelPlan,
            access: AccessSnapshot,
            register: Boolean,
        ): com.stragent.core.ports.LlmClient = error("不应调用")
        override fun usageWindowLine(startedAt: Long, label: String): String = "$label 窗口"
    }

    private fun readyStatus(model: String = "old") = StudioStatus(
        enabled = true, ready = true, mode = "sms", model = model, source = "sms", savedAt = 0L,
        verifiedStudio = true, configProblem = "", sessionProblem = "", canPersist = true,
    )

    private fun setup(unwired: Boolean = false): Pair<StudioController, FakeHost> {
        val dir = Files.createTempDirectory("di-studio-more").toFile()
        val host = FakeHost(
            stateFlow = MutableStateFlow(AppUiState()),
            scope = CoroutineScope(Dispatchers.Unconfined),
            localServices = LocalServices(if (unwired) null else dir),
        )
        return StudioController(host) to host
    }

    private suspend fun waitUntil(tag: String, cond: () -> Boolean) {
        withTimeout(5000) { while (!cond()) delay(10) }
    }

    @Test
    fun `未接线时七个 Studio 动作都给出可读失败并复位进行位`() = runBlocking {
        val (c, host) = setup(unwired = true)
        val s = host.stateFlow
        c.loadStudioStatus()
        waitUntil("status") { s.value.studioError != null && !s.value.studioLoading }
        assertTrue(s.value.studioError.orEmpty().contains("没有接线"))

        c.sendStudioCode("13800000000", "86")
        waitUntil("send") { s.value.studioError != null && !s.value.studioSending }
        assertTrue(s.value.studioError.orEmpty().contains("没有接线"))

        c.loginStudio("13800000000", "123456", "86")
        waitUntil("login") { s.value.studioError != null && !s.value.studioLoggingIn }
        assertTrue(s.value.studioError.orEmpty().contains("没有接线"))

        c.pasteStudioSession("cookie")
        waitUntil("paste") { s.value.studioError != null && !s.value.studioSaving }
        assertTrue(s.value.studioError.orEmpty().contains("没有接线"))

        c.logoutStudio()
        waitUntil("logout") { s.value.studioError != null && !s.value.studioLoggingOut }
        assertTrue(s.value.studioError.orEmpty().contains("没有接线"))

        c.setStudioEnabled(false)
        waitUntil("enable") { s.value.studioError != null && !s.value.studioToggling }
        assertTrue(s.value.studioError.orEmpty().contains("没有接线"))

        c.loadStudioModels()
        waitUntil("models") { s.value.studioModelsError != null && !s.value.studioModelsLoading }
        assertTrue(s.value.studioModelsError.orEmpty().contains("没有接线"))

        val current = readyStatus()
        s.value = s.value.copy(studio = current, studioError = null)
        c.selectStudioModel("new")
        waitUntil("select") { s.value.studioError != null && !s.value.studioToggling }
        assertTrue(s.value.studioError.orEmpty().contains("没有接线"))
    }

    @Test
    fun `各动作进行中重入直接忽略`() {
        val (c, host) = setup()
        val s = host.stateFlow
        s.value = AppUiState(
            studioLoading = true, studioSending = true, studioLoggingIn = true,
            studioSaving = true, studioLoggingOut = true, studioToggling = true,
            studioModelsLoading = true, modelVerifying = true, studioError = "旧错",
            studio = readyStatus(),
        )
        c.loadStudioStatus()
        c.sendStudioCode("1", "86")
        c.loginStudio("1", "2", "86")
        c.pasteStudioSession("c")
        c.logoutStudio()
        c.setStudioEnabled(false)
        c.selectStudioModel("new")
        c.loadStudioModels()
        c.verifyModelAccess()
        assertEquals("旧错", s.value.studioError)
        assertEquals(0, host.reloads)
        assertNull(s.value.studioNotice)
    }

    @Test
    fun `selectStudioModel 同型号与成功切换写配置`() = runBlocking {
        val (c, host) = setup()
        val s = host.stateFlow
        s.value = AppUiState(studio = readyStatus("old"))
        c.selectStudioModel("old")
        assertEquals("old", s.value.studio?.model)
        assertNull(s.value.studioNotice)

        c.selectStudioModel("new")
        waitUntil("switched") { s.value.studio?.model == "new" }
        assertEquals("当前模型已切到 new", s.value.studioNotice)
        assertFalse(s.value.studioToggling)
        assertNull(s.value.studioError)
        assertEquals(1, host.reloads)
    }

    @Test
    fun `setStudioEnabled 关闭给出对应说明`() = runBlocking {
        val (c, host) = setup()
        val s = host.stateFlow
        c.setStudioEnabled(false)
        waitUntil("disabled") { s.value.studioNotice != null }
        assertEquals("模型后端已关闭：分析按不使用 AI 模型执行", s.value.studioNotice)
        assertFalse(s.value.studioToggling)
        assertEquals(1, host.reloads)
    }

    @Test
    fun `verifyModelAccess 确定性通道也产出报告与窗口行`() = runBlocking {
        val (c, host) = setup()
        val s = host.stateFlow
        c.verifyModelAccess()
        waitUntil("verified") { !s.value.modelVerifying && s.value.modelVerify != null }
        assertNotNull(s.value.modelVerify)
        assertEquals("自证 窗口", s.value.modelVerifyWindow)
        assertNull(s.value.modelVerifyError)
    }

    @Test
    fun `realClient 经 host 的 openAiVerifyTransport 与 studioVerifyTransport 形状正确`() {
        val (c, host) = setup()
        host.stateFlow.value = AppUiState(studio = readyStatus())
        val studio = c.studioVerifyTransport()
        assertFalse(studio.hasCallOnce)
        assertTrue(studio.callNote.orEmpty().contains("自证不替你换模型"))
        assertEquals("absent", studio.callOnce("m", "p").javaClass.simpleName.lowercase())
        val studioNoClient = StudioController(
            FakeHost(
                stateFlow = MutableStateFlow(AppUiState()),
                scope = CoroutineScope(Dispatchers.Unconfined),
                localServices = LocalServices(null),
            ),
        ).studioVerifyTransport()
        assertFalse(studioNoClient.hasListModels)
        val list = studioNoClient.listModels()
        assertTrue(list.toString().contains("未装配") || list.javaClass.simpleName.contains("Raised"))
    }

    @Test
    fun `clearStudioMessages 与 selectStudioModel 无状态时不动作`() {
        val (c, host) = setup()
        c.clearStudioMessages()
        c.selectStudioModel("x")
        assertNull(host.stateFlow.value.studio)
        assertNull(host.stateFlow.value.studioError)
        assertEquals(0, host.reloads)
        assertTrue(host.stateFlow.value.modelChoices.filterIsInstance<ModelOption>().isEmpty())
    }
}
