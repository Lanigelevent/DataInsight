package zcx.datainsight.platform

import org.json.JSONObject

/**
 * Studio 登录回执的解析层（D3-D-041）：JSON → 登录实况模型。
 *
 * 与产品面解析（[EnginePayloads]）分开住：登录回执将来加字段、改形状，
 * 只动这一处；也让两边的键名口径各自成文，不互相顶撞。
 *
 * 口径：
 * - `verifiedStudio` / `verification.studio` 有**三态**（true / false / 未知），
 *   读成布尔会把「站点这次没回话」压成「被拒绝」——所以按原文取。
 * - 回执里**永远不该有 cookie**；解析层也不建这个字段，界面就没有东西可显示。
 */
internal object StudioPayloads {
    /** /studio/status 的 result 段 → 登录组件实况（开关与登录态是两件事）。 */
    fun status(result: JSONObject): StudioStatus = StudioStatus(
        enabled = result.optBooleanOr("enabled", false),
        ready = result.optBooleanOr("ready", false),
        mode = result.optString("mode", ""),
        model = result.optString("model", ""),
        source = result.optString("source", ""),
        savedAt = instant(result.opt("savedAt")),
        verifiedStudio = if (!result.has("verifiedStudio") || result.isNull("verifiedStudio")) {
            null
        } else {
            result.optBoolean("verifiedStudio", false)
        },
        configProblem = result.optString("configProblem", ""),
        sessionProblem = result.optString("sessionProblem", ""),
        canPersist = result.optBooleanOr("canPersist", false),
    )

    /**
     * 引擎写出的时刻 → 毫秒。
     *
     * 权威形状是 **ISO-8601 串**：`stepx/lib/studio-store.js` 落盘用的是
     * `new Date().toISOString()`，`/studio/status` 原样带出。这一处过去按数字读
     * （`optLongOr`），于是真机上「保存时刻」永远显示「—」——数据一直在，
     * 只是客户端读错了形状（D5-T-073）。数字也认：单测与旧版回执给的是毫秒，
     * 认不出来的形状一律 0（=「没写出来」），不猜一个时刻糊上去。
     */
    fun instant(value: Any?): Long = when {
        value == null || value === JSONObject.NULL -> 0L
        value is Number -> value.toLong()
        value is String -> parseUtcMillis(value.trim()) ?: 0L
        else -> 0L
    }

    /** 发验证码的回执（账号在引擎侧已打码）。 */
    fun send(result: JSONObject): StudioSendResult = StudioSendResult(
        sent = result.optBooleanOr("sent", false),
        account = result.optString("account", ""),
        cooldownMs = result.optIntOr("cooldownMs", 0),
        note = result.optString("note", ""),
    )

    /** 登录/粘贴的回执：实况 + 验证结论 + 一句诚实话。 */
    fun login(result: JSONObject): StudioLoginResult = StudioLoginResult(
        status = status(result),
        verification = verification(result.optJSONObject("verification")),
        note = result.optString("note", ""),
    )

    /**
     * 验证结论：studio 可能是布尔，也可能是 "unknown"。
     * 读成布尔会把「没回话」压成「被拒绝」——所以按原文取字符串。
     */
    fun verification(json: JSONObject?): StudioVerification? {
        if (json == null) return null
        val studio = json.opt("studio")
        val text = when {
            studio is Boolean -> studio.toString()
            studio == null || studio === JSONObject.NULL -> "unknown"
            else -> studio.toString()
        }
        return StudioVerification(
            loginHost = json.optBooleanOr("loginHost", false),
            studio = text,
        )
    }

    /** 模型目录：站点清单或内置兜底，来源原样交出（界面不许冒充）。 */
    fun models(result: JSONObject): StudioModels {
        val out = ArrayList<StudioModel>()
        val array = result.optJSONArray("models")
        if (array != null) {
            for (i in 0 until array.length()) {
                // 没有 id 的条目不是可选模型：跳过它，但不跳过整份清单。
                val item = array.optJSONObject(i)
                val id = item?.optString("id", "").orEmpty()
                if (id.isNotEmpty()) {
                    out.add(
                        StudioModel(
                            id = id,
                            name = item.optString("name", id),
                            isDefault = item.optBooleanOr("isDefault", false),
                        ),
                    )
                }
            }
        }
        return StudioModels(
            models = out,
            source = result.optString("source", ""),
            note = result.optString("note", ""),
        )
    }
}
