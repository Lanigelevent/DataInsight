package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HtmlTableEdgeTest {
    @Test
    fun `实体解码覆盖命名数字十六进制与未知值原样保留`() {
        assertEquals("甲 &中文&foo;&#0;", HtmlTable.textOf("甲&nbsp;&amp;&#20013;&#x6587;&foo;&#0;"))
        assertEquals("&<>\"'", HtmlTable.textOf("&amp;&lt;&gt;&quot;&apos;"))
        assertEquals("折叠 空白 与 标签", HtmlTable.textOf("<b>折叠</b>\n \t 空白 <i>与</i> 标签"))
    }

    @Test
    fun `大写标签与错位行列按首行表头过滤`() {
        val html = "<TABLE class='x'><TR><TH>A</TH><TH>B</TH></TR><TR><TD>1</TD><TD>2</TD></TR><TR><TD>only</TD></TR></TABLE>"
        val table = HtmlTable.parse(html)!!
        assertEquals(listOf("A", "B"), table.columns)
        assertEquals(listOf(listOf("1", "2")), table.rows)
    }

    @Test
    fun `未闭合顶层表按可解析片段给结果或 null`() {
        assertNull("没有闭合 </table> 不产空表", HtmlTable.parse("<table><tr><td>x</td></tr>"))
        assertNull("无行的表不产空表", HtmlTable.parse("<table><tr></tr></table>"))
        assertNull("无表格标签直接 null", HtmlTable.parse("只有文本"))
        val afterClosed = HtmlTable.parse("<p>前文</p><table><tr><th>K</th></tr><tr><td>V</td></tr></table><table><tr><td>第二张</td></tr></table>")!!
        assertEquals(listOf("K"), afterClosed.columns)
        assertEquals(listOf(listOf("V")), afterClosed.rows)
    }

    @Test
    fun `嵌套表前半段保留后半段跳过`() {
        val html = "<table><tr><th>A</th><th>B</th></tr>" +
            "<tr><td>前<table><tr><td>inner</td></tr></table>后</td><td>外</td></tr></table>"
        val t = HtmlTable.parse(html)!!
        assertEquals(listOf("A", "B"), t.columns)
        assertEquals(1, t.rows.size)
        assertTrue(t.rows[0][0].contains("前"))
        assertTrue(t.rows[0][0].contains("后"))
        assertFalse(t.rows[0].any { it.contains("inner") })
        assertEquals("外", t.rows[0][1])
    }
}
