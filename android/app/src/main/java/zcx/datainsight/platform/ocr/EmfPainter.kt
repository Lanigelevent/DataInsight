package zcx.datainsight.platform.ocr

import android.graphics.Bitmap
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
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** EMF（矢量工程图/示意图）的端上 Canvas 播放器：逻辑坐标经 world + window/viewport 映射到设备坐标后绘制。 */
@Suppress("TooManyFunctions")
internal class EmfPainter(
    private val bytes: ByteArray,
    private val header: EmfHeaderInfo,
    private val view: RectF,
) {
    private val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    private val objects = HashMap<Int, EmfObject>()
    private val saved = ArrayDeque<EmfSnapshot>()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val image = Paint(Paint.ANTI_ALIAS_FLAG).apply { isFilterBitmap = true }
    private var world = EmfAffine.IDENTITY
    private var winOrgX = 0f
    private var winOrgY = 0f
    private var winExtX = 1f
    private var winExtY = 1f
    private var viewOrgX = 0f
    private var viewOrgY = 0f
    private var viewExtX = 1f
    private var viewExtY = 1f
    private var pen: EmfPen? = EmfPen(Color.BLACK, 1f)
    private var brush: EmfBrush? = EmfBrush(Color.WHITE, 0)
    private var font = EmfFont(-12, 400, false, 0, "")
    private var textColor = Color.BLACK
    private var textAlign = 0
    private var currentX = 0f
    private var currentY = 0f
    private var path = Path()
    private var pathStarted = false
    private var buildingPath = false

    fun paint(canvas: Canvas) {
        canvas.withScale(canvas.width / view.width(), canvas.height / view.height()) {
            translate(-view.left, -view.top)
            play(this)
        }
    }

    private fun play(canvas: Canvas) {
        var offset = 0
        var guard = 0
        while (offset + 8 <= bytes.size && guard < MAX_RECORDS) {
            val type = bb.getInt(offset)
            val size = bb.getInt(offset + 4)
            val valid = size >= 8 && offset + size <= bytes.size && type != 14
            if (!valid) break
            val body = offset + 8
            val length = size - 8
            if (!handleState(canvas, type, body, length)) handleDraw(canvas, type, body, length)
            offset += size
            guard += 1
        }
    }

    private fun handleState(canvas: Canvas, type: Int, body: Int, length: Int): Boolean = when (type) {
        9, 10, 11, 12 -> { updateWindow(type, body); true }
        17, 18, 19, 20, 21, 23, 25, 26, 48, 49, 52, 70, 75, 98 -> true
        22, 24, 27 -> { updateTextState(type, body); true }
        33, 34, 35, 36 -> { updateTransform(type, body); true }
        37, 38, 39, 40, 82, 95 -> { updateObject(type, body, length); true }
        59, 60, 61, 62, 63, 64 -> { updatePath(canvas, type); true }
        else -> false
    }

    private fun updateWindow(type: Int, body: Int) {
        when (type) {
            9 -> { winExtX = safeExt(bb.getInt(body)); winExtY = safeExt(bb.getInt(body + 4)) }
            10 -> { winOrgX = bb.getInt(body).toFloat(); winOrgY = bb.getInt(body + 4).toFloat() }
            11 -> { viewExtX = bb.getInt(body).toFloat(); viewExtY = bb.getInt(body + 4).toFloat() }
            else -> { viewOrgX = bb.getInt(body).toFloat(); viewOrgY = bb.getInt(body + 4).toFloat() }
        }
    }

    private fun updateTextState(type: Int, body: Int) {
        when (type) {
            22 -> textAlign = bb.getInt(body)
            24 -> textColor = colorRef(bb.getInt(body))
            else -> moveTo(bb.getInt(body).toFloat(), bb.getInt(body + 4).toFloat())
        }
    }

    private fun updateTransform(type: Int, body: Int) {
        when (type) {
            33 -> saved.addLast(snapshot())
            34 -> restore(bb.getInt(body))
            35 -> world = readXform(body)
            else -> modifyWorld(body)
        }
    }

    private fun updateObject(type: Int, body: Int, length: Int) {
        when (type) {
            37 -> select(bb.getInt(body))
            38 -> createPen(body)
            39 -> createBrush(body)
            40 -> objects.remove(bb.getInt(body))
            82 -> createFont(body, length)
            else -> createExtPen(body)
        }
    }

    private fun updatePath(canvas: Canvas, type: Int) {
        when (type) {
            59 -> { path = Path(); pathStarted = false; buildingPath = true }
            60 -> { buildingPath = false }
            61 -> { if (pathStarted || buildingPath) path.close() }
            else -> paintPath(canvas, type)
        }
    }

    private fun handleDraw(canvas: Canvas, type: Int, body: Int, length: Int) {
        when (type) {
            15 -> drawPixel(canvas, body)
            42 -> drawOval(canvas, body)
            43 -> drawRect(canvas, body)
            54 -> drawLineTo(canvas, body)
            85 -> drawBezier16(canvas, body, length)
            86 -> drawPolygon16(canvas, body, length)
            87 -> drawPolyline16(canvas, body, length)
            88 -> drawBezierTo16(body, length)
            89 -> drawPolylineTo16(canvas, body, length)
            77 -> drawStretchBlt(canvas, body, length)
            84 -> drawText(canvas, body, length)
        }
    }

    private fun select(id: Int) {
        if ((id and 0x80000000.toInt()) != 0) {
            selectStock(id and 0xFFFF)
            return
        }
        when (val obj = objects[id]) {
            is EmfObject.Pen -> pen = obj.pen
            is EmfObject.Brush -> brush = obj.brush
            is EmfObject.Font -> font = obj.font
            null -> Unit
        }
    }

    private fun selectStock(code: Int) {
        when (code) {
            0 -> brush = EmfBrush(Color.WHITE, 0)
            1 -> brush = EmfBrush(Color.LTGRAY, 0)
            2 -> brush = EmfBrush(Color.GRAY, 0)
            3 -> brush = EmfBrush(Color.DKGRAY, 0)
            4 -> brush = EmfBrush(Color.BLACK, 0)
            5 -> brush = null
            6 -> pen = EmfPen(Color.WHITE, 1f)
            7 -> pen = EmfPen(Color.BLACK, 1f)
            8 -> pen = null
            in 10..17 -> font = EmfFont(-12, 400, false, 0, "System")
            else -> Unit
        }
    }

    private fun createPen(body: Int) {
        val id = bb.getInt(body)
        val width = abs(bb.getInt(body + 8)).toFloat()
        val color = colorRef(bb.getInt(body + 16))
        objects[id] = EmfObject.Pen(EmfPen(color, width))
    }

    private fun createBrush(body: Int) {
        val id = bb.getInt(body)
        val style = bb.getInt(body + 4)
        val color = colorRef(bb.getInt(body + 8))
        objects[id] = EmfObject.Brush(EmfBrush(color, style))
    }

    private fun createExtPen(body: Int) {
        val id = bb.getInt(body)
        val width = abs(bb.getInt(body + 24)).toFloat()
        val color = colorRef(bb.getInt(body + 32))
        objects[id] = EmfObject.Pen(EmfPen(color, width))
    }

    private fun createFont(body: Int, length: Int) {
        val id = bb.getInt(body)
        val height = bb.getInt(body + 4)
        val weight = bb.getInt(body + 20)
        val italic = (bytes[body + 24].toInt() and 0xFF) != 0
        val charset = bytes[body + 27].toInt() and 0xFF
        val faceLength = minOf(64, max(0, length - 32))
        val face = if (faceLength >= 2) {
            String(bytes, body + 32, faceLength, Charsets.UTF_16LE).substringBefore('\u0000')
        } else {
            ""
        }
        objects[id] = EmfObject.Font(EmfFont(height, weight, italic, charset, face))
    }

    private fun drawLineTo(canvas: Canvas, body: Int) {
        val x = bb.getInt(body).toFloat()
        val y = bb.getInt(body + 4).toFloat()
        drawSegment(canvas, currentX, currentY, x, y)
        currentX = x
        currentY = y
    }

    private fun drawPolyline16(canvas: Canvas, body: Int, length: Int) {
        val count = bb.getInt(body + 16)
        if (count < 2 || length < 20 + count * 4) return
        val pathValue = Path()
        var x = 0f
        var y = 0f
        for (index in 0 until count) {
            val px = bb.getShort(body + 20 + index * 4).toFloat()
            val py = bb.getShort(body + 22 + index * 4).toFloat()
            val dev = toDevice(px, py)
            if (index == 0) pathValue.moveTo(dev.x, dev.y) else pathValue.lineTo(dev.x, dev.y)
            x = px
            y = py
        }
        strokePath(canvas, pathValue)
        currentX = x
        currentY = y
    }

    private fun drawPolygon16(canvas: Canvas, body: Int, length: Int) {
        val count = bb.getInt(body + 16)
        if (count < 2 || length < 20 + count * 4) return
        val pathValue = Path()
        for (index in 0 until count) {
            val dev = toDevice(bb.getShort(body + 20 + index * 4).toFloat(), bb.getShort(body + 22 + index * 4).toFloat())
            if (index == 0) pathValue.moveTo(dev.x, dev.y) else pathValue.lineTo(dev.x, dev.y)
        }
        pathValue.close()
        paintPathValue(canvas, pathValue, fillFlag = true, strokeFlag = true)
    }

    private fun drawBezier16(canvas: Canvas, body: Int, length: Int) {
        val count = bb.getInt(body + 16)
        if (count < 4 || length < 20 + count * 4) return
        val pathValue = Path()
        val first = toDevice(bb.getShort(body + 20).toFloat(), bb.getShort(body + 22).toFloat())
        pathValue.moveTo(first.x, first.y)
        var index = 1
        while (index + 2 < count) {
            val p1 = toDevice(bb.getShort(body + 20 + index * 4).toFloat(), bb.getShort(body + 22 + index * 4).toFloat())
            val p2 = toDevice(bb.getShort(body + 20 + (index + 1) * 4).toFloat(), bb.getShort(body + 22 + (index + 1) * 4).toFloat())
            val p3 = toDevice(bb.getShort(body + 20 + (index + 2) * 4).toFloat(), bb.getShort(body + 22 + (index + 2) * 4).toFloat())
            pathValue.cubicTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y)
            index += 3
        }
        strokePath(canvas, pathValue)
    }

    private fun drawBezierTo16(body: Int, length: Int) {
        val count = bb.getInt(body + 16)
        if (count < 3 || length < 20 + count * 4) return
        appendPathStart()
        var index = 0
        var lastX = currentX
        var lastY = currentY
        while (index + 2 < count) {
            val p1 = toDevice(bb.getShort(body + 20 + index * 4).toFloat(), bb.getShort(body + 22 + index * 4).toFloat())
            val p2 = toDevice(bb.getShort(body + 20 + (index + 1) * 4).toFloat(), bb.getShort(body + 22 + (index + 1) * 4).toFloat())
            val lp3x = bb.getShort(body + 20 + (index + 2) * 4).toFloat()
            val lp3y = bb.getShort(body + 22 + (index + 2) * 4).toFloat()
            val p3 = toDevice(lp3x, lp3y)
            path.cubicTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y)
            lastX = lp3x
            lastY = lp3y
            index += 3
        }
        currentX = lastX
        currentY = lastY
    }

    private fun drawPolylineTo16(canvas: Canvas, body: Int, length: Int) {
        val count = bb.getInt(body + 16)
        if (count < 1 || length < 20 + count * 4) return
        val start = toDevice(currentX, currentY)
        if (buildingPath) {
            appendPathStart()
        }
        val pathValue = if (buildingPath) path else Path().apply { moveTo(start.x, start.y) }
        var lastX = currentX
        var lastY = currentY
        for (index in 0 until count) {
            lastX = bb.getShort(body + 20 + index * 4).toFloat()
            lastY = bb.getShort(body + 22 + index * 4).toFloat()
            val dev = toDevice(lastX, lastY)
            pathValue.lineTo(dev.x, dev.y)
        }
        if (!buildingPath) strokePath(canvas, pathValue)
        currentX = lastX
        currentY = lastY
    }

    private fun drawRect(canvas: Canvas, body: Int) {
        val rect = deviceRect(bb.getInt(body), bb.getInt(body + 4), bb.getInt(body + 8), bb.getInt(body + 12))
        val pathValue = Path().apply { addRect(rect, Path.Direction.CW) }
        paintPathValue(canvas, pathValue, fillFlag = true, strokeFlag = true)
    }

    private fun drawOval(canvas: Canvas, body: Int) {
        val rect = deviceRect(bb.getInt(body), bb.getInt(body + 4), bb.getInt(body + 8), bb.getInt(body + 12))
        val pathValue = Path().apply { addOval(rect, Path.Direction.CW) }
        paintPathValue(canvas, pathValue, fillFlag = true, strokeFlag = true)
    }

    private fun drawPixel(canvas: Canvas, body: Int) {
        val dev = toDevice(bb.getInt(body).toFloat(), bb.getInt(body + 4).toFloat())
        fill.color = colorRef(bb.getInt(body + 8))
        canvas.drawCircle(dev.x, dev.y, PIXEL_RADIUS, fill)
    }

    private fun drawText(canvas: Canvas, body: Int, length: Int) {
        if (length < 68) return
        val x = bb.getInt(body + 28).toFloat()
        val y = bb.getInt(body + 32).toFloat()
        val count = bb.getInt(body + 36)
        val offString = bb.getInt(body + 40)
        if (count <= 0 || count > 10_000) return
        val start = body + offString - 8
        if (start < 0 || start + count * 2 > bytes.size) return
        val value = String(bytes, start, count * 2, Charsets.UTF_16LE)
        val dev = toDevice(x, y)
        prepareText()
        val horizontal = textAlign and 0x6
        val width = text.measureText(value)
        val drawX = when (horizontal) {
            0x6 -> dev.x - width / 2f
            0x2 -> dev.x - width
            else -> dev.x
        }
        val baseline = if ((textAlign and 0x18) == 0x18) dev.y else dev.y + abs(font.height) * abs(scaleY()) * 0.8f
        canvas.drawText(value, drawX, baseline, text)
    }

    private fun drawStretchBlt(canvas: Canvas, body: Int, length: Int) {
        if (length < 100) return
        val offBmi = bb.getInt(body + 76)
        val cbBmi = bb.getInt(body + 80)
        val offBits = bb.getInt(body + 84)
        val cbBits = bb.getInt(body + 88)
        if (offBmi < 8 || offBits < 8) return
        if (cbBmi < 40 || cbBits <= 0) return
        val dib = EmfDib.decode(bytes, body + offBmi - 8, cbBmi, body + offBits - 8, cbBits) ?: return
        val bitmap = Bitmap.createBitmap(dib.pixels, dib.width, dib.height, Bitmap.Config.ARGB_8888)
        try {
            val xDest = bb.getInt(body + 16)
            val yDest = bb.getInt(body + 20)
            val cxDest = bb.getInt(body + 24)
            val cyDest = bb.getInt(body + 28)
            val a = toDevice(xDest.toFloat(), yDest.toFloat())
            val b = toDevice((xDest + cxDest).toFloat(), (yDest + cyDest).toFloat())
            var dest = RectF(min(a.x, b.x), min(a.y, b.y), max(a.x, b.x), max(a.y, b.y))
            val deviceBounds = RectF(header.left.toFloat(), header.top.toFloat(), header.right.toFloat(), header.bottom.toFloat())
            if (useFullBounds(dest)) dest = deviceBounds
            canvas.drawBitmap(bitmap, null, dest, image)
        } finally {
            bitmap.recycle()
        }
    }

    private fun useFullBounds(dest: RectF): Boolean {
        val huge = dest.width() > view.width() * 1.5f || dest.height() > view.height() * 1.5f
        val beforeView = dest.right <= view.left || dest.bottom <= view.top
        val afterView = dest.left >= view.right || dest.top >= view.bottom
        return huge || beforeView || afterView
    }

    private fun moveTo(x: Float, y: Float) {
        currentX = x
        currentY = y
        if (buildingPath) {
            val dev = toDevice(x, y)
            path.moveTo(dev.x, dev.y)
            pathStarted = true
        }
    }

    private fun appendPathStart() {
        if (pathStarted) return
        val dev = toDevice(currentX, currentY)
        path.moveTo(dev.x, dev.y)
        pathStarted = true
    }

    private fun paintPath(canvas: Canvas, marker: Int) {
        if (!pathStarted && path.isEmpty) return
        when (marker) {
            62 -> paintPathValue(canvas, path, fillFlag = true, strokeFlag = false)
            63 -> paintPathValue(canvas, path, fillFlag = true, strokeFlag = true)
            64 -> paintPathValue(canvas, path, fillFlag = false, strokeFlag = true)
        }
        path = Path()
        pathStarted = false
    }

    private fun paintPathValue(canvas: Canvas, value: Path, fillFlag: Boolean, strokeFlag: Boolean) {
        if (fillFlag && brush?.style == 0) {
            fill.color = brush?.color ?: Color.TRANSPARENT
            canvas.drawPath(value, fill)
        }
        if (strokeFlag && pen != null) {
            applyStroke()
            canvas.drawPath(value, stroke)
        }
        if (value === path) {
            path = Path()
            pathStarted = false
        }
    }

    private fun strokePath(canvas: Canvas, value: Path) {
        if (pen == null) return
        applyStroke()
        canvas.drawPath(value, stroke)
    }

    private fun drawSegment(canvas: Canvas, x0: Float, y0: Float, x1: Float, y1: Float) {
        if (pen == null) return
        val a = toDevice(x0, y0)
        val b = toDevice(x1, y1)
        applyStroke()
        canvas.drawLine(a.x, a.y, b.x, b.y, stroke)
    }

    private fun applyStroke() {
        val value = pen ?: return
        stroke.color = value.color
        stroke.strokeWidth = max(0.8f, value.width * averageScale())
    }

    private fun prepareText() {
        text.color = textColor
        text.textSize = (abs(font.height) * abs(scaleY())).coerceAtLeast(1f)
        val style = when {
            font.weight >= 600 && font.italic -> Typeface.BOLD_ITALIC
            font.weight >= 600 -> Typeface.BOLD
            font.italic -> Typeface.ITALIC
            else -> Typeface.NORMAL
        }
        val face = font.face.lowercase()
        val family = when {
            face.contains("times") || face.contains("serif") || face.contains("宋体") -> "serif"
            else -> "sans-serif"
        }
        text.typeface = Typeface.create(family, style)
    }

    private fun deviceRect(left: Int, top: Int, right: Int, bottom: Int): RectF {
        val a = toDevice(left.toFloat(), top.toFloat())
        val b = toDevice(right.toFloat(), bottom.toFloat())
        return RectF(min(a.x, b.x), min(a.y, b.y), max(a.x, b.x), max(a.y, b.y))
    }

    private fun toDevice(x: Float, y: Float): PointF {
        val wx = world.mapX(x, y)
        val wy = world.mapY(x, y)
        val dx = viewOrgX + (wx - winOrgX) * viewExtX / safeExt1(winExtX)
        val dy = viewOrgY + (wy - winOrgY) * viewExtY / safeExt1(winExtY)
        return PointF(dx, dy)
    }

    private fun scaleY(): Float = world.d * viewExtY / safeExt1(winExtY)

    private fun averageScale(): Float {
        val sx = hypot(world.a * viewExtX / safeExt1(winExtX), world.b * viewExtY / safeExt1(winExtY))
        val sy = hypot(world.c * viewExtX / safeExt1(winExtX), world.d * viewExtY / safeExt1(winExtY))
        return max(0.01f, (sx + sy) / 2f)
    }

    private fun readXform(body: Int): EmfAffine = EmfAffine(
        bb.getFloat(body), bb.getFloat(body + 4), bb.getFloat(body + 8),
        bb.getFloat(body + 12), bb.getFloat(body + 16), bb.getFloat(body + 20),
    )

    private fun modifyWorld(body: Int) {
        val xform = readXform(body)
        val mode = bb.getInt(body + 24)
        world = when (mode) {
            1 -> EmfAffine.IDENTITY
            4 -> xform
            2 -> EmfAffine.compose(xform, world)
            3 -> EmfAffine.compose(world, xform)
            else -> world
        }
    }

    private fun snapshot(): EmfSnapshot = EmfSnapshot(
        world, winOrgX, winOrgY, winExtX, winExtY, viewOrgX, viewOrgY, viewExtX, viewExtY,
        pen, brush, font, textColor, textAlign, currentX, currentY,
    )

    private fun restore(savedDc: Int) {
        if (saved.isEmpty()) return
        val snap = if (savedDc < 0) saved.removeLast() else {
            val index = (savedDc - 1).coerceIn(0, saved.size - 1)
            saved.removeAt(index)
        }
        world = snap.world
        winOrgX = snap.winOrgX
        winOrgY = snap.winOrgY
        winExtX = snap.winExtX
        winExtY = snap.winExtY
        viewOrgX = snap.viewOrgX
        viewOrgY = snap.viewOrgY
        viewExtX = snap.viewExtX
        viewExtY = snap.viewExtY
        pen = snap.pen
        brush = snap.brush
        font = snap.font
        textColor = snap.textColor
        textAlign = snap.textAlign
        currentX = snap.currentX
        currentY = snap.currentY
    }

    private data class PointF(val x: Float, val y: Float)

    private companion object {
        const val MAX_RECORDS = 200_000
        const val PIXEL_RADIUS = 0.35f
        fun safeExt(value: Int): Float = if (value == 0) 1f else value.toFloat()
        fun safeExt1(value: Float): Float = if (abs(value) < 0.0001f) 1f else value
    }
}
