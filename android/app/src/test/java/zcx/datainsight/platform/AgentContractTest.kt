package zcx.datainsight.platform

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 智能体契约层对账。
 *
 * 这里的判据全是**引擎真的会返回的形状**（取自 stepx 的真实返回），
 * 不是自说自话写一套——客户端解析错了，界面就会显示错的东西。
 */
class AgentContractTest {

    // ------------------------------------------------------------ 能力声明

    @Test
    fun `能力声明带出中文名与界面落位`() {
        val json = JSONObject(
            """
            {"method":"insight_get_group_aggregate","displayName":"分组聚合",
             "surface":"catalog","description":"按维度聚合度量。"}
            """.trimIndent(),
        )
        val ability = EnginePayloads.ability(json)
        assertNotNull(ability)
        assertEquals("分组聚合", ability!!.displayName)
        assertEquals("分组聚合", ability.title)
        assertEquals(Surfaces.CATALOG, ability.surface)
    }

    @Test
    fun `引擎没声明中文名就退回方法名不编`() {
        val ability = EnginePayloads.ability(JSONObject("""{"method":"insight_list_rows"}"""))
        assertNotNull(ability)
        assertEquals("", ability!!.displayName)
        assertEquals("insight_list_rows", ability.title)
    }

    @Test
    fun `引擎没声明落位就当目录能力（旧引擎兼容）`() {
        val ability = EnginePayloads.ability(JSONObject("""{"method":"insight_list_rows"}"""))
        assertEquals(Surfaces.CATALOG, ability!!.surface)
    }

    @Test
    fun `参数带出引擎声明的中文名与默认值`() {
        val ability = EnginePayloads.ability(
            JSONObject(
                """
                {"method":"stragent_generate_report","surface":"agent",
                 "inputSchema":{"type":"object","required":["datasetId"],"properties":{
                   "datasetId":{"type":"string","description":"作用: 数据集编号。"},
                   "industry":{"type":"string","title":"数据所属行业","default":"通用",
                     "enum":["通用","金融","零售"],
                     "description":"作用: 数据所属行业。缺省处理: 未传时用「通用」。例值: 零售"}
                 }}}
                """.trimIndent(),
            ),
        )
        val params = ability!!.params
        assertEquals(listOf("datasetId", "industry"), params.map { it.name })
        assertEquals("industry", params[1].name)
        assertEquals("数据所属行业", params[1].title)
        assertEquals("数据所属行业", params[1].label)
        assertEquals("通用", params[1].defaultValue)
        assertEquals(listOf("通用", "金融", "零售"), params[1].enumValues)
        // 没声明 title 的参数：label 退回参数名，不编中文
        assertEquals("datasetId", params[0].label)
        assertEquals("", params[0].title)
    }

    @Test
    fun `报告解析带出分析设定与提示词`() {
        val json = JSONObject(
            """
            {"agentId":"data_analyst","agentName":"数据分析师","datasetId":"ds_1",
             "datasetName":"闸门样例","report":"【数据分析师 · 周报 · 闸门样例】…",
             "brief":{"industry":"零售","reportType":"周报","detail":"详尽"},
             "prompt":"你是「数据分析师」……数据所属行业：零售。","calls":3,"failed":0,
             "generatedAt":"2026-10-27T02:00:00.000Z","steps":[]}
            """.trimIndent(),
        )
        val report = EnginePayloads.agentReport(json)
        assertEquals("零售", report.brief["industry"])
        assertEquals("周报", report.brief["reportType"])
        assertEquals("详尽", report.brief["detail"])
        assertEquals(3, report.brief.size)
        assertTrue(report.prompt.startsWith("你是「数据分析师」"))
    }

    @Test
    fun `旧引擎没给分析设定就照实给空`() {
        val report = EnginePayloads.agentReport(JSONObject("""{"agentId":"a","agentName":"甲"}"""))
        assertTrue(report.brief.isEmpty())
        assertEquals("", report.prompt)
    }

    @Test
    fun `目录按落位分三摊：目录、内置与智能体工具`() {
        val catalog = AbilityCatalog(
            listOf(
                ability("insight_get_column_profile", Surfaces.CATALOG),
                ability("insight_import_table", Surfaces.BUILTIN),
                ability("insight_export_table", Surfaces.BUILTIN),
                ability("stragent_generate_report", Surfaces.AGENT),
                ability("stragent_ask_followup", Surfaces.AGENT),
            ),
        )
        assertEquals(1, catalog.catalog.size)
        assertEquals("insight_get_column_profile", catalog.catalog[0].method)
        assertEquals(2, catalog.builtin.size)
        assertEquals(2, catalog.agentTools.size)
        assertTrue(catalog.isBuiltin("insight_import_table"))
        assertFalse(catalog.isBuiltin("insight_get_column_profile"))
        // 内置能力不进目录分组（界面不再单独摆卡片）
        assertEquals(listOf("insight"), catalog.groups().map { it.namespace })
    }

    @Test
    fun `目录过滤只搜得到目录里的那批并命中中文名`() {
        val catalog = AbilityCatalog(
            listOf(
                ability("insight_get_column_profile", Surfaces.CATALOG, "列画像"),
                ability("insight_import_table", Surfaces.BUILTIN, "导入"),
            ),
        )
        assertEquals(1, catalog.filter("列画像").size)
        assertEquals(1, catalog.filter("get_column_profile").size)
        assertEquals(0, catalog.filter("导入").size)
    }

    @Test
    fun `报告解析带出由谁生成（不使用 AI 模型与模型两种说法不混用）`() {
        val local = EnginePayloads.agentReport(
            JSONObject(
                """
                {"agentId":"a","agentName":"甲","engine":{"transport":"local","backend":"rule","model":"","fallbackReason":"","note":""}}
                """.trimIndent(),
            ),
        )
        assertNotNull(local.engine)
        assertEquals("不使用 AI 模型（固定规则）", local.engine!!.label)
        assertEquals("", local.engine!!.fallbackLabel)
        assertFalse(local.engine!!.isModel)

        val studio = EnginePayloads.agentReport(
            JSONObject(
                """
                {"agentId":"a","agentName":"甲","engine":{"transport":"studio","backend":"studio","model":"auto",
                 "loopProtocolVersion":"1","loopProtocolSha256":"x"}}
                """.trimIndent(),
            ),
        )
        assertEquals("模型智能体 · auto", studio.engine!!.label)
        assertTrue(studio.engine!!.isModel)
    }

    @Test
    fun `回落时由谁生成与回落原因必须同时给出（不许只写一半）`() {
        val report = EnginePayloads.agentReport(
            JSONObject(
                """
                {"agentId":"a","agentName":"甲","engine":{"transport":"local","backend":"rule",
                 "fallbackReason":"needs_login","note":"Step Studio 通道未就绪（本次按不使用 AI 模型执行）"}}
                """.trimIndent(),
            ),
        )
        assertEquals("不使用 AI 模型（固定规则）", report.engine!!.label)
        assertEquals("已回落：未登录 Step Studio", report.engine!!.fallbackLabel)
        assertFalse(report.engine!!.isModel)
    }

    @Test
    fun `设计之外的回落原因原样带出（不静默丢）`() {
        val engine = ExecutionEngine("local", "rule", "", "quota", "")
        assertEquals("已回落：quota", engine.fallbackLabel)
    }

    @Test
    fun `旧引擎没有 engine 段就照实给空（界面据此说未标注）`() {
        val report = EnginePayloads.agentReport(JSONObject("""{"agentId":"a","agentName":"甲"}"""))
        assertNull(report.engine)
    }

    @Test
    fun `追问结果带出那次分析的由谁生成`() {
        val answer = EnginePayloads.agentAnswer(
            JSONObject(
                """
                {"agentId":"a","agentName":"甲","question":"q","answer":"a","reused":true,"rerun":false,
                 "engine":{"transport":"studio","backend":"studio","model":"deepseek-flash[1m]"}}
                """.trimIndent(),
            ),
        )
        assertEquals("模型智能体 · deepseek-flash[1m]", answer.engine!!.label)
    }

    // ------------------------------------------------------------ 落盘三态（批 CT-1-f 从 EngineClientTest 搬来）

    /*
     * 这五条原住 `EngineClientTest`，经真 HTTP 服务端喂 `/health`。批 CT-1-f 把回环运输层
     * （EngineClient）真删了，但它们钉的**不是运输**，是 `EnginePayloads.health` 的三态解析
     * 与 `StoreStatus.persistLabel` 的文案——那两件仍在盘上、仍是诊断包与历史归档的解析口径。
     * 所以样本跟着被测对象搬，改成直接喂解析层：行为一字未改，少掉的只是那一跳 HTTP。
     * 不搬就等于"删了运输层顺手把三态的行为凭据也删了"（设计件 §4 点名禁止的那一种）。
     */

    /**
     * 挂账批 B 第一条的正题：**没带 store 段**时，一个事实都不许断言。
     *
     * 过去这里缺省折成 `persist=false`，首页横幅就凭空写「落盘已关（仅内存，重启即丢）」——
     * 用户看到的是一次根本没发生过的降级。现在这条路径必须整层为 null。
     */
    @Test
    fun `health 没带 store 段时落盘状态说未知而不是关`() {
        val store = EnginePayloads.health(
            JSONObject("""{"service":"stepx-mock-ability-server","abilities":1,"pid":7}"""),
        ).store
        assertNull(store.persist)
        assertNull(store.max)
        assertNull(store.datasets)
        assertNull(store.unreadable)
        assertNull(store.lastWriteError)
        assertFalse(store.reported)
        assertNull(store.degraded)
        assertTrue(store.persistLabel.startsWith("未标注"))
        assertFalse(store.persistLabel.contains("已关"))
    }

    /** 读到一段但少了 persist 键：整段是"说了话但没说落盘"，与"没带 store 段"是两种未知。 */
    @Test
    fun `health 带 store 段却没写 persist 时不判降级也不说已关`() {
        val store = EnginePayloads.health(
            JSONObject("""{"service":"s","abilities":1,"pid":7,"store":{"dir":"/data/files","max":12}}"""),
        ).store
        assertTrue(store.reported)
        assertNull(store.persist)
        assertEquals(12, store.max)
        assertNull(store.unreadable)
        assertNull(store.degraded)
        assertEquals("未标注（这一段没回 persist）", store.persistLabel)
    }

    /** 真观测到落盘关：降级成立、文案照旧——三态改造不许把真值也一起软掉。 */
    @Test
    fun `health 真读到落盘关闭时仍判降级`() {
        val store = EnginePayloads.health(
            JSONObject(
                """{"service":"s","abilities":1,"pid":7,
                  "store":{"dir":"/data/files","persist":false,"max":12,"datasets":0,"unreadable":0}}""",
            ),
        ).store
        assertEquals(false, store.persist)
        assertEquals(true, store.degraded)
        assertEquals("关（仅内存，重启即丢）", store.persistLabel)
    }

    /** persist 说开、unreadable 说 0，但份数没写：仍判"没降级"，缺的那一格单独说未标注。 */
    @Test
    fun `health 缺份数不影响已读到的两键判定`() {
        val store = EnginePayloads.health(
            JSONObject(
                """{"service":"s","abilities":1,"pid":7,
                  "store":{"dir":"/data/files","persist":true,"unreadable":0}}""",
            ),
        ).store
        assertEquals(true, store.persist)
        assertNull(store.datasets)
        assertNull(store.max)
        assertEquals(false, store.degraded)
        assertEquals("开（重启后仍在）", store.persistLabel)
    }

    /** 写盘错误是一条独立的降级来源：即使落盘开着、文件数全读到，也必须判降级。 */
    @Test
    fun `health 有最近写盘错误时判降级`() {
        val store = EnginePayloads.health(
            JSONObject(
                """{"service":"s","abilities":1,"pid":7,
                  "store":{"dir":"/data/files","persist":true,"max":12,"datasets":3,"unreadable":0,
                           "lastWriteError":"ENOSPC"}}""",
            ),
        ).store
        assertEquals("ENOSPC", store.lastWriteError)
        assertEquals(true, store.degraded)
    }

    // ------------------------------------------------------------ 模型后端实况

    @Test
    fun `健康实况带出模型后端四键与登录态说法`() {
        val health = EnginePayloads.health(
            JSONObject(
                """
                {"service":"s","abilities":1,"pid":2,"startedAt":"","dataDir":"/d",
                 "store":{"dir":"/d","persist":true,"max":8,"datasets":0,"unreadable":0},
                 "modelBackend":{"mode":"studio","enabled":true,"ready":false,"model":"auto"}}
                """.trimIndent(),
            ),
        )
        val mb = health.modelBackend
        assertNotNull(mb)
        assertTrue(mb!!.enabled)
        assertFalse(mb.ready)
        assertEquals("auto", mb.model)
        assertEquals("模型后端已开 · 未登录（暂按不使用 AI 模型执行）", mb.label)
    }

    @Test
    fun `默认关时模型后端说法是不使用 AI 模型；旧引擎没有该段就是不猜`() {
        assertEquals("不使用 AI 模型（固定规则）", ModelBackendStatus("off", false, false, "").label)
        assertEquals("模型智能体 · auto", ModelBackendStatus("studio", true, true, "auto").label)

        val old = EnginePayloads.health(JSONObject("""{"service":"s"}"""))
        assertNull(old.modelBackend)
    }

    /**
     * 段在场、但两个判定键没读到 ⇒ 整段不认（挂账批 B）。
     *
     * 旧的 `optBooleanOr(..., false)` 会把"引擎没写 enabled"折成"模型后端关着"，
     * 界面就照它写「关（按不使用 AI 模型执行）」——替引擎宣布了一次执行方式，而这一次没人说过。
     * 交 null 后界面走已有的「未知（引擎未回报）」那一支，一个事实也不多嘴。
     */
    @Test
    fun `模型后端段缺判定键时整段不认而不是说已关`() {
        val health = EnginePayloads.health(
            JSONObject(
                """
                {"service":"s","abilities":1,"pid":2,"startedAt":"","dataDir":"/d",
                 "store":{"dir":"/d"},"modelBackend":{"mode":"studio","model":"auto"}}
                """.trimIndent(),
            ),
        )
        assertNull(health.modelBackend)
    }

    /** mode 没有消费方：缺键留空串，不替引擎写一个结论 "off"。 */
    @Test
    fun `模型后端只缺 mode 时其余两键照读且 mode 为空串`() {
        val health = EnginePayloads.health(
            JSONObject(
                """
                {"service":"s","abilities":1,"pid":2,"startedAt":"","dataDir":"/d",
                 "store":{"dir":"/d"},"modelBackend":{"enabled":false,"ready":false,"model":""}}
                """.trimIndent(),
            ),
        )
        val mb = health.modelBackend
        assertNotNull(mb)
        assertEquals("", mb!!.mode)
        assertEquals(false, mb.enabled)
        assertEquals("不使用 AI 模型（固定规则）", mb.label)
    }

    // ------------------------------------------------------- 真模型通道实况（批 E-4）

    @Test
    fun `真模型开且就绪时健康面给出真模型说法与通道`() {
        val health = EnginePayloads.health(
            JSONObject(
                """
                {"service":"s","abilities":1,"pid":2,"startedAt":"","dataDir":"/d",
                 "store":{"dir":"/d"},
                 "modelBackend":{"mode":"off","enabled":false,"ready":false,"model":"",
                   "real":{"state":"on","written":true,"ready":true,"model":"deepseek-chat"},
                   "active":"real"}}
                """.trimIndent(),
            ),
        )
        val mb = health.modelBackend
        assertNotNull(mb)
        assertEquals("real", mb!!.channel)
        assertEquals("on", mb.real!!.state)
        assertTrue(mb.real!!.written)
        assertTrue(mb.real!!.ready)
        assertEquals("真模型 · deepseek-chat", mb.real!!.label)
        assertEquals("真模型 · deepseek-chat", mb.label)
    }

    @Test
    fun `真模型开了但缺凭据时 active 仍报 real 而说法是缺凭据`() {
        /* 选中 ≠ 就绪：界面要说"开了、缺凭据"，不能说"没开"（那是另一个事实）。 */
        val mb = ModelBackendStatus(
            mode = "off", enabled = false, ready = false, model = "",
            real = RealModelStatus("on", true, false, ""),
            active = "real",
        )
        assertEquals("real", mb.channel)
        assertEquals("真模型已开 · 缺凭据", mb.real!!.label)
        assertEquals("真模型已开 · 缺凭据（暂按不使用 AI 模型执行）", mb.label)
    }

    @Test
    fun `开关写了但认不出时不许折成未开启`() {
        /* 与"没写"必须是两种说法：折成 off 就是替用户宣布了一次"你关掉了"。 */
        val invalid = RealModelStatus("invalid", true, false, "")
        assertEquals("真模型开关读不出", invalid.label)
        assertNotEquals(RealModelStatus("off", false, false, "").label, invalid.label)

        val ruleRun = ModelBackendStatus("off", false, false, "", invalid, "rule")
        assertEquals("真模型开关读不出（本轮按不使用 AI 模型执行）", ruleRun.label)
        val studioRun = ModelBackendStatus("studio", true, false, "auto", invalid, "studio")
        assertEquals("真模型开关读不出（本轮按 Studio 执行）", studioRun.label)

        val health = EnginePayloads.health(
            JSONObject(
                """
                {"service":"s","dataDir":"/d","store":{"dir":"/d"},
                 "modelBackend":{"mode":"off","enabled":false,"ready":false,"model":"",
                   "real":{"state":"invalid","written":true,"ready":false,"model":""},
                   "active":"rule"}}
                """.trimIndent(),
            ),
        )
        assertEquals("invalid", health.modelBackend!!.real!!.state)
    }

    @Test
    fun `real 段缺判定键时整段不认但 active 照读`() {
        /* 与四键段同一条纪律：缺 written 就整段不认（unknown 不冒充 off），
         * active 是另一格事实，照读。此时界面只能说"真模型通道"，不能说就绪或缺凭据。 */
        val health = EnginePayloads.health(
            JSONObject(
                """
                {"service":"s","dataDir":"/d","store":{"dir":"/d"},
                 "modelBackend":{"mode":"off","enabled":false,"ready":false,"model":"",
                   "real":{"state":"on","ready":true,"model":"deepseek-chat"},
                   "active":"real"}}
                """.trimIndent(),
            ),
        )
        val mb = health.modelBackend
        assertNotNull(mb)
        assertNull(mb!!.real)
        assertEquals("real", mb.active)
        assertEquals("真模型通道", mb.label)
    }

    @Test
    fun `旧引擎没有 real 与 active 两段时逐字走旧口径`() {
        /* 旧引擎只说 Studio 四键：界面不许替它补一句"真模型没开"。 */
        val mb = ModelBackendStatus("studio", true, true, "auto")
        assertNull(mb.real)
        assertEquals("", mb.active)
        assertEquals("studio", mb.channel)
        assertEquals("模型智能体 · auto", mb.label)
    }

    @Test
    fun `智能体档案按插件声明解析`() {
        val json = JSONObject(
            """
            {"id":"data_analyst","name":"数据分析师","summary":"先摸清表结构，再做概览。",
             "focus":["insight_get_column_profile","insight_summarize_dataset"],
             "reportMethod":"stragent_generate_report","followupMethod":"stragent_ask_followup",
             "pluginId":"str_agent","pluginName":"DataInsight·智能体","transport":"local"}
            """.trimIndent(),
        )
        val profile = EnginePayloads.agent(json)
        assertNotNull(profile)
        assertEquals("data_analyst", profile!!.id)
        assertEquals("数据分析师", profile.name)
        assertEquals(2, profile.focus.size)
        assertEquals("stragent_generate_report", profile.reportMethod)
        assertEquals("stragent_ask_followup", profile.followupMethod)
        assertEquals("str_agent", profile.pluginId)
        assertEquals("local", profile.transport)
        assertTrue(profile.canReport)
    }

    /**
     * 档案没声明通道 ⇒ 空串「没说」，不折成 "local"（挂账批 B）。
     *
     * 这个字段目前没有消费方，正因如此不能留一个会替插件宣布执行方式的缺省：
     * 下一个人读它时读到的是猜测，看上去却与引擎声明同形。与本文件 engine()
     * 「没有 transport 就不是由谁生成说明」保持同一口径。
     */
    @Test
    fun `档案没声明通道时留空不替它说 local`() {
        val profile = EnginePayloads.agent(
            JSONObject("""{"id":"data_analyst","reportMethod":"stragent_generate_report"}"""),
        )
        assertNotNull(profile)
        assertEquals("", profile!!.transport)
        assertEquals("data_analyst", profile.name)
    }

    /* 档案声明分家（D3-D-047）：客户端工具面只认 `tools`，`focus` 退回兼容位。
     * 这两条判据拦的是同一个复发根因——界面若还按 focus 数工具，清单同时声明两个字段时
     * 「界面说 2 个、引擎放行 3 个」就会分叉，而用户看到的分母正是他据以决策的那个数。 */
    @Test
    fun `工具面以 tools 为权威，focus 只是派生展示`() {
        val json = JSONObject(
            """
            {"id":"trend_analyst","name":"趋势分析师","summary":"沿时间看走势。",
             "tools":["insight_get_column_profile","insight_get_group_trend"],
             "focus":["insight_get_column_profile","insight_get_group_trend"],
             "kind":"report","systemPrompt":"你是趋势分析师：先确认有没有时间列。",
             "model":"","temperature":null,"maxSteps":8,"focusSource":"derived-from-tools",
             "reportMethod":"stragent_generate_report","followupMethod":"stragent_ask_followup"}
            """.trimIndent(),
        )
        val profile = EnginePayloads.agent(json)
        assertNotNull(profile)
        assertEquals(2, profile!!.tools.size)
        assertEquals("report", profile.kind)
        assertEquals("报告类", profile.kindLabel)
        /* 多出来的声明位（systemPrompt/model/temperature/maxSteps/focusSource）客户端不解析，
         * 但绝不能因为不认识就让解析崩掉或把工具面读错。 */
        assertEquals(listOf("insight_get_column_profile", "insight_get_group_trend"), profile.toolFace)
    }

    @Test
    fun `tools 与 focus 同时存在且不同时取 tools`() {
        val json = JSONObject(
            """
            {"id":"probe","name":"探针档案","summary":"s",
             "tools":["a_one","a_two"],"focus":["b_old"],
             "reportMethod":"stragent_generate_report","followupMethod":"stragent_ask_followup"}
            """.trimIndent(),
        )
        val profile = EnginePayloads.agent(json)!!
        assertEquals(1, profile.focus.size)
        assertEquals(listOf("a_one", "a_two"), profile.toolFace)
    }

    @Test
    fun `老清单只有 focus 时工具面退回它`() {
        val json = JSONObject(
            """
            {"id":"legacy","name":"老清单","summary":"s",
             "focus":["insight_summarize_dataset"],
             "reportMethod":"stragent_generate_report","followupMethod":"stragent_ask_followup"}
            """.trimIndent(),
        )
        val profile = EnginePayloads.agent(json)!!
        assertTrue(profile.tools.isEmpty())
        assertEquals(listOf("insight_summarize_dataset"), profile.toolFace)
        assertEquals("", profile.kindLabel)
    }

    @Test
    fun `两者都没声明时工具面为空，不替档案编工具`() {
        val json = JSONObject("""{"id":"bare","name":"裸档案","summary":"s"}""")
        val profile = EnginePayloads.agent(json)!!
        assertTrue(profile.toolFace.isEmpty())
        assertFalse(profile.canReport)
    }

    @Test
    fun `未知类别原样显示声明值，不硬归类`() {
        val json = JSONObject("""{"id":"x","name":"X","focus":["a"],"kind":"forecast"}""")
        val profile = EnginePayloads.agent(json)!!
        assertEquals("forecast", profile.kindLabel)
    }

    @Test
    fun `没有 id 的不是智能体档案`() {
        assertNull(EnginePayloads.agent(JSONObject("""{"name":"无名"}""")))
        assertNull(EnginePayloads.agent(null))
    }

    @Test
    fun `智能体清单按 id 取档案`() {
        val catalog = AgentCatalog(
            listOf(
                EnginePayloads.agent(JSONObject("""{"id":"trend_analyst","name":"趋势分析师"}"""))!!,
                EnginePayloads.agent(JSONObject("""{"id":"data_analyst","name":"数据分析师"}"""))!!,
            ),
        )
        assertEquals(listOf("data_analyst", "trend_analyst"), catalog.all.map { it.id })
        assertEquals("趋势分析师", catalog.byId("trend_analyst")?.name)
        assertNull(catalog.byId("nope"))
        assertFalse(catalog.isEmpty)
    }

    // ------------------------------------------------------------ 报告与追问

    @Test
    fun `报告解析带出调用轨迹与降级实况`() {
        val json = JSONObject(
            """
            {"agentId":"data_analyst","agentName":"数据分析师","datasetId":"ds_1",
             "datasetName":"闸门样例","goal":"看各门店销售",
             "report":"【数据分析师 · 闸门样例】…","calls":3,"failed":1,"degraded":true,
             "generatedAt":"2026-10-26T12:00:00.000Z",
             "steps":[
               {"index":1,"method":"insight_get_column_profile","label":"列画像","ok":true,"ms":12,"detail":"3 列"},
               {"index":2,"method":"insight_get_group_trend","label":"趋势分析","ok":false,"ms":8,"detail":"","error":"数据集中没有可用的时间列"}
             ]}
            """.trimIndent(),
        )
        val report = EnginePayloads.agentReport(json)
        assertEquals("数据分析师", report.agentName)
        assertEquals("闸门样例", report.datasetName)
        assertEquals(3, report.calls)
        assertEquals(1, report.failed)
        assertEquals(2, report.succeeded)
        assertTrue(report.degraded)
        assertEquals(2, report.steps.size)
        assertEquals("列画像", report.steps[0].label)
        assertTrue(report.steps[0].ok)
        assertFalse(report.steps[1].ok)
        assertEquals("数据集中没有可用的时间列", report.steps[1].error)
        assertEquals("数据分析师 · 闸门样例", report.headline)
    }

    @Test
    fun `报告缺轨迹段就照实给空不编`() {
        val report = EnginePayloads.agentReport(JSONObject("""{"agentId":"a","agentName":"甲"}"""))
        assertEquals(0, report.steps.size)
        assertEquals(0, report.calls)
        assertEquals(0, report.failed)
        assertFalse(report.degraded)
    }

    @Test
    fun `追问答复解析带出复用与重跑标记`() {
        val json = JSONObject(
            """
            {"agentId":"data_analyst","agentName":"数据分析师","datasetId":"ds_1",
             "datasetName":"闸门样例","question":"东店多少？","answer":"2400 元。",
             "reused":true,"rerun":false,"calls":3,"failed":0,"generatedAt":"2026-10-26T12:01:00.000Z"}
            """.trimIndent(),
        )
        val answer = EnginePayloads.agentAnswer(json)
        assertEquals("东店多少？", answer.question)
        assertTrue(answer.reused)
        assertFalse(answer.rerun)
        assertEquals(3, answer.calls)
    }

    private fun ability(method: String, surface: String, displayName: String = "") = AbilityDescriptor(
        method = method,
        description = "$displayName 说明。",
        keywords = emptyList(),
        params = emptyList(),
        timeoutSeconds = 15,
        execType = "LOCAL",
        confirmRequired = false,
        displayName = displayName,
        surface = surface,
    )
}
