package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * E2E 加密分享的判据（D5-T-201；D5-T-202 补 JVM 侧）。
 *
 * 除了自往返，这里有一组**由 JS 实现产出的固定矢量**：算法参数一旦与
 * `stepx/lib/share-crypto.js` 分叉（迭代次数、标签拼接顺序、base64 字母表……），
 * 这条会立刻红——跨端互操作不能只靠"两边各自能解自己"。
 */
class ShareCryptoTest {

    @Test
    fun `自往返保留中文与表情`() {
        val plaintext = "## 结论\n\n销售额 **上升 12%** 📈\n"
        val payload = ShareCrypto.encrypt(plaintext, "口令-abc")
        assertEquals(plaintext, ShareCrypto.decrypt(payload, "口令-abc"))
    }

    @Test
    fun `base64url 无填充且不含加号斜杠`() {
        val payload = ShareCrypto.encrypt("x".repeat(200), "p")
        for (part in listOf(payload.ciphertext, payload.salt, payload.iv)) {
            assertFalse(part.contains('+'))
            assertFalse(part.contains('/'))
            assertFalse(part.contains('='))
        }
        assertEquals(22, payload.salt.length) // 16 字节 → 22 个 base64url 字符
        assertEquals(16, payload.iv.length) // 12 字节 → 16 个 base64url 字符
    }

    @Test
    fun `口令错误抛 ShareCryptoException`() {
        val payload = ShareCrypto.encrypt("秘密", "right")
        try {
            ShareCrypto.decrypt(payload, "wrong")
            fail("口令错误不应解密成功")
        } catch (e: ShareCryptoException) {
            assertTrue(e.message.orEmpty().contains("口令"))
        }
    }

    @Test
    fun `密文被篡改抛 ShareCryptoException`() {
        val payload = ShareCrypto.encrypt("秘密", "p")
        // 翻中间一个字符（不是末位：末位的低位是填充位，解码器会忽略，翻它等于没翻）。
        val chars = payload.ciphertext.toCharArray()
        chars[5] = if (chars[5] == 'A') 'B' else 'A'
        val flipped = String(chars)
        try {
            ShareCrypto.decrypt(payload.copy(ciphertext = flipped), "p")
            fail("篡改后的密文不应解密成功")
        } catch (e: ShareCryptoException) {
            assertNotNull(e.message)
        }
    }

    @Test
    fun `形状不对不冒充成功`() {
        val short = SharePayload("AAA", "AAECAwQFBgcICQoLDA0ODw", "oKGio6Slpqeoqaqr")
        try {
            ShareCrypto.decrypt(short, "p")
            fail("短于认证标签的密文必须失败")
        } catch (e: ShareCryptoException) {
            assertTrue(e.message.orEmpty().contains("太短"))
        }
        val badChars = SharePayload("!!!!", "AAECAwQFBgcICQoLDA0ODw", "oKGio6Slpqeoqaqr")
        try {
            ShareCrypto.decrypt(badChars, "p")
            fail("非法 base64url 必须失败")
        } catch (e: ShareCryptoException) {
            assertTrue(e.message.orEmpty().contains("格式"))
        }
    }

    /** JS 侧（node:crypto）用固定盐/IV 产出的矢量：口令、明文与三个字段都是常量。 */
    @Test
    fun `能解开 JS 实现产出的固定矢量`() {
        val payload = SharePayload(
            ciphertext = "weTTsu7pG40FaFSbR2P_t7yhhSiS7CbBpJyo_aeQihNfYFq7JfCJ",
            salt = "AAECAwQFBgcICQoLDA0ODw",
            iv = "oKGio6Slpqeoqaqr",
        )
        assertEquals("跨端互操作 · 2026", ShareCrypto.decrypt(payload, "correct horse battery staple"))
    }

    @Test
    fun `分享链接往返并保留标题`() {
        val payload = ShareCrypto.encrypt("正文", "p", "季度 报告 & v1/2")
        val url = ShareCrypto.buildShareUrl(payload, "季度 报告 & v1/2")
        assertTrue(url.startsWith("datainsight://share#v=2&"))
        val parsed = ShareCrypto.parseShareUrl(url)
        assertNotNull(parsed)
        assertEquals(payload, parsed!!.payload)
        assertEquals(2, parsed.payload.version)
        assertEquals("季度 报告 & v1/2", parsed.title)
        assertEquals("正文", ShareCrypto.decrypt(parsed.payload, "p", parsed.title))
    }

    @Test
    fun `标题转义字符集与 encodeURIComponent 一致`() {
        // JS: encodeURIComponent('季度 报告 & v1/2')
        val expected = "%E5%AD%A3%E5%BA%A6%20%E6%8A%A5%E5%91%8A%20%26%20v1%2F2"
        val url = ShareCrypto.buildShareUrl(SharePayload("d", "s", "i"), "季度 报告 & v1/2")
        assertTrue(url.endsWith("&t=$expected"))
        assertEquals("季度 报告 & v1/2", ShareCrypto.parseShareUrl(url)?.title)
    }

    @Test
    fun `不合格的链接一律返回 null`() {
        assertNull(ShareCrypto.parseShareUrl("https://example.com#v=1&d=a&s=b&i=c"))
        assertNull(ShareCrypto.parseShareUrl("datainsight://share"))
        assertNull(ShareCrypto.parseShareUrl("datainsight://share#v=3&d=a&s=b&i=c"))
        assertNull(ShareCrypto.parseShareUrl("datainsight://share#v=1&d=&s=b&i=c"))
    }

    @Test
    fun `v2标题受AAD认证 改标题即解密失败`() {
        val payload = ShareCrypto.encrypt("正文", "p", "真实标题")
        assertEquals(2, payload.version)
        assertEquals("正文", ShareCrypto.decrypt(payload, "p", "真实标题"))
        try {
            ShareCrypto.decrypt(payload, "p", "伪造标题")
            fail("标题与 AAD 不一致不应解密成功")
        } catch (e: ShareCryptoException) {
            assertTrue(e.message.orEmpty().contains("篡改") || e.message.orEmpty().contains("口令"))
        }
        // 链接里的标题被换掉：解析得到伪造标题，重建 AAD 后认证失败
        val url = ShareCrypto.buildShareUrl(payload, "真实标题")
        val tamperedUrl = url.substringBefore("&t=") + "&t=" + "伪造标题".let { raw ->
            raw.toByteArray(Charsets.UTF_8).joinToString("") { b -> "%%%02X".format(b.toInt() and 0xFF) }
        }
        val parsed = ShareCrypto.parseShareUrl(tamperedUrl)
        assertNotNull(parsed)
        assertEquals("伪造标题", parsed!!.title)
        try {
            ShareCrypto.decrypt(parsed.payload, "p", parsed.title)
            fail("链接标题被篡改不应解密成功")
        } catch (e: ShareCryptoException) {
            assertNotNull(e.message)
        }
    }

    /** JS 侧用固定盐/IV 与标题 AAD 产出的 v2 矢量（ShareCryptoTest 与 share-crypto-check.js 共用）。 */
    @Test
    fun `能解开 JS 实现产出的 v2 固定矢量`() {
        val payload = SharePayload(
            ciphertext = "weTTsu7pG40FaFSbR2P_t7yhhSiS7Ca4sp6_LTyzFkxVr0fBM-QV",
            salt = "AAECAwQFBgcICQoLDA0ODw",
            iv = "oKGio6Slpqeoqaqr",
            version = 2,
        )
        assertEquals("跨端互操作 · 2026", ShareCrypto.decrypt(payload, "correct horse battery staple", "跨端互操作 v2 · 2026"))
        try {
            ShareCrypto.decrypt(payload, "correct horse battery staple", "跨端互操作 v3 · 2026")
            fail("v2 矢量改标题不应解密成功")
        } catch (e: ShareCryptoException) {
            assertNotNull(e.message)
        }
    }

    @Test
    fun `v1旧链接仍可解析并解密且标题不参与AAD`() {
        val legacy = SharePayload(
            ciphertext = "weTTsu7pG40FaFSbR2P_t7yhhSiS7CbBpJyo_aeQihNfYFq7JfCJ",
            salt = "AAECAwQFBgcICQoLDA0ODw",
            iv = "oKGio6Slpqeoqaqr",
        )
        val url = ShareCrypto.buildShareUrl(legacy, "旧标题")
        assertTrue(url.startsWith("datainsight://share#v=1&"))
        val parsed = ShareCrypto.parseShareUrl(url)
        assertNotNull(parsed)
        assertEquals(1, parsed!!.payload.version)
        assertEquals("旧标题", parsed.title)
        assertEquals("跨端互操作 · 2026", ShareCrypto.decrypt(parsed.payload, "correct horse battery staple", "任意标题"))
    }

    @Test
    fun `带填充的 base64url 也能读`() {
        // 唯一一处容忍：外部工具可能补上 '='；解码器跳过它而不是判格式错。
        val payload = ShareCrypto.encrypt("padded", "p")
        val padded = payload.copy(salt = payload.salt + "==")
        assertEquals("padded", ShareCrypto.decrypt(padded, "p"))
    }
}
