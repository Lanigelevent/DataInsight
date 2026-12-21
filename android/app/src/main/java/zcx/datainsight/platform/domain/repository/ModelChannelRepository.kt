package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.ModelChoice

/** 接入自证的三态摘要；null = 那一格没读数（与 0 是两种真相）。 */
data class ModelVerifySummary(
    val tried: Int?,
    val passed: Int?,
    val failed: Int?,
    val unverified: Int?,
    val note: String = "",
)

interface ModelChannelRepository {
    fun choices(): List<ModelChoice>
    suspend fun verify(profileId: String): ModelVerifySummary
}
