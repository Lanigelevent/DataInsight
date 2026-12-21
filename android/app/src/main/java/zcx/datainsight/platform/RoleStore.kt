package zcx.datainsight.platform

/**
 * 列角色记忆（P1-2）：同一数据集确认过的「指标 / 维度 / 时间」下次自动带回来。
 *
 * 记忆是**建议**不是权威：界面在数据集列画像到手后会过滤掉已不存在的列，引擎侧
 * 还会再校验一次类型与存在性（两边都不把"上次选过"当成"这次一定对"）。
 * 纯 Kotlin，落盘格式与报告历史共用 [TextCodec]，JVM 单测直接钉。
 */
object RoleStore {
    val Roles = listOf("metric", "dimension", "dateColumn")
    private const val Header = "DIR1"

    /** 记一条选择；column 为空表示恢复"自动"（删掉这一项）。三项都空的数据集不占位置。 */
    fun remember(
        memory: Map<String, Map<String, String>>,
        datasetId: String,
        role: String,
        column: String,
    ): Map<String, Map<String, String>> {
        if (datasetId.isBlank() || role !in Roles) return memory
        val current = memory[datasetId].orEmpty().toMutableMap()
        if (column.isBlank()) current.remove(role) else current[role] = column
        val next = memory.toMutableMap()
        if (current.isEmpty()) next.remove(datasetId) else next[datasetId] = current
        return next
    }

    /** 只留仍然存在的列（数据集换了内容或列名变了，旧记忆要能失效）。 */
    fun filter(
        memory: Map<String, Map<String, String>>,
        datasetId: String,
        columns: List<ColumnChoice>,
    ): Map<String, String> {
        val names = columns.map { it.name }.toSet()
        return memory[datasetId].orEmpty().filterValues { it in names }
    }

    fun encode(memory: Map<String, Map<String, String>>): String = TextCodec.encodeRows(
        listOf(listOf(Header)) +
            memory.entries
                .sortedBy { it.key }
                .map { (datasetId, roles) ->
                    listOf(
                        datasetId,
                        roles["metric"].orEmpty(),
                        roles["dimension"].orEmpty(),
                        roles["dateColumn"].orEmpty(),
                    )
                },
    )

    fun decode(text: String): Map<String, Map<String, String>> {
        val rows = TextCodec.decodeRows(text)
        if (rows.isEmpty() || rows.first().firstOrNull() != Header) return emptyMap()
        val out = LinkedHashMap<String, Map<String, String>>()
        for (row in rows.drop(1)) {
            if (row.size < 4 || row[0].isBlank()) continue
            val roles = LinkedHashMap<String, String>()
            for ((index, role) in Roles.withIndex()) {
                val value = row[index + 1]
                if (value.isNotBlank()) roles[role] = value
            }
            if (roles.isNotEmpty()) out[row[0]] = roles
        }
        return out
    }
}
