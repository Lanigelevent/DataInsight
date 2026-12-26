package zcx.datainsight.platform.ocr

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.RectF
import androidx.core.graphics.createBitmap
import kotlin.math.max
import kotlin.math.roundToInt

/** WMF 渲染：先用小图取内容包围盒，再按紧边距重绘到目标尺寸，避免大留白把公式文字压小。 */
internal object WmfRenderer {
    private const val POSITION_MAX = 192
    private const val OCR_MAX = 1800
    private const val MARGIN_RATIO = 0.06f

    fun render(bytes: ByteArray): Bitmap? {
        val header = wmfHeader(bytes) ?: return null
        val bounds = header.bounds
        if (bounds.width <= 0 || bounds.height <= 0) return null
        val logical = RectF(bounds.left.toFloat(), bounds.top.toFloat(), bounds.right.toFloat(), bounds.bottom.toFloat())
        val preview = renderTo(bytes, header, logical, POSITION_MAX) ?: return null
        val content = contentRect(preview)
        if (content == null) {
            preview.recycle()
            return null
        }
        val tight = expandToLogical(content, preview.width, preview.height, logical)
        preview.recycle()
        return renderTo(bytes, header, tight, OCR_MAX)
    }

    private fun renderTo(bytes: ByteArray, header: WmfHeader, view: RectF, maxDimension: Int): Bitmap? {
        val scale = maxDimension.toFloat() / max(view.width(), view.height())
        val width = max(1, (view.width() * scale).roundToInt())
        val height = max(1, (view.height() * scale).roundToInt())
        val bitmap = createBitmap(width, height)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        val drawn = runCatching { WmfPainter(bytes, header).paint(canvas, view) }
        if (drawn.isFailure) {
            bitmap.recycle()
            return null
        }
        return bitmap
    }

    private fun contentRect(bitmap: Bitmap): Rect? {
        val width = bitmap.width
        val height = bitmap.height
        val pixels = IntArray(width * height)
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        var left = width
        var top = height
        var right = -1
        var bottom = -1
        for (index in pixels.indices) {
            if ((pixels[index] and 0xFFFFFF) == 0xFFFFFF) continue
            val x = index % width
            val y = index / width
            if (x < left) left = x
            if (x > right) right = x
            if (y < top) top = y
            if (y > bottom) bottom = y
        }
        return if (right < left) null else Rect(left, top, right + 1, bottom + 1)
    }

    private fun expandToLogical(content: Rect, previewW: Int, previewH: Int, logical: RectF): RectF {
        val sx = logical.width() / previewW
        val sy = logical.height() / previewH
        val left = logical.left + content.left * sx
        val top = logical.top + content.top * sy
        val right = logical.left + content.right * sx
        val bottom = logical.top + content.bottom * sy
        val margin = max(right - left, bottom - top) * MARGIN_RATIO
        return RectF(left - margin, top - margin, right + margin, bottom + margin)
    }
}
