package zcx.datainsight.platform

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 报告新字段的解析判据（P1-2 / P1-6 / P1-7）：角色、质量四维、内嵌图、列画像。
 *
 * 与引擎的真实返回同形；解析层的纪律是**认不出的值不猜**：
 * - 质量状态缺失/未知 → unchecked（不是 pass）；
 * - 图点少于两个、标签空、数值为负 → 这个点/这张图不画；
 * - 列画像缺 distinct → null，而不是 0。
 */
class AgentReportPayloadTest {

    @Test
    fun `解析列角色与来源`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"agentId":"data_analyst","agentName":"数据分析师","datasetId":"ds-1",
                 "datasetName":"门店销售","roles":{"metric":"销售额","dimension":"门店","secondDimension":""},
                 "rolesSource":"user"}
                """.trimIndent(),
            ),
        )
        assertEquals("销售额", report.roles["metric"])
        assertEquals("门店", report.roles["dimension"])
        assertEquals("", report.roles["secondDimension"])
        assertEquals("user", report.rolesSource)
    }

    @Test
    fun `旧引擎没有新字段时是空表而不是编一份`() {
        val report = EnginePayloads.agentReport(JSONObject("""{"agentId":"x"}"""))
        assertTrue(report.roles.isEmpty())
        assertEquals("", report.rolesSource)
        assertTrue(report.quality.isEmpty())
        assertTrue(report.charts.isEmpty())
    }

    /**
     * 旧 payload 的 engine 段：**没有就不是由谁生成说明，不许缺省成一份真的**。
     *
     * D12 EX-13 第 4 步（unknown 不伪装 rule）的安卓侧镜像。引擎只在真的由不使用 AI 模型跑过那一轮
     * 才写 `backend:"rule"`；反过来，一段缺 transport 的 JSON 不能在这里被补成"不使用 AI 模型"，
     * 缺着的字段也不许被 `opt*(..., "rule")` 之类填成已知值——填了就是把"没说"讲成"说过"，
     * 而且这一句会随归档与分享离开应用。
     */
    @Test
    fun `engine 段缺失时不编由谁生成、缺字段不冒充 rule`() {
        assertNull(EnginePayloads.engine(null))
        assertNull(EnginePayloads.engine(JSONObject("""{"backend":"rule","note":"只有后端没有 transport"}""")))
        assertNull(EnginePayloads.engine(JSONObject("""{"transport":""}""")))

        val bare = EnginePayloads.engine(JSONObject("""{"transport":"local"}"""))
        assertEquals("local", bare?.transport)
        assertEquals("backend 缺席就该仍是空串（不许缺省成 rule）", "", bare?.backend)
        assertEquals("fallbackReason 缺席就该仍是空串（界面不摆空标签）", "", bare?.fallbackReason)
        assertEquals("note 缺席就该仍是空串", "", bare?.note)
        // 已知由谁生成仍按 transport 说话：这一轮确实由宿主内的替身跑出，说法与引擎同源。
        assertEquals("不使用 AI 模型（固定规则）", bare?.label)

        val studio = EnginePayloads.engine(JSONObject("""{"transport":"studio","backend":"studio","model":"auto"}"""))
        assertTrue("模型那一轮不许自称不使用 AI 模型", studio?.label?.contains("不使用 AI 模型") == false)
        assertEquals("模型智能体 · auto", studio?.label)
    }

    /**
     * 追问结果与报告用**同一个** engine 解析入口（`EngineReportPayloads` 两处都调
     * `EnginePayloads.engine`），所以缺 engine 段在追问这边也必须同样是"没有"：
     * 界面（`AgentModule` 追问卡）据此不摆标签，而不是摆一个"不使用 AI 模型"。
     */
    @Test
    fun `追问结果没有 engine 段时同样是未标注`() {
        val followup = EnginePayloads.agentAnswer(JSONObject("""{"datasetId":"ds-1","answer":"东店最好"}"""))
        assertNull(followup.engine)
        assertEquals("", followup.question)

        // 带着那次分析的由谁生成时照常解析：同一条 note 不能在一侧丢字。
        val reused = EnginePayloads.agentAnswer(
            JSONObject(
                """{"datasetId":"ds-1","answer":"东店最好",
                   "engine":{"transport":"local","note":"模型后端配置读不出，这一轮按不使用 AI 模型执行"}}""",
            ),
        )
        assertEquals("不使用 AI 模型（固定规则）", reused.engine?.label)
        assertTrue(reused.engine?.note?.contains("配置读不出") == true)
    }

    @Test
    fun `质量维度三态原样保留且未知状态按未检查`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"quality":[
                  {"key":"completeness","label":"完整性","status":"pass","detail":"30 行全部有值"},
                  {"key":"uniqueness","label":"唯一性","status":"gap","detail":"订单号重复 2 条"},
                  {"key":"validity","label":"有效性","status":"unchecked","detail":"没有校验规则"},
                  {"key":"timeliness","label":"时效性","status":"unknown","detail":"未查"}
                ]}
                """.trimIndent(),
            ),
        )
        assertEquals(4, report.quality.size)
        assertEquals("通过", report.quality[0].statusLabel)
        assertEquals("有缺口", report.quality[1].statusLabel)
        assertEquals("未检查", report.quality[2].statusLabel)
        assertFalse(report.quality[2].checked)
        assertEquals("未检查", report.quality[3].statusLabel)
        assertFalse(report.quality[3].checked)
        assertTrue(report.quality[0].checked && report.quality[1].checked)
    }

    @Test
    fun `缺 key 或 label 的质量项不算一条`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """{"quality":[{"key":"completeness","status":"pass"},{"label":"唯一性","status":"pass"}]}""",
            ),
        )
        assertTrue(report.quality.isEmpty())
    }

    @Test
    fun `内嵌图只收两个点以上的图`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"charts":[
                  {"id":"structure","title":"各门店销售额","kind":"bar","labelColumn":"门店","valueColumn":"销售额",
                   "points":[{"label":"东城店","value":2400,"display":"2400","share":0.3},
                             {"label":"西城店","value":5400,"display":"5400"}]},
                  {"id":"one","title":"只有一个点","points":[{"label":"东城店","value":1,"display":"1"}]},
                  {"id":"empty","title":"没有点","points":[]}
                ]}
                """.trimIndent(),
            ),
        )
        assertEquals(1, report.charts.size)
        val chart = report.charts.first()
        assertEquals("structure", chart.id)
        assertEquals(ChartKind.Bar, chart.series.kind)
        assertEquals(listOf("东城店", "西城店"), chart.series.points.map { it.label })
        assertEquals(0.3, chart.series.points.first().share ?: -1.0, 0.0001)
    }

    @Test
    fun `图里数值为负、标签为空、数值缺失的点不画`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"charts":[{"id":"c","title":"图","points":[
                  {"label":"东城店","value":10,"display":"10"},
                  {"label":"西城店","value":-2,"display":"-2"},
                  {"label":"","value":3,"display":"3"},
                  {"label":"南城店","value":null,"display":"—"},
                  {"label":"北城店","value":4,"display":"4"}
                ]}]}
                """.trimIndent(),
            ),
        )
        val points = report.charts.first().series.points
        assertEquals(listOf("东城店", "北城店"), points.map { it.label })
    }

    /* D12 EX-11 第 8 步：引擎那侧 `String(item.label)` 在 label 缺省时得到字面量 "undefined"，
     * 它非空、能通过原来那道"标签非空就画"的闸 ⇒ 图上会出现一根叫 undefined 的柱子。
     * 空值被转成字符串不是组名，这里既要不画，也要**如实说少画了几根**（少一条不吭声＝图在骗人）。 */
    @Test
    fun `空值字面量标签不画且如实计入没画的点数`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"charts":[{"id":"c","title":"图","points":[
                  {"label":"东城店","value":10,"display":"10"},
                  {"label":"undefined","value":5,"display":"5"},
                  {"label":"null","value":6,"display":"6"},
                  {"label":"—","value":7,"display":"7"},
                  {"label":"西城店","value":8,"display":"8"}
                ]}]}
                """.trimIndent(),
            ),
        )
        val series = report.charts.first().series
        assertEquals(listOf("东城店", "西城店"), series.points.map { it.label })
        assertEquals("三根没画就得说三根", 3, series.skipped)
    }

    @Test
    fun `表里的 null 落成缺值记号而不是 null 字样`() {
        // 这条是"可达性"的正面样本：JSON 的 null 走 jsonValueToText 只会变成「—」，
        // 界面上永远读不到 "null"/"undefined" 这种把空值当文字的话。
        val shape = ResultShaper.shape(
            JSONObject("""{"items":[{"label":null,"value":1},{"label":"东店","value":2}]}""".trimIndent()),
        ) as ResultShape.Table
        assertEquals(listOf("—", "1"), shape.rows.first())
        val flat = shape.rows.flatten()
        assertFalse("缺值不许长成 null/undefined 字样", flat.any { it == "null" || it == "undefined" })
        assertEquals(0, shape.rows.last().first().indexOf("东店"))
    }

    @Test
    fun `模型循环实况原样解析而无循环时是 null`() {        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"loop":{"stopReason":"steps-exhausted","auditStatus":"failed","steps":8,"maxSteps":8,
                 "repairs":1,"qualityNotes":["步数预算用满：预算 8 步","写作审计未通过：无证据数字 3 个"],
                 "turnShape":{"steps":8,"maxSteps":8,"toolCalls":6,"failedCalls":1,"repairs":1,
                              "lastTurn":"tool","lastTurnLabel":"工具调用"}}}
                """.trimIndent(),
            ),
        )
        val loop = report.loop!!
        assertEquals("steps-exhausted", loop.stopReason)
        assertEquals("failed", loop.auditStatus)
        assertEquals(8, loop.steps)
        assertEquals(8, loop.maxSteps)
        assertEquals(1, loop.repairs)
        assertEquals(2, loop.qualityNotes.size)
        assertEquals("工具调用", loop.turnShape?.lastTurnLabel)
        assertEquals(6, loop.turnShape?.toolCalls)
        assertNull(EnginePayloads.agentReport(JSONObject("""{"agentId":"x"}""")).loop)
    }

    @Test
    fun `认不出的审计状态原样保留而不猜成通过`() {
        val report = EnginePayloads.agentReport(
            JSONObject("""{"loop":{"auditStatus":"repaired-by-future","stopReason":"finish"}}"""),
        )
        assertEquals("repaired-by-future", report.loop?.auditStatus)
        assertTrue(report.loop?.turnShape == null)
    }

    @Test
    fun `线图类型按声明保留`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"charts":[{"id":"line","title":"趋势","kind":"line","points":[
                  {"label":"2024-01","value":1,"display":"1"},{"label":"2024-02","value":2,"display":"2"}]}]}
                """.trimIndent(),
            ),
        )
        assertEquals(ChartKind.Line, report.charts.first().series.kind)
    }

    @Test
    fun `列画像解析成候选列且缺 distinct 就是 null`() {
        val columns = EngineReportPayloads.columns(
            JSONObject(
                """
                {"dataset":"ds-1","total":2,"returned":2,"items":[
                  {"name":"销售额","type":"number","count":30,"missing":0,"distinct":12},
                  {"name":"门店","type":"text","count":30,"missing":2}
                ]}
                """.trimIndent(),
            ),
        )
        assertEquals(2, columns.size)
        assertEquals("销售额", columns[0].name)
        assertEquals("数值", columns[0].typeLabel)
        assertEquals(12, columns[0].distinct)
        assertEquals("取值 12", columns[0].note)
        assertNull(columns[1].distinct)
        assertEquals("缺失 2", columns[1].note)
    }

    @Test
    fun `列画像没有 items 就是空表`() {
        assertTrue(EngineReportPayloads.columns(JSONObject("""{"dataset":"ds-1"}""")).isEmpty())
        assertTrue(EngineReportPayloads.columns(JSONObject("""{"items":[{"type":"text"}]}""")).isEmpty())
    }
}
