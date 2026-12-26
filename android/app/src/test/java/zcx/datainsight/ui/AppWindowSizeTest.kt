package zcx.datainsight.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** V3 自适应断点：与官方 WindowSizeClass 的 600/840dp 口径一致，覆盖边界值与矮屏。 */
class AppWindowSizeTest {
    @Test
    fun `600 与 840dp 边界按官方窗口尺寸类切换导航与双栏`() {
        val compact = appWindowSizeOf(599, 900)
        assertTrue(compact.isCompactWidth)
        assertFalse(compact.useNavigationRail)
        assertFalse(compact.isTwoPaneWidth)

        val medium = appWindowSizeOf(600, 900)
        assertTrue(medium.isMediumWidth)
        assertTrue(medium.useNavigationRail)
        assertFalse(medium.isTwoPaneWidth)

        val expanded = appWindowSizeOf(840, 900)
        assertTrue(expanded.isExpandedWidth)
        assertTrue(expanded.useNavigationRail)
        assertTrue(expanded.isTwoPaneWidth)

        val wide = appWindowSizeOf(1200, 800)
        assertTrue(wide.isExpandedWidth)
        assertTrue(wide.useNavigationRail)
        assertTrue(wide.isTwoPaneWidth)
        assertEquals(1200, wide.widthDp)
    }

    @Test
    fun `矮屏识别覆盖横屏与分屏且 480dp 为边界`() {
        assertTrue(appWindowSizeOf(891, 420).isCompactHeight)
        assertTrue(appWindowSizeOf(600, 479).isCompactHeight)
        assertFalse(appWindowSizeOf(600, 480).isCompactHeight)
        assertTrue(appWindowSizeOf(891, 420).useNavigationRail)
    }

    @Test
    fun `官方 WindowSizeClass 对尺寸给出对应宽度类`() {
        assertTrue(appWindowSizeOf(360, 800).sizeClass.isWidthAtLeastBreakpoint(0))
        assertFalse(appWindowSizeOf(360, 800).sizeClass.isWidthAtLeastBreakpoint(600))
        assertTrue(appWindowSizeOf(600, 800).sizeClass.isWidthAtLeastBreakpoint(600))
        assertFalse(appWindowSizeOf(600, 800).sizeClass.isWidthAtLeastBreakpoint(840))
        assertTrue(appWindowSizeOf(840, 800).sizeClass.isWidthAtLeastBreakpoint(840))
    }
}
