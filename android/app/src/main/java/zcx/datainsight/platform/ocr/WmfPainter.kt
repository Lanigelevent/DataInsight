package zcx.datainsight.platform.ocr

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import androidx.core.graphics.withScale
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max

/** WMF（含 MathType 等式与矢量示意图）的端上 Canvas 播放器：坐标按 logical 单位绘制，由 Canvas 矩阵缩放。 */
@Suppress("TooManyFunctions")
internal class WmfPainter(private val bytes: ByteArray, private val header: WmfHeader) {
    private val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    private val objects = WmfObjectTable()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private var font = WmfFont(16, 400, false, 0, "")
    private var pen = WmfPen(Color.BLACK, 1f, 0)
    private var brush = WmfBrush(Color.WHITE, 0)
    private var textColor = Color.BLACK
    private var textAlign = 0
    private var currentX = 0f
    private var currentY = 0f

    fun paint(canvas: Canvas, view: RectF) {
        if (view.width() <= 0f || view.height() <= 0f) return
        val bitmapW = canvas.width.toFloat()
        val bitmapH = canvas.height.toFloat()
        canvas.withScale(bitmapW / view.width(), bitmapH / view.height()) {
            translate(-view.left, -view.top)
            play(this)
        }
    }

    private fun play(canvas: Canvas) {
        var offset = header.recordsStart
        var guard = 0
        while (offset + 6 <= bytes.size && guard < MAX_RECORDS) {
            val words = bb.getInt(offset)
            val type = bb.getShort(offset + 4).toInt() and 0xFFFF
            val valid = words >= 3 && offset + words * 2 <= bytes.size && type != 0
            if (!valid) break
            val body = offset + 6
            val length = words * 2 - 6
            if (!handleState(type, body, length)) draw(canvas, type, body, length)
            offset += words * 2
            guard += 1
        }
    }

    private fun handleState(type: Int, body: Int, length: Int): Boolean = when (type) {
        0x012D -> { select(bb.getShort(body).toInt() and 0xFFFF); true }
        0x01F0 -> { objects.remove(bb.getShort(body).toInt() and 0xFFFF); true }
        0x02FA -> { createPen(body); true }
        0x02FB -> { createFont(body, length); true }
        0x02FC -> { createBrush(body); true }
        0x012E -> { textAlign = bb.getShort(body).toInt() and 0xFFFF; true }
        0x0209 -> { textColor = colorRef(bb.getInt(body)); true }
        0x0214 -> { currentY = bb.getShort(body).toFloat(); currentX = bb.getShort(body + 2).toFloat(); true }
        0x0626, 0x0102, 0x0201, 0x0103, 0x0104, 0x020B, 0x020C, 0x0234, 0x0035, 0x00F7 -> true
        else -> false
    }

    private fun draw(canvas: Canvas, type: Int, body: Int, length: Int) {
        when (type) {
            0x0213 -> drawLineTo(canvas, body)
            0x0325 -> drawPoly(canvas, body, length, close = false)
            0x0324 -> drawPoly(canvas, body, length, close = true)
            0x0A32 -> drawExtTextOut(canvas, body, length)
            0x0521 -> drawTextOut(canvas, body, length)
        }
    }

    private fun select(handle: Int) {
        when (val obj = objects.get(handle)) {
            is WmfObject.Font -> font = obj.font
            is WmfObject.Pen -> pen = obj.pen
            is WmfObject.Brush -> brush = obj.brush
            null -> Unit
        }
    }

    private fun createPen(body: Int) {
        val style = bb.getShort(body).toInt() and 0xFFFF
        val width = abs(bb.getShort(body + 2).toInt()).toFloat()
        val color = colorRef(bb.getInt(body + 6))
        objects.create(WmfObject.Pen(WmfPen(color, width, style and 0x0F)))
    }

    private fun createFont(body: Int, length: Int) {
        val height = bb.getShort(body).toInt()
        val weight = bb.getShort(body + 8).toInt() and 0xFFFF
        val italic = (bytes[body + 10].toInt() and 0xFF) != 0
        val charset = bytes[body + 13].toInt() and 0xFF
        val faceLength = max(0, minOf(32, length - 18))
        val face = decodeWmfFace(bytes, body + 18, faceLength)
        objects.create(WmfObject.Font(WmfFont(height, weight, italic, charset, face)))
    }

    private fun createBrush(body: Int) {
        val style = bb.getShort(body).toInt() and 0xFFFF
        val color = colorRef(bb.getInt(body + 2))
        objects.create(WmfObject.Brush(WmfBrush(color, style)))
    }

    private fun drawLineTo(canvas: Canvas, body: Int) {
        val y = bb.getShort(body).toFloat()
        val x = bb.getShort(body + 2).toFloat()
        prepareStroke()
        canvas.drawLine(currentX, currentY, x, y, stroke)
        currentX = x
        currentY = y
    }

    private fun drawPoly(canvas: Canvas, body: Int, length: Int, close: Boolean) {
        val count = bb.getShort(body).toInt() and 0xFFFF
        if (count < 2 || length < 2 + count * 4) return
        val path = Path()
        for (index in 0 until count) {
            val x = bb.getShort(body + 2 + index * 4).toFloat()
            val y = bb.getShort(body + 4 + index * 4).toFloat()
            if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        if (close) {
            path.close()
            if (brush.style == 0) {
                fill.color = brush.color
                canvas.drawPath(path, fill)
            }
        }
        prepareStroke()
        canvas.drawPath(path, stroke)
    }

    private fun drawExtTextOut(canvas: Canvas, body: Int, length: Int) {
        if (length < 8) return
        val y = bb.getShort(body).toFloat()
        val x = bb.getShort(body + 2).toFloat()
        val count = bb.getShort(body + 4).toInt() and 0xFFFF
        val options = bb.getShort(body + 6).toInt() and 0xFFFF
        var pos = 8
        if ((options and 0x6) != 0) pos += 8
        if (count <= 0 || count > 4096 || pos + count > length) return
        val glyphs = SymbolEncoding.decode(bytes, body + pos, count, wmfCharset(font))
        if (glyphs.isEmpty()) return
        val dxPos = (pos + count + 1) and 1.inv()
        val dx = if (dxPos + count * 2 <= length) readDx(body + dxPos, count) else IntArray(0)
        prepareText()
        val joined = glyphs.joinToString("") { it.text }
        val updateCp = (textAlign and 0x1) != 0
        val baseX = if (updateCp) currentX else x
        val baseY = if (updateCp) currentY else y
        val width = if (dx.isNotEmpty()) dx.sum().toFloat() else text.measureText(joined)
        val drawX = adjustedX(baseX, width)
        val baseline = baseY + baselineLift(textAlign, abs(font.height).toFloat())
        if (dx.isNotEmpty()) drawDxGlyphs(canvas, glyphs, dx, drawX, baseline)
        else canvas.drawText(joined, drawX, baseline, text)
        if (updateCp) currentX = baseX + width
    }

    private fun drawDxGlyphs(canvas: Canvas, glyphs: List<TextGlyph>, dx: IntArray, drawX: Float, baseline: Float) {
        val prefix = IntArray(dx.size + 1)
        for (index in dx.indices) prefix[index + 1] = prefix[index] + dx[index]
        for (glyph in glyphs) {
            val index = minOf(glyph.byteOffset, dx.size)
            canvas.drawText(glyph.text, drawX + prefix[index], baseline, text)
        }
    }

    private fun drawTextOut(canvas: Canvas, body: Int, length: Int) {
        if (length < 6) return
        val count = bb.getShort(body).toInt() and 0xFFFF
        if (count <= 0 || count > 4096) return
        val pos = 2 + ((count + 1) and 1.inv())
        if (pos + 4 > length || 2 + count > pos) return
        val y = bb.getShort(body + pos).toFloat()
        val x = bb.getShort(body + pos + 2).toFloat()
        val textValue = SymbolEncoding.text(bytes, body + 2, count, wmfCharset(font))
        if (textValue.isEmpty()) return
        prepareText()
        val width = text.measureText(textValue)
        canvas.drawText(textValue, adjustedX(x, width), y + baselineLift(textAlign, abs(font.height).toFloat()), text)
    }

    private fun readDx(start: Int, count: Int): IntArray =
        IntArray(count) { index -> bb.getShort(start + index * 2).toInt() }

    private fun adjustedX(x: Float, width: Float): Float = when (textAlign and 0x6) {
        0x6 -> x - width / 2f
        0x2 -> x - width
        else -> x
    }

    private fun baselineLift(align: Int, height: Float): Float {
        if ((align and 0x18) == 0x18) return 0f
        return if ((align and 0x8) != 0) 0f else height * 0.8f
    }

    private fun prepareStroke() {
        stroke.color = pen.color
        stroke.strokeWidth = if (pen.width <= 0.01f) 1f else pen.width
    }

    private fun prepareText() {
        text.color = textColor
        text.textSize = abs(font.height).toFloat().coerceAtLeast(1f)
        val style = when {
            font.weight >= 600 && font.italic -> Typeface.BOLD_ITALIC
            font.weight >= 600 -> Typeface.BOLD
            font.italic -> Typeface.ITALIC
            else -> Typeface.NORMAL
        }
        val face = font.face.lowercase()
        val family = when {
            face.contains("system") || face.contains("arial") -> "sans-serif"
            else -> "serif"
        }
        text.typeface = Typeface.create(family, style)
    }

    private companion object {
        const val MAX_RECORDS = 100_000
    }
}
