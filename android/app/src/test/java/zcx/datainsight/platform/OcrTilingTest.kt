package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OcrTilingTest {
    private fun block(text: String, left: Int, top: Int, right: Int = left + 80, bottom: Int = top + 60) =
        OcrBlock(text, left, top, right, bottom)

    @Test
    fun `4200 长图切成三条有重叠的条带且首尾对齐`() {
        val ws = OcrTiling.windows(4200)
        assertEquals(listOf(TileWindow(0, 1600), TileWindow(1400, 3000), TileWindow(2800, 4200)), ws)
        assertTrue(ws.zipWithNext().all { (a, b) -> b.top < a.bottom })
    }

    @Test
    fun `2000 高图两条带 短图一条带`() {
        assertEquals(listOf(TileWindow(0, 1600), TileWindow(1400, 2000)), OcrTiling.windows(2000))
        assertEquals(listOf(TileWindow(0, 1200)), OcrTiling.windows(1200))
    }

    @Test
    fun `重叠区同一行两次出现只留一份`() {
        val a = TileWindow(0, 1600)
        val b = TileWindow(1400, 3000)
        val rowA = listOf(block("East", 40, 1500), block("2026-01", 300, 1500), block("1200", 600, 1500))
        val rowB = listOf(block("East", 40, 100), block("2026-01", 300, 100), block("1200", 600, 100))
        val merged = OcrTiling.merge(listOf(a to rowA, b to rowB), 3000)
        assertEquals(3, merged.size)
        assertEquals(1500, merged.first().top)
        assertEquals(3, merged.map { it.left }.distinct().size)
    }

    @Test
    fun `切边半块从一侧丢弃 相邻条带补全`() {
        val a = TileWindow(0, 1600)
        val b = TileWindow(1400, 3000)
        val clippedA = listOf(block("East", 40, 1590, bottom = 1600))
        val fullB = listOf(block("East", 40, 190, bottom = 250))
        val merged = OcrTiling.merge(listOf(a to clippedA, b to fullB), 3000)
        assertEquals(1, merged.size)
        assertEquals(1590, merged.single().top)
        assertEquals(1650, merged.single().bottom)
    }

    @Test
    fun `4200 长图分页合并后仍拼回三列三十六行`() {
        val windows = OcrTiling.windows(4200)
        val rows = 37 // header + 36 data
        val texts = (0 until rows).map { r -> listOf("A$r", "B$r", "C$r") }
        val lefts = listOf(40, 300, 600)
        val tiles = windows.map { w ->
            val blocks = ArrayList<OcrBlock>()
            for (r in 0 until rows) {
                val top = 20 + r * 110
                val bottom = top + 60
                if (top >= w.bottom || bottom <= w.top) continue
                val localTop = top - w.top
                val localBottom = bottom - w.top
                val clippedTop = w.top > 0 && localTop <= 1
                val clippedBottom = w.bottom < 4200 && localBottom >= (w.bottom - w.top) - 1
                for ((i, t) in texts[r].withIndex()) {
                    blocks.add(
                        OcrBlock(
                            text = t,
                            left = lefts[i],
                            top = if (clippedTop) 0 else localTop,
                            right = lefts[i] + 80,
                            bottom = if (clippedBottom) w.bottom - w.top else localBottom,
                        ),
                    )
                }
            }
            w to blocks
        }
        val merged = OcrTiling.merge(tiles, 4200)
        val grid = OcrTable.build(merged)
        assertEquals(3, grid.columns)
        assertEquals(36, grid.rows.size)
        assertEquals(0, grid.partialRows)
        assertEquals("A0", grid.header[0])
        assertEquals("C0", grid.header[2])
    }
}
