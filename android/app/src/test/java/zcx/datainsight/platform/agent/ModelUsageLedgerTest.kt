package zcx.datainsight.platform.agent

import java.io.File
import kotlin.io.path.createTempDirectory
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelUsageLedgerTest {
    private fun tempDir(): File = createTempDirectory("model-usage").toFile()

    @Test
    fun `成功与失败各一行且没报的令牌留 null`() {
        val dir = tempDir()
        assertTrue(
            ModelUsageLedger.append(dir, ModelUsageLedger.UsageRow("auto", true, null, 7, ModelUsageLedger.Times(1000, 2000))),
        )
        assertTrue(
            ModelUsageLedger.append(
                dir,
                ModelUsageLedger.UsageRow("auto", false, "model_unavailable", null, ModelUsageLedger.Times(3000, 4000)),
            ),
        )
        val rows = dir.listFiles().orEmpty().filter { it.name.endsWith(".jsonl") }
            .flatMap { it.readLines() }.map { JSONObject(it) }
        assertEquals(2, rows.size)
        assertEquals(7, rows[0].getInt("tokens"))
        assertTrue(rows[0].getBoolean("ok"))
        assertEquals(1000, rows[0].getLong("ms"))
        assertTrue("没报令牌时留 null，不写 0 冒充一笔用量", rows[1].isNull("tokens"))
        assertEquals("model_unavailable", rows[1].getString("code"))
    }

    @Test
    fun `窗口只数落在区间内的行`() {
        val dir = tempDir()
        ModelUsageLedger.append(dir, ModelUsageLedger.UsageRow("auto", true, null, 1, ModelUsageLedger.Times(0, 1500)))
        ModelUsageLedger.append(dir, ModelUsageLedger.UsageRow("auto", true, null, 1, ModelUsageLedger.Times(0, 2500)))
        assertEquals(1, ModelUsageLedger.countBetween(dir, 1000, 2000))
        assertEquals(2, ModelUsageLedger.countBetween(dir, 0, 3000))
        assertNull("目录读不出交 null，不折成零", ModelUsageLedger.countBetween(File(dir, "missing"), 0, 1))
    }
}
