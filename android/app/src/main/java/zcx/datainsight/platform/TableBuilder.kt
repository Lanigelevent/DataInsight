package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject

/**
 * 从一份能力返回里造出一张表（摊平、撞车改名、单元格截断都在这里）。
 *
 * 与 [ResultShaper] 分开住的理由：ResultShaper 判的是「这段结果算不算表」，
 * TableBuilder 做的是「这张表长什么样」——判据与施工分开，改一边不牵动另一边。
 */
internal object TableBuilder {
    /** 列数预算：装不下就整列不摊，绝不「摊一半」。 */
    private const val MaxKeys = 12

    /** 单元格文本上限：超了截断并标出来，不让一格 JSON 撑爆整屏。 */
    private const val MaxCellLength = 160

    /** 造表；这段结果不是表就返回 null（交回上层的键序兜底）。 */
    fun build(list: JSONArray?, names: List<TableColumn>?): ResultShape.Table? {
        if (list == null || list.length() == 0) return null
        val objects = ArrayList<JSONObject>()
        for (i in 0 until list.length()) {
            val item = list.optJSONObject(i) ?: continue
            objects.add(item)
        }
        if (objects.isEmpty()) return null

        val declared = names ?: emptyList()
        val plan = buildPlan(objects, declared)
        val heads = buildHeads(plan, declared)
        val rows = buildRows(objects, heads)
        val columns = heads.map { TableColumn(it.head, it.type) }
        val expanded = plan.filter { it.count > 0 }.map { "「${it.key}」→ ${it.count} 列" }
        val note = if (expanded.isEmpty()) {
            ""
        } else {
            "数组单元格已按能力声明的列清单摊平（${expanded.joinToString("、")}），原返回可在 JSON 里看"
        }
        return ResultShape.Table(columns, rows, emptyList(), "", "", note)
    }

    /** 摊平计划：哪些键摊、摊成几列；预算装不下就整列不摊。 */
    private fun buildPlan(objects: List<JSONObject>, declared: List<TableColumn>): List<Plan> {
        val baseKeys = LinkedHashSet<String>()
        for (row in objects) {
            for (key in row.keys()) {
                if (baseKeys.size >= MaxKeys) break
                baseKeys.add(key)
            }
        }
        val plan = ArrayList<Plan>()
        var budget = 0
        for (key in baseKeys) {
            val count = expandCount(objects, key, declared)
            if (count > 0 && budget + count <= MaxKeys) {
                plan.add(Plan(key, count))
                budget += count
            } else {
                plan.add(Plan(key, 0))
                budget += 1
            }
        }
        return plan
    }

    /** 表头：摊平后的列名；与已有列名撞车就让开（key·name，再撞就 key·name·序号）。 */
    private fun buildHeads(plan: List<Plan>, declared: List<TableColumn>): List<Head> {
        val kept = HashSet<String>()
        for (item in plan) {
            if (item.count == 0) kept.add(item.key)
        }
        val heads = ArrayList<Head>()
        val taken = HashSet<String>()
        for (item in plan) {
            if (item.count == 0) {
                heads.add(Head(item.key, item.key, null, null))
                taken.add(item.key)
                continue
            }
            for (i in 0 until item.count) {
                val name = declared[i].name
                val head = uniqueHead(item.key, name, i, kept, taken)
                taken.add(head)
                heads.add(Head(head, item.key, i, declared[i].type))
            }
        }
        return heads
    }

    private fun uniqueHead(key: String, name: String, index: Int, kept: Set<String>, taken: Set<String>): String {
        var head = name
        if (head in kept || head in taken) head = "$key·$name"
        if (head in kept || head in taken) head = "$key·$name·${index + 1}"
        return head
    }

    /** 行：按表头逐格取值。 */
    private fun buildRows(objects: List<JSONObject>, heads: List<Head>): List<List<String>> =
        objects.map { row ->
            heads.map { head ->
                val source = row.opt(head.from)
                val cell = if (head.index == null) source else (source as? JSONArray)?.opt(head.index)
                cellText(cell)
            }
        }

    /** 这一列能不能摊：每行都是**等长**（≥1）的原始值数组，且声明的列名数正好等于那个长度。 */
    private fun expandCount(rows: List<JSONObject>, key: String, names: List<TableColumn>): Int {
        if (names.isEmpty()) return 0
        var length = -1
        for (row in rows) {
            val value = row.opt(key)
            if (value !is JSONArray) return 0
            if (length == -1) {
                length = value.length()
            } else if (length != value.length()) {
                return 0
            }
            for (i in 0 until value.length()) {
                if (!isPrimitive(value.opt(i))) return 0
            }
        }
        if (length < 1 || length != names.size) return 0
        return length
    }

    private fun isPrimitive(value: Any?): Boolean =
        value == null || value is String || value is Number || value is Boolean

    private fun cellText(value: Any?): String {
        val text = jsonValueToText(value)
        return if (text.length > MaxCellLength) text.take(MaxCellLength) + "…" else text
    }

    private data class Plan(val key: String, val count: Int)

    private data class Head(val head: String, val from: String, val index: Int?, val type: String?)
}
