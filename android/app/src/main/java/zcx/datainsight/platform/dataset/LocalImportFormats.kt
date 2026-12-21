package zcx.datainsight.platform.dataset

import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream

/**
 * 导入格式的名册与拒答话术（批 CT-0b）。
 *
 * 这一份是引擎 `stepx/lib/table-formats.js` 顶部三张表（INPUT_FORMATS / DEFERRED_INPUTS /
 * 四组扩展名）的逐字搬运：扩展名集合决定路由，拒答句子决定用户下一步做什么。
 * 少一档或换一句话，用户看到的就是"这个文件打不开"而不是"请另存为 .xlsx"。
 *
 * 逐字对不对由 `LocalImportParityTest` 拿引擎冻结的基准判（含 5 份**故意走到拒答**的夹具）。
 */
internal object LocalImportFormats {

    val TEXT_EXT = setOf("csv", "tsv", "txt")
    val JSON_EXT = setOf("json")
    val HTML_EXT = setOf("html", "htm")
    val MD_EXT = setOf("md", "markdown")

    /** 引擎按文本分隔处理、但格式标签仍用扩展名的那一族历史扩展名。 */
    val LEGACY_DELIMITED = setOf("slk", "prn", "dbf", "dif")

    /** INPUT_FORMATS 的 ext 字段，逐字（支持清单就来自这一列）。 */
    val INPUT_EXT = listOf(
        "csv / tsv / txt", "json", "xlsx / xlsm", "ods / fods", "docx / doc", "pdf", "pptx / ppt", "html / htm", "md / markdown",
    )

    /** DEFERRED_INPUTS：ext（可含 ` / ` 并列）、原因、动作。 */
    val DEFERRED = listOf(
        Triple("xls", "旧版 Excel 的二进制格式（BIFF8）", "请在 Excel / WPS 里「另存为」.xlsx 后再导入"),
        Triple("et", "WPS 专有的 .et 格式", "请在 WPS 里「另存为」.xlsx 后再导入"),
        Triple("numbers", "Apple Numbers 的包格式", "请导出为 .xlsx 或 .csv 后再导入"),
    )

    /** 引擎 extensionOf：去掉目录、取最后一个点之后、小写；没有点或点在最前面给空串。 */
    fun extensionOf(fileName: String): String {
        val base = fileName.split('/', '\\').lastOrNull().orEmpty()
        val at = base.lastIndexOf('.')
        return if (at > 0) base.substring(at + 1).lowercase() else ""
    }

    /** 支持清单：表格与正文材料共用同一份入口，不再把 PDF/PPT 说成暂不支持。 */
    fun supportedList(): String = INPUT_EXT.joinToString("、")

    /** 引擎 hintFor：命中延后名单给"原因 + 动作"，否则给"暂不支持 .ext + 支持清单"。 */
    fun hintFor(ext: String): String {
        val hit = DEFERRED.firstOrNull { triple -> triple.first.split(" / ").contains(ext) }
        if (hit != null) return "${hit.second}，暂不支持。${hit.third}"
        return "暂不支持 .${ext.ifBlank { "未知" }} 格式。支持：${supportedList()}"
    }

    /** 字节前缀比对（PDF 的 `%PDF` 与旧 Office 的 OLE 魔数都用它）。 */
    fun startsWith(bytes: ByteArray, prefix: ByteArray): Boolean {
        if (bytes.size < prefix.size) return false
        return prefix.indices.all { bytes[it] == prefix[it] }
    }

    /** 引擎 looksLikeZip：PK 加 03/05/07 那三种本地文件头（空 zip 与分卷也算）。 */
    fun looksLikeZip(bytes: ByteArray): Boolean = bytes.size >= 4 &&
        bytes[0] == 0x50.toByte() && bytes[1] == 0x4B.toByte() &&
        (bytes[2] == 3.toByte() || bytes[2] == 5.toByte() || bytes[2] == 7.toByte())

    /**
     * 只数条目名，不读内容：引擎按包内部件认格式（xlsx / docx / ods / pptx / Numbers），
     * 扩展名在这一档完全不参与。打不开时把异常抛给调用方，由它拼上引擎那句"像是 zip 但打不开"。
     */
    fun zipEntries(bytes: ByteArray): Set<String> {
        val names = mutableSetOf<String>()
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                names.add(entry.name)
                zip.closeEntry()
            }
        }
        return names
    }
}
