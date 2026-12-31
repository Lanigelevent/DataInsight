package zcx.datainsight

import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.AbilityCatalog
import zcx.datainsight.platform.AgentAnswer
import zcx.datainsight.platform.AgentProfile
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.CatalogOrigin
import zcx.datainsight.platform.DeclaredCapability
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyState
import zcx.datainsight.platform.agent.ModelEntry
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.ColumnChoice
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.platform.DiagnosticsReport
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.ModelVerifyReport
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.studioModels
import zcx.datainsight.platform.RestoredSession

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

