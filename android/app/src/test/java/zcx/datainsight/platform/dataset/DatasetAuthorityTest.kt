package zcx.datainsight.platform.dataset

import com.stragent.core.dataset.datasetFromParsed
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * 数据权威换面（批 CT-0a）的纯映射层。
 * 钉的四件事：摘要字段不许在换算里丢或造 · 筛选与引擎 nameContains 同口径 ·
 * CSV 往返必须自证一致 · 来源标注"迁移件读原件、原生件说 csv"，读不到不造值。
 */
class DatasetAuthorityTest {

    @get:Rule
    val tmp = TemporaryFolder()

    private fun entry(id: String = "ds_0123456789ab", name: String = "门店销售", at: Long = 42L) =
        DatasetEntry(id, name, at, rows = 2, columns = 2)

    @Test
    fun `摘要逐字段换算，来源标注原样带出`() {
        val summary = DatasetAuthority.summary(entry(), DatasetSource("xlsx", "销售.xlsx"))
        assertEquals("ds_0123456789ab", summary.datasetId)
        assertEquals("门店销售", summary.name)
        assertEquals(2, summary.rows)
        assertEquals(2, summary.columns)
        assertEquals(42L, summary.importedAt)
        assertTrue(summary.hasTime)
        assertEquals("xlsx", summary.format)
        assertEquals("销售.xlsx", summary.sourceName)
    }

    @Test
    fun `没有来源标注就留空，导入时刻为零就是没有时间`() {
        val summary = DatasetAuthority.summary(entry(at = 0L), null)
        assertEquals("", summary.format)
        assertEquals("", summary.sourceName)
        assertTrue("importedAt=0 是占位不是测量", !summary.hasTime)
    }

    @Test
    fun `筛选不区分大小写且先 trim，空查询交回全量`() {
        val entries = listOf(entry(name = "华东门店"), entry(id = "ds_ffffffffffff", name = "North Store"))
        assertEquals(1, DatasetAuthority.filter(entries, "north").size)
        assertEquals(1, DatasetAuthority.filter(entries, "  华东  ").size)
        assertEquals(2, DatasetAuthority.filter(entries, "   ").size)
        assertEquals(0, DatasetAuthority.filter(entries, "西南").size)
    }

    @Test
    fun `CSV 往返自证一致，列名清单与数据集同源`() {
        val parsed = StrictDatasetCsv.parse("门店,金额\nA店,1\nB店,2\n")
        val dataset = datasetFromParsed("门店销售", 42L, parsed)
        val csv = DatasetAuthority.csvOf(dataset)
        val back = StrictDatasetCsv.parse(csv)
        assertEquals(dataset.columns, back.columns)
        assertEquals(dataset.rows, back.rows)
        val expectedColumns = JSONArray().apply {
            dataset.columns.forEachIndexed { index, name ->
                put(JSONObject().put("name", name).put("type", dataset.columnTypes[index].name.lowercase()))
            }
        }
        assertEquals(expectedColumns.toString(), DatasetAuthority.columnList(dataset).toString())
    }

    @Test
    fun `原生导入的来源标注如实说 csv，不冒充源文件`() {
        val dir = tmp.newFolder("sandbox")
        val sandbox = DatasetSandbox(dir)
        val result = sandbox.import("粘贴的表", "门店,金额\nA店,1\n", 42L)
        assertTrue(result is ImportResult.Ok)
        val id = (result as ImportResult.Ok).entry.id
        assertEquals(DatasetSource("csv", ""), sandbox.sourceOf(id))
        assertNull("不存在的编号交 null，不造一个空标注", sandbox.sourceOf("ds_000000000000"))
    }

    @Test
    fun `原生导入按源文件名扩展名说格式，粘贴表格才回退 csv`() {
        val sandbox = DatasetSandbox(tmp.newFolder("sandbox"))
        val docx = sandbox.import("季报.docx", "门店,金额\nA店,1\n", 42L) as ImportResult.Ok
        assertEquals("docx", sandbox.sourceOf(docx.entry.id)?.format)
        val pasted = sandbox.import("粘贴的表", "门店,金额\nB店,2\n", 43L) as ImportResult.Ok
        assertEquals("csv", sandbox.sourceOf(pasted.entry.id)?.format)
    }

    @Test
    fun `正文摘要的字数与阅读页同尺：内容字数而不是原文长度`() {
        val sandbox = DatasetSandbox(tmp.newFolder("sandbox"))
        val prose = "门店销售在本季度回升。\n\n东城店贡献最大，西城店持平。"
        val ok = sandbox.importProse("季报.txt", prose, 42L) as ImportResult.Ok
        val source = sandbox.sourceOf(ok.entry.id)
        val expected = zcx.datainsight.platform.text.ProseSegments.content(prose).totalChars
        val summary = DatasetAuthority.summary(sandbox.list().first { it.id == ok.entry.id }, source)
        assertEquals(expected, summary.proseChars)
        assertTrue("段间分隔符不计入卡片字数", expected < prose.length)
    }

    @Test
    fun `迁移件的来源标注从保全原件里读，格式与文件名都不丢`() {
        val nodeDir = tmp.newFolder("node")
        val sandboxDir = tmp.newFolder("sandbox")
        val id = "ds_0123456789ab"
        val raw = JSONObject()
            .put("name", "旧引擎的表").put("importedAt", 7L)
            .put("columns", JSONArray(listOf("门店", "金额")))
            .put("rows", JSONArray().put(JSONArray(listOf("A店", 1))))
            .put("source", JSONObject().put("format", "xlsx").put("file", "旧表.xlsx"))
            .toString()
        File(nodeDir, "$id.json").writeText(raw)
        val sandbox = DatasetSandbox(sandboxDir)
        val report = NodeDatasetMigration.migrate(nodeDir, sandbox, sandboxDir)
        assertEquals(listOf(id), report.migrated)
        assertTrue(report.failed.isEmpty())
        assertEquals(DatasetSource("xlsx", "旧表.xlsx"), sandbox.sourceOf(id))
        val summary = DatasetAuthority.summary(sandbox.list().first(), sandbox.sourceOf(id))
        assertEquals("xlsx", summary.format)
        assertEquals("旧表.xlsx", summary.sourceName)
    }

    @Test
    fun `点名过的引擎临时副本不被迁移搬进权威`() {
        val nodeDir = tmp.newFolder("node-temp")
        val sandboxDir = tmp.newFolder("sandbox-temp")
        val id = "ds_0123456789ab"
        File(nodeDir, "$id.json").writeText(
            JSONObject()
                .put("name", "临时副本").put("importedAt", 7L)
                .put("columns", JSONArray(listOf("门店")))
                .put("rows", JSONArray().put(JSONArray(listOf("A店"))))
                .toString(),
        )
        val sandbox = DatasetSandbox(sandboxDir)
        assertTrue("登记要成功", sandbox.markEngineTemp(id))
        val report = NodeDatasetMigration.migrate(nodeDir, sandbox, sandboxDir)
        assertTrue("临时副本不许进 migrated", report.migrated.isEmpty())
        assertTrue("要点名进 skipped", report.skipped.contains(id))
        assertNull("权威里读不到它", sandbox.load(id))
        assertTrue("没点名的遗留件照常搬", NodeDatasetMigration.migrate(nodeDir, sandbox, sandboxDir).skipped.contains(id))
    }

    @Test
    fun `摘要原样带出结构计数`() {
        val entry = DatasetEntry(
            "ds_0123456789ab", "方案.docx", 42L, rows = 26, columns = 4,
            proseChars = 120, metrics = DatasetMetrics(18, 74, 32),
        )
        val summary = DatasetAuthority.summary(entry, DatasetSource("docx", "方案.docx"))
        assertEquals(18, summary.tableCount)
        assertEquals(74, summary.imageCount)
        assertEquals(32, summary.ocrImageCount)
        assertEquals(0, DatasetAuthority.summary(entry(id = "ds_ffffffffffff"), null).tableCount)
    }
}
