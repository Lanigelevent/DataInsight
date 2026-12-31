package zcx.datainsight.platform.dataset

import com.stragent.core.csv.Csv
import com.stragent.core.csv.ParsedTable
import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.datasetFromParsed
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.math.BigDecimal
import java.nio.ByteBuffer
import java.nio.channels.Channels
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.FileTime
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import zcx.datainsight.platform.text.ProseSegments

/** rows 是实际保有行数；sourceRows 未知时为 null，不把遗留样本冒充完整源数据。 */
data class DatasetEntry(
    val id: String,
    val name: String,
    val importedAt: Long,
    val rows: Int,
    val columns: Int,
    val sourceRows: Int? = rows,
    val preserved: Boolean = false,
    val scope: String = "完整数据",
    /** T1b：正文记录的字数；0 = 表格记录（既有形态零变化）。界面据此分流，不靠"0 行"猜。 */
    val proseChars: Int = 0,
    /** 源文件结构计数：表数 / 图片数 / 交给 OCR 的图片数；旧记录全 0（界面回退旧口径）。 */
    val metrics: DatasetMetrics = DatasetMetrics(),
)

data class DatasetProblem(val file: String, val reason: String)

/** 兼容原清单消费方式，同时把坏文件的问题带出沙箱。 */
class DatasetListing(private val entries: List<DatasetEntry>, val problems: List<DatasetProblem>) : AbstractList<DatasetEntry>() {
    override val size: Int get() = entries.size
    override fun get(index: Int): DatasetEntry = entries[index]
}

class DatasetCorruptionException(id: String, cause: Exception) :
    IllegalStateException("数据集 $id 损坏，原件保留未动：${cause.message}", cause)

sealed class ImportResult {
    data class Ok(val entry: DatasetEntry, val evicted: List<String>, val problems: List<DatasetProblem> = emptyList()) : ImportResult()
    data class Rejected(val reason: String) : ImportResult()
}

/** 每份数据一个带 schema 的事务 JSON；旧草稿 csv/meta 仅作升级来源，坏件从不参与自动淘汰。 */
/* T3-b：importMixed 让本类函数数到 11（detekt 阈 11）；三档导入（表/正文/混合）共库同事务
 * 是这一层的设计，不为计数把一种导入拆到第二套权威里去——豁免并留理由。 */
@Suppress("TooManyFunctions")
class DatasetSandbox(
    dir: File,
    private val max: Int = MAX,
    mover: (Path, Path) -> Unit = AtomicDatasetFiles::replace,
) {
    internal val store = DatasetRecordStore(SandboxPaths(dir), mover)
    internal val lock = SandboxLocks.forDirectory(store.paths.root)

    init { require(max > 0) { "数据集容量必须大于 0" } }

    fun list(): DatasetListing = synchronized(lock) { store.list() }

    fun contains(id: String): Boolean = synchronized(lock) { store.read(id) != null }

    internal fun contentDigest(id: String): String? = synchronized(lock) {
        val record = store.read(id) ?: return@synchronized null
        /* T3-b：混合记录的指纹要覆盖两半——只看正文会让"同正文、不同表"撞成同一枚。 */
        if (record.prose != null && record.rawCSV.isNotBlank()) {
            DatasetHashes.sha(mixedSalt(record.prose, record.rawCSV))
        } else {
            DatasetHashes.sha(record.prose ?: record.rawCSV)
        }
    }

    /** T1b：取整条记录（含正文）。internal——只给同模块的阅读页用，不对外扩 API 面。 */
    internal fun storedRecord(id: String): StoredDataset? = synchronized(lock) { store.read(id) }

    fun load(id: String): Dataset? = synchronized(lock) {
        val record = store.read(id) ?: return@synchronized null
        Files.setLastModifiedTime(store.paths.dataset(id, ".json"), FileTime.fromMillis(System.currentTimeMillis()))
        datasetFromParsed(record.entry.name, record.entry.importedAt, record.table).copy(
            sourceRows = record.entry.sourceRows ?: record.table.rows.size,
            truncated = record.partial,
        )
    }

    fun import(
        name: String,
        csvText: String,
        now: Long,
        keepId: String? = null,
        metrics: DatasetMetrics = DatasetMetrics(),
    ): ImportResult = synchronized(lock) {
        try {
            if (keepId != null) require(isId(keepId)) { "非法数据集编号：$keepId（必须为 ds_ + 12 位小写十六进制）" }
            require(now >= 0) { "importedAt 不得为负" }
            val id = keepId ?: newId(name, csvText, now)
            val table = StrictDatasetCsv.parse(csvText)
            SandboxImport.commit(store, max, StoredDataset.local(id, name, now, csvText, table, metrics))
        } catch (e: IllegalArgumentException) {
            ImportResult.Rejected(e.message ?: "数据集导入失败，原件未覆盖")
        } catch (e: java.io.IOException) {
            ImportResult.Rejected(e.message ?: "数据集导入失败，原件未覆盖")
        } catch (e: org.json.JSONException) {
            ImportResult.Rejected(e.message ?: "数据集导入失败，原件未覆盖")
        }
    }

    fun remove(id: String): Boolean = synchronized(lock) { store.remove(id) }

    /**
     * T1b：正文入库。与表格导入**同一条事务路**（容量、淘汰、原子写、失败不覆盖原件），
     * 只是记录形状是"纯文本"（上游 T-096：表格部分空表）。不另建第二套数据权威。
     */
    fun importProse(
        name: String,
        proseText: String,
        now: Long,
        keepId: String? = null,
        metrics: DatasetMetrics = DatasetMetrics(),
    ): ImportResult = synchronized(lock) {
        try {
            if (keepId != null) require(isId(keepId)) { "非法数据集编号：$keepId（必须为 ds_ + 12 位小写十六进制）" }
            require(now >= 0) { "importedAt 不得为负" }
            require(proseText.isNotBlank()) { "正文是空的，没有可分析的内容" }
            val id = keepId ?: newId(name, proseText, now)
            SandboxImport.commit(store, max, StoredDataset.prose(id, name, now, proseText, metrics))
        } catch (e: IllegalArgumentException) {
            ImportResult.Rejected(e.message ?: "正文导入失败，原件未覆盖")
        } catch (e: java.io.IOException) {
            ImportResult.Rejected(e.message ?: "正文导入失败，原件未覆盖")
        } catch (e: org.json.JSONException) {
            ImportResult.Rejected(e.message ?: "正文导入失败，原件未覆盖")
        }
    }

    /**
     * T3-b：混合入库（表＋正文同一条记录）。与表格/正文**同一条事务路**（容量、淘汰、原子写），
     * 记录形状 = 表格半（rawCSV/rows/columns）＋ 正文半（prose/proseChars）＋ `mixed` 标记。
     * 编号仍由内容决定：盐 = 表格 CSV ＋ 分隔符 ＋ 正文（同表同文回到同一编号；改任一半就是新编号）。
     */
    fun importMixed(
        name: String,
        proseText: String,
        csvText: String,
        now: Long,
        metrics: DatasetMetrics = DatasetMetrics(),
    ): ImportResult = synchronized(lock) {
        try {
            require(now >= 0) { "importedAt 不得为负" }
            require(proseText.isNotBlank()) { "正文是空的，混合记录没有可总结的部分" }
            require(csvText.isNotBlank()) { "表格部分是空的，混合记录没有可统计的部分" }
            val table = StrictDatasetCsv.parse(csvText)
            require(table.rows.isNotEmpty()) { "表格部分没有数据行（只有表头），不建混合记录" }
            val id = newId(name, mixedSalt(proseText, csvText), now)
            SandboxImport.commit(store, max, StoredDataset.mixed(id, name, now, csvText, table, proseText, metrics))
        } catch (e: IllegalArgumentException) {
            ImportResult.Rejected(e.message ?: "混合导入失败，原件未覆盖")
        } catch (e: java.io.IOException) {
            ImportResult.Rejected(e.message ?: "混合导入失败，原件未覆盖")
        } catch (e: org.json.JSONException) {
            ImportResult.Rejected(e.message ?: "混合导入失败，原件未覆盖")
        }
    }

    /**
     * T1c：把导入的原件字节留在这条记录旁边（`ds_<id>.source` + `.source.name`）。
     * 保留期到用户删这份记录/清库为止（用户 2026-12-05 拍板：不做自动过期）；写失败只回 false，
     * 不把一次导入成功改判成失败——原件缺失的后果是"这份记录不能重导"，会由 [hasSource] 说清。
     */
    fun attachSource(id: String, name: String, bytes: ByteArray): Boolean = synchronized(lock) {
        runCatching {
            require(isId(id)) { "非法数据集编号" }
            require(bytes.isNotEmpty()) { "原件是空的" }
            store.writeSource(id, name, bytes)
            true
        }.getOrDefault(false)
    }

    fun hasSource(id: String): Boolean = synchronized(lock) {
        isId(id) && runCatching { store.hasSource(id) }.getOrDefault(false)
    }

    /** 只读原件字节：旧记录展示表格/图片计数时补读一次，不改盘上记录。 */
    fun sourceBytes(id: String): ByteArray? = synchronized(lock) {
        if (!isId(id)) null else runCatching { store.readSource(id) }.getOrNull()
    }

    /**
     * T1c：按用户指定的形状、拿**原件字节**重判并原地替换这条记录（编号不变，报告历史保留）。
     * 原件没有/读不出时如实拒绝；解析失败只动这条记录的旧内容（不覆盖原件）。
     */
    fun reimport(id: String, shape: ReimportShape): ImportResult = synchronized(lock) {
        try {
            require(isId(id)) { "非法数据集编号：$id" }
            val record = store.read(id) ?: return@synchronized ImportResult.Rejected("这份记录不存在（可能已被删除）")
            val bytes = store.readSource(id)
                ?: return@synchronized ImportResult.Rejected("这份记录没有保留原件（旧记录或导入时未留），不能重导")
            val name = store.readSourceName(id) ?: record.entry.name
            val reimportMetrics = reimportMetrics(name, bytes, shape, record.entry.metrics)
            ImportDecision.force(name, bytes, shape).fold(
                onSuccess = { payload ->
                    when (payload) {
                        is ImportDecision.Table -> import(
                            name,
                            StrictDatasetCsv.encode(payload.table.columns, payload.table.rows),
                            record.entry.importedAt,
                            keepId = id,
                            metrics = reimportMetrics,
                        )
                        is ImportDecision.Prose -> importProse(
                            name,
                            payload.prose.content.segments.joinToString("\n\n") { it.text },
                            record.entry.importedAt,
                            keepId = id,
                            metrics = reimportMetrics,
                        )
                        is ImportDecision.Mixed -> ImportResult.Rejected("原件同时含表格与正文：请选「按表格」或「按正文」")
                    }
                },
                onFailure = { ImportResult.Rejected("原件按${shape.label}解析失败：${it.message ?: "解析器拒绝"}") },
            )
        } catch (e: Exception) {
            ImportResult.Rejected(e.message ?: "重导失败，原件未覆盖")
        }
    }

    /**
     * 登记一枚引擎临时副本编号（批 CT-0a）：迁移据此把它排除在权威之外。
     * 读改写都在锁里；写失败不抛——登记不上的后果是"下次启动可能把它搬进来"，
     * 那比让一次分析当场失败轻，但调用方要知道登记没成（返回 false）。
     */
    fun markEngineTemp(id: String): Boolean = synchronized(lock) {
        if (!isId(id)) return false
        val current = JSONObject(store.readControl(NodeDatasetMigration.TEMP_IDS) ?: """{"ids":[]}""")
        val array = current.optJSONArray("ids") ?: JSONArray()
        val known = (0 until array.length()).map { array.opt(it) }
        if (id in known) return true
        runCatching {
            store.writeControl(NodeDatasetMigration.TEMP_IDS, JSONObject().put("ids", JSONArray(known + id)).toString())
        }.isSuccess
    }

    /**
     * 来源标注（批 CT-0a）：迁移件从保全的原件 JSON 里读 `source.format / source.file`；
     * 沙箱原生导入按**源文件名扩展名**说格式（docx/xlsx/csv…），无扩展名或未知扩展名才回退 csv
     * （粘贴表格收的就是 CSV 文本）。正文记录没有"源表格格式"可言，格式留空。
     * `proseChars` 与阅读页/回执同尺：内容是分段字数和（不含段间分隔符）。
     * 用 [DatasetRecordStore.read] 而不是 [load]：盘点不该改"最近使用"记账（与引擎清单同纪律）。
     */
    /**
     * 容量与根目录的**本机出处**（D5 `T-398`：设置页那两句原来只念引擎 `/health.storage.max` / `dataDir`，
     * 于是引擎整轮起不来时「存储」这张卡写"未知"，而份数与目录本机本来就数得出、说得出）。
     */
    val capacity: Int get() = max
    val directoryPath: String get() = store.paths.root.toString()

    fun sourceOf(id: String): DatasetSource? = synchronized(lock) {
        val record = store.read(id) ?: return@synchronized null
        /* T1b：正文记录没有"源表格格式"可言。原来一律回 csv，会把正文标成 CSV（设备上真读到过）。
         * 不知道就不标：格式留空，卡片只说字数与"正文"，不猜一个格式出来。
         * T3-b：混合记录**有**表格半 ⇒ 不在这里短路，按下面的来源逻辑说话。 */
        if (record.prose != null && record.rawCSV.isBlank()) return@synchronized DatasetSource("", "")
        val origin = record.origin
        if (origin != null) return@synchronized migratedSource(origin)
        DatasetSource(nativeSourceFormat(record.entry.name), "")
    }

    /** 重导按原件重新点数表/图；重导正文不重跑 OCR，ocrImageCount 如实归零。 */
    private fun reimportMetrics(name: String, bytes: ByteArray, shape: ReimportShape, old: DatasetMetrics): DatasetMetrics {
        if (!name.endsWith(".docx", ignoreCase = true)) {
            return DatasetMetrics(tableCount = if (shape == ReimportShape.TABLE) 1 else 0, imageCount = 0, ocrImageCount = 0)
        }
        val stats = DocxDocument.counts(bytes)
        return DatasetMetrics(
            tableCount = stats.tableCount,
            imageCount = stats.imageCount,
            ocrImageCount = if (shape == ReimportShape.PROSE) 0 else old.ocrImageCount,
        )
    }

    private fun migratedSource(origin: JSONObject): DatasetSource {
        val raw = JSONObject(origin.optString("rawJSON"))
        val source = raw.optJSONObject("source")
        return DatasetSource(source?.optString("format").orEmpty(), source?.optString("file").orEmpty())
    }

    /* 原生导入的源格式取文件名扩展名；未知/无扩展名（粘贴表格）回退 csv。 */
    private fun nativeSourceFormat(name: String): String {
        val ext = LocalImportFormats.extensionOf(name)
        return if (ext in NATIVE_SOURCE_FORMATS) ext else "csv"
    }

    companion object {
        const val MAX = 20
        private val ID = Regex("^ds_[0-9a-f]{12}$")

        fun isId(id: String): Boolean = ID.matches(id)

        internal fun newId(name: String, text: String, now: Long): String =
            "ds_" + DatasetHashes.sha("$name\u0000$now\u0000$text").take(12)

        internal fun metaJson(e: DatasetEntry): String = JSONObject()
            .put("id", e.id).put("name", e.name).put("importedAt", e.importedAt)
            .put("rows", e.rows).put("columns", e.columns).toString()
    }
}

internal fun DatasetSandbox.hasAnyFile(id: String): Boolean = synchronized(lock) {
    listOf(".json", ".csv", ".meta.json", ".source", ".source.name").any { Files.exists(store.paths.dataset(id, it)) }
}

internal object SandboxLocks {
    private val locks = ConcurrentHashMap<Path, Any>()
    fun forDirectory(path: Path): Any = locks.computeIfAbsent(path) { Any() }
}

/** 拒绝包括父目录在内的符号链接/重解析路径；每次使用重新核实，目录失败不能伪装空库。 */
internal class SandboxPaths(dir: File, create: Boolean = true) {
    val root: Path = dir.absoluteFile.toPath().normalize()

    init {
        verifyRoot()
        if (create) Files.createDirectories(root)
        require(Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) { "数据集目录不存在或不是目录：$root" }
        verifyRoot()
    }

    fun verifyRoot() {
        var part: Path? = root
        while (part != null) {
            require(!Files.isSymbolicLink(part)) { "拒绝符号链接路径：$part" }
            if (Files.exists(part, LinkOption.NOFOLLOW_LINKS)) {
                require(part.toRealPath().toFile() == part.toFile().canonicalFile) { "拒绝重解析路径：$part" }
            }
            part = part.parent
        }
        require(root.toFile().canonicalFile == root.toFile().absoluteFile) { "拒绝重解析目录路径：$root" }
    }

    fun file(name: String): Path {
        verifyRoot()
        require(Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) { "数据集目录不可用：$root" }
        require(name.isNotEmpty() && name == File(name).name && '/' !in name && '\\' !in name) { "非法沙箱文件名：$name" }
        val path = root.resolve(name)
        require(!Files.isSymbolicLink(path)) { "拒绝符号链接文件：$name" }
        require(path.toFile().canonicalFile.parentFile == root.toFile().canonicalFile) { "路径逃出沙箱：$name" }
        if (Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
            require(Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) { "不是普通文件：$name" }
        }
        return path
    }

    fun dataset(id: String, suffix: String): Path {
        require(DatasetSandbox.isId(id)) { "非法数据集编号：$id（必须为 ds_ + 12 位小写十六进制）" }
        require(suffix in listOf(".json", ".csv", ".meta.json", ".source", ".source.name")) { "非法数据集文件后缀" }
        return file(id + suffix)
    }

    fun names(): List<String> {
        verifyRoot()
        return Files.newDirectoryStream(root).use { paths -> paths.map { it.fileName.toString() }.sorted() }
    }
}

internal object AtomicDatasetFiles {
    fun replace(from: Path, to: Path) {
        Files.move(from, to, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    fun read(path: Path): String = Files.newByteChannel(path, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS).use { channel ->
        Channels.newReader(channel, Charsets.UTF_8.newDecoder(), -1).use { it.readText() }
    }

    private fun writeTemporary(path: Path, text: String) {
        val bytes = ByteBuffer.wrap(text.toByteArray(Charsets.UTF_8))
        Files.newByteChannel(path, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS).use { channel ->
            while (bytes.hasRemaining()) channel.write(bytes)
        }
    }

    private fun writeTemporaryBytes(path: Path, bytes: ByteArray) {
        val buffer = ByteBuffer.wrap(bytes)
        Files.newByteChannel(path, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS).use { channel ->
            while (buffer.hasRemaining()) channel.write(buffer)
        }
    }

    /** T1c：原件的字节写（docx/xlsx 不是文本，不能走 [write] 的 UTF-8 通道）。 */
    fun writeBytes(paths: SandboxPaths, name: String, bytes: ByteArray, mover: (Path, Path) -> Unit) {
        val target = paths.file(name)
        val temporary = Files.createTempFile(paths.root, ".dataset-", ".tmp")
        try {
            paths.file(temporary.fileName.toString())
            writeTemporaryBytes(temporary, bytes)
            paths.file(temporary.fileName.toString())
            paths.file(name)
            mover(temporary, target)
        } finally {
            Files.deleteIfExists(temporary)
        }
    }

    fun write(paths: SandboxPaths, name: String, text: String, mover: (Path, Path) -> Unit) {
        val target = paths.file(name)
        val temporary = Files.createTempFile(paths.root, ".dataset-", ".tmp")
        try {
            paths.file(temporary.fileName.toString())
            writeTemporary(temporary, text)
            paths.file(temporary.fileName.toString())
            paths.file(name)
            mover(temporary, target)
        } finally {
            // 失败只清理本次唯一临时文件，绝不删除旧目标，也不回退到非原子覆盖。
            Files.deleteIfExists(temporary)
        }
    }
}

internal object DatasetHashes {
    fun sha(text: String): String = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}

internal object DatasetJson {
    fun string(o: JSONObject, key: String): String = o.get(key).let {
        require(it is String) { "$key 必须为字符串" }
        it
    }

    fun number(o: JSONObject, key: String): Long = o.get(key).let {
        require(it is Number) { "$key 必须为整数" }
        val value = BigDecimal(it.toString()).longValueExact()
        require(value >= 0) { "$key 不得为负" }
        value
    }

    fun count(o: JSONObject, key: String): Int {
        val value = number(o, key)
        require(value <= Int.MAX_VALUE) { "$key 超出可表示行列范围" }
        return value.toInt()
    }

    fun flag(o: JSONObject, key: String, default: Boolean = false): Boolean {
        if (!o.has(key)) return default
        val value = o.get(key)
        require(value is Boolean) { "$key 必须为布尔值" }
        return value
    }

    fun array(o: JSONObject, key: String): JSONArray = o.get(key).let {
        require(it is JSONArray) { "$key 必须为 JSONArray" }
        it
    }

    fun objectValue(o: JSONObject, key: String): JSONObject = o.get(key).let {
        require(it is JSONObject) { "$key 必须为 JSONObject" }
        it
    }
}

/** 在 core 容错补列/裁列之前检查原始行宽；最终的类型推断与数据解析仍全部使用 core。 */
internal object StrictDatasetCsv {
    fun parse(text: String): ParsedTable {
        val table = Csv.parseDelimitedFull(text)
        val lines = CsvShapeScanner.lines(text.removePrefix("\uFEFF"))
        val cells = lines.map { CsvShapeScanner.cells(it, table.delimiter) }
        require(cells.first().map { it.trim() } == table.columns) { "表头空名或重复列名被改写，往返不一致" }
        require(table.rows.isNotEmpty()) { "只有表头、没有数据行" }
        cells.drop(1).forEachIndexed { index, row ->
            require(row.size == table.columns.size) {
                "数据行 ${index + 1} 有 ${row.size} 格，columns 有 ${table.columns.size} 列；拒绝补齐或截掉单元格"
            }
            require(row.map { it.trim() } != table.columns) { "数据行 ${index + 1} 是重复 CSV 表头，拒绝改动统计口径" }
        }
        require(cells.size - 1 == table.rows.size) { "CSV 行数往返不一致" }
        return table
    }

    fun encode(columns: List<String>, rows: List<List<String>>): String = buildString {
        append(columns.joinToString(",", transform = ::quote)).append('\n')
        rows.forEach { append(it.joinToString(",", transform = ::quote)).append('\n') }
    }

    private fun quote(s: String): String = if (s.any { it in ",\"\n\r\t;|" }) "\"${s.replace("\"", "\"\"")}\"" else s
}

/** 逐字符游标：引号段内 `""` 是转义。lines 与 cells 共用这一份转义判定，不各写一遍。 */
private class CsvCursor(val text: String) {
    val out = mutableListOf<String>()
    val current = StringBuilder()
    var quoted = false
    var index = 0

    val done: Boolean get() = index >= text.length
    fun ch(): Char = text[index]
    fun bump() { index++ }
    fun escapedQuote(): Boolean = ch() == '"' && text.getOrNull(index + 1) == '"'
}

internal object CsvShapeScanner {
    private const val DELIMITERS = ",\t;|"

    fun lines(text: String): List<String> {
        val c = CsvCursor(text)
        while (!c.done) {
            if (c.quoted) quotedLineChar(c) else freeLineChar(c)
            c.bump()
        }
        require(!c.quoted) { "CSV 引号未闭合，拒绝丢失尾部数据" }
        c.out += c.current.toString()
        return c.out.filter { it.isNotBlank() }
    }

    fun cells(line: String, delimiter: Char): List<String> {
        val c = CsvCursor(line)
        while (!c.done) {
            if (c.quoted) quotedCellChar(c) else freeCellChar(c, delimiter)
            c.bump()
        }
        require(!c.quoted) { "CSV 单元格引号未闭合" }
        c.out += c.current.toString()
        return c.out
    }

    /** lines 留原文：转义的两格引号都保留。 */
    private fun quotedLineChar(c: CsvCursor) {
        val ch = c.ch()
        c.current.append(ch)
        when {
            ch != '"' -> Unit
            c.escapedQuote() -> { c.current.append('"'); c.bump() }
            else -> c.quoted = false
        }
    }

    private fun freeLineChar(c: CsvCursor) {
        val ch = c.ch()
        when {
            ch == '"' && (c.current.isEmpty() || c.current.last() in DELIMITERS) -> {
                c.quoted = true
                c.current.append(ch)
            }
            ch == '\n' || ch == '\r' -> {
                if (ch == '\r' && c.text.getOrNull(c.index + 1) == '\n') c.bump()
                c.out += c.current.toString()
                c.current.clear()
            }
            else -> c.current.append(ch)
        }
    }

    /** cells 解值：转义的两格引号只留一格。 */
    private fun quotedCellChar(c: CsvCursor) {
        val ch = c.ch()
        when {
            ch != '"' -> c.current.append(ch)
            c.escapedQuote() -> { c.current.append('"'); c.bump() }
            else -> c.quoted = false
        }
    }

    private fun freeCellChar(c: CsvCursor, delimiter: Char) {
        when {
            c.ch() == '"' && c.current.isEmpty() -> c.quoted = true
            c.ch() == delimiter -> { c.out += c.current.toString(); c.current.clear() }
            else -> c.current.append(c.ch())
        }
    }
}

internal data class StoredDataset(    val entry: DatasetEntry,
    val rawCSV: String,
    val table: ParsedTable,
    val partial: Boolean = false,
    val origin: JSONObject? = null,
    /** T1b：正文记录的原文（null = 表格记录）。与表格同库同事务，不另建第二套数据权威。 */
    val prose: String? = null,
) {
    companion object {
        @Suppress("LongParameterList")
        fun local(
            id: String,
            name: String,
            at: Long,
            csv: String,
            parsed: ParsedTable,
            metrics: DatasetMetrics = DatasetMetrics(),
        ): StoredDataset =
            StoredDataset(DatasetEntry(id, name, at, parsed.rows.size, parsed.columns.size, metrics = metrics), csv, parsed)

        /** 正文记录：表格部分为空表（上游 T-096 的"纯文本"形状），字数进 entry 供界面分流。 */
        fun prose(
            id: String,
            name: String,
            at: Long,
            text: String,
            metrics: DatasetMetrics = DatasetMetrics(),
        ): StoredDataset {
            val empty = ParsedTable(emptyList(), emptyList(), emptyList(), ',')
            val entry = DatasetEntry(id, name, at, 0, 0, sourceRows = 0, proseChars = text.length, metrics = metrics)
            return StoredDataset(entry, "", empty, prose = text)
        }

        /** T3-b 混合记录：表格半与正文半同在（entry 同时带行/列数与字数，界面据此认"混合"）。 */
        /* LongParameterList：形状由存储键面决定（entry 四格 + csv + parsed + 正文），少一格就得从
         * parsed 反推 csv 原文——那会丢掉"原件文本"这一权威，故豁免而不是拆参。 */
        @Suppress("LongParameterList")
        fun mixed(
            id: String,
            name: String,
            at: Long,
            csv: String,
            parsed: ParsedTable,
            text: String,
            metrics: DatasetMetrics = DatasetMetrics(),
        ): StoredDataset {
            val entry = DatasetEntry(
                id, name, at, parsed.rows.size, parsed.columns.size,
                proseChars = text.length, metrics = metrics,
            )
            return StoredDataset(entry, csv, parsed, prose = text)
        }
    }
}

/** T3-b：混合记录的编号盐——两半都参与（同正文不同表 = 不同编号）。分隔符用 NUL，正文/CSV 里不会有。 */
internal fun mixedSalt(prose: String, csv: String): String = prose + "\u0000" + csv

/** 原生导入可展示的源格式（按文件名扩展名）；其余/无扩展名（粘贴表格）回退 csv。 */
private val NATIVE_SOURCE_FORMATS: Set<String> =
    LocalImportFormats.TEXT_EXT + LocalImportFormats.JSON_EXT + LocalImportFormats.HTML_EXT +
        LocalImportFormats.MD_EXT + LocalImportFormats.LEGACY_DELIMITED +
        setOf("xlsx", "xlsm", "ods", "fods", "docx", "doc", "pdf", "pptx", "ppt")

internal object DatasetRecordCodec {
    const val SCHEMA = 1

    fun encode(r: StoredDataset): String {
        val o = JSONObject()
            .put("schema", SCHEMA).put("id", r.entry.id).put("name", r.entry.name).put("importedAt", r.entry.importedAt)
            .put("rawCSV", r.rawCSV).put("storedRows", r.entry.rows).put("sourceRows", r.entry.sourceRows ?: JSONObject.NULL)
            .put("columns", JSONArray(r.table.columns)).put("preserved", r.entry.preserved)
            .put("partial", r.partial).put("scope", r.entry.scope).put("origin", r.origin ?: JSONObject.NULL)
        /* 只有正文记录才写 prose 键：表格记录的字节与既有形态逐字一致（旧件与基准都不受扰动）。 */
        if (r.prose != null) o.put("prose", r.prose).put("proseChars", r.entry.proseChars)
        /* T3-b：混合记录多一个显式标记（旧件没有这个键，形状与字节都不受影响）。 */
        if (r.prose != null && r.rawCSV.isNotBlank()) o.put("mixed", true)
        /* 结构计数只在有值时落键：旧件的字节形状不被扰动。 */
        if (r.entry.metrics.tableCount > 0) o.put("tableCount", r.entry.metrics.tableCount)
        if (r.entry.metrics.imageCount > 0) o.put("imageCount", r.entry.metrics.imageCount)
        if (r.entry.metrics.ocrImageCount > 0) o.put("ocrImageCount", r.entry.metrics.ocrImageCount)
        return o.toString()
    }

    fun decode(id: String, text: String): StoredDataset {
        val o = JSONObject(text.removePrefix("\uFEFF"))
        require(DatasetJson.count(o, "schema") == SCHEMA) { "不支持的数据集 schema" }
        require(DatasetJson.string(o, "id") == id) { "元数据 id 与文件名不一致" }
        if (o.has("prose")) {
            return if (o.optBoolean("mixed", false)) decodeMixed(id, o) else decodeProse(id, o)
        }
        val raw = DatasetJson.string(o, "rawCSV")
        val parsed = StrictDatasetCsv.parse(raw)
        val columns = NodeDatasetRows.columns(DatasetJson.array(o, "columns"))
        require(columns == parsed.columns) { "元数据 columns 与原文不一致" }
        require(DatasetJson.count(o, "storedRows") == parsed.rows.size) { "元数据行数与原文不一致" }
        val sourceRows = if (o.get("sourceRows") == JSONObject.NULL) null else DatasetJson.count(o, "sourceRows")
        require(o.has("partial") && o.has("preserved")) { "事务记录缺少 partial/preserved 元数据" }
        val partial = DatasetJson.flag(o, "partial")
        require(sourceRows == null || sourceRows >= parsed.rows.size) { "sourceRows 少于保有行数" }
        require(partial || sourceRows == parsed.rows.size) { "来源范围不是全量却未标注 partial" }
        val origin = if (o.get("origin") == JSONObject.NULL) null else DatasetJson.objectValue(o, "origin")
        if (origin != null) validateOrigin(id, origin)
        val entry = DatasetEntry(
            id, DatasetJson.string(o, "name"), DatasetJson.number(o, "importedAt"), parsed.rows.size, columns.size,
            sourceRows, DatasetJson.flag(o, "preserved"), DatasetJson.string(o, "scope"), metrics = metricsOf(o),
        )
        require(entry.preserved == (origin != null)) { "迁移保全标注与原件/receipt 不一致，拒绝自动淘汰" }
        return StoredDataset(entry, raw, parsed, partial, origin)
    }

    /**
     * 正文记录的解码：表格部分必须是空表，字数必须与正文现算一致（不信元数据自报）。
     * 其余事务纪律（partial/preserved 在场、保全标注与原件一致）与表格记录同口径。
     */
    private fun decodeProse(id: String, o: JSONObject): StoredDataset {
        val prose = DatasetJson.string(o, "prose")
        require(prose.isNotBlank()) { "文本记录的正文是空的：不是空库就是坏件" }
        require(DatasetJson.count(o, "storedRows") == 0) { "文本记录不该有表格行" }
        require(DatasetJson.array(o, "columns").length() == 0) { "文本记录不该有表格列" }
        require(o.has("partial") && o.has("preserved")) { "事务记录缺少 partial/preserved 元数据" }
        val partial = DatasetJson.flag(o, "partial")
        val preserved = DatasetJson.flag(o, "preserved")
        val origin = if (o.get("origin") == JSONObject.NULL) null else DatasetJson.objectValue(o, "origin")
        if (origin != null) validateOrigin(id, origin)
        require(preserved == (origin != null)) { "迁移保全标注与原件/receipt 不一致，拒绝自动淘汰" }
        val chars = DatasetJson.count(o, "proseChars")
        require(chars == prose.length) { "文本记录的字数与正文不一致（元数据 $chars / 现算 ${prose.length}）" }
        /* 卡片/摘要用内容字数（与阅读页/回执同尺）；存储字段仍按原文长度校验（上面的 require）。 */
        val displayChars = ProseSegments.content(prose).totalChars
        val entry = DatasetEntry(
            id, DatasetJson.string(o, "name"), DatasetJson.number(o, "importedAt"), 0, 0,
            sourceRows = 0, preserved = preserved, scope = DatasetJson.string(o, "scope"), proseChars = displayChars,
            metrics = metricsOf(o),
        )
        val empty = ParsedTable(emptyList(), emptyList(), emptyList(), ',')
        return StoredDataset(entry, "", empty, partial, origin, prose)
    }

    /**
     * T3-b 混合记录的解码：表格半与正文半**各自**按既有纪律对账（行的形状与纯表格同口径，
     * 字数与纯正文同口径），任一半年对不上就是坏件——不许把"半份记录"读成完整。
     */
    private fun decodeMixed(id: String, o: JSONObject): StoredDataset {
        val prose = DatasetJson.string(o, "prose")
        require(prose.isNotBlank()) { "混合记录的正文是空的：不是空库就是坏件" }
        val raw = DatasetJson.string(o, "rawCSV")
        require(raw.isNotBlank()) { "混合记录的表格部分是空的" }
        val parsed = StrictDatasetCsv.parse(raw)
        require(parsed.rows.isNotEmpty()) { "混合记录的表格部分没有数据行" }
        val columns = NodeDatasetRows.columns(DatasetJson.array(o, "columns"))
        require(columns == parsed.columns) { "元数据 columns 与原文不一致" }
        require(DatasetJson.count(o, "storedRows") == parsed.rows.size) { "元数据行数与原文不一致" }
        val sourceRows = if (o.get("sourceRows") == JSONObject.NULL) null else DatasetJson.count(o, "sourceRows")
        require(o.has("partial") && o.has("preserved")) { "事务记录缺少 partial/preserved 元数据" }
        val partial = DatasetJson.flag(o, "partial")
        require(sourceRows == null || sourceRows >= parsed.rows.size) { "sourceRows 少于保有行数" }
        require(partial || sourceRows == parsed.rows.size) { "来源范围不是全量却未标注 partial" }
        val preserved = DatasetJson.flag(o, "preserved")
        val origin = if (o.get("origin") == JSONObject.NULL) null else DatasetJson.objectValue(o, "origin")
        if (origin != null) validateOrigin(id, origin)
        require(preserved == (origin != null)) { "迁移保全标注与原件/receipt 不一致，拒绝自动淘汰" }
        val chars = DatasetJson.count(o, "proseChars")
        require(chars == prose.length) { "混合记录的字数与正文不一致（元数据 $chars / 现算 ${prose.length}）" }
        val displayChars = ProseSegments.content(prose).totalChars
        val entry = DatasetEntry(
            id, DatasetJson.string(o, "name"), DatasetJson.number(o, "importedAt"), parsed.rows.size, columns.size,
            sourceRows ?: parsed.rows.size, preserved, DatasetJson.string(o, "scope"), proseChars = displayChars,
            metrics = metricsOf(o),
        )
        return StoredDataset(entry, raw, parsed, partial, origin, prose)
    }

    /** 旧记录缺这些键时返回全 0；出现就必须合法且 OCR 张数不超过图片总数。 */
    private fun metricsOf(o: JSONObject): DatasetMetrics {
        fun optCount(key: String): Int = if (o.has(key)) DatasetJson.count(o, key) else 0
        val metrics = DatasetMetrics(
            tableCount = optCount("tableCount"),
            imageCount = optCount("imageCount"),
            ocrImageCount = optCount("ocrImageCount"),
        )
        require(metrics.isValid()) { "结构计数不合法" }
        return metrics
    }

    fun legacy(id: String, csv: String, metadata: String): StoredDataset {
        val o = JSONObject(metadata.removePrefix("\uFEFF"))
        require(DatasetJson.string(o, "id") == id) { "旧元数据 id 与文件名不一致" }
        val parsed = StrictDatasetCsv.parse(csv)
        require(DatasetJson.count(o, "rows") == parsed.rows.size) { "旧元数据行数不一致，可能是 csv/meta 混版" }
        require(DatasetJson.count(o, "columns") == parsed.columns.size) { "旧元数据列数不一致，可能是 csv/meta 混版" }
        return StoredDataset.local(id, DatasetJson.string(o, "name"), DatasetJson.number(o, "importedAt"), csv, parsed)
    }

    private fun validateOrigin(id: String, origin: JSONObject) {
        require(DatasetJson.string(origin, "id") == id) { "receipt id 不一致" }
        val raw = DatasetJson.string(origin, "rawJSON")
        require(DatasetJson.string(origin, "sha256") == DatasetHashes.sha(raw)) { "迁移原件 SHA-256 不一致" }
        JSONObject(raw.removePrefix("\uFEFF"))
    }
}

internal class DatasetRecordStore(val paths: SandboxPaths, internal val mover: (Path, Path) -> Unit) {
    fun read(id: String): StoredDataset? {
        val json = paths.dataset(id, ".json")
        val csv = paths.dataset(id, ".csv")
        val meta = paths.dataset(id, ".meta.json")
        try {
            if (Files.exists(json)) return DatasetRecordCodec.decode(id, AtomicDatasetFiles.read(json))
            if (!Files.exists(csv) && !Files.exists(meta)) return null
            require(Files.exists(csv) && Files.exists(meta)) { "旧记录缺 csv 或 meta，不能当空库" }
            val record = DatasetRecordCodec.legacy(id, AtomicDatasetFiles.read(csv), AtomicDatasetFiles.read(meta))
            write(record)
            // 旧两件保留作升级原件；事务 JSON 优先，删除显式处理全部版本，不能使旧件复活。
            return record
        } catch (e: java.io.IOException) {
            corruption(id, e)
        } catch (e: org.json.JSONException) {
            corruption(id, e)
        } catch (e: IllegalArgumentException) {
            corruption(id, e)
        }
    }

    private fun corruption(id: String, e: Exception): Nothing = throw DatasetCorruptionException(id, e)

    fun list(): DatasetListing {
        val entries = mutableListOf<DatasetEntry>()
        val problems = mutableListOf<DatasetProblem>()
        val ids = paths.names().mapNotNull { name ->
            val id = when {
                name.endsWith(".meta.json") -> name.removeSuffix(".meta.json")
                name.endsWith(".json") -> name.removeSuffix(".json")
                name.endsWith(".csv") -> name.removeSuffix(".csv")
                else -> null
            }
            if (id != null && id.startsWith("ds_") && !DatasetSandbox.isId(id)) {
                problems += DatasetProblem(name, "非法数据集文件名，保留未动")
            }
            id?.takeIf(DatasetSandbox::isId)
        }.distinct()
        ids.forEach { id ->
            try {
                read(id)?.let { entries += it.entry }
            } catch (e: DatasetCorruptionException) {
                problems += DatasetProblem(id, e.message ?: "记录损坏")
            } catch (e: IllegalArgumentException) {
                problems += DatasetProblem(id, e.message ?: "记录损坏")
            }
        }
        return DatasetListing(entries.sortedByDescending { it.importedAt }, problems)
    }

    fun write(record: StoredDataset) {
        paths.dataset(record.entry.id, ".json")
        writeControl(record.entry.id + ".json", DatasetRecordCodec.encode(record))
    }

    fun remove(id: String): Boolean {
        // 先全部校验再删，../ 或一个版本是链接时不能先删除另一个合法版本。
        // T1c：原件（.source + .source.name）随记录一起删——保留期到用户删这份记录/清库为止。
        val files = listOf(".json", ".csv", ".meta.json", ".source", ".source.name").map { paths.dataset(id, it) }
        return files.map { Files.deleteIfExists(it) }.any { it }
    }

    

    fun readControl(name: String): String? = paths.file(name).let {
        if (Files.exists(it)) AtomicDatasetFiles.read(it) else null
    }

    fun writeControl(name: String, text: String) = AtomicDatasetFiles.write(paths, name, text, mover)

    fun usedAt(id: String): Long = Files.getLastModifiedTime(paths.dataset(id, ".json")).toMillis()
}

/* T1c：原件文件的读写做成顶层扩展——记录存储类保持原有函数数（detekt 类阈值 11）；
 * 删除路径仍在 remove/hasAnyFile 的后缀表里（级联与孤儿闸同源）。 */
internal fun DatasetRecordStore.hasSource(id: String): Boolean = Files.exists(paths.dataset(id, ".source"))

internal fun DatasetRecordStore.readSource(id: String): ByteArray? {
    val path = paths.dataset(id, ".source")
    return if (Files.exists(path)) Files.readAllBytes(path) else null
}

internal fun DatasetRecordStore.readSourceName(id: String): String? = readControl(id + ".source.name")

internal fun DatasetRecordStore.writeSource(id: String, name: String, bytes: ByteArray) {
    require(name.isNotBlank()) { "原件名是空的" }
    require(!name.contains('\n') && !name.contains('\r')) { "原件名不合法" }
    AtomicDatasetFiles.writeBytes(paths, id + ".source", bytes, mover)
    writeControl(id + ".source.name", name.take(120))
}

internal object SandboxImport {
    fun commit(store: DatasetRecordStore, max: Int, record: StoredDataset): ImportResult {
        val listing = store.list()
        require(listing.problems.isEmpty()) {
            /* 文案与实际拦截面**逐字对齐**（D7 `T-SANDBOX-ORPHAN-DEADEND-1` 的②形）：
             * 这一句拦的是**导入本身**，不只是"自动淘汰"——原句只说"拒绝自动淘汰"，
             * 用户看到的就是"我导不进去，而应用说的是淘汰的事"。
             * 「有损坏件时不接受新件、原件一件不动」是既有设计（`DatasetSandboxTransactionTest`
             * 两处钉着），本批不反它；反的是**没有出路**：界面上必须看得见是哪一件、并能清掉它（①形）。 */
            "库里有 ${listing.problems.size} 件读不出或不安全的记录，这一轮导入被拒绝（不只是不自动淘汰——新数据也没进来）；" +
                "原件一件未动，请在分析页的「读不出的记录」里清掉它们后再导入：" +
                listing.problems.joinToString { "${it.file}: ${it.reason}" }
        }
        val previous = store.read(record.entry.id)
        val victims = evictionPlan(store, listing, max, record.entry.id, previous != null)
        val updated = if (previous?.entry?.preserved == true) {
            record.copy(entry = record.entry.copy(preserved = true), origin = previous.origin)
        } else record
        store.write(updated)
        val removed = mutableListOf<String>()
        val problems = mutableListOf<DatasetProblem>()
        victims.forEach { id ->
            try {
                if (store.remove(id)) removed += id
            } catch (e: java.io.IOException) {
                problems += DatasetProblem(id, "新数据已事务提交，但旧件淘汰失败：${e.message}；请显式处理容量")
            } catch (e: IllegalStateException) {
                problems += DatasetProblem(id, "新数据已事务提交，但旧件淘汰失败：${e.message}；请显式处理容量")
            }
        }
        // 事务已经提交后不得报 Rejected 冒充未更新；后续清理失败单列，旧件仍不会被先删。
        return ImportResult.Ok(updated.entry, removed, problems)
    }

    private fun evictionPlan(store: DatasetRecordStore, all: DatasetListing, max: Int, keep: String, replacing: Boolean): List<String> {
        // 更新原 id 不新增容量；超过上限的迁移保全件也不会被顺手缩减。
        if (replacing) return emptyList()
        val excess = (all.size + 1 - max).coerceAtLeast(0)
        val candidates = all.filter { !it.preserved && it.id != keep }.sortedBy { store.usedAt(it.id) }
        require(candidates.size >= excess) {
            "容量 $max 冲突：${all.count { it.preserved }} 份迁移保全件不可自动淘汰，请显式删除或导出后处理再导入"
        }
        return candidates.take(excess).map { it.id }
    }
}

/** 支持历史 rows 数组和带 values 的行对象，但绝不以空数组替代坏行，也不截断多余单元格。 */
internal object NodeDatasetRows {
    fun columns(array: JSONArray): List<String> {
        require(array.length() > 0) { "columns 不能为空" }
        val names = (0 until array.length()).map { index ->
            val value = array.get(index)
            require(value is String) { "columns[$index] 必须为字符串" }
            require(value.isNotBlank() && value == value.trim()) { "columns[$index] 空名或空白不能无损往返" }
            value
        }
        require(names.distinct().size == names.size) { "columns 有重复列名，CSV 往返会改名" }
        return names
    }

    fun rows(array: JSONArray, width: Int): List<List<String>> = (0 until array.length()).map { index ->
        val values = when (val row = array.get(index)) {
            is JSONArray -> row
            is JSONObject -> {
                val value = row.opt("values")
                require(value is JSONArray) { "rows[$index].values 必须为 JSONArray" }
                value
            }
            else -> throw IllegalArgumentException("rows[$index] 必须为 JSONArray 或带 JSONArray values 的对象")
        }
        require(values.length() == width) { "rows[$index] 有 ${values.length()} 格，columns 有 $width 列；原件未截断" }
        (0 until width).map { column -> cell(values.get(column), index, column) }
    }

    private fun cell(value: Any, row: Int, column: Int): String = when (value) {
        JSONObject.NULL -> ""
        is String -> value
        is Boolean -> value.toString()
        is Number -> {
            require(value.toDouble().isFinite()) { "rows[$row].values[$column] 数值非有限" }
            value.toString()
        }
        else -> throw IllegalArgumentException("rows[$row].values[$column] 类型不是字符串、数值、布尔或 null")
    }
}

internal object NodeDatasetCodec {
    fun decode(id: String, raw: String): StoredDataset {
        require(DatasetSandbox.isId(id)) { "非法迁移编号：$id" }
        val o = JSONObject(raw.removePrefix("\uFEFF"))
        if (o.has("id")) require(DatasetJson.string(o, "id") == id) { "Node id 与文件名不一致" }
        val columns = NodeDatasetRows.columns(DatasetJson.array(o, "columns"))
        val rows = NodeDatasetRows.rows(DatasetJson.array(o, "rows"), columns.size)
        val csv = StrictDatasetCsv.encode(columns, rows)
        val parsed = StrictDatasetCsv.parse(csv)
        require(parsed.columns == columns && parsed.rows == rows) { "Node 行列内容经 CSV 往返不一致，原 JSON 保留未动" }
        val (source, partial, scope) = range(o, rows.size)
        val name = if (o.has("name")) DatasetJson.string(o, "name") else "$id.csv"
        // core 的时间字段不能表达 null：用明确标注的未知占位，不在重跑时伪造当前时刻。
        val hasTime = o.has("importedAt") && !o.isNull("importedAt")
        val at = if (hasTime) DatasetJson.number(o, "importedAt") else 0L
        val annotation = if (hasTime) scope else "$scope；原导入时刻未知（importedAt=0 仅为占位）"
        val origin = JSONObject().put("id", id).put("sha256", DatasetHashes.sha(raw)).put("rawJSON", raw)
        val entry = DatasetEntry(id, name, at, rows.size, columns.size, source, preserved = true, scope = annotation)
        return StoredDataset(entry, csv, parsed, partial, origin)
    }

    private fun range(o: JSONObject, rows: Int): Triple<Int?, Boolean, String> {
        val source = if (o.has("sourceRows") && !o.isNull("sourceRows")) DatasetJson.count(o, "sourceRows") else null
        require(source == null || source >= rows) { "sourceRows 少于 rows 长度" }
        val partial = sampled(o) || DatasetJson.flag(o, "truncated") || source != rows
        val scope = if (partial) {
            "Node 遗留样本/截断或范围未确认：保有 $rows 行，来源 ${source ?: "未知"} 行；原 JSON/fullStats 保留"
        } else {
            "完整保有 Node rows；原 JSON/fullStats 保留，统计由 core 重新计算"
        }
        return Triple(source, partial, scope)
    }

    private fun sampled(o: JSONObject): Boolean {
        // 遗留采样描述不一定兼容 core.SamplingInfo；不猜行号，保留原 JSON 并保守标注范围。
        val sampled = o.has("sampled") && !o.isNull("sampled") && o.get("sampled") != false
        val sampling = o.has("sampling") && !o.isNull("sampling")
        val sampledRows = o.has("sampledRows") && !o.isNull("sampledRows")
        return sampled || sampling || sampledRows
    }
}

/** receipt 与成功 id 逐件提交；坏件可修复续跑，完成标记不是跳过校验的通行证。 */
data class MigrationReport(
    val migrated: List<String>,
    val failed: List<Pair<String, String>>,
    val alreadyDone: Boolean,
    val skipped: List<String> = emptyList(),
)

internal class NodeMigrationReceipts(private val store: DatasetRecordStore) {
    private val receipts = mutableSetOf<String>()

    init {
        store.readControl(FILE)?.let { text ->
            val o = JSONObject(text)
            require(DatasetJson.count(o, "schema") == 1) { "迁移 receipt schema 不支持" }
            val values = DatasetJson.array(o, "receipts")
            for (index in 0 until values.length()) {
                val value = values.get(index)
                require(value is String && KEY.matches(value)) { "迁移 receipt[$index] 损坏" }
                receipts += value
            }
        }
    }

    fun contains(id: String, sha: String): Boolean {
        require(DatasetSandbox.isId(id) && SHA.matches(sha)) { "非法 receipt id 或 SHA" }
        return "$id:$sha" in receipts
    }

    fun commit(id: String, sha: String) {
        require(DatasetSandbox.isId(id) && SHA.matches(sha)) { "非法 receipt id 或 SHA" }
        val updated = receipts + "$id:$sha"
        store.writeControl(FILE, JSONObject().put("schema", 1).put("receipts", JSONArray(updated.sorted())).toString())
        receipts += "$id:$sha"
    }

    companion object {
        const val FILE = ".node-migration-receipts.json"
        private val SHA = Regex("^[0-9a-f]{64}$")
        private val KEY = Regex("^ds_[0-9a-f]{12}:[0-9a-f]{64}$")
    }
}

object NodeDatasetMigration {
    const val MARKER = ".migrated-from-node"

    /**
     * 引擎临时副本的编号名单（批 CT-0a）：报告/画像/追问往引擎旧库导的那份原料**不是用户的数据**，
     * 而它与遗留数据住在同一个目录（引擎的 dataset dir 就是迁移源）。不点名排除的话，
     * 每次启动都会把上一轮的临时副本搬进权威——设备实测抓到的正是这一形：
     * 删光沙箱再重启，空态不出现，因为迁移把引擎那枚临时件又搬了回来。
     */
    const val TEMP_IDS = ".engine-temp-ids.json"

    fun migrate(nodeDir: File, sandbox: DatasetSandbox, sandboxDir: File): MigrationReport = synchronized(sandbox.lock) {
        /* 从未装过旧引擎的机器（全新安装）没有 files/data：无事可搬，既不写 completed 也不报失败——
         * 报"有 1 件没搬"会把"没有旧库"演成"搬坏了"（2026-11-23 全新安装实机现场）。 */
        if (!nodeDir.exists()) return MigrationReport(emptyList(), emptyList(), alreadyDone = false)
        try {
            val target = SandboxPaths(sandboxDir, create = false)
            require(target.root == sandbox.store.paths.root) { "迁移目标与沙箱目录不一致" }
            val source = SandboxPaths(nodeDir, create = false)
            require(source.root != target.root) { "迁移源与沙箱不能为同一目录" }
            migrateFiles(source, sandbox.store)
        } catch (e: Exception) {
            MigrationReport(emptyList(), listOf(nodeDir.absolutePath to (e.message ?: "迁移失败")), alreadyDone = false)
        }
    }

    private fun migrateFiles(source: SandboxPaths, store: DatasetRecordStore): MigrationReport {
        val receipts = NodeMigrationReceipts(store)
        val tempIds = tempIdSet(store)
        val migrated = mutableListOf<String>()
        val skipped = mutableListOf<String>()
        val failed = mutableListOf<Pair<String, String>>()
        val manifest = mutableListOf<String>()
        val files = source.names().filter { it.endsWith(".json") && it.startsWith("ds_") }
        for (name in files) {
            try {
                val id = name.removeSuffix(".json")
                if (id in tempIds) {
                    skipped += id
                    continue
                }
                val written = migrateEntry(name, source, store, receipts, manifest)
                if (written != null) migrated += written else skipped += id
            } catch (e: Exception) {
                failed += name to (e.message ?: "迁移失败，原件保留未动")
            }
        }
        return complete(store, manifest, migrated, skipped, failed)
    }

    private fun tempIdSet(store: DatasetRecordStore): Set<String> {
        val text = store.readControl(TEMP_IDS) ?: return emptySet()
        val array = JSONObject(text).optJSONArray("ids") ?: return emptySet()
        return (0 until array.length()).mapNotNull { index ->
            val value = array.opt(index)
            if (value is String && DatasetSandbox.isId(value)) value else null
        }.toSet()
    }

    /** 返回新写入的 id；已在场（receipt 命中或同版本已提交）返回 null。坏件抛出由调用方逐件入账。 */
    private fun migrateEntry(
        name: String,
        source: SandboxPaths,
        store: DatasetRecordStore,
        receipts: NodeMigrationReceipts,
        manifest: MutableList<String>,
    ): String? {
        val id = name.removeSuffix(".json")
        require(DatasetSandbox.isId(id)) { "非法迁移编号：$id" }
        val raw = AtomicDatasetFiles.read(source.file(name))
        val sha = DatasetHashes.sha(raw)
        manifest += "$id:$sha"
        if (receipts.contains(id, sha)) {
            store.read(id) // 已有新版不重写；坏目标仍点名，显式删除过的成功件不自动复活。
            return null
        }
        val written = migrateOne(id, raw, sha, store)
        receipts.commit(id, sha)
        return if (written) id else null
    }

    private fun migrateOne(id: String, raw: String, sha: String, store: DatasetRecordStore): Boolean {
        val existing = store.read(id)
        if (existing != null) {
            require(existing.origin?.optString("sha256") == sha) { "同 id 已有其他版本，拒绝覆盖：$id" }
            return false // 数据已提交而 receipt 曾失败：恢复 receipt，不重写数据。
        }
        store.write(NodeDatasetCodec.decode(id, raw)) // 迁移永不进入普通导入/LRU 路径。
        return true
    }

    private fun complete(
        store: DatasetRecordStore,
        manifest: List<String>,
        migrated: List<String>,
        skipped: List<String>,
        failed: List<Pair<String, String>>,
    ): MigrationReport = try {
        if (failed.isNotEmpty()) {
            Files.deleteIfExists(store.paths.file(MARKER))
            MigrationReport(migrated, failed, alreadyDone = false, skipped = skipped)
        } else {
            val completed = JSONObject().put("schema", 1).put("completed", true)
                .put("sourceDigest", DatasetHashes.sha(manifest.sorted().joinToString("\n"))).toString()
            val prior = store.readControl(MARKER)
            val alreadyDone = prior == completed && migrated.isEmpty()
            store.writeControl(MARKER, completed)
            MigrationReport(migrated, failed, alreadyDone, skipped)
        }
    } catch (e: java.io.IOException) {
        MigrationReport(migrated, failed + (MARKER to "完成标记提交失败：${e.message}"), alreadyDone = false, skipped = skipped)
    } catch (e: org.json.JSONException) {
        MigrationReport(migrated, failed + (MARKER to "完成标记提交失败：${e.message}"), alreadyDone = false, skipped = skipped)
    }

    internal fun toCsv(columns: JSONArray, rows: JSONArray): String {
        val names = NodeDatasetRows.columns(columns)
        val values = NodeDatasetRows.rows(rows, names.size)
        val csv = StrictDatasetCsv.encode(names, values)
        val parsed = StrictDatasetCsv.parse(csv)
        require(parsed.columns == names && parsed.rows == values) { "CSV 往返不一致，原件未截断" }
        return csv
    }
}
