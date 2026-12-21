package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AmooBridgeGateTest {
    @Test
    fun `旗标关着时只报 BLOCKED 不驱动屏幕`() {
        val r = AmooBridgeGate.evaluate(flagEnabled = false, installed = true, accessibilityOn = true, switchOn = true)
        assertEquals(AmooGateState.FLAG_OFF, r.state)
        assertTrue(r.blocked)
        assertTrue(r.reason!!.contains("实验功能开关未启用"))
        assertTrue(r.reason.contains("-PamooBridge=true"))
    }

    @Test
    fun `装没装 无障碍 开关 三档各自点名`() {
        assertEquals(
            AmooGateState.NOT_INSTALLED,
            AmooBridgeGate.evaluate(true, installed = false, accessibilityOn = true, switchOn = true).state,
        )
        assertEquals(
            AmooGateState.A11Y_OFF,
            AmooBridgeGate.evaluate(true, installed = true, accessibilityOn = false, switchOn = true).state,
        )
        assertEquals(
            AmooGateState.SWITCH_OFF,
            AmooBridgeGate.evaluate(true, installed = true, accessibilityOn = true, switchOn = false).state,
        )
    }

    @Test
    fun `四件齐才是 READY 且不带原因`() {
        val r = AmooBridgeGate.evaluate(flagEnabled = true, installed = true, accessibilityOn = true, switchOn = true)
        assertEquals(AmooGateState.READY, r.state)
        assertFalse(r.blocked)
        assertEquals(null, r.reason)
    }
}
