package zcx.datainsight.platform.dataset

import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import java.io.ByteArrayInputStream
import org.apache.poi.hslf.extractor.QuickButCruddyTextExtractor
import org.apache.poi.hwpf.extractor.WordExtractor
import zcx.datainsight.platform.text.ProseSegments
import zcx.datainsight.vendor.stragent.pickedOrThrow

/** 一份原始材料统一解析后的形状：结构化表格与正文可以同时存在。 */
data class LocalMaterial(
    val table: LocalTable?,
    val prose: ProseImport?,
    val notes: List<String> = emptyList(),
)

/**
 * 多格式原始材料入口。既有表格/正文解析器仍是权威；这里只负责把 PDF、PPT、旧版 Office
 * 接进同一形状，并把 XLSX 多工作表里非主表投影成正文，避免内容被静默丢掉。
 */
object LocalMaterialImport {
    fun parse(name: String, bytes: ByteArray): LocalMaterial {
        val ext = LocalImportFormats.extensionOf(name)
        return when (ext) {
            "pdf" -> pdf(bytes)
            "doc" -> doc(bytes)
            "ppt" -> ppt(bytes)
            "pptx" -> pptx(bytes)
            "xlsx", "xlsm" -> xlsx(bytes)
            else -> legacy(name, bytes)
        }
    }

    private fun pdf(bytes: ByteArray): LocalMaterial {
        val text = PDDocument.load(bytes).use { document ->
            PDFTextStripper().apply { sortByPosition = true }.getText(document)
        }
        return proseOnly("pdf", text, "PDF 按文字层提取；扫描件若没有文字层需要先做 OCR")
    }

    private fun doc(bytes: ByteArray): LocalMaterial {
        val text = WordExtractor(ByteArrayInputStream(bytes)).use { it.text }
        return proseOnly("doc", text, "旧版 Word 提取正文与表格文字；结构化统计以可识别表格为限")
    }

    private fun ppt(bytes: ByteArray): LocalMaterial {
        val extractor = QuickButCruddyTextExtractor(ByteArrayInputStream(bytes))
        val text = try { extractor.textAsString } finally { extractor.close() }
        return proseOnly("ppt", text, "旧版 PowerPoint 按幻灯片文字提取")
    }

    private fun pptx(bytes: ByteArray): LocalMaterial {
        val slides = LocalMaterialZip.text(bytes) { entry ->
            entry.name.startsWith("ppt/slides/slide") && entry.name.endsWith(".xml")
        }
        val prose = slides.joinToString("\n\n") { it.second }
        val tables = slides.mapNotNull { (entry, _) -> tableOf(entry, bytes) }
        val table = tables.maxByOrNull { it.rows.size }
        val notes = buildList {
            if (tables.size > 1) add("幻灯片含 ${tables.size} 张表格；主表取行数最多的一张，其余表格文字保留在正文中")
            add("PPTX 按幻灯片顺序提取文字与表格")
        }
        return LocalMaterial(table, proseImport("pptx", prose, notes), notes)
    }

    private fun xlsx(bytes: ByteArray): LocalMaterial {
        val book = zcx.datainsight.vendor.stragent.parseXlsxBook(ByteArrayInputStream(bytes))
        val picked = book.pickedOrThrow()
        val extra = book.sheets.filterIndexed { index, _ -> index != book.selected }.mapNotNull { sheet ->
            val csv = StrictDatasetCsv.encode(sheet.table.columns, sheet.table.rows)
            "## 工作表：${sheet.name}\n\n$csv"
        }
        val notes = buildList {
            if (book.selected > 0) add("工作表「${book.sheets.first().name}」是空的，改读「${picked.name}」")
            if (book.sheets.size > 1) add("工作簿含 ${book.sheets.size} 张工作表；主表取「${picked.name}」，其余工作表投影进正文")
        }
        val capped = ImportRowCap.cap(picked.table.rows, picked.table.totalRows, picked.table.truncated)
        val table = LocalTable("xlsx", picked.table.columns, capped.first, notes + capped.second)
        val prose = if (extra.isEmpty()) null else ProseImport("xlsx", ProseSegments.content(extra.joinToString("\n\n")), notes)
        return LocalMaterial(table, prose, notes)
    }

    private fun legacy(name: String, bytes: ByteArray): LocalMaterial {
        val decision = ImportDecision.decide(name, bytes).getOrThrow()
        return when (decision) {
            is ImportDecision.Table -> LocalMaterial(decision.table, null)
            is ImportDecision.Prose -> LocalMaterial(null, decision.prose)
            is ImportDecision.Mixed -> LocalMaterial(decision.table, decision.prose)
        }
    }

    private fun proseOnly(format: String, text: String, note: String): LocalMaterial {
        val notes = listOf(note)
        return LocalMaterial(null, proseImport(format, text, notes), notes)
    }

    private fun proseImport(format: String, text: String, notes: List<String>): ProseImport {
        require(text.isNotBlank()) { "这份 $format 没有提取到可分析的正文或表格文字" }
        return ProseImport(format, ProseSegments.content(text.trim()), notes)
    }

    private fun tableOf(entry: String, bytes: ByteArray): LocalTable? {
        val rows = LocalMaterialZip.entry(bytes, entry)?.let(LocalMaterialZip::tableRows).orEmpty()
        if (rows.size < 2) return null
        val header = rows.first()
        val body = rows.drop(1)
        val notes = mutableListOf<String>()
        val table = LocalTextSupport.finalizeTable("pptx", header, body, notes, rows.size - 1)
        return LocalTable(table.format, table.columns, table.rows, table.notes)
    }


}
