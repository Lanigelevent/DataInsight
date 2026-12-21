package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.StudioStatus

class ModelRoutesTest {
    @Test
    fun `自动档在本机就绪时只走本机`() {
        val route = ModelRoutes.resolve(ModelRoutes.AUTO_ID, ModelSources.build(inputs(localReady = true, studioReady = true)))
        assertEquals(Channel.LOCAL, route.effective.channel)
        assertFalse(route.usedFallback)
        assertTrue(route.note!!.contains("只走本机"))
    }

    @Test
    fun `自动档在本机未就绪时按顺序使用首个就绪云端`() {
        val route = ModelRoutes.resolve(ModelRoutes.AUTO_ID, ModelSources.build(inputs(localReady = false, studioReady = true)))
        assertEquals(Channel.STUDIO, route.effective.channel)
        assertTrue(route.usedFallback)
        assertTrue(route.note!!.contains("云端兜底"))
    }

    @Test
    fun `自动档在本机与云端都未就绪时退回规则并说明缺口`() {
        val route = ModelRoutes.resolve(ModelRoutes.AUTO_ID, ModelSources.build(inputs(localReady = false, studioReady = false)))
        assertNull(route.effective.channel)
        assertEquals(ModelSources.RULE_ID, route.effective.id)
        assertFalse(route.usedFallback)
        assertTrue(route.note!!.contains("没有就绪的云端模型"))
    }

    @Test
    fun `具体模型没就绪时不借自动档静默换通道`() {
        val route = ModelRoutes.resolve(ModelSources.LOCAL_ID, ModelSources.build(inputs(localReady = false, studioReady = true)))
        assertEquals(Channel.LOCAL, route.effective.channel)
        assertFalse(route.effective.ready)
        assertFalse(route.usedFallback)
        assertNull(route.note)
    }

    @Test
    fun `目录始终列出自动档，云端就绪即可选`() {
        val options = ModelSources.build(inputs(localReady = false, studioReady = true))
        val auto = options.first { it.id == ModelRoutes.AUTO_ID }
        assertTrue(auto.ready)
        assertNull(auto.blockedReason)
    }

    private fun inputs(localReady: Boolean, studioReady: Boolean): SourceInputs = SourceInputs(
        profiles = listOf(KeyProfile("default", "主服务商", "https://example.invalid/v1", "cloud-model")),
        keys = mapOf("default" to KeyReceipt.Absent),
        studio = StudioStatus(
            enabled = true,
            ready = studioReady,
            mode = "sms",
            model = "auto",
            source = "sms",
            savedAt = 0L,
            verifiedStudio = true,
            configProblem = "",
            sessionProblem = "",
            canPersist = true,
        ),
        studioModels = null,
        amooEnabled = false,
        amooInstalled = false,
        accessibilityOn = false,
        localModelReady = localReady,
    )
}
