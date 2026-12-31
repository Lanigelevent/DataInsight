package zcx.datainsight.presentation.selection


import zcx.datainsight.copy
import android.content.SharedPreferences
import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.summarize
import com.stragent.core.report.ReportLib
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import zcx.datainsight.AppUiState
import zcx.datainsight.AppViewModel
import zcx.datainsight.platform.Admission
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.agent.ActiveClients
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.LocalReportPolicy
import zcx.datainsight.platform.agent.ReportMaterialPolicy
import zcx.datainsight.platform.ColumnProfiles
import zcx.datainsight.platform.RequestKind
import zcx.datainsight.platform.RoleMemoryMaintenance
import zcx.datainsight.platform.RoleStore
import zcx.datainsight.platform.RunIdentityCoordinator
import zcx.datainsight.platform.Settled
import zcx.datainsight.platform.WorkflowErrors
import androidx.core.content.edit

interface SelectionHost {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    val prefs: SharedPreferences
    val accessPrefs: FilePrefsStore
    val runIdentity: RunIdentityCoordinator
    val activeClients: ActiveClients
    var inProcessCanceled: Boolean
    var roleMemory: Map<String, Map<String, String>>
    suspend fun loadRoleDataset(datasetId: String): Dataset?
    fun reportSpecs(snapshot: AppUiState): List<AnalysisOption>
}

internal class SelectionController(private val host: SelectionHost) {

    private val stateFlow get() = host.stateFlow
    private val scope get() = host.scope
    private val prefs get() = host.prefs
    private val accessPrefs get() = host.accessPrefs
    private val runIdentity get() = host.runIdentity
    private var inProcessCanceled
        get() = host.inProcessCanceled
        set(value) { host.inProcessCanceled = value }
    private var roleMemory
        get() = host.roleMemory
        set(value) { host.roleMemory = value }

    /**
     * 用户按「停止」：断开在途流。收场那句由流回调的 `cancelled` 分档给，
     * 不在这里写"已停止"——发键不等于已经停了（同一个口径：结论要有读数支撑）。
     */
    fun stopAgentRun() {
        /* 进程内那路有两半：协作式取消位掐计算，真客户端掐在途传输/原生生成。
         * 只有真接了模型通道时后者才有东西可断；确定性那一档这里拿到的是 null，什么都不做。 */
        host.activeClients.cancel(ActiveClients.Slot.ANALYSIS)
        host.activeClients.cancel(ActiveClients.Slot.FOLLOWUP)
        inProcessCanceled = true
    }

    /**
     * 换了档案、确认了列角色、改了分析设定：分析与追问作废。
     *
     * 在途的**列画像不受影响**——它属于这份数据本身，跟"选了哪个智能体"无关；把它判死会让
     * 角色区凭空空掉，那是把没变的东西当成变了。
     */
    fun onSelectionChanged() {
        runIdentity.selectionChanged()
        stateFlow.update { it.copy(agentRunning = false, followupRunning = false) }
    }

    /**
     * 换了一份数据集：数据集轮 + 配置轮同时作废，画像/分析/追问三类在途结果全部变成旧轮。
     *
     * 这里不取消协程：取消 HTTP 不保证服务端也停了，与其留一条会写状态的尾巴，不如让守卫常驻
     * （EX-04 第 7 步）。迟到的那份回写回来时会被 [RunIdentityCoordinator.settle] 判成旧轮丢弃。
     */
    fun onDatasetChanged() {
        runIdentity.datasetChanged()
        stateFlow.update { it.copy(agentRunning = false, followupRunning = false, roleLoading = false) }
    }

    /** 第 1 步：选数据集。换数据集就把上一轮报告与追问作废（结论对不上号了）。 */
    fun selectDataset(datasetId: String) {
        /* 先作废旧轮再改状态：在途的画像/分析/追问从此不属于当前轮，
         * 迟到的那份回写一个字也改不动界面（EX-04 第 3、5 步）。 */
        onDatasetChanged()
        val hasText = stateFlow.value.datasets.firstOrNull { it.datasetId == datasetId }?.proseChars?.let { it > 0 } == true
        val localBrief = LocalReportPolicy.isLocalSelected(stateFlow.value.selectedModelId)
        val engine = ReportMaterialPolicy.effective(
            hasText, stateFlow.value.selectedReportEngineId, stateFlow.value.reportEngines, localBrief,
        )
        stateFlow.update {
            it.copy(
                selectedDatasetId = datasetId,
                selectedReportEngineId = engine,
                agentReport = null,
                agentReportRound = 0,
                followupAnswer = null,
                agentError = null,
                // 列角色是**每份数据集各有一份**的记忆：先清空，再按这份的画像带回来。
                roleColumns = emptyList(),
                roleChoices = emptyMap(),
                roleError = "",
            )
        }
        loadRoleColumns(datasetId)
    }

    /**
     * 拉这份数据的列画像（P1-2），并把上次确认过的角色带回来。
     *
     * 记忆只是**候选**：画像里已经没有的列会被 [RoleStore.filter] 丢掉，
     * 引擎侧还会再校验一次类型与存在性——"上次选过"不等于"这次一定对"。
     */
    fun loadRoleColumns(datasetId: String) {
        if (datasetId.isBlank()) return
        val tag = when (val admit = runIdentity.admit(RequestKind.Roles, datasetId)) {
            is Admission.Refuse -> return
            is Admission.Start -> admit.tag
        }
        scope.launch {
            stateFlow.update { it.copy(roleLoading = true, roleError = "") }
            /* 批 CT-1-f：列画像改由本机现算（core 的 `summarize`），不再向引擎要临时副本。
             * 沙箱是唯一权威，这里读的就是用户那份数据本身，没有编号翻译这一层。 */
            var failure: String? = null
            val columns = try {
                val dataset = host.loadRoleDataset(tag.datasetId)
                if (dataset == null) {
                    val reported = WorkflowErrors.report(
                        workflow = "ROLE",
                        stage = "load_columns",
                        cause = null,
                        userMessage = "本机沙箱里读不到这份数据（原件可能损坏或已被删除）",
                        correlationId = tag.datasetId,
                        code = "STORAGE",
                        nextStep = "检查数据是否仍在，或重新导入后再选这份数据。",
                    )
                    failure = reported.userMessage
                    emptyList()
                } else {
                    ColumnProfiles.of(summarize(dataset))
                }
            } catch (e: CancellationException) {
                /* 协程被取消不是"调用失败"（EX-04 第 7 步）：交回账本释放这一枚，然后原样抛出，
                 * 不写 roleError、也不写 roleLoading——界面此刻的口径由变更那一步已经收好了。 */
                WorkflowErrors.report(
                    workflow = "ROLE",
                    stage = "load_columns",
                    cause = e,
                    userMessage = "列画像计算已取消",
                    correlationId = tag.datasetId,
                )
                runIdentity.abandon(tag)
                throw e
            } catch (e: Exception) {
                val reported = WorkflowErrors.report(
                    workflow = "ROLE",
                    stage = "load_columns",
                    cause = e,
                    userMessage = e.message ?: "调用失败",
                    correlationId = tag.datasetId,
                )
                failure = reported.userMessage
                emptyList()
            }
            /* 迟到的旧响应不落地：只比 datasetId 挡不住 A → B → A（回到同一份数据也是新的一轮），
             * 所以这里问的是轮次账本，而不是编号。 */
            if (runIdentity.settle(tag) !is Settled.Apply) return@launch
            if (failure != null) {
                stateFlow.update {
                    it.copy(
                        roleLoading = false,
                        roleColumns = emptyList(),
                        roleChoices = emptyMap(),
                        roleError = "列画像没算出来（$failure）：列角色按本机自动挑选。",
                    )
                }
                return@launch
            }
            stateFlow.update {
                it.copy(
                    roleLoading = false,
                    roleColumns = columns,
                    roleChoices = RoleStore.filter(roleMemory, datasetId, columns),
                    roleError = if (columns.isEmpty()) "列画像没有交出任何列，列角色只能按本机自动挑选。" else "",
                )
            }
        }
    }

    /** 确认一个列角色（P1-2）：空串 = 恢复"自动"。选择立刻落盘，下次同数据集自动带回。 */
    fun selectRole(role: String, column: String) {
        val datasetId = stateFlow.value.selectedDatasetId ?: return
        if (role !in RoleStore.Roles) return
        /* 角色是这一轮分析的实际口径：改了角色，在途那轮的报告就不再对应任何当前设置，
         * 所以先作废旧轮（EX-04 第 2 步要的"换角色期间旧报告返回"这条分支就是这么产生的）。 */
        onSelectionChanged()
        val (nextMemory, decision) = RoleMemoryMaintenance.decideAndApply(
            roleMemory, datasetId, role, column, stateFlow.value.roleColumns,
        )
        roleMemory = nextMemory
        prefs.edit { putString(AppViewModel.KEY_ROLE_MEMORY, RoleStore.encode(nextMemory)) }
        stateFlow.update {
            it.copy(
                roleMemoryDecision = decision.note,
                roleChoices = RoleMemoryMaintenance.retrieve(nextMemory, datasetId, it.roleColumns),
                // 角色变了，上一轮报告用的就不是这套角色：作废，免得报告上写着旧角色。
                agentReport = null,
                agentReportRound = 0,
                followupAnswer = null,
            )
        }
    }

    /**
     * 把这一轮的由谁生成定下来（批 CD 起**只有协调器走这条路**：界面上那一步已经下架，
     * 用户不再挑档案，`loadCatalog` 自己选第一份）。换档案同样把上一轮作废。
     */
    fun selectAgent(agentId: String) {
        /* 换档案改变了"这一轮分析实际用的口径"：在途那轮的报告即使回来也不再对应任何当前选择，
         * 所以先作废旧轮（EX-04 第 2 步）。在途的列画像留着——它属于这份数据，与档案无关。 */
        onSelectionChanged()
        stateFlow.update {
            it.copy(
                selectedAgentId = agentId,
                agentReport = null,
                agentReportRound = 0,
                followupAnswer = null,
                agentError = null,
            )
        }
    }

    /** 选择 str-agent 报告引擎（单 Agent / 编辑部）；换了就作废旧报告。 */
    fun selectReportEngine(engineId: String) {
        if (LocalReportPolicy.isLocalSelected(stateFlow.value.selectedModelId) && engineId != "classic") return
        val classicUnsupported = engineId != "classic" && engineId !in stateFlow.value.reportEngines
        if (classicUnsupported || engineId == stateFlow.value.selectedReportEngineId) return
        onSelectionChanged()
        stateFlow.update {
            it.copy(
                selectedReportEngineId = engineId,
                agentReport = null,
                agentReportRound = 0,
                followupAnswer = null,
                agentError = null,
            )
        }
    }

    /** 第 2 步：分析设定（选项与可选值都来自报告能力的声明，客户端不写死）。 */
    fun selectAnalysisOption(name: String, value: String) {
        val snapshot = stateFlow.value
        val spec = host.reportSpecs(snapshot).firstOrNull { it.name == name }
        // 已经是这个值就不动上一轮报告（点一下已选中的标签不该把报告清空）。
        val current = spec?.resolve(snapshot.analysisChoices[name])
        if (current == value) return
        if (LocalReportPolicy.isLocalSelected(snapshot.selectedModelId) && spec != null && value !in spec.values) return
        /* S4-C：设定必须落到 prefs——发出口 InProcessSettings.overrides 读的是 prefs，
         * 只写 state 等于「界面选了没用」。名字→pref 键的映射只在此一处。 */
        val prefKey = when (name) {
            "industry" -> ReportLib.INDUSTRY_PREF_KEY
            "reportType" -> ReportLib.TYPE_PREF_KEY
            "depth" -> ReportLib.DEPTH_PREF_KEY
            else -> null
        }
        if (prefKey != null) accessPrefs.set(prefKey, value)
        // 真正换了设定才算新的一轮：点已选中的标签不该作废在途结果（上面已经提前返回）。
        onSelectionChanged()
        stateFlow.update {
            it.copy(
                analysisChoices = it.analysisChoices + (name to value),
                agentReport = null,
                agentReportRound = 0,
                followupAnswer = null,
                agentError = null,
            )
        }
    }

    /**
     * 第 3 步：分析目标（可空——空着就按该智能体的常规流程分析）。
     *
     * **编辑目标不作废旧轮**（EX-04 第 6 步要的"二选一"，这里选的是"标明"而不是"作废"）：
     * 报告是那一轮真实算出来的产物，改一个字就把它清空反而不属实；而且目标是逐字符回调的，
     * 每次按键都作废一次会让在途分析反复被砍。界面用 [AppUiState.reportUsesOldGoal] 挂一行
     * "这份报告用的还是刚才那个目标"，追问也继续按**报告里的**目标问（见 [askFollowup]）。
     */
    fun setAgentGoal(goal: String) {
        stateFlow.update { it.copy(agentGoal = goal) }
    }
}
