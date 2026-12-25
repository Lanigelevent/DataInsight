package zcx.datainsight.platform.studio

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StudioSessionEncryptionTest {
    private val cookie = "_uticket=0123456789abcdef0123456789abcdef"

    private fun xor(bytes: ByteArray): ByteArray = bytes.map { (it.toInt() xor 0x5A).toByte() }.toByteArray()

    private val codec = object : StudioSecretCodec {
        override val available = true
        override fun seal(plain: String): ByteArray = xor(plain.toByteArray(Charsets.UTF_8))
        override fun open(bytes: ByteArray): String = String(xor(bytes), Charsets.UTF_8)
    }

    private fun tempEnv(codec: StudioSecretCodec?): Pair<File, StudioEnv> {
        val dir = Files.createTempDirectory("studio-session-test").toFile()
        val file = File(dir, "session.json")
        return file to StudioEnv(
            sessionPath = file.absolutePath,
            configPath = File(dir, "config.json").absolutePath,
            secretCodec = codec,
        )
    }

    @Test
    fun `加封口写出的会话文件不含 cookie 明文且可读回`() {
        val (file, env) = tempEnv(codec)
        val store = StudioSessionStore(env)
        store.writeSession(cookie, "paste", true)
        val raw = file.readText(Charsets.UTF_8)
        assertFalse("落盘不得出现 cookie 明文", raw.contains(cookie))
        assertFalse(raw.contains("_uticket="))
        assertTrue(raw.contains("cookieCipher"))
        val read = store.readSession()
        assertEquals(cookie, read.cookie)
        assertEquals("paste", read.source)
        assertEquals(true, read.verifiedStudio)
        assertEquals("", read.problem)
    }

    @Test
    fun `加密失败拒写并返回机器码不降级明文`() {
        val broken = object : StudioSecretCodec {
            override val available = false
            override fun seal(plain: String): ByteArray? = null
            override fun open(bytes: ByteArray): String? = null
        }
        val (file, env) = tempEnv(broken)
        val store = StudioSessionStore(env)
        val error = runCatching { store.writeSession(cookie, "paste", true) }.exceptionOrNull()
        assertTrue(error is StudioStoreException)
        assertEquals("protect-unavailable", (error as StudioStoreException).code)
        assertFalse("拒写时不得留下明文文件", file.exists())
    }

    @Test
    fun `旧明文会话读取时顺手迁移为密文`() {
        val (file, env) = tempEnv(codec)
        file.parentFile.mkdirs()
        file.writeText("""{"cookie":"$cookie","savedAt":"2026-01-01T00:00:00.000Z","source":"paste","verifiedStudio":true}""", Charsets.UTF_8)
        val store = StudioSessionStore(env)
        val read = store.readSession()
        assertEquals(cookie, read.cookie)
        assertEquals("", read.problem)
        val migrated = file.readText(Charsets.UTF_8)
        assertFalse("迁移后盘上不得再留明文", migrated.contains(cookie))
        assertTrue(migrated.contains("cookieCipher"))
    }

    @Test
    fun `密钥变化导致解不开时如实报问题不折成没配过`() {
        val (file, env) = tempEnv(codec)
        StudioSessionStore(env).writeSession(cookie, "paste", true)
        val wrong = object : StudioSecretCodec {
            override val available = true
            override fun seal(plain: String): ByteArray = plain.toByteArray()
            override fun open(bytes: ByteArray): String? = null
        }
        val read = StudioSessionStore(env.copyWithCodec(wrong)).readSession()
        assertTrue(read.found)
        assertEquals("", read.cookie)
        assertTrue(read.problem.contains("解不开"))
        assertTrue(file.readText(Charsets.UTF_8).contains("cookieCipher"))
    }

    private fun StudioEnv.copyWithCodec(next: StudioSecretCodec): StudioEnv = StudioEnv(
        sessionPath = sessionPath,
        configPath = configPath,
        secretCodec = next,
    )
}
