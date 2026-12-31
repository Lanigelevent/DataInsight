package zcx.datainsight.cap.device

import android.security.keystore.KeyGenParameterSpec
import android.util.Log
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import zcx.datainsight.platform.agent.KeyProtector

/**
 * 保护密钥那一半（批 CW-1）：AndroidKeyStore 里一把**不可导出**的 AES-GCM 密钥，
 * 交给存储层的是「IV 前缀 + 密文」整包字节。
 *
 * 三条口径写在这里，别让下一班猜：
 * ① **不绑用户认证**。绑了以后用户改锁屏凭据就会作废这把密钥，而本仓的失败口径是
 *    "解不开就点名要求重填"——那等于把一次安全配置变成周期性的可用性负债。
 *    不绑时保护强度落在这三件上：应用私有目录（0600）+ 密钥不可导出 + `allowBackup=false`
 *    （密文与保护密钥必须当一个整体，只把密文搬到别的设备是解不开的）。
 * ② **失败一律返回 null，不抛**。抛出去会把界面崩掉，而"这台设备的密钥库不可用"是一句
 *    该由纯层讲出来的话（`CredentialRules.REFUSED_REASON`）——存储层拿到 null 就拒写，
 *    **绝不降级成明文**。
 * ③ `available` 只问**密钥库本身可用不可用**，不问"这把密钥建了没有"：新装设备上密钥还不存在，
 *    把它读成"不可用"会让第一次保存永远失败（这条形状踩过才算数，判据里有一格钉它）。
 */
class KeystoreProtector(private val alias: String = ALIAS) : KeyProtector {

    override val available: Boolean
        get() = try {
            store()
            true
        } catch (e: Exception) {
            logFailure("available", e)
            false
        }

    override fun wrap(plain: String): ByteArray? {
        val key = getOrCreate() ?: return null
        return try {
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.ENCRYPT_MODE, key)
            cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        } catch (e: Exception) {
            logFailure("wrap", e)
            null
        }
    }

    override fun unwrap(bytes: ByteArray): String? {
        if (bytes.size <= IV_LENGTH) return null
        val key = existing() ?: return null
        return try {
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, bytes.copyOfRange(0, IV_LENGTH)))
            String(cipher.doFinal(bytes, IV_LENGTH, bytes.size - IV_LENGTH), Charsets.UTF_8)
        } catch (e: Exception) {
            logFailure("unwrap", e)
            null
        }
    }

    /** 读路径**不许**有"顺手生成"这个副作用：没有就是没有，交给上层说人话。 */
    private fun existing(): SecretKey? = try {
        store().getKey(alias, null) as? SecretKey
    } catch (e: Exception) {
        logFailure("existing", e)
        null
    }

    private fun getOrCreate(): SecretKey? = existing() ?: try {
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
            .apply { init(spec()) }
            .generateKey()
    } catch (e: Exception) {
        logFailure("getOrCreate", e)
        null
    }

    private fun spec(): KeyGenParameterSpec =
        KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setUserAuthenticationRequired(false)
        .setRandomizedEncryptionRequired(true)
        .build()

    private fun store(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    private fun logFailure(stage: String, e: Exception) {
        Log.w("DataInsight", "KeystoreProtector $stage failed: ${e.javaClass.simpleName}", e)
    }

    companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val ALIAS = "datainsight-model-key"
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val IV_LENGTH = 12
        const val TAG_BITS = 128
    }
}
