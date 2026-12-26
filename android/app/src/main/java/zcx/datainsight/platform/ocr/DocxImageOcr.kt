package zcx.datainsight.platform.ocr

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Bitmap.CompressFormat
import java.io.File
import java.io.FileOutputStream
import zcx.datainsight.platform.OcrRecognize
import zcx.datainsight.platform.dataset.DocxImageEntry
import zcx.datainsight.platform.dataset.DocxImages

data class DocxOcrResult(
    val text: String,
    val attempted: Int,
    val recognized: Int,
    val empty: Int,
    val failed: Int,
    val unsupported: Int,
    val skippedByCap: Int,
    val vectorCount: Int = 0,
) {
    fun notice(): String = buildString {
        if (attempted == 0 && unsupported == 0 && skippedByCap == 0) return@buildString
        append("；内嵌图片 OCR $attempted 张")
        if (vectorCount > 0) append("（含矢量图 $vectorCount 张）")
        if (empty > 0) append("，$empty 张无文字")
        if (failed > 0) append("，$failed 张失败")
        if (unsupported > 0) append("，$unsupported 张无法渲染")
        if (skippedByCap > 0) append("，$skippedByCap 张因上限未 OCR")
    }
}

/** 把 DOCX 引用的光栅图与 WMF/EMF 矢量图都交给本机 ML Kit；WMF 另带坐标重排文字兜底。 */
object DocxImageOcr {
    private const val MAX_IMAGES = 80

    fun append(context: Context, docx: ByteArray, baseText: String): DocxOcrResult {
        val set = DocxImages.referenced(docx)
        if (set.entries.isEmpty() && set.unsupportedCount == 0) {
            return DocxOcrResult(baseText, 0, 0, 0, 0, 0, 0)
        }
        val out = StringBuilder(baseText)
        var recognized = 0
        var empty = 0
        var failed = 0
        var renderFailed = 0
        val taken = set.entries.take(MAX_IMAGES)
        for ((index, entry) in taken.withIndex()) {
            val outcome = if (entry.vector) vectorOutcome(context, entry) else rasterOutcome(context, entry)
            when (outcome.kind) {
                OutcomeKind.RENDER_FAILED -> {
                    renderFailed += 1
                    out.append("\n\n【内嵌图片 ${index + 1}：矢量图渲染失败】")
                }
                OutcomeKind.FAILED -> {
                    failed += 1
                    out.append("\n\n【内嵌图片 ${index + 1}：OCR 失败】")
                }
                OutcomeKind.EMPTY -> {
                    empty += 1
                    out.append("\n\n【内嵌图片 ${index + 1}：未识别到文字】")
                }
                OutcomeKind.TEXT -> {
                    recognized += 1
                    out.append("\n\n【内嵌图片 ${index + 1} OCR】\n").append(outcome.text)
                }
            }
        }
        return DocxOcrResult(
            text = out.toString(),
            attempted = taken.size,
            recognized = recognized,
            empty = empty,
            failed = failed,
            unsupported = set.unsupportedCount + renderFailed,
            skippedByCap = (set.entries.size - taken.size).coerceAtLeast(0),
            vectorCount = taken.count { it.vector },
        )
    }

    private enum class OutcomeKind { TEXT, EMPTY, FAILED, RENDER_FAILED }

    private data class Outcome(val kind: OutcomeKind, val text: String = "")

    private fun rasterOutcome(context: Context, entry: DocxImageEntry): Outcome {
        val result = runCatching { RasterOcr.recognize(context, entry.bytes, entry.name) }
        val text = result.getOrNull() ?: return Outcome(OutcomeKind.FAILED)
        return if (text.isEmpty()) Outcome(OutcomeKind.EMPTY) else Outcome(OutcomeKind.TEXT, text)
    }

    private fun vectorOutcome(context: Context, entry: DocxImageEntry): Outcome {
        val bitmap = runCatching { VectorImageRenderer.render(entry.name, entry.bytes) }.getOrNull()
            ?: return Outcome(OutcomeKind.RENDER_FAILED)
        val recognized = try {
            runCatching { ocrBitmap(context, bitmap) }
        } finally {
            bitmap.recycle()
        }
        if (recognized.isFailure) return Outcome(OutcomeKind.FAILED)
        val ocrText = recognized.getOrDefault("").trim()
        val direct = if (entry.name.endsWith(".wmf", ignoreCase = true)) {
            runCatching { WmfTextExtractor.extract(entry.bytes) }.getOrDefault("").trim()
        } else {
            ""
        }
        val combined = buildString {
            if (ocrText.isNotEmpty()) append(ocrText)
            if (direct.isNotEmpty()) {
                if (isNotEmpty()) append('\n')
                append("矢量文字：").append(direct)
            }
        }
        return if (combined.isEmpty()) Outcome(OutcomeKind.EMPTY) else Outcome(OutcomeKind.TEXT, combined)
    }

    private fun ocrBitmap(context: Context, bitmap: Bitmap): String {
        val file = File.createTempFile("docx-vec-", ".png", context.cacheDir)
        try {
            val ok = FileOutputStream(file).use { bitmap.compress(CompressFormat.PNG, 100, it) }
            if (!ok) return ""
            return OcrRecognize.recognize(context, file, chinese = true).fullText.trim()
        } finally {
            file.delete()
        }
    }
}
