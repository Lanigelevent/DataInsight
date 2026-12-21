package zcx.datainsight.platform.dataset

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 散文被导成「3 行 × 1 列 · CSV」是设备取证抓到的真缺陷。
 * 这里把改判的三个条件逐条钉住：少一个都不改判，真表格（哪怕装在 txt 里）不受影响。
 */
class ImportRouteTest {

    @Test
    fun `正文族单列且首行无分隔符才改判`() {
        assertTrue(ImportRoute.proseFirst("txt", 1, "门店销售在本季度回升。"))
        assertTrue(ImportRoute.proseFirst("md", 1, "# 标题"))
        assertTrue(ImportRoute.proseFirst("markdown", 0, "一段正文"))
    }

    @Test
    fun `带分隔符的真表格不改判`() {
        assertFalse("txt 里装 CSV 仍走表格路", ImportRoute.proseFirst("txt", 1, "门店,销售额"))
        assertFalse(ImportRoute.proseFirst("txt", 2, "门店\t销售额"))
        assertFalse(ImportRoute.proseFirst("md", 3, "a|b|c"))
        assertFalse(ImportRoute.proseFirst("txt", 1, "a;b"))
    }

    @Test
    fun `多列候选不改判`() {
        assertFalse(ImportRoute.proseFirst("txt", 2, "没有分隔符的一行"))
    }

    @Test
    fun `非正文族扩展名一律不改判`() {
        assertFalse(ImportRoute.proseFirst("csv", 1, "一列名字"))
        assertFalse(ImportRoute.proseFirst("json", 1, "一段文字"))
        assertFalse(ImportRoute.proseFirst("xlsx", 1, "一段文字"))
        assertFalse(ImportRoute.proseFirst("docx", 1, "一段文字"))
    }

    @Test
    fun `改判理由说出按哪条判的`() {
        val reason = ImportRoute.reason("txt", 1)
        assertTrue(reason.contains(".txt"))
        assertTrue(reason.contains("首行无分隔符"))
        assertTrue(reason.contains("1 列"))
        assertTrue(reason.contains("判为正文"))
        assertEquals(reason, ImportRoute.reason("txt", 1))
    }
}