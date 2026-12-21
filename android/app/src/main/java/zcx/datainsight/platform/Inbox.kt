package zcx.datainsight.platform

import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream

/** 已复制进应用私有收件箱的一份源文件（`relativePath` 相对 filesDir，绝不含绝对路径）。 */
data class InboxFile(val relativePath: String, val name: String, val bytes: Long)

/**
 * 源文件收件箱：把系统选择器给出的 `content://` 流复制到应用私有目录 `files/inbox/`。
 *
 * 为什么先落成一份文件而不是全程在内存里：源可能到 25MB，解析器要一个可重复读的输入，
 * 而 `content://` 的流不保证能二次 seek。批 CT-0b 起这份副本**只被本机读取**（`LocalTableImport`），
 * 引擎不再拿到任何路径。
 *
 * 生命周期：导入成功或失败后都会删掉这份副本（ViewModel 负责），不留用户原文件的第二份。
 * 上限 25MB 与 `LocalTableImport.MAX_FILE_BYTES`、引擎那份待退役的实现同口径（ci-probe 三处一起比）。
 * 先在复制过程中计数，超了立刻停并删掉半份文件。
 */
object Inbox {
    const val DirName = "inbox"
    const val MaxBytes = 25L * 1024 * 1024
    private const val BufferSize = 64 * 1024

    fun displayName(context: Context, uri: Uri): String {
        val queried = queriedName(context, uri)
        return queried ?: uri.lastPathSegment.orEmpty()
    }

    /** 查系统给的显示名；查不到 / 为空 / 抛异常都返回 null，由调用方退回 lastPathSegment。 */
    private fun queriedName(context: Context, uri: Uri): String? = try {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor -> nameOf(cursor) }
    } catch (_: SecurityException) {
        /* 查不到显示名就用 lastPathSegment；仍然为空时由 InboxName 给兜底名 */
        null
    } catch (_: IllegalArgumentException) {
        /* 同上：provider 不认这个 URI 时按未命名处理 */
        null
    }

    private fun nameOf(cursor: Cursor): String? {
        if (!cursor.moveToFirst()) return null
        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (index < 0) return null
        return cursor.getString(index)?.takeUnless { it.isBlank() }
    }

    fun copy(context: Context, uri: Uri): InboxFile {
        val name = InboxName.safe(displayName(context, uri))
        val dir = File(context.filesDir, DirName)
        if (!dir.exists() && !dir.mkdirs()) error("收件箱目录建不出来：${dir.name}")
        val target = File(dir, name)
        val total = try {
            val input = context.contentResolver.openInputStream(uri)
                ?: error("这个文件来源打不开（没有可读的输入流），请换一个文件管理器再试")
            input.use { source -> FileOutputStream(target).use { sink -> pump(source, sink) } }
        } catch (err: Exception) {
            target.delete() // 半份文件不许留在收件箱里
            throw err
        }
        return InboxFile("$DirName/$name", name, total)
    }

    /** 边拷边计数：超上限立刻停（由调用方删半份），0 字节也不收。 */
    private fun pump(source: InputStream, sink: OutputStream): Long {
        var total = 0L
        val buffer = ByteArray(BufferSize)
        while (true) {
            val read = source.read(buffer)
            if (read < 0) break
            total += read
            if (total > MaxBytes) {
                error("文件超过 ${MaxBytes / 1024 / 1024}MB 上限，请先在原工具里截取需要的部分")
            }
            sink.write(buffer, 0, read)
        }
        if (total == 0L) error("文件是空的（0 字节），没有可分析的数据")
        return total
    }

    /** 删除收件箱副本；只接受本类产出的相对路径（含 .. 的一律忽略）。 */
    fun discard(context: Context, relativePath: String) {
        if (relativePath.contains("..")) return
        val file = File(context.filesDir, relativePath)
        if (file.exists() && file.parentFile?.name == DirName) file.delete()
    }
}
