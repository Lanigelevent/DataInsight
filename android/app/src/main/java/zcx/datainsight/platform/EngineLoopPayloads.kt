package zcx.datainsight.platform

import org.json.JSONObject

/**
 * 模型循环实况的解析（T-AGENT-5）：停因 / 写作审计三态 / 步数预算 / 回合形状。
 *
 * 与报告字段解析分开住（P1-8 的拆分口径）：这边只认 `loop` 一个对象。
 * 解析纪律同报告字段：**认不出的值原样保留**——审计状态只认 passed/failed/skipped，
 * 引擎将来新增的值带回来让界面标"未知"，不替它猜成通过；缺字段就是旧引擎（null）。
 */
internal object EngineLoopPayloads {

    fun loop(json: JSONObject?): ModelLoop? {
        if (json == null) return null
        val notes = ArrayList<String>()
        val noteArray = json.optJSONArray("qualityNotes")
        if (noteArray != null) {
            for (i in 0 until noteArray.length()) {
                val line = noteArray.optString(i, "")
                if (line.isNotBlank()) notes.add(line)
            }
        }
        return ModelLoop(
            stopReason = json.optString("stopReason", ""),
            auditStatus = json.optString("auditStatus", ""),
            steps = json.optIntOr("steps", 0),
            maxSteps = json.optIntOr("maxSteps", 0),
            repairs = json.optIntOr("repairs", 0),
            qualityNotes = notes,
            turnShape = turnShape(json.optJSONObject("turnShape")),
        )
    }

    private fun turnShape(shape: JSONObject?): LoopTurnShape? {
        if (shape == null) return null
        return LoopTurnShape(
            steps = shape.optIntOr("steps", 0),
            maxSteps = shape.optIntOr("maxSteps", 0),
            toolCalls = shape.optIntOr("toolCalls", 0),
            failedCalls = shape.optIntOr("failedCalls", 0),
            repairs = shape.optIntOr("repairs", 0),
            lastTurn = shape.optString("lastTurn", ""),
            lastTurnLabel = shape.optString("lastTurnLabel", ""),
        )
    }
}
