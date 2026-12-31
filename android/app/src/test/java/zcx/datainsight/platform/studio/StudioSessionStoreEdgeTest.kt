package zcx.datainsight.platform.studio

import java.io.File
import java.nio.file.Files
import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StudioSessionStoreEdgeTest {
    private val cookie = "_uticket=0123456789abcdef0123456789abcdef"
    private fun tempDir(): File = Files.createTempDirectory("studio-store-edge").toFile()
    private fun env(dir: File, codec: StudioSecretCodec? = null) = StudioEnv(
        sessionPath = File(dir, "session.json").absolutePath,
        configPath = File(dir, "config.json").absolutePath,
        secretCodec = codec,
    )

    @Test
    fun `配置路径为空时读为空写抛机器码`() {
        val store = StudioSessionStore(StudioEnv(sessionPath = "", configPath = "", secretCodec = null))
        assertFalse(store.readConfig().found)
        val e = runCatching { store.writeConfig(enabled = true) }.exceptionOrNull()
        assertTrue(e is StudioStoreException)
        assertEquals("no-config-path", (e as StudioStoreException).code)
        assertFalse(store.readSession().found)
        assertEquals("absent", store.clearSession().status)
    }

    @Test
    fun `配置缺文件坏 JSON 非对象与非法字段均按纪律处理`() {
        val dir = tempDir()
        val store = StudioSessionStore(env(dir))
        assertFalse(store.readConfig().found)
        File(dir, "config.json").writeText("{bad", Charsets.UTF_8)
        val bad = store.readConfig()
        assertTrue(bad.found)
        assertTrue(bad.problem.isNotBlank())
        assertFalse(bad.enabled)
        File(dir, "config.json").writeText("null", Charsets.UTF_8)
        val nullDoc = store.readConfig()
        assertTrue(nullDoc.found)
        assertTrue(nullDoc.problem.isNotBlank())
        File(dir, "config.json").writeText(
            """{"enabled":true,"model":"bad model name !!!","deviceId":"xyz"}""",
            Charsets.UTF_8,
        )
        val sanitized = store.readConfig()
        assertTrue(sanitized.enabled)
        assertEquals(StudioProtocol.DEFAULT_MODEL, sanitized.model)
        assertEquals("", sanitized.deviceId)
    }

    @Test
    fun `写配置校验模型与 deviceId 并支持合并写入`() {
        val dir = tempDir()
        val store = StudioSessionStore(env(dir))
        store.writeConfig(enabled = true, model = "step-5", deviceId = "0123456789abcdef")
        val read = store.readConfig()
        assertTrue(read.enabled)
        assertEquals("step-5", read.model)
        assertEquals("0123456789abcdef", read.deviceId)
        store.writeConfig(model = "   ")
        assertEquals("step-5", store.readConfig().model)
        assertEquals("bad-model", runCatching { store.writeConfig(model = "bad!") }.exceptionOrNull()?.let { (it as StudioStoreException).code })
        assertEquals("bad-device-id", runCatching { store.writeConfig(deviceId = "short") }.exceptionOrNull()?.let { (it as StudioStoreException).code })
        val got = store.ensureDeviceId()
        assertTrue(got.length >= 8)
        assertEquals(got, store.ensureDeviceId())
    }

    @Test
    fun `会话缺文件坏 JSON 非对象与缺失或非法 cookie 都如实报问题`() {
        val dir = tempDir()
        val store = StudioSessionStore(env(dir))
        assertFalse(store.readSession().found)
        File(dir, "session.json").writeText("{bad", Charsets.UTF_8)
        val bad = store.readSession()
        assertTrue(bad.found && bad.problem.isNotBlank())
        File(dir, "session.json").writeText("null", Charsets.UTF_8)
        val nullDoc = store.readSession()
        assertTrue(nullDoc.found && nullDoc.problem.isNotBlank())
        File(dir, "session.json").writeText("""{"cookie":"","source":"x","verifiedStudio":"yes"}""", Charsets.UTF_8)
        assertTrue(store.readSession().problem.isNotBlank())
        File(dir, "session.json").writeText("""{"cookie":"a\nb"}""", Charsets.UTF_8)
        assertTrue(store.readSession().problem.contains("形态不对"))
        File(dir, "session.json").writeText("""{"cookie":"${"x".repeat(9000)}"}""", Charsets.UTF_8)
        assertTrue(store.readSession().problem.contains("形态不对"))
    }

    @Test
    fun `旧明文会话各字段取值与非法来源回落`() {
        val dir = tempDir()
        File(dir, "session.json").writeText(
            """{"cookie":"$cookie","savedAt":"2026-01-01T00:00:00.000Z","source":"sms","verifiedStudio":false}""",
            Charsets.UTF_8,
        )
        val read = StudioSessionStore(env(dir)).readSession()
        assertTrue(read.found)
        assertEquals(cookie, read.cookie)
        assertEquals("sms", read.source)
        assertEquals(false, read.verifiedStudio)
        File(dir, "session.json").writeText("""{"cookie":"$cookie","source":"other"}""", Charsets.UTF_8)
        val read2 = StudioSessionStore(env(dir)).readSession()
        assertEquals("", read2.source)
        assertNull(read2.verifiedStudio)
        assertEquals("", read2.savedAt)
    }

    @Test
    fun `密文会话在无解码器坏编码空解不开与超长时逐档报错`() {
        val dir = tempDir()
        val raw = """{"cookieCipher":"${Base64.getEncoder().encodeToString("x".toByteArray())}","savedAt":"t","source":"paste","verifiedStudio":true}"""
        File(dir, "session.json").writeText(raw, Charsets.UTF_8)
        val noCodec = StudioSessionStore(env(dir, null)).readSession()
        assertTrue(noCodec.found && noCodec.problem.contains("没有密钥库"))

        val codec = object : StudioSecretCodec {
            override val available = true
            override fun seal(plain: String): ByteArray = plain.toByteArray()
            override fun open(bytes: ByteArray): String = String(bytes)
        }
        File(dir, "session.json").writeText("""{"cookieCipher":"!!!"}""", Charsets.UTF_8)
        assertTrue(StudioSessionStore(env(dir, codec)).readSession().problem.contains("编码不合法"))

        val badOpen = object : StudioSecretCodec {
            override val available = true
            override fun seal(plain: String): ByteArray = plain.toByteArray()
            override fun open(bytes: ByteArray): String? = null
        }
        File(dir, "session.json").writeText(raw, Charsets.UTF_8)
        assertTrue(StudioSessionStore(env(dir, badOpen)).readSession().problem.contains("解不开"))

        val good = env(dir, codec)
        val store = StudioSessionStore(good)
        assertEquals("bad-cookie", runCatching { store.writeSession(" ", "paste", true) }.exceptionOrNull()?.let { (it as StudioStoreException).code })
        assertEquals("bad-cookie", runCatching { store.writeSession("a\nb", "paste", true) }.exceptionOrNull()?.let { (it as StudioStoreException).code })
        File(dir, "session.json").writeText(
            """{"cookieCipher":"${Base64.getEncoder().encodeToString("a\nb".toByteArray())}"}""",
            Charsets.UTF_8,
        )
        assertTrue(store.readSession().problem.contains("形态不对"))
    }

    @Test
    fun `清会话成功与不存在两态及生效口径`() {
        val dir = tempDir()
        val store = StudioSessionStore(env(dir))
        assertEquals("absent", store.clearSession().status)
        store.writeSession(cookie, "sms", null)
        assertEquals("removed", store.clearSession().status)

        val offEnv = env(dir).apply { backendOverride = "off"; modelOverride = "m" }
        val off = StudioSessionStore(offEnv)
        val e1 = off.effective()
        assertEquals("off", e1.mode)
        assertFalse(e1.enabled)
        val forcedEnv = env(dir).apply { backendOverride = "studio"; modelOverride = "override" }
        val forced = StudioSessionStore(forcedEnv)
        forced.writeConfig(enabled = false)
        val e2 = forced.effective()
        assertEquals("studio", e2.mode)
        assertEquals("override", e2.model)
        val auto = StudioSessionStore(env(dir))
        auto.writeConfig(enabled = true, model = "step-5")
        val e3 = auto.effective()
        assertEquals("studio", e3.mode)
        assertEquals("step-5", e3.model)
    }
}
