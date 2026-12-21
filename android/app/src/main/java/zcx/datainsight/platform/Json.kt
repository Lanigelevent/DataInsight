package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject

/** JSONObject 的读取小工具：缺失就是缺失，不猜一个 0 糊上去。 */
internal fun JSONObject.optStringOrNull(key: String): String? =
    if (!has(key) || isNull(key)) null else optString(key, "")

internal fun JSONObject.optIntOr(key: String, fallback: Int): Int =
    if (!has(key) || isNull(key)) fallback else optInt(key, fallback)

internal fun JSONObject.optLongOr(key: String, fallback: Long): Long =
    if (!has(key) || isNull(key)) fallback else optLong(key, fallback)

internal fun JSONObject.optBooleanOr(key: String, fallback: Boolean): Boolean =
    if (!has(key) || isNull(key)) fallback else optBoolean(key, fallback)

/**
 * 三态读法：`null` 专指**引擎没说，或说了个读不出来的形状**，与 `false` / `0` 是两个不同的事实（挂账批 B）。
 *
 * 上一段那些 `optXxxOr` 的 fallback 是**调用方给的**，本身不区分"缺键"与"给了个假值"——
 * 用在"关落盘 / 零份数 / 未开启"这类会被界面念成事实的地方，就把"没说"折成了坏消息
 * （`store` 段缺失 ⇒ `persist=false` ⇒ 首页横幅写"落盘已关"）。这一对只服务那类字段。
 *
 * 两个函数现在**同一条尺度**：先前它们只挡"缺键 / JSON null"，`optInt(key, 0)` 与
 * `optBoolean(key, false)` 会把"给了但读不出"（`"三"`、`"也许"`、对象）折成 `0` / `false`——
 * 那是同一种谎的两种写法（**M3-C-079**）。整数那一半由批 M-6 的 `ModelVerifyTest` 撞出来
 * （红件 `android/build/m6-c2-3.txt`），布尔这一半照同一条尺子一并补齐，
 * 免得上面写着"三态"、下面偷偷折档。
 */
internal fun JSONObject.optBooleanOrNull(key: String): Boolean? {
    if (!has(key) || isNull(key)) return null
    return when (val raw = opt(key)) {
        is Boolean -> raw
        is Number -> raw.toDouble() != 0.0
        is String -> when (raw.trim().lowercase()) {
            "true", "1" -> true
            "false", "0" -> false
            else -> null
        }
        else -> null
    }
}

/**
 * 三态读整数：`null` = **引擎没说，或说了个读不出来的形状**。
 *
 * 上一行 `optIntOr` 的 fallback 是调用方给的，不区分"缺键"与"给了个假值"——用在
 * 会被界面念成事实的地方就把"没说"折成了坏消息（`store` 段缺失 ⇒ `persist=false`）。
 *
 * 这一版原来还有一格没守住：`optInt(key, 0)` 把**给了但读不出**（`"三"`、`true`、
 * `""`）也折成 `0`，于是"引擎没数"与"引擎是 0 个"在界面上长得一样——正是
 * `Number(null) === 0` 那一族（**M3-C-079**），只是这次躲在 Kotlin 侧的 helper 里，
 * 由批 M-6 的 `ModelVerifyTest` 第一次把它撞出来（红件 `android/build/m6-c2-3.txt`）。
 * 现在：数字取整（`2.7 → 2`，不再谎报 0）、数字串认（与 org.json 同口径）、
 * 其余一律 `null`。
 */
internal fun JSONObject.optIntOrNull(key: String): Int? {
    if (!has(key) || isNull(key)) return null
    return when (val raw = opt(key)) {
        is Number -> raw.toInt()
        is String -> raw.trim().toIntOrNull()
        else -> null
    }
}

internal fun JSONObject.stringList(key: String): List<String> {
    val array = optJSONArray(key) ?: return emptyList()
    val out = ArrayList<String>(array.length())
    for (i in 0 until array.length()) out.add(array.optString(i, ""))
    return out
}

/** 把 JSON 值变成给人看的文本：数字不带多余小数位，null 记「—」，复杂值给紧凑 JSON。 */
fun jsonValueToText(value: Any?): String = when (value) {
    null, JSONObject.NULL -> "—"
    is String -> value
    is Boolean -> if (value) "true" else "false"
    is Int, is Long -> value.toString()
    is Double -> if (value.isFinite() && value == Math.floor(value) && Math.abs(value) < 1e15) {
        value.toLong().toString()
    } else {
        value.toString()
    }
    is Float -> jsonValueToText(value.toDouble())
    is JSONObject -> value.toString()
    is JSONArray -> value.toString()
    else -> value.toString()
}
