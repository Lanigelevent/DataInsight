package zcx.datainsight.platform.dataset

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.DatasetSummary

class DatasetMetricsTest {
    private fun summary(
        rows: Int = 0,
        columns: Int = 0,
        proseChars: Int = 0,
        tableCount: Int = 0,
        imageCount: Int = 0,
        ocrImageCount: Int = 0,
    ) = DatasetSummary(
        datasetId = "ds_000000000000",
        name = "方案.docx",
        rows = rows,
        columns = columns,
        importedAt = 1L,
        hasTime = false,
        format = "docx",
        proseChars = proseChars,
        tableCount = tableCount,
        imageCount = imageCount,
        ocrImageCount = ocrImageCount,
    )

    @Test
    fun `新记录显示表格张数正文与图片数而不是行列`() {
        val text = DatasetMetricsWording.shape(summary(rows = 26, columns = 4, proseChars = 43000, tableCount = 18, imageCount = 74, ocrImageCount = 32))
        assertEquals("表格 18 张 · 文字 43000 字 · 图片 74 张（OCR 32 张）", text)
        assertFalse(text.contains("行 ×"))
    }

    @Test
    fun `未 OCR 的图片如实说未 OCR 且旧记录不再显示行列`() {
        assertEquals(
            "文字 120 字 · 图片 3 张（未 OCR）",
            DatasetMetricsWording.shape(summary(proseChars = 120, imageCount = 3)),
        )
        val legacyMixed = DatasetMetricsWording.shape(summary(rows = 26, columns = 4, proseChars = 43000))
        assertEquals("表格张数未记录 · 文字 43000 字", legacyMixed)
        assertFalse(legacyMixed.contains("行 ×"))
        assertEquals("表格 1 张", DatasetMetricsWording.shape(summary(rows = 2, columns = 2)))
        assertEquals("表格 1 张", DatasetMetricsWording.shape(summary(rows = 2, columns = 2, tableCount = 1)))
        assertEquals(
            "表格 18 张 · 图片 74 张（OCR 74 张）",
            DatasetMetricsWording.structure(18, 74, 74),
        )
    }

    @Test
    fun `纯表格旧记录按一张计且汇总与卡片同口径`() {
        assertEquals(1, DatasetMetricsWording.effectiveTableCount(zcx.datainsight.platform.DatasetContentKind.TABLE, 0))
        assertEquals(2, DatasetMetricsWording.effectiveTableCount(zcx.datainsight.platform.DatasetContentKind.TABLE, 2))
        assertEquals(0, DatasetMetricsWording.effectiveTableCount(zcx.datainsight.platform.DatasetContentKind.PROSE, 0))
        assertEquals(0, DatasetMetricsWording.effectiveTableCount(zcx.datainsight.platform.DatasetContentKind.MIXED, 0))
        val sample = summary(rows = 12, columns = 5, tableCount = 0)
        assertEquals(1, DatasetMetricsWording.effectiveTableTotal(listOf(sample)))
        assertEquals("表格 1 张", DatasetMetricsWording.shape(sample))
        val prose = summary(rows = 0, columns = 0, proseChars = 120, tableCount = 0)
        assertEquals(0, DatasetMetricsWording.effectiveTableTotal(listOf(prose)))
    }

    @Test
    fun `计数合法性拒绝负数与 OCR 超过图片总数`() {
        assertTrue(DatasetMetrics(18, 74, 32).isValid())
        assertTrue(DatasetMetrics(0, 0, 0).isValid())
        assertFalse(DatasetMetrics(-1, 0, 0).isValid())
        assertFalse(DatasetMetrics(0, 2, 3).isValid())
    }
}
