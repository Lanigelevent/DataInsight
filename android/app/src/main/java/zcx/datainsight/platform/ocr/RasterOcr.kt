@file:SuppressLint("ExifInterface")

package zcx.datainsight.platform.ocr

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import androidx.core.graphics.scale
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import zcx.datainsight.platform.OcrRecognize

/** 光栅图 OCR：文字为空或过短时，对小图做一次放大重试（细字标签常需这一档才检出）。 */
internal object RasterOcr {
    private const val RETRY_TEXT_LENGTH = 8
    private const val TARGET_MAX_DIM = 1600
    private const val MAX_UPSCALE = 2.5f

    fun recognize(context: Context, bytes: ByteArray, name: String): String {
        val suffix = name.substringAfterLast('.', "img").lowercase().let { ".$it" }
        val file = File.createTempFile("docx-ocr-", suffix, context.cacheDir)
        try {
            file.writeBytes(bytes)
            val first = runCatching { OcrRecognize.recognize(context, file, chinese = true).fullText.trim() }
                .getOrDefault("")
            if (first.length >= RETRY_TEXT_LENGTH) return first
            val upscaled = runCatching { upscale(context, file) }.getOrNull() ?: return first
            try {
                val second = runCatching { OcrRecognize.recognize(context, upscaled, chinese = true).fullText.trim() }
                    .getOrDefault("")
                return if (second.length > first.length) second else first
            } finally {
                upscaled.delete()
            }
        } finally {
            file.delete()
        }
    }

    private fun upscale(context: Context, source: File): File? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(source.path, bounds)
        val maxDim = max(bounds.outWidth, bounds.outHeight)
        if (maxDim <= 0) return null
        val scale = min(MAX_UPSCALE, TARGET_MAX_DIM.toFloat() / maxDim)
        if (scale <= 1.15f) return null
        val decoded = BitmapFactory.decodeFile(source.path) ?: return null
        val rotated = rotateByExif(source, decoded)
        val width = max(1, (rotated.width * scale).roundToInt())
        val height = max(1, (rotated.height * scale).roundToInt())
        val scaled = rotated.scale(width, height)
        val out = File.createTempFile("docx-ocr-up-", ".png", context.cacheDir)
        val written = runCatching {
            FileOutputStream(out).use { scaled.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }.getOrDefault(false)
        if (scaled !== rotated) scaled.recycle()
        if (rotated !== decoded) rotated.recycle()
        decoded.recycle()
        if (!written) {
            out.delete()
            return null
        }
        return out
    }

    private fun rotateByExif(source: File, bitmap: Bitmap): Bitmap {
        val orientation = runCatching {
            ExifInterface(source.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }
}
