package zcx.datainsight.platform.dataset

import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream

data class DocxImageEntry(val name: String, val bytes: ByteArray)

data class DocxImageSet(val images: List<DocxImageEntry>, val unsupportedCount: Int)

/** DOCX 里被正文引用的图片；只认光栅图，WMF/EMF 等矢量图如实计数后交给上层说明。 */
object DocxImages {
    private val RELATIONSHIP_TAG = Regex("<Relationship\\b[^>]*?/?>")
    private val ID_ATTR = Regex("\\bId=\"([^\"]+)\"")
    private val TARGET_ATTR = Regex("\\bTarget=\"([^\"]+)\"")
    private val TYPE_ATTR = Regex("\\bType=\"([^\"]+)\"")
    private val EMBED_ATTR = Regex("\\br:(?:embed|id)=\"([^\"]+)\"")
    private val RASTER_EXT = setOf("png", "jpg", "jpeg")

    fun referenced(bytes: ByteArray): DocxImageSet {
        val document = entry(bytes, "word/document.xml")?.toString(Charsets.UTF_8) ?: return DocxImageSet(emptyList(), 0)
        val rels = entry(bytes, "word/_rels/document.xml.rels")?.toString(Charsets.UTF_8) ?: return DocxImageSet(emptyList(), 0)
        val targets = RELATIONSHIP_TAG.findAll(rels).mapNotNull { tag ->
            val id = ID_ATTR.find(tag.value)?.groupValues?.get(1) ?: return@mapNotNull null
            val target = TARGET_ATTR.find(tag.value)?.groupValues?.get(1) ?: return@mapNotNull null
            val type = TYPE_ATTR.find(tag.value)?.groupValues?.get(1) ?: return@mapNotNull null
            if (!type.endsWith("/image")) return@mapNotNull null
            id to target
        }.toMap()
        val ordered = EMBED_ATTR.findAll(document).map { it.groupValues[1] }.distinct().mapNotNull(targets::get)
        val images = ArrayList<DocxImageEntry>()
        var unsupported = 0
        for (target in ordered) {
            val name = resolve("word", target)
            val ext = name.substringAfterLast('.', "").lowercase()
            if (ext in RASTER_EXT) {
                val payload = entry(bytes, name)
                if (payload != null && payload.isNotEmpty()) images.add(DocxImageEntry(name, payload))
            } else {
                unsupported += 1
            }
        }
        return DocxImageSet(images, unsupported)
    }

    private fun resolve(base: String, target: String): String {
        val raw = target.removePrefix("/").replace('\\', '/')
        val parts = (base.trim('/') + "/" + raw).split('/')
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

    private fun entry(bytes: ByteArray, name: String): ByteArray? {
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val item = zip.nextEntry ?: return null
                if (item.name == name) return zip.readBytes()
                zip.closeEntry()
            }
        }
    }
}
