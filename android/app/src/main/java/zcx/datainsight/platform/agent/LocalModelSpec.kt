package zcx.datainsight.platform.agent

import java.io.File
import java.security.MessageDigest
import org.json.JSONObject

/** 端侧模型清单里的一份文件：路径、字节数、sha256（模型权重不进 APK，只在下载后校验）。 */
data class LocalModelFile(val path: String, val bytes: Long, val sha256: String, val assetPath: String? = null)

/** 端侧模型清单（asset 里的 JSON）：模型身份、下载基址与逐文件校验值。 */
data class LocalModelSpec(
    val id: String,
    val name: String,
    val repo: String,
    val baseUrl: String,
    val files: List<LocalModelFile>,
    val textOnly: Boolean = false,
    val minRamMb: Int = 0,
    val recommended: Boolean = false,
) {
    val totalBytes: Long = files.sumOf { it.bytes }
    val manifestDigest: String = sha256Hex(digestText())

    /** 已下载/完整状态：READY 只认 `.ready` 标记与逐文件体量；sha 全量核验由 [verifyAll] 在下载收口时做。 */
    fun status(root: File): LocalModelStatus {
        val marker = File(root, MARKER)
        val marked = marker.isFile && marker.readText(Charsets.UTF_8).trim() == manifestDigest
        val present = files.filter { File(root, it.path).let { f -> f.isFile && f.length() == it.bytes } }
        if (marked && present.size == files.size) return LocalModelStatus.Ready
        if (present.isEmpty()) return LocalModelStatus.Absent
        return LocalModelStatus.Partial(
            presentFiles = present.size,
            presentBytes = present.sumOf { it.bytes },
            missingFiles = files.size - present.size,
            totalBytes = totalBytes,
        )
    }

    /** 全量核验：返回体量或 sha 对不上的文件（下载收口时调用；1GB 级哈希只在这一次做）。 */
    fun verifyAll(root: File): List<String> = files.filter { f ->
        val file = File(root, f.path)
        !file.isFile || file.length() != f.bytes || sha256File(file) != f.sha256
    }.map { it.path }

    fun writeReadyMarker(root: File) {
        root.mkdirs()
        File(root, MARKER).writeText("$manifestDigest\n", Charsets.UTF_8)
    }

    private fun digestText(): String =
        buildString {
            append(id).append('\n').append(name).append('\n').append(repo).append('\n')
            for (f in files) {
                append(f.path).append('|').append(f.bytes).append('|').append(f.sha256)
                if (f.assetPath != null) append('|').append(f.assetPath)
                append('\n')
            }
        }

    companion object {
        const val MARKER = ".ready"
        private val SHA = Regex("^[0-9a-f]{64}$")

        fun parse(text: String): LocalModelSpec {
            val obj = JSONObject(text)
            val filesJson = obj.getJSONArray("files")
            val files = ArrayList<LocalModelFile>(filesJson.length())
            for (i in 0 until filesJson.length()) {
                val f = filesJson.getJSONObject(i)
                val path = f.getString("path")
                val bytes = f.getLong("bytes")
                val sha = f.getString("sha256").lowercase()
                val assetPath = f.optString("assetPath").takeIf { it.isNotBlank() }
                require(path.isNotBlank() && !path.startsWith("/") && !path.contains("..")) { "模型文件路径不合法：$path" }
                require(assetPath == null || (!assetPath.startsWith("/") && !assetPath.contains(".."))) { "模型内置资产路径不合法：$assetPath" }
                require(bytes > 0) { "模型文件体量必须为正：$path" }
                require(SHA.matches(sha)) { "模型文件 sha256 形状不对：$path" }
                files.add(LocalModelFile(path, bytes, sha, assetPath))
            }
            require(files.isNotEmpty()) { "模型清单为空" }
            return LocalModelSpec(
                id = obj.getString("id"),
                name = obj.getString("name"),
                repo = obj.getString("repo"),
                baseUrl = obj.getString("baseUrl"),
                files = files,
                textOnly = obj.optBoolean("textOnly", false),
                minRamMb = obj.optInt("minRamMb", 0),
                recommended = obj.optBoolean("recommended", false),
            )
        }
    }
}

sealed class LocalModelStatus {
    data object Absent : LocalModelStatus()
    data class Partial(
        val presentFiles: Int,
        val presentBytes: Long,
        val missingFiles: Int,
        val totalBytes: Long,
    ) : LocalModelStatus()
    data object Ready : LocalModelStatus()
    data class InsufficientRam(val requiredMb: Int, val availableMb: Int) : LocalModelStatus()

    fun wording(): String = when (this) {
        Absent -> "未下载（模型不随包，按需下载后校验）"
        is Partial -> if (missingFiles == 0) {
            "文件已齐但未通过收口校验：点「下载并校验」重新核验后再用"
        } else {
            val haveMb = presentBytes / MB
            val allMb = totalBytes / MB
            "下载未完成：已有 $presentFiles 份 / 共 ${presentFiles + missingFiles} 份（$haveMb MB / $allMb MB）"
        }
        Ready -> "已就绪（逐文件 sha256 校验通过）"
        is InsufficientRam -> "本机内存不足：需要 ${requiredMb}MB，当前 ${availableMb}MB，请换用更小的模型"
    }
}

private const val MB = 1024L * 1024L

private fun sha256Hex(text: String): String =
    MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }

internal fun sha256File(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
    }
    return digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
}
