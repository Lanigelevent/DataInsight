package zcx.datainsight.platform.session

import java.io.File
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.SecureRandom
import org.json.JSONObject

/** 会话文件的命名与落盘件（口径逐字取自引擎 stepx/lib/session-store.js）。 */
internal object SessionFiles {
    val ID_PATTERN = Regex("^sess_[0-9a-f]{12}$")

    fun isSessionId(id: String): Boolean = ID_PATTERN.matches(id)

    /** `sess_` + 12 位十六进制（与引擎 randomBytes(6).toString('hex') 同形）。 */
    fun newId(): String {
        val buffer = ByteArray(6)
        SecureRandom().nextBytes(buffer)
        return "sess_" + buffer.joinToString("") { "%02x".format(it) }
    }

    fun fileOf(dir: File, id: String): File = File(dir, "$id.json")

    /** 原子写：临时文件 → renaming；任何一步失败都把临时件删掉再抛。 */
    fun writeAtomically(file: File, text: String) {
        file.parentFile?.mkdirs()
        val tmp = File("${file.absolutePath}.${sessionRandomHex(4)}.tmp")
        try {
            Files.write(tmp.toPath(), text.toByteArray(Charsets.UTF_8))
            try {
                Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        } finally {
            try {
                Files.deleteIfExists(tmp.toPath())
            } catch (_: java.io.IOException) {
                /* 清理尽力而为；成功路径上临时件已被移走，这里是 no-op */
            }
        }
    }

    /**
     * 解析一份会话；不像会话就抛（消息与两个 id 是完整性的底线，与引擎同一条）。
     * BOM 先剥掉：引擎 stripBom，Windows 侧工具写出的文件常带它。
     */
    fun parse(raw: String): JSONObject {
        val text = if (raw.isNotEmpty() && raw[0] == '\uFEFF') raw.substring(1) else raw
        val parsed = JSONObject(text)
        require(
            parsed.optJSONArray("messages") != null &&
                parsed.optString("agentId", "").isNotEmpty() &&
                parsed.optString("datasetId", "").isNotEmpty(),
        ) { "缺少 messages/agentId/datasetId 字段，不像一份会话" }
        return parsed
    }

    fun sessionRandomHex(bytes: Int): String {
        val buffer = ByteArray(bytes)
        SecureRandom().nextBytes(buffer)
        return buffer.joinToString("") { "%02x".format(it) }
    }
}
