package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class QwenEndpointRulesTest {
    private val planKey = "sk-sp-abcdefghijklmnop"
    private val paygoKey = "sk-abcdefghijklmnop"

    @Test
    fun `官方三类端点识别正确`() {
        assertEquals(QwenAccessMode.PAY_AS_YOU_GO, QwenEndpointRules.modeForEndpoint(QwenAccessMode.PAY_AS_YOU_GO.baseUrl))
        assertEquals(QwenAccessMode.TOKEN_PLAN, QwenEndpointRules.modeForEndpoint(QwenAccessMode.TOKEN_PLAN.baseUrl))
        assertEquals(QwenAccessMode.CODING_PLAN, QwenEndpointRules.modeForEndpoint(QwenAccessMode.CODING_PLAN.baseUrl))
        assertEquals(null, QwenEndpointRules.modeForEndpoint("https://proxy.example.com/v1"))
    }

    @Test
    fun `按量付费端点拒绝PlanKey`() {
        assertTrue(QwenEndpointRules.mismatch(planKey, QwenAccessMode.PAY_AS_YOU_GO.baseUrl))
        assertFalse(QwenEndpointRules.mismatch(paygoKey, QwenAccessMode.PAY_AS_YOU_GO.baseUrl))
    }

    @Test
    fun `Plan端点拒绝按量付费Key但自定义网关不猜`() {
        assertTrue(QwenEndpointRules.mismatch(paygoKey, QwenAccessMode.TOKEN_PLAN.baseUrl))
        assertTrue(QwenEndpointRules.mismatch(paygoKey, QwenAccessMode.CODING_PLAN.baseUrl))
        assertFalse(QwenEndpointRules.mismatch(planKey, QwenAccessMode.TOKEN_PLAN.baseUrl))
        assertFalse(QwenEndpointRules.mismatch(planKey, QwenAccessMode.CODING_PLAN.baseUrl))
        assertFalse(QwenEndpointRules.mismatch(planKey, "https://proxy.example.com/v1"))
    }
}
