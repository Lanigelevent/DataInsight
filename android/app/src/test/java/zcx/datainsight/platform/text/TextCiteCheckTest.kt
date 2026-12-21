package zcx.datainsight.platform.text

import com.stragent.core.ai.TextNumberAnchor
import com.stragent.core.ai.TextPoint
import com.stragent.core.dataset.TextContent
import com.stragent.core.dataset.TextSegment
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * T2：引文与数字的机检回指。钉住三件事：
 * ① 逐字命中才 VERIFIED——改写、跨段、越界、空引文都落 UNCHECKED（不冒充"已核"）；
 * ② 每条都给出可读理由（why 不许为空）；
 * ③ 数字锚点按段区间核，「段 N」单段与「段 N-M」区间是同一把尺子。
 */
class TextCiteCheckTest {

    private val content = TextContent(
        listOf(
            TextSegment(1, "门店本月客流 12,900 人次，同比上升。"),
            TextSegment(2, "促销带来的新客占三成。"),
            TextSegment(3, "管理层计划下季度再开两家门店。"),
        ),
    )

    @Test
    fun `逐字命中的引文是已核`() {
        val checked = TextCiteCheck.points(content, listOf(TextPoint("客流上升", "客流", 1)))
        assertEquals(CiteState.VERIFIED, checked.single().state)
        assertEquals("段 1 逐字命中", checked.single().why)
    }

    @Test
    fun `改写或跨段的引文落未核`() {
        val checked = TextCiteCheck.points(
            content,
            listOf(
                TextPoint("改写", "客流上升了", 1), // 原文是「同比上升」，不是「上升了」
                TextPoint("跨段", "三成。管理层", 2), // 跨段拼接
            ),
        )
        assertEquals(CiteState.UNCHECKED, checked[0].state)
        assertEquals(CiteState.UNCHECKED, checked[1].state)
    }

    @Test
    fun `段号越界与空引文都落未核且理由非空`() {
        val checked = TextCiteCheck.points(
            content,
            listOf(
                TextPoint("越界", "门店", 99),
                TextPoint("空", "", 1),
            ),
        )
        assertEquals(CiteState.UNCHECKED, checked[0].state)
        assertEquals(CiteState.UNCHECKED, checked[1].state)
        for (c in checked) {
            org.junit.Assert.assertTrue("未核必须给理由：$c", c.why.isNotBlank())
        }
    }

    @Test
    fun `引文首尾空白容忍`() {
        val checked = TextCiteCheck.points(content, listOf(TextPoint("空白", "  客流  ", 1)))
        assertEquals(CiteState.VERIFIED, checked.single().state)
    }

    @Test
    fun `数字锚点按段区间核`() {
        val checked = TextCiteCheck.numbers(
            content,
            listOf(
                TextNumberAnchor("12,900", "段 1"),
                TextNumberAnchor("三成", "段 2-3"),
                TextNumberAnchor("12,900", "段 3"), // 段 3 没有这个数
                TextNumberAnchor("999", "读不出"), // 锚点坏
            ),
        )
        assertEquals(CiteState.VERIFIED, checked[0].state)
        assertEquals(CiteState.VERIFIED, checked[1].state)
        assertEquals(CiteState.UNCHECKED, checked[2].state)
        assertEquals(CiteState.UNCHECKED, checked[3].state)
        for (c in checked) {
            org.junit.Assert.assertTrue("未核必须给理由：$c", c.why.isNotBlank())
        }
    }
}
