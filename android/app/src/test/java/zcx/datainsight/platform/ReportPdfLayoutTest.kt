package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** PDF 中间层：标题层级、列表、表格摊平、换行与分页（不碰 Android 画布）。 */
class ReportPdfLayoutTest {
    private val measure: (String, Float, Boolean) -> Float = { text, size, _ ->
        text.length * size * 0.55f
    }

    private fun pages(markdown: String): List<PdfPage> =
        ReportPdfLayout.paginate(markdown, measure)

    private fun texts(pages: List<PdfPage>): List<String> = pages.flatMap { page -> page.runs.map { it.text } }

    @Test
    fun `标题层级与粗细`() {
        val runs = pages("# 报告标题\n\n## 分析要点\n\n### 小标题\n\n正文一行。").flatMap { it.runs }
        val title = runs.first { it.text == "报告标题" }
        assertEquals(19f, title.size, 0.01f)
        assertTrue(title.bold)
        val heading = runs.first { it.text == "分析要点" }
        assertEquals(14.5f, heading.size, 0.01f)
        assertTrue(heading.bold)
        val small = runs.first { it.text == "小标题" }
        assertEquals(12.5f, small.size, 0.01f)
        assertTrue(small.bold)
        val body = runs.first { it.text == "正文一行。" }
        assertEquals(10.5f, body.size, 0.01f)
        assertFalse(body.bold)
    }

    @Test
    fun `列表加圆点并缩进 行内加粗被去掉`() {
        val run = pages("- **指标**：销售额").flatMap { it.runs }.first { it.text.contains("销售额") }
        assertEquals("• 指标：销售额", run.text)
        assertEquals(14f, run.indent, 0.01f)
        assertFalse(run.text.contains("**"))
    }

    @Test
    fun `有序列表保留序号`() {
        val run = pages("1. 第一步\n2. 第二步").flatMap { it.runs }.first { it.text.contains("第一步") }
        assertTrue(run.text.startsWith("1. "))
    }

    @Test
    fun `表格行摊平 分隔行不排`() {
        val runs = pages("| 门店 | 金额 |\n| --- | --- |\n| 东店 | 1200 |").flatMap { it.runs }
        assertTrue(runs.any { it.text == "门店   金额" })
        assertTrue(runs.any { it.text == "东店   1200" })
        assertFalse(runs.any { it.text.contains("---") })
    }

    @Test
    fun `行内链接与行内代码只留文字`() {
        val run = pages("见 [官网](https://example.com) 的 `说明`。").flatMap { it.runs }.first()
        assertEquals("见 官网 的 说明。", run.text)
    }

    @Test
    fun `代码围栏内的内容按代码排 围栏本身不出现`() {
        val runs = pages("```\nconst a = 1\n```\n\n正文").flatMap { it.runs }
        assertTrue(runs.any { it.text == "const a = 1" })
        assertFalse(runs.any { it.text.contains("```") })
        val code = runs.first { it.text == "const a = 1" }
        assertEquals(9f, code.size, 0.01f)
        assertEquals(10f, code.indent, 0.01f)
    }

    @Test
    fun `长段落折成多行 且每行都不超过可用宽度`() {
        val usable = ReportPdfLayout.PageWidth - ReportPdfLayout.Margin * 2
        val paragraph = "销售分析需要把每一行的数字与来源对上，".repeat(12)
        val runs = pages(paragraph).flatMap { it.runs }
        assertTrue(runs.size > 1)
        for (run in runs) {
            assertTrue(
                "行超出宽度：${run.text}",
                measure(run.text, run.size, run.bold) <= usable - run.indent + 0.01f,
            )
        }
        // 不丢字：拼回去等于原文（去掉了折行处可能留下的空格）。
        assertEquals(paragraph.replace(" ", ""), runs.joinToString("") { it.text.replace(" ", "") })
    }

    @Test
    fun `内容长了会分页 页页非空`() {
        val markdown = (1..1200).joinToString("\n\n") { "第 $it 行内容" }
        val result = pages(markdown)
        assertTrue(result.size > 1)
        for (page in result) assertTrue(page.runs.isNotEmpty())
        assertEquals(1200, result.sumOf { page -> page.runs.count { it.text.startsWith("第 ") } })
    }

    @Test
    fun `超长报告截在前两百页并如实说明`() {
        val markdown = (1..12000).joinToString("\n\n") { "第 $it 行" }
        val result = pages(markdown)
        assertEquals(ReportPdfLayout.MaxPages, result.size)
        val last = result.last().runs.last().text
        assertTrue(last.contains("只排了前 200 页"))
    }

    @Test
    fun `空文本也给出唯一一页空页`() {
        val result = pages("")
        assertEquals(1, result.size)
        assertTrue(result.first().runs.isEmpty())
    }

    @Test
    fun `纯空白不会排出内容`() {
        val result = pages("\n\n   \n\n")
        assertEquals(1, result.size)
        assertTrue(result.first().runs.isEmpty())
    }
}
