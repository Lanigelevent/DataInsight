package zcx.datainsight.platform.ocr

import java.nio.ByteBuffer
import java.nio.ByteOrder

internal data class WmfBounds(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width: Int get() = right - left
    val height: Int get() = bottom - top
}

internal data class WmfHeader(val bounds: WmfBounds, val recordsStart: Int)

internal data class WmfFont(
    val height: Int,
    val weight: Int,
    val italic: Boolean,
    val charset: Int,
    val face: String,
)

internal data class WmfPen(val color: Int, val width: Float, val style: Int)

internal data class WmfBrush(val color: Int, val style: Int)

internal sealed interface WmfObject {
    data class Font(val font: WmfFont) : WmfObject
    data class Pen(val pen: WmfPen) : WmfObject
    data class Brush(val brush: WmfBrush) : WmfObject
}

internal class WmfObjectTable {
    private val slots = HashMap<Int, WmfObject>()

    fun create(value: WmfObject): Int {
        var handle = 0
        while (slots.containsKey(handle)) handle += 1
        slots[handle] = value
        return handle
    }

    fun get(handle: Int): WmfObject? = slots[handle]

    fun remove(handle: Int) {
        slots.remove(handle)
    }
}

internal fun wmfHeader(bytes: ByteArray): WmfHeader? {
    if (bytes.size < 18) return null
    val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    val placeable = bb.getInt(0) == 0x9AC6CDD7.toInt()
    if (placeable) {
        if (bytes.size < 22) return null
        val bounds = WmfBounds(bb.getShort(6).toInt(), bb.getShort(8).toInt(), bb.getShort(10).toInt(), bb.getShort(12).toInt())
        val headerWords = bb.getShort(24).toInt() and 0xFFFF
        val start = 22 + headerWords * 2
        if (headerWords == 0 || start > bytes.size) return null
        return WmfHeader(bounds.takeIf { it.width > 0 && it.height > 0 } ?: WmfBounds(0, 0, 1024, 768), start)
    }
    val type = bb.getShort(0).toInt() and 0xFFFF
    if (type != 1 && type != 2) return null
    val headerWords = bb.getShort(2).toInt() and 0xFFFF
    val start = headerWords * 2
    if (headerWords < 9 || start > bytes.size) return null
    return WmfHeader(fallbackBounds(bytes, bb, start), start)
}

private fun fallbackBounds(bytes: ByteArray, bb: ByteBuffer, start: Int): WmfBounds {
    var offset = start
    while (offset + 6 <= bytes.size) {
        val size = bb.getInt(offset)
        val type = bb.getShort(offset + 4).toInt() and 0xFFFF
        if (size < 3 || offset + size * 2 > bytes.size) break
        if (type == 0x020C && offset + 10 <= bytes.size) {
            val cy = bb.getShort(offset + 6).toInt()
            val cx = bb.getShort(offset + 8).toInt()
            if (cx > 0 && cy > 0) return WmfBounds(0, 0, cx, cy)
        }
        offset += size * 2
    }
    return WmfBounds(0, 0, 1024, 768)
}

internal fun colorRef(value: Int): Int {
    val r = value and 0xFF
    val g = (value ushr 8) and 0xFF
    val b = (value ushr 16) and 0xFF
    return (0xFF shl 24) or (r shl 16) or (g shl 8) or b
}

/** MathType 的 Symbol 字体常写 charset=1（DEFAULT），按字体名补成 SYMBOL 编码。 */
internal fun wmfCharset(font: WmfFont): Int =
    if (font.face.contains("symbol", ignoreCase = true)) 2 else font.charset

/** WMF 字体名用本地代码页编码（中文 Windows 下是 GBK）；只用于匹配字体名。 */
internal fun decodeWmfFace(value: ByteArray, start: Int, length: Int): String {
    if (start < 0 || length <= 0 || start >= value.size) return ""
    val end = (start until minOf(value.size, start + length)).firstOrNull { value[it].toInt() == 0 } ?: minOf(value.size, start + length)
    if (end <= start) return ""
    val raw = value.copyOfRange(start, end)
    val cs = runCatching { java.nio.charset.Charset.forName("GBK") }.getOrNull()
    return if (cs != null) String(raw, cs) else String(raw, Charsets.ISO_8859_1)
}
