package zcx.datainsight.platform.domain.usecase.access

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.domain.model.KeyProfile
import zcx.datainsight.platform.domain.model.KeyStatus
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.KeyWriteOutcome

class ModelAccessUseCaseTest {
    private class FakeRepository : CredentialRepository {
        val stored = mutableListOf(KeyProfile("p1", "主", "https://api.example.com/v1", "m"))
        var savedKey: Pair<String, String>? = null
        var cleared: String? = null

        override fun profiles(): List<KeyProfile> = stored.toList()

        override fun saveProfile(profile: KeyProfile) {
            stored.removeAll { it.id == profile.id }
            stored += profile
        }

        override fun deleteProfile(profileId: String) {
            stored.removeAll { it.id == profileId }
        }

        override fun status(profileId: String): KeyStatus = KeyStatus("已配置", true)

        override fun saveKey(profileId: String, key: String): KeyWriteOutcome {
            savedKey = profileId to key
            return KeyWriteOutcome.Saved("abcd")
        }

        override fun clearKey(profileId: String): Boolean {
            cleared = profileId
            return true
        }
    }

    @Test
    fun `档案与 Key 动作全部委托仓库`() {
        val repo = FakeRepository()
        val useCase = ModelAccessUseCase(repo)

        assertEquals(1, useCase.profiles().size)
        assertTrue(useCase.status("p1").ready)

        useCase.saveProfile(KeyProfile("p2", "副", "https://api.example.com/v1", "m2"))
        assertEquals(2, useCase.profiles().size)

        val outcome = useCase.saveKey("p2", "sk-abcdefghijklmnop")
        assertTrue(outcome is KeyWriteOutcome.Saved)
        assertEquals("p2" to "sk-abcdefghijklmnop", repo.savedKey)

        assertTrue(useCase.clearKey("p2"))
        assertEquals("p2", repo.cleared)

        useCase.deleteProfile("p2")
        assertEquals(1, useCase.profiles().size)
    }
}
