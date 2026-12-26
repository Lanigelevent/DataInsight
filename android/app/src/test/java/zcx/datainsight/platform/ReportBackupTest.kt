package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReportBackupTest {
    private fun report(id: String, title: String, markdown: String) = ArchivedReport(
        id = id,
        savedAt = 1_700_000_000_000L + id.hashCode(),
        title = title,
        subtitle = "由模型生成 · 2026-12-26",
        markdown = markdown,
        auxiliary = "辅助信息",
        datasetId = "ds_1",
        generatedAt = "2026-12-26",
    )

    @Test
    fun `明文备份可往返并保留报告与会话`() {
        val reports = listOf(report("r1", "标题一", "正文一"), report("r2", "标题二", "正文二"))
        val sessions = listOf(
            JSONObject().put("id", "sess_0123456789ab").put("title", "会话").put("messages", JSONArray()),
        )
        val text = ReportBackup.encode(reports, sessions, passphrase = "", now = 123L)
        val snapshot = ReportBackup.decode(text)
        assertEquals(reports, snapshot.reports)
        assertEquals(1, snapshot.sessions.size)
        assertEquals("sess_0123456789ab", snapshot.sessions[0].getString("id"))
    }

    @Test
    fun `口令加密备份必须用同口令解密，错口令或篡改都拒绝`() {
        val plain = ReportBackup.encode(listOf(report("r1", "标题", "敏感正文")), emptyList(), passphrase = "")
        val encrypted = ReportBackup.encode(listOf(report("r1", "标题", "敏感正文")), emptyList(), passphrase = "correct horse")
        assertFalse(encrypted.contains("敏感正文"))
        assertEquals(ReportBackup.decode(plain, "").reports.size, ReportBackup.decode(encrypted, "correct horse").reports.size)
        for (bad in listOf("", "wrong")) {
            try {
                ReportBackup.decode(encrypted, bad)
                throw AssertionError("口令错误不应成功：$bad")
            } catch (e: BackupException) {
                assertTrue(e.message!!.contains("口令") || e.message!!.contains("加密"))
            }
        }
        val tampered = encrypted.replace("\"ciphertext\":\"", "\"ciphertext\":\"AAAA")
        try {
            ReportBackup.decode(tampered, "correct horse")
            throw AssertionError("篡改后的密文不应成功")
        } catch (e: BackupException) {
            assertTrue(e.message!!.contains("口令") || e.message!!.contains("篡改") || e.message!!.contains("损坏"))
        }
    }

    @Test
    fun `恢复只新增缺失报告，不覆盖已有同 id 条目`() {
        val existing = listOf(report("r1", "旧标题", "旧正文"))
        val incoming = listOf(report("r1", "新标题", "新正文"), report("r2", "新增", "新正文"))
        val (merged, outcome) = ReportBackup.mergeReports(existing, incoming)
        assertEquals(2, merged.size)
        assertEquals(1, outcome.reportsAdded)
        assertEquals(1, outcome.reportsSkipped)
        // 同一备份内重复 id 也不能落两份
        val (deduped, dupOutcome) = ReportBackup.mergeReports(emptyList(), listOf(report("r3", "a", "x"), report("r3", "b", "y")))
        assertEquals(1, deduped.size)
        assertEquals(1, dupOutcome.reportsAdded)
        assertEquals(1, dupOutcome.reportsSkipped)
        assertEquals("旧标题", merged.first { it.id == "r1" }.title)
        assertEquals("新增", merged.first { it.id == "r2" }.title)
    }
}
