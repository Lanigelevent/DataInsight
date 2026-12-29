package zcx.datainsight.platform.domain.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DomainModelTest {
    private fun dataset(rows: Int = 0, columns: Int = 0, proseChars: Int = 0) = Dataset(
        id = "ds_1",
        name = "样例",
        rows = rows,
        columns = columns,
        importedAtMs = 1L,
        proseChars = proseChars,
    )

    @Test
    fun `表格记录的形状是表格`() {
        assertEquals(DatasetShape.Table(3, 2), dataset(rows = 3, columns = 2).shape)
    }

    @Test
    fun `正文记录的形状是正文`() {
        assertEquals(DatasetShape.Prose(25), dataset(proseChars = 25).shape)
    }

    @Test
    fun `混合记录同时带表与正文`() {
        assertEquals(DatasetShape.Mixed(1, 2, 25), dataset(rows = 1, columns = 2, proseChars = 25).shape)
    }

    @Test
    fun `有导入时刻才算带时间`() {
        assertTrue(dataset(rows = 1, columns = 1).hasTime)
        assertFalse(dataset(rows = 1, columns = 1).copy(importedAtMs = 0L).hasTime)
    }

    @Test
    fun `Key 档案形状不含密钥值`() {
        val profile = KeyProfile(id = "p1", label = "默认", baseUrl = "https://example.invalid", model = "m1")
        assertEquals("p1", profile.id)
        assertEquals("m1", profile.model)
        val status = KeyStatus(status = "已配置", ready = true)
        assertTrue(status.ready)
    }
}
