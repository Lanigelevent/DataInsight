package zcx.datainsight.presentation.text

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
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
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.action.ActionEffectState
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.presentation.access.AccessSnapshot

/** 1.2.29 M2-2：TextController 的阅读/导入/拒绝/取消位等无模型分支直测。 */
@RunWith(RobolectricTestRunner::class)
class TextControllerMoreTest {
    private class FakeHost(
        app: Application,
        override val sandbox: DatasetSandbox,
    ) : TextHost {
        override val stateFlow = MutableStateFlow(AppUiState())
        override val scope = CoroutineScope(Dispatchers.Unconfined)
        private val application = app
        var access = AccessSnapshot(chosen = null, base = "", model = "", key = KeyReceipt.Absent, amooEnabled = false)
        var readiness = ChannelReadiness(keyConfigured = false, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false)
        var importResult: ImportResult = ImportResult.Rejected("不应调用")
        var loadCount = 0
        var approved: ActionExecutionStart.Approved? = null
        var llm: LlmClient? = null
        val archived = mutableListOf<ArchivedReport>()
        val completed = mutableListOf<String>()
        val failed = mutableListOf<String>()
        override fun app(): Application = application
        override val activeClients = ActiveClients()
        override var textSummaryCanceled = false
        override var textFollowupCanceled = false
        override fun importDataset(name: String, csv: String) = Unit
        override fun loadDatasets(query: String) { loadCount += 1 }
        override suspend fun accessSnapshot(): AccessSnapshot = access
        override fun readinessOf(access: AccessSnapshot): ChannelReadiness = readiness
        override fun clientForRun(plan: ChannelPlan, access: AccessSnapshot): LlmClient = llm ?: error("不应调用模型")
        override suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved? = approved
        override suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) { failed.add(cause.message ?: "fail") }
        override suspend fun completeModelAction(start: ActionExecutionStart.Approved, archivedDigest: String) { completed.add(archivedDigest) }
        override fun usageWindowLine(startedAt: Long, label: String): String = ""
        override suspend fun runImportProse(name: String, text: String, prose: Boolean): ImportResult = importResult
        override suspend fun rememberArchive(entry: ArchivedReport) { archived.add(entry) }
    }

    private fun setup(): Pair<FakeHost, DatasetSandbox> {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-text-more").toFile().apply { mkdirs() }
        val sandbox = DatasetSandbox(dir)
        return FakeHost(app, sandbox) to sandbox
    }

    private suspend fun waitUntil(tag: String, cond: () -> Boolean) {
        withTimeout(5000) { while (!cond()) delay(10) }
        assertTrue(tag, cond())
    }

    @Test
    fun `setTextSummaryKind 合法生效 非法忽略`() {
        val (host, _) = setup()
        val controller = TextController(host)
        controller.setTextSummaryKind("key-points")
        assertEquals("key-points", host.stateFlow.value.textSummaryKind)
        controller.setTextSummaryKind("not-a-kind")
        assertEquals("key-points", host.stateFlow.value.textSummaryKind)
    }

    @Test
    fun `importProseText 运行中重复触发被忽略`() {
        val (host, _) = setup()
        val controller = TextController(host)
        val running = AppUiState(fileImporting = true)
        host.stateFlow.value = running
        controller.importProseText("名", "正文")
        assertSame(running, host.stateFlow.value)
        assertEquals(0, host.loadCount)
    }

    @Test
    fun `importProseText 拒绝时回显原因并复位`() = runBlocking {
        val (host, _) = setup()
        host.importResult = ImportResult.Rejected("正文是空的")
        val controller = TextController(host)
        controller.importProseText("名", " ")
        waitUntil("应给出拒绝原因") { !host.stateFlow.value.fileImporting && host.stateFlow.value.fileImportError == "正文是空的" }
        assertEquals(1, host.loadCount)
        assertTrue(host.stateFlow.value.fileImportNotice.isEmpty())
    }

    @Test
    fun `importProseText 成功给出字数段句回执并刷新清单`() = runBlocking {
        val (host, sandbox) = setup()
        val seeded = sandbox.importProse("正文样本", "第一句。第二句。", 1000L) as ImportResult.Ok
        host.importResult = seeded
        val controller = TextController(host)
        controller.importProseText("粘贴正文", "第一句。第二句。")
        waitUntil("导入完成") { !host.stateFlow.value.fileImporting && host.stateFlow.value.fileImportNotice.isNotEmpty() }
        val notice = host.stateFlow.value.fileImportNotice
        assertTrue(notice, notice.contains("已导入正文《正文样本》"))
        assertTrue(notice, notice.contains("8 字"))
        assertEquals(1, host.loadCount)
        assertTrue(sandbox.hasSource(seeded.entry.id))
    }

    @Test
    fun `openTextRecord 无记录给出可读错误`() = runBlocking {
        val (host, _) = setup()
        val controller = TextController(host)
        controller.openTextRecord("ds_000000000000")
        waitUntil("应结束加载并报错") { !host.stateFlow.value.textRecordLoading && host.stateFlow.value.textRecordError != null }
        assertTrue(host.stateFlow.value.textRecordError.orEmpty().contains("没有正文"))
    }

    @Test
    fun `openTextRecord 成功读取正文并可用于关闭`() = runBlocking {
        val (host, sandbox) = setup()
        val entry = (sandbox.importProse("正文样本", "第一段。\n\n第二段。", 1000L) as ImportResult.Ok).entry
        val controller = TextController(host)
        controller.openTextRecord(entry.id)
        waitUntil("应读到正文") { host.stateFlow.value.textRecord != null }
        assertEquals(entry.id, host.stateFlow.value.textRecord?.id)
        assertNull(host.stateFlow.value.textRecordError)
        controller.closeTextRecord()
        assertNull(host.stateFlow.value.textRecord)
        assertFalse(host.stateFlow.value.textRecordLoading)
    }

    @Test
    fun `runTextFollowup 空问题给出可读错误`() {
        val (host, _) = setup()
        val controller = TextController(host)
        controller.runTextFollowup("ds_000000000000", "   ")
        assertTrue(host.stateFlow.value.textFollowupError.orEmpty().contains("追问得写点什么"))
        assertFalse(host.stateFlow.value.textFollowupRunning)
    }

    @Test
    fun `runTextFollowup 无正文记录给出可读错误`() = runBlocking {
        val (host, _) = setup()
        val controller = TextController(host)
        controller.runTextFollowup("ds_000000000000", "问题")
        waitUntil("应报无正文") { !host.stateFlow.value.textFollowupRunning && host.stateFlow.value.textFollowupError != null }
        assertTrue(host.stateFlow.value.textFollowupError.orEmpty().contains("没有可追问的材料"))
    }

    @Test
    fun `runTextSummary 无可用模型通道时拒绝并不调模型`() = runBlocking {
        val (host, sandbox) = setup()
        val entry = (sandbox.importProse("正文样本", "第一段。", 1000L) as ImportResult.Ok).entry
        val controller = TextController(host)
        controller.runTextSummary(entry.id)
        waitUntil("应拒绝无模型") { !host.stateFlow.value.textSummaryRunning && host.stateFlow.value.textSummaryError != null }
        val error = host.stateFlow.value.textSummaryError.orEmpty()
        assertTrue(error, error.contains("没有可用的模型通道"))
        assertTrue(error, error.contains("文本总结需要真模型"))
    }

    @Test
    fun `runTextSummary 执行前重验被拒时说明缺口`() = runBlocking {
        val (host, sandbox) = setup()
        val entry = (sandbox.importProse("正文样本", "第一段。", 1000L) as ImportResult.Ok).entry
        host.access = AccessSnapshot(chosen = Channel.OPENAI, base = "https://example.invalid", model = "m", key = KeyReceipt.Absent, amooEnabled = false, apiReady = true)
        host.readiness = ChannelReadiness(keyConfigured = true, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false, openAiReady = true)
        val controller = TextController(host)
        controller.runTextSummary(entry.id)
        waitUntil("应报执行前重验拒绝") { !host.stateFlow.value.textSummaryRunning && host.stateFlow.value.textSummaryError != null }
        assertTrue(host.stateFlow.value.textSummaryError.orEmpty().contains("模型动作没有通过执行前重验"))
    }

    @Test
    fun `runTextFollowup 无可用模型通道时拒绝`() = runBlocking {
        val (host, sandbox) = setup()
        val entry = (sandbox.importProse("正文样本", "第一段。", 1000L) as ImportResult.Ok).entry
        val controller = TextController(host)
        controller.runTextFollowup(entry.id, "问题")
        waitUntil("应拒绝无模型追问") { !host.stateFlow.value.textFollowupRunning && host.stateFlow.value.textFollowupError != null }
        val error = host.stateFlow.value.textFollowupError.orEmpty()
        assertTrue(error, error.contains("没有可用的模型通道"))
        assertTrue(error, error.contains("文本追问需要真模型"))
    }

    private fun approvedStart(datasetId: String): ActionExecutionStart.Approved = ActionExecutionStart.Approved(
        ActionEffectReceipt(
            schemaVersion = 1,
            invocationId = "inv-test",
            verb = DataActionVerb.MODEL_CALL,
            target = DataActionTarget(DataActionTargetType.DATASET, datasetId),
            contentDigest = "a".repeat(64),
            state = ActionEffectState.STARTED,
            requestedAt = 0L,
            startedAt = 0L,
            finishedAt = null,
            reasonCode = null,
            evidence = null,
        ),
    )

    private class FakeLlm(private val handler: (system: String) -> String) : LlmClient {
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            val system = messages.firstOrNull { it.first == "system" }?.second.orEmpty()
            return ChatResult(handler(system), totalTokens = 10)
        }
    }

    private fun onlineHost(): Triple<FakeHost, DatasetSandbox, String> {
        val (host, sandbox) = setup()
        val entry = (sandbox.importProse("正文样本", "门店本月客流 12,900 人次，同比上升。", 1000L) as ImportResult.Ok).entry
        host.access = AccessSnapshot(chosen = Channel.OPENAI, base = "https://example.invalid", model = "m", key = KeyReceipt.Absent, amooEnabled = false, apiReady = true)
        host.readiness = ChannelReadiness(keyConfigured = true, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false, openAiReady = true)
        host.approved = approvedStart(entry.id)
        return Triple(host, sandbox, entry.id)
    }

    @Test
    fun `runTextSummary 成功路径归档并完成动作回执`() = runBlocking {
        val (host, _, id) = onlineHost()
        host.llm = FakeLlm { system ->
            if (system.contains("提取要点")) """{"points":[{"text":"客流上升","quote":"客流","segment":1}],"keyNumbers":["12,900"],"summary":"本块概述"}"""
            else "门店客流本月上升，新客占三成。"
        }
        val controller = TextController(host)
        controller.runTextSummary(id)
        waitUntil("应成功出报告") { !host.stateFlow.value.textSummaryRunning && host.stateFlow.value.textSummaryReport != null }
        assertNotNull(host.stateFlow.value.textSummaryReport)
        assertEquals(1, host.archived.size)
        assertEquals(1, host.completed.size)
        assertTrue(host.failed.isEmpty())
        assertNull(host.stateFlow.value.textSummaryError)
    }

    @Test
    fun `runTextSummary 模型失败时给出可读错误并回执失败`() = runBlocking {
        val (host, _, id) = onlineHost()
        host.llm = FakeLlm { throw IllegalStateException("网络故障") }
        val controller = TextController(host)
        controller.runTextSummary(id)
        waitUntil("应失败") { !host.stateFlow.value.textSummaryRunning && host.stateFlow.value.textSummaryError != null }
        val error = host.stateFlow.value.textSummaryError.orEmpty()
        assertTrue(error, error.contains("全部") || error.contains("失败") || error.contains("网络"))
        assertTrue(host.archived.isEmpty())
        assertEquals(1, host.failed.size)
    }

    @Test
    fun `runTextFollowup 成功回答进入轮次并完成动作`() = runBlocking {
        val (host, _, id) = onlineHost()
        host.llm = FakeLlm { "东城店客流上升（段 1）。" }
        val controller = TextController(host)
        controller.runTextFollowup(id, "门店怎么样？")
        waitUntil("应得到追问回答") { !host.stateFlow.value.textFollowupRunning && host.stateFlow.value.textFollowupTurns.isNotEmpty() }
        assertEquals("门店怎么样？", host.stateFlow.value.textFollowupTurns.single().question)
        assertEquals(1, host.completed.size)
        assertNull(host.stateFlow.value.textFollowupError)
    }

    @Test
    fun `runTextFollowup 模型失败给出可读错误`() = runBlocking {
        val (host, _, id) = onlineHost()
        host.llm = FakeLlm { throw IllegalStateException("网络故障") }
        val controller = TextController(host)
        controller.runTextFollowup(id, "门店怎么样？")
        waitUntil("应失败") { !host.stateFlow.value.textFollowupRunning && host.stateFlow.value.textFollowupError != null }
        val error = host.stateFlow.value.textFollowupError.orEmpty()
        assertTrue(error, error.contains("网络") || error.contains("失败"))
        assertTrue(host.stateFlow.value.textFollowupTurns.isEmpty())
    }

    @Test
    fun `stopTextSummary 与 stopTextFollowup 置取消位`() {
        val (host, _) = setup()
        val controller = TextController(host)
        controller.stopTextSummary()
        controller.stopTextFollowup()
        assertTrue(host.textSummaryCanceled)
        assertTrue(host.textFollowupCanceled)
        assertNotNull(host.activeClients)
    }
}
