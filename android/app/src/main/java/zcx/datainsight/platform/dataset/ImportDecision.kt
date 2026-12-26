package zcx.datainsight.platform.dataset

import zcx.datainsight.platform.text.ProseSegments

/**
 * S5：文件导入的判定从 `AppViewModel` 抽出——判定链还是同一条（表格路优先 → 形状闸 → 正文路），
 * 只是现在能被 JVM 直接钉住；ViewModel 只剩"取字节 → decide → 落库 → 说回执"。
 *
 * 两条路的次序不许换：txt 里装 CSV 的既有行为由表格路保住（`ImportRoute` 的形状闸只在单列 +
 * 首行无分隔符时改判）。两条都失败时交回**表格路**的原因（那是用户下一步要改的东西）。
 */
/** T1c：用户在「按表格重导 / 按正文重导」里显式指定的形状（覆盖自动判定）。 */
enum class ReimportShape(val label: String) {
    TABLE("表格"),
    PROSE("正文"),
}

sealed interface ImportDecision {
    data class Table(val table: LocalTable) : ImportDecision

    data class Prose(
        val prose: ProseImport,
        val tableRefusal: String?,
        /** true = 表格路其实读得出（退化成单列），是按内容判据改判的；false = 表格路真的拒绝了。 */
        val reclassified: Boolean = false,
    ) : ImportDecision

    /**
     * T3-b：混合记录（表＋正文同一条记录）。只在 **docx** 上启用：正文路（跳过 `w:tbl`）与
     * 表格路同时读得出，说明这份文档本来就有两种内容——二选一会丢掉一半。
     * txt/md 不走这一支：它们"表格路成功"的那一族本来就是表格（单列再按形状闸改判），
     * 把全文再当正文存一份等于同一条记录两种权威。
     */
    data class Mixed(val table: LocalTable, val prose: ProseImport) : ImportDecision

    companion object {
        private val MATERIAL_EXT = setOf("pdf", "doc", "ppt", "pptx", "xlsx", "xlsm")

        fun decide(name: String, bytes: ByteArray): Result<ImportDecision> {
            if (LocalImportFormats.extensionOf(name) in MATERIAL_EXT) {
                return runCatching { LocalMaterialImport.parse(name, bytes) }.map { it.toDecision() }
            }
            val table = runCatching { LocalTableImport.parse(name, bytes, sheetNotes = true) }
            val ext = LocalImportFormats.extensionOf(name)
            val head = String(bytes.copyOfRange(0, minOf(bytes.size, 4096)), Charsets.UTF_8)
            val firstLine = head.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty()
            val cols = table.getOrNull()?.columns?.size ?: 0
            val proseFirst = ImportRoute.proseFirst(ext, cols, firstLine)
            val prose = if (proseFirst || table.isFailure) {
                runCatching { LocalTextImport.parse(name, bytes) }
            } else null
            /* T3-b：docx 双内容 ⇒ 混合。放在既有次序之前只抢 docx+表格成功这一格；
             * txt/md 的改判链（proseFirst）与"表格路失败"支逐字未动。 */
            val mixedProse = mixedProseOrNull(table, ext, name, bytes)
            return when {
                mixedProse != null && table.isSuccess -> table.map { ImportDecision.Mixed(it, mixedProse) }
                prose != null && prose.isSuccess -> {
                    val why = if (proseFirst) ImportRoute.reason(ext, cols) else table.exceptionOrNull()?.message
                    prose.map { ImportDecision.Prose(it, why, reclassified = proseFirst) }
                }
                table.isSuccess -> table.map { ImportDecision.Table(it) }
                else -> Result.failure(
                    table.exceptionOrNull() ?: prose?.exceptionOrNull() ?: IllegalStateException("文件解析失败"),
                )
            }
        }

        /**
         * T1c：拿**原件字节**按用户指定的形状重判（不拿已存文本重判——拼回的段落边界不是原件事实）。
         * 表格路只在解析器接受时成功；正文路跳过表格，只看正文。
         */
        fun force(name: String, bytes: ByteArray, shape: ReimportShape): Result<ImportDecision> {
            if (LocalImportFormats.extensionOf(name) in MATERIAL_EXT) {
                return runCatching { LocalMaterialImport.parse(name, bytes) }.map { material ->
                    when (shape) {
                        ReimportShape.TABLE -> material.table?.let { ImportDecision.Table(it) }
                            ?: throw IllegalArgumentException("这份材料没有可识别的结构化表格")
                        ReimportShape.PROSE -> material.prose?.let { ImportDecision.Prose(it, null, true) }
                            ?: throw IllegalArgumentException("这份材料没有可提取的正文")
                    }
                }
            }
            return when (shape) {
                ReimportShape.TABLE -> runCatching { LocalTableImport.parse(name, bytes, sheetNotes = true) }
                    .map { ImportDecision.Table(it) }
                ReimportShape.PROSE -> runCatching { LocalTextImport.parse(name, bytes) }
                    .map { ImportDecision.Prose(it, tableRefusal = null, reclassified = true) }
            }
        }

        /** T3-b：混合候选只在 docx 且表格路成功时探测（形状抽成函数，让 [decide] 的判定链保持可读）。 */
        private fun mixedProseOrNull(
            table: Result<LocalTable>,
            ext: String,
            name: String,
            bytes: ByteArray,
        ): ProseImport? = if (table.isSuccess && ext == "docx") {
            val prose = runCatching { LocalTextImport.parse(name, bytes) }.getOrNull()
            val images = DocxImages.referenced(bytes)
            prose?.takeIf { it.hasBodyParagraphs || images.entries.isNotEmpty() || images.unsupportedCount > 0 }
        } else {
            null
        }
    }
}

internal fun LocalMaterial.toDecision(): ImportDecision = when {
    table != null && prose != null -> ImportDecision.Mixed(table, prose)
    table != null -> ImportDecision.Table(table)
    prose != null -> ImportDecision.Prose(prose, tableRefusal = null, reclassified = false)
    else -> throw IllegalArgumentException("这份材料没有解析出表格或正文")
}

/**
 * S5：导入回执的措辞。两种来路各说各自的话——改判时表格路其实读得出（退化成单列），
 * 不能写成"表格路读不出"（那是另一种情形）。ViewModel 不再各自拼串，设备上量到的两句原话由 JVM 钉住。
 */
object ImportWording {
    fun table(name: String, table: LocalTable, metrics: DatasetMetrics = DatasetMetrics()): String = buildString {
        append("已导入《$name》：表格 ${metrics.tableCount.coerceAtLeast(1)} 张")
        if (metrics.imageCount > 0) append(" · 图片 ${metrics.imageCount} 张（OCR ${metrics.ocrImageCount} 张）")
        append("，格式 ${table.format}")
        if (table.notes.isNotEmpty()) {
            append("；${table.notes.size} 条提示：")
            append(table.notes.joinToString("；").take(300))
        }
    }

    fun prose(name: String, payload: ImportDecision.Prose, text: String, segmentCount: Int): String = buildString {
        append("已按正文导入《$name》：${text.length} 字 / $segmentCount 段")
        if (payload.reclassified) {
            append("（判为正文：${payload.tableRefusal?.take(120) ?: "未说明"}）")
        } else {
            append("（表格路读不出：${payload.tableRefusal?.take(120) ?: "未说明"}）")
        }
        append("；确定性分析可看，未接模型")
        if (payload.prose.notes.isNotEmpty()) append("；${payload.prose.notes.joinToString("；").take(200)}")
    }

    /** T3-b 混合回执：两种内容各说各的数，并写明"哪条链吃哪份材料"（不互相冒充）。 */
    fun mixed(
        name: String,
        table: LocalTable,
        prose: ProseImport,
        metrics: DatasetMetrics = DatasetMetrics(),
        enrichedText: String? = null,
    ): String = buildString {
        val content = enrichedText?.let { ProseSegments.content(it) } ?: prose.content
        val chars = content.totalChars
        append("已导入《$name》：文档含 ${metrics.tableCount.coerceAtLeast(1)} 张表格（格式 ${table.format}）")
        append(" ＋ 正文 $chars 字 / ${content.paragraphCount} 段（混合记录）")
        if (metrics.imageCount > 0) append("；图片 ${metrics.imageCount} 张（OCR ${metrics.ocrImageCount} 张）")
        append("；结构化统计与正文语义分析各按各的材料，统一进入报告链")
        if (table.notes.isNotEmpty()) append("；${table.notes.size} 条表格提示：${table.notes.joinToString("；").take(200)}")
    }
}
