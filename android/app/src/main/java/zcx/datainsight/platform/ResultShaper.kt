package zcx.datainsight.platform

import org.json.JSONObject

/** 一列：列名与**声明类型**（类型只跟能力声明走，界面不猜）。 */
data class TableColumn(val name: String, val type: String?)

/**
 * 结果的呈现形状。
 *
 * 判据照搬控制台 `console/table.js` 的同一套口径在 Kotlin 侧再落一次：
 * 哪一段结果当表（显式候选优先、再按键序兜底）、列名与类型只认能力声明、
 * 摊平不改写原返回。两端同口径 ⇒ 同一条能力在桌面与手机上是同一张表。
 */
sealed class ResultShape {
    /** 一张表：列 + 行 + 表以外的顶层事实（数据集编号、口径说明等）。 */
    data class Table(
        val columns: List<TableColumn>,
        val rows: List<List<String>>,
        val facts: List<Pair<String, String>>,
        val viaKey: String,
        val viaLabel: String,
        val expandedNote: String,
    ) : ResultShape()

    /** 没有表：顶层键值对。 */
    data class Pairs(val entries: List<Pair<String, String>>) : ResultShape()

    /** 空结果。 */
    data class Text(val text: String) : ResultShape()
}

/**
 * 把一次能力返回变成可呈现的形状。
 *
 * 这里只做「判」与「选」，造表的具体施工在 [TableBuilder]——判据与施工分开住，
 * 改一边不牵动另一边（也顺手让两件各不满 detekt 的体量上限）。
 */
object ResultShaper {
    /** 显式候选优先级（控制台 table.js 的历史名单，保证两端行为一致）。 */
    private val Candidates = listOf("items", "results", "rows", "points", "columnSummaries", "cells")

    /** 事实行文本上限。 */
    private const val MaxFactLength = 200

    fun shape(result: JSONObject): ResultShape {
        val table = pickTable(result)
        if (table != null) return table
        if (result.length() == 0) return ResultShape.Text("（空结果）")
        val entries = ArrayList<Pair<String, String>>()
        for (key in result.keys()) {
            entries.add(key to factText(result.opt(key)))
        }
        return ResultShape.Pairs(entries)
    }

    /** 表以外的顶层键值（摘要事实）——表里没有的那些键。 */
    fun factsOf(result: JSONObject, excludeKey: String): List<Pair<String, String>> {
        val out = ArrayList<Pair<String, String>>()
        for (key in result.keys()) {
            if (key == excludeKey) continue
            out.add(key to factText(result.opt(key)))
        }
        return out
    }

    // -------------------------------------------------------------- 选表

    private fun pickTable(result: JSONObject): ResultShape.Table? {
        val names = namesOf(result)
        for (key in Candidates) {
            val table = TableBuilder.build(result.optJSONArray(key), names) ?: continue
            return table.copy(viaKey = key, viaLabel = "候选 $key")
        }
        for (key in result.keys()) {
            val table = TableBuilder.build(result.optJSONArray(key), names) ?: continue
            return table.copy(viaKey = key, viaLabel = "兜底键 $key")
        }
        return null
    }

    /** 结果里的列声明（columnList）。半份声明比没有更危险：名字对不上位置，表头就是假的。 */
    private fun namesOf(result: JSONObject): List<TableColumn>? {
        val raw = result.optJSONArray("columnList") ?: return null
        if (raw.length() == 0) return null
        val out = ArrayList<TableColumn>(raw.length())
        for (i in 0 until raw.length()) {
            val item = raw.optJSONObject(i) ?: return null
            val name = item.optString("name", "")
            if (name.isEmpty()) return null
            val type = item.optString("type", "")
            out.add(TableColumn(name, type.ifEmpty { null }))
        }
        return out
    }

    private fun factText(value: Any?): String {
        val text = jsonValueToText(value)
        return if (text.length > MaxFactLength) text.take(MaxFactLength) + "…" else text
    }
}
