package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.RunIdentityCoordinator

/**
 * 标识同源性（决策 D-1）：报告构造侧与追问放行侧必须从同一个出处取值。
 *
 * 批 CT-1-f 把两路开关退役之后这一组**更要留着**：少了一条路不等于少了一处取值点，
 * 只要构造侧与放行侧各写各的字符串，症状仍然是"每次追问都被误拒"（长得像追问逻辑坏了）。
 */
class AgentIdProvenanceTest {
    private val catalog = "str_agent"

    private fun reportProducedBy(agentId: String) = AgentReport(
        // `?: ""` 与历史那侧 `optString("agentId", "")` 同形：缺值只有一种约定，不许一侧空串一侧 null。
        agentId = agentId,
        agentName = "报告智能体",
        datasetId = "ds-1",
        datasetName = "样本表",
        goal = "看看分布",
        report = "## 分析要点\n\n正文。",
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "2026-11-08 15:30",
    )

    @Test
    fun `两侧同取一个出处时那份报告的追问被放行`() {
        val report = reportProducedBy(AnalysisPaths.IN_PROCESS_AGENT_ID)
        assertNull(RunIdentityCoordinator.followupRefusal(report, AnalysisPaths.IN_PROCESS_AGENT_ID, "ds-1"))
    }

    @Test
    fun `只改一侧就会被误拒——这正是同源性要锁的那件事`() {
        val report = reportProducedBy(AnalysisPaths.IN_PROCESS_AGENT_ID)
        assertNotNull(
            "放行判定改拿目录 id ⇒ 每次追问被拒（症状像追问逻辑坏了）",
            RunIdentityCoordinator.followupRefusal(report, catalog, "ds-1"),
        )
    }

    @Test
    fun `认由谁生成只认那枚标识不认目录里的名字`() {
        assertFalse(AnalysisPaths.fromProcessIn(catalog))
        assertTrue(AnalysisPaths.fromProcessIn(AnalysisPaths.IN_PROCESS_AGENT_ID))
        assertFalse(AnalysisPaths.fromProcessIn(null))
    }

    @Test
    fun `路径 slug 与设备侧镜像逐字同源`() {
        // 诊断包 config 与设备侧词表都认这一串；改了它而不同批改镜像，读数就会对不上号。
        assertEquals("in-process", AnalysisPaths.IN_PROCESS_SLUG)
        assertFalse("slug 不是 agent 标识：两者各管一件事，不许合成一个", AnalysisPaths.IN_PROCESS_SLUG == AnalysisPaths.IN_PROCESS_AGENT_ID)
    }
}
