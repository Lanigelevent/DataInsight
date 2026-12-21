package zcx.datainsight.platform.dataset

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * T1b：正文记录与表格记录**同库同事务**。
 * 这里钉三件：正文往返不丢字、表格记录的字节不长出新键、空正文不冒充空库。
 */
class DatasetSandboxProseTest {

    @get:Rule
    val temporary = TemporaryFolder()

    private val prose = "门店销售在本季度回升。\n\n东城店贡献最大，西城店持平。"

    @Test
    fun `正文入库后清单与读回都带字数`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val result = sb.importProse("季度综述.txt", prose, 1000L)
        assertTrue("正文应入库成功：$result", result is ImportResult.Ok)
        val entry = (result as ImportResult.Ok).entry
        assertEquals(prose.length, entry.proseChars)
        assertEquals(0, entry.rows)
        assertEquals(0, entry.columns)
        val listing = sb.list()
        assertEquals(1, listing.size)
        assertEquals(zcx.datainsight.platform.text.ProseSegments.content(prose).totalChars, listing.first().proseChars)
        val stored = sb.storedRecord(entry.id)
        assertEquals(prose, stored?.prose)
    }

    @Test
    fun `正文记录落盘再读回逐字一致`() {
        val dir = temporary.newFolder()
        val sb = DatasetSandbox(dir)
        val ok = sb.importProse("综述.md", prose, 1000L) as ImportResult.Ok
        val onDisk = File(dir, "${ok.entry.id}.json").readText(Charsets.UTF_8)
        val decoded = DatasetRecordCodec.decode(ok.entry.id, onDisk)
        assertEquals(prose, decoded.prose)
        assertEquals(zcx.datainsight.platform.text.ProseSegments.content(prose).totalChars, decoded.entry.proseChars)
        assertEquals("正文记录的表格部分是空表", 0, decoded.table.rows.size)
        assertEquals(0, decoded.table.columns.size)
    }

    @Test
    fun `表格记录的字节不长出正文键`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val ok = sb.import("销售.csv", "门店,销售额\n东店,1200\n", 1000L) as ImportResult.Ok
        val stored = sb.storedRecord(ok.entry.id)!!
        val json = JSONObject(DatasetRecordCodec.encode(stored))
        assertFalse("表格记录不该有 prose 键", json.has("prose"))
        assertFalse("表格记录不该有 proseChars 键", json.has("proseChars"))
        assertNull(stored.prose)
        assertEquals(0, stored.entry.proseChars)
    }

    @Test
    fun `空正文被拒绝而不是入库成空记录`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val result = sb.importProse("空.txt", "   \n\n  ", 1000L)
        assertTrue(result is ImportResult.Rejected)
        assertTrue((result as ImportResult.Rejected).reason.contains("正文是空的"))
        assertEquals("拒绝之后库里一件都没有", 0, sb.list().size)
    }

    @Test
    fun `字数与正文不一致的坏件拒绝读回`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val ok = sb.importProse("综述.txt", prose, 1000L) as ImportResult.Ok
        val stored = sb.storedRecord(ok.entry.id)!!
        val tampered = JSONObject(DatasetRecordCodec.encode(stored)).put("proseChars", prose.length + 5)
        val error = runCatching { DatasetRecordCodec.decode(ok.entry.id, tampered.toString()) }.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
        assertTrue(error!!.message!!.contains("字数与正文不一致"))
    }

    @Test
    fun `正文记录不被标成 CSV`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val ok = sb.importProse("综述.txt", prose, 1000L) as ImportResult.Ok
        val source = sb.sourceOf(ok.entry.id)
        assertEquals("不知道源格式就不标", "", source?.format)
        val table = sb.import("销售.csv", "门店,销售额\n东店,1200\n", 2000L) as ImportResult.Ok
        assertEquals("表格记录仍如实说 csv", "csv", sb.sourceOf(table.entry.id)?.format)
    }

    @Test
    fun `正文与表格记录在同一库里各按各的形状读回`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val table = sb.import("销售.csv", "门店,销售额\n东店,1200\n", 1000L) as ImportResult.Ok
        val text = sb.importProse("综述.txt", prose, 2000L) as ImportResult.Ok
        assertEquals(2, sb.list().size)
        assertNull("表格记录没有正文", sb.storedRecord(table.entry.id)?.prose)
        assertEquals(prose, sb.storedRecord(text.entry.id)?.prose)
        assertEquals(0, sb.storedRecord(text.entry.id)?.entry?.rows)
        assertEquals(1, sb.storedRecord(table.entry.id)?.entry?.rows)
    }
}