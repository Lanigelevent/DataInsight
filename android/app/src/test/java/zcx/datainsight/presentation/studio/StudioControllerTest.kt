package zcx.datainsight.presentation.studio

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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.agent.KeyReceipt

@RunWith(RobolectricTestRunner::class)
class StudioControllerTest {
    private class FakeHost : StudioHost {
        override val stateFlow = MutableStateFlow(AppUiState())
        override val scope = CoroutineScope(Dispatchers.Unconfined)
        val dir: File = Files.createTempDirectory("di-studio-test").toFile()
        override val localServices = LocalServices(dir)
        var reloads = 0
        override suspend fun reloadAccessSources() { reloads++ }
        override suspend fun currentAccessSnapshot(): AccessSnapshot =
            AccessSnapshot(null, "", "", KeyReceipt.Absent, false)
        override fun readinessFor(access: AccessSnapshot): zcx.datainsight.platform.agent.ChannelReadiness =
            error("不应调用")
        override fun clientForPlan(
            plan: zcx.datainsight.platform.agent.ChannelPlan,
            access: AccessSnapshot,
            register: Boolean,
        ): com.stragent.core.ports.LlmClient = error("不应调用")
        override fun usageWindowLine(startedAt: Long, label: String): String = ""
    }

    @Test
    fun `loadStudioStatus 读本机状态并刷新接入源`() = runBlocking {
        val host = FakeHost()
        val controller = StudioController(host)
        controller.loadStudioStatus()
        withTimeout(3000) { while (host.stateFlow.value.studioLoading || host.reloads == 0) delay(10) }
        assertFalse(host.stateFlow.value.studioLoading)
        assertNull(host.stateFlow.value.studioError)
    }

    @Test
    fun `setStudioEnabled 写本机配置并更新状态`() = runBlocking {
        val host = FakeHost()
        val controller = StudioController(host)
        controller.setStudioEnabled(true)
        withTimeout(3000) { while (host.stateFlow.value.studioToggling || host.reloads == 0) delay(10) }
        assertFalse(host.stateFlow.value.studioToggling)
        assertNull(host.stateFlow.value.studioError)
        assertEquals("模型后端已开启：分析将由模型驱动", host.stateFlow.value.studioNotice)
    }

    @Test
    fun `没有 Studio 状态时 selectStudioModel 直接返回`() {
        val host = FakeHost()
        val controller = StudioController(host)
        controller.selectStudioModel("m1")
        assertNull(host.stateFlow.value.studio)
        assertNull(host.stateFlow.value.studioNotice)
    }

    @Test
    fun `clearStudioMessages 清掉错误与提示`() {
        val host = FakeHost()
        host.stateFlow.value = AppUiState(studioError = "错", studioNotice = "提示")
        val controller = StudioController(host)
        controller.clearStudioMessages()
        assertNull(host.stateFlow.value.studioError)
        assertNull(host.stateFlow.value.studioNotice)
    }
}
