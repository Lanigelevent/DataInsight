package zcx.datainsight.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class MotionPolicyTest {
    @Test
    fun `系统关闭动画时全站动效令牌归零`() {
        val reduced = MotionPolicy.motionFor(enabled = false)
        assertEquals(AppMotion.Reduced, reduced)
        assertEquals(0, reduced.fastMs)
        assertEquals(0, reduced.mediumMs)
        assertEquals(0, reduced.slowMs)
        assertEquals(0, reduced.staggerMs)
    }

    @Test
    fun `正常动画时保持既有令牌与节奏`() {
        val normal = MotionPolicy.motionFor(enabled = true)
        assertEquals(AppMotion(), normal)
        assertEquals(140, normal.fastMs)
        assertEquals(240, normal.mediumMs)
        assertEquals(420, normal.slowMs)
        assertEquals(45, normal.staggerMs)
    }
}
