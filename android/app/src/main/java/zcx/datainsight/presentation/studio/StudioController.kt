package zcx.datainsight.presentation.studio


import zcx.datainsight.copy
import com.stragent.core.ports.LlmClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.AppUiState
import zcx.datainsight.presentation.access.AccessSnapshot
import zcx.datainsight.platform.CallReturn
import zcx.datainsight.platform.ListReturn
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.studioEnable
import zcx.datainsight.platform.studioLogin
import zcx.datainsight.platform.studioLogout
import zcx.datainsight.platform.studioModels
import zcx.datainsight.platform.studioPasteSession
import zcx.datainsight.platform.studioSendCode
import zcx.datainsight.platform.studioStatus
import zcx.datainsight.platform.ModelVerifyCore
import zcx.datainsight.platform.ModelVerifyLocal
import zcx.datainsight.platform.ModelVerifyTransport
import zcx.datainsight.platform.StudioLoginResult
import zcx.datainsight.platform.StudioOutcome
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelCatalog
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.RunCallCounter

internal interface StudioHost {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    val localServices: LocalServices
    suspend fun reloadAccessSources()
    suspend fun currentAccessSnapshot(): AccessSnapshot
    fun readinessFor(access: AccessSnapshot): ChannelReadiness
    fun clientForPlan(plan: ChannelPlan, access: AccessSnapshot, register: Boolean = true): LlmClient
    fun usageWindowLine(startedAt: Long, label: String = "这一回合"): String
}

internal class StudioController(private val host: StudioHost) {
    private val stateFlow get() = host.stateFlow
    private val scope get() = host.scope

    /** 读登录组件实况（进页面 / 手动刷新 / 动作之后）。 */
    fun loadStudioStatus() {
        if (stateFlow.value.studioLoading) return
        scope.launch {
            stateFlow.update { it.copy(studioLoading = true, studioError = null) }
            when (val outcome = studioCall("status") { host.localServices.studioStatus() }) {
                is StudioOutcome.Success -> {
                    stateFlow.update { it.copy(studioLoading = false, studio = outcome.value) }
                    host.reloadAccessSources()
                }
                is StudioOutcome.Failure -> stateFlow.update {
                    it.copy(studioLoading = false, studioError = outcome.error)
                }
            }
        }
    }

    /** 发验证码：成功只回一条「已发送到 …」+ 冷却秒数；服务端原始回执不落到界面上。 */
    fun sendStudioCode(phone: String, cycode: String) {
        if (stateFlow.value.studioSending) return
        scope.launch {
            stateFlow.update { it.copy(studioSending = true, studioError = null, studioNotice = null) }
            when (val outcome = studioCall("send_code") { host.localServices.studioSendCode(phone, cycode) }) {
                is StudioOutcome.Success -> stateFlow.update {
                    it.copy(
                        studioSending = false,
                        studioSentTo = outcome.value.account,
                        studioCooldownUntil = System.currentTimeMillis() + outcome.value.cooldownMs,
                        studioNotice = outcome.value.note.ifBlank { "验证码已发送" },
                    )
                }
                is StudioOutcome.Failure -> stateFlow.update {
                    it.copy(studioSending = false, studioError = outcome.error)
                }
            }
        }
    }

    /** 短信验证码登录。成功后立刻重读本机登录态：由谁生成标注与设置页当场上账。 */
    fun loginStudio(phone: String, code: String, cycode: String) {
        if (stateFlow.value.studioLoggingIn) return
        scope.launch {
            stateFlow.update { it.copy(studioLoggingIn = true, studioError = null, studioNotice = null) }
            finishStudioLogin(studioCall("login") { host.localServices.studioLogin(phone, code, cycode) })
        }
    }

    /** 粘贴登录态（兜底通道）：引擎先验证再落盘，401 会被当场拒绝。 */
    fun pasteStudioSession(cookie: String) {
        if (stateFlow.value.studioSaving) return
        scope.launch {
            stateFlow.update { it.copy(studioSaving = true, studioError = null, studioNotice = null) }
            finishStudioLogin(studioCall("paste_session") { host.localServices.studioPasteSession(cookie) })
        }
    }

    private suspend fun finishStudioLogin(outcome: StudioOutcome<StudioLoginResult>) {
        when (outcome) {
            is StudioOutcome.Success -> {
                stateFlow.update {
                    it.copy(
                        studioLoggingIn = false,
                        studioSaving = false,
                        studio = outcome.value.status,
                        studioNotice = outcome.value.note,
                        studioError = null,
                        studioCooldownUntil = 0L,
                    )
                }
                /* 登录态一变，分析页那张可选模型清单跟着变：Studio 那几枚从"未登录"转成就绪。 */
                host.reloadAccessSources()
            }
            is StudioOutcome.Failure -> stateFlow.update {
                it.copy(studioLoggingIn = false, studioSaving = false, studioError = outcome.error)
            }
        }
    }

    /** 退出登录：删会话文件 + 清内存 jar；开关与模型配置不动（两件事分开说）。 */
    fun logoutStudio() {
        if (stateFlow.value.studioLoggingOut) return
        scope.launch {
            stateFlow.update { it.copy(studioLoggingOut = true, studioError = null, studioNotice = null) }
            when (val outcome = studioCall("logout") { host.localServices.studioLogout() }) {
                is StudioOutcome.Success -> {
                    stateFlow.update {
                        it.copy(
                            studioLoggingOut = false,
                            studio = outcome.value,
                            studioNotice = "已退出登录：会话文件已删除，开关与模型配置保持不变",
                        )
                    }
                    host.reloadAccessSources()
                }
                is StudioOutcome.Failure -> stateFlow.update {
                    it.copy(studioLoggingOut = false, studioError = outcome.error)
                }
            }
        }
    }

    /** 开关模型后端（写应用私有配置；不需要重启引擎）。 */
    fun setStudioEnabled(enabled: Boolean) {
        if (stateFlow.value.studioToggling) return
        scope.launch {
            stateFlow.update { it.copy(studioToggling = true, studioError = null, studioNotice = null) }
            when (val outcome = studioCall("enable") { host.localServices.studioEnable(enabled) }) {
                is StudioOutcome.Success -> {
                    stateFlow.update {
                        it.copy(
                            studioToggling = false,
                            studio = outcome.value,
                            studioNotice = if (enabled) {
                                "模型后端已开启：分析将由模型驱动"
                            } else {
                                "模型后端已关闭：分析按不使用 AI 模型执行"
                            },
                        )
                    }
                    host.reloadAccessSources()
                }
                is StudioOutcome.Failure -> stateFlow.update {
                    it.copy(studioToggling = false, studioError = outcome.error)
                }
            }
        }
    }

    /** 切换模型（写进应用私有配置；开关状态保持不变）。 */
    fun selectStudioModel(modelId: String) {
        val current = stateFlow.value.studio ?: return
        if (current.model == modelId || stateFlow.value.studioToggling) return
        scope.launch {
            stateFlow.update { it.copy(studioToggling = true, studioError = null, studioNotice = null) }
            when (val outcome = studioCall("select_model") { host.localServices.studioEnable(current.enabled, modelId) }) {
                is StudioOutcome.Success -> {
                    stateFlow.update {
                        it.copy(
                            studioToggling = false,
                            studio = outcome.value,
                            studioNotice = "当前模型已切到 $modelId",
                        )
                    }
                    host.reloadAccessSources()
                }
                is StudioOutcome.Failure -> stateFlow.update {
                    it.copy(studioToggling = false, studioError = outcome.error)
                }
            }
        }
    }

    /** 站点模型目录（公开接口；拿不到就用引擎的兜底清单，来源一并交出）。 */
    fun loadStudioModels() {
        if (stateFlow.value.studioModelsLoading) return
        scope.launch {
            stateFlow.update { it.copy(studioModelsLoading = true, studioModelsError = null) }
            when (val outcome = studioCall("models") { host.localServices.studioModels() }) {
                is StudioOutcome.Success -> {
                    stateFlow.update { it.copy(studioModelsLoading = false, studioModels = outcome.value) }
                    host.reloadAccessSources()
                }
                is StudioOutcome.Failure -> stateFlow.update {
                    it.copy(studioModelsLoading = false, studioModelsError = outcome.error)
                }
            }
        }
    }

    /**
     * 打一次接入自证（批 M-6 · D7-T-MIKA-4；批 CT-1-e 起分两路）。
     *
     * 谁被试、试几个、结论是什么都在判定核里（进程内那一路 = 本机 `ModelVerifyCore`，
     * Node 那一路 = 引擎 `stepx/lib/model-verify.js`，两边逐字同形、由同一份金标对账）。
     * 重入只挡"同一台机器上并发打两次自证"（每次都是一个真请求，会花钱），
     * 不挡"跑完再跑一次"：模型接没接上，问第二次的答案可能就是新的。
     *
     * 🔴 为什么必须分两路（与 A1「模型闸量的是引擎而不是 app 实跑路径」同族）：
     * 引擎那份自证读的是 `STEPX_MODEL_*` 环境变量与引擎自己的通道，而进程内那一路用的是
     * `access.channel / access.base / access.model + KeyStore` 这一套本机设定。
     * 拿引擎的回执当"我这台手机上这条通道行不行"来念，说的就不是同一件事。
     */
    fun verifyModelAccess() {
        if (stateFlow.value.modelVerifying) return
        scope.launch {
            stateFlow.update { it.copy(modelVerifying = true, modelVerifyError = null, modelVerifyWindow = "") }
            /* 两本账（T-MODEL-HEADER-SCOPE-2）：自证是独立回合，从这一格起算入口计数与窗。 */
            RunCallCounter.reset()
            val verifyStartedAt = System.currentTimeMillis()
            /* 批 CT-1-f：引擎运行面退役后自证只有本机这一条出处——量的是"我这台手机这条通道行不行"，
             * 不是引擎的 `STEPX_MODEL_*` 环境变量（A1 那把尺此前量的正是后者）。 */
            try {
                verifyModelAccessInProcess()
                val window = host.usageWindowLine(verifyStartedAt, label = "自证")
                stateFlow.update { it.copy(modelVerifyWindow = window) }
            } catch (e: CancellationException) {
                stateFlow.update { it.copy(modelVerifying = false) }
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "MODEL_VERIFY",
                    stage = "verify",
                    cause = e,
                    userMessage = "模型接入自证失败：${e.message ?: e.javaClass.simpleName}",
                )
                stateFlow.update { it.copy(modelVerifying = false, modelVerifyError = failure.userMessage) }
            }
        }
    }

    /**
     * 进程内那一路的自证（批 CT-1-e）：把本机的通道选择装成判定核认的运输口，跑一轮，写回同一份报告形状。
     *
     * 三档在本机只有「主」有出处（`access.model`）⇒ 另两档如实进 `skipped`，
     * 这不是缺陷；把它抹平才是缺陷（"静默少一档"正是这一层要防的东西）。
     */
    private suspend fun verifyModelAccessInProcess() {
        val access = host.currentAccessSnapshot()
        val plan = ModelChannels.plan(access.chosen, host.readinessFor(access))
        val key = (access.key as? KeyReceipt.Present)?.key ?: ""
        val transport: ModelVerifyTransport? = when {
            plan is ChannelPlan.Deterministic -> null
            access.chosen == Channel.STUDIO -> studioVerifyTransport()
            else -> openAiVerifyTransport(access, key, plan)
        }
        val blocked = when {
            plan is ChannelPlan.Deterministic -> plan.reason ?: "这一轮没有模型通道在用（通道都没开或没就绪）——自证无从打起，这不是\"模型不可用\""
            transport == null -> "这一条通道的自证还没有本机运输口（不拿别的通道倒推）"
            else -> ""
        }
        val channelSlug = when {
            plan is ChannelPlan.Deterministic || transport == null -> ModelVerifyLocal.CHANNEL_RULE
            access.chosen == Channel.STUDIO -> ModelVerifyLocal.CHANNEL_STUDIO
            else -> ModelVerifyLocal.CHANNEL_REAL
        }
        val run = withContext(Dispatchers.IO) {
            ModelVerifyCore.verifyAccess(
                statuses = ModelVerifyLocal.rolesOf(access.model),
                transport = transport,
                blockedNote = blocked,
                nowMs = System.currentTimeMillis(),
            )
        }
        stateFlow.update {
            it.copy(modelVerifying = false, modelVerify = ModelVerifyLocal.reportOf(channelSlug, run, blocked))
        }
    }

    /** OPENAI 兼容那档：列目录走 `ModelCatalog`（实时 `GET {base}/models`），试调用走真端口。 */
    fun openAiVerifyTransport(access: AccessSnapshot, key: String, plan: ChannelPlan): ModelVerifyTransport {
        // register=false：自证不抢「停止」那一键的目标（见 clientFor 第④条口径）。
        val llm = host.clientForPlan(plan, access, register = false)
        return object : ModelVerifyTransport {
            override val hasListModels = true
            override val hasCallOnce = true
            override val callNote: String? = null
            override fun listModels(): ListReturn = try {
                ModelVerifyLocal.listReturnOf(ModelCatalog.fetch(ModelListFetch, access.base, key))
            } catch (e: Exception) {
                ListReturn.Raised("network", e.message ?: e.javaClass.simpleName)
            }

            override fun callOnce(model: String, prompt: String): CallReturn {
                val startedAt = System.currentTimeMillis()
                return try {
                    // 一个词的 ping：maxTokens 256 与 30 秒的额度照引擎那条通道给（自证不该把用户挂在上面）。
                    val chat = llm.chat(model, listOf("user" to prompt), 0.0, 256)
                    ModelVerifyLocal.callReturnOf(chat, System.currentTimeMillis() - startedAt)
                } catch (e: Exception) {
                    CallReturn.Raised("network", e.message ?: e.javaClass.simpleName, System.currentTimeMillis() - startedAt)
                }
            }
        }
    }

    /**
     * Studio 那档：只列目录，不试调用——通道里的模型是在会话里启用的，自证不替你换模型。
     * 那句 `callNote` 与引擎逐字同形：界面上"这一轮没试"要说成同一句话（C-016 同族）。
     */
    fun studioVerifyTransport(): ModelVerifyTransport {
        val studio = host.localServices.studioClient
        return object : ModelVerifyTransport {
            override val hasListModels = studio != null
            override val hasCallOnce = false
            override val callNote = "Studio 通道的模型是在会话里启用的，自证不替你换模型——这一轮只列目录，不试调用"
            override fun listModels(): ListReturn {
                val current = studio ?: return ListReturn.Raised("unconfigured", "Studio 客户端没装配（本机没有这一条通道）")
                return try {
                    ModelVerifyLocal.studioListReturnOf(current.listModels())
                } catch (e: Exception) {
                    ListReturn.Raised("network", e.message ?: e.javaClass.simpleName)
                }
            }

            override fun callOnce(model: String, prompt: String): CallReturn = CallReturn.Absent
        }
    }

    /** 清掉一次性的提示与错误（页面离开、重新输入时用）。 */
    fun clearStudioMessages() {
        stateFlow.update { it.copy(studioError = null, studioNotice = null) }
    }

    /** 统一把阻塞调用挪到 IO，并保证失败是一种结果（不把异常抛到界面）。 */
    private suspend fun <T> studioCall(stage: String = "call", call: () -> StudioOutcome<T>): StudioOutcome<T> = try {
        withContext(Dispatchers.IO) { call() }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        val failure = WorkflowErrors.report(
            workflow = "STUDIO",
            stage = stage,
            cause = e,
            userMessage = e.message ?: "Studio 调用失败",
        )
        StudioOutcome.Failure(failure.userMessage)
    }
}
