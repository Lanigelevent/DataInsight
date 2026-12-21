package zcx.datainsight.platform

import java.io.ByteArrayOutputStream
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * 诊断包的成包件（批 CT-1-e）：引擎 `stepx/lib/diagnostics.js` 的
 * `capText` / `buildBundle` 的组装算法 / `makeZip` / `fileStamp` / 保留策略逐字搬进本机。
 *
 * 分工：**这一件只管「白名单 → 脱敏 → 截断 → zip → 回执」这条算法**，材料由调用方交进来。
 * 于是两路可以共用同一条算法、各交各的材料：
 *  - Node 那一路仍由引擎出口供（七条材料都在引擎手里）；
 *  - 进程内那一路交本机真有的五条（README / manifest / config / logcat 尾巴 / 运行日志），
 *    引擎独有的三条（health / calls / audit-tail）**逐条点名「这一路没有」**，
 *    不留空文件、不拿别的顶位（C-040：没有这份材料与这份材料是空的，是两件事）。
 *
 * 🔴 zip 容器是**逐字节同形**的（STORED-only、固定 DOS 时间/日期、同一张 CRC 表、同样的头布局），
 * 所以金标能连 zip 字节一起比；不是"能解开就算对"。
 */

/** 一条待打包的材料（名字 + 文本）。名字合法性由 [DiagnosticsBundle.makeZip] 把关。 */
data class RawEntry(val name: String, val text: String)

/** 打好的一条（名字 + 字节）。 */
data class BundleEntry(val name: String, val data: ByteArray)

/** 这一路没有的材料：点名 + 为什么没有。 */
data class MissingMaterial(val name: String, val why: String)

/** 脱敏器：默认那一枚是单例，`redacted` 由「实际用了哪一枚」决定，不写死。 */
fun interface DiagnosticsRedactor {
    fun apply(text: String, secrets: List<String>): String
}

/** 组装结果（引擎 `buildBundle` 的返回形状，zip 另算）。 */
data class BundleResult(
    val entries: List<BundleEntry>,
    val notes: List<String>,
    val secretsRedacted: Int,
    val redacted: Boolean,
    val truncated: Int,
)

/** 回执里的一条尺寸。 */
data class EntrySize(val name: String, val bytes: Int)

/** 交给界面的回执（键与引擎 `/diagnostics` 的 result 段逐字同形）。 */
data class DiagnosticsReceipt(
    val file: String,
    val name: String,
    val bytes: Int,
    val entries: List<EntrySize>,
    val notes: List<String>,
    val redacted: Boolean,
    val secretsRedacted: Int,
    val pruned: List<String>,
)

object DiagnosticsBundle {

    const val FORMAT = "datainsight-diagnostics/1"
    const val FILE_PREFIX = "DataInsight-diagnostics-"
    const val FILE_SUFFIX = ".zip"
    const val MAX_BUNDLES = 10
    const val MAX_ENTRY_BYTES = 256 * 1024
    const val MAX_TOTAL_BYTES = 1536 * 1024
    const val LOGCAT_TAIL_LINES = 300

    /** 默认脱敏器是单例：`redacted` 靠身份比，注入 identity 做正向对照时元信息必须如实说"没脱敏"。 */
    val DEFAULT_REDACTOR = DiagnosticsRedactor { text, secrets -> DiagnosticsRedaction.redactText(text, secrets) }

    private val STAMP: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

    /**
     * 单条文本的上限（**字节**，不是字符）；截断要写明，不把"少了一截"读成"本来就这么长"。
     * 与引擎同形：先按 UTF-8 取字节，超了才切，切完追加那一行说明。
     */
    fun capText(text: String?, maxBytes: Int = MAX_ENTRY_BYTES): CappedText {
        val buf = (text ?: "").toByteArray(Charsets.UTF_8)
        if (buf.size <= maxBytes) return CappedText(String(buf, Charsets.UTF_8), false)
        val head = String(buf.copyOfRange(0, maxBytes), Charsets.UTF_8)
        return CappedText("$head\n…（已截断：原文 ${buf.size} 字节，上限 $maxBytes 字节）", true)
    }

    /* JSONL 的截断说明不能当正文写进去，否则最后一行不再是 JSON；只保留完整行。 */
    private fun capJsonl(text: String, maxBytes: Int): CappedText {
        val buf = text.toByteArray(Charsets.UTF_8)
        if (buf.size <= maxBytes) return CappedText(text, false)
        val head = String(buf.copyOfRange(0, maxBytes), Charsets.UTF_8)
        val end = head.lastIndexOf('\n')
        return CappedText(if (end >= 0) head.substring(0, end + 1) else "", true)
    }

    data class CappedText(val text: String, val truncated: Boolean)

    /**
     * 组装：白名单 → 脱敏 → 截断（单条上限与整包余额取小）→ 条目字节。
     * 截断说明发生在 manifest 之后，所以随返回值交给调用方，**不回头重写 zip 里的 manifest**（引擎同口径）。
     */
    fun assemble(
        raw: List<RawEntry>,
        secrets: List<String>,
        priorNotes: List<String> = emptyList(),
        redactor: DiagnosticsRedactor = DEFAULT_REDACTOR,
    ): BundleResult {
        val notes = ArrayList(priorNotes)
        val entries = ArrayList<BundleEntry>()
        var total = 0
        var truncated = 0
        for (item in raw) {
            val safe = redactor.apply(item.text, secrets)
            val room = maxOf(0, minOf(MAX_ENTRY_BYTES, MAX_TOTAL_BYTES - total))
            val capped = if (item.name.endsWith(".jsonl")) capJsonl(safe, room) else capText(safe, room)
            if (capped.truncated) truncated += 1
            val data = capped.text.toByteArray(Charsets.UTF_8)
            entries.add(BundleEntry(item.name, data))
            total += data.size
        }
        if (truncated > 0) notes.add("有 $truncated 个条目超过体积上限，已截断并写明")
        return BundleResult(
            entries = entries,
            notes = notes.map { redactor.apply(it, secrets) },
            secretsRedacted = secrets.size,
            redacted = redactor === DEFAULT_REDACTOR,
            truncated = truncated,
        )
    }

    /** 文件名里的时刻（引擎 `fileStamp`：ISO 去掉 `-`/`:`，`T`→`-`，去掉 `Z`）。 */
    fun fileStamp(nowMs: Long): String =
        STAMP.format(Instant.ofEpochMilli(nowMs)).replace("-", "").replace(":", "").replace("T", "-").replace("Z", "")

    fun fileName(nowMs: Long): String = "$FILE_PREFIX${fileStamp(nowMs)}$FILE_SUFFIX"

    /**
     * 保留策略：同前缀同后缀的包按名字排序，超出 keep 的最旧那些删掉；
     * 删不掉就留着（尽力而为，不把导出带崩）。返回真删掉的名字。
     */
    fun pruneNames(existing: List<String>, keep: Int = MAX_BUNDLES): PrunePlan {
        val names = existing.filter { it.startsWith(FILE_PREFIX) && it.endsWith(FILE_SUFFIX) }.sorted()
        val removed = if (names.size > keep) names.subList(0, names.size - keep).toList() else emptyList()
        return PrunePlan(removed)
    }

    data class PrunePlan(val removed: List<String>)

    /* ------------------------------------------------------------------ zip */

    private val CRC_TABLE = IntArray(256).also { table ->
        for (n in 0 until 256) {
            var c = n
            repeat(8) { c = if (c and 1 != 0) 0xedb88320.toInt() xor (c ushr 1) else c ushr 1 }
            table[n] = c
        }
    }

    private fun crc32(data: ByteArray): Int {
        var c = -1
        for (b in data) c = CRC_TABLE[(c xor b.toInt()) and 0xff] xor (c ushr 8)
        return c xor -1
    }

    private const val DOS_TIME = 0x6000
    private const val DOS_DATE = 0x5a21

    private fun ByteArrayOutputStream.u16(value: Int) {
        write(value and 0xff)
        write((value ushr 8) and 0xff)
    }

    private fun ByteArrayOutputStream.u32(value: Int) {
        write(value and 0xff)
        write((value ushr 8) and 0xff)
        write((value ushr 16) and 0xff)
        write((value ushr 24) and 0xff)
    }

    /**
     * 最小 STORED-only zip 写器（与引擎 `makeZip` 逐字节同形：固定 DOS 时间、不压缩、无额外字段）。
     * 条目名非法就抛（空名 / 绝对路径 / `..` / 反斜杠）——路径穿越不许从这一层漏出去。
     */
    fun makeZip(entries: List<BundleEntry>): ByteArray {
        val out = ByteArrayOutputStream()
        data class Central(val name: ByteArray, val crc: Int, val size: Int, val offset: Int)
        val central = ArrayList<Central>()
        var offset = 0
        for (entry in entries) {
            val name = entry.name
            require(name.isNotEmpty() && !name.startsWith("/") && !name.contains("..") && !name.contains("\\")) {
                "非法条目名：$name"
            }
            val nameBuf = name.toByteArray(Charsets.UTF_8)
            val data = entry.data
            val crc = crc32(data)
            out.u32(0x04034b50)
            out.u16(20)
            out.u16(0)
            out.u16(0)
            out.u16(DOS_TIME)
            out.u16(DOS_DATE)
            out.u32(crc)
            out.u32(data.size)
            out.u32(data.size)
            out.u16(nameBuf.size)
            out.u16(0)
            out.write(nameBuf)
            out.write(data)
            central.add(Central(nameBuf, crc, data.size, offset))
            offset += 30 + nameBuf.size + data.size
        }
        val cdStart = offset
        for (e in central) {
            out.u32(0x02014b50)
            out.u16(20)
            out.u16(20)
            out.u16(0)
            out.u16(0)
            out.u16(DOS_TIME)
            out.u16(DOS_DATE)
            out.u32(e.crc)
            out.u32(e.size)
            out.u32(e.size)
            out.u16(e.name.size)
            // 引擎那 46 字节里 30..41 全是零：额外长度(2)/注释长度(2)/起始磁盘号(2)/内部属性(2)/外部属性(4)。
            out.u16(0)
            out.u16(0)
            out.u16(0)
            out.u16(0)
            out.u32(0)
            out.u32(e.offset)
            out.write(e.name)
            offset += 46 + e.name.size
        }
        out.u32(0x06054b50)
        out.u16(0)
        out.u16(0)
        out.u16(central.size)
        out.u16(central.size)
        out.u32(offset - cdStart)
        out.u32(cdStart)
        out.u16(0) // 注释长度（2 字节，不是 4）
        return out.toByteArray()
    }
}
