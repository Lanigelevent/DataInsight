package zcx.datainsight.platform.text

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T1c：正文记录的导出件（预览 / 复制 / 分享 / 导出共用这一份 Markdown）。
 *
 * 钉三件事：① 性质句随文带走（离开应用也知道这些要点不是模型理解）；
 * ② 每段结构缺数据就整段不出现（不留空标题）；③ 引文仍是原文逐字子串（机检得动）。
 */
class TextRecordExportTest {

    private fun view(prose: String, name: String = "散文.txt"): TextRecordView =
        TextRecordView.of("ds-test", name, prose)

    @Test
    fun `性质句在文首且结构固定`() {
        val md = TextRecordExport.markdown(view("这是第一段。它有两句话。\n\n这是第二段。"))
        val lines = md.lines()
        assertEquals("# 散文.txt", lines[0])
        assertTrue("性质句必须随文带走（否则离开应用就变成模型总结）", md.contains("> 确定性分析（未接模型）：要点是从原文里挑出的句子，不是模型对内容的理解。"))
        val order = listOf("- 字数：", "## 抽取式要点", "## 原文")
        val at = order.map { md.indexOf(it) }
        assertTrue("结构顺序不对：$at", at.all { it >= 0 } && at == at.sorted())
    }

    @Test
    fun `引文逐字回指原文且带段号`() {
        val prose = "门店本月客流上升。促销带来的新客占三成。\n\n第二段只有这一句。"
        val v = view(prose)
        val md = TextRecordExport.markdown(v)
        for (point in v.points) {
            assertTrue("要点引文不是原文子串：${point.quote}", v.prose.contains(point.quote))
            assertTrue("导出的引文与视图中要点同源", md.contains("- 段 ${point.segmentIndex}：${point.quote}"))
            assertTrue("依据也要带走（可复算的理由）", md.contains("  - 依据：${point.why}"))
        }
    }

    @Test
    fun `没有结构树与高频词时不出现空标题`() {
        /* 纯数字正文：没有标题行、也没有拉丁词 / 中文二元组 ⇒ 结构树与高频词都该整段不出现。 */
        val md = TextRecordExport.markdown(view("2026 年 1 月 2 日。"))
        assertFalse("空结构树不该留标题", md.contains("## 结构树"))
        assertFalse("空高频词不该留标题（现读被留了：${md.lines().filter { it.startsWith("## ") }}）", md.contains("## 高频词"))
    }

    @Test
    fun `结构树与高频词在数据齐时出现且注明是计数`() {
        val prose = "# 标题一\n门店销售在增长。\n\n## 标题二\n门店门店又出现了。"
        val md = TextRecordExport.markdown(view(prose))
        assertTrue(md.contains("## 结构树"))
        assertTrue(md.contains("- # 标题一（段 1）"))
        assertTrue(md.contains("## 高频词（计数，不是关键词理解）"))
        assertTrue("中文是按二元组计数的", md.contains("（中文按二元组计数）"))
    }

    @Test
    fun `重复段只报事实不替用户删`() {
        val prose = "同一段。\n\n同一段。\n\n另一段。"
        val v = view(prose)
        assertEquals(3, v.stats.segmentCount)
        val md = TextRecordExport.markdown(v)
        assertTrue(md.contains("重复段：1 段（段号 2；只报事实，不替用户删）"))
        assertTrue("原文照带，不删重复段", md.contains("同一段。\n\n同一段。\n\n另一段。"))
    }

    @Test
    fun `同一输入两次导出逐字相同`() {
        val v = view("甲段一句话。\n\n乙段一句话。")
        assertEquals(TextRecordExport.markdown(v), TextRecordExport.markdown(view(v.prose)))
    }
}