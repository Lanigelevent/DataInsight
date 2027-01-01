package zcx.datainsight.platform.agent

import com.stragent.core.report.ReportLib
import com.stragent.core.verify.ArithmeticError
import com.stragent.core.verify.FieldIssue
import com.stragent.core.verify.NumberIssue
import com.stragent.core.verify.RelationIssue
import com.stragent.core.verify.VerificationResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.AnalysisOption

class LocalReportPolicyTest {
    private fun option(
        name: String,
        label: String,
        values: List<String>,
        labels: Map<String, String> = emptyMap(),
    ) = AnalysisOption(
        name = name,
        label = label,
        values = values,
        defaultValue = values.first(),
        valueLabels = labels,
    )

    private fun verification(
        unsourced: Int = 0,
        arithmetic: Int = 0,
        relations: Int = 0,
        fields: Int = 0,
    ) = VerificationResult(
        checked = unsourced + arithmetic + relations + fields,
        unsourced = List(unsourced) { NumberIssue("$it", "ctx$it", "count") },
        formula = emptyList(),
        arithmetic = List(arithmetic) { ArithmeticError("ctx", "1", 2.0) },
        relations = List(relations) { RelationIssue("ctx", "a", "b", "x") },
        fields = List(fields) { FieldIssue("f$it", "ctx") },
        briefNumbers = 0,
    )

    private fun review(unsourced: Int = 0, arithmetic: Int = 0) = AgentReviewResult(
        checked = unsourced + arithmetic,
        briefNumbers = 0,
        unsourced = List(unsourced) { "u$it" },
        formula = emptyList(),
        arithmetic = List(arithmetic) { "a$it" },
        relations = emptyList(),
        fields = emptyList(),
        passed = unsourced == 0 && arithmetic == 0,
    )

    @Test
    fun `本地模型选中判定只认本地通道`() {
        assertTrue(LocalReportPolicy.isLocalSelected(ModelSources.LOCAL_ID))
        assertFalse(LocalReportPolicy.isLocalSelected(ModelSources.RULE_ID))
        assertFalse(LocalReportPolicy.isLocalSelected("openai:qwen-token-plan"))
        assertFalse(LocalReportPolicy.isLocalSelected("studio:auto"))
        assertTrue(LocalReportPolicy.isLocal(Channel.LOCAL))
        assertFalse(LocalReportPolicy.isLocal(Channel.OPENAI))
    }

    @Test
    fun `本地模式把报告种类与详尽程度各锁成唯一简略档`() {
        val specs = listOf(
            option("industry", "行业", listOf("general", "retail"), mapOf("general" to "通用", "retail" to "零售")),
            option(
                "reportType", "报告种类",
                listOf("standard", "executive", "bulletin"),
                mapOf("executive" to "一页纸执行摘要"),
            ),
            option(
                "depth", "详尽程度",
                listOf("brief", "standard", "deep"),
                mapOf("brief" to "简要"),
            ),
        )
        val constrained = LocalReportPolicy.forSelection(specs, ModelSources.LOCAL_ID)
        assertEquals(listOf("general", "retail"), constrained.first { it.name == "industry" }.values)
        val type = constrained.first { it.name == "reportType" }
        assertEquals(listOf(LocalReportPolicy.REPORT_TYPE), type.values)
        assertEquals(LocalReportPolicy.REPORT_TYPE, type.defaultValue)
        assertEquals("一页纸执行摘要", type.labelOf(LocalReportPolicy.REPORT_TYPE))
        assertTrue(type.description.contains("本地模型"))
        val depth = constrained.first { it.name == "depth" }
        assertEquals(listOf(LocalReportPolicy.DEPTH), depth.values)
        assertEquals(LocalReportPolicy.DEPTH, depth.defaultValue)
        assertEquals("简要", depth.labelOf(LocalReportPolicy.DEPTH))
        assertEquals("原清单在非本地模式不动", specs, LocalReportPolicy.forSelection(specs, "openai:qwen-token-plan"))
    }

    @Test
    fun `本地模式强制报告类型 深度 文风 与 brief`() {
        val overrides = LocalReportPolicy.forceOverrides(mapOf("analysis.industry" to "civil"))
        assertEquals("civil", overrides["analysis.industry"])
        assertEquals(LocalReportPolicy.REPORT_TYPE, overrides[ReportLib.TYPE_PREF_KEY])
        assertEquals(LocalReportPolicy.DEPTH, overrides[ReportLib.DEPTH_PREF_KEY])
        assertEquals(LocalReportPolicy.STYLE, overrides[ReportLib.STYLE_PREF_KEY])
        assertEquals("本地简略偏好要传给 core 走 400 字单发快路径", "1", overrides[LocalReportPolicy.LOCAL_BRIEF_KEY])
        val brief = LocalReportPolicy.forceBrief(mapOf("industry" to "civil", "reportType" to "standard", "depth" to "deep"))
        assertEquals("civil", brief["industry"])
        assertEquals(LocalReportPolicy.REPORT_TYPE, brief["reportType"])
        assertEquals(LocalReportPolicy.DEPTH, brief["depth"])
    }

    @Test
    fun `本地宽松门禁允许不超过两条未溯源数字`() {
        assertFalse(LocalReportPolicy.gateFailed(verification(), review(), emptyList()))
        assertFalse(LocalReportPolicy.gateFailed(verification(unsourced = 2), review(unsourced = 2), emptyList()))
        assertTrue(LocalReportPolicy.gateFailed(verification(unsourced = 3), review(unsourced = 3), emptyList()))
        assertTrue(LocalReportPolicy.gateFailed(verification(arithmetic = 1), review(), emptyList()))
        assertTrue(LocalReportPolicy.gateFailed(verification(relations = 1), review(), emptyList()))
        assertTrue(LocalReportPolicy.gateFailed(verification(fields = 1), review(), emptyList()))
        assertTrue(LocalReportPolicy.gateFailed(verification(), review(arithmetic = 1), emptyList()))
        assertTrue(LocalReportPolicy.gateFailed(verification(), review(), listOf("材料不完整：要点提取失败块 [1]")))
        assertTrue(LocalReportPolicy.gateFailed(verification(), review(), listOf("报告章节不完整：结论与疑点")))
        assertFalse(LocalReportPolicy.gateFailed(verification(unsourced = 1), review(unsourced = 1), emptyList()))
        assertTrue(LocalReportPolicy.gateFailed(verification(unsourced = 3), review(unsourced = 3), emptyList()))
    }

    @Test
    fun `宽松档对未溯源数字给出注记，对零数字明确 SKIPPED`() {
        val skipped = LocalReportPolicy.gateNote(verification())
        assertNotNull("checked=0 不许静默放行：必须说明溯源未执行", skipped)
        assertTrue(skipped!!.contains("SKIPPED"))
        assertTrue(skipped.contains("不代表通过"))
        assertFalse(LocalReportPolicy.gateFailed(verification(), review(), emptyList()))
        val note = LocalReportPolicy.gateNote(verification(unsourced = 1))
        assertNotNull(note)
        assertTrue(note!!.contains("宽松档"))
        assertTrue(note.contains("允许 ≤2"))
        assertNull(LocalReportPolicy.gateNote(verification(unsourced = 3)))
    }
}
