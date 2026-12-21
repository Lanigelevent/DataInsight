package zcx.datainsight.platform.domain.usecase.access

import zcx.datainsight.platform.domain.model.KeyProfile
import zcx.datainsight.platform.domain.model.KeyStatus
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.KeyWriteOutcome

/** 访问鉴权域：档案与 Key 的动作都经凭据仓库；Key 值不在此层保存。 */
class ModelAccessUseCase(private val repository: CredentialRepository) {
    fun profiles(): List<KeyProfile> = repository.profiles()

    fun status(profileId: String): KeyStatus = repository.status(profileId)

    fun saveProfile(profile: KeyProfile) = repository.saveProfile(profile)

    fun deleteProfile(profileId: String) = repository.deleteProfile(profileId)

    fun saveKey(profileId: String, key: String): KeyWriteOutcome = repository.saveKey(profileId, key)

    fun clearKey(profileId: String): Boolean = repository.clearKey(profileId)
}
