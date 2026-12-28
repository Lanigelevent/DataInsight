package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReportLinesEdgeTest {
    private fun parsed(markdown: String) = ReportLines.parse(markdown)

    @Test
    fun `代码围栏保留原文并记录语言标签且不解析内部标记`() {
        val lines = parsed("```kotlin\nval x = \"**not bold**\"\n```\n后文 **粗体**")
        assertEquals(2, lines.size)
        assertEquals(ReportLineKind.CodeBlock, lines[0].kind)
        assertEquals("kotlin", lines[0].codeLang)
        assertEquals("val x = \"**not bold**\"", lines[0].text)
        assertEquals(ReportLineKind.Paragraph, lines[1].kind)
        assertEquals("后文 粗体", lines[1].text)
    }

    @Test
    fun `未闭合代码围栏也保留到文末`() {
        val lines = parsed("```\n第一行\n第二行")
        assertEquals(2, lines.size)
        assertTrue(lines.all { it.kind == ReportLineKind.CodeBlock })
        assertEquals("", lines[0].codeLang)
    }

    @Test
    fun `引用无序加号有序右括号与分隔线下划线都能识别`() {
        val lines = parsed("> 引用 **重点**\n+ 加号列表\n7) 右括号序号\n___")
        assertEquals(listOf(ReportLineKind.BlockQuote, ReportLineKind.Bullet, ReportLineKind.Numbered, ReportLineKind.Divider), lines.map { it.kind })
        assertEquals("引用 重点", lines[0].text)
        assertEquals("引用 **重点**", lines[0].rawText)
        assertEquals("7. 右括号序号", lines[2].text)
    }

    @Test
    fun `无分隔线表格全部按数据行给出单列管线按段落`() {
        val rows = parsed("| a | b |\n| c | d |")
        assertEquals(2, rows.size)
        assertTrue(rows.all { it.kind == ReportLineKind.TableRow })
        assertEquals(listOf("a", "b"), rows[0].cells)
        val single = parsed("| 只有一个格 |")
        assertEquals(ReportLineKind.Paragraph, single.single().kind)
    }

    @Test
    fun `CRLF 行尾与普通行不产生伪节点`() {
        val lines = parsed("> 引用\r\n\r\n首行\r\n- 项\r\n")
        assertEquals(3, lines.size)
        assertEquals(ReportLineKind.BlockQuote, lines[0].kind)
        assertEquals(ReportLineKind.Paragraph, lines[1].kind)
        assertEquals("首行", lines[1].text)
        assertEquals(ReportLineKind.Bullet, lines[2].kind)
        assertEquals(ReportLineKind.Paragraph, parsed("不是表格 | 只是句子").single().kind)
    }

    @Test
    fun `粗体小标题去掉尾部冒号且分隔线与标题优先级不混淆`() {
        val heading = parsed("**小标题：**").single()
        assertEquals(ReportLineKind.Heading, heading.kind)
        assertEquals("小标题", heading.text)
        assertEquals(3, heading.level)
        assertFalse(heading.text.endsWith("："))
    }
}
