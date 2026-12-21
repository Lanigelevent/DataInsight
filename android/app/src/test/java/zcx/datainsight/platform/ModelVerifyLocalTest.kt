package zcx.datainsight.platform

import com.stragent.core.ports.ChatResult
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.CatalogOutcome

/**
 * 本机自证装配层的形状测试（批 CT-1-e）。
 *
 * 判定核本身与引擎逐字对账在 `ModelVerifyParityTest`（金标 60 条，期望值是跑出来的）；
 * 这里只管**装配那一层**：四档目录回执怎么翻成判定输入、Studio 的兜底清单为什么不算"站点列出的"、
 * 一次试调用怎么变成一次结论、以及报告字段一格都不许丢。
 */
class ModelVerifyLocalTest {

    @Test
    fun `目录四档各归一档不并档`() {
        val listed = ModelVerifyLocal.listReturnOf(CatalogOutcome.Listed(listOf("a", "b")))
        assertTrue(listed is ListReturn.Shaped && listed.source == "live" && listed.models == listOf("a", "b"))

        val auth = ModelVerifyLocal.listReturnOf(CatalogOutcome.Auth(401))
        assertTrue(auth is ListReturn.Shaped && auth.source == "failed" && auth.models == null)
        assertEquals("认证没过（HTTP 401）", (auth as ListReturn.Shaped).message)

        val net = ModelVerifyLocal.listReturnOf(CatalogOutcome.Network("连不上服务"))
        assertEquals("failed", (net as ListReturn.Shaped).source)
        assertEquals("连不上服务", net.message)

        val none = ModelVerifyLocal.listReturnOf(CatalogOutcome.NotConfigured("先填地址"))
        assertEquals("failed", (none as ListReturn.Shaped).source)
        assertEquals("先填地址", none.message)

        // 空清单是真给了 0 个，不许折成"没列出来"
        val empty = ModelVerifyLocal.listReturnOf(CatalogOutcome.Listed(emptyList())) as ListReturn.Shaped
        assertEquals("live", empty.source)
        assertEquals(0, empty.models?.size)
    }

    @Test
    fun `兜底清单不算站点列出的`() {
        val site = JSONObject().put("result", JSONObject()
            .put("source", "site")
            .put("models", JSONArray().put(JSONObject().put("id", "m-a")).put(JSONObject().put("id", "m-b"))))
        val siteOut = ModelVerifyLocal.studioListReturnOf(site) as ListReturn.Shaped
        assertEquals("live", siteOut.source)
        assertEquals(listOf("m-a", "m-b"), siteOut.models)

        val fallback = JSONObject().put("result", JSONObject()
            .put("source", "fallback")
            .put("note", "这次走的是内置兜底清单")
            .put("models", JSONArray().put(JSONObject().put("id", "m-a"))))
        val fallbackOut = ModelVerifyLocal.studioListReturnOf(fallback) as ListReturn.Shaped
        assertEquals("兜底那一档必须报成 none：把写死的清单念成服务商列出的就是过期数字当现值（D5-T-327）", "none", fallbackOut.source)
        assertEquals("这次走的是内置兜底清单", fallbackOut.message)
        assertEquals("none 档不进候选，模型表交空表", 0, fallbackOut.models?.size)

        val noResult = ModelVerifyLocal.studioListReturnOf(JSONObject()) as ListReturn.Shaped
        assertEquals("none", noResult.source)
        assertTrue(noResult.message!!.contains("内置兜底清单"))
    }

    @Test
    fun `一次试调用只说自己看得见的`() {
        val ok = ModelVerifyLocal.callReturnOf(ChatResult(text = "pong", totalTokens = 7, truncated = false), 120L) as CallReturn.Shaped
        assertEquals(true, ok.ok)
        assertTrue("回执字数要看得见：${ok.message}", ok.message!!.contains("4 字") || ok.message!!.contains("字"))
        assertEquals(120L, ok.ms)

        val truncated = ModelVerifyLocal.callReturnOf(ChatResult(text = "pong", totalTokens = 256, truncated = true), 90L) as CallReturn.Shaped
        assertTrue("被截断这件事要说出来：${truncated.message}", truncated.message!!.contains("截断"))

        val blank = ModelVerifyLocal.callReturnOf(ChatResult(text = "   ", totalTokens = 0, truncated = false), 30L) as CallReturn.Shaped
        assertEquals("空正文按没通报，不折成通了但没内容", false, blank.ok)
        assertEquals("empty", blank.kind)

        assertEquals(CallReturn.Absent, ModelVerifyLocal.callReturnOf(null, 10L))
    }

    @Test
    fun `本机三档只有一档有出处`() {
        val configured = ModelVerifyLocal.rolesOf("deepseek-x")
        assertEquals(listOf("主", "看图", "轻量"), configured.map { it.role })
        assertEquals("deepseek-x", configured[0].effective)
        assertEquals("主档吃本机那一格模型名", "role", configured[0].source)
        // 另两档今天在本机没有设定面：交缺键 ⇒ written=false、effective=null，由 skipped 如实点名
        assertEquals(listOf(false, false), configured.drop(1).map { it.written })
        assertEquals(listOf(null, null), configured.drop(1).map { it.effective })
        assertEquals(listOf("none", "none"), configured.drop(1).map { it.source })

        val blank = ModelVerifyLocal.rolesOf("   ")
        assertEquals("空白模型名不许折成某一档配好了", listOf(null, null, null), blank.map { it.effective })
        assertTrue(blank.none { it.written })
    }

    @Test
    fun `报告一格都不许丢`() {
        val statuses = ModelVerifyLocal.rolesOf("m1")
        val transport = object : ModelVerifyTransport {
            override val hasListModels = true
            override val hasCallOnce = true
            override val callNote: String? = null
            override fun listModels(): ListReturn = ListReturn.Shaped(source = "live", models = listOf("m1", "m2"), message = null)
            override fun callOnce(model: String, prompt: String): CallReturn =
                if (model == "m1") CallReturn.Shaped(ok = true, ms = 50L) else CallReturn.Shaped(ok = false, kind = "timeout", message = "没等到")
        }
        val run = ModelVerifyCore.verifyAccess(statuses, transport, "", 123L)
        val report = ModelVerifyLocal.reportOf(ModelVerifyLocal.CHANNEL_REAL, run, "")
        assertEquals("real", report.channel)
        assertEquals(run.listed, report.listed)
        assertEquals(run.listedReason, report.listedReason)
        assertEquals(run.note, report.note)
        assertEquals(run.summary.tried, report.tried)
        assertEquals(run.summary.passed, report.passed)
        assertEquals(run.maxCandidates, report.maxCandidates)
        assertEquals(run.candidates.size, report.candidates.size)
        assertEquals(run.skipped.size, report.skipped.size)
        // 逐候选的 ms 一格都不许折成 0
        assertEquals(run.candidates.map { it.ms }, report.candidates.map { it.ms?.toLong() })
        assertEquals(ModelVerifyState.Passed, report.candidates.first { it.model == "m1" }.state)
        assertEquals(ModelVerifyState.Failed, report.candidates.first { it.model == "m2" }.state)
    }

    @Test
    fun `没有通道时报的是那句话而不是没通`() {
        val run = ModelVerifyCore.verifyAccess(ModelVerifyLocal.rolesOf(""), null, "这一轮没有模型通道在用", 1L)
        assertEquals("failed", run.listed)
        assertEquals("这一轮没有模型通道在用", run.listedReason)
        assertEquals(0, run.summary.tried)
        assertTrue("一句整轮话术要落在 note 上：${run.note}", run.note.contains("这一轮什么也没证明"))
        val report = ModelVerifyLocal.reportOf(ModelVerifyLocal.CHANNEL_RULE, run, "这一轮没有模型通道在用")
        assertEquals("rule", report.channel)
        assertEquals("这一轮没有模型通道在用", report.blockedReason)
        // 没通道 ⇒ 没有任何候选被误报成 failed
        assertTrue(report.candidates.isEmpty())
    }
}
