package zcx.datainsight.platform.evidence

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import zcx.datainsight.platform.agent.DatasetIdentity

private const val SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val SHA256_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

class EvidenceContractsTest {
    private val dataset = DatasetIdentity("dataset-1", SHA256_A)

    @Test
    fun `四类证据定位严格 JSON 往返`() {
        val refs = listOf(
            EvidenceRef("e-rows", dataset, EvidenceLocator.Rows(1, 20, SHA256_B)),
            EvidenceRef("e-agg", dataset, EvidenceLocator.Aggregate("step-1", "sum", listOf("amount", "channel"), SHA256_B)),
            EvidenceRef("e-tool", dataset, EvidenceLocator.ToolCall("call-1", "aggregate", SHA256_A, SHA256_B)),
            EvidenceRef("e-report", dataset, EvidenceLocator.Report("report-1", SHA256_B, "结论")),
        )
        refs.forEach { ref -> assertEquals(ref, EvidenceCodec.read(EvidenceCodec.write(ref))) }
    }

    @Test
    fun `行号从一开始且聚合工具报告字段必须完整`() {
        assertThrows(IllegalArgumentException::class.java) {
            EvidenceContract.validate(EvidenceRef("e", dataset, EvidenceLocator.Rows(0, 1)))
        }
        assertThrows(IllegalArgumentException::class.java) {
            EvidenceContract.validate(EvidenceRef("e", dataset, EvidenceLocator.Rows(2, 1)))
        }
        assertThrows(IllegalArgumentException::class.java) {
            EvidenceContract.validate(EvidenceRef("e", dataset, EvidenceLocator.Aggregate("", "sum", listOf("amount"))))
        }
        assertThrows(IllegalArgumentException::class.java) {
            EvidenceContract.validate(EvidenceRef("e", dataset, EvidenceLocator.ToolCall("call", "tool", "bad", SHA256_B)))
        }
        assertThrows(IllegalArgumentException::class.java) {
            EvidenceContract.validate(EvidenceRef("e", dataset, EvidenceLocator.Report("report", "bad")))
        }
    }

    @Test
    fun `未知字段尾随垃圾与错误类型拒绝且不回显正文`() {
        val ref = EvidenceRef("e", dataset, EvidenceLocator.Rows(1, 2))
        val extra = JSONObject(EvidenceCodec.write(ref)).put("payload", "手机号13800000000").toString()
        val failure = assertThrows(EvidenceDecodeException::class.java) { EvidenceCodec.read(extra) }
        assertFalse(failure.message.orEmpty().contains("13800000000"))
        assertThrows(EvidenceDecodeException::class.java) { EvidenceCodec.read(EvidenceCodec.write(ref) + "x") }
        assertThrows(EvidenceDecodeException::class.java) { EvidenceCodec.read(EvidenceCodec.write(ref).replace("\"first\":1", "\"first\":\"1\"")) }
    }
}
