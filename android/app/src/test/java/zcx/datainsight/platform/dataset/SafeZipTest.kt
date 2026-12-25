package zcx.datainsight.platform.dataset

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.vendor.stragent.ZipBudget

class SafeZipTest {
    private fun zip(vararg items: Pair<String, ByteArray>): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { z ->
            for ((name, data) in items) {
                z.putNextEntry(ZipEntry(name))
                z.write(data)
                z.closeEntry()
            }
        }
        return out.toByteArray()
    }

    @Test
    fun `按名读取在预算内返回原字节 缺失返回 null`() {
        val payload = "hello docx".toByteArray()
        val bytes = zip("word/document.xml" to payload, "other.bin" to ByteArray(2048))
        assertArrayEquals(payload, SafeZip.entry(bytes, "word/document.xml"))
        assertNull(SafeZip.entry(bytes, "missing.xml"))
    }

    @Test
    fun `解压总量超预算立即拒绝`() {
        val bomb = ByteArray(64 * 1024) { 0x41 }
        val bytes = zip("word/document.xml" to bomb)
        val budget = ZipBudget(1024)
        val err = assertThrows(IOException::class.java) { SafeZip.entry(bytes, "word/document.xml", budget) }
        assertTrue(err.message.orEmpty().contains("上限"))
    }

    @Test
    fun `条目数超过上限拒绝`() {
        val bytes = zip("a" to ByteArray(1), "b" to ByteArray(1), "c" to ByteArray(1))
        val err = assertThrows(IOException::class.java) { SafeZip.entries(bytes, maxEntries = 2) }
        assertTrue(err.message.orEmpty().contains("条目数"))
    }
}
