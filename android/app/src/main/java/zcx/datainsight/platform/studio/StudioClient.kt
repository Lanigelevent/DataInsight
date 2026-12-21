package zcx.datainsight.platform.studio

import org.json.JSONArray
import org.json.JSONObject

/**
 * Step Studio 登录的七个动作（批 CT-1-b：引擎 `stepx/lib/studio-login.js` 的进程内等价件）。
 *
 * 入参与回执都是 JSONObject，形状与引擎逐字相同（{ok:true,result} / {ok:false,error,code}）——
 * StudioApi 的七个扩展因此只换供给方、不换契约，界面与 ViewModel 的调用点不动。
 * 三条不能省的诚实照搬：成功路径只能真机人工取证一次；图形验证码不假装能过；
 * 任何返回值/错误文案都不含 cookie（归因唯一出口过脱敏，见 [StudioFlow.failureOf]）。
 */
class StudioClient(
    private val env: StudioEnv,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val store = StudioSessionStore(env)
    private val transport = StudioTransport(env)
    private val loginJar = StudioJar()
    private val flow = StudioFlow(env, store, transport, loginJar, now)

    /** 回合供给独立持有（T-STUDIO-LLM-PROTO-1；detekt 函数数超限拆出）：登录动作留本件，建项目 + WS 在 [StudioChatClient]。 */
    val chat: StudioChatPort by lazy { StudioChatClient(env, store, transport) }
    private var lastSendAccount = ""
    private var lastSendAt = 0L

    /** 只给门禁用：把冷却/次数/内存态清干净，避免用例之间互相污染。 */
    fun resetRuntimeState() {
        loginJar.cookie = ""
        lastSendAccount = ""
        lastSendAt = 0L
        flow.resetAttempts()
    }

    /** 就绪度真生产者：本地会话里有没有一枚可用的 cookie（开关是另一件事，见 statusDetail）。 */
    fun inProcessReady(): Boolean = store.readSession().cookie.isNotEmpty()

    /**
     * 只给诊断包脱敏用（批 CT-1-e）：交出会话里的凭据**值**用于替换，内容本身一个字节都不进包。
     * 会话文件的布局知识仍只在本件与 [StudioSessionStore] 里，诊断包不去自己拼路径读盘（C-001）。
     */
    val secretsForRedaction: List<String>
        get() = zcx.datainsight.platform.DiagnosticsRedaction.cookieSecrets(store.readSession().cookie)

    /** 界面/控制台用的实况摘要：**没有 cookie、没有路径、没有原始回执**。 */
    fun statusDetail(): JSONObject {
        val eff = store.effective()
        val session = store.readSession()
        val has = session.cookie.isNotEmpty()
        return JSONObject()
            .put("enabled", eff.enabled)
            .put("ready", has)
            .put("mode", eff.mode)
            .put("model", eff.model)
            .put("source", if (has) session.source else "")
            .put("savedAt", if (has) session.savedAt else "")
            .put("verifiedStudio", if (has) session.verifiedStudio ?: JSONObject.NULL else JSONObject.NULL)
            .put("configProblem", eff.configProblem)
            .put("sessionProblem", session.problem)
            .put("canPersist", env.sessionPath.trim().isNotEmpty())
    }

    fun status(): JSONObject = StudioProtocol.ok(statusDetail())

    /** 发验证码。成功时只回"已发送 + 冷却秒数"，不把服务端原始回执交出去。 */
    fun sendLoginCode(options: JSONObject): JSONObject {
        val account = StudioProtocol.normalizeAccount(options.opt("phone") as? String, options.opt("cycode") as? String)
        if (account.isEmpty()) return StudioProtocol.failure("请输入手机号（大陆手机号 11 位，或带区号的 00xx:号码）", "invalid_params")
        val cooldown = env.sendCooldownMs
        val time = now()
        if (lastSendAccount == account && time - lastSendAt < cooldown) {
            val wait = Math.ceil((cooldown - (time - lastSendAt)) / 1000.0).toLong()
            return StudioProtocol.failure("验证码已发送：请 $wait 秒后再试", "invalid_params")
        }
        val form = flow.formOf(
            "login_account" to account,
            "account_belong" to StudioProtocol.ACCOUNT_BELONG,
            "vcode_type" to StudioProtocol.VCODE_TYPE,
            "validate_code_type" to StudioProtocol.VALIDATE_CODE_TYPE,
            "device_id" to store.ensureDeviceId(),
            "geetest_version" to StudioProtocol.GEETEST_VERSION,
            "lang" to StudioProtocol.LANG,
        )
        val res = transport.httpCall(env.loginHost + StudioProtocol.SEND_PATH, "POST", form, loginJar, form = true)
        val envelope = flow.replyEnvelope(res)
        if (res is StudioTransport.Call.Failed || envelope == null || !envelope.ok) {
            return flow.failureOf(res, envelope, "验证码发送")
        }
        lastSendAccount = account
        lastSendAt = now()
        return StudioProtocol.ok(
            JSONObject()
                .put("sent", true)
                .put("account", StudioProtocol.maskAccount(account))
                .put("cooldownMs", cooldown)
                .put("note", "验证码由 Step Studio 的登录服务下发；收不到请检查号码或稍后重试"),
        )
    }

    /** 登录。成功后写入应用私有会话文件，并立刻验证 Studio 接口是否接受它。 */
    fun loginWithCode(options: JSONObject): JSONObject {
        val account = StudioProtocol.normalizeAccount(options.opt("phone") as? String, options.opt("cycode") as? String)
        val code = (options.opt("code") as? String ?: "").trim()
        if (account.isEmpty()) return StudioProtocol.failure("请输入手机号（大陆手机号 11 位，或带区号的 00xx:号码）", "invalid_params")
        if (!StudioProtocol.CODE_PATTERN.matches(code)) return StudioProtocol.failure("验证码应为 4–6 位数字", "invalid_params")
        if (flow.attemptsExhausted()) return StudioProtocol.failure("尝试次数过多：请 10 分钟后再试，或改用「粘贴登录态」", "invalid_params")
        val form = flow.formOf(
            "account" to account,
            "vcode" to code,
            "sid" to "unionlogin",
            "service" to "ucweb",
            "account_belong" to StudioProtocol.ACCOUNT_BELONG,
            "validate_code_type" to StudioProtocol.VALIDATE_CODE_TYPE,
            "device_id" to store.ensureDeviceId(),
            "device_token" to "",
            "lang" to StudioProtocol.LANG,
        )
        val res = transport.httpCall(env.loginHost + StudioProtocol.LOGIN_PATH, "POST", form, loginJar, form = true)
        val envelope = flow.replyEnvelope(res)
        if (res is StudioTransport.Call.Failed || envelope == null || !envelope.ok) {
            flow.noteAttempt()
            return flow.failureOf(res, envelope, "登录")
        }
        if (loginJar.cookie.isEmpty()) {
            return StudioProtocol.failure("登录接口返回成功，但没有拿到会话 cookie（请改用「粘贴登录态」）", "needs_login")
        }
        val verification = flow.verifySession(loginJar.cookie)
        val saved = flow.persistSession(loginJar.cookie, "sms", verification.opt("studio"))
        if (!saved.optBoolean("ok")) return saved
        flow.resetAttempts()
        val accepted = verification.opt("studio") == true
        return StudioProtocol.ok(
            statusDetail()
                .put("verification", verification)
                .put(
                    "note",
                    if (accepted) "登录成功，Studio 接口已接受该登录态"
                    else "登录成功，但 Studio 接口尚未接受该登录态；模型调用可能仍不可用（可改用「粘贴登录态」）",
                ),
        )
    }

    /** 粘贴登录态（网页端复制整条 cookie）。先验证再落盘：401 直接拒绝并说清原因。 */
    fun savePastedSession(options: JSONObject): JSONObject {
        val cookie = StudioCookie.normalizeCookie(options.opt("cookie") as? String)
        if (cookie.isEmpty()) return StudioProtocol.failure("粘贴的登录态为空或形态不对（不能含换行，长度不超过 8KB）", "invalid_params")
        val shape = Regex("[A-Za-z0-9_.\\-]+=[^;\\s]+")
        if (!shape.containsMatchIn(cookie)) {
            return StudioProtocol.failure("粘贴内容不像 cookie：应形如「name=value; name2=value2」", "invalid_params")
        }
        val verification = flow.verifySession(cookie)
        if (verification.opt("studio") == false) {
            return StudioProtocol.failure(
                "Studio 接口不接受这枚登录态（401）：可能已过期或复制不完整。请在电脑浏览器重新登录 studio.stepx.com 后，复制整条 Cookie 再粘贴",
                "needs_login",
            )
        }
        val saved = flow.persistSession(cookie, "paste", verification.opt("studio"))
        if (!saved.optBoolean("ok")) return saved
        loginJar.cookie = cookie
        val accepted = verification.opt("studio") == true
        return StudioProtocol.ok(
            statusDetail()
                .put("verification", verification)
                .put(
                    "note",
                    if (accepted) "登录态已被 Studio 接口接受"
                    else "登录态已保存，但 Studio 接口这次没回话（网络原因）；分析时若提示模型不可用，请重新粘贴",
                ),
        )
    }

    /**
     * 退出登录：删会话文件 + 清内存 jar。配置（开关/模型）一律不动。
     * **只有复验过"文件确实没了"才叫已退出**（EX-09）：删不掉就报 capability_failed，
     * 只带机器原因码（没有路径、没有内容）；内存 jar 无论如何都清。
     */
    fun logout(): JSONObject {
        val cleared = store.clearSession()
        loginJar.cookie = ""
        if (cleared.status == "failed") {
            return StudioProtocol.failure(
                "退出登录没生效：会话文件删不掉（原因码 ${cleared.reason.ifEmpty { "unknown" }}），登录态仍在应用私有目录里，" +
                    "模型调用可能还会用上它。请关闭正在占用该文件的窗口后重试",
                "capability_failed",
            )
        }
        return StudioProtocol.ok(statusDetail())
    }

    /** 开/关模型后端并（可选）指定模型。写不进配置文件就是接线问题，如实报。 */
    fun setBackendEnabled(options: JSONObject): JSONObject {
        val enabled = options.opt("enabled")
        if (enabled !is Boolean) return StudioProtocol.failure("enabled 必须是布尔值", "invalid_params")
        val model = (options.opt("model") as? String)?.trim()?.ifEmpty { null }
        try {
            store.writeConfig(enabled = enabled, model = model)
        } catch (e: StudioStoreException) {
            return StudioProtocol.failure("模型后端配置写不进去：${e.message}", "capability_failed")
        }
        return StudioProtocol.ok(statusDetail())
    }

    /** 站点模型目录（公开接口）；拿不到就交回兜底清单并写明来源，不冒充"站点列出的"。 */
    fun listModels(): JSONObject {
        val session = store.readSession()
        val jar = StudioJar(session.cookie)
        val res = transport.httpCall(env.apiBase + StudioProtocol.MODELS_PATH, "GET", null, jar, form = false)
        if (res is StudioTransport.Call.Reply) {
            val doc = StudioProtocol.envelopeOf(res.status, res.text).doc
            val items = doc?.opt("items") as? JSONArray
            val models = flow.collectModels(items)
            if (models.length() > 0) {
                return StudioProtocol.ok(JSONObject().put("models", models).put("source", "site").put("note", ""))
            }
        }
        val fallback = JSONArray()
        for ((id, name, isDefault) in StudioProtocol.FALLBACK_MODELS) {
            fallback.put(JSONObject().put("id", id).put("name", name).put("isDefault", isDefault))
        }
        return StudioProtocol.ok(
            JSONObject()
                .put("models", fallback)
                .put("source", "fallback")
                .put("note", "这次没拿到站点模型目录（已用内置兜底清单）；登录后可在分析时直接使用"),
        )
    }
}
