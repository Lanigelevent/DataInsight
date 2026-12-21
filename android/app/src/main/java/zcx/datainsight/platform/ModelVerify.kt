package zcx.datainsight.platform

import org.json.JSONObject

/**
 * 接入自证的回执模型与解析层（批 M-6 · D7-T-MIKA-4）。
 *
 * 引擎那侧的形状是 `POST /model-verify` 的 `{ok,result}`：`result` 带逐候选结论、
 * 没进候选的档、四个计数与一句整轮话术（`stepx/lib/model-verify.js` 是唯一算法出处）。
 * 这里**只做解读**：不在客户端重算结论、不自己数候选、不推"能不能用"——
 * 那几件事一旦有两处算法，界面就会开始说引擎没说过的话（**C-016 / C-079** 同族）。
 *
 * 三条读法上的纪律：
 *   1) **三态 + 一个 `Unknown`**：引擎写 `passed` / `failed` / `unverified` 之外的一切值
 *      （没这个键、空串、将来新增的第四态）都落 `Unknown`，界面说"引擎没说清"。
 *      把认不出的值折成 `Failed` 会让人去查一个不存在的服务商故障，折成 `Passed`
 *      是拿缺证据冒充绿——两边都不许（**C-040**）。
 *   2) **计数是可空的**：`tried/passed/failed/unverified` 用 `optIntOrNull`，缺就是 `null`，
 *      不折成 0（`null` 与 `0` 是两个事实，**M3-C-079**）；界面缺了就说"未知（引擎未回报）"。
 *   3) **回执里没有凭据位**：模型名与原因由引擎洗过（`redactCredential`），这里不建任何
 *      Key/地址字段，界面因此没有东西可以泄漏（**D3-D-041** 那条口径的同形）。
 */

/** 逐候选的结论。`Unknown` 不是第四种结论，是"引擎这句话没说清"。 */
enum class ModelVerifyState { Passed, Failed, Unverified, Unknown }

/** 一个候选：哪一档、哪枚模型、结论、原因、耗时（`ms` 为 null = 没给，不折成 0）。 */
data class ModelVerifyCandidate(
    val model: String,
    val role: String,
    val state: ModelVerifyState,
    val reason: String,
    val ms: Int?,
    /** 这一档有没有消费者；null = 引擎没说（不是"没有"）。 */
    val hasConsumer: Boolean?,
)

/** 没进候选的档与原因——静默少一档正是这一层要防的东西。 */
data class ModelVerifySkipped(
    val role: String,
    val reason: String,
)

/** 一轮自证的完整回执（逐候选 + 落选 + 计数 + 一句整轮话术）。 */
data class ModelVerifyReport(
    val channel: String,
    val listed: String,
    val listedReason: String,
    val candidates: List<ModelVerifyCandidate>,
    val skipped: List<ModelVerifySkipped>,
    val tried: Int?,
    val passed: Int?,
    val failed: Int?,
    val unverified: Int?,
    val maxCandidates: Int?,
    val note: String,
    /** 通道没就绪/没装配时引擎带出的那句话（不是"失败原因"）。 */
    val blockedReason: String,
)

internal object ModelVerifyPayloads {

    /** 三态认得就翻，认不得就 `Unknown`——绝不给兜底结论。 */
    fun state(raw: String?): ModelVerifyState = when (raw) {
        "passed" -> ModelVerifyState.Passed
        "failed" -> ModelVerifyState.Failed
        "unverified" -> ModelVerifyState.Unverified
        else -> ModelVerifyState.Unknown
    }

    /** 逐候选：缺 `outcome` / 缺 `model` 都不猜，交 `Unknown` 与空串由界面说实话。 */
    fun candidate(item: JSONObject): ModelVerifyCandidate = ModelVerifyCandidate(
        model = item.optString("model", ""),
        role = item.optString("role", ""),
        state = state(if (item.has("outcome")) item.optString("outcome", "") else null),
        reason = item.optString("reason", ""),
        ms = item.optIntOrNull("ms"),
        hasConsumer = item.optBooleanOrNull("hasConsumer"),
    )

    /** `result` 段 → 报告。任何一段缺失都只是"这一段没说"，不让整份回执变成读不出。 */
    fun report(result: JSONObject): ModelVerifyReport {
        val candidates = mutableListOf<ModelVerifyCandidate>()
        val items = result.optJSONArray("candidates")
        if (items != null) {
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                candidates += candidate(item)
            }
        }
        val skipped = mutableListOf<ModelVerifySkipped>()
        val skippedItems = result.optJSONArray("skipped")
        if (skippedItems != null) {
            for (i in 0 until skippedItems.length()) {
                val item = skippedItems.optJSONObject(i) ?: continue
                skipped += ModelVerifySkipped(
                    role = item.optString("role", ""),
                    reason = item.optString("reason", ""),
                )
            }
        }
        val summary = result.optJSONObject("summary")
        return ModelVerifyReport(
            channel = result.optString("channel", ""),
            listed = result.optString("listed", ""),
            listedReason = result.optString("listedReason", ""),
            candidates = candidates,
            skipped = skipped,
            tried = summary?.optIntOrNull("tried"),
            passed = summary?.optIntOrNull("passed"),
            failed = summary?.optIntOrNull("failed"),
            unverified = summary?.optIntOrNull("unverified"),
            maxCandidates = result.optIntOrNull("maxCandidates"),
            note = result.optString("note", ""),
            blockedReason = result.optString("blockedReason", ""),
        )
    }
}

/**
 * 引擎侧那份自证随运行面退役（批 CT-1-f 第 4 步）。本机那一路的自证走
 * [ModelVerifyLocal] + [ModelVerifyCore]；两路逐字同形的对账由同一份金标守着，
 * 不再由引擎 `POST /model-verify` 交回执。
 */
