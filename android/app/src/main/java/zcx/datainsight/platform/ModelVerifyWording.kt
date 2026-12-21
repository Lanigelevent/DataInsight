package zcx.datainsight.platform

/**
 * 自证回执的**来历**：这句结论是谁交出来的。
 *
 * 为什么要有这个参数（D7 `T-398` / D5 `T-400` 的收尾半步）：接入自证今天有两个供给方——
 * Node 那一路交引擎 `/model_verify`，进程内那一路交 `ModelVerifyLocal` + `ModelVerifyCore`（本机算）。
 * 而话术表里那几句"没说清 / 没说 / 没给原因 / 未回报"本来是在**指认谁没说**：
 * 引擎退役之后还写「未知（引擎未回报）」，机器里就没有引擎了 ⇒ 那不是旧文案，是一句假归因
 * （`C-045`：结论里"归因"那半句必须由观测值算出来）。
 *
 * 默认值是 `ENGINE`，所以 Node 那一路的每一句**逐字不变**——旧断言、旧锚点名单、旧变异
 * 全部原样有效；改的只有进程内那一路的调用点。
 */
enum class WordingSource(val noun: String) {
    ENGINE("引擎"),
    LOCAL("本机件"),
}

/**
 * 接入自证结论的话术表（批 M-6）——**三态各有一句，界面只照着说**。
 *
 * 为什么不写在界面里：`SettingsScreen` 里自己 `when` 一遍，就会出现"单测钉的那三态"与
 * "用户看到的那三句"分叉（同族先例：写作审计话术抽进 `AuditWording`，**D5-T-166**）。
 * 抽在这里，JVM 单测钉的就是屏上那一行。
 *
 * 三条口径：
 *   1) **`failed` 与 `unverified` 是两句不同的话**：「没过」是模型的结论，
 *      「没能验」是这一轮自证自己的状态（通道没开、没有试调用那一步）。
 *      合成一句会让用户去查一个不存在的服务商故障（**C-040**）。
 *   2) **没数就不说数**：`ms` 缺失不写「0ms」，计数缺失写「引擎没说」而不是「0 个」。
 *   3) **认不出的状态如实承认**：将来引擎新增第四态，这里落「引擎没说清」，
 *      不会被兜底成任何一种结论（`Unknown` 的存在就是为了这个分支）。
 *   4) （本轮新增）**指认"谁没说"必须跟着供给方走**：同一句话在两路里指的对象不同，
 *      来历由 `WordingSource` 给，不在界面里再拼一次，也不靠调用方自己改字符串。
 */
internal object ModelVerifyWording {

    /** 逐候选那一行：左半是"档名 · 模型"，右半是结论——交给 `KeyValueList` 的就是这两半。 */
    fun candidateLine(candidate: ModelVerifyCandidate, source: WordingSource = WordingSource.ENGINE): Pair<String, String> {
        val model = candidate.model.ifBlank { "—" }
        val role = candidate.role.ifBlank { "候选" }
        return "$role · $model" to stateLabel(candidate, source)
    }

    /** 结论那一小句。三态 + Unknown，各自独立成句。 */
    fun stateLabel(candidate: ModelVerifyCandidate, source: WordingSource = WordingSource.ENGINE): String =
        when (candidate.state) {
            ModelVerifyState.Passed -> {
                val ms = candidate.ms
                if (ms != null && ms >= 0) "通了（${ms}ms）" else "通了"
            }
            ModelVerifyState.Failed -> withReason("没过", candidate.reason)
            ModelVerifyState.Unverified -> withReason("没能验", candidate.reason)
            // Unknown 那一格永远是"谁没说清"：认不出的结论不许被兜底成任何一种（口径 3）。
            ModelVerifyState.Unknown -> withReason("${source.noun}没说清", candidate.reason)
        }

    /** 目录那一格：`none` 必须说成"不提供清单端点"，不许写成"没有模型"。 */
    fun listedLabel(listed: String, listedReason: String, source: WordingSource = WordingSource.ENGINE): String =
        when (listed) {
            "live" -> "已列出"
            "none" -> "服务商不提供清单端点（这不等于没有模型）"
            "failed" -> listedReason.ifBlank { "模型目录没列出来（不等于服务商不可用）" }
            else -> "${source.noun}没说"
        }

    /** 通道那一格：`rule` 不是"失败"，是"这一轮压根没有模型通道"。 */
    fun channelLabel(channel: String, source: WordingSource = WordingSource.ENGINE): String = when (channel) {
        "real" -> "真模型通道"
        "studio" -> "Step Studio 通道"
        "rule" -> "不使用 AI 模型（没有模型通道在位）"
        else -> if (channel.isBlank()) "${source.noun}没说" else channel
    }

    /** 落选那一行（"没试的档"也要看得见，静默少一档就是这一层要防的）。 */
    fun skippedLine(skipped: ModelVerifySkipped, source: WordingSource = WordingSource.ENGINE): Pair<String, String> =
        "没试：${skipped.role.ifBlank { "—" }}" to skipped.reason.ifBlank { "${source.noun}没给原因" }

    /** 缺哪格说哪格：计数为 null 时不许折成 0（M3-C-079）。 */
    fun countLabel(value: Int?, one: String, source: WordingSource = WordingSource.ENGINE): String =
        value?.toString() ?: "未知（${source.noun}未回报）$one"

    private fun withReason(head: String, reason: String): String =
        if (reason.isBlank()) head else "$head：$reason"
}
