package zcx.datainsight.platform.ocr

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WmfFormatTest {
    @Test
    fun `对象表复用最小空闲槽位并支持删除`() {
        val table = WmfObjectTable()
        val pen = WmfObject.Pen(WmfPen(0, 1f, 0))
        val brush = WmfObject.Brush(WmfBrush(0, 0))
        assertEquals(0, table.create(pen))
        assertEquals(1, table.create(brush))
        assertEquals(pen, table.get(0))
        assertEquals(brush, table.get(1))
        assertNull(table.get(2))
        table.remove(0)
        assertNull(table.get(0))
        assertEquals("删掉 0 号后新对象应复用最小空闲槽位", 0, table.create(brush))
        assertEquals(brush, table.get(0))
    }

    @Test
    fun `colorRef 按 0x00BBGGRR 转成 ARGB`() {
        assertEquals(0xFF332211.toInt(), colorRef(0x00112233))
        assertEquals(0xFF000000.toInt(), colorRef(0))
        assertEquals(0xFFFFFFFF.toInt(), colorRef(0x00FFFFFF))
    }

    @Test
    fun `Symbol 字体名优先于 charset 判定字体编码`() {
        assertEquals(2, wmfCharset(WmfFont(1, 400, false, 1, "Symbol")))
        assertEquals(2, wmfCharset(WmfFont(1, 400, false, 0, "times symbol")))
        assertEquals(134, wmfCharset(WmfFont(1, 400, false, 134, "宋体")))
    }

    @Test
    fun `字体名按零截断解码并拒绝越界输入`() {
        val raw = "宋体".toByteArray(charset("GBK")) + byteArrayOf(0, 0x41)
        assertEquals("宋体", decodeWmfFace(raw, 0, raw.size))
        assertEquals("", decodeWmfFace(raw, -1, 2))
        assertEquals("", decodeWmfFace(raw, 0, 0))
        assertEquals("", decodeWmfFace(raw, raw.size, 2))
        assertEquals("", decodeWmfFace(byteArrayOf(0), 0, 1))
    }

    @Test
    fun `placeable 头与标准头都能量出边界，坏头返回空`() {
        assertNull(wmfHeader(ByteArray(10)))
        assertNull("非 WMF 类型不认", wmfHeader(ByteArray(30).also { it[0] = 9 }))

        val placeableBuf = ByteBuffer.allocate(40).order(ByteOrder.LITTLE_ENDIAN)
        placeableBuf.putInt(0, 0x9AC6CDD7.toInt())
        placeableBuf.putShort(4, 0)
        placeableBuf.putShort(6, 10)
        placeableBuf.putShort(8, 20)
        placeableBuf.putShort(10, 210)
        placeableBuf.putShort(12, 120)
        placeableBuf.putShort(14, 1440)
        placeableBuf.putInt(16, 0)
        placeableBuf.putShort(20, 0)
        placeableBuf.putShort(22, 1)
        placeableBuf.putShort(24, 9)
        val placeable = placeableBuf.array()
        val ph = wmfHeader(placeable)
        assertEquals(WmfBounds(10, 20, 210, 120), ph?.bounds)
        assertEquals(40, ph?.recordsStart)

        val zeroBoundsPlaceable = placeable.copyOf()
        zeroBoundsPlaceable[6] = 0; zeroBoundsPlaceable[7] = 0
        zeroBoundsPlaceable[10] = 0; zeroBoundsPlaceable[11] = 0
        assertEquals("宽高无效时回落默认边界", WmfBounds(0, 0, 1024, 768), wmfHeader(zeroBoundsPlaceable)?.bounds)

        val standard = ByteBuffer.allocate(28).order(ByteOrder.LITTLE_ENDIAN)
            .putShort(1).putShort(9).putShort(0x0300).putInt(0).putShort(0).putInt(0).putShort(0)
            .putInt(5).putShort(0x020C).putShort(600).putShort(800)
            .array()
        val sh = wmfHeader(standard)
        assertEquals(WmfBounds(0, 0, 800, 600), sh?.bounds)
        assertEquals(18, sh?.recordsStart)

        val noWindowExt = ByteBuffer.allocate(26).order(ByteOrder.LITTLE_ENDIAN)
            .putShort(2).putShort(9).putShort(0x0300).putInt(0).putShort(0).putInt(0).putShort(0)
            .putInt(3).putShort(0x0000).putShort(0)
            .array()
        assertEquals("没有 SETWINDOWEXT 时也回落默认边界", WmfBounds(0, 0, 1024, 768), wmfHeader(noWindowExt)?.bounds)
        assertTrue(wmfHeader(placeable)!!.bounds.width == 200)
    }
}
