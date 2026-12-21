package zcx.datainsight

import zcx.datainsight.presentation.access.AccessSnapshot

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.ChannelReadiness
import zcx.datainsight.platform.agent.KeyReceipt

class AnalysisRequestFactoryTest {
    @Test
    fun `请求带回目标 设定 通道与取消位`() {
        val factory = AnalysisRequestFactory(
            overrides = { mapOf("industry" to "retail") },
            usageLine = { runStartedAt -> "usage:$runStartedAt" },
            cancel = { true },
        )
        val state = AppUiState(
            agentGoal = "看趋势",
            analysisChoices = mapOf("role" to "date"),
            datasets = listOf(
                DatasetSummary(
                    datasetId = "ds_1",
                    name = "样例",
                    rows = 1,
                    columns = 2,
                    importedAt = 1L,
                    hasTime = false,
                ),
            ),
        )
        val access = AccessSnapshot(
            chosen = null,
            base = "",
            model = "",
            key = KeyReceipt.Absent,
            amooEnabled = false,
        )
        val readiness = ChannelReadiness(
            keyConfigured = false,
            studioLoggedIn = false,
            accessibilityOn = false,
            amooInstalled = false,
        )
        val request = factory.build(
            datasetId = "ds_1",
            datasetDigest = "digest",
            snapshot = state,
            access = access,
            readiness = readiness,
            plan = ChannelPlan.Deterministic(null),
        )

        assertEquals("ds_1", request.datasetId)
        assertEquals("看趋势", request.ctx.goal)
        assertEquals(mapOf("role" to "date"), request.ctx.brief)
        assertEquals(mapOf("industry" to "retail"), request.ctx.overrides)
        assertTrue(request.ctx.usageLine?.invoke()?.startsWith("usage:") == true)
        assertTrue(request.cancel())
        assertNotNull(request.context)
    }

    @Test
    fun `正文材料请求自动使用经典综述而非界面残留的 Agent 引擎`() {
        val factory = AnalysisRequestFactory(
            overrides = { emptyMap() },
            usageLine = { "usage" },
            cancel = { false },
        )
        val state = AppUiState(
            selectedReportEngineId = "editorial-deepdive",
            reportEngines = listOf("report-deepdive", "editorial-deepdive"),
            datasets = listOf(
                DatasetSummary(
                    datasetId = "ds_text",
                    name = "方案.docx",
                    rows = 26,
                    columns = 4,
                    importedAt = 1L,
                    hasTime = false,
                    proseChars = 44906,
                ),
            ),
        )
        val request = factory.build(
            datasetId = "ds_text",
            datasetDigest = "digest",
            snapshot = state,
            access = AccessSnapshot(null, "", "", KeyReceipt.Absent, false),
            readiness = ChannelReadiness(false, false, false, false),
            plan = ChannelPlan.Deterministic(null),
        )
        assertEquals("classic", request.engineId)
    }
}

