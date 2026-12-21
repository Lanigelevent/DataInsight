package zcx.datainsight.platform

import zcx.datainsight.platform.agent.EgressRedaction

/** 一次写入的合并决策（留痕用）：改了什么、为什么、结果往哪走。 */
enum class MemoryChange { ADD, UPDATE, REMOVE, KEEP, REJECT }

data class MemoryDecision(
    val change: MemoryChange,
    val role: String,
    val column: String,
    val note: String,
)

/**
 * 维护式列角色记忆（A8 / P3.1）：写入先判增/删/改，再落盘；检索只交出画像里仍存在的列。
 *
 * 三条口径：
 *  1. **纯 Kotlin 确定性**：无模型也能判；模型在时只影响措辞，不影响决策。
 *  2. **记忆是建议**：画像里没有的列一律拒写/检索不出（[RoleStore.filter] 的同一口径）。
 *  3. **检索行过 2.4 脱敏**：这一行将来若拼进提示词，先过 [EgressRedaction]，不把 PII 形态带出去。
 */
object RoleMemoryMaintenance {

    fun decide(
        memory: Map<String, Map<String, String>>,
        datasetId: String,
        role: String,
        column: String,
        columns: List<ColumnChoice> = emptyList(),
    ): MemoryDecision {
        if (datasetId.isBlank()) return MemoryDecision(MemoryChange.REJECT, role, column, "没有选中数据集，记忆不写")
        if (role !in RoleStore.Roles) return MemoryDecision(MemoryChange.REJECT, role, column, "未知角色，记忆不写")
        val current = memory[datasetId]?.get(role).orEmpty()
        if (column.isBlank()) {
            return if (current.isBlank()) {
                MemoryDecision(MemoryChange.KEEP, role, column, "这一项本来就是自动，无需删除")
            } else {
                MemoryDecision(MemoryChange.REMOVE, role, column, "恢复自动：删掉$role 的旧记忆")
            }
        }
        if (columns.isNotEmpty() && columns.none { it.name == column }) {
            return MemoryDecision(MemoryChange.REJECT, role, column, "列「$column」不在当前画像里，记忆不写")
        }
        if (current == column) return MemoryDecision(MemoryChange.KEEP, role, column, "已经是这个列，不重复写")
        return if (current.isBlank()) {
            MemoryDecision(MemoryChange.ADD, role, column, "新增$role 记忆「$column」")
        } else {
            MemoryDecision(MemoryChange.UPDATE, role, column, "更新$role 记忆：$current → $column")
        }
    }

    fun decideAndApply(
        memory: Map<String, Map<String, String>>,
        datasetId: String,
        role: String,
        column: String,
        columns: List<ColumnChoice> = emptyList(),
    ): Pair<Map<String, Map<String, String>>, MemoryDecision> {
        val decision = decide(memory, datasetId, role, column, columns)
        val next = when (decision.change) {
            MemoryChange.ADD, MemoryChange.UPDATE -> RoleStore.remember(memory, datasetId, role, column)
            MemoryChange.REMOVE -> RoleStore.remember(memory, datasetId, role, "")
            MemoryChange.KEEP, MemoryChange.REJECT -> memory
        }
        return next to decision
    }

    fun retrieve(
        memory: Map<String, Map<String, String>>,
        datasetId: String,
        columns: List<ColumnChoice>,
    ): Map<String, String> = RoleStore.filter(memory, datasetId, columns)

    /** 检索行：只列画像里仍存在的项；顺序按角色定义；整行先过 2.4 脱敏。 */
    fun promptLine(
        memory: Map<String, Map<String, String>>,
        datasetId: String,
        columns: List<ColumnChoice>,
    ): String {
        val chosen = retrieve(memory, datasetId, columns)
        if (chosen.isEmpty()) return ""
        val parts = RoleStore.Roles.mapNotNull { role -> chosen[role]?.let { "${labelOf(role)}=$it" } }
        return EgressRedaction.redact("列角色记忆（建议，非权威）：" + parts.joinToString("；")).first
    }

    private fun labelOf(role: String): String = when (role) {
        "metric" -> "指标"
        "dimension" -> "维度"
        "dateColumn" -> "时间"
        else -> role
    }
}
