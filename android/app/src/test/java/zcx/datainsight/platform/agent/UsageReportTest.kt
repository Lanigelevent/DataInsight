package zcx.datainsight.platform.agent

import java.io.File
import java.nio.file.Files
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UsageReportTest {
    private val zone: ZoneId = ZoneId.of("Asia/Shanghai")

    private fun at(day: String, hour: Int = 12): Long =
        LocalDate.parse(day).atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()

    @Test
    fun `窗口按本地自然日对齐，7天含今天共七天`() {
        val now = at("2026-12-26")
        val start = UsageReport.windowStart(now, 7, zone)
        assertEquals(at("2026-12-20", 0), start)
        assertEquals(now - start > 0, true)
        val start30 = UsageReport.windowStart(now, 30, zone)
        assertEquals(at("2026-11-27", 0), start30)
    }

    @Test
    fun `读取过滤窗口并跳过坏行，目录不存在交 null`() {
        val dir = Files.createTempDirectory("usage-report").toFile()
        File(dir, "model-usage-2026-12-25.jsonl").writeText(
            listOf(
                """{"at":${at("2026-12-25")},"channel":"local","provider":"local-runtime","model":"qwen","ok":true,"code":null,"tokens":12,"ms":300,"ttft":80}""",
                """{"at":${at("2026-12-25") + 1},"channel":"local","provider":"local-runtime","model":"qwen","ok":false,"code":"NETWORK","tokens":null,"ms":100,"ttft":null}""",
                """{bad json""",
                """{"at":${at("2026-12-25") + 2},"model":"weird","ok":true,"tokens":"oops","ms":"bad","ttft":"NaN"}""",
                """{"at":${at("2026-12-25") + 3},"model":"frac","ok":true,"tokens":12.9,"ms":-5,"ttft":1.5}""",
                """{"at":${at("2026-12-25") + 4},"model":"huge","ok":true,"tokens":3000000000,"ms":1e30,"ttft":-1}""",
                """{"at":${at("2026-12-25") + 5},"channel":null,"provider":null,"model":null,"ok":true,"tokens":1,"ms":1}""",
                """{"at":${at("2026-12-20", 1)},"model":"old","ok":true,"tokens":5,"ms":10}""",
            ).joinToString("\n") + "\n",
            Charsets.UTF_8,
        )
        val from = at("2026-12-24", 0)
        val to = at("2026-12-26")
        val rows = UsageReport.read(dir, from, to)
        assertEquals(6, rows?.size)
        assertEquals(12, rows!![0].tokens)
        assertTrue(rows[1].tokens == null)
        assertTrue("非数字 tokens 不能被折成 0 或失败整行", rows[2].tokens == null && rows[2].ms == 0L && rows[2].ttft == null)
        assertTrue("小数/负数字段不能截断成另一个数", rows[3].tokens == null && rows[3].ms == 0L && rows[3].ttft == null)
        assertTrue("溢出/负值同样按未上报处理", rows[4].tokens == null && rows[4].ms == 0L && rows[4].ttft == null)
        assertTrue(
            "显式 null 文本字段不能显示成字符串 null",
            rows[5].channel.isEmpty() && rows[5].provider.isEmpty() && rows[5].model == "未标注",
        )
        assertNull(UsageReport.read(File(dir, "absent"), from, to))
    }

    @Test
    fun `汇总区分成功失败与未报token并输出按模型按天`() {
        val from = at("2026-12-24", 0)
        val to = at("2026-12-26")
        val entries = listOf(
            UsageEntry(at("2026-12-24"), "local", "local-runtime", "qwen", true, null, 100, 500, 100),
            UsageEntry(at("2026-12-25"), "local", "local-runtime", "qwen", false, "E", null, 700, null),
            UsageEntry(at("2026-12-26"), "studio", "studio", "auto", true, null, 50, 300, 50),
        )
        val summary = UsageReport.summarize(entries, 7, from, to, zone)
        assertEquals(3, summary.totals.calls)
        assertEquals(2, summary.totals.ok)
        assertEquals(1, summary.totals.failed)
        assertEquals(150L, summary.totals.tokens)
        assertEquals(1, summary.totals.tokensUnreported)
        assertEquals(1500L, summary.totals.totalMs)
        assertEquals(2, summary.totals.ttftReported)
        assertEquals(150L, summary.totals.totalTtftMs)
        assertEquals(2, summary.models.size)
        assertEquals("qwen", summary.models[0].model)
        assertEquals(2, summary.models[0].calls)
        assertEquals(1, summary.models[0].tokensUnreported)
        assertEquals(3, summary.days.size)
        assertEquals("2026-12-24", summary.days[0].day)
        assertEquals(1, summary.days[0].calls)
        assertEquals(100L, summary.days[0].tokens)
        assertEquals("2026-12-26", summary.days[2].day)
    }
}
