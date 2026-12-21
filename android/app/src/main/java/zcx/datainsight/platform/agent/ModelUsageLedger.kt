package zcx.datainsight.platform.agent

import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import org.json.JSONObject

/**
 * 进程内模型回合的用量台账写侧（D5-T-425）。
 *
 * 一行一回合，schema 与引擎侧同形（at/day/channel/provider/model/ok/code/tokens/ms/ttft）；
 * 设备判据按 `at` 在窗口内数行（`readUsageLedger` 只认这个键）。三条纪律与引擎一致：
 * ① 报了才写数字，没报留 null；② 失败也落账（ok=false + code），不把失败演成没发生；
 * ③ 末行半截由读者按"读不到"处理，写侧不做修补。
 */
object ModelUsageLedger {
    private val DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd")

    /** 起止与首字等待（毫秒）；首字没测到就留 null。 */
    data class Times(val startedAt: Long, val finishedAt: Long, val ttft: Long? = null)

    /** 一回合的账；没报的令牌/原因码就是 null，不补值。 */
    data class UsageRow(
        val model: String,
        val ok: Boolean,
        val code: String?,
        val tokens: Int?,
        val times: Times,
    )

    fun append(
        dir: File,
        row: UsageRow,
        channel: String = "studio",
        provider: String = "studio.stepx.com",
    ): Boolean = runCatching {
        check(dir.isDirectory || dir.mkdirs()) { "用量目录不可用" }
        val day = Instant.ofEpochMilli(row.times.finishedAt).atZone(ZoneId.systemDefault()).format(DAY)
        val json = JSONObject()
            .put("at", row.times.finishedAt)
            .put("day", day)
            .put("channel", channel)
            .put("provider", provider)
            .put("model", row.model)
            .put("ok", row.ok)
            .put("code", row.code ?: JSONObject.NULL)
            .put("tokens", row.tokens ?: JSONObject.NULL)
            .put("ms", (row.times.finishedAt - row.times.startedAt).coerceAtLeast(0))
            .put("ttft", row.times.ttft ?: JSONObject.NULL)
        File(dir, "model-usage-$day.jsonl").appendText(json.toString() + "\n", Charsets.UTF_8)
        true
    }.getOrDefault(false)

    /** 窗口内行数；目录读不出交 null（读不出不等于零）。半截行按读不到记，不冒充一笔账。 */
    fun countBetween(dir: File, fromMs: Long, toMs: Long): Int? {
        val files = dir.listFiles { f -> f.isFile && f.name.startsWith("model-usage-") && f.name.endsWith(".jsonl") }
            ?: return null
        var count = 0
        for (file in files) {
            file.forEachLine { line ->
                if (line.isBlank()) return@forEachLine
                val at = runCatching { JSONObject(line).optLong("at", -1L) }.getOrDefault(-1L)
                if (at in fromMs..toMs) count++
            }
        }
        return count
    }
}
