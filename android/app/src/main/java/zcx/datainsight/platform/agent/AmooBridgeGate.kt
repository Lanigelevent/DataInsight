package zcx.datainsight.platform.agent

/** 5.3 AMOO 桥接的旗标与前置闸（DC-4 / CY 前置）。纯函数，JVM 逐条可证伪。 */
enum class AmooGateState { FLAG_OFF, NOT_INSTALLED, A11Y_OFF, SWITCH_OFF, READY }

data class AmooGateResult(val state: AmooGateState, val blocked: Boolean, val reason: String?)

object AmooBridgeGate {
    const val GRADLE_FLAG = "amooBridge"

    fun evaluate(
        flagEnabled: Boolean,
        installed: Boolean,
        accessibilityOn: Boolean,
        switchOn: Boolean,
    ): AmooGateResult = when {
        !flagEnabled -> AmooGateResult(
            AmooGateState.FLAG_OFF,
            true,
            "AMOO 实验功能开关未启用（-P$GRADLE_FLAG=true 且重出包才启用）：本版只保留通道选择，不驱动屏幕",
        )
        !installed -> AmooGateResult(
            AmooGateState.NOT_INSTALLED,
            true,
            "这台手机没有安装 AMOO：这一路仍可选，但驱动会停在「打开目标应用」这一步，装好后重试",
        )
        !accessibilityOn -> AmooGateResult(
            AmooGateState.A11Y_OFF,
            true,
            "本应用的无障碍服务没有开启：AMOO 靠它读屏，先去系统设置里开启",
        )
        !switchOn -> AmooGateResult(AmooGateState.SWITCH_OFF, true, "AMOO 的开关没开：先在设置里把它打开")
        else -> AmooGateResult(AmooGateState.READY, false, null)
    }
}
