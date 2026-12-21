package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 进程内那一路的智能体档案（D7 `T-AGENT-PROFILE-LOCAL-1`）。
 *
 * 立案现场：引擎起不来时概览页闸死分析（`agents` 只有引擎一个出处）。这一组钉的是那份本机档案的形状，
 * 以及"它不会被当成引擎方法名发出去"这一条——后者是把它塞进 `agents` 之后新长出来的风险。
 */
class InProcessAgentsTest {
    @Test
    fun 档案的编号认进程内那一路且有报告与追问入口() {
        val p = InProcessAgents.profile()
        assertEquals(AnalysisPaths.IN_PROCESS_AGENT_ID, p.id)
        assertTrue("canReport 为假时界面不给「开始分析」", p.canReport)
        assertTrue("追问方法位留空会被判成「这个智能体没有追问能力」", p.followupMethod.isNotEmpty())
        assertEquals("AI 生成（进程内）", p.name)
    }

    @Test
    fun 不替core编工具面() {
        val p = InProcessAgents.profile()
        assertTrue("core 声明的是能力面，不是这个智能体自带的工具清单", p.toolFace.isEmpty())
    }

    @Test
    fun 方法名不像引擎方法名() {
        val p = InProcessAgents.profile()
        for (method in listOf(p.reportMethod, p.followupMethod)) {
            assertFalse("长得像引擎方法名就会被 Node 那一路原样发出去：$method", method.startsWith("stragent_"))
            assertFalse("长得像引擎方法名就会被 Node 那一路原样发出去：$method", method.startsWith("insight_"))
        }
    }

    @Test
    fun 分流按这份档案的编号认进程内() {
        assertTrue(AnalysisPaths.fromProcessIn(InProcessAgents.profile().id))
    }
}
