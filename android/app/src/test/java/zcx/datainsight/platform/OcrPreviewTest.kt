package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 预览与落库之间那一层的判据（D3-D-056 第 4 条）。
 *
 * 两件最容易失手的事各钉一次：
 *   ① **改一格不许顺手改到别的格**（矩阵共享同一行引用时会串）；
 *   ② **写 CSV 不许把一格劈成两格**——单元格里有逗号 / 引号 / 换行是常态，
 *      不转义就是把"错数据"灌进报告（D3-D-053 那条老账在 OCR 上的具体形状）。
 */
class OcrPreviewTest {

    private val grid = OcrGrid(
        header = listOf("门店", "销量"),
        rows = listOf(listOf("东店", "120"), listOf("西店", "88")),
        uncertain = listOf(listOf(false, true), listOf(false, false)),
        notes = listOf("ML Kit 不给逐字置信度"),
        blocks = 6,
        rejected = 0,
        columns = 2,
        partialRows = 0,
    )

    @Test
    fun `预览起自重建结果 等宽且未确认矩阵平行`() {
        val p = OcrPreview.of(grid, "di-ocr-a.jpg")
        assertEquals(2, p.columns)
        assertEquals(2, p.rows.size)
        assertEquals(1, p.unconfirmed())
        assertEquals("di-ocr-a.jpg", p.source)
        assertTrue(p.notes.isNotEmpty())
    }

    @Test
    fun `预览保留 OCR 原始文字且可编辑`() {
        val p = OcrPreview.of(grid, "di-ocr-a.jpg", "东店 120\n西店 88")
        assertEquals("东店 120\n西店 88", p.rawText)
        assertEquals("修订后的文字", p.withRawText("修订后的文字").rawText)
    }

    @Test
    fun `重建缺过一列时预览补齐 且补出来的那格默认按未确认算`() {
        val ragged = grid.copy(
            header = listOf("门店", "销量", "金额"),
            rows = listOf(listOf("东店", "120"), listOf("西店", "88", "3,400")),
            uncertain = listOf(listOf(false, false), listOf(false, false, false)),
            columns = 3,
        )
        val p = OcrPreview.of(ragged, "di-ocr-b.jpg")
        assertEquals(3, p.rows[0].size)
        assertEquals("", p.rows[0][2])
        assertTrue("短掉的那一格是漏读，不是空值——必须挂未确认", p.uncertain[0][2])
        assertFalse(p.uncertain[1][2])
    }

    @Test
    fun `改一格只动那一格 并把它的未确认摘掉`() {
        val p = OcrPreview.of(grid, "di-ocr-a.jpg").withCell(0, 1, "121")
        assertEquals("121", p.cell(0, 1))
        assertEquals("原行不许被顺手改掉", "东店", p.cell(0, 0))
        assertEquals("另一行不受影响", "88", p.cell(1, 1))
        assertEquals("用户确认过 ⇒ 这一格不再是未确认", 0, p.unconfirmed())
    }

    @Test
    fun `越界改格是空操作 不悄悄扩矩阵`() {
        val p = OcrPreview.of(grid, "di-ocr-a.jpg")
        assertEquals(p, p.withCell(9, 0, "x"))
        assertEquals(p, p.withHeader(9, "x"))
        assertEquals(p, p.withRowRemoved(9))
    }

    @Test
    fun `改表头 补一行 删一行`() {
        val p = OcrPreview.of(grid, "di-ocr-a.jpg")
            .withHeader(0, "门店名称")
            .withRowAdded()
        assertEquals("门店名称", p.header[0])
        assertEquals(3, p.rows.size)
        assertEquals(2, p.rows[2].size)
        assertEquals(2, p.withRowRemoved(0).rows.size)
    }

    @Test
    fun `CSV 普通表 一行一条 末尾留换行`() {
        val csv = OcrCsv.render(listOf("门店", "销量"), listOf(listOf("东店", "120")))
        assertEquals("门店,销量\n东店,120\n", csv)
    }

    @Test
    fun `CSV 含逗号引号换行的字段必须整体加引号 内部引号翻倍`() {
        val csv = OcrCsv.render(
            listOf("备注"),
            listOf(listOf("东,店"), listOf("说\"好\"的"), listOf("两\n行")),
        )
        val lines = csv.split('\n').filter { it.isNotEmpty() }
        assertEquals("备注", lines[0])
        assertEquals("\"东,店\"", lines[1])
        assertEquals("\"说\"\"好\"\"的\"", lines[2])
        assertTrue("换行在引号里，所以整条记录占两行", lines.size > 3)
    }

    @Test
    fun `CSV 首尾空白与空串各写各的`() {
        val csv = OcrCsv.render(listOf(" a "), listOf(listOf(""), listOf("b")))
        val first = csv.lineSequence().first()
        assertEquals("\" a \"", first)
        assertTrue("空串就是两个分隔符之间什么都没有", csv.contains("\n\n"))
    }

    @Test
    fun `未确认计数与预览矩阵同源 改一格就少一格`() {
        val p = OcrPreview.of(grid, "di-ocr-a.jpg")
        assertEquals(1, OcrCsv.unconfirmedLeft(p.uncertain, p.rows))
        assertEquals(0, OcrCsv.unconfirmedLeft(p.withCell(0, 1, "121").uncertain, p.withCell(0, 1, "121").rows))
    }
}
