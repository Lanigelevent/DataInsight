package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

/**
 * 用户自备 Key 的落盘纪律（批 CW-1 · `T-MODEL-DEVICE-ENTRY-1` 约束①）。
 * 七条各钉一格：三档各有各的话 · 地址口径只有一份 · 拒写不降级 · 盘上无明文 ·
 * 解不开不折成没配过 · 清除要读回确认 · 脱敏锚点有长度下限。
 */
class ModelCredentialTest {

    /** 假保护器：只做可逆变换（密码学那一半在 `cap/device`，归设备与静态判据管）。 */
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

    private fun fresh(protector: KeyProtector): Pair<CredentialStore, File> {
        val dir = Files.createTempDirectory("credential-test").toFile()
        return CredentialStore(dir, protector) to dir
    }

    private val goodKey = "sk-abcdefghijklmnop"

    @Test
    fun `Key 三档不合格各有各的话`() {
        val blank = CredentialRules.keyCause("   ")
        val space = CredentialRules.keyCause("abcd efgh ijkl")
        val short = CredentialRules.keyCause("abc")
        assertEquals(KeyCause.BLANK, blank)
        assertEquals(KeyCause.HAS_SPACE, space)
        assertEquals(KeyCause.TOO_SHORT, short)
        val words = listOf(blank, space, short).map { CredentialRules.wording(it!!) }
        assertEquals("三档三句话", 3, words.toSet().size)
        assertTrue(words.all { it.isNotBlank() })
        assertNull("首尾空白只 trim 一次，不算带空格", CredentialRules.keyCause("  $goodKey  "))
    }

    @Test
    fun `地址那一半只认 ModelUrl 一份口径`() {
        val plain = CredentialRules.check("http://example.com/v1", "m", goodKey)
        assertEquals("明文非回环必须拒", "模型服务只允许 HTTPS（本地回环测试除外）", plain.addressReason)
        val creds = CredentialRules.check("https://user:pw@api.example.com?q=1", "m", goodKey)
        assertNotEquals("带登录信息或查询参数也要拒", null, creds.addressReason)
        assertNull("精确回环放行——与发请求那一条同一个口径",
            CredentialRules.check("http://127.0.0.1:7788", "m", goodKey).addressReason)
        assertTrue(CredentialRules.check("https://api.example.com/v1", "kimi-k2", goodKey).ready)
        assertFalse("模型名空要单独说", CredentialRules.check("https://api.example.com", "  ", goodKey).ready)
    }

    @Test
    fun `密钥库不可用就拒写——盘上一个字节都不许出现`() {
        val (store, dir) = fresh(Fake(available = false))
        val outcome = store.save(goodKey)
        assertTrue("拒写要说清是没写，不是写坏了", outcome is SaveOutcome.Failed)
        assertEquals(CredentialRules.REFUSED_REASON, (outcome as SaveOutcome.Failed).reason)
        assertEquals("没写就是没写：目录里不许留半个文件", 0, dir.list()?.size ?: 0)
    }

    @Test
    fun `落盘读回是密文——文件字节里不许出现明文`() {
        val (store, dir) = fresh(Fake())
        val saved = store.save("  $goodKey  ")
        assertTrue(saved is SaveOutcome.Saved)
        val file = File(dir, ModelCredential.FILE)
        assertTrue("文件要在场", file.isFile)
        assertFalse("盘上是密文：不许出现明文 Key",
            String(file.readBytes(), Charsets.UTF_8).contains(goodKey))
        val receipt = store.read()
        assertTrue(receipt is KeyReceipt.Present)
        receipt as KeyReceipt.Present
        assertEquals(CredentialRules.fingerprint(goodKey), receipt.fingerprint)
        assertEquals("trim 只发生一次：读回的就是发出去的那个值", goodKey, receipt.key)
        assertFalse("界面念的那句不许带出明文", CredentialRules.status(store.read()).contains(goodKey))
        assertTrue("三态各有各的句子", CredentialRules.status(KeyReceipt.Absent).contains("没配过"))
    }

    @Test
    fun `解不开是读不出来不是没配过`() {
        val (_, dir) = fresh(Fake())
        CredentialStore(dir, Fake()).save(goodKey)
        val receipt = CredentialStore(dir, Fake(corrupt = true)).read()
        assertTrue("不许折成 Absent：那是另一句话", receipt is KeyReceipt.Unreadable)
        val reason = (receipt as KeyReceipt.Unreadable).reason
        assertTrue("要说重填：$reason", reason.contains("重填"))
        assertFalse("不许说成没配过：$reason", reason.contains("没配过"))
    }

    @Test
    fun `一键清除删完要读回来确认不在`() {
        val (store, _) = fresh(Fake())
        store.save(goodKey)
        assertNotEquals(KeyReceipt.Absent, store.read())
        assertTrue(store.clear())
        assertEquals(KeyReceipt.Absent, store.read())
        assertTrue("再清一次也算成：清除是状态断言不是一次删除回执", store.clear())
    }

    @Test
    fun `指纹够说换过没有但不够反推`() {
        val long = "sk-" + "x".repeat(40)
        assertEquals(12, CredentialRules.fingerprint(long).length)
        assertNotEquals("换一把 Key 就该换指纹", CredentialRules.fingerprint(long), CredentialRules.fingerprint(goodKey))
        assertEquals(CredentialRules.fingerprint(long), CredentialRules.fingerprint(long))
        assertTrue(CredentialRules.display(CredentialRules.fingerprint(long)).startsWith("尾号"))
        assertFalse("显示串里不许出现明文", CredentialRules.display(CredentialRules.fingerprint(long)).contains(long))
        /* 脱敏锚点的长度下限**不在本仓判**：权威是 stepx/lib/diagnostics.js 的 looksLikeCredential，
           由判据 credential-zero-leak 反向钉住"依赖的那份还在场"。这里不再自写一份。 */
    }
}
