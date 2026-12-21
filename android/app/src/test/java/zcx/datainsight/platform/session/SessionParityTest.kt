package zcx.datainsight.platform.session

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * 本机会话权威与引擎冻结金标的逐条对账（批 CT-1-c · 照 CT-0b / CT-1-b 那套）。
 *
 * 金标由 `android/session-baseline-build.mjs` 跑引擎 `stepx/lib/session-store.js` 取数冻结；
 * 这里用同一批操作重放，归一后逐字比——文案与回执形状都是判据的一部分。
 *
 * 归一（canon）与取数器同一份口径：id → sess_<id>；createdAt/updatedAt/timestamp → <ts>；
 * freedBytes → <bytes>；临时目录 → <dir>；默认标题里的时刻 → <time>；
 * 损坏原因的前缀（JS 的 JSON 错误措辞不可移植）→ <reason>。
 */
class SessionParityTest {

    private val baselineFile = File("src/test/resources/session-baseline/baseline.json")
    private lateinit var root: File
    private lateinit var sessionsDir: File
    private var clock = 1_760_000_000_000L

    @Before
    fun setUp() {
        root = kotlin.io.path.createTempDirectory("di-session-parity-").toFile()
        sessionsDir = File(root, "sessions")
        clock = 1_760_000_000_000L
    }

    @After
    fun tearDown() {
        root.deleteRecursively()
    }

    private fun repo(max: Int = 50): SessionRepository =
        SessionRepository(dir = sessionsDir, legacyDir = null, maxEntries = max, now = { clock += 2; clock })

    private fun call(block: () -> Any?): JSONObject = try {
        block()
        JSONObject().put("ok", true)
    } catch (e: Exception) {
        JSONObject().put("ok", false).put("error", e.message)
    }

    private fun sessionOf(value: JSONObject?): Any? = value?.let { JSONObject(it.toString()) }

    /* ---------------------------------------------------------------- 用例重放 */

    private fun runCase(id: String): JSONObject {
        root.listFiles()?.forEach { it.deleteRecursively() }
        val r = repo()
        return JSONObject().put("reading", canon(readingOf(id, r)))
    }

    private fun readingOf(id: String, r: SessionRepository): Any? = when (id) {
        "create-default" -> {
            val created = r.create("a1", "d1", null, null)
            JSONObject().put("created", sessionOf(created)).put("status", r.status())
        }
        "create-goal" -> JSONObject().put("created", sessionOf(r.create("a1", "d1", null, "看看销售趋势")))
        "create-blank-title" -> JSONObject().put("title", r.create("a1", "d1", "  ", null).optString("title"))
        "create-missing-agent" -> call { r.create("", "d1", null, null) }
        "create-missing-dataset" -> call { r.create("a1", "", null, null) }
        "add-user-message" -> {
            val created = r.create("a1", "d1", null, null)
            val message = r.addMessage(created.optString("id"), "user", "再加一句", null)
            JSONObject().put("message", sessionOf(message)).put("session", sessionOf(r.get(created.optString("id"))))
        }
        "add-tool-calls" -> {
            val created = r.create("a1", "d1", null, null)
            val calls = JSONArray().put(JSONObject().put("method", "m1").put("ok", true))
            val message = r.addMessage(created.optString("id"), "assistant", "算完了", calls)
            JSONObject().put("message", sessionOf(message))
                .put("toolCalls", r.get(created.optString("id"))?.optJSONArray("toolCalls"))
        }
        "add-empty-tool-calls" -> {
            val created = r.create("a1", "d1", null, null)
            val message = r.addMessage(created.optString("id"), "assistant", "空表", JSONArray())
            JSONObject().put("message", sessionOf(message))
                .put("toolCalls", r.get(created.optString("id"))?.optJSONArray("toolCalls"))
        }
        "add-bad-role" -> {
            val created = r.create("a1", "d1", null, null)
            call { r.addMessage(created.optString("id"), "robot", "x", null) }
        }
        "add-missing-session" -> call { r.addMessage("sess_aaaaaaaaaaaa", "user", "x", null) }
        "set-report" -> {
            val created = r.create("a1", "d1", null, null)
            r.setReport(created.optString("id"), "rep_1")
            JSONObject().put("session", sessionOf(r.get(created.optString("id"))))
        }
        "set-report-missing" -> call { r.setReport("sess_aaaaaaaaaaaa", "rep_1") }
        "rename-trim" -> {
            val created = r.create("a1", "d1", null, null)
            r.rename(created.optString("id"), "  新标题  ")
            JSONObject().put("session", sessionOf(r.get(created.optString("id"))))
        }
        "rename-empty" -> {
            val created = r.create("a1", "d1", null, null)
            call { r.rename(created.optString("id"), "   ") }
        }
        "rename-missing" -> call { r.rename("sess_aaaaaaaaaaaa", "新") }
        "archive-and-list" -> {
            val a = r.create("a1", "d1", "A", null)
            r.create("a1", "d1", "B", null)
            r.archive(a.optString("id"), true)
            JSONObject().put("active", r.list(false))
                .put("all", r.list(true))
                .put("archivedFlag", r.get(a.optString("id"))?.optBoolean("archived"))
        }
        "unarchive" -> {
            val a = r.create("a1", "d1", "A", null)
            r.archive(a.optString("id"), true)
            r.archive(a.optString("id"), false)
            JSONObject().put("active", r.list(false))
        }
        "list-order" -> {
            val a = r.create("a1", "d1", "A", null)
            r.create("a1", "d1", "B", null)
            r.create("a1", "d1", "C", null)
            r.addMessage(a.optString("id"), "user", "touch", null)
            val order = JSONArray()
            val ids = JSONArray()
            val listed = r.list(false)
            for (i in 0 until listed.length()) {
                order.put(listed.optJSONObject(i)?.optString("title"))
                ids.put(listed.optJSONObject(i)?.optString("id"))
            }
            JSONObject().put("order", order).put("ids", ids)
        }
        "get-missing" -> JSONObject().put("got", r.get("sess_aaaaaaaaaaaa") ?: JSONObject.NULL)
        "corrupt-isolated" -> {
            sessionsDir.mkdirs()
            File(sessionsDir, "sess_bbbbbbbbbbbb.json").writeText("{这个不是 JSON")
            JSONObject().put("got", call { r.get("sess_bbbbbbbbbbbb") })
                .put("list", r.list(false))
                .put("status", r.status())
        }
        "remove-readable" -> {
            val created = r.create("a1", "d1", null, null)
            val removed = r.remove(created.optString("id"))
            JSONObject().put("removed", sessionOf(removed))
                .put("list", r.list(false))
                .put("fileGone", !File(sessionsDir, created.optString("id") + ".json").exists())
        }
        "remove-again" -> JSONObject().put("removed", sessionOf(r.remove("sess_cccccccccccc")))
        "remove-bad-id" -> JSONObject().put("removed", sessionOf(r.remove("xyz")))
        "remove-unreadable" -> {
            sessionsDir.mkdirs()
            File(sessionsDir, "sess_dddddddddddd.json").writeText("{坏文件")
            JSONObject().put("removed", sessionOf(r.remove("sess_dddddddddddd")))
        }
        "evict-over-max" -> {
            val r2 = repo(max = 2)
            val a = r2.create("a1", "d1", "A", null)
            r2.create("a1", "d1", "B", null)
            r2.create("a1", "d1", "C", null)
            val titles = JSONArray()
            val all = r2.list(true)
            for (i in 0 until all.length()) titles.put(all.optJSONObject(i)?.optString("title"))
            JSONObject().put("titles", titles).put("aGone", r2.get(a.optString("id")) == null)
        }
        "evict-keeps-archived" -> {
            val r2 = repo(max = 2)
            val a = r2.create("a1", "d1", "A", null)
            r2.create("a1", "d1", "B", null)
            r2.archive(a.optString("id"), true)
            r2.create("a1", "d1", "C", null)
            val titles = JSONArray()
            val all = r2.list(true)
            for (i in 0 until all.length()) titles.put(all.optJSONObject(i)?.optString("title"))
            JSONObject().put("all", titles).put("aStillThere", r2.get(a.optString("id")) != null)
        }
        else -> error("金标里的用例「$id」没有分派：加了用例要同步这里，不许静默跳过")
    }

    /* ---------------------------------------------------------------- 归一与比对 */

    private fun canon(value: Any?, key: String = ""): Any? = when {
        value is Number -> when (key) {
            "createdAt", "updatedAt", "timestamp" -> "<ts>"
            "freedBytes" -> "<bytes>"
            else -> value.toLong()
        }
        value is String -> {
            var out = value.replace(sessionsDir.absolutePath, "<dir>")
            out = out.replace(Regex("sess_[0-9a-f]{12}"), "sess_<id>")
            if (Regex("^分析会话 \\d{4}/\\d{1,2}/\\d{1,2} \\d{1,2}:\\d{2}:\\d{2}$").matches(out)) out = "分析会话 <time>"
            if (out.contains("（文件 ")) out = out.replace(Regex("^.*（文件 "), "<reason>（文件 ")
            out
        }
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

    private fun firstDiff(want: Any?, got: Any?, path: String = "$"): String? {
        if (want == null && got == null) return null
        if (want is Number && got is Number) {
            return if (want.toDouble() == got.toDouble()) null else "$path：金标=$want 现跑=$got"
        }
        if (want is JSONObject && got is JSONObject) {
            val keys = (want.keys().asSequence() + got.keys().asSequence()).toSortedSet()
            for (k in keys) {
                if (!want.has(k)) return "$path.$k：金标缺键，现跑=${got.get(k)}"
                if (!got.has(k)) return "$path.$k：金标=${want.get(k)}，现跑缺键"
                firstDiff(want.get(k), got.get(k), "$path.$k")?.let { return it }
            }
            return null
        }
        if (want is JSONArray && got is JSONArray) {
            if (want.length() != got.length()) return "$path：数组长度 金标=${want.length()} 现跑=${got.length()}"
            for (i in 0 until want.length()) {
                firstDiff(want.get(i), got.get(i), "$path[$i]")?.let { return it }
            }
            return null
        }
        return if (want == got) null else "$path：金标=$want 现跑=$got"
    }

    /* ---------------------------------------------------------------- 判据 */

    private fun baseline(): JSONObject {
        assertTrue("金标不在场：$baselineFile（先跑 DI_APPLY=1 node android/session-baseline-build.mjs）", baselineFile.isFile)
        return JSONObject(baselineFile.readText(Charsets.UTF_8))
    }

    @Test
    fun `金标与分派两侧对齐且出处登记在册`() {
        val doc = baseline()
        assertTrue("金标的 generator 没登记引擎实现", doc.getJSONObject("meta").getString("generator").contains("session-store.js"))
        val cases = doc.getJSONArray("cases")
        assertTrue("金标至少覆盖 24 条用例，现读 ${cases.length()}", cases.length() >= 24)
        val ids = (0 until cases.length()).map { cases.getJSONObject(it).getString("id") }
        assertEquals("金标里有重复 id", ids.size, ids.toSet().size)
        assertEquals("金标用例与分派清单不是同一批", KNOWN_IDS.toSet(), ids.toSet())
        assertTrue("未知用例必须报错", runCatching { runCase("no-such-case") }.isFailure)
    }

    @Test
    fun `逐条对账：本机六件与引擎冻结金标逐字一致`() {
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
            firstDiff(canon(case.get("reading")), canon(got.opt("reading")))?.let { diffs.add("$id 漂了 $it") }
        }
        assertEquals("与金标不一致：\n${diffs.joinToString("\n")}", 0, diffs.size)
    }

    companion object {
        val KNOWN_IDS = listOf(
            "create-default", "create-goal", "create-blank-title", "create-missing-agent", "create-missing-dataset",
            "add-user-message", "add-tool-calls", "add-empty-tool-calls", "add-bad-role", "add-missing-session",
            "set-report", "set-report-missing", "rename-trim", "rename-empty", "rename-missing",
            "archive-and-list", "unarchive", "list-order", "get-missing", "corrupt-isolated",
            "remove-readable", "remove-again", "remove-bad-id", "remove-unreadable", "evict-over-max",
            "evict-keeps-archived",
        )
    }
}
