package zcx.datainsight

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AnalysisForegroundServiceTest {
    @Test
    fun `首轮启动末轮停止 重叠运行不提前收前台保护`() {
        val counter = ActiveRunCounter()

        assertTrue("第一轮必须启动前台服务", counter.begin())
        assertFalse("第二轮不能重复启动", counter.begin())
        assertFalse("第一轮结束不能停掉第二轮的前台保护", counter.end())
        assertTrue("最后一轮结束才停止", counter.end())
        assertTrue("全部结束后新一轮可重新启动", counter.begin())
    }

    @Test
    fun `多余结束调用归零 不把下一轮卡在负计数`() {
        val counter = ActiveRunCounter()

        assertTrue(counter.begin())
        assertTrue(counter.end())
        assertTrue("没有在途运行时的结束调用必须安全归零", counter.end())
        assertTrue(counter.begin())
        assertTrue(counter.end())
    }
}
