package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 步 5.4-B（拍板 13 = A+B）：网页表格解析的手算金标（零依赖、JVM 可跑）。 */
class HtmlTableTest {

    @Test
    fun `解析首张顶层表 首行做表头 实体解码`() {
        val html = """
            <html><body>
            <p>前言不参与</p>
            <table class="x">
              <tr><th>月份</th><th>组</th><th>额&nbsp;元</th></tr>
              <tr><td>1</td><td>甲 &amp; 乙</td><td>100</td></tr>
              <tr><td>2</td><td>乙</td><td>50</td></tr>
            </table>
            <table><tr><td>第二章表</td></tr></table>
            </body></html>
        """.trimIndent()
        val t = HtmlTable.parse(html)!!
        assertEquals(listOf("月份", "组", "额 元"), t.columns)
        assertEquals(2, t.rows.size)
        assertEquals(listOf("1", "甲 & 乙", "100"), t.rows[0])
        assertEquals(listOf("2", "乙", "50"), t.rows[1])
        // 只取第一张顶层表：第二张表的内容不进来
        assertFalse(t.rows.flatten().any { it.contains("第二章表") })
    }

    @Test
    fun `嵌套表整段忽略 脚本与样式不参与`() {
        val html = """
            <table><tr><th>A</th><th>B</th></tr>
            <tr><td>外 1<script>alert('x')</script></td><td><table><tr><td>内格子</td></tr></table>外 2</td></tr>
            </table>
        """.trimIndent()
        val t = HtmlTable.parse(html)!!
        assertEquals(listOf("A", "B"), t.columns)
        assertEquals(1, t.rows.size)
        assertTrue(t.rows[0][0].startsWith("外 1"))
        assertFalse(t.rows[0].any { it.contains("alert") })
        assertFalse(t.rows[0].any { it.contains("内格子") })
        assertTrue(HtmlTable.IMPORT_NOTE.contains("嵌套表已忽略"))
    }

    @Test
    fun `没有表格就给 null 不产空表`() {
        assertNull(HtmlTable.parse("<p>只有段落</p>"))
        assertNull(HtmlTable.parse("<table><tr></tr></table>"))
    }
}
