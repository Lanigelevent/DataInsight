package zcx.datainsight.platform.ocr

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WmfVectorTest {
    @Test
    fun `Symbol 编码映射希腊字母与运算符且折叠括号扩展片`() {
        assertEquals("Δ", SymbolEncoding.text(byteArrayOf(0x44), 0, 1, 2))
        assertEquals("θ", SymbolEncoding.text(byteArrayOf(0x71), 0, 1, 2))
        assertEquals("×", SymbolEncoding.text(byteArrayOf(0xB4.toByte()), 0, 1, 2))
        assertEquals("{", SymbolEncoding.normalize(SymbolEncoding.text(byteArrayOf(0xEC.toByte(), 0xED.toByte(), 0xEE.toByte()), 0, 3, 2)))
        assertEquals("裂缝", SymbolEncoding.text(byteArrayOf(0xC1.toByte(), 0xD1.toByte(), 0xB7.toByte(), 0xEC.toByte()), 0, 4, 134))
    }

    @Test
    fun `WMF 文本按坐标重排并保留正文与页脚标签文字`() {
        val bytes = buildWmf()
        val extracted = WmfTextExtractor.extract(bytes)
        val lines = extracted.lines()
        assertEquals(2, lines.size)
        assertTrue("第一行应按 x 排序：$extracted", lines[0].startsWith("0.3") && lines[0].contains("sin"))
        assertTrue("第二行保留中文：$extracted", lines[1].contains("监测"))
    }


    @Test
    fun `MathType 的 Symbol 字体即使 charset 为默认值也按符号表解码`() {
        val bytes = buildSymbolWmf()
        assertEquals("Δθ", WmfTextExtractor.extract(bytes).trim())
    }

    private fun buildSymbolWmf(): ByteArray {
        val out = ByteArrayOutputStream()
        val header = ByteBuffer.allocate(40).order(ByteOrder.LITTLE_ENDIAN)
        header.putInt(0x9AC6CDD7.toInt())
        header.putShort(0); header.putShort(0); header.putShort(0); header.putShort(2000); header.putShort(1000)
        header.putShort(1440); header.putInt(0); header.putShort(0)
        header.putShort(1); header.putShort(9); header.putShort(0x300); header.putInt(0); header.putShort(0); header.putInt(0); header.putShort(0)
        out.write(header.array())
        writeFont(out, charset = 1, face = "Symbol", height = -100)
        writeSelect(out, 0)
        writeText(out, y = 100, x = 50, text = byteArrayOf(0x44, 0x71))
        writeEnd(out)
        return out.toByteArray()
    }

    private fun buildWmf(): ByteArray {
        val out = ByteArrayOutputStream()
        val header = ByteBuffer.allocate(22 + 18).order(ByteOrder.LITTLE_ENDIAN)
        header.putInt(0x9AC6CDD7.toInt())
        header.putShort(0)
        header.putShort(0)
        header.putShort(0)
        header.putShort(2000)
        header.putShort(1000)
        header.putShort(1440)
        header.putInt(0)
        header.putShort(0)
        header.putShort(1)
        header.putShort(9)
        header.putShort(0x300)
        header.putInt(0)
        header.putShort(0)
        header.putInt(0)
        header.putShort(0)
        out.write(header.array())
        writePen(out)
        writeFont(out, charset = 0, face = "Times New Roman", height = -100)
        writeSelect(out, 1)
        writeText(out, y = 100, x = 500, text = "sin".toByteArray(Charsets.US_ASCII))
        writeText(out, y = 100, x = 50, text = "0.3".toByteArray(Charsets.US_ASCII))
        writeFont(out, charset = 134, face = "宋体".toByteArray(java.nio.charset.Charset.forName("GBK")).let { String(it, Charsets.ISO_8859_1) }, height = -120)
        writeSelect(out, 2)
        writeText(out, y = 400, x = 50, text = byteArrayOf(0xBC.toByte(), 0xE0.toByte(), 0xB2.toByte(), 0xE2.toByte()))
        writeEnd(out)
        val raw = out.toByteArray()
        val count = raw.size
        System.arraycopy(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(count / 2).array(), 0, raw, 28, 4)
        return raw
    }

    private fun writeRecord(out: ByteArrayOutputStream, type: Int, body: ByteArray) {
        val total = 6 + body.size
        val padded = if (total % 2 == 0) body else body + byteArrayOf(0)
        val words = (6 + padded.size) / 2
        val bb = ByteBuffer.allocate(6 + padded.size).order(ByteOrder.LITTLE_ENDIAN)
        bb.putInt(words)
        bb.putShort(type.toShort())
        bb.put(padded)
        out.write(bb.array())
    }

    private fun writePen(out: ByteArrayOutputStream) {
        writeRecord(out, 0x02FA, ByteArray(10))
    }

    private fun writeFont(out: ByteArrayOutputStream, charset: Int, face: String, height: Int) {
        val bb = ByteBuffer.allocate(50).order(ByteOrder.LITTLE_ENDIAN)
        bb.putShort(height.toShort())
        bb.putShort(0)
        bb.putShort(0)
        bb.putShort(0)
        bb.putShort(400)
        bb.put(0)
        bb.put(0)
        bb.put(0)
        bb.put(charset.toByte())
        bb.put(0)
        bb.put(0)
        bb.put(0)
        bb.put(0)
        val faceBytes = face.toByteArray(Charsets.ISO_8859_1)
        System.arraycopy(faceBytes, 0, bb.array(), 18, minOf(31, faceBytes.size))
        writeRecord(out, 0x02FB, bb.array())
    }

    private fun writeSelect(out: ByteArrayOutputStream, handle: Int) {
        val bb = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN)
        bb.putShort(handle.toShort()).putShort(0)
        writeRecord(out, 0x012D, bb.array())
    }

    private fun writeText(out: ByteArrayOutputStream, y: Int, x: Int, text: ByteArray) {
        val bb = ByteBuffer.allocate(8 + text.size).order(ByteOrder.LITTLE_ENDIAN)
        bb.putShort(y.toShort())
        bb.putShort(x.toShort())
        bb.putShort(text.size.toShort())
        bb.putShort(0)
        bb.put(text)
        writeRecord(out, 0x0A32, bb.array())
    }

    private fun writeEnd(out: ByteArrayOutputStream) {
        val bb = ByteBuffer.allocate(6).order(ByteOrder.LITTLE_ENDIAN)
        bb.putInt(3)
        bb.putShort(0)
        out.write(bb.array())
    }
}
