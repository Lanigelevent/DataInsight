package zcx.datainsight.platform

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * 引擎给出的值 → 界面上给人看的值。
 *
 * 判据住在这层（纯 Kotlin、无 Android 依赖），所以 JVM 单测能直接验，
 * 界面层只负责把结果画出来。
 */

/** 引擎的 startedAt 是 ISO-8601 UTC（2026-10-26T11:54:26.107Z）。 */
private val ISO_UTC_PATTERNS = listOf(
    "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
    "yyyy-MM-dd'T'HH:mm:ss'Z'",
)

/**
 * ISO-8601 UTC 时刻 → 本地时刻（"MM-dd HH:mm:ss"）。
 *
 * 引擎报的是 UTC 原始串，直接显示等于让用户自己心算时差；
 * 解析不出来就原样返回，不编一个时刻糊上去。
 */
fun formatEngineTime(iso: String): String {
    val text = iso.trim()
    if (text.isEmpty()) return ""
    val millis = parseUtcMillis(text) ?: return text
    return SimpleDateFormat("MM-dd HH:mm:ss", Locale.getDefault()).format(Date(millis))
}

/** ISO 串 → 毫秒时间戳；认不出来的形状返回 null。
 *
 * 全仓只有这一把尺子（C-001）：`/health.startedAt` 与 `/studio/status.savedAt` 都是
 * 引擎用 `new Date().toISOString()` 写出的串，两处必须按同一个形状读——
 * Studio 那一处过去按数字读，于是真机上「保存时刻」永远显示「—」（D5-T-073）。 */
internal fun parseUtcMillis(text: String): Long? {
    for (pattern in ISO_UTC_PATTERNS) {
        val format = SimpleDateFormat(pattern, Locale.US)
        format.timeZone = TimeZone.getTimeZone("UTC")
        /* 关掉「宽松解析」：SimpleDateFormat 默认会把越界字段往前进位——
         * "2026-13-45T99:00:00Z" 在宽松模式下不报错，而是被算成 2027-02-13 的某个时刻。
         * 那等于界面上出现一个引擎从没说过的时间，正是这段注释上面承诺不做的事。 */
        format.isLenient = false
        /* 还要整串吃完：尾部还剩没消化的字符（"2026-10-27T10:27:25Z 备注"）说明
         * 它根本不是这个形状，不是"多写了点东西"。 */
        val pos = java.text.ParsePosition(0)
        val parsed = runCatching { format.parse(text, pos) }.getOrNull()
        if (parsed != null && pos.index == text.length) return parsed.time
    }
    return null
}

/**
 * 长路径只留尾部（"/data/user/0/x/files/data" → "…/files/data"）。
 *
 * 概览页要一眼看清数据落在哪，完整路径留给设置页的诊断位。
 */
fun shortenPath(path: String, keep: Int = 2): String {
    val trimmed = path.trim()
    if (trimmed.isEmpty()) return trimmed
    val parts = trimmed.split('/').filter { it.isNotEmpty() }
    if (parts.size <= keep) return trimmed
    return "…/" + parts.takeLast(keep).joinToString("/")
}

/**
 * 长计数缩写（K / M / B）：小值原样，只给长数字用，避免读数撑破窄卡片。
 * 与模型目录容量（131K / 1.0M）同一把尺子。
 */
fun formatCompactTokens(tokens: Long): String = when {
    tokens >= 1_000_000_000L -> String.format(Locale.US, "%.1fB", tokens / 1_000_000_000.0).replace(".0B", "B")
    tokens >= 1_000_000L -> String.format(Locale.US, "%.1fM", tokens / 1_000_000.0).replace(".0M", "M")
    tokens >= 1_000L -> String.format(Locale.US, "%dK", tokens / 1000)
    else -> tokens.toString()
}

fun formatCompactTokens(tokens: Int): String = formatCompactTokens(tokens.toLong())

/** 长字符数缩写：中文语境按「万 / 亿」缩写；9999 及以下原样返回。 */
fun formatCharValue(chars: Int): String = when {
    chars >= 100_000_000 -> String.format(Locale.US, "%.1f亿", chars / 100_000_000.0).replace(".0亿", "亿")
    chars >= 10_000 -> String.format(Locale.US, "%.1f万", chars / 10_000.0).replace(".0万", "万")
    else -> chars.toString()
}

/** 带单位的字符数：小值保留「N 字」，大值用「X.X万字」——避免六位数字把摘要行撑成多行。 */
fun formatCharCount(chars: Int): String =
    if (chars >= 10_000) "${formatCharValue(chars)}字" else "$chars 字"

/**
 * 「展开完整说明」按钮要不要露脸。
 *
 * 判据：正文被三行截断了才给这个按钮——没被截断时点开也没有新东西，
 * 给一个点不动的按钮就是骗人。展开态当然要露（那是「收起说明」）。
 *
 * 截没截断是排版量出来的（界面层的 onTextLayout），但「要不要给按钮」
 * 这条判据住在这层纯模块里，JVM 单测直接验。
 */
fun showExpandToggle(expanded: Boolean, truncated: Boolean): Boolean = expanded || truncated
