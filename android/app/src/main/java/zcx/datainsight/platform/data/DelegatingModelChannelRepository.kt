package zcx.datainsight.platform.data

import zcx.datainsight.platform.ModelVerifyReport
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelOption as AgentModelOption
import zcx.datainsight.platform.domain.model.ModelChannel
import zcx.datainsight.platform.domain.model.ModelChoice
import zcx.datainsight.platform.domain.repository.ModelChannelRepository
import zcx.datainsight.platform.domain.repository.ModelVerifySummary

/** 模型通道适配器：清单映射既有 ModelOption，自证摘要映射既有 ModelVerifyReport。 */
class DelegatingModelChannelRepository(
    private val choiceSource: () -> List<AgentModelOption>,
    private val verifyAccess: suspend (String) -> ModelVerifyReport,
) : ModelChannelRepository {
    override fun choices(): List<ModelChoice> = choiceSource().map(::toDomain)

    override suspend fun verify(profileId: String): ModelVerifySummary {
        val report = verifyAccess(profileId)
        return ModelVerifySummary(
            tried = report.tried,
            passed = report.passed,
            failed = report.failed,
            unverified = report.unverified,
            note = report.note,
        )
    }

    private fun toDomain(option: AgentModelOption): ModelChoice = ModelChoice(
        id = option.id,
        label = option.label,
        sourceLabel = option.sourceLabel,
        channel = option.channel.toDomain(),
        ready = option.ready,
        blockedReason = option.blockedReason,
    )

    private fun Channel?.toDomain(): ModelChannel? = when (this) {
        null -> null
        Channel.OPENAI -> ModelChannel.OPENAI
        Channel.STUDIO -> ModelChannel.STUDIO
        Channel.AMOO -> ModelChannel.AMOO
        Channel.LOCAL -> ModelChannel.LOCAL
    }
}
