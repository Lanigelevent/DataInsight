package zcx.datainsight.platform

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class FileDigestsTest {
    @get:Rule
    val temp = TemporaryFolder()

    @Test
    fun `文件与流摘要同源`() {
        val file = temp.newFile("export.bin")
        file.writeBytes(byteArrayOf(1, 2, 3, 4))
        val fromFile = FileDigests.sha256(file)
        assertEquals(fromFile, file.inputStream().use(FileDigests::sha256))
        assertEquals(64, fromFile.length)
    }
}
