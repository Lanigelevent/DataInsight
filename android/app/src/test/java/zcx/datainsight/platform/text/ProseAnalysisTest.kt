package zcx.datainsight.platform.text

import com.stragent.core.dataset.TextContent
import com.stragent.core.dataset.TextSegment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T1（文本第二链）纯层样本：分段不变式、确定性统计、抽取式要点的逐字回指、形状闸三档。
 * 这些是"文字内容能进得来、能被确定性分析"的离线证据；模型总结那一层不在本件射程内。
 */
class ProseAnalysisTest {

    @Test
    fun `段落按空行切且段号从一起`() {
        val segments = ProseSegments.of("第一段。\n\n第二段。\n\n\n第三段。")
        assertEquals(listOf(1, 2, 3), segments.map { it.index })
        assertEquals(listOf("第一段。", "第二段。", "第三段。"), segments.map { it.text })
        assertTrue(segments.all { it.kind == TextSegment.Kind.PARAGRAPH })
    }

    @Test
    fun `每段都是归一原文的逐字子串`() {
        val raw = "  甲段第一句。甲段第二句！  \r\n\r\n乙段一句。\r\n\r\n丙段一句？"
        val normalized = ProseSegments.normalize(raw)
        val segments = ProseSegments.of(raw)
        assertEquals(3, segments.size)
        for (s in segments) {
            assertTrue("段 ${s.index} 不是原文逐字子串：${s.text}", normalized.contains(s.text))
        }
    }

    @Test
    fun `单换行不分段空行才分段`() {
        val segments = ProseSegments.of("甲行。\n乙行。")
        assertEquals("单换行留在同一段里（行结构不丢）", 1, segments.size)
        assertEquals("甲行。\n乙行。", segments.first().text)
        assertEquals(2, ProseSegments.of("甲行。\n\n乙行。").size)
    }

    @Test
    fun `超长段在句末切开且不丢字`() {
        val sentence = "这是一个句子。"
        val paragraph = sentence.repeat(700)
        val segments = ProseSegments.of(paragraph)
        assertTrue("应被切成多段", segments.size > 1)
        assertTrue(segments.all { it.text.length <= ProseSegments.MAX_SEGMENT_CHARS })
        assertTrue("每片都应在句末收口", segments.dropLast(1).all { it.text.endsWith("。") })
        assertEquals("拼回去逐字等于原文", paragraph, segments.joinToString("") { it.text })
        assertEquals(listOf(1, 2, 3), segments.map { it.index })
    }

    @Test
    fun `空输入与纯空白给空段落`() {
        assertTrue(ProseSegments.of("").isEmpty())
        assertTrue(ProseSegments.of("   \n\n \t \n").isEmpty())
        assertEquals(0, ProseSegments.content("").totalChars)
    }

    @Test
    fun `统计与结构树由原文复算`() {
        val content = ProseSegments.content("# 总标题\n\n正文一句。第二句！\n\n## 小节\n\n第三句。")
        val stats = TextStats.of(content)
        assertEquals(content.totalChars, stats.chars)
        assertEquals(content.segments.size, stats.segmentCount)
        assertEquals(3, stats.sentenceCount)
        assertEquals(listOf(1, 2), stats.outline.map { it.level })
        assertEquals(listOf("总标题", "小节"), stats.outline.map { it.title })
        assertEquals(listOf(1, 3), stats.outline.map { it.segmentIndex })
    }

    @Test
    fun `小数点不被当成句末`() {
        assertEquals(listOf("增长 3.14 倍。"), TextStats.sentencesOf("增长 3.14 倍。"))
        assertEquals(2, TextStats.sentencesOf("第一句。第二句。").size)
    }

    @Test
    fun `重复段被点名而不是被删`() {
        val content = ProseSegments.content("同一句话。\n\n同一句话。\n\n另一句。")
        val stats = TextStats.of(content)
        assertEquals(listOf(2), stats.duplicateSegments)
        assertEquals("原文一段不少", 3, content.segments.size)
    }

    @Test
    fun `词频是确定性计数且可复算`() {
        val content = ProseSegments.content("门店销售回升。门店销售持平。east store east")
        val a = TextStats.of(content)
        val b = TextStats.of(content)
        assertEquals(a.topTerms, b.topTerms)
        val store = a.topTerms.firstOrNull { it.term == "门店" }
        assertTrue("二元组「门店」应被数到", store != null && store.count == 2)
        val east = a.topTerms.firstOrNull { it.term == "east" }
        assertTrue("拉丁词应小写归一后计数", east != null && east.count == 2)
        assertEquals("topN 是上限不是补零", 3, TextStats.of(content, topN = 3).topTerms.size)
    }

    @Test
    fun `抽取式要点逐字回指且排序确定`() {
        val content = ProseSegments.content(
            "门店销售在本季度回升。东城店贡献最大。\n\n西城店持平，库存周转加快。门店销售结构改善。",
        )
        val points = ExtractivePoints.of(content, limit = 3)
        assertEquals(3, points.size)
        val byIndex = content.segments.associateBy { it.index }
        for (p in points) {
            val segment = byIndex.getValue(p.segmentIndex)
            assertTrue("引文必须是该段逐字子串：${p.quote}", segment.text.contains(p.quote))
            assertTrue("理由要写出打分事实", p.why.contains("命中高频词") && p.why.contains("长度"))
        }
        assertEquals("同输入同输出", points, ExtractivePoints.of(content, limit = 3))
        assertTrue("分数降序", points.zipWithNext().all { (x, y) -> x.score >= y.score })
        assertTrue(ExtractivePoints.of(content, limit = 0).isEmpty())
        assertTrue(ExtractivePoints.of(TextContent(emptyList())).isEmpty())
    }

    @Test
    fun `形状闸三档各带读数且两者皆无时拒绝`() {
        val table = TextShape.decide(12, 5, 0, "xlsx")
        assertEquals(ContentShape.TABLE, table.shape)
        assertTrue(table.reason.contains("12 行") && table.reason.contains("正文 0 字"))
        val prose = TextShape.decide(0, 0, 800, "txt")
        assertEquals(ContentShape.PROSE, prose.shape)
        assertTrue(prose.reason.contains("800 字"))
        val mixed = TextShape.decide(12, 5, 800, "docx")
        assertEquals(ContentShape.MIXED, mixed.shape)
        assertTrue(mixed.reason.contains("结构化统计与正文语义分析统一进入报告链"))
        val error = runCatching { TextShape.decide(0, 0, 0, "txt") }.exceptionOrNull()
        assertTrue("两者都读不出要拒绝并说清", error is IllegalArgumentException)
        assertTrue(error!!.message!!.contains("既解析不出表格也读不出正文"))
    }

    @Test
    fun `用户覆盖要说清原判不静默改判`() {
        val original = TextShape.decide(0, 0, 800, "txt")
        val same = TextShape.override(original, ContentShape.PROSE)
        assertEquals(original, same)
        val forced = TextShape.override(original, ContentShape.TABLE)
        assertEquals(ContentShape.TABLE, forced.shape)
        assertTrue(forced.reason.contains("用户覆盖") && forced.reason.contains("原判 PROSE"))
    }
}