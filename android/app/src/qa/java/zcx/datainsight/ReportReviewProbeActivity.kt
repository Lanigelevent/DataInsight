package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.UnprovisionedLlmClient

/** QA-only deterministic review of saved reports; no network or credentials. */
class ReportReviewProbeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runReview() }, "report-review-probe").start()
    }

    private fun runReview() {
        val dir = File(intent.getStringExtra("dir") ?: latestDir().absolutePath)
        val out = File(dir, "review.json")
        try {
            val host = AgentHost(File(filesDir, "agent-qa-review-${System.currentTimeMillis()}"), UnprovisionedLlmClient())
            val dataset = host.datasetOf("零售门店月度样本", SAMPLE_CSV, System.currentTimeMillis())
            val reports = JSONArray()
            for (file in dir.listFiles().orEmpty().filter { it.extension == "md" }.sortedBy { it.name }) {
                val review = host.review(dataset, file.readText())
                reports.put(JSONObject().put("file", file.name).put("passed", review.passed)
                    .put("checked", review.checked).put("briefNumbers", review.briefNumbers)
                    .put("unsourced", JSONArray(review.unsourced)).put("formula", JSONArray(review.formula))
                    .put("arithmetic", JSONArray(review.arithmetic)).put("relations", JSONArray(review.relations))
                    .put("fields", JSONArray(review.fields)))
            }
            out.writeText(JSONObject().put("ok", true).put("reports", reports).toString(2))
            host.close()
        } catch (error: Throwable) {
            out.writeText(JSONObject().put("ok", false).put("error", error.javaClass.simpleName)
                .put("message", error.message ?: "").toString(2))
        } finally {
            runOnUiThread { finish() }
        }
    }

    private fun latestDir(): File = File(filesDir, "benchmarks").listFiles().orEmpty()
        .filter { it.isDirectory && it.name.startsWith("remote-report-matrix-") }
        .maxBy { it.lastModified() }

    private companion object {
        val SAMPLE_CSV = """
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
    }
}
