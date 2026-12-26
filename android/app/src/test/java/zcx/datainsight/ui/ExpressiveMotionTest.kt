package zcx.datainsight.ui

import androidx.compose.animation.core.SnapSpec
import androidx.compose.animation.core.SpringSpec
import org.junit.Assert.assertTrue
import org.junit.Test

/** V3 Expressive 动效：正常走弹簧，系统关闭动画时必须退回 snap；M3 MotionScheme 由主题接管。 */
class ExpressiveMotionTest {
    @Test
    fun `正常动效返回弹簧规格`() {
        val spec = motionSpringOrSnap<Float>(AppMotion())
        assertTrue("正常动效应为 SpringSpec，实际 ${spec.javaClass.simpleName}", spec is SpringSpec)
    }

    @Test
    fun `减少动效返回 snap 规格`() {
        val spec = motionSpringOrSnap<Float>(AppMotion.Reduced)
        assertTrue("减少动效必须为 SnapSpec，实际 ${spec.javaClass.simpleName}", spec is SnapSpec)
        assertTrue(MotionPolicy.motionFor(false).mediumMs == 0)
    }
}
