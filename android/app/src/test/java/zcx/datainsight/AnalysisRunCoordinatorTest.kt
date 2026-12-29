package zcx.datainsight

import com.stragent.core.csv.ColumnType
import com.stragent.core.dataset.Dataset
import com.stragent.core.ai.ChatResult
import com.stragent.core.ports.LlmClient
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.Admission
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.InProcessFollowup
import zcx.datainsight.platform.InProcessFollowupRequest
import zcx.datainsight.platform.InProcessOutcome
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.InProcessRunContext
import zcx.datainsight.platform.RequestKind
import zcx.datainsight.platform.RunContext
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.analysis.AnalysisRunCall
import zcx.datainsight.platform.analysis.AnalysisRunPort
import zcx.datainsight.platform.analysis.FollowupRunCall
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.EgressPreview
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.UnprovisionedLlmClient
import zcx.datainsight.presentation.access.AccessSnapshot
import java.io.File
import java.nio.file.Files

/** 协调器状态机的 fake-host 直测：外发拒绝 / preflight 拒绝 / 缺数据 / 确定性成功发布。 */
class AnalysisRunCoordinatorTest {

    private class FakePort(
        var outcome: InProcessOutcome = InProcessOutcome.Unavailable("未配置"),
    ) : AnalysisRunPort {
        var runCalls = 0
        var followupCalls = 0
        var lastCall: AnalysisRunCall? = null
        var followupOutcome: InProcessFollowup = InProcessFollowup.Unavailable("not used")
        var followupFailure: Throwable? = null
        var runFailure: Throwable? = null
        var onRun: (() -> Unit)? = null
        val finished = CompletableDeferred<Unit>()
        override suspend fun run(call: AnalysisRunCall): InProcessOutcome {
            runCalls += 1
            lastCall = call
            onRun?.invoke()
            runFailure?.let { throw it }
            val result = outcome
            finished.complete(Unit)
            return result
        }

        override suspend fun followup(call: FollowupRunCall): InProcessFollowup {
            followupCalls += 1
            followupFailure?.let { throw it }
            return followupOutcome
        }
    }

    private class FakeHost(
        override val state: MutableStateFlow<AppUiState>,
        val dataset: Dataset? = dataset(),
        var consent: Boolean = false,
        private val plan: ChannelPlan = ChannelPlan.Classic(Channel.OPENAI),
    ) : AnalysisRunCoordinator.Host {
        override val scope = CoroutineScope(Dispatchers.Unconfined)
        override var inProcessCanceled: Boolean = true
        override val runIdentity = RunIdentityCoordinator()
        override val activeClients = ActiveClients()
        override val analysisRunPort = FakePort()
        var rememberCalls = 0
        var consentPreviews = mutableListOf<EgressPreview>()
        var beginModelActionCalls = 0
        var clientForCalls = 0
        var beginForegroundCalls = 0
        var endForegroundCalls = 0
        override val agentDir: File = Files.createTempDirectory("coordinator-test").toFile()
        override val reportPublisher = ReportPublisher(
            update = { transform -> state.update(transform) },
            remember = { report ->
                rememberCalls += 1
                report.agentId + ":" + report.generatedAt
            },
            notify = {},
            recordSession = { _, _, _ -> },
        )

        override fun beginForegroundRun(label: String) { beginForegroundCalls += 1 }
        override fun endForegroundRun() { endForegroundCalls += 1 }
        override fun beginAnalysisRun() {}
        override suspend fun createSession(datasetId: String, datasetName: String, goal: String): String? = null
        override suspend fun loadAnalysisDataset(datasetId: String): Dataset? = dataset
        override suspend fun contentDigest(datasetId: String): String? = "digest-v1"
        override suspend fun accessSnapshot(): AccessSnapshot = AccessSnapshot(
            chosen = Channel.OPENAI,
            base = "https://api.example.invalid/v1",
            model = "test-model",
            key = KeyReceipt.Absent,
            amooEnabled = false,
        )
        override fun readinessOf(access: AccessSnapshot): ChannelReadiness =
            ChannelReadiness(keyConfigured = true, studioLoggedIn = false, accessibilityOn = false, amooInstalled = false)
        override fun plan(access: AccessSnapshot): ChannelPlan = plan
        override suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved? {
            beginModelActionCalls += 1
            return null
        }
        override suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) {}
        override suspend fun completeModelAction(start: ActionExecutionStart.Approved, sha: String) {}
        override fun clientFor(plan: ChannelPlan, access: AccessSnapshot): LlmClient {
            clientForCalls += 1
            return UnprovisionedLlmClient()
        }
        override fun inProcessRequest(
            datasetId: String,
            datasetDigest: String,
            snapshot: AppUiState,
            access: AccessSnapshot,
            readiness: ChannelReadiness,
            plan: ChannelPlan,
        ): InProcessRequest = InProcessRequest(
            datasetId = datasetId,
            chosen = access.chosen,
            readiness = readiness,
            ctx = InProcessRunContext(
                datasetId = datasetId,
                datasetDigest = datasetDigest,
                goal = "看趋势",
                generatedAt = "2026-12-26 00:00",
                brief = emptyMap(),
                model = access.model,
                plan = plan,
                roles = emptyMap(),
                rolesSource = "",
            ),
        )
        override fun actionSha(text: String): String = "sha-$text"
        override fun providerFailureText(plan: ChannelPlan, access: AccessSnapshot, reason: String): String = reason
        override suspend fun ensureEgressConsent(preview: EgressPreview): Boolean {
            consentPreviews.add(preview)
            return consent
        }
        override fun beginFollowupRun(text: String) {}
        override suspend fun readSession(sessionId: String): org.json.JSONObject? = null
        override suspend fun stopFollowupIfCancelled(tag: zcx.datainsight.platform.RequestTag): Boolean = false
        override suspend fun recordFollowupMessages(sessionId: String?, question: String, answer: zcx.datainsight.platform.AgentAnswer) {}
        override suspend fun verifyFollowupArchived(sessionId: String?, answer: String): String? = null
        override fun usageWindowLine(startedAt: Long, label: String): String = "usage"
    }

    private fun context(host: FakeHost, datasetId: String = "ds_1"): RunContext {
        val tag = (host.runIdentity.admit(RequestKind.Analysis, datasetId) as Admission.Start).tag
        return RunContext(
            tag = tag,
            agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
            reportMethod = "standard",
            brief = mapOf("industry" to "retail"),
            roleChoices = emptyMap(),
            goal = "看趋势",
        )
    }

    private fun snapshot(datasetId: String? = "ds_1") = AppUiState(
        datasets = listOf(
            DatasetSummary(datasetId = datasetId ?: "ds_1", name = "样例", rows = 1, columns = 2, importedAt = 1L, hasTime = false),
        ),
        agentRunning = true,
    )

    @Test
    fun `缺少数据集时不启动协程并交回代号`() = runBlocking {
        val host = FakeHost(MutableStateFlow(AppUiState()))
        val tag = (host.runIdentity.admit(RequestKind.Analysis, "ds_x") as Admission.Start).tag
        val ctx = RunContext(tag, AnalysisPaths.IN_PROCESS_AGENT_ID, "standard", emptyMap(), emptyMap(), "")
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_x", AppUiState(), ctx)
        val state = host.state.value
        assertTrue(state.agentError.orEmpty().contains("不在清单"))
        assertNull(host.runIdentity.openRun(RequestKind.Analysis))
        assertEquals(0, host.analysisRunPort.runCalls)
    }

    @Test
    fun `外发未同意时一轮不发送模型动作也不跑端口`() = runBlocking {
        val host = FakeHost(MutableStateFlow(snapshot()), consent = false)
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        val state = withTimeout(2_000) { host.state.first { !it.agentRunning } }
        assertEquals(1, host.consentPreviews.size)
        assertEquals(Channel.OPENAI, host.consentPreviews.single().channel)
        assertTrue(host.consentPreviews.single().includesSampleRows)
        assertEquals(0, host.beginModelActionCalls)
        assertEquals(0, host.clientForCalls)
        assertEquals(0, host.analysisRunPort.runCalls)
        assertEquals(0, host.rememberCalls)
        assertNull(state.agentError)
        assertEquals("未同意外发：这一轮没有发送任何数据。", state.agentStopped)
        assertEquals("", state.agentStreamText)
        assertNull(host.runIdentity.openRun(RequestKind.Analysis))
        assertNull(host.activeClients.current(ActiveClients.Slot.ANALYSIS))
    }

    @Test
    fun `外发同意后 preflight 拒绝时不调端口且状态可恢复`() = runBlocking {
        val host = FakeHost(MutableStateFlow(snapshot()), consent = true)
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        val state = withTimeout(2_000) { host.state.first { !it.agentRunning } }
        assertEquals(1, host.consentPreviews.size)
        assertEquals(1, host.beginModelActionCalls)
        assertEquals(0, host.clientForCalls)
        assertEquals(0, host.analysisRunPort.runCalls)
        assertNotNull(state.agentError)
        assertTrue(state.agentError.orEmpty().contains("重验"))
        assertNull(host.runIdentity.openRun(RequestKind.Analysis))
    }

    @Test
    fun `确定性路径成功时发布报告并清空运行位`() = runBlocking {
        val report = AgentReport(
            agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
            agentName = "AI 生成（进程内）",
            datasetId = "ds_1",
            datasetName = "样例",
            goal = "看趋势",
            report = "正文",
            steps = emptyList(),
            calls = 0,
            failed = 0,
            degraded = false,
            generatedAt = "2026-12-26 00:00",
        )
        val host = FakeHost(MutableStateFlow(snapshot()), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.outcome = InProcessOutcome.Narrated(report)
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        val state = withTimeout(3_000) { host.state.first { it.agentReport != null || it.agentError != null } }
        assertEquals(1, host.analysisRunPort.runCalls)
        assertEquals("ds_1", host.analysisRunPort.lastCall?.request?.datasetId)
        assertEquals("样例", host.analysisRunPort.lastCall?.dataset?.name)
        assertEquals(1, host.rememberCalls)
        assertEquals(report, state.agentReport)
        assertFalse(state.agentRunning)
        assertTrue(state.agentStreamText.isEmpty())
        assertEquals(1, host.beginForegroundCalls)
        assertEquals(1, host.endForegroundCalls)
        assertNull(host.activeClients.current(ActiveClients.Slot.ANALYSIS))
    }

    @Test
    fun `确定性路径收尾不误清另一条通道的停止指针`() = runBlocking {
        val report = AgentReport(
            agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
            agentName = "AI 生成（进程内）",
            datasetId = "ds_1",
            datasetName = "样例",
            goal = "看趋势",
            report = "正文",
            steps = emptyList(),
            calls = 0,
            failed = 0,
            degraded = false,
            generatedAt = "2026-12-26 00:00",
        )
        val host = FakeHost(MutableStateFlow(snapshot()), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.outcome = InProcessOutcome.Narrated(report)
        val other = object : CancellableLlmClient { override fun cancelActive() {} }
        host.activeClients.register(ActiveClients.Slot.ANALYSIS, other)
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        withTimeout(3_000) { host.state.first { it.agentReport != null || it.agentError != null } }
        assertTrue("确定性子任务没登记停止槽位，收尾不得清掉别人登记的停止目标", host.activeClients.current(ActiveClients.Slot.ANALYSIS) === other)
    }

    private fun reportFixture(report: String = "旧轮正文") = AgentReport(
        agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
        agentName = "AI 生成（进程内）",
        datasetId = "ds_1",
        datasetName = "样例",
        goal = "看趋势",
        report = report,
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "2026-12-26 00:00",
    )

    @Test
    fun `迟到结果不发布不覆盖新一轮运行位`() = runBlocking {
        val report = AgentReport(
            agentId = AnalysisPaths.IN_PROCESS_AGENT_ID,
            agentName = "AI 生成（进程内）",
            datasetId = "ds_1",
            datasetName = "样例",
            goal = "看趋势",
            report = "旧轮正文",
            steps = emptyList(),
            calls = 0,
            failed = 0,
            degraded = false,
            generatedAt = "2026-12-26 00:00",
        )
        val host = FakeHost(MutableStateFlow(snapshot()), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.outcome = InProcessOutcome.Narrated(report)
        val ctx = context(host)
        // 模拟用户在旧轮在途时改了设定：旧代号立即过期；随后新轮把运行位设回 true。
        host.runIdentity.selectionChanged()
        host.state.update { it.copy(agentRunning = true) }
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        withTimeout(3_000) { host.analysisRunPort.finished.await() }
        delay(100)
        assertEquals(1, host.analysisRunPort.runCalls)
        assertEquals(0, host.rememberCalls)
        assertNull(host.state.value.agentReport)
        assertTrue("迟到旧结果不能关掉新轮运行位", host.state.value.agentRunning)
        assertTrue(host.state.value.agentStreamText.isEmpty())
    }

    @Test
    fun `确定性追问成功发布回答并复位上一轮取消位且清空停止槽`() = runBlocking {
        val initial = snapshot()
        val host = FakeHost(MutableStateFlow(initial), plan = ChannelPlan.Deterministic(null))
        host.inProcessCanceled = true
        host.analysisRunPort.followupOutcome = InProcessFollowup.Answered(ChatResult("因为促销", 12, false), null, "原始稿")
        AnalysisRunCoordinator(host).runInProcessFollowup(reportFixture(), "为什么下降？", initial)
        val done = withTimeout(3_000) { host.state.first { it.followupAnswer != null || it.followupError != null } }
        assertEquals(1, host.analysisRunPort.followupCalls)
        assertEquals("因为促销", done.followupAnswer?.answer)
        assertEquals("为什么下降？", done.followupAnswer?.question)
        assertFalse(done.followupRunning)
        assertNull(done.followupError)
        assertTrue(done.followupStreamText.isEmpty())
        assertEquals(1, host.beginForegroundCalls)
        assertEquals(1, host.endForegroundCalls)
        assertNull(host.activeClients.current(ActiveClients.Slot.FOLLOWUP))
    }

    @Test
    fun `追问外发未同意时不调端口并交回可读原因`() = runBlocking {
        val initial = snapshot()
        val host = FakeHost(MutableStateFlow(initial), consent = false, plan = ChannelPlan.Classic(Channel.OPENAI))
        AnalysisRunCoordinator(host).runInProcessFollowup(reportFixture(), "问一下", initial)
        val done = withTimeout(3_000) { host.state.first { it.followupError != null } }
        assertEquals(0, host.analysisRunPort.followupCalls)
        assertEquals(1, host.consentPreviews.size)
        assertTrue(done.followupError.orEmpty().contains("未同意外发"))
        assertFalse(done.followupRunning)
        assertTrue(done.followupStreamText.isEmpty())
        assertEquals(0, host.beginForegroundCalls)
    }

    @Test
    fun `追问端口抛错映射为可读失败并清空运行位`() = runBlocking {
        val initial = snapshot()
        val host = FakeHost(MutableStateFlow(initial), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.followupFailure = IllegalStateException("模型超时")
        AnalysisRunCoordinator(host).runInProcessFollowup(reportFixture(), "问一下", initial)
        val done = withTimeout(3_000) { host.state.first { it.followupError != null } }
        assertEquals(1, host.analysisRunPort.followupCalls)
        assertTrue("失败原因应保留原文：${done.followupError}", done.followupError.orEmpty().contains("这一轮追问没成功：模型超时"))
        assertFalse(done.followupRunning)
        assertTrue(done.followupStreamText.isEmpty())
        assertNull(done.followupAnswer)
        assertEquals(1, host.beginForegroundCalls)
        assertEquals(1, host.endForegroundCalls)
        assertNull(host.activeClients.current(ActiveClients.Slot.FOLLOWUP))
    }

    @Test
    fun `分析端口抛错映射为可读失败并清空运行位`() = runBlocking {
        val host = FakeHost(MutableStateFlow(snapshot()), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.runFailure = IllegalStateException("模型超时")
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        val state = withTimeout(3_000) { host.state.first { !it.agentRunning && it.agentError != null } }
        assertEquals(1, host.analysisRunPort.runCalls)
        assertEquals(0, host.rememberCalls)
        assertTrue("错误应带原失败信息：${state.agentError}", state.agentError.orEmpty().contains("这一轮模型调用没成功：模型超时"))
        assertNull(state.agentReport)
        assertNull(state.agentStopped)
        assertEquals(1, host.beginForegroundCalls)
        assertEquals(1, host.endForegroundCalls)
        assertNull(host.runIdentity.openRun(RequestKind.Analysis))
        assertNull(host.activeClients.current(ActiveClients.Slot.ANALYSIS))
    }

    @Test
    fun `读取数据集为空时不调端口并交回运行位`() = runBlocking {
        val host = FakeHost(MutableStateFlow(snapshot()), dataset = null, plan = ChannelPlan.Deterministic(null))
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        val state = withTimeout(2_000) { host.state.first { !it.agentRunning && it.agentError != null } }
        assertTrue("应说清取不到材料：${state.agentError}", state.agentError.orEmpty().contains("取不到分析材料"))
        assertEquals(0, host.analysisRunPort.runCalls)
        assertEquals(0, host.rememberCalls)
        assertEquals(0, host.beginForegroundCalls)
        assertNull(host.runIdentity.openRun(RequestKind.Analysis))
    }

    @Test
    fun `运行中取消位生效时不发布结果并写停止文案`() = runBlocking {
        val host = FakeHost(MutableStateFlow(snapshot()), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.outcome = InProcessOutcome.Narrated(reportFixture("不该落地的正文"))
        host.analysisRunPort.onRun = { host.inProcessCanceled = true }
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        val state = withTimeout(3_000) { host.state.first { !it.agentRunning && it.agentStopped != null } }
        assertEquals(1, host.analysisRunPort.runCalls)
        assertEquals(0, host.rememberCalls)
        assertNull(state.agentReport)
        assertNull(state.agentError)
        assertTrue(state.agentStopped.orEmpty().contains("已停止：这一轮的结果没有落地成报告"))
        assertTrue(state.agentStreamText.isEmpty())
        assertEquals(1, host.beginForegroundCalls)
        assertEquals(1, host.endForegroundCalls)
        assertNull(host.runIdentity.openRun(RequestKind.Analysis))
        assertNull(host.activeClients.current(ActiveClients.Slot.ANALYSIS))
    }


    @Test
    fun `分析结果不可用映射错误文案且不发布报告`() = runBlocking {
        val host = FakeHost(MutableStateFlow(snapshot()), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.outcome = InProcessOutcome.Unavailable("模型不可用")
        val ctx = context(host)
        AnalysisRunCoordinator(host).runInProcessAnalysis("ds_1", host.state.value, ctx)
        val state = withTimeout(3_000) { host.state.first { !it.agentRunning && it.agentError != null } }
        assertEquals(1, host.analysisRunPort.runCalls)
        assertEquals(0, host.rememberCalls)
        assertNull(state.agentReport)
        assertTrue("失败原因应透传：${state.agentError}", state.agentError.orEmpty().contains("模型不可用"))
        assertEquals(1, host.beginForegroundCalls)
        assertEquals(1, host.endForegroundCalls)
        assertNull(host.runIdentity.openRun(RequestKind.Analysis))
        assertNull(host.activeClients.current(ActiveClients.Slot.ANALYSIS))
    }

    @Test
    fun `追问结果不可用映射错误文案并清空运行位`() = runBlocking {
        val initial = snapshot()
        val host = FakeHost(MutableStateFlow(initial), plan = ChannelPlan.Deterministic(null))
        host.analysisRunPort.followupOutcome = InProcessFollowup.Unavailable("模型不可用")
        AnalysisRunCoordinator(host).runInProcessFollowup(reportFixture(), "问一下", initial)
        val done = withTimeout(3_000) { host.state.first { it.followupError != null && !it.followupRunning } }
        assertEquals(1, host.analysisRunPort.followupCalls)
        assertTrue("失败原因应透传：${done.followupError}", done.followupError.orEmpty().contains("模型不可用"))
        assertNull(done.followupAnswer)
        assertTrue(done.followupStreamText.isEmpty())
        assertEquals(1, host.beginForegroundCalls)
        assertEquals(1, host.endForegroundCalls)
        assertNull(host.activeClients.current(ActiveClients.Slot.FOLLOWUP))
    }

    companion object {
        private fun dataset(): Dataset = Dataset(
            name = "样例",
            importedAt = 1L,
            columns = listOf("名称", "金额"),
            rows = listOf(listOf("A", "10")),
            columnTypes = listOf(ColumnType.TEXT, ColumnType.NUMBER),
        )
    }
}
