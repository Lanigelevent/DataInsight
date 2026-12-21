package zcx.datainsight.platform

import android.content.Context
import android.net.Uri
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 导出文件的落盘位（引擎 outbox + 客户端生成的 PDF 共用 `files/exports/`）。
 *
 * 纪律：
 *   - 引擎只回文件名，这里只认**裸文件名**（含 `/`、`\`、`..` 的一律拒绝）；
 *   - 绝对路径不进界面 / 日志 / 报告——用户只看到文件名与大小；
 *   - 清理口径与引擎一致：只动 `di-` 前缀，超过 24 小时或排在最近 40 份之后才删。
 */
object ExportStore {
    const val DirName = "exports"
    private const val KeepFiles = 40
    private const val MaxAgeMs = 24L * 60 * 60 * 1000

    fun dir(context: Context): File = File(context.filesDir, DirName)

    /** 只接受裸文件名（引擎回执里的 `file`）；带路径的一律拒绝。 */
    fun resolve(context: Context, name: String): File {
        val clean = name.trim()
        require(clean.isNotEmpty()) { "导出回执里没有文件名" }
        require(!clean.contains('/') && !clean.contains('\\')) { "导出文件名不能带路径：$clean" }
        require(clean != "." && clean != "..") { "导出文件名不合法：$clean" }
        val root = dir(context).canonicalFile
        val file = File(root, clean).canonicalFile
        require(file.parentFile == root) { "导出文件不在导出目录里：$clean" }
        return file
    }

    /** 导出件文件名：与引擎同口径（`di-<主体>-<时间戳>.<扩展名>`），同受 [prune] 管；PDF 也走这里。 */
    fun fileName(title: String, extension: String): String {
        val base = ExportFormat.safeName(title.ifBlank { "分析报告" }, "分析报告")
        return "di-$base-${timestamp()}.$extension"
    }

    fun newFile(context: Context, name: String): File {
        val file = resolve(context, name)
        file.parentFile?.mkdirs()
        return file
    }

    /** 把已生成的文件写进系统选择器给的 Uri；返回写入字节数。 */
    fun copyTo(context: Context, source: File, target: Uri): Long {
        require(source.isFile) { "导出文件已经不在本机，请重新导出" }
        val expected = FileDigests.sha256(source)
        val output = openTarget(context, target)
        output.use { sink ->
            val written = source.inputStream().use { input -> drain(input, sink) }
            sink.flush()
            require(written == source.length()) { "保存字节数与源文件不一致" }
        }
        val input = context.contentResolver.openInputStream(target)
            ?: error("系统没有让这个位置可读，无法核对保存结果")
        val actual = input.use(FileDigests::sha256)
        require(actual == expected) { "保存后的内容摘要与源文件不一致" }
        return source.length()
    }

    /** 优先按"截断覆盖"打开（有些系统对同名文件追加写）；不支持就退回默认模式。 */
    private fun openTarget(context: Context, target: Uri): OutputStream {
        val stream = try {
            context.contentResolver.openOutputStream(target, "wt")
        } catch (_: java.io.FileNotFoundException) {
            context.contentResolver.openOutputStream(target)
        } catch (_: IllegalArgumentException) {
            context.contentResolver.openOutputStream(target)
        }
        return stream ?: error("系统没有给这个位置可写的输出流，请换一个目录再试")
    }

    private fun drain(input: InputStream, sink: OutputStream): Long {
        var written = 0L
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            sink.write(buffer, 0, read)
            written += read
        }
        return written
    }

    /**
     * 清掉过期的导出件：只碰 `di-` 前缀（引擎产出的命名），不猜别的文件是谁的。
     * 失败就留到下次——清不掉不该让一次导出变成失败。
     */
    fun prune(context: Context) {
        val root = dir(context)
        val entries = try {
            root.listFiles() ?: return
        } catch (_: SecurityException) {
            return
        }
        val now = System.currentTimeMillis()
        val files = mutableListOf<Pair<File, Long>>()
        for (file in entries) {
            val modified = exportStamp(file) ?: continue
            if (now - modified > MaxAgeMs) {
                runCatching { file.delete() }
            } else {
                files += file to modified
            }
        }
        files.sortByDescending { it.second }
        for ((file, _) in files.drop(KeepFiles)) {
            runCatching { file.delete() }
        }
    }

    /** 只认 `di-` 前缀的普通文件；拿不到时间戳就当作不归我们管。 */
    private fun exportStamp(file: File): Long? {
        if (!file.name.startsWith("di-")) return null
        return runCatching { if (file.isFile) file.lastModified() else null }.getOrNull()
    }

    private fun timestamp(): String =
        SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
}

object FileDigests {
    fun sha256(file: File): String = file.inputStream().use(::sha256)

    fun sha256(input: InputStream): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
