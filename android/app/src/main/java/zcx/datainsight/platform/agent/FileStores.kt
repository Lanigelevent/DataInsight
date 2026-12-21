package zcx.datainsight.platform.agent

import com.stragent.core.ports.DatasetStore
import com.stragent.core.ports.PrefsStore
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * str-agent 两个存储端口的落盘实现（T-AGENT-CORE-1 P0）：一个键一个文件，落在宿主给的私有目录下。
 *
 * 键原样当文件名会撞上 `/`、`..` 与 Windows 保留字符 ⇒ 文件名一律走 [keyFile] 的十六进制编码，
 * 读 [keys] 时再解回来——"键里有什么字符"不许改变"写到了哪个目录"。
 */
internal fun keyFile(dir: File, key: String): File =
    File(dir, key.toByteArray(Charsets.UTF_8).joinToString("") { "%02x".format(it) } + ".kv")

internal fun keyOf(file: File): String? {
    val hex = file.name.removeSuffix(".kv")
    if (hex.isEmpty() || hex.length % 2 != 0) return null
    if (!hex.all(::isLowerHex)) return null
    return String(hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray(), Charsets.UTF_8)
}

private fun isLowerHex(c: Char): Boolean = c in '0'..'9' || c in 'a'..'f'

private fun writeAtomically(target: File, value: String) {
    // 先写同目录临时文件，再原子替换。替换失败保留旧数据，不先删旧文件换一条成功回执。
    val parent = requireNotNull(target.parentFile) { "agent 存储键文件必须落在目录下：$target" }
    val tmp = Files.createTempFile(parent.toPath(), "kv-", ".tmp")
    try {
        Files.write(tmp, value.toByteArray(Charsets.UTF_8))
        Files.move(tmp, target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    } finally {
        Files.deleteIfExists(tmp)
    }
}

class FileDatasetStore(private val dir: File) : DatasetStore {
    init { check(dir.isDirectory || dir.mkdirs()) { "agent 存储目录不可用" } }

    @Synchronized override fun put(key: String, value: String) {
        require(key.isNotEmpty()) { "存储键不能为空" }
        writeAtomically(keyFile(dir, key), value)
    }

    @Synchronized override fun get(key: String): String? = keyFile(dir, key).takeIf { it.isFile }?.readText(Charsets.UTF_8)

    @Synchronized override fun remove(key: String) {
        Files.deleteIfExists(keyFile(dir, key).toPath())
    }

    @Synchronized override fun keys(): List<String> {
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".kv") } ?: throw IOException("agent 存储目录读不到")
        return files.mapNotNull(::keyOf).sorted()
    }
}

class FilePrefsStore(private val dir: File) : PrefsStore {
    private val store = FileDatasetStore(dir)

    override fun get(key: String, fallback: String): String = store.get(key) ?: fallback

    override fun set(key: String, value: String) = store.put(key, value)

    override fun remove(key: String) = store.remove(key)
}
