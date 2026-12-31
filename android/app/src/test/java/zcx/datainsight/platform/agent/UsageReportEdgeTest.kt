package zcx.datainsight.platform.agent

import java.io.File
import java.nio.file.Files
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UsageReportEdgeTest {
    private val zone = ZoneId.of("Asia/Shanghai")

    @Test
    fun `窗口天数下限与超长天数截到四百天`() {
        assertEquals(1, UsageReport.summarize(emptyList(), 0, 0L, 0L, zone).periodDays)
        val from = java.time.LocalDate.of(2020, 1, 1).atStartOfDay(zone).toInstant().toEpochMilli()
        val to = java.time.LocalDate.of(2022, 1, 1).atStartOfDay(zone).toInstant().toEpochMilli()
        val summary = UsageReport.summarize(emptyList(), 30, from, to, zone)
        assertEquals(400, summary.days.size)
        assertTrue(summary.days.first().day == "2020-01-01")
    }

    @Test
    fun `读取只认 model-usage 命名且非文件不崩`() {
        val dir = Files.createTempDirectory("usage-edge").toFile()
        File(dir, "other.jsonl").writeText("""{"at":1,"model":"x","ok":true}""", Charsets.UTF_8)
        File(dir, "model-usage-a.txt").writeText("x", Charsets.UTF_8)
        File(dir, "model-usage-a.jsonl").mkdirs()
        val rows = UsageReport.read(dir, 0L, Long.MAX_VALUE)
        assertNotNull(rows)
        assertTrue(rows!!.isEmpty())
        assertNull(UsageReport.read(File(dir, "absent"), 0L, 1L))
    }

    @Test
    fun `条目排序按时间并跳过无效行与非窗口条目`() {
        val dir = Files.createTempDirectory("usage-sort").toFile()
        File(dir, "model-usage-b.jsonl").writeText(
            listOf(
                "",
                "{bad",
                """{"at":-1,"model":"neg","ok":true}""",
                """{"at":30,"model":"b","ok":true,"tokens":3,"ms":2,"ttft":1}""",
                """{"at":10,"model":"a","ok":false,"code":"","ms":1}""",
            ).joinToString("\n"),
            Charsets.UTF_8,
        )
        val rows = UsageReport.read(dir, 0L, 100L)
        assertNotNull(rows)
        assertEquals(listOf("a", "b"), rows!!.map { it.model })
        assertNull(rows[0].code)
        assertNull(rows[0].tokens)
        assertEquals(1L, rows[0].ms)
    }
}
