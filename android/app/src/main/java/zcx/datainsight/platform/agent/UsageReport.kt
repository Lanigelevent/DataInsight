package zcx.datainsight.platform.agent

import java.io.File
import java.math.BigDecimal
import java.math.BigInteger
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import org.json.JSONObject

data class UsageEntry(
    val at: Long,
    val channel: String,
    val provider: String,
    val model: String,
    val ok: Boolean,
    val code: String?,
    val tokens: Int?,
    val ms: Long,
    val ttft: Long?,
)

data class UsageTotals(
    val calls: Int,
    val ok: Int,
    val failed: Int,
    val tokens: Long,
    val tokensUnreported: Int,
    val totalMs: Long,
    val ttftReported: Int,
    val totalTtftMs: Long,
)

data class UsageModelSummary(
    val model: String,
    val channel: String,
    val calls: Int,
    val ok: Int,
    val failed: Int,
    val tokens: Long,
    val tokensUnreported: Int,
    val totalMs: Long,
)

data class UsageDaySummary(val day: String, val calls: Int, val tokens: Long)

data class UsageSummary(
    val periodDays: Int,
    val fromDay: String,
    val toDay: String,
    val totals: UsageTotals,
    val models: List<UsageModelSummary>,
    val days: List<UsageDaySummary>,
)

/** 本机模型用量台账的只读报表（纯层）：读 JSONL → 按窗口过滤 → 汇总；不联网、不判模型质量。 */
object UsageReport {
    private val DAY = DateTimeFormatter.ISO_LOCAL_DATE

    /** 窗口起点：本地日历日对齐，含今天共 [days] 天（7 天 = 今天与之前 6 个自然日）。 */
    fun windowStart(nowMs: Long, days: Int, zone: ZoneId = ZoneId.systemDefault()): Long {
        val safeDays = days.coerceAtLeast(1)
        val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
        return today.minusDays((safeDays - 1).toLong()).atStartOfDay(zone).toInstant().toEpochMilli()
    }

    /** 读取窗口内所有可解析行；目录不存在 / 读不出返回 null（不等于零）。半截行跳过。 */
    fun read(dir: File, fromMs: Long, toMs: Long): List<UsageEntry>? {
        val files = dir.listFiles { f -> f.isFile && f.name.startsWith("model-usage-") && f.name.endsWith(".jsonl") }
            ?: return null
        val out = ArrayList<UsageEntry>()
        for (file in files) {
            val lines = runCatching { file.readLines(Charsets.UTF_8) }.getOrNull().orEmpty()
            lines.asSequence()
                .filter { it.isNotBlank() }
                .mapNotNull { runCatching { parse(it) }.getOrNull() }
                .filter { it.at in fromMs..toMs }
                .forEach { out += it }
        }
        return out.sortedBy { it.at }
    }

    private fun parse(line: String): UsageEntry? {
        val json = JSONObject(line)
        val at = json.optLong("at", -1L)
        if (at < 0) return null
        val tokens = nonNegativeInt(json.opt("tokens"))
        val ttft = nonNegativeLong(json.opt("ttft"))
        val code = if (json.isNull("code")) null else json.optString("code").takeIf { it.isNotEmpty() }
        // 显式 null 不继承 optString 的运行时差异（有的实现给 ""，有的给 "null"）。
        val channel = if (json.isNull("channel")) "" else json.optString("channel")
        val provider = if (json.isNull("provider")) "" else json.optString("provider")
        val model = (if (json.isNull("model")) "" else json.optString("model")).ifBlank { "未标注" }
        return UsageEntry(
            at = at,
            channel = channel,
            provider = provider,
            model = model,
            ok = json.optBoolean("ok", false),
            code = code,
            tokens = tokens,
            ms = nonNegativeLong(json.opt("ms")) ?: 0L,
            ttft = ttft,
        )
    }

    /** 非负整数字段：字符串/负数/小数/溢出都按未上报处理，不截断成另一个数。 */
    private fun nonNegativeInt(value: Any?): Int? =
        nonNegativeLong(value)?.takeIf { it <= Int.MAX_VALUE }?.toInt()

    private fun nonNegativeLong(value: Any?): Long? {
        val number = value as? Number ?: return null
        if (number is Byte) return number.toLong().takeIf { it >= 0 }
        if (number is Short) return number.toLong().takeIf { it >= 0 }
        if (number is Int) return number.toLong().takeIf { it >= 0 }
        if (number is Long) return number.takeIf { it >= 0 }
        if (number is BigInteger) {
            if (number.signum() < 0 || number.bitLength() > 63) return null
            return number.toLong()
        }
        if (number is BigDecimal) {
            return runCatching { number.longValueExact() }.getOrNull()?.takeIf { it >= 0 }
        }
        val double = number.toDouble()
        if (!double.isFinite() || double < 0) return null
        if (double > Long.MAX_VALUE.toDouble() || double != kotlin.math.floor(double)) return null
        return double.toLong()
    }

    fun summarize(
        entries: List<UsageEntry>,
        periodDays: Int,
        fromMs: Long,
        toMs: Long,
        zone: ZoneId = ZoneId.systemDefault(),
    ): UsageSummary {
        val safeDays = periodDays.coerceAtLeast(1)
        val startDate = Instant.ofEpochMilli(fromMs).atZone(zone).toLocalDate()
        val endDate = Instant.ofEpochMilli(toMs).atZone(zone).toLocalDate()
        return UsageSummary(
            periodDays = safeDays,
            fromDay = DAY.format(startDate),
            toDay = DAY.format(endDate),
            totals = totalsOf(entries),
            models = modelsOf(entries),
            days = daysOf(entries, startDate, endDate, zone),
        )
    }

    private fun totalsOf(entries: List<UsageEntry>): UsageTotals {
        var ok = 0
        var failed = 0
        var tokens = 0L
        var unreported = 0
        var totalMs = 0L
        var ttftReported = 0
        var totalTtft = 0L
        for (entry in entries) {
            if (entry.ok) ok++ else failed++
            if (entry.tokens == null) unreported++ else tokens += entry.tokens
            totalMs += entry.ms
            entry.ttft?.let { ttftReported++; totalTtft += it }
        }
        return UsageTotals(entries.size, ok, failed, tokens, unreported, totalMs, ttftReported, totalTtft)
    }

    private fun modelsOf(entries: List<UsageEntry>): List<UsageModelSummary> {
        val byKey = LinkedHashMap<Pair<String, String>, UsageModelSummary>()
        for (entry in entries) {
            val key = entry.model to entry.channel
            val prev = byKey[key]
            byKey[key] = if (prev == null) {
                UsageModelSummary(
                    entry.model, entry.channel, 1,
                    ok = if (entry.ok) 1 else 0,
                    failed = if (entry.ok) 0 else 1,
                    tokens = entry.tokens?.toLong() ?: 0L,
                    tokensUnreported = if (entry.tokens == null) 1 else 0,
                    totalMs = entry.ms,
                )
            } else {
                prev.copy(
                    calls = prev.calls + 1,
                    ok = prev.ok + if (entry.ok) 1 else 0,
                    failed = prev.failed + if (entry.ok) 0 else 1,
                    tokens = prev.tokens + (entry.tokens?.toLong() ?: 0L),
                    tokensUnreported = prev.tokensUnreported + if (entry.tokens == null) 1 else 0,
                    totalMs = prev.totalMs + entry.ms,
                )
            }
        }
        return byKey.values.sortedWith(
            compareByDescending<UsageModelSummary> { it.calls }.thenByDescending { it.tokens }.thenBy { it.model },
        )
    }

    private fun daysOf(
        entries: List<UsageEntry>,
        startDate: LocalDate,
        endDate: LocalDate,
        zone: ZoneId,
    ): List<UsageDaySummary> {
        val dayCalls = HashMap<String, Int>()
        val dayTokens = HashMap<String, Long>()
        for (entry in entries) {
            val day = Instant.ofEpochMilli(entry.at).atZone(zone).toLocalDate().toString()
            dayCalls[day] = (dayCalls[day] ?: 0) + 1
            dayTokens[day] = (dayTokens[day] ?: 0L) + (entry.tokens?.toLong() ?: 0L)
        }
        val days = ArrayList<UsageDaySummary>()
        var day = startDate
        while (!day.isAfter(endDate) && days.size < 400) {
            val label = day.toString()
            days += UsageDaySummary(label, dayCalls[label] ?: 0, dayTokens[label] ?: 0L)
            day = day.plusDays(1)
        }
        return days
    }
}
