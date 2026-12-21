package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.KeyProfile
import zcx.datainsight.platform.domain.model.KeyStatus

/** 写 Key 的回执：成功带尾号指纹，拒写与故障分开；不提供任何读回值的方法。 */
sealed interface KeyWriteOutcome {
    data class Saved(val fingerprint: String) : KeyWriteOutcome
    data class Rejected(val reason: String) : KeyWriteOutcome
    data class Failed(val reason: String) : KeyWriteOutcome
}

/**
 * 凭据与档案的领域出口。Key 值只在 [saveKey]/[clearKey] 的调用参数里经过，
 * 本接口不提供任何读回值的方法——domain 只持有状态与元数据。
 */
interface CredentialRepository {
    fun profiles(): List<KeyProfile>
    fun saveProfile(profile: KeyProfile)
    fun deleteProfile(profileId: String)
    fun status(profileId: String): KeyStatus
    fun saveKey(profileId: String, key: String): KeyWriteOutcome
    fun clearKey(profileId: String): Boolean
}
