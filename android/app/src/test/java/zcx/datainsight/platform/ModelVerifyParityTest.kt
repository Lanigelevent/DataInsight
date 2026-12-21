package zcx.datainsight.platform

import java.io.File
import java.util.TreeSet
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 本机自证判定核与引擎冻结金标的逐条对账（批 CT-1-e · 照 CT-1-b / CT-1-c 那套形状）。
 *
 * 金标由 `android/model-verify-baseline-build.mjs` 跑引擎三件纯件
 * （`model-verify.js` / `model-roles.js` / `real-model.js`）现算取数冻结；
 * 这里按 `kind` 把**同一份输入现场**喂给 [ModelVerifyCore] / [ModelRoles] / [CredentialRedaction]，
 * 再与 `reading` 逐字比——**文案与档位形状本身就是判据的一部分**（换一种说法就是把"没测到"说成"没通"）。
 *
 * 与 session / studio 那两支的差别：那两支按用例 id 在 Kotlin 侧重建输入，这里直接吃金标里的
 * `input` JSON——输入现场只有一处写法（D5-T-369 那一族：把期望抄第二遍就是造第二处真值）。
 *
 * 🔴 已知重复（登记为债，不藏）：`baselineDiff` 是仓内第三份深比（前两份在
 * `SessionParityTest` 与 `StudioLoginParityTest`）。本批不合并——那两支的源文件里有被 ci-probe
 * 逐串钉着的锚点，把两份既有测试同批改成共用 helper 会让"判据改了"与"对账改了"混在同一枚红里
 * （D5-T-385 那课）。收敛排在 CT-1-f（当天只做删除与对账，形状已经想清）。
 */
class ModelVerifyParityTest {

    private val baselineFile = File("src/test/resources/model-verify-baseline/baseline.json")

    /** 与取数器同一枚注入时钟：`at` 与抛错的 elapsed 都按它比。 */
    private val fixedNow = 1_700_000_000_000L

    private fun doc(): JSONObject {
        assertTrue("金标不在场：$baselineFile（先跑 DI_APPLY=1 node android/model-verify-baseline-build.mjs）", baselineFile.isFile)
        return JSONObject(baselineFile.readText(Charsets.UTF_8))
    }

    /* ---------------------------------------------------------------- 输入解码 */

    private fun str(value: Any?): String? = if (value == null || value == JSONObject.NULL) null else value.toString()

    private fun envOf(input: JSONObject): Map<String, String> {
        val env = input.optJSONObject("env") ?: JSONObject()
        val out = LinkedHashMap<String, String>()
        for (key in env.keys()) {
            // 引擎那侧 hasOwnProperty 看的是键在不在；这里也必须"键在而值为空白"与"键不在"分得开。
            out[key] = if (env.isNull(key)) "" else env.getString(key)
        }
        return out
    }

    private fun listReturnOf(step: JSONObject?): ListReturn {
        if (step == null) return ListReturn.Absent
        return when (step.optString("mode")) {
            "absent" -> ListReturn.Absent
            "raised" -> ListReturn.Raised(str(step.opt("kind")), str(step.opt("message")))
            else -> ListReturn.Shaped(
                source = if (step.has("source")) str(step.opt("source")) else null,
                models = step.optJSONArray("models")?.let { arr -> (0 until arr.length()).map { arr.getString(it) } },
                message = if (step.has("message")) str(step.opt("message")) else null,
            )
        }
    }

    private fun callReturnOf(step: JSONObject?): CallReturn {
        if (step == null) return CallReturn.Absent
        return when (step.optString("mode")) {
            "absent" -> CallReturn.Absent
            "raised" -> CallReturn.Raised(str(step.opt("kind")), str(step.opt("message")), step.optLong("elapsedMs", 0L))
            else -> CallReturn.Shaped(
                ok = if (step.isNull("ok")) null else step.getBoolean("ok"),
                kind = if (step.has("kind")) str(step.opt("kind")) else null,
                message = if (step.has("message")) str(step.opt("message")) else null,
                ms = if (step.isNull("ms") || !step.has("ms")) null else step.getLong("ms"),
            )
        }
    }

    private fun transportOf(spec: JSONObject?): ModelVerifyTransport? {
        if (spec == null) return null
        val calls = spec.optJSONObject("calls")
        val defaultCall = spec.optJSONObject("defaultCall")
        return object : ModelVerifyTransport {
            override val hasListModels = spec.optBoolean("hasListModels", false)
            override val hasCallOnce = spec.optBoolean("hasCallOnce", false)
            override val callNote: String? = if (spec.isNull("callNote")) null else str(spec.opt("callNote"))
            override fun listModels(): ListReturn = listReturnOf(spec.optJSONObject("list"))
            override fun callOnce(model: String, prompt: String): CallReturn {
                val step = calls?.optJSONObject(model) ?: defaultCall
                return callReturnOf(step)
            }
        }
    }

    private fun statusOf(obj: JSONObject): ModelRoleStatus = ModelRoleStatus(
        role = obj.optString("role"),
        id = obj.optString("id"),
        env = obj.optString("env"),
        written = obj.optBoolean("written"),
        configured = str(obj.opt("configured")),
        effective = str(obj.opt("effective")),
        source = obj.optString("source"),
        hasConsumer = obj.optBoolean("hasConsumer"),
        consumer = obj.optString("consumer"),
        pending = obj.optString("pending"),
    )

    /* ---------------------------------------------------------------- 读数编码 */

    private fun jsonOf(status: ModelRoleStatus): JSONObject = JSONObject()
        .put("role", status.role).put("id", status.id).put("env", status.env)
        .put("written", status.written).put("configured", status.configured ?: JSONObject.NULL)
        .put("effective", status.effective ?: JSONObject.NULL).put("source", status.source)
        .put("hasConsumer", status.hasConsumer).put("consumer", status.consumer).put("pending", status.pending)

    private fun jsonOf(candidate: ModelCandidate): JSONObject = JSONObject()
        .put("model", candidate.model).put("role", candidate.role).put("source", candidate.source)
        .put("hasConsumer", candidate.hasConsumer).put("pending", candidate.pending)

    private fun jsonOf(result: ModelCandidateResult): JSONObject = JSONObject()
        .put("model", result.model).put("role", result.role).put("source", result.source)
        .put("hasConsumer", result.hasConsumer).put("pending", result.pending)
        .put("outcome", result.outcome).put("ms", result.ms ?: JSONObject.NULL)
        .put("kind", result.kind).put("reason", result.reason)

    private fun jsonOf(normal: ModelListNormal): JSONObject = JSONObject()
        .put("source", normal.source)
        .put("models", JSONArray(normal.models))
        .put("reason", normal.reason)

    private fun jsonOf(run: ModelVerifyRun): JSONObject = JSONObject()
        .put("at", run.at).put("listed", run.listed).put("listedReason", run.listedReason)
        .put("listedCount", run.listedCount)
        .put("candidates", JSONArray(run.candidates.map { jsonOf(it) }))
        .put("skipped", JSONArray(run.skipped.map { JSONObject().put("role", it.role).put("reason", it.reason) }))
        .put("maxCandidates", run.maxCandidates)
        .put("summary", JSONObject().put("tried", run.summary.tried).put("passed", run.summary.passed)
            .put("failed", run.summary.failed).put("unverified", run.summary.unverified))
        .put("note", run.note)

    /** 按 kind 把金标里的输入现场重放进本机实现，交回与 `reading` 同形的读数。 */
    private fun replay(kind: String, input: JSONObject): Any? = when (kind) {
        "normalizeList" -> {
            val raised = if (input.optString("mode") == "raised")
                ListReturn.Raised(str(input.opt("kind")), str(input.opt("message")))
            else null
            jsonOf(if (raised != null) ModelVerifyCore.normalizeList(null, raised)
            else ModelVerifyCore.normalizeList(listReturnOf(input), null))
        }

        "pickCandidates" -> {
            val statuses = ModelRoles.statuses(envOf(input), str(input.opt("channelModel")) ?: "")
            val listed = input.optJSONArray("listedModels")?.let { arr -> (0 until arr.length()).map { arr.getString(it) } }
            JSONArray(ModelVerifyCore.pickCandidates(statuses, listed).map { jsonOf(it) })
        }

        "judgeCandidate" -> {
            // 候选现场在取数器里是固定的一枚（`model-verify-probe-harness.mjs` 的 `cand`）：
            // 那边若改了这枚而这边没跟着改，这条会当场红在第一个字段上——不靠人记。
            val candidate = ModelCandidate("m1", "主", "role", true, "")
            jsonOf(ModelVerifyCore.judgeCandidate(candidate, callReturnOf(input.optJSONObject("verdict"))))
        }

        "skippedRoles" -> {
            val statuses = input.optJSONArray("statuses").let { arr -> (0 until arr.length()).map { statusOf(arr.getJSONObject(it)) } }
            val candidates = input.optJSONArray("candidates")?.let { arr ->
                (0 until arr.length()).map { ModelCandidate(arr.getJSONObject(it).getString("model"), "", "", false, "") }
            } ?: emptyList()
            JSONArray(ModelVerifyCore.skippedRoles(statuses, candidates).map { JSONObject().put("role", it.role).put("reason", it.reason) })
        }

        "verifyAccess" -> {
            val statuses = ModelRoles.statuses(envOf(input), str(input.opt("channelModel")) ?: "")
            jsonOf(
                ModelVerifyCore.verifyAccess(
                    statuses = statuses,
                    transport = transportOf(input.optJSONObject("transport")),
                    blockedNote = str(input.opt("blockedNote")),
                    nowMs = fixedNow,
                ),
            )
        }

        "roles" -> JSONArray(ModelRoles.statuses(envOf(input), str(input.opt("channelModel")) ?: "").map { jsonOf(it) })

        "summary" -> {
            val runObj = if (input.isNull("run")) null else input.optJSONObject("run")
            val run = runObj?.let {
                ModelVerifyRun(
                    at = it.getLong("at"), listed = it.getString("listed"), listedReason = "", listedCount = 0,
                    candidates = emptyList(), skipped = emptyList(),
                    maxCandidates = it.getInt("maxCandidates"),
                    summary = it.optJSONObject("summary").let { s -> ModelVerifySummary(s.getInt("tried"), s.getInt("passed"), s.getInt("failed"), s.getInt("unverified")) },
                    note = "",
                )
            }
            ModelVerifyCore.summaryOf(run)?.let {
                JSONObject().put("at", it.at).put("listed", it.listed).put("tried", it.tried)
                    .put("passed", it.passed).put("failed", it.failed).put("unverified", it.unverified)
                    .put("maxCandidates", it.maxCandidates)
            }
        }

        "redact" -> CredentialRedaction.redact(str(input.opt("textIn")), str(input.opt("keyIn")) ?: "")

        "safeReason" -> {
            val long = str(input.opt("textIn")) ?: ""
            val out = ModelVerifyCore.normalizeList(
                ListReturn.Shaped(source = "failed", models = null, message = long), null,
            )
            JSONObject().put("reason", out.reason).put("length", out.reason.length)
        }

        else -> throw IllegalArgumentException("金标里出现了本机不认的用例种类「$kind」：取数器加了种类，这边必须同步")
    }

    /* ---------------------------------------------------------------- 深比 */

    /** 递归深比（键序无关），交回第一处差的路径；全同返回 null。 */
    private fun baselineDiff(want: Any?, got: Any?, path: String = "$"): String? {
        if (want == got) return null
        if (want is JSONArray && got is JSONArray) {
            if (want.length() != got.length()) return "$path 长度：金标 ${want.length()} 本机 ${got.length()}"
            for (i in 0 until want.length()) {
                val d = baselineDiff(want.opt(i), got.opt(i), "$path[$i]")
                if (d != null) return d
            }
            return null
        }
        if (want is JSONObject && got is JSONObject) {
            val keys = TreeSet<String>().apply {
                want.keys().forEach { add(it) }
                got.keys().forEach { add(it) }
            }
            for (k in keys) {
                if (!want.has(k)) return "$path.$k：金标缺键，本机=${got.opt(k)}"
                if (!got.has(k)) return "$path.$k：本机缺键，金标=${want.opt(k)}"
                val d = baselineDiff(want.opt(k), got.opt(k), "$path.$k")
                if (d != null) return d
            }
            return null
        }
        // JSONObject.NULL 与 null 在 opt() 下是同一枚"没值"，先归一再比，否则两边都没值会被读成差
        val w = if (want == JSONObject.NULL) null else want
        val g = if (got == JSONObject.NULL) null else got
        if (w == g) return null
        if (w is Number && g is Number) return if (w.toDouble() == g.toDouble()) null else "$path：金标=$w 本机=$g"
        return "$path：金标=${w?.toString()} 本机=$g"
    }

    /* ---------------------------------------------------------------- 用例 */

    @Test
    fun `金标本身齐整且种类可重放`() {
        val d = doc()
        val meta = d.getJSONObject("meta")
        assertTrue("金标的 generator 没登记引擎实现", meta.getString("generator").contains("model-verify.js"))
        val cases = d.getJSONArray("cases")
        assertEquals("金标条数与 meta 对不上：有人手改过 cases 却没改分母", meta.getInt("caseCount"), cases.length())
        // 写死的下限是有意的（不随金标自动涨）：金标缩水说明取数用例被删，那必须有人当场看一眼——
        // 推导出来的下限会在删掉十条之后照样绿。
        assertTrue("金标至少 40 条用例，现读 ${cases.length()}（A 目录 / B 候选 / C 判定 / D 跳过 / E 整轮 / F 摘要 / G 脱敏 七组）", cases.length() >= 40)
        val ids = (0 until cases.length()).map { cases.getJSONObject(it).getString("id") }
        assertEquals("金标里有重复 id", ids.size, ids.toSet().size)
        val kinds = (0 until cases.length()).map { cases.getJSONObject(it).getString("kind") }.toSet()
        assertEquals(
            "金标的种类集合变了（加种类要同时加本机重放分支，不许只跑不记）",
            setOf("normalizeList", "pickCandidates", "judgeCandidate", "skippedRoles", "verifyAccess", "roles", "summary", "redact", "safeReason"),
            kinds,
        )
        val groups = (0 until cases.length()).map { cases.getJSONObject(it).getString("group") }.toSet()
        assertEquals("七组都要有用例在场", 7, groups.size)
    }

    @Test
    fun `每条金标都能按同一份输入重放`() {
        val cases = doc().getJSONArray("cases")
        val diffs = mutableListOf<String>()
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val id = c.getString("id")
            val got = try {
                replay(c.getString("kind"), c.getJSONObject("input"))
            } catch (e: Exception) {
                diffs.add("$id：重放抛了「${e.message}」")
                null
            }
            val d = baselineDiff(c.opt("reading"), got)
            if (d != null) diffs.add("$id [${c.getString("kind")}] 漂了 $d")
        }
        assertEquals("与金标不一致：\n${diffs.joinToString("\n")}", 0, diffs.size)
    }

    @Test
    fun `常量时钟与上限三都从核里出来`() {
        // 这两格不许由金标单方面说：金标若被重冻成别的形状，这里也要一致地红一次。
        assertEquals(3, ModelVerifyCore.MAX_CANDIDATES)
        assertEquals("ping", ModelVerifyCore.PING_PROMPT)
        assertEquals("目录", ModelVerifyCore.LIST_LABEL)
        assertEquals(listOf("passed", "failed", "unverified"), ModelVerifyOutcome.SLUGS)
        assertEquals(220, ModelVerifyCore.REASON_LIMIT)
        val statuses = ModelRoles.statuses(mapOf("STEPX_MODEL_PRIMARY" to "m1"), "")
        assertEquals(listOf("主", "看图", "轻量"), statuses.map { it.role })
        assertEquals("role", statuses[0].source)
        assertEquals("none", statuses[1].source)
    }
}
