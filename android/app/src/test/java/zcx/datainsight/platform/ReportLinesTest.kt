package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 报告正文拆行的判据。
 *
 * 钉两件事：**层次读得出来**（标题/列表/表格各有类别，标记不再当正文显示），
 * 以及**内容一条不丢、一字不改**（尤其 `insight_*` 这种带下划线的名字不能被"斜体标记"吃掉）。
 * 界面只照这些类别画，判据住在这里，改坏了 JVM 就红。
 */
class ReportLinesTest {
    private fun one(markdown: String): ReportLine {
        val lines = ReportLines.parse(markdown)
        assertEquals(1, lines.size)
        return lines.first()
    }

    @Test
    fun `井号标题只留文字并带上级数`() {
        val line = one("## 总体结论")
        assertEquals(ReportLineKind.Heading, line.kind)
        assertEquals(2, line.level)
        assertEquals("总体结论", line.text)
        assertFalse(line.text.contains("#"))
    }

    @Test
    fun `整行加粗当小标题`() {
        val line = one("**关键发现**：")
        assertEquals(ReportLineKind.Heading, line.kind)
        assertEquals(3, line.level)
        assertEquals("关键发现", line.text)
    }

    @Test
    fun `无序列表去掉破折号`() {
        val line = one("- 东店近 7 天卖得最好")
        assertEquals(ReportLineKind.Bullet, line.kind)
        assertEquals("东店近 7 天卖得最好", line.text)
    }

    @Test
    fun `有序列表保留原序号不重排`() {
        val line = one("3. 建议补一次周度对比")
        assertEquals(ReportLineKind.Numbered, line.kind)
        assertEquals("3. 建议补一次周度对比", line.text)
    }

    @Test
    fun `表格拆成单元格且分隔线不占一行`() {
        val lines = ReportLines.parse(
            """
            | 步骤 | 能力 | 参数 |
            | --- | --- | --- |
            | 1 | insight_list_datasets | {} |
            | 2 | insight_get_column_profile | column=销售额 |
            """.trimIndent()
        )
        assertEquals(3, lines.size)
        assertEquals(ReportLineKind.TableHead, lines[0].kind)
        assertEquals(listOf("步骤", "能力", "参数"), lines[0].cells)
        assertEquals(ReportLineKind.TableRow, lines[2].kind)
        assertEquals(listOf("2", "insight_get_column_profile", "column=销售额"), lines[2].cells)
    }

    @Test
    fun `能力名的下划线不被当成斜体标记吃掉`() {
        val line = one("- 调用 `insight_get_column_profile` 取到列分布")
        assertTrue(line.text.contains("insight_get_column_profile"))
        val plain = one("结果来自 insight_get_column_profile 与 a_b_c")
        assertTrue(plain.text.contains("insight_get_column_profile"))
        assertTrue(plain.text.contains("a_b_c"))
    }

    @Test
    fun `粗体斜体与行内代码只去标记不改内容`() {
        val line = one("**销售额**上涨 *约* `12%`")
        assertEquals("销售额上涨 约 12%", line.text)
    }

    @Test
    fun `链接保留标题丢掉地址`() {
        val line = one("详见[口径说明](https://example.com/a)")
        assertEquals("详见口径说明", line.text)
    }

    @Test
    fun `独占一行的分隔线成为分隔线`() {
        assertEquals(ReportLineKind.Divider, one("---").kind)
        assertEquals(ReportLineKind.Divider, one("***").kind)
    }

    @Test
    fun `不闭合的竖线按段落原样给出`() {
        val line = one("| 这一行不是表格")
        assertEquals(ReportLineKind.Paragraph, line.kind)
        assertTrue(line.text.contains("| 这一行不是表格"))
    }

    @Test
    fun `空行与空白行不产出节点`() {
        val lines = ReportLines.parse("第一段\n\n   \n\n第二段\n")
        assertEquals(2, lines.size)
        assertTrue(lines.all { it.text.isNotBlank() })
    }

    @Test
    fun `每个非空行都留下一条不丢内容`() {
        val body = """
            ## 结论
            本周整体上行。
            - 东店 1,200
            - 西店 980

            1. 建议扩库存
            | 列 | 值 |
            | --- | --- |
            | 门店 | 东店 |

            **备注**：数据来自一次抓取。
        """.trimIndent()
        val nonBlank = body.lines().count { it.isNotBlank() }
        // 表格分隔线是**唯一**被吸收的行（它的信息由表头承载），其余一行都不能少
        assertEquals(nonBlank - 1, ReportLines.parse(body).size)
        val text = ReportLines.parse(body).joinToString("\n") { it.text }
        for (needle in listOf("本周整体上行", "东店 1,200", "建议扩库存", "数据来自一次抓取")) {
            assertTrue("丢了「$needle」", text.contains(needle))
        }
    }

    @Test
    fun `空正文解析成空表`() {
        assertTrue(ReportLines.parse("").isEmpty())
        assertEquals(0, ReportLines.lineCount("\n \n"))
    }

    @Test
    fun `真机那份声明行原样读得通`() {
        val line = one("（本报告由 Step Studio 模型（经本地能力循环）生成，未经人工复核）")
        assertEquals(ReportLineKind.Paragraph, line.kind)
        assertTrue(line.text.startsWith("（本报告由"))
    }
}
