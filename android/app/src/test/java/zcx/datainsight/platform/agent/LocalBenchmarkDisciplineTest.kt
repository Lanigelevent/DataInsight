package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalBenchmarkDisciplineTest {
    @Test
    fun `数字题面追加格式纪律，无数字题面不追加`() {
        assertEquals("", LocalBenchmarkDiscipline.suffixFor("请判断这条评论的情感，只输出正面"))
        val suffix = LocalBenchmarkDiscipline.suffixFor("2 和 3 的合计是多少？只输出数字。")
        assertTrue(suffix.startsWith("\n"))
        assertTrue(suffix.contains("本地数字格式纪律"))
        assertTrue(suffix.contains("不要加千分位逗号"))
        assertTrue(suffix.contains("去掉无意义的末尾零"))
    }
}
