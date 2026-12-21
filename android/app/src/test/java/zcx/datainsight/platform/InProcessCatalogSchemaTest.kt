package zcx.datainsight.platform

import com.stragent.agent.plugin.StrAgentPlugin
import com.stragent.core.report.ReportLib
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import zcx.datainsight.platform.agent.InProcessAgents

/** S4-C：上游报告声明 → 本机目录参数面；枚举 id 必须来自 ReportLib，不在这里另造名单。 */
class InProcessCatalogSchemaTest {

    private val faces = StrAgentPlugin().capabilities()

    @Test
    fun `报告声明带三组枚举，值来自 ReportLib`() {
        val face = faces.first { it.kind == "agent-report" }
        assertNotNull(face.inputSchemaJson)
        val ability = InProcessReportAbility.ability(faces)!!
        val params = ability.params
        assertEquals(listOf("industry", "reportType", "depth"), params.map { it.name })
        assertEquals(ReportLib.industries.map { it.id }, params[0].enumValues)
        assertEquals(ReportLib.reportTypes.map { it.id }, params[1].enumValues)
        assertEquals(ReportLib.depths, params[2].enumValues)
        assertEquals("standard", params[2].defaultValue)
    }

    @Test
    fun `目录用本机报告位并带参数`() {
        val ability = InProcessReportAbility.ability(faces)!!
        assertEquals(InProcessAgents.REPORT_METHOD, ability.method)
        assertEquals(3, ability.params.count { it.enumValues.isNotEmpty() })
    }

    @Test
    fun `设定从声明生成、显示名来自 enumTitles、值仍是 id`() {
        val ability = InProcessReportAbility.ability(faces)!!
        val specs = AnalysisOptions.specs(ability)
        assertEquals(listOf("industry", "reportType", "depth"), specs.map { it.name })
        val industry = specs[0]
        val first = ReportLib.industries.first()
        assertEquals(ReportLib.industries.map { it.id }, industry.values)
        assertEquals(first.label, industry.labelOf(first.id))
        assertEquals(first.id, industry.resolve(first.id))
        assertEquals("标准", specs[2].labelOf("standard"))
        assertEquals("standard", specs[2].resolve("standard"))
    }
}