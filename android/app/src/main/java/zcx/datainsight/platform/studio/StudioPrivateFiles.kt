package zcx.datainsight.platform.studio

import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.nio.file.AccessDeniedException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.DirectoryNotEmptyException
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.StandardCopyOption
import java.security.SecureRandom
import org.json.JSONObject
import org.json.JSONTokener

/**
 * 应用私有文件的落盘件（批 CT-1-b，口径逐字来自引擎 studio-store.js）。
 * 只服务 [StudioSessionStore]：原子写 + 尽力 0600 + 机器码 + "还在不在"的乐观程度。
 */

/** 原子写私有文件：临时文件 → rename；任何一步失败都把临时件删掉再抛。 */
internal fun studioWritePrivate(file: String, text: String) {
    val target = File(file)
    target.parentFile?.mkdirs()
    val tmp = File("$file.tmp-${studioRandomHex(4)}")
    try {
        Files.write(tmp.toPath(), text.toByteArray(Charsets.UTF_8))
        studioTryPosix0600(tmp)
        try {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
        studioTryPosix0600(target)
    } catch (e: IOException) {
        try {
            Files.deleteIfExists(tmp.toPath())
        } catch (_: IOException) {
            /* 清理尽力而为 */
        }
        throw e
    }
}

/** 尽力 0600：Windows 无 POSIX 模式时跳过，不假装验过（与引擎同口径）。 */
private fun studioTryPosix0600(file: File) {
    try {
        Files.setPosixFilePermissions(file.toPath(), java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"))
    } catch (_: UnsupportedOperationException) {
        /* 文件系统不支持 POSIX 权限：同上，尽力而为 */
    } catch (_: SecurityException) {
        /* 同上 */
    } catch (_: java.io.IOException) {
        /* 同上 */
    }
}

internal fun studioRandomHex(bytes: Int): String {
    val buffer = ByteArray(bytes)
    SecureRandom().nextBytes(buffer)
    return buffer.joinToString("") { "%02x".format(it) }
}

/** 只交机器码：拿不到可辨的码就说 EIO，绝不拿 message 凑（message 里含路径）。 */
internal fun studioMachineCode(e: IOException): String = when (e) {
    is NoSuchFileException, is FileNotFoundException -> "ENOENT"
    is AccessDeniedException -> "EACCES"
    is DirectoryNotEmptyException -> "ENOTEMPTY"
    else -> "EIO"
}

internal fun studioFsReason(e: IOException): String {
    val code = studioMachineCode(e)
    return if (StudioProtocol.FS_REASON.matches(code)) code else "unknown"
}

/** 连"在不在"都判不了，就当它还在：不许乐观。 */
internal fun studioStillThere(file: String): Boolean = try {
    Files.exists(File(file).toPath())
} catch (_: SecurityException) {
    true
}

/** 解析成 JSONObject；不是合法 JSON 返回 null，是合法 JSON 但不是对象返回 JSONObject.NULL。 */
internal fun studioParseObject(raw: String): Any? = try {
    val value = JSONTokener(raw).nextValue()
    if (value is JSONObject) value else JSONObject.NULL
} catch (_: org.json.JSONException) {
    null
}
