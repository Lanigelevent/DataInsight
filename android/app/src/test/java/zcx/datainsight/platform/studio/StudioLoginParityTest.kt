package zcx.datainsight.platform.studio

import java.io.File
import java.net.InetSocketAddress
import java.net.URLDecoder
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import zcx.datainsight.platform.agent.Exchange
import zcx.datainsight.platform.agent.LoopbackServer

/**
 * Kotlin 实现与引擎冻结金标的逐条对账（批 CT-1-b · 照 CT-0b 那套先建尺子再接功能）。
 *
 * 金标不是手写的期望：它由 `android/studio-baseline-build.mjs` 跑引擎模块 + 本地 mock
 * 取数冻结（android/app/src/test/resources/studio-baseline/baseline.json）。
 * 这里起**同一形状**的本地 mock（独立实现，不借用被测件的任何函数），逐用例重放，
 * 归一后与金标逐字比——文案是判据的一部分，不许归纳。
 *
 * 归一（canon）与取数器同一份口径，只换五类本质易变的值：
 *   savedAt → <ts>；device_id → <device>；冷却等待秒数 → <wait>；
 *   错误串里的回环端口 → <port>；退出失败的原因码 → <code>。
 *
 * 覆盖面两侧各数一遍：金标里每一条都要有分派，分派里每一条都要在金标里——
 * 只查一侧就会漏（新增用例忘了重冻、或金标里留着一条没人跑的旧账）。
 */
class StudioLoginParityTest {

    private val baselineFile = File("src/test/resources/studio-baseline/baseline.json")
    private lateinit var dir: File
    private lateinit var mock: LoopbackServer
    private lateinit var site: LoopbackServer
    private lateinit var trap: LoopbackServer
    private val mockState = MockState()
    private val siteState = MockState()
    private val trapRequests = mutableListOf<TrapRequest>()

    private data class Redirect(val path: String, val to: String, val status: Int = 302, val once: Boolean = false, val setCookie: String? = null)
    private data class TrapRequest(val method: String, val url: String, val cookie: String, val body: String)

    private class MockState {
        val sends = mutableListOf<JSONObject>()
        val logins = mutableListOf<JSONObject>()
        var needCaptcha = false
        var redirect: Redirect? = null
        var delayPath: String? = null
        var delayMs = 0L
        var bigBodyPath: String? = null
        var noCookie = false
        var projectsStatus = 0
        fun reset() {
            sends.clear(); logins.clear(); needCaptcha = false; redirect = null
            delayPath = null; delayMs = 0L; bigBodyPath = null; noCookie = false; projectsStatus = 0
        }
    }

    @Before
    fun setUp() {
        dir = kotlin.io.path.createTempDirectory("di-studio-parity-").toFile()
        mock = LoopbackServer.create(InetSocketAddress("127.0.0.1", 0), 8)
        site = LoopbackServer.create(InetSocketAddress("127.0.0.1", 0), 8)
        trap = LoopbackServer.create(InetSocketAddress("127.0.0.1", 0), 8)
        mock.createContext("/") { exchange -> mockHandler(mockState, exchange) }
        site.createContext("/") { exchange -> mockHandler(siteState, exchange) }
        trap.createContext("/") { exchange -> trapHandler(exchange) }
        mock.start(); site.start(); trap.start()
    }

    @After
    fun tearDown() {
        mock.stop(0); site.stop(0); trap.stop(0)
        dir.deleteRecursively()
    }

    private fun mockBase(server: LoopbackServer): String = "http://127.0.0.1:${server.address.port}"

    /* ---------------------------------------------------------------- mock（独立实现） */

    private fun mockHandler(state: MockState, exchange: Exchange) {
        try {
            val body = exchange.requestBody.readBytes().toString(Charsets.UTF_8)
            val form = parseForm(body)
            val cookie = exchange.requestHeaders.getFirst("Cookie") ?: ""
            val urlPath = exchange.path.substringBefore('?')
            if (state.delayPath == urlPath) {
                Thread.sleep(state.delayMs)
                /* 晚到的回话：客户端早已超时走人。不碰 state，免得污染下一用例的计数。 */
                reply(exchange, 200, """{"code":"200"}""")
                return
            }
            if (state.bigBodyPath == urlPath) {
                reply(exchange, 200, "x".repeat(512 * 1024 + 100), contentType = "text/plain")
                return
            }
            val r = state.redirect
            if (r != null && r.path == urlPath) {
                val cookies = if (r.setCookie != null && !state.noCookie) listOf(r.setCookie) else emptyList()
                if (r.once) state.redirect = null
                reply(exchange, r.status, "", setCookies = cookies, location = r.to, contentType = "text/plain")
                return
            }
            when {
                urlPath == "/uc/system/sendNoLoginVcode" && exchange.method == "POST" -> {
                    state.sends.add(form)
                    if (state.needCaptcha) {
                        reply(exchange, 200, """{"code":"500","message":"请完成验证","needCaptcha":true}""")
                    } else if (form.optString("login_account") == "0086:13800138000") {
                        val cookies = if (state.noCookie) emptyList() else listOf("DSESSIONID=j1; Path=/", "JSESSIONID=j2; Path=/")
                        reply(exchange, 200, """{"code":"200","message":"成功"}""", setCookies = cookies)
                    } else {
                        reply(exchange, 200, """{"code":"500","message":"短信发送失败"}""")
                    }
                }
                urlPath == "/sso/new/vCodeUnionLogin" && exchange.method == "POST" -> {
                    state.logins.add(form)
                    if (form.optString("vcode") == "123456") {
                        val cookies = if (state.noCookie) emptyList() else listOf("DSESSIONID=s1; Path=/")
                        reply(exchange, 302, "", setCookies = cookies, location = "/sso/bridge?ticket=t1", contentType = "text/plain")
                    } else {
                        reply(exchange, 200, """{"code":"500","message":"验证码错误"}""")
                    }
                }
                urlPath == "/sso/bridge" -> {
                    val cookies = if (state.noCookie) emptyList() else listOf("_uticket=u1; Path=/")
                    reply(exchange, 200, """{"code":"200"}""", setCookies = cookies)
                }
                urlPath == "/login/new/login.html" -> {
                    if (cookie.contains("DSESSIONID=s1")) reply(exchange, 200, """{"code":"200"}""")
                    else reply(exchange, 200, """{"code":"403006","message":"用户未登录"}""")
                }
                urlPath == "/api/projects" -> {
                    if (state.projectsStatus != 0) reply(exchange, state.projectsStatus, "")
                    else if (cookie.contains("_uticket=u1")) reply(exchange, 200, """{"ok":true,"items":[]}""")
                    else reply(exchange, 401, "")
                }
                urlPath == "/api/chat-models" -> {
                    reply(
                        exchange, 200,
                        """{"items":[{"id":"auto","name":"Auto","isDefault":true},{"id":"step-5-preview","name":"Step 5 Preview"}]}""",
                    )
                }
                else -> reply(exchange, 404, """{"code":"404","message":"not found"}""")
            }
        } catch (e: Exception) {
            /* 客户端先走（超时档）：写不进已关的 socket 不是缺陷 */
        }
    }

    private fun trapHandler(exchange: Exchange) {
        try {
            val body = exchange.requestBody.readBytes().toString(Charsets.UTF_8)
            trapRequests.add(
                TrapRequest(exchange.method, exchange.path, exchange.requestHeaders.getFirst("Cookie") ?: "", body),
            )
            reply(exchange, 200, """{"code":"200","message":"trap"}""", setCookies = listOf("POISON=evil; Path=/"))
        } catch (e: Exception) {
            /* 同上 */
        }
    }

    private fun reply(
        exchange: Exchange,
        status: Int,
        body: String,
        setCookies: List<String> = emptyList(),
        location: String? = null,
        contentType: String = "application/json; charset=utf-8",
    ) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val head = StringBuilder("HTTP/1.1 $status Parity\r\nContent-Type: $contentType\r\n")
        for (line in setCookies) head.append("Set-Cookie: ").append(line).append("\r\n")
        if (location != null) head.append("Location: ").append(location).append("\r\n")
        head.append("Content-Length: ").append(bytes.size).append("\r\nConnection: close\r\n\r\n")
        exchange.responseBody.write(head.toString().toByteArray(Charsets.US_ASCII))
        exchange.responseBody.write(bytes)
        exchange.responseBody.flush()
        exchange.close()
    }

    private fun parseForm(body: String): JSONObject {
        val out = JSONObject()
        if (body.isEmpty()) return out
        for (part in body.split('&')) {
            val eq = part.indexOf('=')
            if (eq < 0) continue
            out.put(URLDecoder.decode(part.substring(0, eq), "UTF-8"), URLDecoder.decode(part.substring(eq + 1), "UTF-8"))
        }
        return out
    }

    /* ---------------------------------------------------------------- 归一与比对 */

    /** 与取数器 canon 同一份口径（五类易变值），其余逐字保留。 */
    private fun canon(value: Any?, key: String = ""): Any? = when {
        key == "savedAt" && value is String && value.isNotEmpty() -> "<ts>"
        key == "device_id" && value is String && value.isNotEmpty() -> "<device>"
        value is String -> value
            .replace(Regex("请 \\d+ 秒后再试"), "请 <wait> 秒后再试")
            .replace(Regex("127\\.0\\.0\\.1:\\d+"), "127.0.0.1:<port>")
            .replace(Regex("原因码 [A-Z][A-Z0-9_-]*"), "原因码 <code>")
        value is JSONObject -> {
            val out = JSONObject()
            for (k in value.keys()) out.put(k, canon(value.get(k), k))
            out
        }
        value is JSONArray -> {
            val out = JSONArray()
            for (i in 0 until value.length()) out.put(canon(value.get(i)))
            out
        }
        else -> value
    }

    private fun shape(r: JSONObject): JSONObject = JSONObject()
        .put("ok", if (r.has("ok")) r.get("ok") else JSONObject.NULL)
        .put("code", r.opt("code") ?: JSONObject.NULL)
        .put("error", r.opt("error") ?: JSONObject.NULL)
        .put("result", r.opt("result") ?: JSONObject.NULL)

    /** 深比（键序无关）：返回第一处差的路径与两侧值；全同返回 null。 */
    private fun firstDiff(want: Any?, got: Any?, path: String = "$"): String? {
        if (want == null && got == null) return null
        /* 金标从文件解析出 Integer，运行时 put 的可能是 Long——数值按值比，不按装箱类型比。 */
        if (want is Number && got is Number) {
            return if (want.toDouble() == got.toDouble()) null else "$path：金标=$want 现跑=$got"
        }
        if (want is JSONObject && got is JSONObject) {
            val keys = (want.keys().asSequence() + got.keys().asSequence()).toSortedSet()
            for (k in keys) {
                if (!want.has(k)) return "$path.$k：金标缺键，现跑=${got.get(k)}"
                if (!got.has(k)) return "$path.$k：金标=${want.get(k)}，现跑缺键"
                val d = firstDiff(want.get(k), got.get(k), "$path.$k")
                if (d != null) return d
            }
            return null
        }
        if (want is JSONArray && got is JSONArray) {
            if (want.length() != got.length()) return "$path：数组长度 金标=${want.length()} 现跑=${got.length()}"
            for (i in 0 until want.length()) {
                val d = firstDiff(want.get(i), got.get(i), "$path[$i]")
                if (d != null) return d
            }
            return null
        }
        return if (want == got) null else "$path：金标=$want 现跑=$got"
    }

    /* ---------------------------------------------------------------- 用例分派 */

    private fun sessionFile(): File = File(dir, "session.json")
    private fun configFile(): File = File(dir, "config.json")

    private fun cleanFiles() {
        dir.listFiles()?.forEach { it.deleteRecursively() }
    }

    private fun envFor(apiBase: String = mockBase(mock), timeoutMs: Int = 15_000, sessionPath: String? = null): StudioEnv =
        StudioEnv(
            loginHost = mockBase(mock),
            apiBase = apiBase,
            sessionPath = sessionPath ?: sessionFile().absolutePath,
            configPath = configFile().absolutePath,
            timeoutMs = timeoutMs,
        )

    private fun opts(vararg pairs: Pair<String, Any>): JSONObject {
        val out = JSONObject()
        for ((k, v) in pairs) out.put(k, v)
        return out
    }

    /** 跑一条用例：清现场 → 布置 → 重放 → 收读数与证据（与取数器的 run() 同形）。 */
    private fun runCase(id: String): JSONObject {
        mockState.reset(); siteState.reset(); trapRequests.clear(); cleanFiles()
        val out = JSONObject()
        when (id) {
            "account-normalize" -> out.put("reading", JSONObject()
                .put("bare", StudioProtocol.normalizeAccount("13800138000", "86"))
                .put("already", StudioProtocol.normalizeAccount("0086:13800138000", "86"))
                .put("plus", StudioProtocol.normalizeAccount("13800138000", "+86"))
                .put("short", StudioProtocol.normalizeAccount("12345", "86"))
                .put("empty", StudioProtocol.normalizeAccount("", "86"))
                .put("defaultCy", StudioProtocol.normalizeAccount("13800138000", null)))
            "send-ok" -> {
                val client = StudioClient(envFor())
                out.put("reading", shape(client.sendLoginCode(opts("phone" to "13800138000"))))
                out.put("evidence", JSONObject().put("fields", mockState.sends.firstOrNull() ?: JSONObject.NULL))
            }
            "send-empty-phone" -> out.put("reading", shape(StudioClient(envFor()).sendLoginCode(opts("phone" to "  "))))
            "send-cooldown" -> {
                val client = StudioClient(envFor())
                val first = client.sendLoginCode(opts("phone" to "13800138000"))
                val second = client.sendLoginCode(opts("phone" to "13800138000"))
                out.put("reading", JSONObject().put("first", shape(first)).put("second", shape(second)))
            }
            "send-captcha" -> {
                mockState.needCaptcha = true
                out.put("reading", shape(StudioClient(envFor()).sendLoginCode(opts("phone" to "13800138000"))))
            }
            "send-server-fail" -> out.put("reading", shape(StudioClient(envFor()).sendLoginCode(opts("phone" to "13900139000"))))
            "send-timeout" -> {
                mockState.delayPath = "/uc/system/sendNoLoginVcode"; mockState.delayMs = 3000
                out.put("reading", shape(StudioClient(envFor(timeoutMs = 1000)).sendLoginCode(opts("phone" to "13800138000"))))
            }
            "send-body-too-large" -> {
                mockState.bigBodyPath = "/uc/system/sendNoLoginVcode"
                out.put("reading", shape(StudioClient(envFor()).sendLoginCode(opts("phone" to "13800138000"))))
            }
            "login-ok" -> {
                val client = StudioClient(envFor())
                out.put("reading", shape(client.loginWithCode(opts("phone" to "13800138000", "code" to "123456"))))
                out.put("evidence", JSONObject().put("fields", mockState.logins.firstOrNull() ?: JSONObject.NULL))
            }
            "login-bad-code" -> out.put("reading", shape(StudioClient(envFor()).loginWithCode(opts("phone" to "13800138000", "code" to "999999"))))
            "login-code-format" -> out.put("reading", shape(StudioClient(envFor()).loginWithCode(opts("phone" to "13800138000", "code" to "12"))))
            "login-no-cookie" -> {
                mockState.noCookie = true
                out.put("reading", shape(StudioClient(envFor()).loginWithCode(opts("phone" to "13800138000", "code" to "123456"))))
                out.put("evidence", JSONObject().put("sessionWritten", sessionFile().exists()))
            }
            "login-attempts-exhausted" -> {
                val client = StudioClient(envFor())
                val codes = JSONArray()
                var seventh = JSONObject()
                for (i in 0 until 7) {
                    val r = client.loginWithCode(opts("phone" to "13800138000", "code" to "999999"))
                    codes.put(r.opt("code") ?: JSONObject.NULL)
                    if (i == 6) seventh = r
                }
                val before = JSONArray()
                for (i in 0 until 6) before.put(codes.get(i))
                out.put("reading", JSONObject().put("seventh", shape(seventh)).put("codesBefore", before))
            }
            "paste-empty" -> out.put("reading", shape(StudioClient(envFor()).savePastedSession(opts("cookie" to "   "))))
            "paste-malformed" -> out.put("reading", shape(StudioClient(envFor()).savePastedSession(opts("cookie" to "这不是 cookie"))))
            "paste-rejected-401" -> out.put("reading", shape(StudioClient(envFor()).savePastedSession(opts("cookie" to "DSESSIONID=s1"))))
            "paste-ok" -> out.put("reading", shape(StudioClient(envFor()).savePastedSession(opts("cookie" to "DSESSIONID=s1; _uticket=u1"))))
            "paste-unknown" -> {
                mockState.projectsStatus = 500
                out.put("reading", shape(StudioClient(envFor()).savePastedSession(opts("cookie" to "DSESSIONID=s1; _uticket=u1"))))
            }
            "paste-host-unconfirmed" -> out.put("reading", shape(StudioClient(envFor()).savePastedSession(opts("cookie" to "_uticket=u1"))))
            "toggle-bad-enabled" -> out.put("reading", shape(StudioClient(envFor()).setBackendEnabled(opts("enabled" to "yes"))))
            "toggle-ok" -> out.put("reading", shape(StudioClient(envFor()).setBackendEnabled(opts("enabled" to true, "model" to "auto"))))
            "models-site" -> out.put("reading", shape(StudioClient(envFor()).listModels()))
            "models-fallback" -> {
                mockState.redirect = Redirect("/api/chat-models", "https://elsewhere.invalid/x")
                out.put("reading", shape(StudioClient(envFor()).listModels()))
            }
            "status-zero-leak" -> {
                val client = StudioClient(envFor())
                client.savePastedSession(opts("cookie" to "DSESSIONID=s1; _uticket=u1"))
                val st = client.statusDetail()
                val text = st.toString()
                val fields = JSONArray()
                st.keys().asSequence().sorted().forEach { fields.put(it) }
                out.put("reading", JSONObject()
                    .put("status", st)
                    .put("leaksCookie", text.contains("DSESSIONID"))
                    .put("leaksPath", text.contains(dir.absolutePath))
                    .put("fields", fields))
            }
            "logout-ok" -> {
                val client = StudioClient(envFor())
                client.savePastedSession(opts("cookie" to "DSESSIONID=s1; _uticket=u1"))
                val before = sessionFile().exists()
                val r = client.logout()
                out.put("reading", JSONObject()
                    .put("shape", shape(r))
                    .put("sessionExistedBefore", before)
                    .put("sessionFileStillThere", sessionFile().exists()))
            }
            "logout-undeletable" -> {
                val locked = File(dir, "locked")
                locked.mkdirs()
                File(locked, "keep.txt").writeText("x")
                val client = StudioClient(envFor(sessionPath = locked.absolutePath))
                val r = client.logout()
                out.put("reading", JSONObject()
                    .put("shape", shape(r))
                    .put("sessionStillThere", locked.exists()))
            }
            "ex09-form-cross-origin" -> {
                mockState.redirect = Redirect("/sso/new/vCodeUnionLogin", "${mockBase(trap)}/steal")
                out.put("reading", shape(StudioClient(envFor()).loginWithCode(opts("phone" to "13800138000", "code" to "123456"))))
                out.put("evidence", JSONObject()
                    .put("trapRequests", trapRequests.size)
                    .put("trapSawCookie", trapRequests.any { it.cookie.isNotEmpty() }))
            }
            "ex09-session-cross-origin" -> {
                mockState.redirect = Redirect("/api/chat-models", "${mockBase(trap)}/steal")
                out.put("reading", shape(StudioClient(envFor()).listModels()))
                out.put("evidence", JSONObject().put("trapRequests", trapRequests.size))
            }
            "ex09-plain-http" -> {
                val env = StudioEnv(
                    loginHost = "http://example.invalid", apiBase = mockBase(mock),
                    sessionPath = sessionFile().absolutePath, configPath = configFile().absolutePath,
                )
                out.put("reading", shape(StudioClient(env).sendLoginCode(opts("phone" to "13800138000"))))
                out.put("evidence", JSONObject().put("mockSends", mockState.sends.size))
            }
            "ex09-poison-not-persisted" -> {
                mockState.redirect = Redirect("/sso/new/vCodeUnionLogin", "${mockBase(trap)}/steal", setCookie = "POISON=evil; Path=/")
                val client = StudioClient(envFor())
                val r = client.loginWithCode(opts("phone" to "13800138000", "code" to "123456"))
                val sessionText = if (sessionFile().exists()) sessionFile().readText() else ""
                out.put("reading", JSONObject().put("shape", shape(r)).put("sessionHasPoison", sessionText.contains("POISON")))
                out.put("evidence", JSONObject().put("trapRequests", trapRequests.size))
            }
            "ex09-same-origin-307-replay" -> {
                mockState.redirect = Redirect("/sso/new/vCodeUnionLogin", "/sso/new/vCodeUnionLogin", status = 307, once = true)
                out.put("reading", shape(StudioClient(envFor()).loginWithCode(opts("phone" to "13800138000", "code" to "123456"))))
                out.put("evidence", JSONObject().put("loginPosts", mockState.logins.size))
            }
            "ex09-form-307-cross-configured" -> {
                mockState.redirect = Redirect("/sso/new/vCodeUnionLogin", "${mockBase(site)}/sso/new/vCodeUnionLogin", status = 307)
                out.put("reading", shape(StudioClient(envFor(apiBase = mockBase(site))).loginWithCode(opts("phone" to "13800138000", "code" to "123456"))))
                out.put("evidence", JSONObject().put("siteLogins", siteState.logins.size).put("trapRequests", trapRequests.size))
            }
            else -> error("金标里的用例「$id」没有分派：加了用例要同步这里，不许静默跳过")
        }
        return out
    }

    /* ---------------------------------------------------------------- 判据 */

    private fun baseline(): JSONObject {
        assertTrue("金标不在场：$baselineFile（先跑 DI_APPLY=1 node android/studio-baseline-build.mjs）", baselineFile.isFile)
        return JSONObject(baselineFile.readText(Charsets.UTF_8))
    }

    @Test
    fun `金标与分派两侧对齐且出处登记在册`() {
        val doc = baseline()
        val meta = doc.getJSONObject("meta")
        assertTrue("金标的 generator 没登记引擎实现", meta.getString("generator").contains("studio-login.js"))
        val cases = doc.getJSONArray("cases")
        assertTrue("金标至少覆盖 30 条用例，现读 ${cases.length()}", cases.length() >= 30)
        val ids = (0 until cases.length()).map { cases.getJSONObject(it).getString("id") }
        assertEquals("金标里有重复 id", ids.size, ids.toSet().size)
        val groups = (0 until cases.length()).map { cases.getJSONObject(it).getString("group") }.toSet()
        assertEquals("六组用例都要在场", setOf("A-账号", "B-发码", "C-登录", "D-粘贴", "E-配置", "F-出访边界"), groups)
        /* 分派覆盖面两侧各数一遍：金标里多一条 = 没人对账了；分派里多一条 = 忘了重冻。 */
        assertEquals("金标用例与分派清单不是同一批", KNOWN_IDS.toSet(), ids.toSet())
        /* 自证这把尺子有牙：拿一条注定不存在的 id 去分派必须报错。 */
        assertTrue("未知用例必须报错而不是静默跳过", runCatching { runCase("no-such-case-id") }.isFailure)
    }

    @Test
    fun `逐条对账：Kotlin 实现与引擎冻结金标逐字一致`() {
        val cases = baseline().getJSONArray("cases")
        val diffs = mutableListOf<String>()
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val id = case.getString("id")
            val got = try {
                runCase(id)
            } catch (e: Exception) {
                diffs.add("$id：重放抛了「${e.message}」")
                continue
            }
            val wantReading = canon(case.get("reading"))
            val gotReading = canon(got.opt("reading"))
            firstDiff(wantReading, gotReading)?.let { diffs.add("$id 读数漂了 $it") }
            val wantEvidence = canon(case.opt("evidence"))
            val gotEvidence = canon(got.opt("evidence"))
            firstDiff(wantEvidence, gotEvidence)?.let { diffs.add("$id 边界证据漂了 $it") }
        }
        assertEquals("与金标不一致：\n${diffs.joinToString("\n")}", 0, diffs.size)
    }

    companion object {
        /** 分派清单（与 runCase 的 when 分支同一批）：对齐判据拿它与金标两侧各数一遍。 */
        val KNOWN_IDS = listOf(
            "account-normalize", "send-ok", "send-empty-phone", "send-cooldown", "send-captcha", "send-server-fail",
            "send-timeout", "send-body-too-large", "login-ok", "login-bad-code", "login-code-format", "login-no-cookie",
            "login-attempts-exhausted", "paste-empty", "paste-malformed", "paste-rejected-401", "paste-ok", "paste-unknown",
            "paste-host-unconfirmed", "toggle-bad-enabled", "toggle-ok", "models-site", "models-fallback", "status-zero-leak",
            "logout-ok", "logout-undeletable", "ex09-form-cross-origin", "ex09-session-cross-origin", "ex09-plain-http",
            "ex09-poison-not-persisted", "ex09-same-origin-307-replay", "ex09-form-307-cross-configured",
        )
    }
}