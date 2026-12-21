package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 分析设定的纯逻辑：选项从哪儿来、用户选择怎么归一。
 *
 * 这里不碰 Compose，也不连引擎——界面只是这些规则的画布（D3-D-032 口径 6）。
 */
class AnalysisOptionsTest {

    @Test
    fun `分析设定从报告能力的 enum 参数里来`() {
        val ability = reportAbility(
            spec("datasetId"),
            spec("industry", "数据所属行业", listOf("通用", "金融", "零售"), "通用"),
            spec("goal"),
            spec("detail", "详尽程度", listOf("简要", "标准", "详尽"), "标准"),
        )
        val specs = AnalysisOptions.specs(ability)
        assertEquals(listOf("industry", "detail"), specs.map { it.name })
        assertEquals(listOf("数据所属行业", "详尽程度"), specs.map { it.label })
        assertEquals(listOf("通用", "标准"), specs.map { it.defaultValue })
    }

    @Test
    fun `声明默认值不在可选值里就退回第一项`() {
        val specs = AnalysisOptions.specs(
            reportAbility(spec("detail", "详尽程度", listOf("简要", "标准"), "超详尽")),
        )
        assertEquals("简要", specs.single().defaultValue)
    }

    @Test
    fun `没声明中文名与默认值就不编`() {
        val specs = AnalysisOptions.specs(reportAbility(spec("industry", values = listOf("通用", "零售"))))
        assertEquals("industry", specs.single().label)
        assertEquals("通用", specs.single().defaultValue)
    }

    @Test
    fun `选择归一化：合法值照用，缺省与非法值退回声明默认`() {
        val specs = AnalysisOptions.specs(
            reportAbility(
                spec("industry", "行业", listOf("通用", "零售"), "通用"),
                spec("detail", "详尽程度", listOf("简要", "标准", "详尽"), "标准"),
            ),
        )
        val resolved = AnalysisOptions.resolve(specs, mapOf("industry" to "零售", "detail" to "超详尽"))
        assertEquals("零售", resolved["industry"])
        assertEquals("标准", resolved["detail"])
        val blank = AnalysisOptions.resolve(specs, emptyMap())
        assertEquals("通用", blank["industry"])
        assertEquals("标准", blank["detail"])
    }

    @Test
    fun `摘要按声明维度顺序拼一行`() {
        val specs = AnalysisOptions.specs(
            reportAbility(
                spec("industry", "行业", listOf("通用", "零售"), "通用"),
                spec("reportType", "报告种类", listOf("总结报告", "周报"), "总结报告"),
                spec("detail", "详尽程度", listOf("简要", "标准"), "标准"),
            ),
        )
        assertEquals(
            "零售 · 周报 · 标准",
            AnalysisOptions.summary(specs, mapOf("detail" to "标准", "reportType" to "周报", "industry" to "零售")),
        )
        assertEquals("", AnalysisOptions.summary(specs, emptyMap()))
    }

    @Test
    fun `显示名用 enumTitles，发出去的值仍是 id`() {
        val specs = AnalysisOptions.specs(
            reportAbility(
                spec("industry", "行业", listOf("general", "retail"), "general", mapOf("general" to "通用", "retail" to "零售")),
                spec("reportType", "报告种类", listOf("weekly"), "weekly", mapOf("weekly" to "周报")),
                spec("depth", "详尽程度", listOf("brief", "standard", "deep"), "standard", mapOf("brief" to "简要", "standard" to "标准", "deep" to "详尽")),
            ),
        )
        val industry = specs.first { it.name == "industry" }
        assertEquals("零售", industry.labelOf("retail"))
        assertEquals("retail", industry.resolve("retail"))
        assertEquals(
            "零售 · 周报 · 标准",
            AnalysisOptions.summary(specs, mapOf("industry" to "retail", "reportType" to "weekly", "depth" to "standard")),
        )
        assertEquals("retail", AnalysisOptions.resolve(specs, mapOf("industry" to "retail"))["industry"])
    }

    @Test
    fun `行业报告种类与详尽程度都有简短选择说明`() {
        val specs = AnalysisOptions.specs(
            reportAbility(
                spec("industry", "行业", listOf("general"), "general"),
                spec("reportType", "报告种类", listOf("standard"), "standard"),
                spec("depth", "详尽程度", listOf("standard"), "standard"),
            ),
        )
        assertEquals(3, specs.size)
        assertTrue(specs.all { it.description.isNotBlank() })
        assertTrue(specs.first { it.name == "industry" }.description.contains("行业"))
        assertTrue(specs.first { it.name == "reportType" }.description.contains("结构"))
        assertTrue(specs.first { it.name == "depth" }.description.contains("篇幅"))
    }

    @Test
    fun `旧引擎没声明 enum 就没有分析设定`() {
        assertTrue(AnalysisOptions.specs(null).isEmpty())
        assertTrue(AnalysisOptions.specs(reportAbility(spec("datasetId"), spec("goal"))).isEmpty())
    }

    private fun spec(
        name: String,
        title: String = "",
        values: List<String> = emptyList(),
        default: String = "",
        labels: Map<String, String> = emptyMap(),
    ) = ParamSpec(
        name = name,
        type = "string",
        required = false,
        doc = ParamDoc("", "", ""),
        enumValues = values,
        enumTitles = labels,
        title = title,
        defaultValue = default,
    )

    private fun reportAbility(vararg params: ParamSpec) = AbilityDescriptor(
        method = "stragent_generate_report",
        description = "出报告。",
        keywords = emptyList(),
        params = params.toList(),
        timeoutSeconds = 120,
        execType = "LOCAL",
        confirmRequired = false,
        displayName = "智能体·分析报告",
        surface = Surfaces.AGENT,
    )
}
