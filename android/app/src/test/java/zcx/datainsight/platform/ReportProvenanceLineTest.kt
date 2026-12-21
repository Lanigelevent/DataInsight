package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.ProvenanceVerdict
import zcx.datainsight.platform.agent.SemanticDefinitions

/** 第 23 格「数字回溯」进归档 Markdown 的那一行（决策 A2 / D-4 · `provenance-consumed` 的运行时凭据）。 */
class ReportProvenanceLineTest {
    private fun reportWith(verdict: ProvenanceVerdict?) = AgentReport(
        agentId = "stragent-in-process",
        agentName = "AI 生成（进程内）",
        datasetId = "ds-1",
        datasetName = "渠道表",
        goal = "看看渠道差异",
        report = "## 关键数字\n\n- 线上 = 22（2 行）",
        steps = emptyList(),
        calls = 0,
        failed = 0,
        degraded = false,
        generatedAt = "2026-11-08 15:43",
        provenance = verdict,
        semanticContext = SemanticDefinitions.context(),
    )

    @Test
    fun 没交裁决时不写这一行也不冒充() {
        val markdown = ReportExport.auxiliary(reportWith(null))
        assertFalse("缺位就整段不出现，与既有「不留空标题」的口径一致", markdown.contains("数字回溯"))
    }

    @Test
    fun 三档各自写自己那句话() {
        for (verdict in ProvenanceVerdict.values()) {
            val line = ReportExport.auxiliary(reportWith(verdict)).lineSequence()
                .firstOrNull { it.startsWith("- 数字回溯：") }
            assertEquals("档位「${verdict.name}」要有一行归档说法", "- 数字回溯：${verdict.words}", line)
        }
    }

    @Test
    fun 没有可核对的数绝不被写成通过() {
        val skipped = ReportExport.auxiliary(reportWith(ProvenanceVerdict.SKIPPED))
        assertTrue("SKIPPED 的说法要自带「不代表通过」", skipped.contains("不代表通过"))
        val passed = ReportExport.auxiliary(reportWith(ProvenanceVerdict.PASSED))
        assertFalse("两档不许共用同一句话，否则读者分不出「没核对」与「核对过」", passed.contains("不代表通过"))
    }

    @Test
    fun 三档文案互不相同() {
        val words = ProvenanceVerdict.values().map { it.words }
        assertEquals("三个档位必须是三种说法", words.size, words.distinct().size)
    }
}
