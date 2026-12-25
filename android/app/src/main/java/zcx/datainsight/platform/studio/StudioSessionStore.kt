package zcx.datainsight.platform.studio

import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.nio.file.NoSuchFileException
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Base64
import org.json.JSONObject

/** 落盘失败的机器码（与引擎 studio-store.js 的 err.code 同形：只带码，不带路径、不带内容）。 */
class StudioStoreException(val code: String, message: String) : Exception(message)

/**
 * Step Studio 的应用私有落盘（批 CT-1-b，口径逐字来自引擎 `stepx/lib/studio-store.js`）。
 *
 * 两个文件，两种敏感度：config.json（开关/模型/deviceId）与 session.json（**cookie 是凭据**）。
 * 写入一律原子（临时文件 → rename）且尽力 0600；读坏文件不静默当成"没配置"：返回 problem 让调用方如实显示。
 * **本件不往外吐 cookie**：readSession 只给进程内的动作件用，界面只许看 status 摘要。
 */
@Suppress("TooManyFunctions")
class StudioSessionStore(private val env: StudioEnv) {

    data class ConfigRead(val enabled: Boolean, val model: String, val deviceId: String, val found: Boolean, val problem: String)
    data class SessionRead(
        val found: Boolean,
        val cookie: String,
        val savedAt: String,
        val source: String,
        val verifiedStudio: Boolean?,
        val problem: String,
    )
    data class ClearResult(val status: String, val reason: String)
    data class Effective(val mode: String, val enabled: Boolean, val model: String, val configProblem: String)

    private var memoryDeviceId = ""

    fun readConfig(): ConfigRead {
        val file = env.configPath
        if (file.isEmpty()) return EMPTY_CONFIG
        val raw = try {
            File(file).readText(Charsets.UTF_8)
        } catch (_: FileNotFoundException) {
            return EMPTY_CONFIG
        } catch (_: NoSuchFileException) {
            return EMPTY_CONFIG
        } catch (e: IOException) {
            return EMPTY_CONFIG.copy(problem = "配置读不出：${studioMachineCode(e)}")
        }
        val doc = studioParseObject(raw)
            ?: return EMPTY_CONFIG.copy(found = true, problem = "配置文件不是合法 JSON（已按\"关闭\"处理，重新保存即可修复）")
        if (doc === JSONObject.NULL) return EMPTY_CONFIG.copy(found = true, problem = "配置文件不是对象（已按\"关闭\"处理）")
        return configOf(doc as JSONObject)
    }

    private fun configOf(obj: JSONObject): ConfigRead {
        val model = (obj.opt("model") as? String)?.trim() ?: ""
        val deviceId = obj.opt("deviceId") as? String ?: ""
        return ConfigRead(
            enabled = obj.opt("enabled") == true,
            model = if (StudioProtocol.MODEL_PATTERN.matches(model)) model else StudioProtocol.DEFAULT_MODEL,
            deviceId = if (StudioProtocol.DEVICE_ID_PATTERN.matches(deviceId)) deviceId else "",
            found = true,
            problem = "",
        )
    }

    /** 合并写配置（只认 enabled / model / deviceId 三个键）。写不进就抛机器码，不静默。 */
    fun writeConfig(enabled: Boolean? = null, model: String? = null, deviceId: String? = null) {
        val file = env.configPath
        if (file.isEmpty()) throw StudioStoreException("no-config-path", "没有配置模型后端配置文件路径（DATAINSIGHT_STUDIO_CONFIG）")
        val current = readConfig()
        val nextEnabled = enabled ?: current.enabled
        val nextModel = model?.trim()?.ifEmpty { null } ?: current.model
        val nextDeviceId = deviceId?.trim()?.ifEmpty { null } ?: current.deviceId
        validateConfig(nextModel, nextDeviceId)
        val doc = JSONObject().put("enabled", nextEnabled).put("model", nextModel).put("deviceId", nextDeviceId)
        studioWritePrivate(file, doc.toString(2) + "\n")
    }

    private fun validateConfig(model: String, deviceId: String) {
        if (!StudioProtocol.MODEL_PATTERN.matches(model)) {
            throw StudioStoreException("bad-model", "模型名形态不合法（字母数字开头，允许 . _ - [ ] 空格，最长 64）")
        }
        if (deviceId.isNotEmpty() && !StudioProtocol.DEVICE_ID_PATTERN.matches(deviceId)) {
            throw StudioStoreException("bad-device-id", "deviceId 形态不合法（8–64 位十六进制）")
        }
    }

    /** 设备标记：配置里没有就生成一枚并持久化；写不进去就用进程内的一枚（同实例内一致）。 */
    fun ensureDeviceId(): String {
        val cfg = readConfig()
        if (cfg.deviceId.isNotEmpty()) return cfg.deviceId
        val id = studioRandomHex(16)
        try {
            writeConfig(deviceId = id)
            return id
        } catch (_: Exception) {
            if (memoryDeviceId.isEmpty()) memoryDeviceId = id
            return memoryDeviceId
        }
    }

    /** 读登录态。返回值里有 cookie，只许进程内动作件用；界面/诊断只许看摘要。 */
    fun readSession(): SessionRead {
        val file = env.sessionPath
        if (file.isEmpty()) return EMPTY_SESSION
        val raw = try {
            File(file).readText(Charsets.UTF_8)
        } catch (_: FileNotFoundException) {
            return EMPTY_SESSION
        } catch (_: NoSuchFileException) {
            return EMPTY_SESSION
        } catch (e: IOException) {
            return EMPTY_SESSION.copy(problem = "会话文件读不出：${studioMachineCode(e)}")
        }
        val doc = studioParseObject(raw)
            ?: return EMPTY_SESSION.copy(found = true, problem = "会话文件不是合法 JSON（请重新登录或粘贴登录态）")
        if (doc === JSONObject.NULL) return EMPTY_SESSION.copy(found = true, problem = "会话文件不是对象（请重新登录）")
        val obj = doc as JSONObject
        val sealed = sealedCookie(obj)
        if (sealed != null) return sealed
        val legacy = sessionOf(obj)
        // 旧明文会话：有加封口就顺手迁成密文（迁移失败仍可读，但提示用户重新登录以清掉明文）。
        if (legacyNeedsMigration(legacy)) {
            return try {
                writeSession(legacy.cookie, legacy.source, legacy.verifiedStudio)
                legacy
            } catch (_: StudioStoreException) {
                legacy.copy(problem = "旧明文会话未能加密保存（重新登录可清除明文）")
            } catch (_: IOException) {
                legacy.copy(problem = "旧明文会话未能加密保存（重新登录可清除明文）")
            }
        }
        return legacy
    }

    private fun legacyNeedsMigration(read: SessionRead): Boolean {
        if (env.secretCodec == null || !read.found || read.problem.isNotEmpty()) return false
        return read.cookie.isNotEmpty()
    }

    private fun sealedField(codec: StudioSecretCodec, text: String): String =
        codec.seal(text)?.let { Base64.getEncoder().encodeToString(it) }
            ?: throw StudioStoreException("protect-unavailable", "设备密钥库不可用：拒绝把登录态明文落盘，请稍后重试")

    private fun sealedCookie(obj: JSONObject): SessionRead? {
        val encoded = (obj.opt("cookieCipher") as? String)?.trim() ?: return null
        val codec = env.secretCodec
            ?: return EMPTY_SESSION.copy(found = true, problem = "会话文件是加密格式，但当前环境没有密钥库解码器")
        val bytes = try {
            Base64.getDecoder().decode(encoded)
        } catch (_: IllegalArgumentException) {
            return EMPTY_SESSION.copy(found = true, problem = "会话凭据编码不合法（请重新登录或粘贴登录态）")
        }
        val cookie = codec.open(bytes)?.trim().orEmpty()
        if (cookie.isEmpty()) {
            return EMPTY_SESSION.copy(found = true, problem = "会话凭据解不开（密钥库或备份已变化）：请重新登录或粘贴登录态")
        }
        if (cookie.length > StudioCookie.COOKIE_MAX || Regex("[\\r\\n]").containsMatchIn(cookie)) {
            return EMPTY_SESSION.copy(found = true, problem = "会话 cookie 形态不对（超长或含换行）")
        }
        val verified = obj.opt("verifiedStudio")
        val source = (obj.opt("source") as? String) ?: ""
        return SessionRead(
            found = true,
            cookie = cookie,
            savedAt = obj.opt("savedAt") as? String ?: "",
            source = if (source == "sms" || source == "paste") source else "",
            verifiedStudio = if (verified == true) true else if (verified == false) false else null,
            problem = "",
        )
    }

    private fun sessionOf(obj: JSONObject): SessionRead {
        val cookie = (obj.opt("cookie") as? String)?.trim() ?: ""
        if (cookie.isEmpty() || cookie.length > StudioCookie.COOKIE_MAX || Regex("[\\r\\n]").containsMatchIn(cookie)) {
            val problem = if (cookie.isNotEmpty()) "会话 cookie 形态不对（超长或含换行）" else "会话文件里没有 cookie"
            return EMPTY_SESSION.copy(found = true, problem = problem)
        }
        val verified = obj.opt("verifiedStudio")
        val source = (obj.opt("source") as? String) ?: ""
        return SessionRead(
            found = true,
            cookie = cookie,
            savedAt = obj.opt("savedAt") as? String ?: "",
            source = if (source == "sms" || source == "paste") source else "",
            verifiedStudio = if (verified == true) true else if (verified == false) false else null,
            problem = "",
        )
    }

    /** 写登录态（唯一入口；cookie 已经过 normalizeCookie 校验）。 */
    fun writeSession(cookie: String, source: String, verifiedStudio: Boolean?) {
        val file = env.sessionPath
        if (file.isEmpty()) throw StudioStoreException("no-session-path", "没有配置会话文件路径（DATAINSIGHT_STUDIO_SESSION）")
        val text = cookie.trim()
        if (text.isEmpty() || text.length > StudioCookie.COOKIE_MAX || Regex("[\\r\\n]").containsMatchIn(text)) {
            throw StudioStoreException("bad-cookie", "会话 cookie 形态不对（空、超长或含换行）")
        }
        val doc = JSONObject()
            .put("savedAt", ISO_MILLIS.format(Instant.now()))
            .put("source", if (source == "sms") "sms" else "paste")
            .put("verifiedStudio", verifiedStudio ?: JSONObject.NULL)
        val codec = env.secretCodec
        if (codec != null) doc.put("cookieCipher", sealedField(codec, text)) else doc.put("cookie", text)
        studioWritePrivate(file, doc.toString(2) + "\n")
    }

    /**
     * 删会话文件（EX-09）：返回可区分的结果，并**复验**"真的没了"。
     * removed 是唯一能被称成"已退出"的结果；删不掉或删完仍在 ⇒ failed（只带机器码）。
     */
    fun clearSession(): ClearResult {
        val file = env.sessionPath
        if (file.isEmpty()) return ClearResult("absent", "no-path")
        try {
            java.nio.file.Files.delete(File(file).toPath())
        } catch (_: NoSuchFileException) {
            return if (studioStillThere(file)) ClearResult("failed", "still-there") else ClearResult("absent", "no-file")
        } catch (e: IOException) {
            return ClearResult("failed", studioFsReason(e))
        }
        return if (studioStillThere(file)) ClearResult("failed", "still-there") else ClearResult("removed", "")
    }

    /** 开关/模型的生效口径（引擎 studioEffective 的 statusDetail 所需那一半）。 */
    fun effective(): Effective {
        val raw = env.backendOverride.trim().lowercase()
        val cfg = readConfig()
        val mode = if (raw == "studio") "studio" else if (raw == "off") "off" else if (cfg.enabled) "studio" else "off"
        val model = env.modelOverride.trim().ifEmpty { cfg.model.ifEmpty { StudioProtocol.DEFAULT_MODEL } }
        return if (mode != "studio") Effective("off", false, "", cfg.problem) else Effective("studio", true, model, cfg.problem)
    }

    companion object {
        private val ISO_MILLIS: DateTimeFormatter =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
        private val EMPTY_CONFIG = ConfigRead(false, StudioProtocol.DEFAULT_MODEL, "", false, "")
        private val EMPTY_SESSION = SessionRead(false, "", "", "", null, "")
    }
}
