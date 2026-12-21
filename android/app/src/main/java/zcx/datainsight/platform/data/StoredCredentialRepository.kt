package zcx.datainsight.platform.data

import zcx.datainsight.platform.agent.CredentialRules
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.KeyProfile as AgentKeyProfile
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.SaveOutcome
import zcx.datainsight.platform.domain.model.KeyProfile
import zcx.datainsight.platform.domain.model.KeyStatus
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.KeyWriteOutcome

/**
 * CredentialRepository 的 data 实现：档案读写走注入的 prefs 委托，Key 读写只走 CredentialStore。
 * 三态措辞仍由 `CredentialRules.status` 单处产出——这一层不写第二份句子。
 */
class StoredCredentialRepository(
    private val loadProfiles: () -> List<AgentKeyProfile>,
    private val storeProfiles: (List<AgentKeyProfile>) -> Unit,
    private val storeFor: (String) -> CredentialStore,
) : CredentialRepository {
    override fun profiles(): List<KeyProfile> = loadProfiles().map(::toDomain)

    override fun saveProfile(profile: KeyProfile) {
        val current = loadProfiles().toMutableList()
        val legacy = toAgent(profile)
        val index = current.indexOfFirst { it.id == profile.id }
        if (index >= 0) current[index] = legacy else current += legacy
        storeProfiles(current)
    }

    override fun deleteProfile(profileId: String) {
        storeProfiles(loadProfiles().filterNot { it.id == profileId })
    }

    override fun status(profileId: String): KeyStatus {
        val receipt = storeFor(profileId).read()
        return KeyStatus(status = CredentialRules.status(receipt), ready = receipt is KeyReceipt.Present)
    }

    override fun saveKey(profileId: String, key: String): KeyWriteOutcome =
        when (val outcome = storeFor(profileId).save(key)) {
            is SaveOutcome.Saved -> KeyWriteOutcome.Saved(outcome.fingerprint)
            is SaveOutcome.Rejected -> KeyWriteOutcome.Rejected(CredentialRules.wording(outcome.cause))
            is SaveOutcome.Failed -> KeyWriteOutcome.Failed(outcome.reason)
        }

    override fun clearKey(profileId: String): Boolean = storeFor(profileId).clear()

    private fun toDomain(profile: AgentKeyProfile): KeyProfile =
        KeyProfile(profile.id, profile.label, profile.baseUrl, profile.model)

    private fun toAgent(profile: KeyProfile): AgentKeyProfile =
        AgentKeyProfile(profile.id, profile.label, profile.baseUrl, profile.model)
}
