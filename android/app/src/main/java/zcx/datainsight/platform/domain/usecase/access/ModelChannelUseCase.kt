package zcx.datainsight.platform.domain.usecase.access

import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelRoute
import zcx.datainsight.platform.agent.ModelRoutes
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.SourceInputs

/** 模型通道清单：并存顺序、认不出回不使用 AI 模型等决策仍住 ModelSources 纯层；本类是用例入口。 */
class ModelChannelUseCase {
    fun choices(inputs: SourceInputs): List<ModelOption> = ModelSources.build(inputs)

    fun resolve(selected: String, choices: List<ModelOption>): ModelOption =
        ModelSources.resolve(selected, choices)

    fun route(selected: String, choices: List<ModelOption>): ModelRoute =
        ModelRoutes.resolve(selected, choices)
}
