package zcx.datainsight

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
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.ModelUsageLedger
import com.stragent.core.dataset.summarize
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.CatalogOutcome
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.ChapterStream
import zcx.datainsight.platform.agent.CredentialRules
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.FollowupHistory
import zcx.datainsight.platform.agent.InProcessAgents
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
import zcx.datainsight.platform.agent.ModelEntry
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
import java.util.concurrent.atomic.AtomicReference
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

data class CatalogUiState(
    val catalog: AbilityCatalog = AbilityCatalog(emptyList()),
    /** 目录的来路（批 CT-1-e）：引擎现拉 / core 自声明 / 还没读到。界面按它说话，不许把空表一律归因给引擎。 */
    val catalogOrigin: CatalogOrigin = CatalogOrigin.UNKNOWN,
    /** 进程内那一路的能力面：只有 core 真声明的三格，没有中文名/落位/风险级（那三格这一路不声明）。 */
    val declaredCapabilities: List<DeclaredCapability> = emptyList(),
)

data class DatasetUiState(
    val datasets: List<DatasetSummary> = emptyList(),
    val datasetsLoading: Boolean = false,
    val datasetsError: String? = null,
    /**
     * 沙箱里**读不出或不安全**的记录（D7 `T-SANDBOX-ORPHAN-DEADEND-1` 的①形：出路）。
     *
     * 为什么必须摊到界面上：`list()` 把这类记录折成 `problems` 而不是条目，于是数据集页写
     * 「本机还没有数据集」，而导入那句说的是「拒绝自动淘汰」——用户撞上的实际现象是
     * "库永久导不进去，而应用一个字都没说为什么"。空表是"还没数过"与"确实没有"两种真相的共用形状
     * （批 CC 同一条），这里用一份点名清单把它们分开。
     */
    val dataProblems: List<DatasetProblem> = emptyList(),
    /**
     * 沙箱自身的三格读数（`StorageRows` 消费）：`null` 一律是"还没数过"，
     * 与"数出 0 份"是两种真相——空表与没数过在界面上长得一样而结论完全不同（批 CC 同一条）。
     */
    val sandboxUsed: Int? = null,
    val sandboxCapacity: Int? = null,
    val sandboxDir: String = "",
    val datasetQuery: String = "",
    /** 旧引擎库搬进沙箱时有几件没搬成（批 CT-0a）：null = 没这回事，非空 = 界面要照实说。 */
    val datasetMigrationNote: String? = null,
    val running: Boolean = false,
    val runError: String? = null,
)

data class SelectionUiState(
    // 批 CI（D3-D-057 减法第二刀）：`lastRun` / `uiSessionStartedAtMs` 随设置页「诊断」卡一起退休——
    // 它们唯一的使用者是那一行「最近一次执行」，卡片下架后就没有读者了（C-001：不留无人调用的尸体）。
    // ---------------------------------------------------------- 智能体主流程
    /** 智能体档案（引擎插件声明，客户端只读）。 */
    val agents: List<AgentProfile> = emptyList(),
    /** 主流程第 1 步：选好的数据集。 */
    val selectedDatasetId: String? = null,
    /** 这一轮用的智能体档案编号（批 CD 起由 `loadCatalog` 自己定，用户不做这一步）。 */
    val selectedAgentId: String? = null,
    /** str-agent 当前可承接的报告引擎（单 Agent / 编辑部），由上游注册表现读。 */
    val reportEngines: List<String> = emptyList(),
    /** 用户选中的报告引擎；默认深挖单 Agent。 */
    val selectedReportEngineId: String = "report-deepdive",
    /** 主流程第 2 步：分析设定（参数名 → 用户选择；可选项由报告能力声明）。 */
    val analysisChoices: Map<String, String> = emptyMap(),
    /** 主流程第 3 步：分析目标（可空，智能体按常规流程跑）。 */
    val agentGoal: String = "",
    /** 列角色确认（P1-2）：候选列来自列画像；choices 里没有的角色 = 自动挑选。 */
    val roleColumns: List<ColumnChoice> = emptyList(),
    val roleChoices: Map<String, String> = emptyMap(),
    /** 最近一次列角色记忆的合并决策（增/删/改/拒/不变），界面只念这一句。 */
    val roleMemoryDecision: String = "",
    val roleLoading: Boolean = false,
    val roleError: String = "",
)

data class AccessUiState(
    /**
     * 接入面（批 CW-2）：Key 在这里**只以状态出现**——`keyStatus` 是"已配置（尾号 ab12）"那种句子，
     * 值本身既不进 state 也不进日志（state 会被截图、诊断包与崩溃文本带走）。
     */
    val keyStatus: String = "",
    /** 配置面的药丸用这一格，**不许在界面里嗅探字符串**（那会把措辞变成第二处真值）。 */
    val keyReady: Boolean = false,
    val keyNotice: String? = null,
    val keyError: String? = null,
    val accessBase: String = "",
    val accessModel: String = "",
    /** 用户选的通道 slug；空串 = 没选 ⇒ 只用确定性叙述（默认关，见 ModelAccess 纪律②）。 */
    val accessChannel: String = "",
    val accessError: String? = null,
    val accessSaved: Boolean = false,
    val accessTesting: Boolean = false,
    val accessTestNotice: String? = null,
    /** 「测试连接」拿回来的**实时**模型名；空表只说明还没问过，"问过但是空的"由 notice 那句说。 */
    val modelOptions: List<String> = emptyList(),
    // ------------------------------------------------- 统一模型入口（三来源共存）
    /** 已存的 Key 档案（**不含 Key 值**：值只走 CredentialStore）。 */
    val keyProfiles: List<KeyProfile> = emptyList(),
    /** 档案 id → 那把 Key 的状态句与就绪位。 */
    val keyStates: Map<String, KeyState> = emptyMap(),
    /** 接入面此刻在编辑哪一份档案。 */
    val editingProfileId: String = ModelSources.DEFAULT_PROFILE_ID,
    /** 分析页选中的那一枚模型 id；默认不使用 AI 模型（按固定规则计算）。 */
    val selectedModelId: String = ModelSources.RULE_ID,
    /** 分析页可选的全部模型：三来源共存汇出的平表，顺序住纯层。 */
    val modelChoices: List<ModelOption> = emptyList(),
    /** AMOO 那一路的开关（装了 + 无障碍开了 + 开关开了，三件齐才算就绪）。 */
    val amooEnabled: Boolean = false,
    val amooInstalled: Boolean = false,
    val accessibilityOn: Boolean = false,
    /** 最近一次模型清单（带名称/能力/来源）；与 modelOptions 一同更新。 */
    val modelEntries: List<ModelEntry> = emptyList(),
    /** modelEntries 对应的端点；地址改掉后界面不拿旧回执冒充新地址。 */
    val modelCatalogBase: String = "",
)

data class LocalModelChoice(
    val id: String,
    val name: String,
    val totalBytes: Long,
    val ready: Boolean,
    val status: zcx.datainsight.platform.agent.LocalModelStatus,
    val selected: Boolean,
    val recommended: Boolean,
)

data class LocalModelUiState(
    /** 5.2 本机模型清单是否已下载并通过逐文件校验。 */
    val localModelReady: Boolean = false,
    /** 本机模型是否已在进程内常驻（跨分析复用；设置页可手动释放）。 */
    val localModelLoaded: Boolean = false,
    val localModelStatus: zcx.datainsight.platform.agent.LocalModelStatus? = null,
    val localModelBusy: Boolean = false,
    val localModelProgress: String = "",
    val localModelError: String? = null,
    val localModels: List<LocalModelChoice> = emptyList(),
    val selectedLocalModelId: String = "",
)

data class RunUiState(
    /** 智能体正在分析。 */
    val agentRunning: Boolean = false,
    /** str-agent 当前阶段；null = 本轮还没收到或已经结束。 */
    val agentProgress: AgentProgress? = null,
    val agentError: String? = null,
    /**
     * 用户按了「停止」之后的那句收场话（D3-D-058 / T-BUDGET-OWNERSHIP-1）。
     * 与 [agentError] 分开：停止是**意图**，不是失败；界面用中性样式说"这一轮没有结果"。
     */
    val agentStopped: String? = null,
    /**
     * agent 没交状态（心跳断供）时的原话，N 来自 agent 自报的 interval+grace。
     * 也不折成失败：这一轮没有结论，既不是"还在跑"，也不是"出错"。
     */
    val agentLivenessLost: String? = null,
    /** 一轮分析的产出（报告 + 调用轨迹）。 */
    val agentReport: AgentReport? = null,
    /** 本轮出站模型请求被脱敏的 PII 命中总数（报告抬头显示；0 = 没命中）。 */
    val egressRedactionHits: Int = 0,
    /**
     * 屏上这份报告是**哪一轮**跑出来的（`RunIdentity` 全局递增的 `runId`；0 = 没有报告）。
     *
     * 自动滚动拿它当身份而不是拿报告本身：报告是数据类，内容逐字相同的两份会被判成
     * "同一份"（不使用 AI 模型在同一秒重跑就可能撞上），那一轮就再也不滚了。代号由账本在
     * 被验对象之外发，一轮一枚（EX-11 第 5 步 / [ReportScroll]）。
     */
    val agentReportRound: Int = 0,
    /**
     * 这一轮分析正在流式落下的正文（T-FLOW-1）：空 = 还没收到第一块。
     *
     * [agentStreamDamaged] 表示这条流出现过跳号/内容冲突——屏幕上的字可能缺一段；
     * 最终以 done 帧交回的报告为准，界面据此提示，不把缺字当成引擎的原文。
     */
    val agentStreamText: String = "",
    val agentStreamDamaged: Boolean = false,
)

data class FollowupUiState(
    /** 追问输入。 */
    val followupQuestion: String = "",
    val followupRunning: Boolean = false,
    val followupAnswer: AgentAnswer? = null,
    val followupError: String? = null,
    /** 这一轮追问正在流式落下的答复（与 [agentStreamText] 同一口径）。 */
    val followupStreamText: String = "",
    val followupStreamDamaged: Boolean = false,
)

data class ReportUiState(
    /** 报告历史（本机落盘，新的在前；达到 ReportArchive.WarningThreshold 份只提醒，不自动淘汰）。 */
    val reportHistory: List<ArchivedReport> = emptyList(),
    /**
     * 报告历史**读到过没有**（批 CC，D7 `T-UI-DESTRUCTIVE-1`）。
     *
     * 为什么单独一格：`reportHistory` 的初值是空表，而"空表"有两种意思——本机一份都没存过，
     * 与**还没从磁盘读回来**。清空按钮那句代价预告必须分清它俩：读回来之前只能说"份数没读到"，
     * 说"0 份"就是把"我没数清"讲成"本来就没东西"，而用户正要按下去（`null ≠ 0` 那一族，**C-079**）。
     */
    val reportHistoryLoaded: Boolean = false,
)

data class SessionUiState(
    /** 会话缓存（D5-T-195，从 dsh-go 引进）：引擎 /sessions list 的本地镜像。 */
    val sessionCache: List<SessionSummary> = emptyList(),
    val sessionListLoaded: Boolean = false,
    val sessionListError: String? = null,
    /** 当前分析使用的会话编号（D5-T-199 接线）：创建会话后填入，用于追加消息与关联报告。 */
    val currentSessionId: String? = null,
    /** 从会话历史打开时读回的快照（批次C）；null = 当前不是"打开的历史会话"。 */
    val restoredSession: RestoredSession? = null,
    /** 会话读回的进行中/失败（批次C）：三态分得开，别把"还在读"说成"读不出"。 */
    val sessionViewLoading: Boolean = false,
    val sessionViewError: String? = null,
    /** S2/R6：记录页（聊天 / 正文）是否占着全屏——外层顶栏据此让位，回收约 62dp 给消息流。
     *  这只是一个**镜像**：真正的"打开了哪条记录"仍住在 `DatasetsScreen` 的 rememberSaveable 里
     *  （进程重建能回来），这里只回答"外层要不要让位"，并在列表页每次重组时重新对齐。 */
    val recordPageOpen: Boolean = false,
)

data class TextUiState(
    /** T1b：打开的正文记录（阅读＋确定性分析）；null = 当前不在文本记录页。 */
    val textRecord: zcx.datainsight.platform.text.TextRecordView? = null,
    /** 正文读回的三态：还在读 / 读不出 / 读到了，各自分开说。 */
    val textRecordLoading: Boolean = false,
    val textRecordError: String? = null,
    /** T2：选中的模型总结档位 id（summary / key-points / arguments）；不预生成，运行读它。 */
    val textSummaryKind: String = "summary",
    /** T2：模型总结的运行三态——跑着 / 结果 / 失败，各自分开说（"没跑"不折成"失败"）。 */
    val textSummaryRunning: Boolean = false,
    val textSummaryStage: String = "",
    val textSummaryReport: zcx.datainsight.platform.text.TextSummaryReport? = null,
    val textSummaryError: String? = null,
    /** T2 二刀：章节综述结果（四档中的 `chapter-review`；与摘要三档同卡、不同载荷）。 */
    val textChapterReview: zcx.datainsight.platform.text.TextChapterReview? = null,
    /** T3-a：文本追问（材料只从段落取）——运行三态与已完成的问答（首版单轮、内存态）。 */
    val textFollowupRunning: Boolean = false,
    val textFollowupError: String? = null,
    val textFollowupTurns: List<zcx.datainsight.platform.text.TextFollowupTurn> = emptyList(),
)

data class ImportUiState(
    // ---------------------------------------------------------- 内置功能
    /** 正在从文件导入（系统选择器 → 收件箱副本 → 本机解析）。 */
    val fileImporting: Boolean = false,
    /** 文件导入失败原因；成功时为空。 */
    val fileImportError: String? = null,
    /** 文件导入成功的回执（名称 / 行列 / 格式 / 真实告警）；空 = 这一轮没有可说的。 */
    val fileImportNotice: String = "",
    // ------------------------------------------------------- 图片 OCR（批 N）
    /** 正在识别一张图（选图 → 复制进私有 ocr/ → ML Kit → 重建）。 */
    val ocrBusy: Boolean = false,
    /** 识别或导入这张图的失败原因；成功时为空。拒收原因（体积/配额）原样带出，不改写。 */
    val ocrError: String? = null,
    /** 识别成功后那张**可编辑的预览**；null = 没有待确认的结果。 */
    val ocrPreview: OcrPreview? = null,
    /** 预览确认导入后的回执（进了哪份数据集、几行几列）。 */
    val ocrNotice: String = "",
    // ---------------------------------------------------------- 样例「导入并分析」（P1-3）
    /** 正在导入样例并准备分析（按钮据此显示进度、防连点）。 */
    val sampleImporting: Boolean = false,
    /** 导入成功、分析已开跑：数据集页据此切到能力页（一次性，消费后清掉）。 */
    val sampleImportSucceeded: Boolean = false,
    /** 导入失败原因（空 = 没有失败）；失败时**不跳页**，留在原地把原因说清楚。 */
    val sampleImportError: String = "",
)

data class ExportUiState(
    /** 正在生成导出文件（引擎 outbox，或客户端排版的 PDF）。 */
    val exporting: Boolean = false,
    /** 已生成、等待系统保存或分享的导出件。 */
    val exportFile: ExportFileResult? = null,
    val exportFileError: String? = null,
    /** 正在把导出件写进用户选的位置（SAF）。 */
    val exportSaving: Boolean = false,
    /** 这一份已经保存过了：按钮据此改成「已保存」。 */
    val exportSaved: Boolean = false,
    /** 分享前的脱敏预览（MA-3.2）：非空即待用户确认；取消或确认后清空。 */
    val sharePreview: zcx.datainsight.platform.export.SharePreviewState? = null,
    /** 正在为分享做脱敏与预览（按钮据此置灰，防连点）。 */
    val sharePreparing: Boolean = false,
)

data class DiagnosticsUiState(
    // ---------------------------------------------------------- 诊断包导出（P6）
    /** 正在让引擎打包诊断包（脱敏 + 写盘都在引擎侧）。 */
    val diagnosing: Boolean = false,
    /** 最近一次导出回执；再次导出前清空，不摆旧结果冒充新结果。 */
    val diagnostics: DiagnosticsReport? = null,
    val diagnosticsError: String? = null,
    /** 尚未确认效果的数据动作；只存账本回执，不存参数正文或凭据。 */
    val actionEffects: List<ActionEffectReceipt> = emptyList(),
    val actionEffectsLoaded: Boolean = false,
    val actionError: String? = null,
)

data class StudioUiState(
    // ---------------------------------------------------------- Studio 登录（D3-D-041）
    /** 登录组件实况（开关 / 登录态 / 登录方式 / 模型）。没拉到就是 null——界面说读不到。 */
    val studio: StudioStatus? = null,
    val studioLoading: Boolean = false,
    val studioError: String? = null,
    val studioNotice: String? = null,
    val studioSending: Boolean = false,
    val studioLoggingIn: Boolean = false,
    val studioSaving: Boolean = false,
    val studioToggling: Boolean = false,
    val studioLoggingOut: Boolean = false,
    /** 下次可再发验证码的时刻（毫秒）；0 = 现在就能发。冷却由引擎判，这里只用于倒计时。 */
    val studioCooldownUntil: Long = 0L,
    /** 最近一次发码的账号（引擎已打码，如「…1234」）。 */
    val studioSentTo: String = "",
    val studioModels: StudioModels? = null,
    val studioModelsLoading: Boolean = false,
    val studioModelsError: String? = null,
)

data class ModelVerifyUiState(
    /** 接入自证（批 M-6 · D7-T-MIKA-4）：在途标记、最近一次回执、一次性错误。
     *  结论全部来自引擎那份回执——这里不自己攒计数器，也不自己判"能不能用"（C-079 / C-016）。 */
    val modelVerifying: Boolean = false,
    val modelVerify: ModelVerifyReport? = null,
    val modelVerifyError: String? = null,
    /** T-MODEL-HEADER-SCOPE-2：自证回合的「本轮窗」行（台账＋进程内计数两本账现数）；空 = 没跑过。 */
    val modelVerifyWindow: String = "",
)

data class ShellUiState(
    /** 首次运行引导已完成（D5-T-199）：true = 跳过引导直接进主界面。 */
    val onboardingCompleted: Boolean = false,
)

class AppUiState(
    catalog: AbilityCatalog = AbilityCatalog(emptyList()),
    /** 目录的来路（批 CT-1-e）：引擎现拉 / core 自声明 / 还没读到。界面按它说话，不许把空表一律归因给引擎。 */
    catalogOrigin: CatalogOrigin = CatalogOrigin.UNKNOWN,
    /** 进程内那一路的能力面：只有 core 真声明的三格，没有中文名/落位/风险级（那三格这一路不声明）。 */
    declaredCapabilities: List<DeclaredCapability> = emptyList(),
    datasets: List<DatasetSummary> = emptyList(),
    datasetsLoading: Boolean = false,
    datasetsError: String? = null,
    /**
     * 沙箱里**读不出或不安全**的记录（D7 `T-SANDBOX-ORPHAN-DEADEND-1` 的①形：出路）。
     *
     * 为什么必须摊到界面上：`list()` 把这类记录折成 `problems` 而不是条目，于是数据集页写
     * 「本机还没有数据集」，而导入那句说的是「拒绝自动淘汰」——用户撞上的实际现象是
     * "库永久导不进去，而应用一个字都没说为什么"。空表是"还没数过"与"确实没有"两种真相的共用形状
     * （批 CC 同一条），这里用一份点名清单把它们分开。
     */
    dataProblems: List<DatasetProblem> = emptyList(),
    /**
     * 沙箱自身的三格读数（`StorageRows` 消费）：`null` 一律是"还没数过"，
     * 与"数出 0 份"是两种真相——空表与没数过在界面上长得一样而结论完全不同（批 CC 同一条）。
     */
    sandboxUsed: Int? = null,
    sandboxCapacity: Int? = null,
    sandboxDir: String = "",
    datasetQuery: String = "",
    /** 旧引擎库搬进沙箱时有几件没搬成（批 CT-0a）：null = 没这回事，非空 = 界面要照实说。 */
    datasetMigrationNote: String? = null,
    running: Boolean = false,
    runError: String? = null,
    // 批 CI（D3-D-057 减法第二刀）：`lastRun` / `uiSessionStartedAtMs` 随设置页「诊断」卡一起退休——
    // 它们唯一的使用者是那一行「最近一次执行」，卡片下架后就没有读者了（C-001：不留无人调用的尸体）。
    // ---------------------------------------------------------- 智能体主流程
    /** 智能体档案（引擎插件声明，客户端只读）。 */
    agents: List<AgentProfile> = emptyList(),
    /** 主流程第 1 步：选好的数据集。 */
    selectedDatasetId: String? = null,
    /** 这一轮用的智能体档案编号（批 CD 起由 `loadCatalog` 自己定，用户不做这一步）。 */
    selectedAgentId: String? = null,
    /** str-agent 当前可承接的报告引擎（单 Agent / 编辑部），由上游注册表现读。 */
    reportEngines: List<String> = emptyList(),
    /** 用户选中的报告引擎；默认深挖单 Agent。 */
    selectedReportEngineId: String = "report-deepdive",
    /** 主流程第 2 步：分析设定（参数名 → 用户选择；可选项由报告能力声明）。 */
    analysisChoices: Map<String, String> = emptyMap(),
    /** 主流程第 3 步：分析目标（可空，智能体按常规流程跑）。 */
    agentGoal: String = "",
    /** 智能体正在分析。 */
    agentRunning: Boolean = false,
    /** str-agent 当前阶段；null = 本轮还没收到或已经结束。 */
    agentProgress: AgentProgress? = null,
    /**
     * 接入面（批 CW-2）：Key 在这里**只以状态出现**——`keyStatus` 是"已配置（尾号 ab12）"那种句子，
     * 值本身既不进 state 也不进日志（state 会被截图、诊断包与崩溃文本带走）。
     */
    keyStatus: String = "",
    /** 配置面的药丸用这一格，**不许在界面里嗅探字符串**（那会把措辞变成第二处真值）。 */
    keyReady: Boolean = false,
    keyNotice: String? = null,
    keyError: String? = null,
    accessBase: String = "",
    accessModel: String = "",
    /** 用户选的通道 slug；空串 = 没选 ⇒ 只用确定性叙述（默认关，见 ModelAccess 纪律②）。 */
    accessChannel: String = "",
    accessError: String? = null,
    accessSaved: Boolean = false,
    accessTesting: Boolean = false,
    accessTestNotice: String? = null,
    /** 「测试连接」拿回来的**实时**模型名；空表只说明还没问过，"问过但是空的"由 notice 那句说。 */
    modelOptions: List<String> = emptyList(),
    modelEntries: List<ModelEntry> = emptyList(),
    modelCatalogBase: String = "",
    // ------------------------------------------------- 统一模型入口（三来源共存）
    /** 已存的 Key 档案（**不含 Key 值**：值只走 CredentialStore）。 */
    keyProfiles: List<KeyProfile> = emptyList(),
    /** 档案 id → 那把 Key 的状态句与就绪位。 */
    keyStates: Map<String, KeyState> = emptyMap(),
    /** 接入面此刻在编辑哪一份档案。 */
    editingProfileId: String = ModelSources.DEFAULT_PROFILE_ID,
    /** 分析页选中的那一枚模型 id；默认不使用 AI 模型（按固定规则计算）。 */
    selectedModelId: String = ModelSources.RULE_ID,
    /** 分析页可选的全部模型：三来源共存汇出的平表，顺序住纯层。 */
    modelChoices: List<ModelOption> = emptyList(),
    /** AMOO 那一路的开关（装了 + 无障碍开了 + 开关开了，三件齐才算就绪）。 */
    amooEnabled: Boolean = false,
    amooInstalled: Boolean = false,
    accessibilityOn: Boolean = false,
    /** 5.2 本机模型清单是否已下载并通过逐文件校验。 */
    localModelReady: Boolean = false,
    /** 本机模型是否已在进程内常驻（跨分析复用；设置页可手动释放）。 */
    localModelLoaded: Boolean = false,
    localModelStatus: zcx.datainsight.platform.agent.LocalModelStatus? = null,
    localModelBusy: Boolean = false,
    localModelProgress: String = "",
    localModelError: String? = null,
    localModels: List<LocalModelChoice> = emptyList(),
    selectedLocalModelId: String = "",
    agentError: String? = null,
    /**
     * 用户按了「停止」之后的那句收场话（D3-D-058 / T-BUDGET-OWNERSHIP-1）。
     * 与 [agentError] 分开：停止是**意图**，不是失败；界面用中性样式说"这一轮没有结果"。
     */
    agentStopped: String? = null,
    /**
     * agent 没交状态（心跳断供）时的原话，N 来自 agent 自报的 interval+grace。
     * 也不折成失败：这一轮没有结论，既不是"还在跑"，也不是"出错"。
     */
    agentLivenessLost: String? = null,
    /** 一轮分析的产出（报告 + 调用轨迹）。 */
    agentReport: AgentReport? = null,
    /** 本轮出站模型请求被脱敏的 PII 命中总数（报告抬头显示；0 = 没命中）。 */
    egressRedactionHits: Int = 0,
    /**
     * 屏上这份报告是**哪一轮**跑出来的（`RunIdentity` 全局递增的 `runId`；0 = 没有报告）。
     *
     * 自动滚动拿它当身份而不是拿报告本身：报告是数据类，内容逐字相同的两份会被判成
     * "同一份"（不使用 AI 模型在同一秒重跑就可能撞上），那一轮就再也不滚了。代号由账本在
     * 被验对象之外发，一轮一枚（EX-11 第 5 步 / [ReportScroll]）。
     */
    agentReportRound: Int = 0,
    /**
     * 这一轮分析正在流式落下的正文（T-FLOW-1）：空 = 还没收到第一块。
     *
     * [agentStreamDamaged] 表示这条流出现过跳号/内容冲突——屏幕上的字可能缺一段；
     * 最终以 done 帧交回的报告为准，界面据此提示，不把缺字当成引擎的原文。
     */
    agentStreamText: String = "",
    agentStreamDamaged: Boolean = false,
    /** 追问输入。 */
    followupQuestion: String = "",
    followupRunning: Boolean = false,
    followupAnswer: AgentAnswer? = null,
    followupError: String? = null,
    /** 这一轮追问正在流式落下的答复（与 [agentStreamText] 同一口径）。 */
    followupStreamText: String = "",
    followupStreamDamaged: Boolean = false,
    /** 报告历史（本机落盘，新的在前；达到 ReportArchive.WarningThreshold 份只提醒，不自动淘汰）。 */
    reportHistory: List<ArchivedReport> = emptyList(),
    /**
     * 报告历史**读到过没有**（批 CC，D7 `T-UI-DESTRUCTIVE-1`）。
     *
     * 为什么单独一格：`reportHistory` 的初值是空表，而"空表"有两种意思——本机一份都没存过，
     * 与**还没从磁盘读回来**。清空按钮那句代价预告必须分清它俩：读回来之前只能说"份数没读到"，
     * 说"0 份"就是把"我没数清"讲成"本来就没东西"，而用户正要按下去（`null ≠ 0` 那一族，**C-079**）。
     */
    reportHistoryLoaded: Boolean = false,
    /** 会话缓存（D5-T-195，从 dsh-go 引进）：引擎 /sessions list 的本地镜像。 */
    sessionCache: List<SessionSummary> = emptyList(),
    sessionListLoaded: Boolean = false,
    sessionListError: String? = null,
    /** 当前分析使用的会话编号（D5-T-199 接线）：创建会话后填入，用于追加消息与关联报告。 */
    currentSessionId: String? = null,
    /** 从会话历史打开时读回的快照（批次C）；null = 当前不是"打开的历史会话"。 */
    restoredSession: RestoredSession? = null,
    /** 会话读回的进行中/失败（批次C）：三态分得开，别把"还在读"说成"读不出"。 */
    sessionViewLoading: Boolean = false,
    sessionViewError: String? = null,
    /** T1b：打开的正文记录（阅读＋确定性分析）；null = 当前不在文本记录页。 */
    textRecord: zcx.datainsight.platform.text.TextRecordView? = null,
    /** 正文读回的三态：还在读 / 读不出 / 读到了，各自分开说。 */
    textRecordLoading: Boolean = false,
    textRecordError: String? = null,
    /** T2：选中的模型总结档位 id（summary / key-points / arguments）；不预生成，运行读它。 */
    textSummaryKind: String = "summary",
    /** T2：模型总结的运行三态——跑着 / 结果 / 失败，各自分开说（"没跑"不折成"失败"）。 */
    textSummaryRunning: Boolean = false,
    textSummaryStage: String = "",
    textSummaryReport: zcx.datainsight.platform.text.TextSummaryReport? = null,
    textSummaryError: String? = null,
    /** T2 二刀：章节综述结果（四档中的 `chapter-review`；与摘要三档同卡、不同载荷）。 */
    textChapterReview: zcx.datainsight.platform.text.TextChapterReview? = null,
    /** T3-a：文本追问（材料只从段落取）——运行三态与已完成的问答（首版单轮、内存态）。 */
    textFollowupRunning: Boolean = false,
    textFollowupError: String? = null,
    textFollowupTurns: List<zcx.datainsight.platform.text.TextFollowupTurn> = emptyList(),
    /** S2/R6：记录页（聊天 / 正文）是否占着全屏——外层顶栏据此让位，回收约 62dp 给消息流。
     *  这只是一个**镜像**：真正的"打开了哪条记录"仍住在 `DatasetsScreen` 的 rememberSaveable 里
     *  （进程重建能回来），这里只回答"外层要不要让位"，并在列表页每次重组时重新对齐。 */
    recordPageOpen: Boolean = false,
    /** 列角色确认（P1-2）：候选列来自列画像；choices 里没有的角色 = 自动挑选。 */
    roleColumns: List<ColumnChoice> = emptyList(),
    roleChoices: Map<String, String> = emptyMap(),
    /** 最近一次列角色记忆的合并决策（增/删/改/拒/不变），界面只念这一句。 */
    roleMemoryDecision: String = "",
    roleLoading: Boolean = false,
    roleError: String = "",
    // ---------------------------------------------------------- 内置功能
    /** 正在从文件导入（系统选择器 → 收件箱副本 → 本机解析）。 */
    fileImporting: Boolean = false,
    /** 文件导入失败原因；成功时为空。 */
    fileImportError: String? = null,
    /** 文件导入成功的回执（名称 / 行列 / 格式 / 真实告警）；空 = 这一轮没有可说的。 */
    fileImportNotice: String = "",
    // ------------------------------------------------------- 图片 OCR（批 N）
    /** 正在识别一张图（选图 → 复制进私有 ocr/ → ML Kit → 重建）。 */
    ocrBusy: Boolean = false,
    /** 识别或导入这张图的失败原因；成功时为空。拒收原因（体积/配额）原样带出，不改写。 */
    ocrError: String? = null,
    /** 识别成功后那张**可编辑的预览**；null = 没有待确认的结果。 */
    ocrPreview: OcrPreview? = null,
    /** 预览确认导入后的回执（进了哪份数据集、几行几列）。 */
    ocrNotice: String = "",
    /** 正在生成导出文件（引擎 outbox，或客户端排版的 PDF）。 */
    exporting: Boolean = false,
    /** 已生成、等待系统保存或分享的导出件。 */
    exportFile: ExportFileResult? = null,
    exportFileError: String? = null,
    /** 正在把导出件写进用户选的位置（SAF）。 */
    exportSaving: Boolean = false,
    /** 这一份已经保存过了：按钮据此改成「已保存」。 */
    exportSaved: Boolean = false,
    /** 分享前的脱敏预览（MA-3.2）：非空即待用户确认；取消或确认后清空。 */
    sharePreview: zcx.datainsight.platform.export.SharePreviewState? = null,
    /** 正在为分享做脱敏与预览（按钮据此置灰，防连点）。 */
    sharePreparing: Boolean = false,
    // ---------------------------------------------------------- 样例「导入并分析」（P1-3）
    /** 正在导入样例并准备分析（按钮据此显示进度、防连点）。 */
    sampleImporting: Boolean = false,
    /** 导入成功、分析已开跑：数据集页据此切到能力页（一次性，消费后清掉）。 */
    sampleImportSucceeded: Boolean = false,
    /** 导入失败原因（空 = 没有失败）；失败时**不跳页**，留在原地把原因说清楚。 */
    sampleImportError: String = "",
    // ---------------------------------------------------------- 诊断包导出（P6）
    /** 正在让引擎打包诊断包（脱敏 + 写盘都在引擎侧）。 */
    diagnosing: Boolean = false,
    /** 最近一次导出回执；再次导出前清空，不摆旧结果冒充新结果。 */
    diagnostics: DiagnosticsReport? = null,
    diagnosticsError: String? = null,
    /** 尚未确认效果的数据动作；只存账本回执，不存参数正文或凭据。 */
    actionEffects: List<ActionEffectReceipt> = emptyList(),
    actionEffectsLoaded: Boolean = false,
    actionError: String? = null,
    // ---------------------------------------------------------- Studio 登录（D3-D-041）
    /** 登录组件实况（开关 / 登录态 / 登录方式 / 模型）。没拉到就是 null——界面说读不到。 */
    studio: StudioStatus? = null,
    studioLoading: Boolean = false,
    studioError: String? = null,
    studioNotice: String? = null,
    studioSending: Boolean = false,
    studioLoggingIn: Boolean = false,
    studioSaving: Boolean = false,
    studioToggling: Boolean = false,
    studioLoggingOut: Boolean = false,
    /** 下次可再发验证码的时刻（毫秒）；0 = 现在就能发。冷却由引擎判，这里只用于倒计时。 */
    studioCooldownUntil: Long = 0L,
    /** 最近一次发码的账号（引擎已打码，如「…1234」）。 */
    studioSentTo: String = "",
    studioModels: StudioModels? = null,
    studioModelsLoading: Boolean = false,
    studioModelsError: String? = null,
    /** 接入自证（批 M-6 · D7-T-MIKA-4）：在途标记、最近一次回执、一次性错误。
     *  结论全部来自引擎那份回执——这里不自己攒计数器，也不自己判"能不能用"（C-079 / C-016）。 */
    modelVerifying: Boolean = false,
    modelVerify: ModelVerifyReport? = null,
    modelVerifyError: String? = null,
    /** T-MODEL-HEADER-SCOPE-2：自证回合的「本轮窗」行（台账＋进程内计数两本账现数）；空 = 没跑过。 */
    modelVerifyWindow: String = "",
    /** 首次运行引导已完成（D5-T-199）：true = 跳过引导直接进主界面。 */
    onboardingCompleted: Boolean = false,
) {
    val catalogUiState = CatalogUiState(catalog, catalogOrigin, declaredCapabilities)
    val datasetUiState = DatasetUiState(datasets, datasetsLoading, datasetsError, dataProblems, sandboxUsed, sandboxCapacity, sandboxDir, datasetQuery, datasetMigrationNote, running, runError)
    val selectionUiState = SelectionUiState(agents, selectedDatasetId, selectedAgentId, reportEngines, selectedReportEngineId, analysisChoices, agentGoal, roleColumns, roleChoices, roleMemoryDecision, roleLoading, roleError)
    val accessUiState = AccessUiState(keyStatus, keyReady, keyNotice, keyError, accessBase, accessModel, accessChannel, accessError, accessSaved, accessTesting, accessTestNotice, modelOptions, keyProfiles, keyStates, editingProfileId, selectedModelId, modelChoices, amooEnabled, amooInstalled, accessibilityOn, modelEntries, modelCatalogBase)
    val localModelUiState = LocalModelUiState(localModelReady, localModelLoaded, localModelStatus, localModelBusy, localModelProgress, localModelError, localModels, selectedLocalModelId)
    val runUiState = RunUiState(agentRunning, agentProgress, agentError, agentStopped, agentLivenessLost, agentReport, egressRedactionHits, agentReportRound, agentStreamText, agentStreamDamaged)
    val followupUiState = FollowupUiState(followupQuestion, followupRunning, followupAnswer, followupError, followupStreamText, followupStreamDamaged)
    val reportUiState = ReportUiState(reportHistory, reportHistoryLoaded)
    val sessionUiState = SessionUiState(sessionCache, sessionListLoaded, sessionListError, currentSessionId, restoredSession, sessionViewLoading, sessionViewError, recordPageOpen)
    val textUiState = TextUiState(textRecord, textRecordLoading, textRecordError, textSummaryKind, textSummaryRunning, textSummaryStage, textSummaryReport, textSummaryError, textChapterReview, textFollowupRunning, textFollowupError, textFollowupTurns)
    val importUiState = ImportUiState(fileImporting, fileImportError, fileImportNotice, ocrBusy, ocrError, ocrPreview, ocrNotice, sampleImporting, sampleImportSucceeded, sampleImportError)
    val exportUiState = ExportUiState(exporting, exportFile, exportFileError, exportSaving, exportSaved, sharePreview, sharePreparing)
    val diagnosticsUiState = DiagnosticsUiState(diagnosing, diagnostics, diagnosticsError, actionEffects, actionEffectsLoaded, actionError)
    val studioUiState = StudioUiState(studio, studioLoading, studioError, studioNotice, studioSending, studioLoggingIn, studioSaving, studioToggling, studioLoggingOut, studioCooldownUntil, studioSentTo, studioModels, studioModelsLoading, studioModelsError)
    val modelVerifyUiState = ModelVerifyUiState(modelVerifying, modelVerify, modelVerifyError, modelVerifyWindow)
    val shellUiState = ShellUiState(onboardingCompleted)

    val catalog: AbilityCatalog get() = catalogUiState.catalog
    val catalogOrigin: CatalogOrigin get() = catalogUiState.catalogOrigin
    val declaredCapabilities: List<DeclaredCapability> get() = catalogUiState.declaredCapabilities
    val datasets: List<DatasetSummary> get() = datasetUiState.datasets
    val datasetsLoading: Boolean get() = datasetUiState.datasetsLoading
    val datasetsError: String? get() = datasetUiState.datasetsError
    val dataProblems: List<DatasetProblem> get() = datasetUiState.dataProblems
    val sandboxUsed: Int? get() = datasetUiState.sandboxUsed
    val sandboxCapacity: Int? get() = datasetUiState.sandboxCapacity
    val sandboxDir: String get() = datasetUiState.sandboxDir
    val datasetQuery: String get() = datasetUiState.datasetQuery
    val datasetMigrationNote: String? get() = datasetUiState.datasetMigrationNote
    val running: Boolean get() = datasetUiState.running
    val runError: String? get() = datasetUiState.runError
    val agents: List<AgentProfile> get() = selectionUiState.agents
    val selectedDatasetId: String? get() = selectionUiState.selectedDatasetId
    val selectedAgentId: String? get() = selectionUiState.selectedAgentId
    val reportEngines: List<String> get() = selectionUiState.reportEngines
    val selectedReportEngineId: String get() = selectionUiState.selectedReportEngineId
    val analysisChoices: Map<String, String> get() = selectionUiState.analysisChoices
    val agentGoal: String get() = selectionUiState.agentGoal
    val agentRunning: Boolean get() = runUiState.agentRunning
    val agentProgress: AgentProgress? get() = runUiState.agentProgress
    val keyStatus: String get() = accessUiState.keyStatus
    val keyReady: Boolean get() = accessUiState.keyReady
    val keyNotice: String? get() = accessUiState.keyNotice
    val keyError: String? get() = accessUiState.keyError
    val accessBase: String get() = accessUiState.accessBase
    val accessModel: String get() = accessUiState.accessModel
    val accessChannel: String get() = accessUiState.accessChannel
    val accessError: String? get() = accessUiState.accessError
    val accessSaved: Boolean get() = accessUiState.accessSaved
    val accessTesting: Boolean get() = accessUiState.accessTesting
    val accessTestNotice: String? get() = accessUiState.accessTestNotice
    val modelOptions: List<String> get() = accessUiState.modelOptions
    val modelEntries: List<ModelEntry> get() = accessUiState.modelEntries
    val modelCatalogBase: String get() = accessUiState.modelCatalogBase
    val keyProfiles: List<KeyProfile> get() = accessUiState.keyProfiles
    val keyStates: Map<String, KeyState> get() = accessUiState.keyStates
    val editingProfileId: String get() = accessUiState.editingProfileId
    val selectedModelId: String get() = accessUiState.selectedModelId
    val modelChoices: List<ModelOption> get() = accessUiState.modelChoices
    val amooEnabled: Boolean get() = accessUiState.amooEnabled
    val amooInstalled: Boolean get() = accessUiState.amooInstalled
    val accessibilityOn: Boolean get() = accessUiState.accessibilityOn
    val localModelReady: Boolean get() = localModelUiState.localModelReady
    val localModelLoaded: Boolean get() = localModelUiState.localModelLoaded
    val localModelStatus: zcx.datainsight.platform.agent.LocalModelStatus? get() = localModelUiState.localModelStatus
    val localModelBusy: Boolean get() = localModelUiState.localModelBusy
    val localModelProgress: String get() = localModelUiState.localModelProgress
    val localModelError: String? get() = localModelUiState.localModelError
    val localModels: List<LocalModelChoice> get() = localModelUiState.localModels
    val selectedLocalModelId: String get() = localModelUiState.selectedLocalModelId
    val agentError: String? get() = runUiState.agentError
    val agentStopped: String? get() = runUiState.agentStopped
    val agentLivenessLost: String? get() = runUiState.agentLivenessLost
    val agentReport: AgentReport? get() = runUiState.agentReport
    val egressRedactionHits: Int get() = runUiState.egressRedactionHits
    val agentReportRound: Int get() = runUiState.agentReportRound
    val agentStreamText: String get() = runUiState.agentStreamText
    val agentStreamDamaged: Boolean get() = runUiState.agentStreamDamaged
    val followupQuestion: String get() = followupUiState.followupQuestion
    val followupRunning: Boolean get() = followupUiState.followupRunning
    val followupAnswer: AgentAnswer? get() = followupUiState.followupAnswer
    val followupError: String? get() = followupUiState.followupError
    val followupStreamText: String get() = followupUiState.followupStreamText
    val followupStreamDamaged: Boolean get() = followupUiState.followupStreamDamaged
    val reportHistory: List<ArchivedReport> get() = reportUiState.reportHistory
    val reportHistoryLoaded: Boolean get() = reportUiState.reportHistoryLoaded
    val sessionCache: List<SessionSummary> get() = sessionUiState.sessionCache
    val sessionListLoaded: Boolean get() = sessionUiState.sessionListLoaded
    val sessionListError: String? get() = sessionUiState.sessionListError
    val currentSessionId: String? get() = sessionUiState.currentSessionId
    val restoredSession: RestoredSession? get() = sessionUiState.restoredSession
    val sessionViewLoading: Boolean get() = sessionUiState.sessionViewLoading
    val sessionViewError: String? get() = sessionUiState.sessionViewError
    val textRecord: zcx.datainsight.platform.text.TextRecordView? get() = textUiState.textRecord
    val textRecordLoading: Boolean get() = textUiState.textRecordLoading
    val textRecordError: String? get() = textUiState.textRecordError
    val textSummaryKind: String get() = textUiState.textSummaryKind
    val textSummaryRunning: Boolean get() = textUiState.textSummaryRunning
    val textSummaryStage: String get() = textUiState.textSummaryStage
    val textSummaryReport: zcx.datainsight.platform.text.TextSummaryReport? get() = textUiState.textSummaryReport
    val textSummaryError: String? get() = textUiState.textSummaryError
    val textChapterReview: zcx.datainsight.platform.text.TextChapterReview? get() = textUiState.textChapterReview
    val textFollowupRunning: Boolean get() = textUiState.textFollowupRunning
    val textFollowupError: String? get() = textUiState.textFollowupError
    val textFollowupTurns: List<zcx.datainsight.platform.text.TextFollowupTurn> get() = textUiState.textFollowupTurns
    val recordPageOpen: Boolean get() = sessionUiState.recordPageOpen
    val roleColumns: List<ColumnChoice> get() = selectionUiState.roleColumns
    val roleChoices: Map<String, String> get() = selectionUiState.roleChoices
    val roleMemoryDecision: String get() = selectionUiState.roleMemoryDecision
    val roleLoading: Boolean get() = selectionUiState.roleLoading
    val roleError: String get() = selectionUiState.roleError
    val fileImporting: Boolean get() = importUiState.fileImporting
    val fileImportError: String? get() = importUiState.fileImportError
    val fileImportNotice: String get() = importUiState.fileImportNotice
    val ocrBusy: Boolean get() = importUiState.ocrBusy
    val ocrError: String? get() = importUiState.ocrError
    val ocrPreview: OcrPreview? get() = importUiState.ocrPreview
    val ocrNotice: String get() = importUiState.ocrNotice
    val exporting: Boolean get() = exportUiState.exporting
    val exportFile: ExportFileResult? get() = exportUiState.exportFile
    val exportFileError: String? get() = exportUiState.exportFileError
    val exportSaving: Boolean get() = exportUiState.exportSaving
    val exportSaved: Boolean get() = exportUiState.exportSaved
    val sharePreview: zcx.datainsight.platform.export.SharePreviewState? get() = exportUiState.sharePreview
    val sharePreparing: Boolean get() = exportUiState.sharePreparing
    val sampleImporting: Boolean get() = importUiState.sampleImporting
    val sampleImportSucceeded: Boolean get() = importUiState.sampleImportSucceeded
    val sampleImportError: String get() = importUiState.sampleImportError
    val diagnosing: Boolean get() = diagnosticsUiState.diagnosing
    val diagnostics: DiagnosticsReport? get() = diagnosticsUiState.diagnostics
    val diagnosticsError: String? get() = diagnosticsUiState.diagnosticsError
    val actionEffects: List<ActionEffectReceipt> get() = diagnosticsUiState.actionEffects
    val actionEffectsLoaded: Boolean get() = diagnosticsUiState.actionEffectsLoaded
    val actionError: String? get() = diagnosticsUiState.actionError
    val studio: StudioStatus? get() = studioUiState.studio
    val studioLoading: Boolean get() = studioUiState.studioLoading
    val studioError: String? get() = studioUiState.studioError
    val studioNotice: String? get() = studioUiState.studioNotice
    val studioSending: Boolean get() = studioUiState.studioSending
    val studioLoggingIn: Boolean get() = studioUiState.studioLoggingIn
    val studioSaving: Boolean get() = studioUiState.studioSaving
    val studioToggling: Boolean get() = studioUiState.studioToggling
    val studioLoggingOut: Boolean get() = studioUiState.studioLoggingOut
    val studioCooldownUntil: Long get() = studioUiState.studioCooldownUntil
    val studioSentTo: String get() = studioUiState.studioSentTo
    val studioModels: StudioModels? get() = studioUiState.studioModels
    val studioModelsLoading: Boolean get() = studioUiState.studioModelsLoading
    val studioModelsError: String? get() = studioUiState.studioModelsError
    val modelVerifying: Boolean get() = modelVerifyUiState.modelVerifying
    val modelVerify: ModelVerifyReport? get() = modelVerifyUiState.modelVerify
    val modelVerifyError: String? get() = modelVerifyUiState.modelVerifyError
    val modelVerifyWindow: String get() = modelVerifyUiState.modelVerifyWindow
    val onboardingCompleted: Boolean get() = shellUiState.onboardingCompleted

    fun copy(
        catalog: AbilityCatalog = this.catalog,
        catalogOrigin: CatalogOrigin = this.catalogOrigin,
        declaredCapabilities: List<DeclaredCapability> = this.declaredCapabilities,
        datasets: List<DatasetSummary> = this.datasets,
        datasetsLoading: Boolean = this.datasetsLoading,
        datasetsError: String? = this.datasetsError,
        dataProblems: List<DatasetProblem> = this.dataProblems,
        sandboxUsed: Int? = this.sandboxUsed,
        sandboxCapacity: Int? = this.sandboxCapacity,
        sandboxDir: String = this.sandboxDir,
        datasetQuery: String = this.datasetQuery,
        datasetMigrationNote: String? = this.datasetMigrationNote,
        running: Boolean = this.running,
        runError: String? = this.runError,
        agents: List<AgentProfile> = this.agents,
        selectedDatasetId: String? = this.selectedDatasetId,
        selectedAgentId: String? = this.selectedAgentId,
        reportEngines: List<String> = this.reportEngines,
        selectedReportEngineId: String = this.selectedReportEngineId,
        analysisChoices: Map<String, String> = this.analysisChoices,
        agentGoal: String = this.agentGoal,
        agentRunning: Boolean = this.agentRunning,
        agentProgress: AgentProgress? = this.agentProgress,
        keyStatus: String = this.keyStatus,
        keyReady: Boolean = this.keyReady,
        keyNotice: String? = this.keyNotice,
        keyError: String? = this.keyError,
        accessBase: String = this.accessBase,
        accessModel: String = this.accessModel,
        accessChannel: String = this.accessChannel,
        accessError: String? = this.accessError,
        accessSaved: Boolean = this.accessSaved,
        accessTesting: Boolean = this.accessTesting,
        accessTestNotice: String? = this.accessTestNotice,
        modelOptions: List<String> = this.modelOptions,
        modelEntries: List<ModelEntry> = this.modelEntries,
        modelCatalogBase: String = this.modelCatalogBase,
        keyProfiles: List<KeyProfile> = this.keyProfiles,
        keyStates: Map<String, KeyState> = this.keyStates,
        editingProfileId: String = this.editingProfileId,
        selectedModelId: String = this.selectedModelId,
        modelChoices: List<ModelOption> = this.modelChoices,
        amooEnabled: Boolean = this.amooEnabled,
        amooInstalled: Boolean = this.amooInstalled,
        accessibilityOn: Boolean = this.accessibilityOn,
        localModelReady: Boolean = this.localModelReady,
        localModelLoaded: Boolean = this.localModelLoaded,
        localModelStatus: zcx.datainsight.platform.agent.LocalModelStatus? = this.localModelStatus,
        localModelBusy: Boolean = this.localModelBusy,
        localModelProgress: String = this.localModelProgress,
        localModelError: String? = this.localModelError,
        localModels: List<LocalModelChoice> = this.localModels,
        selectedLocalModelId: String = this.selectedLocalModelId,
        agentError: String? = this.agentError,
        agentStopped: String? = this.agentStopped,
        agentLivenessLost: String? = this.agentLivenessLost,
        agentReport: AgentReport? = this.agentReport,
        egressRedactionHits: Int = this.egressRedactionHits,
        agentReportRound: Int = this.agentReportRound,
        agentStreamText: String = this.agentStreamText,
        agentStreamDamaged: Boolean = this.agentStreamDamaged,
        followupQuestion: String = this.followupQuestion,
        followupRunning: Boolean = this.followupRunning,
        followupAnswer: AgentAnswer? = this.followupAnswer,
        followupError: String? = this.followupError,
        followupStreamText: String = this.followupStreamText,
        followupStreamDamaged: Boolean = this.followupStreamDamaged,
        reportHistory: List<ArchivedReport> = this.reportHistory,
        reportHistoryLoaded: Boolean = this.reportHistoryLoaded,
        sessionCache: List<SessionSummary> = this.sessionCache,
        sessionListLoaded: Boolean = this.sessionListLoaded,
        sessionListError: String? = this.sessionListError,
        currentSessionId: String? = this.currentSessionId,
        restoredSession: RestoredSession? = this.restoredSession,
        sessionViewLoading: Boolean = this.sessionViewLoading,
        sessionViewError: String? = this.sessionViewError,
        textRecord: zcx.datainsight.platform.text.TextRecordView? = this.textRecord,
        textRecordLoading: Boolean = this.textRecordLoading,
        textRecordError: String? = this.textRecordError,
        textSummaryKind: String = this.textSummaryKind,
        textSummaryRunning: Boolean = this.textSummaryRunning,
        textSummaryStage: String = this.textSummaryStage,
        textSummaryReport: zcx.datainsight.platform.text.TextSummaryReport? = this.textSummaryReport,
        textSummaryError: String? = this.textSummaryError,
        textChapterReview: zcx.datainsight.platform.text.TextChapterReview? = this.textChapterReview,
        textFollowupRunning: Boolean = this.textFollowupRunning,
        textFollowupError: String? = this.textFollowupError,
        textFollowupTurns: List<zcx.datainsight.platform.text.TextFollowupTurn> = this.textFollowupTurns,
        recordPageOpen: Boolean = this.recordPageOpen,
        roleColumns: List<ColumnChoice> = this.roleColumns,
        roleChoices: Map<String, String> = this.roleChoices,
        roleMemoryDecision: String = this.roleMemoryDecision,
        roleLoading: Boolean = this.roleLoading,
        roleError: String = this.roleError,
        fileImporting: Boolean = this.fileImporting,
        fileImportError: String? = this.fileImportError,
        fileImportNotice: String = this.fileImportNotice,
        ocrBusy: Boolean = this.ocrBusy,
        ocrError: String? = this.ocrError,
        ocrPreview: OcrPreview? = this.ocrPreview,
        ocrNotice: String = this.ocrNotice,
        exporting: Boolean = this.exporting,
        exportFile: ExportFileResult? = this.exportFile,
        exportFileError: String? = this.exportFileError,
        exportSaving: Boolean = this.exportSaving,
        exportSaved: Boolean = this.exportSaved,
        sharePreview: zcx.datainsight.platform.export.SharePreviewState? = this.sharePreview,
        sharePreparing: Boolean = this.sharePreparing,
        sampleImporting: Boolean = this.sampleImporting,
        sampleImportSucceeded: Boolean = this.sampleImportSucceeded,
        sampleImportError: String = this.sampleImportError,
        diagnosing: Boolean = this.diagnosing,
        diagnostics: DiagnosticsReport? = this.diagnostics,
        diagnosticsError: String? = this.diagnosticsError,
        actionEffects: List<ActionEffectReceipt> = this.actionEffects,
        actionEffectsLoaded: Boolean = this.actionEffectsLoaded,
        actionError: String? = this.actionError,
        studio: StudioStatus? = this.studio,
        studioLoading: Boolean = this.studioLoading,
        studioError: String? = this.studioError,
        studioNotice: String? = this.studioNotice,
        studioSending: Boolean = this.studioSending,
        studioLoggingIn: Boolean = this.studioLoggingIn,
        studioSaving: Boolean = this.studioSaving,
        studioToggling: Boolean = this.studioToggling,
        studioLoggingOut: Boolean = this.studioLoggingOut,
        studioCooldownUntil: Long = this.studioCooldownUntil,
        studioSentTo: String = this.studioSentTo,
        studioModels: StudioModels? = this.studioModels,
        studioModelsLoading: Boolean = this.studioModelsLoading,
        studioModelsError: String? = this.studioModelsError,
        modelVerifying: Boolean = this.modelVerifying,
        modelVerify: ModelVerifyReport? = this.modelVerify,
        modelVerifyError: String? = this.modelVerifyError,
        modelVerifyWindow: String = this.modelVerifyWindow,
        onboardingCompleted: Boolean = this.onboardingCompleted,
    ): AppUiState = AppUiState(
        catalog,
        catalogOrigin,
        declaredCapabilities,
        datasets,
        datasetsLoading,
        datasetsError,
        dataProblems,
        sandboxUsed,
        sandboxCapacity,
        sandboxDir,
        datasetQuery,
        datasetMigrationNote,
        running,
        runError,
        agents,
        selectedDatasetId,
        selectedAgentId,
        reportEngines,
        selectedReportEngineId,
        analysisChoices,
        agentGoal,
        agentRunning,
        agentProgress,
        keyStatus,
        keyReady,
        keyNotice,
        keyError,
        accessBase,
        accessModel,
        accessChannel,
        accessError,
        accessSaved,
        accessTesting,
        accessTestNotice,
        modelOptions,
        modelEntries,
        modelCatalogBase,
        keyProfiles,
        keyStates,
        editingProfileId,
        selectedModelId,
        modelChoices,
        amooEnabled,
        amooInstalled,
        accessibilityOn,
        localModelReady,
        localModelLoaded,
        localModelStatus,
        localModelBusy,
        localModelProgress,
        localModelError,
        localModels,
        selectedLocalModelId,
        agentError,
        agentStopped,
        agentLivenessLost,
        agentReport,
        egressRedactionHits,
        agentReportRound,
        agentStreamText,
        agentStreamDamaged,
        followupQuestion,
        followupRunning,
        followupAnswer,
        followupError,
        followupStreamText,
        followupStreamDamaged,
        reportHistory,
        reportHistoryLoaded,
        sessionCache,
        sessionListLoaded,
        sessionListError,
        currentSessionId,
        restoredSession,
        sessionViewLoading,
        sessionViewError,
        textRecord,
        textRecordLoading,
        textRecordError,
        textSummaryKind,
        textSummaryRunning,
        textSummaryStage,
        textSummaryReport,
        textSummaryError,
        textChapterReview,
        textFollowupRunning,
        textFollowupError,
        textFollowupTurns,
        recordPageOpen,
        roleColumns,
        roleChoices,
        roleMemoryDecision,
        roleLoading,
        roleError,
        fileImporting,
        fileImportError,
        fileImportNotice,
        ocrBusy,
        ocrError,
        ocrPreview,
        ocrNotice,
        exporting,
        exportFile,
        exportFileError,
        exportSaving,
        exportSaved,
        sharePreview,
        sharePreparing,
        sampleImporting,
        sampleImportSucceeded,
        sampleImportError,
        diagnosing,
        diagnostics,
        diagnosticsError,
        actionEffects,
        actionEffectsLoaded,
        actionError,
        studio,
        studioLoading,
        studioError,
        studioNotice,
        studioSending,
        studioLoggingIn,
        studioSaving,
        studioToggling,
        studioLoggingOut,
        studioCooldownUntil,
        studioSentTo,
        studioModels,
        studioModelsLoading,
        studioModelsError,
        modelVerifying,
        modelVerify,
        modelVerifyError,
        modelVerifyWindow,
        onboardingCompleted
    )

    override fun equals(other: Any?): Boolean =
        other is AppUiState &&
        catalogUiState == other.catalogUiState &&
        datasetUiState == other.datasetUiState &&
        selectionUiState == other.selectionUiState &&
        accessUiState == other.accessUiState &&
        localModelUiState == other.localModelUiState &&
        runUiState == other.runUiState &&
        followupUiState == other.followupUiState &&
        reportUiState == other.reportUiState &&
        sessionUiState == other.sessionUiState &&
        textUiState == other.textUiState &&
        importUiState == other.importUiState &&
        exportUiState == other.exportUiState &&
        diagnosticsUiState == other.diagnosticsUiState &&
        studioUiState == other.studioUiState &&
        modelVerifyUiState == other.modelVerifyUiState &&
        shellUiState == other.shellUiState

    override fun hashCode(): Int = listOf(catalogUiState, datasetUiState, selectionUiState, accessUiState, localModelUiState, runUiState, followupUiState, reportUiState, sessionUiState, textUiState, importUiState, exportUiState, diagnosticsUiState, studioUiState, modelVerifyUiState, shellUiState).hashCode()

    override fun toString(): String = "AppUiState(catalog=$catalog, catalogOrigin=$catalogOrigin, declaredCapabilities=$declaredCapabilities, datasets=$datasets, datasetsLoading=$datasetsLoading, datasetsError=$datasetsError, dataProblems=$dataProblems, sandboxUsed=$sandboxUsed, sandboxCapacity=$sandboxCapacity, sandboxDir=$sandboxDir, datasetQuery=$datasetQuery, datasetMigrationNote=$datasetMigrationNote, running=$running, runError=$runError, agents=$agents, selectedDatasetId=$selectedDatasetId, selectedAgentId=$selectedAgentId, reportEngines=$reportEngines, selectedReportEngineId=$selectedReportEngineId, analysisChoices=$analysisChoices, agentGoal=$agentGoal, agentRunning=$agentRunning, agentProgress=$agentProgress, keyStatus=$keyStatus, keyReady=$keyReady, keyNotice=$keyNotice, keyError=$keyError, accessBase=$accessBase, accessModel=$accessModel, accessChannel=$accessChannel, accessError=$accessError, accessSaved=$accessSaved, accessTesting=$accessTesting, accessTestNotice=$accessTestNotice, modelOptions=$modelOptions, modelEntries=$modelEntries, modelCatalogBase=$modelCatalogBase, keyProfiles=$keyProfiles, keyStates=$keyStates, editingProfileId=$editingProfileId, selectedModelId=$selectedModelId, modelChoices=$modelChoices, amooEnabled=$amooEnabled, amooInstalled=$amooInstalled, accessibilityOn=$accessibilityOn, localModelReady=$localModelReady, localModelLoaded=$localModelLoaded, localModelStatus=$localModelStatus, localModelBusy=$localModelBusy, localModelProgress=$localModelProgress, localModelError=$localModelError, agentError=$agentError, agentStopped=$agentStopped, agentLivenessLost=$agentLivenessLost, agentReport=$agentReport, egressRedactionHits=$egressRedactionHits, agentReportRound=$agentReportRound, agentStreamText=$agentStreamText, agentStreamDamaged=$agentStreamDamaged, followupQuestion=$followupQuestion, followupRunning=$followupRunning, followupAnswer=$followupAnswer, followupError=$followupError, followupStreamText=$followupStreamText, followupStreamDamaged=$followupStreamDamaged, reportHistory=$reportHistory, reportHistoryLoaded=$reportHistoryLoaded, sessionCache=$sessionCache, sessionListLoaded=$sessionListLoaded, sessionListError=$sessionListError, currentSessionId=$currentSessionId, restoredSession=$restoredSession, sessionViewLoading=$sessionViewLoading, sessionViewError=$sessionViewError, textRecord=$textRecord, textRecordLoading=$textRecordLoading, textRecordError=$textRecordError, textSummaryKind=$textSummaryKind, textSummaryRunning=$textSummaryRunning, textSummaryStage=$textSummaryStage, textSummaryReport=$textSummaryReport, textSummaryError=$textSummaryError, textChapterReview=$textChapterReview, textFollowupRunning=$textFollowupRunning, textFollowupError=$textFollowupError, textFollowupTurns=$textFollowupTurns, recordPageOpen=$recordPageOpen, roleColumns=$roleColumns, roleChoices=$roleChoices, roleMemoryDecision=$roleMemoryDecision, roleLoading=$roleLoading, roleError=$roleError, fileImporting=$fileImporting, fileImportError=$fileImportError, fileImportNotice=$fileImportNotice, ocrBusy=$ocrBusy, ocrError=$ocrError, ocrPreview=$ocrPreview, ocrNotice=$ocrNotice, exporting=$exporting, exportFile=$exportFile, exportFileError=$exportFileError, exportSaving=$exportSaving, exportSaved=$exportSaved, sharePreview=$sharePreview, sharePreparing=$sharePreparing, sampleImporting=$sampleImporting, sampleImportSucceeded=$sampleImportSucceeded, sampleImportError=$sampleImportError, diagnosing=$diagnosing, diagnostics=$diagnostics, diagnosticsError=$diagnosticsError, actionEffects=$actionEffects, actionEffectsLoaded=$actionEffectsLoaded, actionError=$actionError, studio=$studio, studioLoading=$studioLoading, studioError=$studioError, studioNotice=$studioNotice, studioSending=$studioSending, studioLoggingIn=$studioLoggingIn, studioSaving=$studioSaving, studioToggling=$studioToggling, studioLoggingOut=$studioLoggingOut, studioCooldownUntil=$studioCooldownUntil, studioSentTo=$studioSentTo, studioModels=$studioModels, studioModelsLoading=$studioModelsLoading, studioModelsError=$studioModelsError, modelVerifying=$modelVerifying, modelVerify=$modelVerify, modelVerifyError=$modelVerifyError, modelVerifyWindow=$modelVerifyWindow, onboardingCompleted=$onboardingCompleted)"

    /** 任一 Studio 动作在途（按钮统一禁用，避免并发写同一份配置/会话文件）。 */
    val studioBusy: Boolean
        get() = studioSending || studioLoggingIn || studioSaving || studioToggling || studioLoggingOut

    val reportUsesOldGoal: Boolean
        get() = RunIdentityCoordinator.goalDiverged(agentReport, agentGoal)
}
