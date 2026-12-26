package zcx.datainsight.platform.ocr

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.RectF
import androidx.core.graphics.createBitmap
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.roundToInt

/** EMF 渲染：读 EMR_HEADER 的设备边界，按最大边 1800px 出图供 ML Kit OCR。 */
internal object EmfRenderer {
    private const val OCR_MAX = 1800
    private const val MARGIN = 2f
    private const val SIGNATURE = 0x464D4520

    fun render(bytes: ByteArray): Bitmap? {
        val header = readHeader(bytes) ?: return null
        val view = RectF(
            header.left - MARGIN,
            header.top - MARGIN,
            header.right + MARGIN,
            header.bottom + MARGIN,
        )
        if (view.width() <= 0f || view.height() <= 0f) return null
        val scale = OCR_MAX.toFloat() / max(view.width(), view.height())
        val width = max(1, (view.width() * scale).roundToInt())
        val height = max(1, (view.height() * scale).roundToInt())
        val bitmap = createBitmap(width, height)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        val ok = runCatching { EmfPainter(bytes, header, view).paint(canvas) }.isSuccess
        if (!ok) {
            bitmap.recycle()
            return null
        }
        return bitmap
    }

    private fun readHeader(bytes: ByteArray): EmfHeaderInfo? {
        if (bytes.size < 88) return null
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        if (bb.getInt(0) != 1 || bb.getInt(40) != SIGNATURE) return null
        val left = bb.getInt(8)
        val top = bb.getInt(12)
        val right = bb.getInt(16)
        val bottom = bb.getInt(20)
        if (right <= left || bottom <= top) return null
        if (!inRange(left, -200_000, 200_000) || !inRange(top, -200_000, 200_000)) return null
        if (!inRange(right, -200_000, 200_000) || !inRange(bottom, -200_000, 200_000)) return null
        return EmfHeaderInfo(left, top, right, bottom)
    }

    private fun inRange(value: Int, min: Int, max: Int): Boolean = value in min..max
}
