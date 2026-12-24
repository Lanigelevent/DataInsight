package zcx.datainsight.platform.agent

import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

/**
 * 端侧模型下载器（5.2）：按清单逐文件下载到应用私有目录，逐文件 sha256 校验，
 * 全部通过后写 `.ready` 标记；模型不入 APK，失败只留已完成文件与 `.part`，不写标记。
 * 远端文件支持 `.part` + HTTP Range 续传；服务端忽略 Range 返回 200 时自动整份重下。
 */
@Suppress("TooManyFunctions")
class LocalModelDownloader(
    private val client: OkHttpClient = OkHttpClient(),
    private val assetProvider: ((String) -> java.io.InputStream)? = null,
    private val onProgress: ((done: Long, total: Long, path: String) -> Unit)? = null,
) {
    suspend fun download(spec: LocalModelSpec, root: File): LocalModelStatus = withContext(Dispatchers.IO) {
        root.mkdirs()
        File(root, LocalModelSpec.MARKER).delete()
        var done = spec.files.filter { it.matches(root) }.sumOf { it.bytes }
        for (file in spec.files) {
            val target = File(root, file.path)
            if (file.matches(root)) {
                onProgress?.invoke(done, spec.totalBytes, file.path)
                continue
            }
            target.parentFile?.mkdirs()
            val part = File(target.parentFile, target.name + ".part")
            if (adoptVerifiedPart(part, target, file)) {
                done += file.bytes
                onProgress?.invoke(done, spec.totalBytes, file.path)
            } else {
                if (file.assetPath != null) {
                    part.delete()
                    part.outputStream().use { sink ->
                        done = copyAsset(file, spec, sink, done)
                    }
                } else {
                    if (part.isFile && part.length() > file.bytes) part.delete()
                    done = downloadRemote(file, spec, part, done)
                }
                verifyAndRenamePart(part, target, file)
            }
        }
        val bad = spec.verifyAll(root)
        if (bad.isNotEmpty()) error("下载后核验失败：${bad.joinToString("、")}")
        spec.writeReadyMarker(root)
        spec.status(root)
    }

    private fun adoptVerifiedPart(part: File, target: File, file: LocalModelFile): Boolean {
        if (!part.isFile || part.length() != file.bytes || sha256File(part) != file.sha256) return false
        target.delete()
        if (!part.renameTo(target)) {
            part.delete()
            error("落盘失败：${file.path}")
        }
        return true
    }

    private fun verifyAndRenamePart(part: File, target: File, file: LocalModelFile) {
        if (part.length() != file.bytes || sha256File(part) != file.sha256) {
            part.delete()
            error("校验失败：${file.path}（体量或 sha256 对不上）")
        }
        target.delete()
        if (!part.renameTo(target)) {
            part.delete()
            error("落盘失败：${file.path}")
        }
    }

    private fun copyAsset(file: LocalModelFile, spec: LocalModelSpec, sink: OutputStream, done: Long): Long {
        val input = assetProvider?.invoke(file.assetPath ?: error("模型内置配置资产路径为空"))
            ?: error("缺少模型内置配置资产：${file.assetPath}")
        return input.use { source -> copyStream(source, sink, done, spec.totalBytes, file.path) }
    }

    private fun downloadRemote(file: LocalModelFile, spec: LocalModelSpec, part: File, done: Long): Long {
        val offset = resumeOffset(part, file)
        if (offset == 0L && part.exists()) part.delete()
        val request = Request.Builder().url(urlOf(spec, file.path)).apply {
            if (offset > 0) header("Range", "bytes=$offset-")
        }.build()
        return client.newCall(request).execute().use { resp ->
            consumeRemote(resp, file, spec, part, done, offset)
        }
    }

    @Suppress("LongParameterList")
    private fun consumeRemote(
        resp: Response,
        file: LocalModelFile,
        spec: LocalModelSpec,
        part: File,
        done: Long,
        offset: Long,
    ): Long {
        if (offset > 0 && resp.code == 206) return appendRange(resp, file, spec, part, done, offset)
        if (offset > 0 && resp.code == 416) {
            part.delete()
            error("续传被服务端拒绝（HTTP 416）：${file.path}")
        }
        if (!resp.isSuccessful) error("下载失败 HTTP ${resp.code}：${file.path}")
        part.delete()
        return part.outputStream().use { sink ->
            copyStream(resp.body.byteStream(), sink, done, spec.totalBytes, file.path)
        }
    }

    @Suppress("LongParameterList")
    private fun appendRange(
        resp: Response,
        file: LocalModelFile,
        spec: LocalModelSpec,
        part: File,
        done: Long,
        offset: Long,
    ): Long {
        if (contentRangeStart(resp.header("Content-Range")) != offset) {
            part.delete()
            error("续传响应起点不符：${file.path}")
        }
        return FileOutputStream(part, true).use { sink ->
            copyStream(resp.body.byteStream(), sink, done + offset, spec.totalBytes, file.path)
        }
    }

    private fun resumeOffset(part: File, file: LocalModelFile): Long =
        if (part.isFile && part.length() in 1 until file.bytes) part.length() else 0L

    private fun contentRangeStart(header: String?): Long? {
        val match = Regex("^bytes\\s+(\\d+)-").find(header ?: return null) ?: return null
        return match.groupValues[1].toLongOrNull()
    }

    private fun copyStream(input: InputStream, sink: OutputStream, done: Long, total: Long, path: String): Long {
        var current = done
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            sink.write(buffer, 0, read)
            current += read
            onProgress?.invoke(current, total, path)
        }
        return current
    }

    private fun LocalModelFile.matches(root: File): Boolean {
        val f = File(root, path)
        return f.isFile && f.length() == bytes && sha256File(f) == sha256
    }

    private fun urlOf(spec: LocalModelSpec, path: String): String = buildString {
        append(spec.baseUrl.trimEnd('/'))
        for (segment in path.split('/')) {
            append('/')
            append(URLEncoder.encode(segment, "UTF-8").replace("+", "%20"))
        }
    }
}
