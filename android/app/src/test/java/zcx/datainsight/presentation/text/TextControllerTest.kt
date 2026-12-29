package zcx.datainsight.presentation.text

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.presentation.access.AccessSnapshot
import com.stragent.core.ports.LlmClient

/** I-5（2026-12-29）：TextController 失败/重入分支直测（无正文记录、运行中重复触发）。 */
@RunWith(RobolectricTestRunner::class)
class TextControllerTest {
    private class FakeTextHost(
        app: Application,
        override val sandbox: DatasetSandbox,
    ) : TextHost {
        override val stateFlow = MutableStateFlow(AppUiState())
        override val scope = CoroutineScope(Dispatchers.Unconfined)
        private val application = app
        override fun app(): Application = application
        override val activeClients = ActiveClients()
        override var textSummaryCanceled = false
        override var textFollowupCanceled = false
        override fun importDataset(name: String, csv: String) = Unit
        override fun loadDatasets(query: String) = Unit
        override suspend fun accessSnapshot(): AccessSnapshot = error("不应调用")
        override fun readinessOf(access: AccessSnapshot): ChannelReadiness = error("不应调用")
        override fun clientForRun(plan: ChannelPlan, access: AccessSnapshot): LlmClient = error("不应调用")
        override suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved? = error("不应调用")
        override suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) = Unit
        override suspend fun completeModelAction(start: ActionExecutionStart.Approved, archivedDigest: String) = Unit
        override fun usageWindowLine(startedAt: Long, label: String): String = ""
        override suspend fun runImportProse(name: String, text: String, prose: Boolean): ImportResult = error("不应调用")
        override suspend fun rememberArchive(entry: ArchivedReport) = Unit
        @Suppress("unused")
        val unusedLocalServices: LocalServices? = null
    }

    private fun host(): FakeTextHost {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-text-test").toFile().apply { mkdirs() }
        return FakeTextHost(app, DatasetSandbox(dir))
    }

    @Test
    fun `没有正文的记录给出可读失败并复位运行位`() = runBlocking {
        val host = host()
        val controller = TextController(host)
        controller.runTextSummary("ds_000000000000")
        withTimeout(5000) {
            while (host.stateFlow.value.textSummaryRunning || host.stateFlow.value.textSummaryError == null) delay(10)
        }
        val error = host.stateFlow.value.textSummaryError.orEmpty()
        assertTrue(error, error.contains("没有可总结的材料"))
        assertEquals(false, host.stateFlow.value.textSummaryRunning)
    }

    @Test
    fun `运行中重复触发被忽略 不改状态`() {
        val host = host()
        val controller = TextController(host)
        val initial = AppUiState(textSummaryRunning = true, textSummaryError = "进行中")
        host.stateFlow.value = initial
        controller.runTextSummary("ds_any")
        assertSame(initial, host.stateFlow.value)
        assertNull(host.stateFlow.value.textSummaryReport)
    }
}
