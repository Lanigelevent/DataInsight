package zcx.datainsight.platform.text

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T2：模型总结报告的宿主形状。钉住：
 * ① 性质句单源（界面与导出念同一句，不许改写成"已核"）；
 * ② 已核/未核分开计数且逐条带理由，未核不被藏进正文；
 * ③ 失败块点名（材料不完整这件事不能静默）；
 * ④ 结构缺数据整段不出现（不留空标题）。
 */
class TextSummaryReportTest {

    private fun report(
        points: List<CheckedPoint> = emptyList(),
        numbers: List<CheckedNumber> = emptyList(),
        failed: List<Int> = emptyList(),
    ) = TextSummaryReport(
        kind = TextReportKind.SUMMARY,
        datasetId = "ds-test",
        datasetName = "演示.txt",
        channelLabel = "本机模型（本地推理）",
        model = "qwen3-1.7b",
        summary = "这份材料讲了门店客流与开店计划。",
        points = points,
        numbers = numbers,
        failedChunks = failed,
        route = "map-reduce",
        chunkCount = 4,
        durationMs = 12_300,
        totalTokens = 1_234,
        generatedAt = 1_700_000_000_000,
    )

    private val verified = CheckedPoint("客流上升", "客流", 1, CiteState.VERIFIED, "段 1 逐字命中")
    private val unchecked = CheckedPoint("改写", "客流上升了", 1, CiteState.UNCHECKED, "段 1 内未逐字命中")

    @Test
    fun `性质句在文首且单源`() {
        val md = report(listOf(verified)).markdown()
        assertTrue("性质句必须随文带走", md.contains("> ${TextSummaryReport.NATURE_LINE}"))
        assertEquals(
            "性质句只许有一处定义",
            1,
            md.lines().count { it == "> ${TextSummaryReport.NATURE_LINE}" },
        )
    }

    @Test
    fun `已核未核分开计数并逐条带理由`() {
        val r = report(listOf(verified, unchecked))
        val md = r.markdown()
        assertTrue("计数行不对", md.contains("## 要点回指（2 条 · 已核 1 · 未核 1）"))
        assertTrue("已核条目不标理由", md.contains("- 段 1 · 已核：客流上升"))
        assertTrue("未核条目必须带理由", md.contains("- 段 1 · 未核（段 1 内未逐字命中）：改写"))
        assertEquals(1, r.verifiedPoints.size)
        assertEquals(1, r.uncheckedPoints.size)
    }

    @Test
    fun `失败块点名且可重试提示在场`() {
        val md = report(failed = listOf(1, 3)).markdown()
        assertTrue("失败块必须点名（块号 1 起始给人读）", md.contains("- 失败块：第 2 块、第 4 块"))
        assertTrue("失败可重试要讲清", md.contains("缓存会跳过已完成块"))
        assertTrue("副行必须点出缺块", report(failed = listOf(1)).caption().contains("1 块失败"))
    }

    @Test
    fun `caption 用档位中文名而不是枚举字面`() {
        /* 真机 ed1517dc 后一轮抓到：`$kind.label` 少了花括号，屏上显示「SUMMARY.label」。 */
        val c = report().caption()
        assertTrue("caption 必须是档位中文名：$c", c.contains("内容摘要"))
        assertFalse("caption 不许漏出枚举字面：$c", c.contains("SUMMARY") || c.contains(".label"))
    }

    @Test
    fun `缺数据整段不出现`() {
        val md = report().markdown()
        assertFalse("没有要点时不许留空标题", md.contains("## 要点回指"))
        assertFalse("没有数字时不许留空标题", md.contains("## 数字回指"))
        assertFalse("无失败块时不出现失败行", md.contains("- 失败块"))
        assertTrue("摘要区必须在", md.contains("## 摘要（模型生成）"))
    }
}
