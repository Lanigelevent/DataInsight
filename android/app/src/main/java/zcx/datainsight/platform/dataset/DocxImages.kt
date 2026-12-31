package zcx.datainsight.platform.dataset

import java.io.File
import java.io.IOException
import java.util.zip.ZipFile
import zcx.datainsight.vendor.stragent.ZipBudget

data class DocxImageEntry(val name: String, val bytes: ByteArray, val vector: Boolean = false)

/** `entries` 保留正文/页眉里的引用顺序；`images`/`vectors` 只是按类型过滤出的视图。 */
data class DocxImageSet(val entries: List<DocxImageEntry>, val unsupportedCount: Int) {
    val images: List<DocxImageEntry> get() = entries.filter { !it.vector }
    val vectors: List<DocxImageEntry> get() = entries.filter { it.vector }
    val total: Int get() = entries.size + unsupportedCount
}

/** DOCX 里被正文/页眉/页脚引用的图片：光栅图与 WMF/EMF 矢量图都收，未知扩展名如实计数。 */
object DocxImages {
    private val RELATIONSHIP_TAG = Regex("<Relationship\\b[^>]*?/?>")
    private val ID_ATTR = Regex("\\bId=\"([^\"]+)\"")
    private val TARGET_ATTR = Regex("\\bTarget=\"([^\"]+)\"")
    private val TYPE_ATTR = Regex("\\bType=\"([^\"]+)\"")
    private val EMBED_ATTR = Regex("\\br:(?:embed|id)=\"([^\"]+)\"")
    private val RASTER_EXT = setOf("png", "jpg", "jpeg")
    private val VECTOR_EXT = setOf("wmf", "emf")
    private val AUX_PART = Regex("word/(?:header\\d+|footer\\d+)\\.xml")

    fun referenced(bytes: ByteArray): DocxImageSet {
        val file = File.createTempFile("di-docx-images", ".docx").apply { writeBytes(bytes) }
        return try {
            ZipFile(file).use(::referencedFrom)
        } finally {
            file.delete()
        }
    }

    private fun referencedFrom(zip: ZipFile): DocxImageSet {
        val budget = ZipBudget()
        val names = zip.entries().asSequence().map { it.name }.toList()
        if (names.size > SafeZip.MAX_ENTRIES) {
            throw IOException("压缩包条目数超过上限（${SafeZip.MAX_ENTRIES}）")
        }
        val accumulator = ImageAccumulator()
        for (part in parts(names)) {
            for (target in targetsOf(zip, part, budget)) {
                accumulator.add(zip, part.substringBeforeLast('/', ""), target, budget)
            }
        }
        return DocxImageSet(accumulator.entries, accumulator.unsupported)
    }

    private fun parts(names: List<String>): List<String> = buildList {
        add("word/document.xml")
        addAll(names.filter { AUX_PART.matches(it) }.sortedWith(compareBy({ headOrder(it) }, { it })))
    }

    private fun targetsOf(zip: ZipFile, part: String, budget: ZipBudget): List<String> {
        val document = readEntry(zip, part, budget)?.toString(Charsets.UTF_8) ?: return emptyList()
        val rels = readEntry(zip, relsName(part), budget)?.toString(Charsets.UTF_8) ?: return emptyList()
        val targets = RELATIONSHIP_TAG.findAll(rels).mapNotNull { tag ->
            val id = ID_ATTR.find(tag.value)?.groupValues?.get(1) ?: return@mapNotNull null
            val target = TARGET_ATTR.find(tag.value)?.groupValues?.get(1) ?: return@mapNotNull null
            val type = TYPE_ATTR.find(tag.value)?.groupValues?.get(1) ?: return@mapNotNull null
            if (!type.endsWith("/image")) return@mapNotNull null
            id to target
        }.toMap()
        return EMBED_ATTR.findAll(document).map { it.groupValues[1] }.distinct().mapNotNull(targets::get).toList()
    }

    private class ImageAccumulator {
        val entries = ArrayList<DocxImageEntry>()
        var unsupported = 0
        private val seen = HashSet<String>()

        fun add(zip: ZipFile, base: String, target: String, budget: ZipBudget) {
            val name = resolve(base, target)
            if (!seen.add(name)) return
            val ext = name.substringAfterLast('.', "").lowercase()
            if (ext in RASTER_EXT || ext in VECTOR_EXT) {
                val payload = readEntry(zip, name, budget)
                if (payload != null && payload.isNotEmpty()) {
                    entries.add(DocxImageEntry(name, payload, vector = ext in VECTOR_EXT))
                }
            } else {
                unsupported += 1
            }
        }
    }

    private fun readEntry(zip: ZipFile, name: String, budget: ZipBudget): ByteArray? {
        val entry = zip.getEntry(name) ?: return null
        return budget.open(zip.getInputStream(entry)).use { it.readBytes() }
    }

    private fun headOrder(part: String): Int = if (part.contains("/header")) 0 else 1

    private fun relsName(part: String): String {
        val dir = part.substringBeforeLast('/', "")
        val file = part.substringAfterLast('/')
        return if (dir.isEmpty()) "_rels/$file.rels" else "$dir/_rels/$file.rels"
    }

    private fun resolve(base: String, target: String): String {
        val normalized = target.replace('\\', '/')
        val raw = normalized.trimStart('/')
        val parts = (if (normalized.startsWith("/") || base.isEmpty()) raw else "$base/$raw").split('/')
        val out = ArrayList<String>()
        for (part in parts) {
            when (part) {
                "", "." -> Unit
                ".." -> if (out.isNotEmpty()) out.removeAt(out.lastIndex)
                else -> out.add(part)
            }
        }
        return out.joinToString("/")
    }
}
