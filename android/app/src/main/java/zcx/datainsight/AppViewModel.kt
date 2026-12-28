package zcx.datainsight

import android.annotation.SuppressLint
import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.stragent.core.ai.BodyDelta
import com.stragent.core.ai.ChapterProgress
import com.stragent.core.ai.ChatTurn
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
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
import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.AbilityCatalog
import zcx.datainsight.platform.AbilityDescriptor
import zcx.datainsight.platform.Admission
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.AgentProfile
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.CatalogOrigin
import zcx.datainsight.platform.DeclaredCapability

import zcx.datainsight.platform.InProcessCatalog
import zcx.datainsight.platform.InProcessOutcome
import zcx.datainsight.platform.InProcessRequest
import zcx.datainsight.platform.InProcessRunContext
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.InProcessFollowup
import zcx.datainsight.platform.InProcessFollowupRequest
import zcx.datainsight.platform.context.AnalysisContextInput
import zcx.datainsight.platform.context.FollowupContextInput
import zcx.datainsight.platform.context.ProductionContextBuilder

import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.ModelUsageLedger
import zcx.datainsight.platform.agent.UsageReport
import zcx.datainsight.platform.ReportBackup
import zcx.datainsight.platform.Telemetry
import zcx.datainsight.platform.TelemetryPolicy
import com.stragent.core.dataset.summarize
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.CatalogOutcome
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ChapterStream
import zcx.datainsight.platform.agent.CredentialRules
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.FollowupHistory
import zcx.datainsight.platform.agent.InProcessAgents
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.InProcessSettings
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyState
import zcx.datainsight.platform.agent.ModelAccess
import zcx.datainsight.platform.agent.ModelCatalog
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient
import zcx.datainsight.platform.agent.SaveOutcome
import zcx.datainsight.platform.agent.SourceInputs
import zcx.datainsight.platform.studio.StudioProtocol
import zcx.datainsight.platform.agent.StreamingFollowupClient
import zcx.datainsight.platform.agent.StudioLlmClient
import zcx.datainsight.platform.agent.UnprovisionedLlmClient
import zcx.datainsight.cap.device.DeviceReadiness
import zcx.datainsight.cap.device.KeystoreProtector
import com.stragent.core.dataset.Dataset
import com.stragent.core.ports.LlmClient
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.data.toDomainReport
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.formatEngineTime
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.AnalysisOptions
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.ColumnChoice
import zcx.datainsight.platform.ColumnProfiles
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.ImportWording
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.ImportRoute
import zcx.datainsight.platform.dataset.LocalImportFormats
import zcx.datainsight.platform.dataset.LocalTableImport
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.NodeDatasetMigration
import zcx.datainsight.platform.dataset.StrictDatasetCsv
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.DeviceCap
import zcx.datainsight.platform.DeviceCapWording
import zcx.datainsight.cap.device.ReportNotifier
import zcx.datainsight.platform.DiagnosticsBundle
import zcx.datainsight.platform.DiagnosticsLocal
import zcx.datainsight.platform.DiagnosticsReport
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.ExportStore
import zcx.datainsight.platform.export.DatasetFetch
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource
import zcx.datainsight.platform.export.ReportExports
import zcx.datainsight.platform.FollowupContext
import zcx.datainsight.platform.Inbox
import zcx.datainsight.platform.InboxFile
import zcx.datainsight.platform.CallReturn
import zcx.datainsight.platform.ListReturn
import zcx.datainsight.platform.ModelVerifyCore
import zcx.datainsight.platform.ModelVerifyLocal
import zcx.datainsight.platform.ModelVerifyTransport
import zcx.datainsight.platform.ModelVerifyReport
import zcx.datainsight.platform.OcrCsv
import zcx.datainsight.platform.OcrImages
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.OcrRecognize
import zcx.datainsight.platform.OcrRetention
import zcx.datainsight.platform.OcrTable
import java.io.File
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.ReportExport
import zcx.datainsight.platform.analysis.AgentHostAnalysisRunPort
import zcx.datainsight.platform.analysis.AnalysisRunCall
import zcx.datainsight.platform.analysis.AnalysisRunPort
import zcx.datainsight.platform.analysis.FollowupRunCall
import zcx.datainsight.platform.data.SandboxDatasetRepository
import zcx.datainsight.platform.data.StoredCredentialRepository
import zcx.datainsight.platform.data.StoredReportRepository
import zcx.datainsight.platform.data.toArchived
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.domain.repository.ReportRepository
import zcx.datainsight.platform.domain.usecase.access.ModelAccessUseCase
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase
import zcx.datainsight.platform.domain.usecase.export.RenderReportExportUseCase
import zcx.datainsight.platform.domain.usecase.report.SaveReportUseCase
import zcx.datainsight.platform.ReportPdfWriter
import zcx.datainsight.platform.RequestKind
import zcx.datainsight.platform.RoleStore
import zcx.datainsight.platform.RunContext
import zcx.datainsight.platform.SessionStore
import zcx.datainsight.platform.RequestTag
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.SampleFlowCoordinator
import zcx.datainsight.platform.SampleStep
import zcx.datainsight.platform.Settled
import zcx.datainsight.platform.StudioLoginResult
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioOutcome
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.studioEnable
import zcx.datainsight.platform.studioLogin
import zcx.datainsight.platform.studioLogout
import zcx.datainsight.platform.studioModels
import zcx.datainsight.platform.studioPasteSession
import zcx.datainsight.platform.studioSendCode
import zcx.datainsight.platform.studioStatus
// 会话六件是 LocalServices 的同包扩展（批 CT-1-f 拆到 SessionApi.kt），要显式引进来。
import zcx.datainsight.platform.addSessionMessage
import zcx.datainsight.platform.createSession
import zcx.datainsight.platform.InProcessReportAbility
import zcx.datainsight.platform.listSessions
import zcx.datainsight.platform.sessions
import com.stragent.core.report.ReportLib
import zcx.datainsight.platform.setSessionReport
import zcx.datainsight.platform.readSession
import zcx.datainsight.platform.RestoredSession
import zcx.datainsight.platform.SessionRestore
import androidx.core.content.edit

/** 界面总状态。 */
/**
 * T1b：文件导入的两条路各自的载荷。表格路优先且逐字不动；正文路只在表格路拒绝时接手，
 * 并把表格路的拒绝原因一起带出来（回执要说清按哪条判的）。
 */

/**
 * 界面状态中枢。
 *
 * 关键点：**能力目录不是写死的清单**——每次连上引擎就拉一次 /search 全量，
 * 引擎里多一条能力，这里就多一张卡片（一切皆插件的第一层落法）。
 *
 * P2.8：应用级叶子依赖由 [AppContainer] 装配；`AppViewModel(application)` 构造保留，
 * 测试可用 `AppViewModel(container)` 注入替身。
 */
class AppViewModel(private val container: AppContainer) : AndroidViewModel(container.application), SelectionHost, RunSupportHost, StudioHost, AccessHost, DatasetHost, ActionHost, ExportHost, TextHost {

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

    /** 外观模式：设置页可切换，立即生效并持久化；不进 AppUiState 大对象（与主题一起独立订阅）。 */
    val themeMode: MutableStateFlow<zcx.datainsight.platform.ThemeMode> =
        MutableStateFlow(zcx.datainsight.platform.ThemeMode.parse(prefs.getString(KEY_THEME_MODE, null)))

    fun setThemeMode(mode: zcx.datainsight.platform.ThemeMode) {
        prefs.edit { putString(KEY_THEME_MODE, mode.id) }
        themeMode.value = mode
    }

    /** 崩溃/核心指标上报：默认关闭；用户显式打开后才把脱敏事件排进本机队列。 */
    val telemetryOptIn: MutableStateFlow<Boolean> =
        MutableStateFlow(TelemetryPolicy.parseStored(prefs.getString(TelemetryPolicy.KEY_OPT_IN, null)))

    fun setTelemetryOptIn(enabled: Boolean) {
        Telemetry.setOptIn(getApplication(), enabled)
        telemetryOptIn.value = enabled
    }

    /**
     * 生成备份文本（报告历史 + 本机会话）。passphrase 为空=明文，非空=PBKDF2-HMAC-SHA256 120k + AES-256-GCM。
     * 回调在主线程；失败给可读原因，不把半截内容当成功返回。
     */
    fun buildBackup(passphrase: String, done: (String?, String?) -> Unit) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val sessionArray = localServices.listSessions(includeArchived = true)
                        ?: error("本机会话列表读不出，备份未生成")
                    val sessions = (0 until sessionArray.length()).mapNotNull { sessionArray.optJSONObject(it) }
                    ReportBackup.encode(stateFlow.value.reportHistory, sessions, passphrase)
                }
            }
            result.fold(
                onSuccess = { done(it, null) },
                onFailure = { done(null, it.message ?: "备份生成失败") },
            )
        }
    }

    /** 从备份恢复：报告历史与会话都只新增缺失 id，不覆盖已有；回执带新增/跳过计数。 */
    fun restoreBackup(text: String, passphrase: String, done: (String?, String?) -> Unit) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val snapshot = ReportBackup.decode(text, passphrase)
                    val repo = localServices.sessionRepository ?: error("本机会话存储未接线，备份未恢复")
                    var reportAdded = 0
                    var reportSkipped = 0
                    val persisted = reportHistoryStore.mutate { current ->
                        val pair = ReportBackup.mergeReports(current, snapshot.reports)
                        reportAdded = pair.second.reportsAdded
                        reportSkipped = pair.second.reportsSkipped
                        pair.first
                    }
                    if (!persisted) error("报告历史写入失败，备份未恢复")
                    val outcome = repo.importSnapshot(JSONArray().apply { snapshot.sessions.forEach { put(it) } })
                    val refreshed = localServices.listSessions(includeArchived = true) ?: JSONArray()
                    refreshSessionCache(refreshed)
                    "已恢复：新增 $reportAdded 份报告、${outcome.added} 个会话（跳过已有/无效：报告 $reportSkipped、会话 ${outcome.skipped}）"
                }
            }
            result.fold(
                onSuccess = { done(it, null) },
                onFailure = { done(null, it.message ?: "恢复失败") },
            )
        }
    }

    /** 模型用量页：只读本机 files/usage 台账，读取与聚合在 IO 线程；不联网、不含正文。 */
    val usage = MutableStateFlow(UsageUiState())
    private var usageRequest = 0

    fun loadUsage(periodDays: Int = usage.value.periodDays) {
        val days = periodDays.coerceIn(1, 30)
        val request = ++usageRequest
        usage.update {
            it.copy(
                periodDays = days,
                loading = true,
                error = null,
                // 换窗口时旧汇总属于另一个天数，不能挂着旧数字配新选中态。
                summary = if (it.periodDays == days) it.summary else null,
            )
        }
        viewModelScope.launch {
            val now = System.currentTimeMillis()
            val result = withContext(Dispatchers.IO) {
                val dir = java.io.File(getApplication<Application>().filesDir, "usage")
                val from = UsageReport.windowStart(now, days)
                val rows = UsageReport.read(dir, from, now)
                if (rows == null) {
                    Result.failure<zcx.datainsight.platform.agent.UsageSummary>(
                        IllegalStateException("读不到用量台账（还没有模型调用记录，或本机目录不可读）"),
                    )
                } else {
                    Result.success(UsageReport.summarize(rows, days, from, now))
                }
            }
            if (request != usageRequest) return@launch
            result.fold(
                onSuccess = { summary -> usage.update { it.copy(loading = false, summary = summary, error = null) } },
                onFailure = { error ->
                    // 读不出时清掉旧汇总：保留上一轮数字会与"读不到"同时出现，像一份当前读数。
                    usage.update { it.copy(loading = false, summary = null, error = error.message ?: "用量台账读取失败") }
                },
            )
        }
    }

    /** 列角色记忆（数据集 → 角色 → 列名）；只在这一个类里改，落盘走 [RoleStore]。 */
    override var roleMemory: Map<String, Map<String, String>> = emptyMap()

    /** 待确认的脱敏分享件（MA-3.2）：预览态只显示片段，确认后才取整份交给系统面板。 */
    override var pendingShare: zcx.datainsight.platform.export.SanitizedReportDocument? = null

    override val stateFlow = MutableStateFlow(AppUiState(datasetsLoading = true))
    val state: StateFlow<AppUiState> = stateFlow.asStateFlow()

    /** 外发同意闸状态机（纯层可测）：挂起/确认/持久化都在 gate 内部，AppViewModel 只转发。 */
    private val egressGate by lazy {
        zcx.datainsight.platform.agent.EgressConsentGate(
            granted = prefs.getStringSet(KEY_EGRESS_CONSENTS, emptySet()).orEmpty(),
            persist = { keys -> prefs.edit { putStringSet(KEY_EGRESS_CONSENTS, HashSet(keys)) } },
        )
    }
    val egressPrompt: StateFlow<zcx.datainsight.platform.agent.EgressPrompt?> get() = egressGate.prompt

    suspend fun ensureEgressConsent(preview: zcx.datainsight.platform.agent.EgressPreview): Boolean =
        egressGate.ensureConsent(preview)

    /** 界面确认回调：同意写入同意键（绑定内容版本/接收方/样本范围/预览摘要），拒绝不落盘。 */
    fun resolveEgressConsent(granted: Boolean) = egressGate.resolve(granted)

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
            prefs = prefs,
            historyStore = reportHistoryStore,
            localServices = localServices,
            onRemember = { report ->
                val savedAt = System.currentTimeMillis()
                saveReportUseCase.execute(report.toDomainReport(savedAt))
            },
            onRoleMemoryLoaded = { roleMemory = it },
        )
    }

    override fun rememberArchive(entry: ArchivedReport) = archives.rememberArchive(entry)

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

    override fun completeModelAction(start: ActionExecutionStart.Approved, archivedDigest: String) =
        actions.completeModelAction(start, archivedDigest)

    override fun failModelAction(start: ActionExecutionStart.Approved, cause: Throwable) =
        actions.failModelAction(start, cause)

    override fun renderExport(formatId: String, document: SanitizedReportDocument, dataset: zcx.datainsight.platform.export.ExportDataset?): ByteArray =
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
     */
    /**
     * 凭据落盘面（批 CW-1 交付的 `CredentialStore`）。**目录常量只有这一个出处**——
     * 判据 `model-credential-hygiene` 钉的就是"落点与引擎数据目录不同根"，构造点跑了这一格那条就是空话。
     *
     * 统一入口之后一把 Key 一个槽：默认槽沿用原文件名（老用户那把 Key 原地不动），
     * 其余按档案号分文件。落盘纪律一字未改，只是各存各的，互不覆盖。
     */
    override val credentialSlots: HashMap<String, CredentialStore> get() = container.credentialSlots

    /** 接入配置（base / 模型名 / 通道）。Key 不在这里：它只从 [CredentialStore] 读，第二条落盘路径不许长出来。 */
    override val accessPrefs: FilePrefsStore get() = container.accessPrefs

    /**
     * 数据权威（批 CT-0a）：清单 / 导入 / 删除 / 导出取行 / 画像与报告的原料都从这里出。
     * 目录与引擎的 `files/data` **分家**：引擎那份在换面之后只当"报告时按需导入的临时副本"，
     * 两处权威就是 D5-T-230 / D5-T-237 记过两次的形状，所以这里不许出现双写。
     */
    override val sandbox: DatasetSandbox get() = container.sandbox

    override val datasetRepository: DatasetRepository by lazy { SandboxDatasetRepository(sandbox) }
    override val loadDatasetsUseCase: LoadDatasetsUseCase by lazy { LoadDatasetsUseCase(datasetRepository) }

    internal val credentialRepository: CredentialRepository by lazy {
        StoredCredentialRepository(
            loadProfiles = { this.loadProfiles() },
            storeProfiles = { accessPrefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(it)) },
            storeFor = { id -> storeFor(id) },
        )
    }
    override val modelAccessUseCase: ModelAccessUseCase by lazy { ModelAccessUseCase(credentialRepository) }
    override val modelChannelUseCase: ModelChannelUseCase get() = container.modelChannelUseCase
    internal val renderReportExportUseCase: RenderReportExportUseCase get() = container.renderReportExportUseCase
    internal val analysisRunPort: AnalysisRunPort get() = container.analysisRunPort

    internal val analysisRequestFactory by lazy {
        AnalysisRequestFactory(
            overrides = { InProcessSettings.overrides(accessPrefs) },
            usageLine = { runStartedAt ->
                val usageDir = java.io.File(getApplication<Application>().filesDir, "usage")
                val endedAt = System.currentTimeMillis()
                val n = ModelUsageLedger.countBetween(usageDir, runStartedAt, endedAt)
                fun at(ms: Long) = java.time.Instant.ofEpochMilli(ms)
                    .truncatedTo(java.time.temporal.ChronoUnit.MILLIS).toString()
                val inProc = zcx.datainsight.platform.agent.RunCallCounter.count()
                if (n == null) "" else "本轮模型：$n 次（本轮回合按台账计） · " +
                    "进程内调用 $inProc 次（两本账${if (n == inProc) "一致" else "不一致"}） · " +
                    "本轮口径=这一次分析 ${at(runStartedAt)} → ${at(endedAt)}（台账每行的时刻与这两端是同一把钟）"
            },
            cancel = { inProcessCanceled },
        )
    }

    internal val sessionRecorder by lazy {
        SessionRecorder(
            appendAssistant = { sessionId, text ->
                localServices.addSessionMessage(sessionId, "assistant", text)
            },
            attachReport = { sessionId, reportId -> localServices.setSessionReport(sessionId, reportId) },
            refresh = { localServices.listSessions()?.let { arr -> refreshSessionCache(arr) } },
        )
    }

    internal val reportPublisher by lazy {
        ReportPublisher(
            update = { transform -> stateFlow.update(transform) },
            remember = { report -> this.rememberReport(report) },
            notify = { outcome -> this.notifyOutcome(outcome) },
            recordSession = { sessionId, report, reportId ->
                sessionRecorder.record(sessionId, report, reportId)
            },
        )
    }

    private val analysisRunHost by lazy { AnalysisRunHost(this) }
    internal val analysisRunCoordinator by lazy { AnalysisRunCoordinator(analysisRunHost) }

    internal val reportHistoryStore: zcx.datainsight.platform.data.ReportHistoryStore by lazy {
        zcx.datainsight.platform.data.ReportHistoryStore(
            load = { stateFlow.value.reportHistory },
            persist = { next -> commitReportHistory(ReportArchive.encode(next)) },
            onChanged = { next -> stateFlow.update { it.copy(reportHistory = next) } },
        )
    }
    internal val reportRepository: ReportRepository by lazy {
        StoredReportRepository(
            load = { stateFlow.value.reportHistory },
            store = { next ->
                commitReportHistory(ReportArchive.encode(next))
                stateFlow.update { it.copy(reportHistory = next) }
            },
            toArchive = { report, now -> report.toArchived(now) },
            history = reportHistoryStore,
        )
    }
    @SuppressLint("UseKtx")
    private fun commitReportHistory(encoded: String): Boolean =
        prefs.edit().putString(KEY_REPORT_HISTORY, encoded).commit()

    internal val saveReportUseCase: SaveReportUseCase by lazy { SaveReportUseCase(reportRepository) }

    override val actionExecutor: DataActionExecutor by lazy { actions.createActionExecutor() }

    /** 在途模型调用的分槽登记：分析/追问/文本总结/文本追问各占一槽，停止键只取消自己那一槽。 */
    override val activeClients = ActiveClients()

    init {
        loadArchives()
        /* 批 CT-1-c：会话权威在本机，列表不再等引擎就绪——启动即刷新一次缓存，
         * 引擎未起时历史会话照样看得见。 */
        this.refreshSessionList()
        /* 权威在本机，就不该被任何远端的可用性闸住（批 CT-0a 那句理由）：2026-11-12 设备现场抓到
         * 数据集清单与能力目录只在引擎健康那一支里加载，引擎起不来时盘上有三份数据而数据集页写
         * 「本机还没有数据集」。批 CT-1-f 拔掉运行面后，启动即读就是永久形状。 */
        this.loadCatalog()
        stateFlow.update { it.copy(reportEngines = AgentHost.declaredReportEngines()) }
        loadDatasets(stateFlow.value.datasetQuery)
        viewModelScope.launch { this@AppViewModel.recoverActionEffects() }
        /* 本机那份 Studio 状态也要在启动时就有：它此前的唯一调用点挂在 StudioScreen 的进入钩子上
         * （`AppRoot.kt:300` 的 `onRefresh = viewModel::loadStudioStatus`），所以没进过那一屏的人
         * 打开设置页只会看到 `登录状态读取中…`。读数本来就在本机件里，缺的只是这一次调用。 */
        this.loadStudioStatus()
        /* 统一模型入口的清单也要在启动时就有：没进过设置页的人打开分析页，
         * 「选模型」那一步不该是空的——档案与选中项本来就在本机 prefs 里。 */
        viewModelScope.launch { this@AppViewModel.reloadSources() }
    }

    // -------------------------------------------------------- Studio 登录（D3-D-041）
    //
    // 登录态由**本机登录件**持有（platform/studio/，批 CT-1-b）：App 只发动作、读摘要，
    // cookie 不经过界面、不进日志。每个改变实况的动作都顺手重读一次本机状态，
    // 让设置页与分析页的由谁生成标注立刻对上。

    // -------------------------------------------------------- 智能体主流程
    //
    // 交互顺序（批 CD 起三步）：选数据 → 分析设定 →（可选）写目标 → 开始分析。
    // 分析过程里智能体自己挑能力、自己调用，用户**不手动触发任何能力**。

    /**
     * 设置页那条开关的写入点：prefs 与 state 同批写，读数只有一个出处（决策 D-8——必须运行时可切，
     * 否则"一个窗口跑两段读数"就要出两次包，而第二次出包正落在上游冻结窗口里 ⇒ 真机整轮作废）。
     */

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

    /**
     * 追问：接着刚才那轮分析问一句（引擎侧复用结果，不重算）。
     *
     * 追问的身份来自**那份报告**，不是此刻的下拉框（EX-04 第 6 步）：档案编号、数据集编号、
     * 这一轮用的设定全部从 [AgentReport] 取——目标后来被改过也照样按报告里的目标问，界面上
     * 那行提示由 [AppUiState.reportUsesOldGoal] 负责说明。报告与当前选择已经对不上号时直接拒绝，
     * 不假装"还能问"（那是把新问题接到错的答案上）。
     */

    // -------------------------------------------------------- 报告历史（P1-1）

    /**
     * 归档一轮分析。
     *
     * 存的是**Markdown 全文**（[ReportExport] 生成）：历史的第一用途是回头看与发出去，
     * 带走之后在电脑上也能读；重新打开不依赖引擎、不依赖旧版本解析器。
     */

    /* ---------------------------------------------------------------- 引导页（D5-T-199） */

    /* ---------------------------------------------------------------- 会话缓存（D5-T-195） */

        /** 当前目录里的一条能力。 */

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

        const val SAMPLE_NAME = "样例 · 门店月度销售"

        /** 内置样例：三门店 × 两月 × 两品类。有指标、维度、时间列，导入即可跑通整条链路。 */
        val SAMPLE_CSV = """
            门店,月份,品类,销售额,订单数
            东城店,2024-01,饮品,12800,320
            东城店,2024-01,烘焙,9600,210
            东城店,2024-02,饮品,13900,345
            东城店,2024-02,烘焙,8800,198
            西城店,2024-01,饮品,11200,286
            西城店,2024-01,烘焙,10400,232
            西城店,2024-02,饮品,12150,301
            西城店,2024-02,烘焙,9900,221
            南城店,2024-01,饮品,9800,251
            南城店,2024-01,烘焙,7600,180
            南城店,2024-02,饮品,10600,268
            南城店,2024-02,烘焙,8150,192
        """.trimIndent()
    }
}
