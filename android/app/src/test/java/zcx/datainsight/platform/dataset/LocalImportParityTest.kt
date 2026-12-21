package zcx.datainsight.platform.dataset

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 本机解析与引擎解析的逐格对账（批 CT-0b · 照批 CQ 那套冻结基准的做法）。
 *
 * 基准不是手写的期望值：它由 `stepx/lib/table-formats.js:parseTableFile` 在**同一批夹具字节**上
 * 跑出来冻结（`android/build/ct0b-freeze-baseline.cjs`），夹具的 sha 一起钉进基准。
 * 所以这把尺子量的是"换解析器之后用户拿到的表有没有变"，不是"我以为它该长什么样"。
 *
 * 逐格比而不比摘要：一处错位要能说出是第几行第几列，摘要只会给一句"不一样"。
 * 覆盖面两侧各数一遍：夹具目录里每一份都得在基准里，基准里每一份都得有夹具——
 * 只查一侧就会漏（新增夹具忘了重冻、或基准里留着一份已删的夹具）。
 */
class LocalImportParityTest {

    private val baselineFile = File("src/test/resources/import-baseline/baseline.json")
    private val fixtureDir = File("src/test/resources/import-fixture")

    private fun baseline(): JSONObject {
        assertTrue("基准不在场：$baselineFile（先跑 android/build/ct0b-freeze-baseline.cjs）", baselineFile.isFile)
        return JSONObject(baselineFile.readText(Charsets.UTF_8))
    }

    private fun strings(array: JSONArray): List<String> = (0 until array.length()).map { array.getString(it) }

    private fun rowsOf(array: JSONArray): List<List<String>> =
        (0 until array.length()).map { i -> strings(array.getJSONArray(i)) }

    /** 与冻结脚本同一口径：对**原始字节**取 SHA-256（夹具改过一个字节就该红，而不是改文本）。 */
    private fun sha(bytes: ByteArray): String = java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it) }

    @Test
    fun `夹具与基准两侧对齐且字节没漂`() {
        val files = baseline().getJSONObject("files")
        val inBaseline = files.keys().asSequence().toSet()
        val onDisk = fixtureDir.list()?.toSet() ?: emptySet()
        val missing = (onDisk - inBaseline).sorted()
        val absent = (inBaseline - onDisk).sorted()
        assertEquals("夹具目录里有这些份没进基准（忘了重冻 ⇒ 它们今天没人对账）：${missing.joinToString(",")}", emptyList<String>(), missing)
        assertEquals("基准里留着这些份但夹具不在了（该重冻而不是留着当旧账）：${absent.joinToString(",")}", emptyList<String>(), absent)
        assertTrue("基准至少覆盖 29 份夹具（常见八档 + 分歧形状 + 五条拒答 + 两份 CQ 真件），现读 ${inBaseline.size}", inBaseline.size >= 29)
        for (name in inBaseline) {
            assertEquals(
                "$name 的夹具字节与冻结时不一致（夹具被改过 ⇒ 重冻基准，不许改期望值迁就）",
                files.getJSONObject(name).getString("fixtureSha256"),
                sha(File(fixtureDir, name).readBytes()),
            )
        }
    }

    @Test
    fun `逐格对账：列名、每一格文本与格式标签都对得上冻结基准`() {
        val files = baseline().getJSONObject("files")
        val diffs = mutableListOf<String>()
        for (name in files.keys().asSequence().toList().sorted()) {
            val expect = files.getJSONObject(name)
            val bytes = File(fixtureDir, name).readBytes()
            val parsed = runCatching { LocalTableImport.parse(name, bytes) }
            if (expect.has("error")) {
                if (parsed.isSuccess) diffs.add("$name：基准说引擎拒解（${expect.getString("error")}），本机却解出来了")
                continue
            }
            if (parsed.isFailure) {
                diffs.add("$name：本机解析抛了「${parsed.exceptionOrNull()?.message}」而基准是可解的")
                continue
            }
            val table = parsed.getOrThrow()
            val wantColumns = strings(expect.getJSONArray("columns"))
            val wantRows = rowsOf(expect.getJSONArray("rows"))
            if (table.columns != wantColumns) {
                diffs.add("$name：列名不同 期望 ${wantColumns.joinToString("|")} 实得 ${table.columns.joinToString("|")}")
            }
            if (table.rows.size != wantRows.size) {
                diffs.add("$name：行数 期望 ${wantRows.size} 实得 ${table.rows.size}")
                continue
            }
            for (r in wantRows.indices) {
                val want = wantRows[r]
                val have = table.rows[r]
                if (want != have) {
                    val col = (0 until maxOf(want.size, have.size))
                        .firstOrNull { want.getOrElse(it) { "" } != have.getOrElse(it) { "" } } ?: 0
                    diffs.add("$name：第 ${r + 1} 行第 ${col + 1} 列 期望「${want.getOrElse(col) { "" }}」实得「${have.getOrElse(col) { "" }}」")
                }
            }
            if (expect.getString("format") != table.format) {
                diffs.add("$name：格式标签 期望 ${expect.getString("format")} 实得 ${table.format}")
            }
            // 解码名也逐格比：GBK 的 CSV 按 UTF-8 硬解会得到一串替换字符，然后"导入成功"——
            // 那一串字符不会让任何一条断言变红，除非有人比的是解码出来的字段本身。
            val wantEncoding = expect.opt("encoding").let { if (it == null || it == JSONObject.NULL) null else it.toString() }
            if (wantEncoding != table.encoding) {
                diffs.add("$name：解码名 期望 ${wantEncoding ?: "null"} 实得 ${table.encoding ?: "null"}")
            }
            val wantNotes = strings(expect.getJSONArray("notes"))
            if (wantNotes != table.notes) {
                diffs.add("$name：告警清单 期望 ${wantNotes.joinToString("；")} 实得 ${table.notes.joinToString("；")}")
            }
        }
        assertEquals("本机解析与引擎冻结基准的逐格差异：\n" + diffs.joinToString("\n"), emptyList<String>(), diffs)
    }

    @Test
    fun `告警这一路真的被基准覆盖到：四类形状各有一条在场`() {
        val files = baseline().getJSONObject("files")
        // 拒答那几条没有 notes 字段：以"有没有 error"分档，不许拿 getJSONArray 撞异常当作"没有告警"
        val parsed = files.keys().asSequence().toList().filterNot { files.getJSONObject(it).has("error") }
        val missingNotes = parsed.filterNot { files.getJSONObject(it).has("notes") }
        assertTrue("这些可解的基准条目没有 notes 字段（逐格比不到告警）：${missingNotes.joinToString(",")}", missingNotes.isEmpty())
        val withNotes = parsed.filter { files.getJSONObject(it).getJSONArray("notes").length() > 0 }
        val shown = if (withNotes.isEmpty()) "(无)" else withNotes.joinToString(",")
        assertTrue("基准里带告警的只有 $shown（应至少四份：包裹字段、rowspan、简单值数组、非 UTF-8 解码）", withNotes.size >= 4)
        for (name in listOf("wrapped.json", "spanned.html", "simple.json", "gb18030.csv", "utf16le.csv")) {
            assertTrue("$name 应当是一条带告警的基准（这一路的形状没了就等于没人量）", withNotes.contains(name))
        }
    }

    @Test
    fun `行上限那一刀按引擎的位置落：csv 截到一万行并记 note，json 一档不截`() {
        // 读数出处（node 现跑 stepx/lib/table-formats.js 的 parseTableFile，抄在 D4 批 CT-0b ③）：
        //   10002 行的 csv ⇒ 表体 10000 行、truncated=true、note「源表共 10002 行，按上限只导入前 10000 行」
        //   10002 个对象的 json ⇒ 表体原样 10002 行、无 note
        // 这一对是同一把刀的两面：只截 csv 那一面（或都不截）都会让某一档静默改变用户拿到的行数。
        val rows = (0 until 10002).joinToString("\r\n") { "A,$it" }
        val csv = LocalTableImport.parse("many.csv", ("门店,序号\r\n$rows\r\n").toByteArray(Charsets.UTF_8))
        assertEquals("csv 应截到一万行", 10000, csv.rows.size)
        assertEquals(listOf("源表共 10002 行，按上限只导入前 10000 行"), csv.notes)
        val jsonBody = (0 until 10002).joinToString(",", "[", "]") { """{"a":$it}""" }
        val json = LocalTableImport.parse("many.json", jsonBody.toByteArray(Charsets.UTF_8))
        assertEquals("json 那一档引擎不截，本机也不能截：截了就是替用户少带两千行", 10002, json.rows.size)
        assertTrue("json 不该出现行上限告警（引擎那档没有这一刀）", json.notes.isEmpty())
    }

    @Test
    fun `空文件与 PDF 都抛人话不静默给空表`() {
        val empty = runCatching { LocalTableImport.parse("data.csv", ByteArray(0)) }
        assertTrue("空文件必须抛", empty.isFailure)
        assertTrue(empty.exceptionOrNull()!!.message!!.contains("空的"))
        val pdf = runCatching { LocalTableImport.parse("scan.pdf", "%PDF-1.7 假字节".toByteArray()) }
        assertTrue("PDF 必须抛而不是硬解", pdf.isFailure)
        assertTrue(pdf.exceptionOrNull()!!.message!!.contains("PDF") || pdf.exceptionOrNull()!!.message!!.contains("pdf"))
    }

    /** 差异账里本机侧的读数：形状与账里 `engine` 那条同一个口径（键序不参与比较）。 */
    private fun readingOf(name: String, bytes: ByteArray): JSONObject {
        val o = JSONObject()
        return try {
            val t = LocalTableImport.parse(name, bytes)
            o.put("format", t.format).put("columns", JSONArray(t.columns))
                .put("rows", JSONArray(t.rows.map { JSONArray(it) })).put("notes", JSONArray(t.notes))
        } catch (e: Exception) {
            o.put("error", e.message ?: e.toString())
        }
    }

    /** 只比 error 与这四个字段：truncated / totalRows / encoding 本机不产，不参与，免得拿缺件当差异。 */
    private fun canonical(o: JSONObject): String {
        val err = o.optString("error")
        if (err.isNotEmpty()) return "error=[$err]"
        val cols = strings(o.optJSONArray("columns") ?: JSONArray()).joinToString("|")
        val rowsArray = o.optJSONArray("rows") ?: JSONArray()
        val rows = (0 until rowsArray.length()).joinToString(";") { i -> strings(rowsArray.getJSONArray(i)).joinToString("|") }
        val notes = strings(o.optJSONArray("notes") ?: JSONArray()).joinToString("|")
        return "format=${o.optString("format")} cols=[$cols] rows=[$rows] notes=[$notes]"
    }

    private fun baselineNames(): Set<String> = baseline().getJSONObject("files").keys().asSequence().toSet()

    /**
     * 已知差异账（批 CT-0b 收尾追加）：逐条核对"本机今天确实还是那个差"。
     *
     * 这本账的存在理由：那五份夹具两侧对不上，而且都不是本机解析层能修的——ragged.xlsx 的宽度信息在
     * `vendor/stragent` 的暂抄件里就被裁掉，JSON 的宽松度住在 org.json。把它们塞进逐格基准会让本批
     * 当场变红，而红的不是这一刀的原因；直接忽略就是明知有差却当没看见。所以逐条钉住"仍然不等"：
     * 关掉某条差异的那一批必须把它从差异账挪进逐格基准，否则这条红。
     */
    @Test
    fun `已知差异账逐条仍然不等，量过的不许悄悄长大也不许冒领已对齐`() {
        val ledgerFile = File("src/test/resources/import-baseline/divergences.json")
        assertTrue("已知差异账不在场：$ledgerFile（先跑 android/build/ct0b-divergence-build.cjs）", ledgerFile.isFile)
        val dir = File("src/test/resources/import-divergence")
        assertTrue("差异夹具不在场：$dir", dir.isDirectory)
        val files = JSONObject(ledgerFile.readText(Charsets.UTF_8)).getJSONObject("files")
        val inLedger = files.keys().asSequence().toSet()
        val onDisk = dir.list()?.toSet() ?: emptySet()
        assertEquals("夹具目录里有这些份没进差异账：${(onDisk - inLedger).sorted().joinToString(",")}", emptyList<String>(), (onDisk - inLedger).sorted())
        assertEquals("差异账里留着这些份但夹具不在了：${(inLedger - onDisk).sorted().joinToString(",")}", emptyList<String>(), (inLedger - onDisk).sorted())
        val both = (inLedger intersect baselineNames()).sorted()
        assertEquals("同一份夹具不可能既在逐格基准又在差异账：${both.joinToString(",")}", emptyList<String>(), both)

        val unfilled = mutableListOf<String>()
        val wrong = mutableListOf<String>()
        for (name in inLedger.toList().sorted()) {
            val entry = files.getJSONObject(name)
            val bytes = File(dir, name).readBytes()
            assertEquals("$name 的夹具字节与登记时不一致（改过夹具要重取两侧读数，不许改期望迁就）", entry.getString("fixtureSha256"), sha(bytes))
            assertTrue("$name 缺 differenceLayer 或 closesIn：已知差异没有归属就会变成永久豁免",
                entry.optString("differenceLayer").isNotBlank() && entry.optString("closesIn").isNotBlank())
            val have = readingOf(name, bytes)
            if (entry.isNull("localReading")) {
                unfilled.add("\"$name\": $have")
                continue
            }
            val now = canonical(have)
            if (canonical(entry.getJSONObject("localReading")) != now) wrong.add("$name：账里登记 ${canonical(entry.getJSONObject("localReading"))}，本机现在 $now")
            if (canonical(entry.getJSONObject("engine")) == now) wrong.add("$name：本机读数已与引擎相同 ⇒ 该从差异账挪进逐格基准")
        }
        assertTrue("本机侧读数还没登记（未知 ≠ 已核对）。把下面每条原样填进 divergences.json 的 localReading：\n" +
            unfilled.joinToString("\n"), unfilled.isEmpty())
        assertTrue("差异账与现读对不上：\n" + wrong.joinToString("\n"), wrong.isEmpty())
    }
}
