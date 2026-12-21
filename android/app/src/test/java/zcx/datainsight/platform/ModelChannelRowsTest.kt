package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.Channel

/**
 * 「模型通道」卡的本机行（D5 `T-398`）。
 *
 * 立案现场：引擎整轮起不来时这张卡五行现读 `未知（引擎未回报）` / `未知` / `—`，
 * 而会话与开关的读写早就落在本机 `files/studio/`。这一组钉的是"接上了本机出处"，
 * 以及**不许从一个字段倒推另一个字段**（生效通道是不使用 AI 模型 ≠ Studio 没登录）。
 */
class ModelChannelRowsTest {
    private fun status(enabled: Boolean, ready: Boolean, model: String = "") = StudioStatus(
        enabled = enabled, ready = ready, mode = "studio", model = model, source = "paste",
        savedAt = 0L, verifiedStudio = null, configProblem = "", sessionProblem = "", canPersist = true,
    )

    @Test
    fun `没选通道时说不使用 AI 模型但不替Studio下结论`() {
        val rows = ModelChannelRows.local(null, null, keyReady = false).toMap()
        assertEquals(ModelChannelRows.RULE, rows["生效通道"])
        assertEquals("本机件没回话要说明白，不许折成未登录", ModelChannelRows.UNKNOWN_LOCAL, rows["Studio 开关"])
        assertEquals(ModelChannelRows.UNKNOWN_LOCAL, rows["Studio 登录态"])
    }

    @Test
    fun 选了Studio且已登录时开关与登录态各读各的() {
        val rows = ModelChannelRows.local(Channel.STUDIO, status(enabled = false, ready = true), keyReady = false).toMap()
        assertEquals(ModelChannelRows.STUDIO, rows["生效通道"])
        assertEquals(ModelChannelRows.OFF, rows["Studio 开关"])
        assertEquals("开关关着也可以先登录好：这一句不能由生效通道那行倒推", "已登录（开关关着，登录态保留）", rows["Studio 登录态"])
    }

    @Test
    fun 选了API_Key且填了Key时真模型那行插在第二位() {
        val rows = ModelChannelRows.localAll(Channel.OPENAI, status(true, true, "glm-4"), keyReady = true, accessModel = "glm-4")
        assertEquals("生效通道", rows[0].first)
        assertEquals("真模型", rows[1].first)
        assertTrue(rows[1].second.contains("就绪（glm-4）"))
        assertEquals("Studio 开关", rows[2].first)
    }

    @Test
    fun 没填Key时既有名字也说缺哪一样() {
        val rows = ModelChannelRows.local(Channel.OPENAI, null, keyReady = false).toMap()
        assertEquals("不使用 AI 模型（选了 API Key 但还没填 Key）", rows["生效通道"])
        assertEquals("missing", ModelChannelRows.badgeKind(Channel.OPENAI, null, keyReady = false))
        assertEquals("缺凭据", ModelChannelRows.badgeLabel("missing"))
        assertNull("没选 OPENAI 就不该凭空摆真模型那一行", ModelChannelRows.localRealRow(Channel.STUDIO, false, ""))
    }

    @Test
    fun 本机件没回话时那颗键给的是动作而不是等待() {
        assertEquals("登录 Step Studio", ModelChannelRows.localButtonLabel(null))
        assertFalse(
            "进程内那一路不许再说「引擎未就绪」：点了走的是本机登录流程",
            ModelChannelRows.localButtonLabel(null).contains("引擎"),
        )
        assertEquals("管理登录与开关", ModelChannelRows.localButtonLabel(status(enabled = true, ready = true)))
    }
}
