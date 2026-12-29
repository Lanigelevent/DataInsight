package zcx.datainsight.platform.ocr

import org.junit.Assert.assertEquals
import org.junit.Test

class EmfDibTest {
    private fun le16(value: Int): ByteArray = byteArrayOf((value and 0xFF).toByte(), ((value ushr 8) and 0xFF).toByte())

    private fun le32(value: Int): ByteArray =
        byteArrayOf((value and 0xFF).toByte(), ((value ushr 8) and 0xFF).toByte(), ((value ushr 16) and 0xFF).toByte(), ((value ushr 24) and 0xFF).toByte())

    private fun bmpHeader(width: Int, height: Int, bpp: Int, compression: Int, sizeImage: Int, clrUsed: Int = 0): ByteArray {
        val out = ByteArray(40)
        fun put(offset: Int, value: Int) = System.arraycopy(le32(value), 0, out, offset, 4)
        fun put16(offset: Int, value: Int) = System.arraycopy(le16(value), 0, out, offset, 2)
        put(0, 40)
        put(4, width)
        put(8, height)
        put16(12, 1)
        put16(14, bpp)
        put(16, compression)
        put(20, sizeImage)
        put(32, clrUsed)
        return out
    }

    @Test
    fun `24 位底朝上 DIB 解码成 ARGB 且上下翻转正确`() {
        val header = bmpHeader(2, 2, 24, 0, 16)
        val bottomRow = byteArrayOf(0, 0, 0xFF.toByte(), 0, 0xFF.toByte(), 0, 0, 0)
        val topRow = byteArrayOf(0xFF.toByte(), 0, 0, 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0, 0)
        val bytes = header + bottomRow + topRow
        val image = EmfDib.decode(bytes, 0, 40, 40, 16)
        assertEquals(2, image?.width)
        assertEquals(2, image?.height)
        assertEquals(0xFF0000FF.toInt(), image?.pixels?.get(0))
        assertEquals(0xFFFFFFFF.toInt(), image?.pixels?.get(1))
        assertEquals(0xFFFF0000.toInt(), image?.pixels?.get(2))
    }

    @Test
    fun `32 位 BI-BITFIELDS 按掩码还原 RGB`() {
        val header = bmpHeader(1, 1, 32, 3, 4) + le32(0x00FF0000) + le32(0x0000FF00) + le32(0x000000FF)
        val bytes = header + le32(0x00123456)
        val image = EmfDib.decode(bytes, 0, 52, 52, 4)
        assertEquals(0xFF123456.toInt(), image?.pixels?.get(0))
    }

    @Test
    fun `越界或非法的 DIB 返回空不伪造`() {
        val header = bmpHeader(2, 2, 24, 0, 16)
        assertEquals(null, EmfDib.decode(header, 0, 40, 40, 8))
        assertEquals(null, EmfDib.decode(header, 0, 40, 100, 16))
        assertEquals(null, EmfDib.decode(ByteArray(10), 0, 40, 0, 0))
    }

    @Test
    fun `超过像素上限的 DIB 直接拒绝不分配像素`() {
        // I-8（2026-12-29）：6000×4000=24M > 16M 上限——decode 在头信息阶段就返回 null，不进像素循环。
        val header = bmpHeader(6000, 4000, 1, 0, 3_000_000)
        assertEquals(null, EmfDib.decode(header, 0, 40, 40, 3_000_000))
    }
}
