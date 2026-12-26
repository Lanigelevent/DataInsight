package zcx.datainsight.platform.dataset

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
        val budget = ZipBudget()
        val accumulator = ImageAccumulator()
        for (part in parts(bytes)) {
            for (target in targetsOf(bytes, part, budget)) {
                accumulator.add(bytes, part.substringBeforeLast('/', ""), target, budget)
            }
        }
        return DocxImageSet(accumulator.entries, accumulator.unsupported)
    }

    private fun parts(bytes: ByteArray): List<String> = buildList {
        add("word/document.xml")
        val names = runCatching { SafeZip.entries(bytes) }.getOrDefault(emptySet())
        addAll(names.filter { AUX_PART.matches(it) }.sortedWith(compareBy({ headOrder(it) }, { it })))
    }

    private fun targetsOf(bytes: ByteArray, part: String, budget: ZipBudget): List<String> {
        val document = SafeZip.entry(bytes, part, budget)?.toString(Charsets.UTF_8) ?: return emptyList()
        val rels = SafeZip.entry(bytes, relsName(part), budget)?.toString(Charsets.UTF_8) ?: return emptyList()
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

        fun add(bytes: ByteArray, base: String, target: String, budget: ZipBudget) {
            val name = resolve(base, target)
            if (!seen.add(name)) return
            val ext = name.substringAfterLast('.', "").lowercase()
            if (ext in RASTER_EXT || ext in VECTOR_EXT) {
                val payload = SafeZip.entry(bytes, name, budget)
                if (payload != null && payload.isNotEmpty()) {
                    entries.add(DocxImageEntry(name, payload, vector = ext in VECTOR_EXT))
                }
            } else {
                unsupported += 1
            }
        }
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
