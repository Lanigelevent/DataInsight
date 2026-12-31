package zcx.datainsight

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import zcx.datainsight.presentation.localmodel.LocalModelController
import zcx.datainsight.presentation.ocr.OcrController
import zcx.datainsight.presentation.archives.ArchivesController
import zcx.datainsight.presentation.selection.SelectionController
import zcx.datainsight.presentation.selection.SelectionHost
import zcx.datainsight.presentation.usage.UsageUiState
import zcx.datainsight.presentation.runsupport.RunSupportController
import zcx.datainsight.presentation.runsupport.RunSupportHost
import zcx.datainsight.presentation.studio.StudioController
import zcx.datainsight.presentation.studio.StudioHost
import zcx.datainsight.presentation.access.AccessController
import zcx.datainsight.presentation.access.AccessHost
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.presentation.datasets.DatasetController
import zcx.datainsight.presentation.datasets.DatasetHost
import zcx.datainsight.presentation.actions.ActionController
import zcx.datainsight.presentation.actions.ActionHost
import zcx.datainsight.presentation.export.ExportController
import zcx.datainsight.presentation.export.ExportHost
import zcx.datainsight.presentation.text.TextController
import zcx.datainsight.presentation.text.TextHost
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.action.ActionApproval
import zcx.datainsight.platform.action.DataActionCommand
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.AgentAnswer

import zcx.datainsight.platform.LocalServices

import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import com.stragent.core.dataset.Dataset
import com.stragent.core.ports.LlmClient
import org.json.JSONArray
import zcx.datainsight.platform.data.toDomainReport
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource
import zcx.datainsight.platform.ModelVerifyTransport
import java.util.concurrent.ConcurrentHashMap
import zcx.datainsight.platform.analysis.AnalysisRunPort
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.domain.usecase.access.ModelAccessUseCase
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase
import zcx.datainsight.platform.domain.usecase.export.RenderReportExportUseCase
import zcx.datainsight.platform.domain.usecase.report.SaveReportUseCase
import zcx.datainsight.platform.SessionStore
import zcx.datainsight.platform.RequestTag
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.SampleFlowCoordinator

/**
 * 界面状态中枢。
 *
 * 关键点：**能力目录不是写死的清单**——每次连上引擎就拉一次 /search 全量，
 * 引擎里多一条能力，这里就多一张卡片（一切皆插件的第一层落法）。
 *
 * P2.8：应用级叶子依赖由 [AppContainer] 装配；`AppViewModel(application)` 构造保留，
 * 测试可用 `AppViewModel(container)` 注入替身。
 */
class AppViewModel(private val container: AppContainer) :
    AndroidViewModel(container.application),
    SelectionHost, RunSupportHost, StudioHost, AccessHost,
    DatasetHost, ActionHost, ExportHost, TextHost {

    constructor(application: Application) : this(AppContainer(application))

    override val scope: CoroutineScope get() = viewModelScope

    override suspend fun loadRoleDataset(datasetId: String): Dataset? =
        withContext(Dispatchers.IO) {
            ensureMigrated()
            sandbox.load(datasetId)
        }

    override fun app(): Application = getApplication()

    override suspend fun loadAnalysisInput(datasetId: String): AnalysisInput? =
        withContext(Dispatchers.IO) {
            ensureMigrated()
            datasetRepository.loadAnalysisInput(datasetId)
        }

    override suspend fun reloadAccessSources() = this.reloadSources()

    override suspend fun currentAccessSnapshot(): AccessSnapshot = accessSnapshot()

    override fun readinessFor(access: AccessSnapshot): ChannelReadiness = readinessOf(access)

    override fun clientForPlan(plan: ChannelPlan, access: AccessSnapshot, register: Boolean): LlmClient =
        clientFor(plan, access, register)

    /** 本机供给的持有者（批 CT-1-f 第一刀）：Studio 七动作与会话六件都从这里走，与引擎无关。 */
    override val localServices: LocalServices get() = container.localServices

    /** 客户端自己的轻量存储：报告历史与列角色记忆（都不含凭据，令牌那条线见 HostToken）。 */
    override val prefs: android.content.SharedPreferences get() = container.prefs

    internal val sideState by lazy { AppSideState(this) }
    val themeMode: MutableStateFlow<zcx.datainsight.platform.ThemeMode> get() = sideState.themeMode
    fun setThemeMode(mode: zcx.datainsight.platform.ThemeMode) = sideState.setThemeMode(mode)
    val telemetryOptIn: MutableStateFlow<Boolean> get() = sideState.telemetryOptIn
    fun setTelemetryOptIn(enabled: Boolean) = sideState.setTelemetryOptIn(enabled)
    fun buildBackup(passphrase: String, done: (String?, String?) -> Unit) =
        sideState.buildBackup(passphrase, done)
    fun restoreBackup(text: String, passphrase: String, done: (String?, String?) -> Unit) =
        sideState.restoreBackup(text, passphrase, done)
    val usage: MutableStateFlow<UsageUiState> get() = sideState.usage
    fun loadUsage(periodDays: Int = usage.value.periodDays) = sideState.loadUsage(periodDays)

    /** 列角色记忆（数据集 → 角色 → 列名）；只在这一个类里改，落盘走 [RoleStore]。 */
    override var roleMemory: Map<String, Map<String, String>> = emptyMap()

    /** 待确认的脱敏分享件（MA-3.2）：预览态只显示片段，确认后才取整份交给系统面板。 */
    override var pendingShare: zcx.datainsight.platform.export.SanitizedReportDocument? = null

    /* 引导完成标记同步读一个布尔（与 themeMode/telemetryOptIn 同法）：AppRoot 的起始目的地
     * 只在首帧定一次，若等异步 loadArchives 回填，已完成引导的用户冷启会被误判回欢迎页。
     * 报告历史等重数据仍由 loadArchives 异步加载。 */
    override val stateFlow = MutableStateFlow(
        AppUiState(
            datasetsLoading = true,
            onboardingCompleted = prefs.getBoolean(KEY_ONBOARDING, false),
        ),
    )
    val state: StateFlow<AppUiState> = stateFlow.asStateFlow()

    val egressPrompt: StateFlow<zcx.datainsight.platform.agent.EgressPrompt?> get() = sideState.egressPrompt
    suspend fun ensureEgressConsent(preview: zcx.datainsight.platform.agent.EgressPreview): Boolean =
        sideState.ensureEgressConsent(preview)
    fun resolveEgressConsent(granted: Boolean) = sideState.resolveEgressConsent(granted)

    /** 本机模型域（P2.6）：状态刷新/下载/释放的实际逻辑在控制器里，这里只留三行转发。 */
    internal val localModel by lazy {
        LocalModelController(
            state = stateFlow,
            scope = viewModelScope,
            app = getApplication(),
            onSourcesChanged = { this.reloadSources() },
        )
    }

    /** 图片识别域（P2.6）：识别/预览编辑/确认导入的实际逻辑在控制器里。 */
    internal val ocr by lazy {
        OcrController(
            stateFlow = stateFlow,
            scope = viewModelScope,
            app = getApplication(),
            onImport = { name, csv -> importDataset(name, csv) },
            onImportProse = { name, text -> executeImport(name, text, prose = true) },
            onImportMixed = { name, csv, text -> executeImportMixed(name, csv, text) },
        )
    }

    override fun recognizeImage(uri: Uri, chinese: Boolean) = ocr.recognizeImage(uri, chinese)

    /** 归档/会话域（P2.6）：报告历史、引导标记与会话缓存的读写都在控制器里。 */
    internal val archives by lazy {
        ArchivesController(
            stateFlow = stateFlow,
            scope = viewModelScope,
            storage = zcx.datainsight.presentation.archives.ArchivesStorage(
                prefs = prefs,
                historyStore = reportHistoryStore,
                localServices = localServices,
            ),
            onRemember = { report ->
                val savedAt = System.currentTimeMillis()
                saveReportUseCase.execute(report.toDomainReport(savedAt))
            },
            onRoleMemoryLoaded = { roleMemory = it },
        )
    }

    override suspend fun rememberArchive(entry: ArchivedReport) = archives.rememberArchive(entry)

    override fun refreshSessionCache(jsonArrayOfSessions: JSONArray) = archives.refreshSessionCache(jsonArrayOfSessions)

    internal fun removeSessionFromCache(sessionId: String) = archives.removeSessionFromCache(sessionId)

    internal fun clearSessionCache() = archives.clearSessionCache()

    internal fun loadArchives() = archives.loadArchives()

    /** 数据集/档案/设定选择域（P2.6）：三条轮次作废线与列画像回写都在控制器里。 */
    internal val selection by lazy { SelectionController(this) }

    override fun selectDataset(datasetId: String) = selection.selectDataset(datasetId)

    override fun selectAgent(agentId: String) = selection.selectAgent(agentId)

    /** 运行支撑域（P2.6）：运行开头复位、材料读口、追问落盘与回合窗都在控制器里。 */
    private val runSupport by lazy { RunSupportController(this) }

    internal fun beginAnalysisRun() = runSupport.beginAnalysisRun()

    suspend fun loadAnalysisDataset(datasetId: String): Dataset? = runSupport.loadAnalysisDataset(datasetId)

    suspend fun stopFollowupIfCancelled(tag: RequestTag): Boolean = runSupport.stopFollowupIfCancelled(tag)

    suspend fun recordFollowupMessages(sessionId: String?, question: String, answer: AgentAnswer) =
        runSupport.recordFollowupMessages(sessionId, question, answer)

    override fun usageWindowLine(startedAt: Long, label: String): String =
        runSupport.usageWindowLine(startedAt, label)

    /** Studio 登录/开关/模型目录/接入自证域（P2.6）：实际逻辑在控制器里。 */
    internal val studio by lazy { StudioController(this) }

    fun openAiVerifyTransport(access: AccessSnapshot, key: String, plan: ChannelPlan): ModelVerifyTransport =
        studio.openAiVerifyTransport(access, key, plan)

    /** 接入配置/凭据/迁移域（P2.6）：档案、Key、通道解析、客户端装配与实际迁移都在控制器里。 */
    internal val access by lazy { AccessController(this) }

    fun storeFor(profileId: String): CredentialStore = container.storeFor(profileId)

    fun saveAccess(profileId: String, label: String, baseUrl: String, model: String) =
        access.saveAccess(profileId, label, baseUrl, model)

    override suspend fun accessSnapshot(): AccessSnapshot = access.accessSnapshot()

    fun clientFor(plan: ChannelPlan, access: AccessSnapshot, register: Boolean = true): LlmClient =
        this.access.clientFor(plan, access, register)

    fun providerFailureText(plan: ChannelPlan, access: AccessSnapshot, reason: String): String =
        this.access.providerFailureText(plan, access, reason)

    fun realClient(channel: Channel, access: AccessSnapshot, register: Boolean = true): LlmClient =
        this.access.realClient(channel, access, register)

    override fun readinessOf(access: AccessSnapshot): ChannelReadiness = this.access.readinessOf(access)

    override fun studioInProcessReady(): Boolean = access.studioInProcessReady()

    override fun ensureMigrated(): MigrationReport = access.ensureMigrated()

    override fun hostApplication(): HostApplication = getApplication()

    override fun migrateOnce(): MigrationReport = ensureMigrated()

    override suspend fun runImport(
        name: String,
        payload: String,
        prose: Boolean,
        metrics: DatasetMetrics,
    ): ImportResult = executeImport(name, payload, prose, metrics)

    override suspend fun runImportMixed(
        name: String,
        csv: String,
        proseText: String,
        metrics: DatasetMetrics,
    ): ImportResult = executeImportMixed(name, csv, proseText, metrics)

    override suspend fun deleteDatasetNow(datasetId: String): Boolean = this.executeDelete(datasetId)

    /** 数据集目录/导入/样例/删除/分享接收域（P2.6）：实际逻辑在控制器里。 */
    internal val datasets by lazy { DatasetController(this) }

    override fun loadDatasets(query: String) = datasets.loadDatasets(query)

    override fun importDataset(name: String, csv: String) = datasets.importDataset(name, csv)

    fun reimportDataset(id: String, shape: zcx.datainsight.platform.dataset.ReimportShape) =
        datasets.reimportDataset(id, shape)

    override suspend fun exportSecrets(): List<String> = this.reportExportSecrets()

    /** 动作执行/导入落库/分享域（P2.6）：实际逻辑在控制器里。 */
    internal val actions by lazy { ActionController(this) }

    override fun actionApproval(): ActionApproval = actions.actionApproval()

    override fun actionCommand(
        verb: DataActionVerb,
        target: DataActionTarget,
        contentDigest: String,
    ): DataActionCommand = actions.actionCommand(verb, target, contentDigest)

    override fun refreshActionEffects() = actions.refreshActionEffects()

    fun reconcileActionEffect(invocationId: String, applied: Boolean) =
        actions.reconcileActionEffect(invocationId, applied)

    override fun markActionFailed(start: ActionExecutionStart.Approved, cause: Throwable) =
        actions.markActionFailed(start, cause)

    suspend fun executeImport(
        name: String,
        payload: String,
        prose: Boolean = false,
        metrics: DatasetMetrics = DatasetMetrics(),
    ): ImportResult = actions.executeImport(name, payload, prose, metrics)

    suspend fun executeImportMixed(
        name: String,
        csv: String,
        proseText: String,
        metrics: DatasetMetrics = DatasetMetrics(),
    ): ImportResult = actions.executeImportMixed(name, csv, proseText, metrics)

    override suspend fun executeExportBuild(
        target: DataActionTarget,
        contentDigest: String,
        build: () -> Pair<ExportFileResult?, String?>,
    ): Pair<ExportFileResult?, String?> = actions.executeExportBuild(target, contentDigest, build)

    override suspend fun executeExportSave(export: ExportFileResult, uri: Uri) =
        actions.executeExportSave(export, uri)

    override suspend fun beginModelAction(datasetId: String): ActionExecutionStart.Approved? =
        actions.beginModelAction(datasetId)

    suspend fun verifyFollowupArchived(sessionId: String?, answer: String): String? =
        actions.verifyFollowupArchived(sessionId, answer)

    override suspend fun completeModelAction(start: ActionExecutionStart.Approved, archivedDigest: String) =
        actions.completeModelAction(start, archivedDigest)

    override suspend fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) =
        actions.failModelAction(start, cause)

    override fun renderExport(
        formatId: String,
        document: SanitizedReportDocument,
        dataset: zcx.datainsight.platform.export.ExportDataset?,
    ): ByteArray =
        renderReportExportUseCase.render(formatId, document, dataset)

    /** 导出/保存/诊断包域（P2.6）：实际逻辑在控制器里。 */
    internal val export by lazy { ExportController(this) }

    fun exportToFile(
        format: ExportFormat,
        title: String,
        markdown: String,
        datasetId: String?,
        source: SanitizedSource,
    ) = export.exportToFile(format, title, markdown, datasetId, source)

    fun buildExport(
        app: Application,
        format: ExportFormat,
        document: SanitizedReportDocument,
        datasetId: String?,
    ): Pair<ExportFileResult?, String?> = export.buildExport(app, format, document, datasetId)

    fun exportTextRecordFile(view: zcx.datainsight.platform.text.TextRecordView, format: ExportFormat) =
        export.exportTextRecordFile(view, format)

    override fun clientForRun(plan: ChannelPlan, access: AccessSnapshot): LlmClient =
        clientFor(plan, access)

    override suspend fun runImportProse(name: String, text: String, prose: Boolean): ImportResult =
        executeImport(name, text, prose)

    /** 正文记录/文本总结/文本追问域（P2.6）：实际逻辑在控制器里。 */
    internal val text by lazy { TextController(this) }

    fun importProseText(name: String, text: String) = this.text.importProseText(name, text)

    /**
     * 样例一键动线的协调器（EX-03 / D11 F03）：一次点击 ⇒ 至多一轮导入、一轮分析、一跳导航。
     *
     * 判据（阶段锁、轮代号、该选哪份档案）全在 `platform/SampleFlow.kt` 这把零 Android 的尺子里，
     * 这里只负责照它给的 [SampleStep] 执行真实动作——包括"什么都不做"这一条。
     */
    override val sampleFlow = SampleFlowCoordinator { stateFlow.value.agents }

    /**
     * 异步结果的轮次账本（EX-04 / D11 F06）：画像、分析、追问三类迟到的回写都先问它"这一份
     * 还算不算当前轮"，算才落状态、才算这一轮的归档。
     *
     * 界面里那些 `agentRunning` / `followupRunning` / `roleLoading` 是**给用户看的**（按钮置灰、
     * 转圈），不是锁；真正的锁在这把尺子里，所以"只靠禁用按钮防重复"在这里被顶掉——
     * 同一轮里第二枚请求会被 [RunIdentityCoordinator.admit] 明确拒绝并给出理由。
     */
    override val runIdentity = RunIdentityCoordinator()

    /** 进程内那路的取消位（排期 §三② 第 7 步）：core 的 `cancelSignal` 每回合读它，每轮开始复位。 */
    @Volatile
    override var inProcessCanceled = false

    /** T2 文本总结的取消位：与主分析分开两格——两条链互不掐对方的停止键。 */
    @Volatile
    override var textSummaryCanceled = false

    /** T3-a 文本追问的取消位（与总结、主分析各一格）。 */
    @Volatile
    override var textFollowupCanceled = false

    /**
     * 凭据落盘面（批 CW-1 交付的 `CredentialStore`）。**目录常量只有这一个出处**——
     * 判据 `model-credential-hygiene` 钉的就是"落点与引擎数据目录不同根"，构造点跑了这一格那条就是空话。
     *
     * 统一入口之后一把 Key 一个槽：默认槽沿用原文件名（老用户那把 Key 原地不动），
     * 其余按档案号分文件。落盘纪律一字未改，只是各存各的，互不覆盖。
     */
    override val credentialSlots: ConcurrentHashMap<String, CredentialStore> get() = container.credentialSlots

    /** 接入配置（base / 模型名 / 通道）。Key 不在这里：它只从 [CredentialStore] 读，第二条落盘路径不许长出来。 */
    override val accessPrefs: FilePrefsStore get() = container.accessPrefs

    /**
     * 数据权威（批 CT-0a）：清单 / 导入 / 删除 / 导出取行 / 画像与报告的原料都从这里出。
     * 目录与引擎的 `files/data` **分家**：引擎那份在换面之后只当"报告时按需导入的临时副本"，
     * 两处权威就是 D5-T-230 / D5-T-237 记过两次的形状，所以这里不许出现双写。
     */
    override val sandbox: DatasetSandbox get() = container.sandbox

    private val services by lazy { AppServices(this) }
    override val datasetRepository: DatasetRepository get() = services.datasetRepository
    override val loadDatasetsUseCase: LoadDatasetsUseCase get() = services.loadDatasetsUseCase
    internal val credentialRepository: CredentialRepository get() = services.credentialRepository
    override val modelAccessUseCase: ModelAccessUseCase get() = services.modelAccessUseCase
    override val modelChannelUseCase: ModelChannelUseCase get() = container.modelChannelUseCase
    internal val renderReportExportUseCase: RenderReportExportUseCase get() = container.renderReportExportUseCase
    internal val analysisRunPort: AnalysisRunPort get() = container.analysisRunPort

    internal val analysisRequestFactory get() = services.analysisRequestFactory
    internal val sessionRecorder get() = services.sessionRecorder
    internal val reportPublisher get() = services.reportPublisher
    internal val analysisRunCoordinator get() = services.analysisRunCoordinator
    internal val reportHistoryStore get() = services.reportHistoryStore
    internal val reportRepository get() = services.reportRepository
    internal val saveReportUseCase: SaveReportUseCase get() = services.saveReportUseCase

    override val actionExecutor: DataActionExecutor get() = services.actionExecutor

    /** 在途模型调用的分槽登记：分析/追问/文本总结/文本追问各占一槽，停止键只取消自己那一槽。 */
    override val activeClients = ActiveClients()

    init { startViewModel() }

    /** 当前智能体报告能力声明的分析设定（清单没回来 / 旧引擎没声明时是空表）。 */
    override fun reportSpecs(snapshot: AppUiState): List<AnalysisOption> = reportSpecsOf(snapshot)

    /**
     * 开始分析：智能体自己挑能力、自己调、自己写报告。
     *
     * 一轮分析的身份在这几行里成型（EX-04 第 1、4、5 步）：
     * ① 先问闸——列画像还在途、而这份数据**有**你确认过的角色时，不默用空角色开跑；
     * ② 再向轮次账本要一枚代号——同一轮里的第二枚请求被明确拒绝，不是只把按钮置灰；
     * ③ 参数一律取自**发起那一刻的不可变快照**（[RunContext]），之后界面怎么改都不影响
     *    这一轮实际发出去的东西；
     * ④ 回写前先 [RunIdentityCoordinator.settle]：不属于当前轮的结果一个字都不改，
     *    也不会把旧产物自动归档到当前轮。
     */
    override fun runAgentAnalysis() = runAgentAnalysisFlow()

    internal companion object {
        /** 沙箱目录（批 CT-0a）：与引擎的 files/data 分家，唯一出处在这里。 */
        const val SANDBOX_DIR = "datasets"

        /** 本机 UI 存储的键（报告历史 / 列角色记忆 / 会话缓存 / 引导完成）。 */
        const val KEY_REPORT_HISTORY = "report.history"
        const val KEY_EGRESS_CONSENTS = "egress.consents"
        const val KEY_ROLE_MEMORY = "role.memory"
        const val KEY_SESSION_CACHE = SessionStore.PrefsKey
        const val KEY_ONBOARDING = "onboarding.completed"
        const val KEY_THEME_MODE = "appearance.theme.mode"

        const val SAMPLE_NAME = AppSamples.NAME
        val SAMPLE_CSV get() = AppSamples.CSV
    }
}
