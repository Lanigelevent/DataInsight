package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.cap.device.KeystoreProtector
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelChatFetch
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ModelUrl
import zcx.datainsight.platform.agent.OpenAiWire
import zcx.datainsight.platform.agent.ReportWritingPolicy
import zcx.datainsight.platform.agent.budgetedLocalPrompt
import com.stragent.core.brief.buildDatasetBrief
import com.stragent.core.csv.Csv
import com.stragent.core.dataset.Dataset
import com.stragent.core.verify.verifyReport
import com.stragent.core.verify.describeVerification
import com.stragent.core.verify.countHardIssues

/**
 * QA-only: opencode-go 完整报告链最小验证——云端生成一份 short report → buildDatasetBrief →
 * verifyReport 质量判定。不打印 Key。
 */
class RemoteReportChainProbeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runChain() }, "remote-report-chain").start()
    }

    private val csv = """
        月份,门店,销售额,利润,订单量,折扣率
        1月,东店,1200,300,40,0.05
        2月,东店,800,220,32,0.08
        3月,东店,1500,420,55,0.04
        4月,东店,9800,120,60,0.35
        5月,东店,1600,450,58,0.04
        6月,东店,1750,510,62,0.03
        1月,西店,1500,390,48,0.06
        2月,西店,1650,430,52,0.05
        3月,西店,1820,480,55,0.05
        4月,西店,1980,530,58,0.04
        5月,西店,2150,590,61,0.04
        6月,西店,2320,650,64,0.03
    """.trimIndent()

    private fun runChain() {
        val outFile = File(filesDir, "benchmarks/remote-report-chain.json")
        val result = JSONObject().put("ok", false)
        try {
            val prefs = FilePrefsStore(File(filesDir, "agent/prefs"))
            val profiles = KeyProfiles.decode(prefs.get(ModelSources.KEY_PROFILES, ""))
            val profile = profiles.firstOrNull { it.id == "opencode-go" }
                ?: throw IllegalStateException("opencode-go profile missing")
            val receipt = CredentialStore(
                File(filesDir, ModelCredential.DIR), KeystoreProtector(), KeyProfiles.credentialFile(profile.id),
            ).read()
            if (receipt !is KeyReceipt.Present) throw IllegalStateException("key_unreadable")
            val brief = buildDatasetBrief(dataset())
            val prompt = budgetedLocalPrompt(
                listOf(
                    "system" to ReportWritingPolicy.REQUIREMENTS,
                    "user" to "根据以下数据摘要写一份 300 字以内的执行摘要（executive brief），指出关键发现与建议。数据摘要：\n$brief",
                ),
            )
            val body = JSONObject()
                .put("model", profile.model)
                .put("messages", JSONArray().put(JSONObject().put("role", "system").put("content", "只输出报告正文。"))
                    .put(JSONObject().put("role", "user").put("content", prompt)))
                .put("max_tokens", 1200)
                .put("stream", false)
                .toString()
            val started = System.nanoTime()
            val (code, reply) = ModelChatFetch.call(ModelUrl.chatUrl(profile.baseUrl).toString(), receipt.key, body)
            val elapsed = (System.nanoTime() - started) / 1_000_000
            val report = OpenAiWire.reply(reply).text.ifBlank { reply }
            val verification = verifyReport(report, brief)
            result.put("ok", code in 200..299 && report.isNotBlank())
            result.put("http", code)
            result.put("elapsedMs", elapsed)
            result.put("reportChars", report.length)
            result.put("hardIssues", countHardIssues(verification))
            result.put("unsourced", verification.unsourced.size)
            result.put("formula", verification.formula.size)
            result.put("arithmetic", verification.arithmetic.size)
            result.put("relations", verification.relations.size)
            result.put("fields", verification.fields.size)
            result.put("describe", describeVerification(verification))
            if (code !in 200..299) result.put("error", providerError(reply, receipt.key))
        } catch (error: Throwable) {
            result.put("error", error.javaClass.simpleName).put("message", error.message ?: "")
        } finally {
            outFile.parentFile?.mkdirs()
            outFile.writeText(result.toString(2))
            android.util.Log.i("RemoteReportChain", "REMOTE_REPORT_CHAIN|$result")
            runOnUiThread { finish() }
        }
    }

    private fun dataset(): Dataset {
        val parsed = Csv.parseDelimited(csv)
        val limited = Csv.limitRows(parsed)
        val types = Csv.inferTypes(limited.rows, limited.columns.size)
        return Dataset(
            name = "chain-probe.csv", importedAt = 1,
            columns = limited.columns, rows = limited.rows, columnTypes = types,
            delimiter = limited.delimiter, truncated = limited.truncated, sourceRows = limited.totalRows,
        )
    }

    private fun providerError(body: String, key: String): String = runCatching {
        val root = JSONObject(body)
        root.optJSONObject("error")?.optString("message").orEmpty()
            .ifBlank { root.optString("message") }
    }.getOrDefault(body.replace(key, "***").take(300))
}
