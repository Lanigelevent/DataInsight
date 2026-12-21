package zcx.datainsight.platform

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 接入自证回执的解析与口径（批 M-6 · D7-T-MIKA-4）。
 *
 * 引擎侧的编排由第十七道门禁 `model-verify-check.js` 验；这里只验**客户端读出来的形状**：
 *   1) 三态不许被兜底吞掉——`passed` / `failed` / `unverified` 之外一律 `Unknown`
 *      （把认不出来的值折成 `Failed`，用户会去查一个不存在的服务商故障；
 *      折成 `Passed` 就是拿缺证据冒充绿，**C-040**）；
 *   2) 计数与耗时**缺就是 null**，不折成 0（`null` 与 `0` 是两个事实，**M3-C-079**）；
 *   3) 形状不合（缺段、非数组、条目不是对象）时清空清单而不是整份读不出。
 */
class ModelVerifyTest {

    private fun reportOf(json: String): ModelVerifyReport = ModelVerifyPayloads.report(JSONObject(json))

    @Test
    fun `三态逐格翻对，认不出的值落 Unknown`() {
        assertEquals(ModelVerifyState.Passed, ModelVerifyPayloads.state("passed"))
        assertEquals(ModelVerifyState.Failed, ModelVerifyPayloads.state("failed"))
        assertEquals(ModelVerifyState.Unverified, ModelVerifyPayloads.state("unverified"))
        assertEquals("缺键不能折成 Failed", ModelVerifyState.Unknown, ModelVerifyPayloads.state(null))
        assertEquals("空串不能折成 Failed", ModelVerifyState.Unknown, ModelVerifyPayloads.state(""))
        assertEquals("将来新增的第四态不许被认成任何一种", ModelVerifyState.Unknown, ModelVerifyPayloads.state("skipped"))
    }

    @Test
    fun `耗时与消费者两格缺省是 null，不是 0 与 false`() {
        val report = reportOf("""{"candidates":[{"model":"m","role":"主"}]}""")
        val candidate = report.candidates.single()
        assertNull("引擎没给 ms 就不能显示成 0ms", candidate.ms)
        assertNull("引擎没给 hasConsumer 就不能宣布这一档没人用", candidate.hasConsumer)
        assertEquals(ModelVerifyState.Unknown, candidate.state)
        assertEquals("", candidate.reason)
    }

    @Test
    fun `计数整段缺失时是四个 null，不是四个 0`() {
        val report = reportOf("""{"channel":"real","listed":"live"}""")
        assertNull(report.tried)
        assertNull(report.passed)
        assertNull(report.failed)
        assertNull(report.unverified)
        assertEquals("没有 candidates 段就是空清单（不是读不出整份）", 0, report.candidates.size)
    }

    @Test
    fun `一份完整回执逐格对得上`() {
        val report = reportOf(
            """
            {"channel":"real","listed":"none","listedReason":"该服务商不提供模型清单端点（连通已证，目录不可列）",
             "candidates":[
               {"model":"step-5","role":"主","source":"channel","outcome":"passed","ms":212,"hasConsumer":true,"reason":""},
               {"model":"vl-pro","role":"看图","outcome":"failed","ms":88,"hasConsumer":false,"reason":"HTTP 404 no such model"},
               {"model":"tiny","role":"轻量","outcome":"unverified","hasConsumer":false,"reason":"这一轮没有试调用的通道"}],
             "skipped":[{"role":"目录","reason":"上限 3 截断，没试完"}],
             "summary":{"tried":3,"passed":1,"failed":1,"unverified":1},"maxCandidates":3,
             "note":"试了 3 个候选：过 1 / 没过 1 / 没能验 1","blockedReason":""}
            """.trimIndent(),
        )
        assertEquals("real", report.channel)
        assertEquals("none", report.listed)
        assertEquals(3, report.candidates.size)
        assertEquals(ModelVerifyState.Passed, report.candidates[0].state)
        assertEquals(212, report.candidates[0].ms)
        assertEquals("看图那一档没有消费者这件事要读得出来", false, report.candidates[1].hasConsumer)
        assertEquals("HTTP 404 no such model", report.candidates[1].reason)
        assertEquals(1 to 3, report.passed to report.tried)
        assertEquals(1, report.failed)
        assertEquals(1, report.unverified)
        assertEquals(3, report.maxCandidates)
        assertEquals("落选也要逐条带上原因", "上限 3 截断，没试完", report.skipped.single().reason)
        assertTrue(report.listedReason.contains("不提供模型清单端点"))
    }

    @Test
    fun `形状不合只丢那一格，不把整份读不出`() {
        val report = reportOf(
            """{"candidates":"不是数组","skipped":[{"reason":"没有 role 也算一条"},3,"x"],
               "summary":"x","maxCandidates":"三"}""",
        )
        assertEquals("candidates 不是数组就当空清单", 0, report.candidates.size)
        assertEquals("skipped 里不是对象的条目跳过", 1, report.skipped.size)
        assertEquals("", report.skipped.single().role)
        assertNull("summary 不是对象时四个计数都是没说", report.tried)
        assertNull("maxCandidates 不是数就不猜", report.maxCandidates)
    }

    @Test
    fun `通道没就绪时那句原因原样带出，不被当成失败`() {
        val report = reportOf(
            """{"channel":"rule","listed":"failed","blockedReason":"这一轮没有模型通道在用（不使用 AI 模型）",
               "candidates":[],"summary":{"tried":0,"passed":0,"failed":0,"unverified":0}}""",
        )
        assertEquals("这一轮没有模型通道在用（不使用 AI 模型）", report.blockedReason)
        assertEquals(0, report.tried)
        assertEquals("没就绪不是一条 failed", 0, report.failed)
    }

    /* ——— 话术表（屏上那三句就住在这里，所以钉它的就是钉界面）——— */

    private fun candidate(state: String, reason: String = "", ms: Int? = null) =
        ModelVerifyPayloads.candidate(
            JSONObject("""{"model":"m1","role":"主","outcome":"$state","reason":"$reason"}""")
                .copyMs(ms),
        )

    @Test
    fun `三句话互不相同，谁也不许冒充谁`() {
        val passed = ModelVerifyWording.stateLabel(candidate("passed"))
        val failed = ModelVerifyWording.stateLabel(candidate("failed", "HTTP 404"))
        val unverified = ModelVerifyWording.stateLabel(candidate("unverified", "没有试调用的通道"))
        val unknown = ModelVerifyWording.stateLabel(candidate("skipped"))
        assertEquals("通了", passed)
        assertEquals("没过：HTTP 404", failed)
        assertEquals("没能验：没有试调用的通道", unverified)
        assertEquals("认不出的状态不兜底成任何一种结论", "引擎没说清", unknown)
        assertTrue("「没过」与「没能验」必须长得不一样", failed != unverified)
    }

    @Test
    fun `耗时没给就不写 0ms`() {
        val withMs = ModelVerifyPayloads.candidate(JSONObject("""{"model":"m","role":"主","outcome":"passed","ms":212}"""))
        assertEquals("通了（212ms）", ModelVerifyWording.stateLabel(withMs))
        assertEquals("缺 ms 不能说成 0ms", "通了", ModelVerifyWording.stateLabel(candidate("passed")))
    }

    @Test
    fun `目录那一格不许把 none 说成没有模型`() {
        assertEquals("已列出", ModelVerifyWording.listedLabel("live", ""))
        assertTrue(
            "「没有模型」这句话不许出现在 none 那一格（列不出目录≠没有模型）",
            ModelVerifyWording.listedLabel("none", "").contains("不等于没有模型"),
        )
        assertEquals("引擎没说", ModelVerifyWording.listedLabel("", ""))
        assertTrue(ModelVerifyWording.listedLabel("failed", "").contains("不等于服务商不可用"))
    }

    @Test
    fun `不使用 AI 模型那一格说的是没有通道，不是失败`() {
        assertEquals("不使用 AI 模型（没有模型通道在位）", ModelVerifyWording.channelLabel("rule"))
        assertEquals("真模型通道", ModelVerifyWording.channelLabel("real"))
        assertEquals("引擎没说", ModelVerifyWording.channelLabel(""))
        assertEquals("引擎没说清那一句不许带 0", "未知（引擎未回报）", ModelVerifyWording.countLabel(null, ""))
    }

    @Test
    fun `逐候选那一行的左半是档名与模型，落选那行也有原因`() {
        val line = ModelVerifyWording.candidateLine(
            ModelVerifyPayloads.candidate(JSONObject("""{"model":"step-5","role":"看图","outcome":"failed","reason":"404"}""")),
        )
        assertEquals("看图 · step-5", line.first)
        assertEquals("没过：404", line.second)
        val blank = ModelVerifyWording.candidateLine(
            ModelVerifyPayloads.candidate(JSONObject("""{"outcome":"passed"}""")),
        )
        assertEquals("档名与模型都缺时也不能写出空标签", "候选 · —", blank.first)
        val skipped = ModelVerifyWording.skippedLine(ModelVerifySkipped("轻量", ""))
        assertEquals("没试：轻量", skipped.first)
        assertEquals("原因缺了也要说一句，不许留空格", "引擎没给原因", skipped.second)
    }

    /* ——— 来历分档（D7 `T-400` 的收尾半步）：那句话指认的对象跟着供给方走。
     * 硬凭据有两半：ENGINE 那一侧**逐字不许变**（旧断言与旧锚点才有继续有效的道理），
     * LOCAL 那一侧不许再指引擎——进程内那一路根本没有引擎，指它就是假归因（**C-045**）。 */

    @Test
    fun `默认来历是 ENGINE，Node 那一路的句子逐字不变`() {
        assertEquals("认不出的状态默认仍指引擎", "引擎没说清", ModelVerifyWording.stateLabel(candidate("skipped")))
        assertEquals("目录那一格默认仍指引擎", "引擎没说", ModelVerifyWording.listedLabel("", ""))
        assertEquals("通道那一格默认仍指引擎", "引擎没说", ModelVerifyWording.channelLabel(""))
        assertEquals("落选那一行默认仍指引擎", "引擎没给原因", ModelVerifyWording.skippedLine(ModelVerifySkipped("轻量", "")).second)
        assertEquals("缺计数默认仍说引擎未回报", "未知（引擎未回报）", ModelVerifyWording.countLabel(null, ""))
        assertEquals(
            "显式 ENGINE 与默认值必须同一个答案：默认一翻这条就断",
            ModelVerifyWording.stateLabel(candidate("skipped"), WordingSource.ENGINE),
            ModelVerifyWording.stateLabel(candidate("skipped")),
        )
    }

    @Test
    fun `进程内那一路只改谁没说那一半，三态那三句跟着答案不跟`() {
        val unknownLocal = ModelVerifyWording.stateLabel(candidate("skipped"), WordingSource.LOCAL)
        assertEquals("本机件没说清", unknownLocal)
        assertTrue("LOCAL 那一句不再指引擎：机器里根本没有引擎", !unknownLocal.contains("引擎"))
        assertEquals("本机件没说", ModelVerifyWording.listedLabel("", "", WordingSource.LOCAL))
        assertEquals("本机件没说", ModelVerifyWording.channelLabel("", WordingSource.LOCAL))
        assertEquals(
            "本机件没给原因",
            ModelVerifyWording.skippedLine(ModelVerifySkipped("轻量", ""), WordingSource.LOCAL).second,
        )
        assertEquals("未知（本机件未回报）", ModelVerifyWording.countLabel(null, "", WordingSource.LOCAL))
        assertEquals(
            "通了 / 没过 / 没能验说的是这一轮做了什么，与谁交的答案无关",
            ModelVerifyWording.stateLabel(candidate("passed"), WordingSource.ENGINE),
            ModelVerifyWording.stateLabel(candidate("passed"), WordingSource.LOCAL),
        )
        assertEquals(
            "带原因的那两句也不跟来历变",
            ModelVerifyWording.stateLabel(candidate("failed", "HTTP 404"), WordingSource.ENGINE),
            ModelVerifyWording.stateLabel(candidate("failed", "HTTP 404"), WordingSource.LOCAL),
        )
    }
}

/** `copyMs` 只为本批测试造"有 ms / 没 ms"两种候选，不改任何生产形状。 */
private fun JSONObject.copyMs(ms: Int?): JSONObject {
    val copy = JSONObject(this.toString())
    if (ms != null) copy.put("ms", ms)
    return copy
}
