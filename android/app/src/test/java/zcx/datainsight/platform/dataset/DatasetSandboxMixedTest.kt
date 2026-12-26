package zcx.datainsight.platform.dataset

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * T3-b：混合记录（表＋正文同一条记录）。钉住：
 * ① 往返两半俱在（rows/columns/字数各对账），编号由两半共同决定（同文不同表 = 新编号）；
 * ② 表格半与正文半各自是既有纪律（行形状同表格记录、字数同正文记录），坏哪半都拒；
 * ③ 纯表格/纯正文记录的字节不长出 mixed 键（旧件与基准不受扰动）。
 */
class DatasetSandboxMixedTest {

    @get:Rule
    val temporary = TemporaryFolder()

    private val prose = "门店销售在本季度回升。\n\n东城店贡献最大，西城店持平。"
    private val csv = "store,sales\neast,2400\nwest,1800\n"

    @Test
    fun `混合入库后两半俱在且往返一致`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val result = sb.importMixed("季报.docx", prose, csv, 1000L)
        assertTrue("混合应入库成功：$result", result is ImportResult.Ok)
        val entry = (result as ImportResult.Ok).entry
        assertEquals(2, entry.rows)
        assertEquals(2, entry.columns)
        assertEquals(prose.length, entry.proseChars)
        val contentChars = zcx.datainsight.platform.text.ProseSegments.content(prose).totalChars
        val listing = sb.list()
        assertEquals(1, listing.size)
        assertEquals(2, listing.first().rows)
        assertEquals(contentChars, listing.first().proseChars)
        val stored = sb.storedRecord(entry.id)
        assertEquals(prose, stored?.prose)
        assertEquals(csv, stored?.rawCSV)
        assertEquals(listOf("store", "sales"), stored?.table?.columns)
        assertEquals(2, stored?.table?.rows?.size)
        /* T3-b：卡面与阅读页/回执同尺——源格式取文件名扩展名，字数取内容字数（不含段间分隔符）。 */
        val source = sb.sourceOf(entry.id)
        assertEquals("docx", source?.format)
        assertEquals(contentChars, DatasetAuthority.summary(listing.first(), source).proseChars)
        assertTrue("段间分隔符不计入卡片字数：$contentChars vs ${prose.length}", contentChars < prose.length)
    }

    @Test
    fun `同正文不同表是不同编号`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val a = sb.importMixed("a.docx", prose, csv, 1000L) as ImportResult.Ok
        val b = sb.importMixed("a.docx", prose, "store,sales\neast,9999\n", 1000L) as ImportResult.Ok
        assertTrue("两半都参与编号：${a.entry.id} vs ${b.entry.id}", a.entry.id != b.entry.id)
    }

    @Test
    fun `坏件按半拒收`() {
        val dir = temporary.newFolder()
        val sb = DatasetSandbox(dir)
        assertTrue("空正文拒收", sb.importMixed("a.docx", "  ", csv, 1000L) is ImportResult.Rejected)
        assertTrue("空表拒收", sb.importMixed("a.docx", prose, "", 1000L) is ImportResult.Rejected)
        assertTrue("只有表头拒收", sb.importMixed("a.docx", prose, "store,sales\n", 1000L) is ImportResult.Rejected)
        /* 字数元数据与正文对不上 = 坏件（decodeMixed 的纪律，与纯正文同口径）。 */
        val ok = sb.importMixed("a.docx", prose, csv, 1000L) as ImportResult.Ok
        val file = File(dir, "${ok.entry.id}.json")
        assertTrue("测试前提：落盘件在场", file.exists())
        val tampered = file.readText(Charsets.UTF_8).replace("\"proseChars\":${prose.length}", "\"proseChars\":999")
        file.writeText(tampered, Charsets.UTF_8)
        /* 字数对不上的混合件必须读不出（抛损坏而不是半解析成一条"正常"记录）。 */
        val corrupted = try {
            sb.storedRecord(ok.entry.id)
            false
        } catch (e: Exception) {
            true
        }
        assertTrue("字数对不上的混合件必须读不出（不是半解析）", corrupted)
    }

    @Test
    fun `纯表格与纯正文记录的字节不长出 mixed 键`() {
        val dir = temporary.newFolder()
        val sb = DatasetSandbox(dir)
        val table = sb.import("表.csv", "a,b\n1,2\n", 1000L) as ImportResult.Ok
        val proseOnly = sb.importProse("文.txt", prose, 1000L) as ImportResult.Ok
        for (entry in listOf(table.entry, proseOnly.entry)) {
            val file = File(dir, "${entry.id}.json")
            val json = JSONObject(file.readText(Charsets.UTF_8))
            assertFalse("${entry.id} 不该有 mixed 键（旧形状零变化）", json.has("mixed"))
        }
    }

    @Test
    fun `结构计数随混合记录落盘并在旧件缺失时归零`() {
        val dir = temporary.newFolder()
        val sb = DatasetSandbox(dir)
        val metrics = DatasetMetrics(tableCount = 18, imageCount = 74, ocrImageCount = 32)
        val ok = sb.importMixed("方案.docx", prose, csv, 1000L, metrics = metrics) as ImportResult.Ok
        assertEquals(metrics, ok.entry.metrics)
        val stored = sb.storedRecord(ok.entry.id)
        assertEquals(metrics, stored?.entry?.metrics)
        val raw = File(dir, "${ok.entry.id}.json").readText(Charsets.UTF_8)
        assertTrue(raw.contains("\"tableCount\":18"))
        assertTrue(raw.contains("\"imageCount\":74"))
        assertTrue(raw.contains("\"ocrImageCount\":32"))
        val legacy = sb.importMixed("旧.docx", prose, "store,sales\neast,9\n", 2000L) as ImportResult.Ok
        assertEquals(DatasetMetrics(), legacy.entry.metrics)
        assertFalse(File(dir, "${legacy.entry.id}.json").readText(Charsets.UTF_8).contains("tableCount"))
    }
}
