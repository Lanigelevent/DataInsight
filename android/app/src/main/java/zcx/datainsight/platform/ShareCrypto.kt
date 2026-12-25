package zcx.datainsight.platform

import java.io.ByteArrayOutputStream
import java.security.GeneralSecurityException
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * E2E 加密分享（D5-T-201，从 dsh-go 的加密分享引进；D5-T-202 收回纯层）。
 *
 * 与引擎侧 `stepx/lib/share-crypto.js` 同一套算法、同一套参数：
 *   - AES-256-GCM（认证加密）
 *   - PBKDF2-HMAC-SHA256 密钥派生，100_000 次迭代
 *   - 盐 16 字节、IV 12 字节、认证标签 128 bit（16 字节）
 *   - 密文 = 加密结果 + 认证标签（与 JS 的 `Buffer.concat([enc, final, tag])` 同形）
 *   - v=2 起把标题（URL 编码后的 `t` 字段）作为 GCM 附加认证数据（AAD）绑定进密文：
 *     篡改链接里的标题会让认证标签校验失败；v=1 旧链接仍可解密（无 AAD，兼容旧版本）
 *
 * 两端独立实现、同一套输入必须产出可互操作的解密结果——判据在
 * `ShareCryptoTest` 里用 JS 产出的固定矢量对账。
 *
 * 为什么不用 `android.net.Uri` / `android.util.Base64`（D5-T-202）：
 *   · 平台层判据要能在 JVM 单测里跑，Android API 会把整个类拖成非纯模块；
 *   · `java.util.Base64` 要 API 26；本应用 minSdk 26 虽已满足，纯层仍不引 Android API，保持 JVM 可测。
 * 于是 Base64URL 与百分号编码都自己实现（[Base64Url] / [LinkCodec]），
 * 字符集与 JS 的 `toString('base64')` / `encodeURIComponent` 逐字对齐。
 */
object ShareCrypto {

    private const val ALGORITHM = "AES/GCM/NoPadding"
    private const val PBKDF2_ALGORITHM = "PBKDF2WithHmacSHA256"
    private const val ITERATIONS = 100_000
    private const val KEY_LEN = 256 // bit
    private const val SALT_LEN = 16
    private const val IV_LEN = 12
    private const val TAG_LEN = 128 // bit（GCM 认证标签长度）
    private const val TAG_BYTES = TAG_LEN / 8

    private const val SCHEME = "datainsight"
    private const val HOST = "share"
    private const val LINK_PREFIX = "$SCHEME://$HOST"
    private const val SHARE_VERSION = 2
    private const val AAD_PREFIX = "datainsight-share:v2|"

    private val random = SecureRandom()

    /**
     * 加密分享载荷。
     *
     * @param plaintext 明文（通常是 Markdown 报告全文）
     * @param passphrase 口令（不进入链接）
     * @return [SharePayload] 包含 base64url 编码的密文、盐、IV
     * @throws ShareCryptoException 平台不支持 AES-GCM / 口令派生失败
     */
    fun encrypt(plaintext: String, passphrase: String, title: String = ""): SharePayload {
        require(plaintext.isNotEmpty()) { "plaintext 不能为空" }
        require(passphrase.isNotEmpty()) { "passphrase 不能为空" }

        val salt = ByteArray(SALT_LEN).also { random.nextBytes(it) }
        val iv = ByteArray(IV_LEN).also { random.nextBytes(it) }
        try {
            val key = deriveKey(passphrase, salt)
            val cipher = Cipher.getInstance(ALGORITHM)
            cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_LEN, iv))
            cipher.updateAAD(aadFor(title))
            // GCM 模式下 doFinal 的输出 = 密文 + 认证标签（拼在一起，与 JS 同形）
            val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
            return SharePayload(
                ciphertext = Base64Url.encode(ciphertext),
                salt = Base64Url.encode(salt),
                iv = Base64Url.encode(iv),
                version = SHARE_VERSION,
            )
        } catch (e: GeneralSecurityException) {
            fail("加密失败：当前设备不支持 AES-GCM（${e.message}）", e)
        }
    }

    /**
     * 解密分享载荷。
     *
     * @param payload 加密产出
     * @param passphrase 口令
     * @param title v=2 载荷的原始标题（用于重建 AAD；v=1 忽略）
     * @return 解密后的明文
     * @throws ShareCryptoException 口令错误 / 密文被篡改 / 格式不对——一律抛错，不返回空串冒充成功
     */
    fun decrypt(payload: SharePayload, passphrase: String, title: String = ""): String {
        require(passphrase.isNotEmpty()) { "passphrase 不能为空" }

        return try {
            require(payload.version == 1 || payload.version == 2) { "不支持的链接版本 ${payload.version}" }
            val blob = Base64Url.decode(payload.ciphertext)
            val salt = Base64Url.decode(payload.salt)
            val iv = Base64Url.decode(payload.iv)
            require(blob.size >= TAG_BYTES) { "密文太短，不含认证标签" }
            require(salt.size == SALT_LEN) { "盐长度不是 $SALT_LEN 字节" }
            require(iv.size == IV_LEN) { "IV 长度不是 $IV_LEN 字节" }

            val cipher = Cipher.getInstance(ALGORITHM)
            cipher.init(Cipher.DECRYPT_MODE, deriveKey(passphrase, salt), GCMParameterSpec(TAG_LEN, iv))
            if (payload.version == 2) cipher.updateAAD(aadFor(title))
            String(cipher.doFinal(blob), Charsets.UTF_8)
        } catch (e: IllegalArgumentException) {
            // base64url 非法字符 / 长度不对（链接被截断或粘贴走样）。
            fail("解密失败：链接格式不对（${e.message}）", e)
        } catch (e: GeneralSecurityException) {
            // AEADBadTagException 也在这条分支里：口令错与密文被篡改在密码学上不可区分。
            fail("解密失败：口令不正确，或链接已被篡改", e)
        }
    }

    /** 统一失败出口：`Nothing` 让编译器知道调用点之后没有「正常返回」这条路。 */
    private fun fail(message: String, cause: Throwable?): Nothing =
        throw ShareCryptoException(message, cause)

    /** AAD 绑定 URL 编码后的标题原文，与 JS 侧 `AAD_PREFIX + encodeURIComponent(title)` 逐字节一致。 */
    private fun aadFor(title: String): ByteArray = (AAD_PREFIX + LinkCodec.encode(title)).toByteArray(Charsets.UTF_8)

    /** PBKDF2-HMAC-SHA256 密钥派生。 */
    private fun deriveKey(passphrase: String, salt: ByteArray): SecretKeySpec {
        val spec = PBEKeySpec(passphrase.toCharArray(), salt, ITERATIONS, KEY_LEN)
        val factory = SecretKeyFactory.getInstance(PBKDF2_ALGORITHM)
        val secret = factory.generateSecret(spec)
        return SecretKeySpec(secret.encoded, "AES")
    }

    // -------------------------------------------------------------- 分享链接

    /**
     * 把加密产出拼成分享链接。
     *
     * 格式：`datainsight://share#v=2&d=<密文>&s=<盐>&i=<IV>&t=<标题>`
     * 标题明文放进链接（方便接收方预览），不含敏感内容；按 `encodeURIComponent`
     * 同一字符集转义，JS 侧 `URLSearchParams` 读回来是原样。v=2 的标题受 GCM AAD 认证，
     * 改标题即解密失败；v=1 仅作旧链接兼容。
     */
    fun buildShareUrl(payload: SharePayload, title: String = ""): String {
        val hash = buildString {
            append("v=${payload.version}")
            append("&d=${payload.ciphertext}")
            append("&s=${payload.salt}")
            append("&i=${payload.iv}")
            append("&t=${LinkCodec.encode(title)}")
        }
        return "$LINK_PREFIX#$hash"
    }

    /**
     * 从分享链接解析出加密载荷。
     *
     * @return [ShareLinkData] 包含载荷与标题；格式不对返回 null（深链可能来自剪贴板，不可信）。
     */
    fun parseShareUrl(url: String): ShareLinkData? {
        val hashIdx = url.indexOf('#')
        if (hashIdx < 0) return null
        if (url.substring(0, hashIdx) != LINK_PREFIX) return null
        val pairs = LinkCodec.parseFragment(url.substring(hashIdx + 1))
        val version = pairs["v"]?.toIntOrNull() ?: return null
        if (version != 1 && version != 2) return null
        val ciphertext = pairs["d"].orEmpty()
        val salt = pairs["s"].orEmpty()
        val iv = pairs["i"].orEmpty()
        if (ciphertext.isEmpty() || salt.isEmpty() || iv.isEmpty()) return null
        return ShareLinkData(
            payload = SharePayload(ciphertext, salt, iv, version = version),
            title = LinkCodec.decode(pairs["t"].orEmpty()),
        )
    }
}

/** 加密产出：密文 + 盐 + IV，均为 base64url 编码。 */
data class SharePayload(
    val ciphertext: String,
    val salt: String,
    val iv: String,
    val version: Int = 1,
)

/** 从分享链接解析出的完整数据（载荷 + 标题）。 */
data class ShareLinkData(
    val payload: SharePayload,
    val title: String,
)

/** 加解密失败时抛出（口令错误 / 密文被篡改 / 格式不对）。 */
class ShareCryptoException(message: String, cause: Throwable? = null) : Exception(message, cause)

/**
 * Base64URL（无填充）编解码。字符表与 JS `Buffer.toString('base64')` 的后处理逐字一致：
 * `+` → `-`、`/` → `_`、去掉末尾 `=`。
 */
private object Base64Url {
    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    fun encode(bytes: ByteArray): String {
        val out = StringBuilder((bytes.size + 2) / 3 * 4)
        var i = 0
        while (i + 3 <= bytes.size) {
            val n = (bytes[i].toInt() and 0xFF shl 16) or
                (bytes[i + 1].toInt() and 0xFF shl 8) or
                (bytes[i + 2].toInt() and 0xFF)
            out.append(ALPHABET[(n ushr 18) and 0x3F])
            out.append(ALPHABET[(n ushr 12) and 0x3F])
            out.append(ALPHABET[(n ushr 6) and 0x3F])
            out.append(ALPHABET[n and 0x3F])
            i += 3
        }
        when (bytes.size - i) {
            1 -> {
                val n = (bytes[i].toInt() and 0xFF) shl 16
                out.append(ALPHABET[(n ushr 18) and 0x3F])
                out.append(ALPHABET[(n ushr 12) and 0x3F])
            }
            2 -> {
                val n = ((bytes[i].toInt() and 0xFF) shl 16) or ((bytes[i + 1].toInt() and 0xFF) shl 8)
                out.append(ALPHABET[(n ushr 18) and 0x3F])
                out.append(ALPHABET[(n ushr 12) and 0x3F])
                out.append(ALPHABET[(n ushr 6) and 0x3F])
            }
        }
        return out.toString()
    }

    fun decode(text: String): ByteArray {
        val out = ByteArrayOutputStream(text.length * 3 / 4 + 3)
        var buffer = 0
        var bits = 0
        for (c in text) {
            if (c == '=') continue // 兼容带填充的写法
            val value = ALPHABET.indexOf(c)
            require(value >= 0) { "非法 base64url 字符：$c" }
            buffer = (buffer shl 6) or value
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out.write((buffer ushr bits) and 0xFF)
            }
        }
        return out.toByteArray()
    }
}

/**
 * 分享链接里的标题转义。与 `encodeURIComponent` / `URLSearchParams` 同口径：
 *   · 编码：字母数字与 `- _ . ! ~ * ' ( )` 原样，其余按 UTF-8 每字节 `%XX`（大写）；
 *   · 解码：`+` 当空格（`URLSearchParams` 的行为），`%XX` 还原字节，残缺的百分号原样保留。
 */
private object LinkCodec {
    private const val UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()"
    private const val HEX = "0123456789ABCDEF"

    fun encode(text: String): String {
        val out = StringBuilder(text.length)
        for (byte in text.toByteArray(Charsets.UTF_8)) {
            val value = byte.toInt() and 0xFF
            val char = value.toChar()
            if (value < 0x80 && UNRESERVED.indexOf(char) >= 0) {
                out.append(char)
            } else {
                out.append('%').append(HEX[value ushr 4]).append(HEX[value and 0x0F])
            }
        }
        return out.toString()
    }

    fun decode(text: String): String {
        val out = ByteArrayOutputStream(text.length)
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (c == '+') {
                out.write(' '.code)
                i++
            } else if (c == '%' && i + 2 < text.length) {
                val hex = text.substring(i + 1, i + 3).toIntOrNull(16)
                if (hex == null) {
                    out.write('%'.code)
                    i++
                } else {
                    out.write(hex)
                    i += 3
                }
            } else {
                out.write(c.toString().toByteArray(Charsets.UTF_8))
                i++
            }
        }
        return String(out.toByteArray(), Charsets.UTF_8)
    }

    /** `a=1&b=2` → map。没有 `=` 的段取空值，重复键后者覆盖前者（与 `URLSearchParams` 一致）。 */
    fun parseFragment(fragment: String): Map<String, String> {
        val out = HashMap<String, String>()
        for (part in fragment.split('&')) {
            val eq = part.indexOf('=')
            if (eq < 0) {
                out[decode(part)] = ""
            } else {
                out[decode(part.substring(0, eq))] = decode(part.substring(eq + 1))
            }
        }
        return out
    }
}
