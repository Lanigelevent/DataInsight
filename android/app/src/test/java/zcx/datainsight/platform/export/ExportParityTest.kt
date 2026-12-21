package zcx.datainsight.platform.export

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream

/**
 * 批 CQ 的对账尺子：Kotlin 侧七种导出必须与**改前（Node 那路）冻结的基准**同形。
 *
 * 比法分两层，理由写在 [ExportBaseline] 那段：文本四种比字节，zip 两种比"入口名单 + 逐格视图"
 * （zip 的字节里有 DOS 时间戳，逐字节比是比一个注定不同的量）。
 */
class ExportParityTest {
    private val fixture: JSONObject by lazy {
        JSONObject(readText("/export-baseline/fixture.json"))
    }
    private val dataset: ExportDataset by lazy {
        val d = fixture.getJSONObject("dataset")
        val columns = d.getJSONArray("columns").let { a -> (0 until a.length()).map { a.getString(it) } }
        val types = d.getJSONArray("columnTypes").let { a -> (0 until a.length()).map { a.getString(it) } }
        val rows = d.getJSONArray("rows").let { a ->
            (0 until a.length()).map { i ->
                val row = a.getJSONArray(i)
                (0 until row.length()).map { j -> row.getString(j) }
            }
        }
        ExportDataset(columns = columns, columnTypes = types, rows = rows, delimiter = d.optString("delimiter", ","))
    }

    private fun readBytes(path: String): ByteArray =
        javaClass.getResourceAsStream(path)?.readBytes()
            ?: throw AssertionError("基准文件不在测试资源里：$path（先把 CQ 步骤 1 冻结的那份放回去）")

    private fun readText(path: String): String = String(readBytes(path), Charsets.UTF_8)

    private fun produce(id: String): ByteArray =
        ReportExports.of(
            id,
            ReportSanitizer.sanitize(
                fixture.getString("title"),
                fixture.getString("markdown"),
                source = SanitizedSource.REPORT,
            ),
            dataset,
        )

    @Test
    fun `文本四种与基准逐字节相等`() {
        val pairs = listOf("md" to "report.md", "html" to "report.html",
            "csv" to "data.csv", "tsv" to "data.tsv", "json" to "data.json")
        for ((id, file) in pairs) {
            val want = readBytes("/export-baseline/$file")
            val got = produce(id)
            assertEquals("$id 的字节与改前那份不同（长度 ${got.size} vs ${want.size}）", want.size, got.size)
            assertTrue("$id 的字节与改前那份不同", want.contentEquals(got))
        }
    }

    @Test
    fun `zip 两种入口名单与逐格视图与基准相等`() {
        for ((id, file) in listOf("docx" to "report.docx", "xlsx" to "report.xlsx")) {
            val wantZip = unzip(readBytes("/export-baseline/$file"))
            val gotZip = unzip(produce(id))
            assertEquals("$id 的入口名单不同", wantZip.keys.toList(), gotZip.keys.toList())
            val cells = JSONObject(readText("/export-baseline/$file.cells.json"))
            val expected = cells.getJSONArray("entries")
            for (i in 0 until expected.length()) {
                val entry = expected.getJSONObject(i)
                val name = entry.getString("name")
                assertEquals("$id · $name 的逐格视图不同", entry.getString("cellView"), cellView(gotZip.getValue(name)))
            }
        }
    }

    @Test
    fun `数字口径与 JS 一致`() {
        assertEquals(88.0, TableText.numberValue("88% ")!!, 0.0)
        assertEquals(1205.5, TableText.numberValue("1,205.5")!!, 0.0)
        assertEquals(16.0, TableText.numberValue("0x10")!!, 0.0)
        assertNull(TableText.numberValue("abc"))
        assertNull(TableText.numberValue(""))
        assertEquals("0", TableText.jsNumber(0.0))
        assertEquals("2710", TableText.jsNumber(2710.0))
        assertEquals("1205.5", TableText.jsNumber(1205.5))
        assertEquals("12000000", TableText.jsNumber(1.2e7))
        assertEquals("0.0001", TableText.jsNumber(0.0001))
        assertEquals("1e-7", TableText.jsNumber(1e-7))
        assertEquals("1e+21", TableText.jsNumber(1e21))
        assertEquals("\"含\\\"引号\\\"\"", TableText.jsonString("含\"引号\""))
        assertEquals("\"a\\nb\"", TableText.jsonString("a\nb"))
    }

    @Test
    fun `写出去的 CSV 再读回来是同一份行与类型`() {
        /* 引擎交回的行是 `datasetToDelimited` 写出来的文本，本机导出器要把它拆回行再做别的格式。
         * 这一格钉的是**写读互逆**：引号、逗号、换行、空单元格四类都在夹具里。 */
        val text = TableText.delimited(dataset, ',')
        val rows = CsvText.parse(text, ',')
        assertEquals(dataset.columns, rows.first())
        assertEquals(dataset.rows, rows.drop(1))
        val columnList = org.json.JSONArray().apply {
            dataset.columns.forEachIndexed { i, name ->
                put(JSONObject().put("name", name).put("type", dataset.columnTypes[i]))
            }
        }
        val rebuilt = DatasetFetch.from(text, columnList)
        assertEquals(dataset.columns, rebuilt?.columns)
        assertEquals(dataset.columnTypes, rebuilt?.columnTypes)
        assertEquals(dataset.rows, rebuilt?.rows)
    }

    private fun unzip(bytes: ByteArray): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                out[entry.name] = String(zip.readBytes(), Charsets.UTF_8)
            }
        }
        return out
    }

    /** 与冻结脚本里的 `cellView` 同一口径：去属性值、折叠标签之间空白。 */
    private fun cellView(xml: String): String = xml
        .replace(Regex("<(/?)([\\w:.-]+)[^>]*>")) { "<${it.groupValues[1]}${it.groupValues[2]}>" }
        .replace(Regex(">\\s+<"), "><")
}
