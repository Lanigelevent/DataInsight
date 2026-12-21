package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OcrGeometryMeasurementTest {
    private fun block(left: Int, top: Int = 0, height: Int = 20) =
        OcrBlock("x", left, top, left + 80, top + height)

    @Test
    fun `长截图两列测量给出列边界与真正换列间隙`() {
        val measured = OcrGeometry.measureColumns(
            listOf(block(40), block(50), block(300), block(310)),
            OcrTable.GAP_HEIGHT_FACTOR,
        )
        assertEquals(2, measured.columnCount)
        assertEquals(45.0, measured.edges[0], 1e-9)
        assertEquals(305.0, measured.edges[1], 1e-9)
        assertEquals(20.0, measured.medianHeight, 1e-9)
        assertEquals(listOf(10.0, 250.0, 10.0), measured.adjacentGaps)
        assertEquals(listOf(250.0), measured.splitGaps)
    }

    @Test
    fun `截图缩放时字高与间隙同量纲变化 列数不变`() {
        val base = listOf(block(40), block(50), block(300), block(310))
        val scaled = base.map { it.copy(left = it.left * 2, right = it.right * 2, top = it.top * 2, bottom = it.bottom * 2) }
        val a = OcrGeometry.measureColumns(base, OcrTable.GAP_HEIGHT_FACTOR)
        val b = OcrGeometry.measureColumns(scaled, OcrTable.GAP_HEIGHT_FACTOR)
        assertEquals(a.columnCount, b.columnCount)
        assertEquals(a.medianHeight * 2, b.medianHeight, 1e-9)
        assertEquals(a.splitGaps.single() * 2, b.splitGaps.single(), 1e-9)
    }

    @Test
    fun `空输入不编列边界`() {
        val measured = OcrGeometry.measureColumns(emptyList(), OcrTable.GAP_HEIGHT_FACTOR)
        assertEquals(0, measured.columnCount)
        assertTrue(measured.edges.isEmpty())
        assertTrue(measured.splitGaps.isEmpty())
    }
}
