package zcx.datainsight.platform

import java.security.GeneralSecurityException
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONException

class BackupException(message: String, cause: Throwable? = null) : Exception(message, cause)

data class BackupSnapshot(
    val reports: List<ArchivedReport>,
    val sessions: List<JSONObject>,
)

data class BackupImportOutcome(
    val reportsAdded: Int,
    val reportsSkipped: Int,
    val sessionsAdded: Int,
    val sessionsSkipped: Int,
)

/** 本机报告历史 + 会话备份的信封与可选口令加密（PBKDF2-HMAC-SHA256 120k + AES-256-GCM）。 */
object ReportBackup {
    const val FORMAT = "datainsight-backup"
    const val VERSION = 1
    const val ENCRYPTED_FORMAT = "datainsight-backup-encrypted"
    const val ENCRYPTED_VERSION = 1
    const val KDF = "PBKDF2WithHmacSHA256"
    const val ITERATIONS = 120_000
    private const val AAD = "datainsight-backup-v1"
    private const val ALGORITHM = "AES/GCM/NoPadding"
    private val random = SecureRandom()

    fun encode(
        reports: List<ArchivedReport>,
        sessions: List<JSONObject>,
        passphrase: String = "",
        now: Long = System.currentTimeMillis(),
    ): String {
        val plain = JSONObject()
            .put("format", FORMAT)
            .put("version", VERSION)
            .put("exportedAt", now)
            .put("reports", ReportArchive.encode(reports))
            .put("sessions", JSONArray().apply { sessions.forEach { put(JSONObject(it.toString())) } })
            .toString()
        return if (passphrase.isEmpty()) plain else encrypt(plain, passphrase)
    }

    fun decryptIfNeeded(text: String, passphrase: String = ""): String {
        val root = parseRoot(text)
        if (root.optString("format") != ENCRYPTED_FORMAT) return text
        validateEncryptedEnvelope(root, passphrase)
        val iterations = root.optInt("iterations", ITERATIONS)
        return try {
            val salt = Base64.getDecoder().decode(root.optString("salt"))
            val nonce = Base64.getDecoder().decode(root.optString("nonce"))
            val ciphertext = Base64.getDecoder().decode(root.optString("ciphertext"))
            val key = deriveKey(passphrase, salt, iterations)
            val cipher = Cipher.getInstance(ALGORITHM)
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            cipher.updateAAD(AAD.toByteArray(Charsets.UTF_8))
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        } catch (e: IllegalArgumentException) {
            backupError("加密备份格式损坏", e)
        } catch (e: GeneralSecurityException) {
            backupError("备份口令不正确，或备份已被篡改", e)
        }
    }

    private fun validateEncryptedEnvelope(root: JSONObject, passphrase: String) {
        if (root.optInt("version", 0) != ENCRYPTED_VERSION) backupError("不支持的加密备份版本")
        if (root.optString("kdf") != KDF) backupError("不支持的备份密钥派生算法")
        if (passphrase.isEmpty()) backupError("这份备份已加密，请输入备份口令")
        val iterations = root.optInt("iterations", ITERATIONS)
        if (iterations !in 10_000..2_000_000) backupError("备份口令迭代次数不在安全范围")
        val salt = runCatching { Base64.getDecoder().decode(root.optString("salt")) }.getOrNull()
        val nonce = runCatching { Base64.getDecoder().decode(root.optString("nonce")) }.getOrNull()
        val ciphertext = runCatching { Base64.getDecoder().decode(root.optString("ciphertext")) }.getOrNull()
        if (salt == null || salt.size < 16) backupError("加密备份格式不完整")
        if (nonce == null || nonce.size != 12) backupError("加密备份格式不完整")
        if (ciphertext == null || ciphertext.isEmpty()) backupError("加密备份格式不完整")
    }

    private fun backupError(message: String, cause: Throwable? = null): Nothing = throw BackupException(message, cause)

    fun decode(text: String, passphrase: String = ""): BackupSnapshot {
        val plain = decryptIfNeeded(text, passphrase)
        val root = parseRoot(plain)
        if (root.optString("format") != FORMAT || root.optInt("version", 0) != VERSION) {
            throw BackupException("这不是 DataInsight 备份文件，或版本不受支持")
        }
        val reports = ReportArchive.decode(root.optString("reports", ""))
        val sessions = ArrayList<JSONObject>()
        val array = root.optJSONArray("sessions") ?: JSONArray()
        for (i in 0 until array.length()) array.optJSONObject(i)?.let { sessions += it }
        return BackupSnapshot(reports = reports, sessions = sessions)
    }

    fun mergeReports(current: List<ArchivedReport>, incoming: List<ArchivedReport>): Pair<List<ArchivedReport>, BackupImportOutcome> {
        val existingIds = current.map { it.id }.toSet()
        val newOnes = incoming.filter { it.id.isNotBlank() && it.id !in existingIds }
        val merged = (current + newOnes).sortedByDescending { it.savedAt }
        val skipped = incoming.size - newOnes.size
        return merged to BackupImportOutcome(newOnes.size, skipped, 0, 0)
    }

    private fun encrypt(plain: String, passphrase: String): String {
        val salt = ByteArray(16).also { random.nextBytes(it) }
        val nonce = ByteArray(12).also { random.nextBytes(it) }
        try {
            val cipher = Cipher.getInstance(ALGORITHM)
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(deriveKey(passphrase, salt, ITERATIONS), "AES"), GCMParameterSpec(128, nonce))
            cipher.updateAAD(AAD.toByteArray(Charsets.UTF_8))
            val ciphertext = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
            return JSONObject()
                .put("format", ENCRYPTED_FORMAT)
                .put("version", ENCRYPTED_VERSION)
                .put("kdf", KDF)
                .put("iterations", ITERATIONS)
                .put("salt", Base64.getEncoder().encodeToString(salt))
                .put("nonce", Base64.getEncoder().encodeToString(nonce))
                .put("ciphertext", Base64.getEncoder().encodeToString(ciphertext))
                .toString()
        } catch (e: GeneralSecurityException) {
            throw BackupException("加密备份失败：当前设备不支持 AES-GCM", e)
        }
    }

    private fun deriveKey(passphrase: String, salt: ByteArray, iterations: Int): ByteArray {
        val spec = PBEKeySpec(passphrase.toCharArray(), salt, iterations, 256)
        return SecretKeyFactory.getInstance(KDF).generateSecret(spec).encoded
    }

    private fun parseRoot(text: String): JSONObject = try {
        JSONObject(text)
    } catch (e: JSONException) {
        backupError("备份文件不是有效 JSON", e)
    }
}
