package zcx.datainsight.platform.domain.usecase.access

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.SourceInputs

class ModelChannelUseCaseTest {
    private fun inputs() = SourceInputs(
        profiles = emptyList(),
        keys = emptyMap(),
        studio = null,
        studioModels = null,
        amooEnabled = false,
        amooInstalled = false,
        accessibilityOn = false,
        amooBridgeEnabled = false,
        localModelReady = false,
    )

    @Test
    fun `清单含不使用 AI 模型 且认不出的选中回不使用 AI 模型`() {
        val useCase = ModelChannelUseCase()
        val choices = useCase.choices(inputs())
        assertTrue(choices.any { it.id == ModelSources.RULE_ID })
        assertEquals(ModelSources.RULE_ID, useCase.resolve("no-such-model", choices).id)
    }

    @Test
    fun `选中的不使用 AI 模型原样保留`() {
        val useCase = ModelChannelUseCase()
        val choices = useCase.choices(inputs())
        assertEquals(ModelSources.RULE_ID, useCase.resolve(ModelSources.RULE_ID, choices).id)
    }
}
