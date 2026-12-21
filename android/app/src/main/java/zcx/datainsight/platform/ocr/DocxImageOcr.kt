package zcx.datainsight.platform.ocr

import android.content.Context
import java.io.File
import zcx.datainsight.platform.OcrRecognize
import zcx.datainsight.platform.dataset.DocxImages

data class DocxOcrResult(
    val text: String,
    val attempted: Int,
    val recognized: Int,
    val empty: Int,
    val failed: Int,
    val unsupported: Int,
    val skippedByCap: Int,
) {
    fun notice(): String = buildString {
        if (attempted == 0 && unsupported == 0 && skippedByCap == 0) return@buildString
        append("；内嵌图片 OCR $attempted 张")
        if (empty > 0) append("，$empty 张无文字")
        if (failed > 0) append("，$failed 张失败")
        if (unsupported > 0) append("，$unsupported 张矢量图未 OCR")
        if (skippedByCap > 0) append("，$skippedByCap 张因上限未 OCR")
    }
}

/** 把 DOCX 引用的 PNG/JPEG 交给本机 ML Kit；失败与矢量图都如实计数，不静默丢件。 */
object DocxImageOcr {
    private const val MAX_IMAGES = 80

    fun append(context: Context, docx: ByteArray, baseText: String): DocxOcrResult {
        val set = DocxImages.referenced(docx)
        if (set.images.isEmpty() && set.unsupportedCount == 0) {
            return DocxOcrResult(baseText, 0, 0, 0, 0, 0, 0)
        }
        val out = StringBuilder(baseText)
        var recognized = 0
        var empty = 0
        var failed = 0
        val taken = set.images.take(MAX_IMAGES)
        for ((index, image) in taken.withIndex()) {
            val suffix = image.name.substringAfterLast('.', "img").lowercase().let { ".$it" }
            val file = File.createTempFile("docx-ocr-", suffix, context.cacheDir)
            try {
                file.writeBytes(image.bytes)
                val text = OcrRecognize.recognize(context, file, chinese = true).fullText.trim()
                if (text.isEmpty()) {
                    empty += 1
                    out.append("\n\n【内嵌图片 ${index + 1}：未识别到文字】")
                } else {
                    recognized += 1
                    out.append("\n\n【内嵌图片 ${index + 1} OCR】\n").append(text)
                }
            } catch (_: Exception) {
                failed += 1
                out.append("\n\n【内嵌图片 ${index + 1}：OCR 失败】")
            } finally {
                file.delete()
            }
        }
        return DocxOcrResult(
            text = out.toString(),
            attempted = taken.size,
            recognized = recognized,
            empty = empty,
            failed = failed,
            unsupported = set.unsupportedCount,
            skippedByCap = (set.images.size - taken.size).coerceAtLeast(0),
        )
    }
}
