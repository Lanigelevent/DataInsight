package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** I-8（2026-12-29）：图片 OCR 解码像素预算纯层判据。 */
class OcrPixelBudgetTest {
    @Test
    fun `常见相机照在预算内`() {
        assertEquals(12_000_000L, OcrPixelBudget.pixelsOf(4000, 3000))
        assertFalse(OcrPixelBudget.exceeded(4000, 3000))
    }

    @Test
    fun `恰在边界不算超限，超一像素就拒绝`() {
        assertFalse(OcrPixelBudget.exceeded(6000, 4000))
        assertTrue(OcrPixelBudget.exceeded(6001, 4000))
    }

    @Test
    fun `未知或非法尺寸按 0 像素不误拒`() {
        assertEquals(0L, OcrPixelBudget.pixelsOf(0, 3000))
        assertEquals(0L, OcrPixelBudget.pixelsOf(-1, 3000))
        assertFalse(OcrPixelBudget.exceeded(0, 0))
    }

    @Test
    fun `降采样倍数取 2 的幂且压到预算内`() {
        assertEquals(1, OcrPixelBudget.sampleSizeFor(1000, 1000))
        assertEquals(2, OcrPixelBudget.sampleSizeFor(12000, 8000))
        val sample = OcrPixelBudget.sampleSizeFor(20000, 20000)
        assertTrue(sample > 1)
        assertFalse(OcrPixelBudget.exceeded(20000 / sample, 20000 / sample))
    }
}
