package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StudioPayloadsTest {
    @Test
    fun `status 保留登录态三态与 UTC 时刻，缺失字段按默认值`() {
        val result = JSONObject()
            .put("enabled", true)
            .put("ready", true)
            .put("mode", "studio")
            .put("model", "auto")
            .put("source", "sms")
            .put("savedAt", "2026-10-26T11:54:26.107Z")
            .put("verifiedStudio", JSONObject.NULL)
            .put("configProblem", "配置问题")
            .put("sessionProblem", "")
            .put("canPersist", true)
        val status = StudioPayloads.status(result)
        assertTrue(status.enabled)
        assertTrue(status.ready)
        assertEquals("studio", status.mode)
        assertEquals("auto", status.model)
        assertEquals("sms", status.source)
        assertEquals("短信验证码", status.sourceLabel)
        assertEquals(parseUtcMillis("2026-10-26T11:54:26.107Z"), status.savedAt)
        assertNull("验证态没回话时必须是未知，不能折成 false", status.verifiedStudio)
        assertEquals("配置问题", status.problem)
        assertTrue(status.canPersist)
        assertEquals("未验证（站点这次没回话）", status.verifiedLabel)

        val refused = StudioPayloads.status(
            JSONObject().put("ready", true).put("verifiedStudio", false).put("source", "paste"),
        )
        assertEquals(false, refused.verifiedStudio)
        assertEquals("Studio 接口曾拒绝（401）", refused.verifiedLabel)
        assertEquals("粘贴登录态", refused.sourceLabel)
        assertFalse(refused.enabled)
        assertEquals(0L, refused.savedAt)

        val missing = StudioPayloads.status(JSONObject().put("ready", true).put("verifiedStudio", true))
        assertEquals(true, missing.verifiedStudio)
        assertEquals("Studio 接口已接受", missing.verifiedLabel)
        assertEquals("—", missing.sourceLabel)
    }

    @Test
    fun `instant 认数字与 ISO 串，认不出的形状返回零`() {
        assertEquals(0L, StudioPayloads.instant(null))
        assertEquals(0L, StudioPayloads.instant(JSONObject.NULL))
        assertEquals(42L, StudioPayloads.instant(42))
        assertEquals(parseUtcMillis("2026-10-26T11:54:26.107Z"), StudioPayloads.instant(" 2026-10-26T11:54:26.107Z "))
        assertEquals(0L, StudioPayloads.instant("2026-13-45T99:00:00Z"))
        assertEquals(0L, StudioPayloads.instant("not-a-time"))
        assertEquals(0L, StudioPayloads.instant(true))
        assertEquals(0L, StudioPayloads.instant(JSONObject()))
    }

    @Test
    fun `send login verification 与 models 按回执原样解析`() {
        val send = StudioPayloads.send(
            JSONObject().put("sent", true).put("account", "138****0000").put("cooldownMs", 60_000).put("note", "已发送"),
        )
        assertTrue(send.sent)
        assertEquals("138****0000", send.account)
        assertEquals(60_000, send.cooldownMs)
        assertEquals("已发送", send.note)

        assertNull(StudioPayloads.verification(null))
        val login = StudioPayloads.login(
            JSONObject()
                .put("ready", true)
                .put("note", "登录成功")
                .put("verification", JSONObject().put("loginHost", true).put("studio", true)),
        )
        assertTrue(login.status.ready)
        assertEquals("登录成功", login.note)
        assertEquals("true", login.verification?.studio)
        assertTrue(login.verification?.loginHost == true)
        assertEquals(true, login.verification?.studioAccepted)

        val unknown = StudioPayloads.verification(JSONObject().put("studio", JSONObject.NULL))
        assertEquals("unknown", unknown?.studio)
        assertNull(unknown?.studioAccepted)
        val stringStudio = StudioPayloads.verification(JSONObject().put("studio", "false"))
        assertEquals("false", stringStudio?.studio)
        assertEquals(false, stringStudio?.studioAccepted)

        val modelsJson = JSONObject()
            .put("source", "site")
            .put("note", "站点清单")
            .put(
                "models",
                JSONArray()
                    .put(JSONObject().put("id", "auto").put("name", "Auto").put("isDefault", true))
                    .put(JSONObject().put("name", "没有 id 的条目"))
                    .put(JSONObject().put("id", "step-5-preview")),
            )
        val models = StudioPayloads.models(modelsJson)
        assertTrue(models.fromSite)
        assertEquals("站点清单", models.note)
        assertEquals(listOf("auto", "step-5-preview"), models.models.map { it.id })
        assertEquals("Auto", models.models[0].name)
        assertTrue(models.models[0].isDefault)
        assertEquals("step-5-preview", models.models[1].name)
        assertFalse(models.models[1].isDefault)

        val fallback = StudioPayloads.models(JSONObject().put("source", "fallback"))
        assertFalse(fallback.fromSite)
        assertTrue(fallback.models.isEmpty())
    }
}
