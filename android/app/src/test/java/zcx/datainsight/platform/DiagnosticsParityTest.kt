package zcx.datainsight.platform

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 本机诊断包件与引擎冻结金标的逐条对账（批 CT-1-e · 照 CT-1-b/c 与自证那一格的形状）。
 *
 * 金标由 `android/diagnostics-baseline-build.mjs` 跑引擎 `stepx/lib/diagnostics.js` 现算取数冻结；
 * 这里按 `kind` 把**同一份输入现场**喂给 [DiagnosticsRedaction] / [DiagnosticsBundle]，再与 reading 逐字比。
 *
 * 覆盖面边界（与金标 meta 里那几条一致，不在这儿偷偷扩大声称）：
 * 只比纯件——脱敏 / 凭据判定（只比 secrets 列表）/ 截断 / zip 字节 / 非法条目名抛什么。
 * `buildBundle` 与 `exportDiagnostics` 读盘读 process 读 logcat，不进金标；
 * 组装算法由 [DiagnosticsBundleTest] 用合成材料逐条问。
 */
class DiagnosticsParityTest {

    private val baselineFile = File("src/test/resources/diagnostics-baseline/baseline.json")

    private fun doc(): JSONObject {
        assertTrue("金标不在场：$baselineFile（先跑 DI_APPLY=1 node android/diagnostics-baseline-build.mjs）", baselineFile.isFile)
        return JSONObject(baselineFile.readText(Charsets.UTF_8))
    }

    private fun str(value: Any?): String? = if (value == null || value == JSONObject.NULL) null else value.toString()

    private fun strings(arr: JSONArray?): List<String> =
        if (arr == null) emptyList() else (0 until arr.length()).map { arr.getString(it) }

    private fun hex(data: ByteArray): String = data.joinToString("") { "%02x".format(it) }

    /** 按 kind 重放：输入来自金标，读数由本机件现算。 */
    private fun replay(kind: String, input: JSONObject): Any? = when (kind) {
        "redactText" -> DiagnosticsRedaction.redactText(str(input.opt("text")), strings(input.optJSONArray("secrets")))

        "collectSecrets" -> JSONObject().put(
            "secrets",
            JSONArray(DiagnosticsRedaction.collectSecrets(strings(input.optJSONArray("candidates")))),
        )

        "capText" -> {
            val capped = DiagnosticsBundle.capText(str(input.opt("text")), input.getInt("maxBytes"))
            JSONObject().put("text", capped.text).put("truncated", capped.truncated)
        }

        "makeZip" -> {
            val entries = input.getJSONArray("entries").let { arr ->
                (0 until arr.length()).map {
                    val e = arr.getJSONObject(it)
                    BundleEntry(e.getString("name"), e.getString("text").toByteArray(Charsets.UTF_8))
                }
            }
            JSONObject().put("hex", hex(DiagnosticsBundle.makeZip(entries)))
        }

        "makeZipThrows" -> {
            val name = input.getString("name")
            val threw = try {
                DiagnosticsBundle.makeZip(listOf(BundleEntry(name, "x".toByteArray(Charsets.UTF_8))))
                ""
            } catch (e: IllegalArgumentException) {
                e.message ?: ""
            }
            JSONObject().put("threw", threw)
        }

        else -> throw IllegalArgumentException("金标里出现了本机不认的用例种类「$kind」：取数器加了种类，这边必须同步")
    }

    /** 递归深比（键序无关），交回第一处差的路径。 */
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
            val keys = java.util.TreeSet<String>().apply {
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
        val w = if (want == JSONObject.NULL) null else want
        val g = if (got == JSONObject.NULL) null else got
        if (w == g) return null
        if (w is Number && g is Number) return if (w.toDouble() == g.toDouble()) null else "$path：金标=$w 本机=$g"
        return "$path：金标=${w?.toString()} 本机=$g"
    }

    @Test
    fun `金标本身齐整且种类可重放`() {
        val d = doc()
        val meta = d.getJSONObject("meta")
        assertTrue("金标的 generator 没登记引擎实现", meta.getString("generator").contains("diagnostics.js"))
        val cases = d.getJSONArray("cases")
        assertEquals("金标条数与 meta 对不上：有人手改过 cases 却没改分母", meta.getInt("caseCount"), cases.length())
        // 写死的下限是有意的：金标缩水说明取数用例被删，那必须有人当场看一眼。
        assertTrue("金标至少 30 条用例，现读 ${cases.length()}", cases.length() >= 30)
        val ids = (0 until cases.length()).map { cases.getJSONObject(it).getString("id") }
        assertEquals("金标里有重复 id", ids.size, ids.toSet().size)
        val kinds = (0 until cases.length()).map { cases.getJSONObject(it).getString("kind") }.toSet()
        assertEquals(
            "金标的种类集合变了（加种类要同时加本机重放分支）",
            setOf("redactText", "collectSecrets", "capText", "makeZip", "makeZipThrows"),
            kinds,
        )
        val groups = (0 until cases.length()).map { cases.getJSONObject(it).getString("group") }.toSet()
        assertEquals("四组都要有用例在场", 4, groups.size)
        assertTrue("覆盖面边界要写进金标 meta（不许把声称范围悄悄扩大）", meta.getJSONArray("coverageLimits").length() >= 3)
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
}
