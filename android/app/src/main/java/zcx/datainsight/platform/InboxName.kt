package zcx.datainsight.platform

/**
 * 收件文件名净化（纯 Kotlin，JVM 单测直接钉）。
 *
 * 外部来源给的文件名不可信：可能带路径、控制字符、Windows 保留字符，或干脆是 "." / ".."。
 * 这里只做一件事——把它变成**一个安全、非隐藏、长度有界的文件名**，目录由调用方固定为 inbox/。
 */
object InboxName {
    const val MaxLength = 80
    const val Fallback = "导入的数据"

    fun safe(raw: String?): String {
        val base = (raw ?: "").substringAfterLast('/').substringAfterLast('\\')
        var cleaned = base
            .filter { it.code in 0x20..0x7e || it.code > 0x7f }
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
            .trim()
            .trimStart('.')
        if (cleaned.isBlank()) return Fallback
        if (cleaned.length > MaxLength) {
            val dot = cleaned.lastIndexOf('.')
            val hasShortExtension = dot in 1 until cleaned.length - 1 && cleaned.length - dot <= 12
            cleaned = if (hasShortExtension) {
                val extension = cleaned.substring(dot)
                cleaned.substring(0, (MaxLength - extension.length).coerceAtLeast(1)) + extension
            } else {
                cleaned.take(MaxLength)
            }
        }
        return cleaned.ifBlank { Fallback }
    }
}
