package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import android.util.Log
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import zcx.datainsight.platform.ReportPdfWriter
import zcx.datainsight.platform.export.ReportSanitizer
import zcx.datainsight.platform.export.SanitizedSource

/** QA-only：真机生成含中文的 PDF，验证系统字体排版/落盘路径（不进正式包）。 */
class PdfProbeActivity : Activity() {
    private val finished = AtomicBoolean(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runProbe() }, "pdf-probe").start()
    }

    private fun runProbe() {
        val outDir = File(filesDir, "benchmarks").apply { mkdirs() }
        val stem = intent.getStringExtra("output") ?: "pdf-probe"
        val jsonFile = File(outDir, "$stem.json")
        try {
            val markdown = """
                # 中文渲染测试报告

                本月销售量为 1200 件，出库 300 件，净利润 900。

                ## 门店明细

                | 门店 | 数量 |
                | --- | --- |
                | 东店 | 1200 |
                | 西店 | 800 |

                - 结论一：销售量保持增长
                - 结论二：成本可控
                - 结论三：下月继续关注设备巡检
            """.trimIndent()
            val document = ReportSanitizer.sanitize(
                "中文渲染测试报告",
                markdown,
                source = SanitizedSource.REPORT,
            )
            val target = File(outDir, "$stem.pdf")
            val bytes = ReportPdfWriter.write(target, document)
            val digest = MessageDigest.getInstance("SHA-256").digest(target.readBytes())
                .joinToString("") { "%02x".format(it) }
            val result = JSONObject()
                .put("ok", true)
                .put("bytes", bytes)
                .put("sha256", digest)
                .put("path", target.absolutePath)
                .put("title", document.title)
                .put("sanitizedHits", document.summary.totalHits)
                .put("preview", document.preview)
            jsonFile.writeText(result.toString(2))
            Log.i("PdfProbe", "PDF_PROBE|$result")
        } catch (error: Throwable) {
            val failure = JSONObject()
                .put("ok", false)
                .put("error", error.javaClass.simpleName)
                .put("message", error.message ?: "")
            jsonFile.writeText(failure.toString(2))
            Log.e("PdfProbe", "PDF_PROBE_FAILED|$failure", error)
        } finally {
            finished.set(true)
            runOnUiThread { finish() }
        }
    }
}
