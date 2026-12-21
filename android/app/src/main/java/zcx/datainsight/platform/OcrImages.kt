package zcx.datainsight.platform

import android.content.Context
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** 一张留在本机的原图（只带**文件名与体量**，绝对路径不外流——与导出件同一口径）。 */
data class OcrImage(val name: String, val bytes: Long, val modifiedMs: Long)

/**
 * 原图落在应用私有目录 `files/ocr/` 的**执行**那一半：读目录、按 [OcrRetention] 的裁决删、
 * 把选择器给的流写进来。决策不在这里（住在 [OcrRetention]，能在 JVM 里逐条正反两试）。
 *
 * 三条硬规矩，都对应 D3-D-056 第 5 条：
 *   ① **只删自己前缀的文件**——[OcrRetention.isOurs] 不认的名字，代码里没有任何路径能删掉它；
 *   ② 写失败/半份**当场删**，不留一张坏图占配额（与收件箱同形）；
 *   ③ 拒收时把 [OcrRetention.OcrPlan.reason] 原样交给界面——**不替它换个说法**。
 *
 * 图片永远不进引擎、不进 `app.zip`、不进诊断包：引擎只收到重建出来的文本（D3-D-056 第 4 条）。
 */
object OcrImages {
    const val DirName = "ocr"
    private const val BufferSize = 64 * 1024

    fun dir(context: Context): File = File(context.filesDir, DirName)

    /** 目录里现在有什么（读不到就当空——但 [plan] 会带上这个事实，不静默当"没有"）。 */
    fun list(context: Context): List<OcrImage> {
        val root = dir(context)
        val files = runCatching { root.listFiles()?.toList() ?: emptyList() }.getOrDefault(emptyList())
        return files.filter { it.isFile }.map { OcrImage(it.name, it.length(), it.lastModified()) }
    }

    /**
     * 现在的留存状况由调用方自己数：`list(context).count { OcrRetention.isOurs(it.name) }`。
     * 这里曾经有一个 `status()` 顺手返回"几张 / 几字节"，被 detekt 的 `TooManyFunctions`（11）
     * 判成"这个 object 又多背了一格职责"——它确实只是两行表达式，不值得占一处 API 面。
     */
    private fun entries(context: Context): List<OcrEntry> =
        list(context).map { OcrEntry(it.name, it.modifiedMs, it.bytes) }

    /** 先按裁决剪（过期/超量），再决定收不收这张新图；返回落盘后的文件名。 */
    fun store(context: Context, source: InputStream, suggestedName: String, bytes: Long): String {
        val root = dir(context)
        if (!root.exists() && !root.mkdirs()) error("图片暂存目录建不出来：${root.name}")
        val plan = OcrRetention.plan(entries(context), bytes, System.currentTimeMillis())
        if (!plan.accept) {
            pruneNames(root, plan.toDelete)
            error(plan.reason)
        }
        pruneNames(root, plan.toDelete)
        val name = uniqueName(root, suggestedName)
        val target = File(root, name)
        val written = try {
            source.use { input -> target.outputStream().use { sink -> pump(input, sink) } }
        } catch (err: Exception) {
            target.delete() // 半份图不许留在机上占配额
            throw err
        }
        if (written == 0L) {
            target.delete()
            error("这张图是空的（0 字节），没有可识别的内容")
        }
        return name
    }

    /** 边拷边计数：超上限立刻停并抛错（调用方删半份）。 */
    private fun pump(source: InputStream, sink: OutputStream): Long {
        var total = 0L
        val buffer = ByteArray(BufferSize)
        while (true) {
            val read = source.read(buffer)
            if (read < 0) break
            total += read
            if (total > OcrRetention.MaxBytes) {
                error("这张图超过 ${OcrRetention.MaxBytes / 1024 / 1024}MB 上限，请先在原工具里截出需要的那部分")
            }
            sink.write(buffer, 0, read)
        }
        return total
    }

    /** 同名不覆盖：加 `-2`、`-3` 递增（与收件箱那份命名同一形状）。 */
    private fun uniqueName(root: File, suggested: String): String {
        val clean = suggested.substringAfterLast('/').substringAfterLast('\\').ifBlank { "image" }
        val base = clean.substringBeforeLast('.', clean)
        val ext = if (clean.contains('.')) "." + clean.substringAfterLast('.') else ".jpg"
        var candidate = "${OcrRetention.Prefix}$base$ext"
        var index = 2
        while (File(root, candidate).exists()) {
            candidate = "${OcrRetention.Prefix}$base-$index$ext"
            index += 1
        }
        return candidate
    }

    /** 按名字删：只删带前缀的，其余一律不动（哪怕裁决里混进了别的名字）。 */
    fun pruneNames(root: File, names: List<String>) {
        for (name in names) {
            if (!OcrRetention.isOurs(name) || name.contains('/') || name.contains('\\')) continue
            runCatching { File(root, name).takeIf { it.isFile }?.delete() }
        }
    }

    /** 到点该剪的剪掉（启动时与每次落盘后各调一次）。 */
    fun prune(context: Context) {
        val now = System.currentTimeMillis()
        pruneNames(
            dir(context),
            entries(context).filter { OcrRetention.isOurs(it.name) && now - it.modifiedMs > OcrRetention.MaxAgeMs }.map { it.name },
        )
    }

    /** 设置页那个「清除已存图片」：一次删光我们自己那一份，返回删掉几张。 */
    fun clearAll(root: File): Int {
        val files = runCatching { root.listFiles()?.toList() ?: emptyList() }.getOrDefault(emptyList())
        var removed = 0
        for (file in files) {
            if (!file.isFile || !OcrRetention.isOurs(file.name)) continue
            if (runCatching { file.delete() }.getOrDefault(false)) removed += 1
        }
        return removed
    }

    /** 落盘文件名带时间戳，方便"同一张图重跑"时认得出哪份是哪份。 */
    fun suggestedName(title: String): String {
        val safe = title.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.take(24).ifBlank { "image" }
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        return "$safe-$stamp"
    }
}
