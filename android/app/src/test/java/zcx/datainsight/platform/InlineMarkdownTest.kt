package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 行内 Markdown 的判据（D5-T-202）。
 *
 * 钉三件事：**标记认得出**（粗 / 斜 / 代码 / 链接各归各类）、**下划线名字不挨刀**、
 * 以及批 G 那个真 bug 不再回来——**粗体里的行内代码必须渲染成代码，不是占位符**。
 */
class InlineMarkdownTest {

    private fun kinds(raw: String): List<InlineKind> = InlineMarkdown.parse(raw).map { it.kind }

    @Test
    fun `粗体斜体代码链接各归各类`() {
        assertEquals(
            listOf(InlineKind.Text, InlineKind.Bold, InlineKind.Text, InlineKind.Italic),
            kinds("前 **粗** 中 *斜*"),
        )
        assertEquals(listOf(InlineKind.Code), kinds("`insight_run`"))
        assertEquals(listOf(InlineKind.Link), kinds("[看这里](https://example.com)"))
    }

    @Test
    fun `链接只留标题不留地址`() {
        val span = InlineMarkdown.parse("见 [报告](datainsight://share#v=1)").first { it.kind == InlineKind.Link }
        assertEquals("报告", span.text)
        assertFalse(InlineMarkdown.plainText("见 [报告](datainsight://share#v=1)").contains("datainsight"))
    }

    @Test
    fun `粗体里的行内代码仍是代码而不是占位符`() {
        // 批 G 的回归：旧实现提走代码段后不再填回，屏幕上会出现 \u0000CODE0\u0000。
        val spans = InlineMarkdown.parse("**结论：`run_x` 掉了**")
        assertTrue(spans.any { it.kind == InlineKind.Code && it.text == "run_x" })
        assertTrue(spans.none { it.text.contains('\u0000') })
        assertEquals("结论：run_x 掉了", InlineMarkdown.plainText("**结论：`run_x` 掉了**"))
    }

    @Test
    fun `代码里的星号是字面字符`() {
        val spans = InlineMarkdown.parse("`a**b**c`")
        assertEquals(1, spans.size)
        assertEquals(InlineKind.Code, spans[0].kind)
        assertEquals("a**b**c", spans[0].text)
    }

    @Test
    fun `下划线命名不被当斜体吃掉`() {
        assertEquals("insight_get_column_profile", InlineMarkdown.plainText("insight_get_column_profile"))
        assertEquals("a_b_c", InlineMarkdown.plainText("**a_b_c**"))
    }

    @Test
    fun `落单的星号原样保留`() {
        assertEquals("2 * 3 = 6", InlineMarkdown.plainText("2 * 3 = 6"))
        assertEquals("前缀 *", InlineMarkdown.plainText("前缀 *"))
        assertTrue(InlineMarkdown.parse("前缀 *").all { it.kind == InlineKind.Text })
    }

    @Test
    fun `粗体与斜体混排互不吞并`() {
        val spans = InlineMarkdown.parse("**A** 与 *B*")
        assertEquals("A", spans.first { it.kind == InlineKind.Bold }.text)
        assertEquals("B", spans.first { it.kind == InlineKind.Italic }.text)
    }

    @Test
    fun `纯文本合并相邻文字并压掉多余空白`() {
        assertEquals("甲 乙", InlineMarkdown.plainText("甲   乙"))
        assertEquals("甲 乙", InlineMarkdown.plainText("甲 **乙**"))
        assertEquals("", InlineMarkdown.plainText("   "))
    }

    @Test
    fun `报告拆行与富渲染共用同一口径`() {
        // ReportLines 的纯文本必须与 InlineMarkdown 一致——两边分叉就会一边认一边不认。
        val line = ReportLines.parse("发现 **要点** 与 `run_x`，见 [报告](u)").first()
        assertEquals(InlineMarkdown.plainText("发现 **要点** 与 `run_x`，见 [报告](u)"), line.text)
    }
}
