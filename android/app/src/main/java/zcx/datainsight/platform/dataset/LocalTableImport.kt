package zcx.datainsight.platform.dataset

import com.stragent.core.csv.Csv
import com.stragent.core.csv.ParsedTable
import org.json.JSONTokener
import zcx.datainsight.vendor.stragent.ZipBudget
import zcx.datainsight.vendor.stragent.parseDocxTables
import zcx.datainsight.vendor.stragent.parseFlatOds
import zcx.datainsight.vendor.stragent.parseOdsFirst
import zcx.datainsight.vendor.stragent.parseXlsxBook
import zcx.datainsight.vendor.stragent.pickedOrThrow
import java.io.ByteArrayInputStream

/** 本机解析的一份表：格式标签、列名、表体、真实告警与解码名。 */
data class LocalTable(
    val format: String,
    val columns: List<String>,
    val rows: List<List<String>>,
    val notes: List<String> = emptyList(),
    val encoding: String? = null,
)

/**
 * 文件导入的本机分派（批 CT-0b）——引擎 `parseTableFile` 那棵判定树的逐档搬运。
 *
 * 换面之前解析住在引擎，应用只把相对路径递过去；CT-0a 把数据权威搬到沙箱后，这里是最后一处
 * "由引擎产数据"的入口，不拔掉它 CT-1 就没法退役运行面。分派**顺序**照引擎，因为顺序本身就是行为：
 *  1. 空文件与 25MB 上限先拒（后面每一步都假设字节可读）；
 *  2. `%PDF` 与 OLE 魔数（旧 xls / WPS .et）在扩展名之前判——改名成 .csv 的 PDF 也走这条路；
 *  3. zip 封装按**包内部件**认格式（xl/workbook.xml→xlsx、word/document.xml→docx、
 *     content.xml+META-INF→ods、ppt/→拒、Numbers→拒），扩展名不参与；
 *  4. fods / json / html / md 按扩展名；
 *  5. 其余先看 NUL（二进制冒充文本直接拒）、再让内容认一次 JSON / HTML（txt 里放表格是常见做法），
 *     然后才是分隔文本；不认识的一律给 `hintFor` 那句"支持哪些"。
 *
 * 三处不新写解析器：OOXML / ODF 那一族用 `vendor/stragent/` 的暂抄件（批 CM 抄、带来源 sha），
 * CSV / TSV 用上游 core 的 `Csv.parseDelimited`（引擎 `csv.ts` 的移植件），落盘仍经 `StrictDatasetCsv`。
 * 每一档对不对不由本文件自说：`LocalImportParityTest` 拿引擎冻结的基准逐格比。
 */
object LocalTableImport {

    const val MAX_FILE_BYTES = 25L * 1024 * 1024
    private const val MB = 1024 * 1024
    private val PDF_MAGIC = "%PDF".toByteArray(Charsets.ISO_8859_1)
    /** T3-b2b：docx 表计数用的锚（`<w:tbl>` 开标签出现几次就是几张表）。 */
    private val DOCX_TABLE_TAG = Regex("<w:tbl\\b")
    private val OLE_MAGIC = byteArrayOf(0xD0.toByte(), 0xCF.toByte(), 0x11.toByte(), 0xE0.toByte())
    private val HTML_HEAD = Regex("^<(!doctype|html|table)", RegexOption.IGNORE_CASE)
    private val HTML_TABLE = Regex("<table\\b", RegexOption.IGNORE_CASE)

    fun parse(fileName: String, bytes: ByteArray, sheetNotes: Boolean = false): LocalTable {
        require(bytes.isNotEmpty()) { "文件是空的（0 字节），没有可分析的数据" }
        require(bytes.size.toLong() <= MAX_FILE_BYTES) {
            "文件 ${Math.round(bytes.size.toDouble() / MB)} MB，超过 ${MAX_FILE_BYTES / MB} MB 上限，请先在原工具里截取需要的部分"
        }
        val ext = LocalImportFormats.extensionOf(fileName)
        require(!LocalImportFormats.startsWith(bytes, PDF_MAGIC)) { LocalImportFormats.hintFor("pdf") }
        require(!LocalImportFormats.startsWith(bytes, OLE_MAGIC)) {
            LocalImportFormats.hintFor(if (ext == "et") "et" else "xls")
        }
        if (LocalImportFormats.looksLikeZip(bytes)) return zipTable(bytes, ext, sheetNotes)
        return textTable(ext, bytes, sheetNotes)
    }

    /** zip 那一族按包内部件认格式；打不开时把原因接在引擎那句话后面。 */
    private fun zipTable(bytes: ByteArray, ext: String, sheetNotes: Boolean): LocalTable {
        val names = runCatching { LocalImportFormats.zipEntries(bytes) }
        require(names.isSuccess) {
            "这个文件像是 zip 包（Excel / Word / ODS 都这样封装），但打不开：${names.exceptionOrNull()?.message.orEmpty()}"
        }
        val found = names.getOrThrow()
        val stream = { ByteArrayInputStream(bytes) }
        return when {
            "xl/workbook.xml" in found -> {
                /* S4（T-IMPORT-UNCOVERED-1 ①）：多工作表不再静默只读第一张——按包内部件数如实说。
                 * S4-A：首表为空也是常见形状——引擎改读第一张"表头 + 至少一行"的表并留一句说明，
                 * 本机同一口径（挑选规则只住在 vendor 的 parseXlsxBook 一处，见差异账 empty-first 那条的关闭）。 */
                val book = parseXlsxBook(stream())
                val picked = book.pickedOrThrow()
                val notes = buildList {
                    /* 跳过空表那句是**事实说明**（引擎对同一份字节也这么说），不随 sheetNotes 开关收起来。 */
                    if (book.selected > 0) add("工作表「${book.sheets.first().name}」是空的，改读「${picked.name}」")
                    if (sheetNotes && book.sheets.size > 1) {
                        add("工作簿含 ${book.sheets.size} 张工作表；本机只导入第 ${book.selected + 1} 张（其余未导入）")
                    }
                }
                fromTable(picked.table, "xlsx", notes)
            }
            /* T3-b2b：docx 里可能有多张表，vendor 只交"最大的那一张"——其余不再静默丢弃，
             * 与 xlsx 多工作表同一口径：按包内部件如实点名（sheetNotes 开关同源）。 */
            "word/document.xml" in found -> {
                val notes = buildList {
                    if (sheetNotes) {
                        val total = docxTableCount(bytes)
                        if (total > 1) add("文档含 $total 张表格；结构化统计取最大的一张，其余表格文字保留在全文")
                    }
                }
                fromTable(parseDocxTables(stream(), ZipBudget.DEFAULT_MAX_BYTES), "docx", notes)
            }
            "content.xml" in found && "META-INF/manifest.xml" in found -> fromTable(parseOdsFirst(stream()), "ods")
            "ppt/presentation.xml" in found -> error(LocalImportFormats.hintFor("pptx"))
            "Index/Document.iwa" in found || ext == "numbers" -> error(LocalImportFormats.hintFor("numbers"))
            else -> error("这个 zip 包不是可识别的表格文件（既不是 xlsx / ods，也不是 docx）")
        }
    }

    /** fods 与四种文本格式按扩展名分派；其余交给 [byContent]。 */
    private fun textTable(ext: String, bytes: ByteArray, sheetNotes: Boolean): LocalTable {
        val decoded = LocalTextDecode.decode(bytes)
        if (ext == "fods") {
            val sheets = parseFlatOds(ByteArrayInputStream(decoded.text.toByteArray(Charsets.UTF_8))).map { it.table }
            require(sheets.isNotEmpty()) { "这份 fods 里没有工作表" }
            val notes = if (sheetNotes && sheets.size > 1) listOf("文件含 ${sheets.size} 张工作表；本机只导入第 1 张（其余未导入）") else emptyList()
            return fromTable(sheets.first(), "fods", notes)
        }
        return when {
            ext in LocalImportFormats.JSON_EXT -> shaped(LocalTextTables.json(decoded.text), decoded)
            ext in LocalImportFormats.HTML_EXT -> shaped(LocalTextTables.html(decoded.text), decoded)
            ext in LocalImportFormats.MD_EXT -> shaped(LocalTextTables.markdown(decoded.text), decoded)
            else -> byContent(ext, decoded)
        }
    }

    /** 扩展名不可信时只让内容认两次（开头像 JSON / 开头像 HTML 且有 `<table>`），不做第三种猜测。 */
    private fun byContent(ext: String, decoded: DecodedText): LocalTable {
        val body = decoded.text
        require(!body.substring(0, minOf(4096, body.length)).contains(Char(0))) { LocalImportFormats.hintFor(ext) }
        val trimmed = body.trim()
        require(trimmed.isNotEmpty()) { "文件里没有可解析的内容（空文件或只有空白字符）" }
        if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && looksLikeJson(trimmed)) {
            return shaped(LocalTextTables.json(trimmed, "按内容识别为 JSON（扩展名是 .$ext）"), decoded)
        }
        if (HTML_HEAD.containsMatchIn(trimmed) && HTML_TABLE.containsMatchIn(trimmed)) {
            return shaped(LocalTextTables.html(trimmed, "按内容识别为 HTML 表格（扩展名是 .$ext）"), decoded)
        }
        return delimited(ext, body, decoded)
    }

    /** 分隔文本那一族：格式标签跟着扩展名（引擎是 `ext || 'text'`，txt 就报 txt）。 */
    private fun delimited(ext: String, body: String, decoded: DecodedText): LocalTable {
        val legacy = ext in LocalImportFormats.TEXT_EXT || ext.isEmpty() || ext in LocalImportFormats.LEGACY_DELIMITED
        require(legacy) { LocalImportFormats.hintFor(ext) }
        val notes = mutableListOf<String>()
        if (decoded.encoding != "utf-8") notes.add("文件按 ${decoded.encoding} 解码（不是 UTF-8）")
        val parsed = runCatching { Csv.parseDelimited(body) }
        require(parsed.isSuccess) { "${parsed.exceptionOrNull()?.message.orEmpty()}。支持：${LocalImportFormats.supportedList()}" }
        val table = parsed.getOrThrow()
        val shaped = LocalTextSupport.finalizeTable(
            ext.ifBlank { "text" }, table.columns, table.rows, notes, table.totalRows,
        )
        // 分隔文本这一族的 encoding 是引擎**总是**带出去的字段（finalize 直接收 input.encoding），
        // 与 json/html/md 那三档"utf-8 就报 null"的 withEncoding 不是同一条口径。
        return LocalTable(shaped.format, shaped.columns, shaped.rows, shaped.notes, decoded.encoding)
    }

    /** 二进制那一族：表宽与列名去重由暂抄件自己收口（CM 的口径），这里补引擎解析器内部那一刀行上限。 */
    private fun fromTable(table: ParsedTable, format: String, notes: List<String> = emptyList()): LocalTable {
        val capped = ImportRowCap.cap(table.rows, table.totalRows, table.truncated)
        return LocalTable(format, table.columns, capped.first, notes + capped.second)
    }

    /** T3-b2b：数 docx 里 `<w:tbl>` 的个数（只读 document.xml，不解析表格内容）。打不开就给 0——点名是辅助说明，不拦导入。 */
    private fun docxTableCount(bytes: ByteArray): Int = runCatching {
        java.util.zip.ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            var count = 0
            var entry = zip.nextEntry
            while (entry != null) {
                if (entry.name == "word/document.xml") {
                    count = DOCX_TABLE_TAG.findAll(zip.readBytes().toString(Charsets.UTF_8)).count()
                    break
                }
                zip.closeEntry()
                entry = zip.nextEntry
            }
            count
        }
    }.getOrDefault(0)

    private fun shaped(table: TextTable, decoded: DecodedText): LocalTable =
        LocalTable(table.format, table.columns, table.rows, table.notes, nullableEncoding(decoded))

    /** 引擎 withEncoding：UTF-8 不往外报，只有别的解码名才带出去。 */
    private fun nullableEncoding(decoded: DecodedText): String? = if (decoded.encoding == "utf-8") null else decoded.encoding

    /**
     * 引擎的 canParseJson 是严格的 `JSON.parse`；org.json 的 JSONTokener 更宽松
     * （无引号键这类坏 JSON 这里也会认）。这条差异记在 D7 的 T-IMPORT-JSON-TOKENIZER-LENIENT，
     * 不在这里悄悄放宽成"认不出就当 CSV"。
     */
    private fun looksLikeJson(text: String): Boolean = runCatching { JSONTokener(text).nextValue() }.isSuccess
}
