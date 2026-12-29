package zcx.datainsight.platform.ocr

import kotlin.math.abs
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal data class DibImage(val width: Int, val height: Int, val pixels: IntArray)

/** EMF 里位图记录（STRETCHBLT 等）携带的 DIB；纯层解码成 ARGB，便于 JVM 单测与端上转 Bitmap。 */
internal object EmfDib {
    /* 2026-12-29（I-8）：40M 像素会让 IntArray(160MB) + ARGB Bitmap(160MB) 在手机上直接顶爆堆；
     * 16M 像素（如 4000×4000）覆盖常见插图/公式图，超出按"解不了"退回不渲染，不拿 OOM 换图。 */
    private const val MAX_PIXELS = 16_000_000L
    private const val BI_RGB = 0
    private const val BI_BITFIELDS = 3
    private const val BI_ALPHABITFIELDS = 6

    fun decode(
        bytes: ByteArray,
        headerOffset: Int,
        headerSize: Int,
        bitsOffset: Int,
        bitsSize: Int,
    ): DibImage? {
        val info = headerInfo(bytes, headerOffset, headerSize) ?: return null
        val stride = ((info.width * info.bitCount + 31) / 32) * 4
        if (bitsOffset < 0 || bitsSize < stride * info.height || bitsOffset + bitsSize > bytes.size) return null
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val layout = Layout(bb, info, masksOf(bytes, info), paletteOf(bytes, info))
        if (layout.palette == null && info.bitCount <= 8) return null
        val pixels = IntArray(info.width * info.height)
        for (y in 0 until info.height) {
            val srcRow = if (info.topDown) y else info.height - 1 - y
            val rowBase = bitsOffset + srcRow * stride
            for (x in 0 until info.width) pixels[y * info.width + x] = pixelAt(layout, rowBase, x)
        }
        return DibImage(info.width, info.height, pixels)
    }

    private data class Info(
        val bytes: ByteArray,
        val headerOffset: Int,
        val headerSize: Int,
        val biSize: Int,
        val width: Int,
        val height: Int,
        val topDown: Boolean,
        val bitCount: Int,
        val compression: Int,
        val clrUsed: Int,
    )

    private data class Layout(val bb: ByteBuffer, val info: Info, val masks: Masks, val palette: IntArray?)

    private fun headerInfo(bytes: ByteArray, headerOffset: Int, headerSize: Int): Info? {
        if (headerOffset < 0 || headerOffset + 40 > bytes.size || headerSize < 40) return null
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val biSize = bb.getInt(headerOffset)
        val width = bb.getInt(headerOffset + 4)
        val rawHeight = bb.getInt(headerOffset + 8)
        val bitCount = bb.getShort(headerOffset + 14).toInt() and 0xFFFF
        val compression = bb.getInt(headerOffset + 16)
        if (width <= 0 || rawHeight == 0) return null
        val height = abs(rawHeight)
        if (width.toLong() * height > MAX_PIXELS) return null
        if (bitCount !in setOf(1, 4, 8, 16, 24, 32)) return null
        if (compression != BI_RGB && compression != BI_BITFIELDS && compression != BI_ALPHABITFIELDS) return null
        val clrUsed = bb.getInt(headerOffset + 32)
        return Info(
            bytes, headerOffset, headerSize, biSize, width, height, rawHeight < 0,
            bitCount, compression, clrUsed,
        )
    }

    private data class Masks(val r: Int, val g: Int, val b: Int, val a: Int)

    private fun masksOf(bytes: ByteArray, info: Info): Masks {
        if (info.compression == BI_RGB) {
            return if (info.bitCount == 16) Masks(0x7C00, 0x03E0, 0x001F, 0) else Masks(0, 0, 0, 0)
        }
        val need = if (info.compression == BI_ALPHABITFIELDS) 16 else 12
        val base = info.headerOffset + if (info.biSize >= 40 + need) 40 else info.biSize
        if (base + need > info.headerOffset + info.headerSize || base + need > bytes.size) {
            return if (info.bitCount == 16) Masks(0x7C00, 0x03E0, 0x001F, 0)
            else Masks(0x00FF0000, 0x0000FF00, 0x000000FF, 0)
        }
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        return Masks(bb.getInt(base), bb.getInt(base + 4), bb.getInt(base + 8), if (need == 16) bb.getInt(base + 12) else 0)
    }

    private fun paletteOf(bytes: ByteArray, info: Info): IntArray? {
        if (info.bitCount > 8) return IntArray(0)
        val maskBytes = if ((info.compression == BI_BITFIELDS || info.compression == BI_ALPHABITFIELDS) && info.biSize == 40) {
            if (info.compression == BI_ALPHABITFIELDS) 16 else 12
        } else {
            0
        }
        val count = if (info.clrUsed in 1..(1 shl info.bitCount)) info.clrUsed else 1 shl info.bitCount
        val base = info.headerOffset + info.biSize + maskBytes
        if (base + count * 4 > info.headerOffset + info.headerSize || base + count * 4 > bytes.size) return null
        return IntArray(count) { index ->
            val p = base + index * 4
            val b = bytes[p].toInt() and 0xFF
            val g = bytes[p + 1].toInt() and 0xFF
            val r = bytes[p + 2].toInt() and 0xFF
            (0xFF shl 24) or (r shl 16) or (g shl 8) or b
        }
    }

    private fun pixelAt(layout: Layout, rowBase: Int, x: Int): Int {
        val bb = layout.bb
        val info = layout.info
        val opaque = 0xFF shl 24
        return when (info.bitCount) {
            32 -> {
                val value = bb.getInt(rowBase + x * 4)
                opaque or (channel(value, layout.masks.r, 16) shl 16) or
                    (channel(value, layout.masks.g, 8) shl 8) or channel(value, layout.masks.b, 0)
            }
            24 -> {
                val p = rowBase + x * 3
                opaque or ((bb.get(p + 2).toInt() and 0xFF) shl 16) or
                    ((bb.get(p + 1).toInt() and 0xFF) shl 8) or (bb.get(p).toInt() and 0xFF)
            }
            16 -> {
                val value = bb.getShort(rowBase + x * 2).toInt() and 0xFFFF
                opaque or (channel(value, layout.masks.r, 16) shl 16) or
                    (channel(value, layout.masks.g, 8) shl 8) or channel(value, layout.masks.b, 0)
            }
            8 -> paletteGet(layout.palette, bb.get(rowBase + x).toInt() and 0xFF)
            4 -> {
                val packed = bb.get(rowBase + x / 2).toInt() and 0xFF
                paletteGet(layout.palette, if (x % 2 == 0) packed ushr 4 else packed and 0x0F)
            }
            else -> {
                val packed = bb.get(rowBase + x / 8).toInt() and 0xFF
                paletteGet(layout.palette, if ((packed ushr (7 - x % 8)) and 1 != 0) 1 else 0)
            }
        }
    }

    private fun paletteGet(palette: IntArray?, index: Int): Int =
        if (palette != null && index in palette.indices) palette[index]
        else (0xFF shl 24) or (index shl 16) or (index shl 8) or index

    private fun channel(value: Int, mask: Int, shiftIfZero: Int): Int {
        if (mask == 0) return (value ushr shiftIfZero) and 0xFF
        var m = mask
        var shift = 0
        while ((m and 1) == 0) {
            m = m ushr 1
            shift += 1
        }
        val raw = (value and mask) ushr shift
        return if (m == 0) 0 else ((raw.toLong() * 255 + m / 2) / m).toInt().coerceIn(0, 255)
    }
}
