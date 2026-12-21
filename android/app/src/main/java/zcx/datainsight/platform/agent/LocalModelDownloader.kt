package zcx.datainsight.platform.agent

import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * 端侧模型下载器（5.2）：按清单逐文件下载到应用私有目录，逐文件 sha256 校验，
 * 全部通过后写 `.ready` 标记；模型不入 APK，失败只留已完成文件，不写标记。
 */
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
            part.delete()
            part.outputStream().use { sink ->
                done = if (file.assetPath != null) {
                    copyAsset(file, spec, sink, done)
                } else {
                    downloadRemote(file, spec, sink, done)
                }
            }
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
        val bad = spec.verifyAll(root)
        if (bad.isNotEmpty()) error("下载后核验失败：${bad.joinToString("、")}")
        spec.writeReadyMarker(root)
        spec.status(root)
    }

    private fun copyAsset(file: LocalModelFile, spec: LocalModelSpec, sink: OutputStream, done: Long): Long {
        val input = assetProvider?.invoke(file.assetPath ?: error("模型内置配置资产路径为空"))
            ?: error("缺少模型内置配置资产：${file.assetPath}")
        return input.use { source -> copyStream(source, sink, done, spec.totalBytes, file.path) }
    }

    private fun downloadRemote(file: LocalModelFile, spec: LocalModelSpec, sink: OutputStream, done: Long): Long =
        client.newCall(Request.Builder().url(urlOf(spec, file.path)).build()).execute().use { resp ->
            if (!resp.isSuccessful) error("下载失败 HTTP ${resp.code}：${file.path}")
            copyStream(resp.body.byteStream(), sink, done, spec.totalBytes, file.path)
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
