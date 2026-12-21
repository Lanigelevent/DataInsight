package zcx.datainsight.platform.data

import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.KeyProfile as AgentKeyProfile
import zcx.datainsight.platform.agent.KeyProtector
import zcx.datainsight.platform.agent.SaveOutcome
import zcx.datainsight.platform.domain.model.KeyProfile
import zcx.datainsight.platform.domain.repository.KeyWriteOutcome

class StoredCredentialRepositoryTest {
    private class Fake(
        override var available: Boolean = true,
        var corrupt: Boolean = false,
    ) : KeyProtector {
        override fun wrap(plain: String): ByteArray? =
            if (!available) null else ("iv:" + plain.reversed()).toByteArray(Charsets.UTF_8)

        override fun unwrap(bytes: ByteArray): String? {
            if (corrupt || !available) return null
            val text = String(bytes, Charsets.UTF_8)
            return if (text.startsWith("iv:")) text.removePrefix("iv:").reversed() else null
        }
    }

    @Test
    fun `档案与 Key 的写入 状态 清除`() {
        val dir = Files.createTempDirectory("di-cred-").toFile()
        try {
            var stored: List<AgentKeyProfile> = emptyList()
            val store = CredentialStore(dir, Fake())
            val repo = StoredCredentialRepository({ stored }, { stored = it }, { store })
            val profile = KeyProfile("p1", "主", "https://api.example.com/v1", "m")
            repo.saveProfile(profile)
            assertEquals(listOf(profile), repo.profiles())
            assertFalse(repo.status("p1").ready)

            val saved = repo.saveKey("p1", "sk-abcdefghijklmnop")
            assertTrue(saved is KeyWriteOutcome.Saved)
            val status = repo.status("p1")
            assertTrue(status.ready)
            assertTrue(status.status.contains("已配置"))

            assertTrue(repo.clearKey("p1"))
            assertFalse(repo.status("p1").ready)

            repo.deleteProfile("p1")
            assertTrue(repo.profiles().isEmpty())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `解不开不折成没配过`() {
        val dir = Files.createTempDirectory("di-cred-").toFile()
        try {
            val good = CredentialStore(dir, Fake())
            assertTrue(good.save("sk-abcdefghijklmnop") is SaveOutcome.Saved)
            val repo = StoredCredentialRepository(
                loadProfiles = { emptyList() },
                storeProfiles = {},
                storeFor = { CredentialStore(dir, Fake(corrupt = true)) },
            )
            val status = repo.status("p1")
            assertFalse(status.ready)
            assertFalse(status.status.contains("没配过"))
            assertNotEquals("", status.status)
        } finally {
            dir.deleteRecursively()
        }
    }
}
