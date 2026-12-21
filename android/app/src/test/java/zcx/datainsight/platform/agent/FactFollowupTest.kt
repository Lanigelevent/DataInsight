package zcx.datainsight.platform.agent

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 确定性追问（CT-1-d 设备取证补口）：无模型档也要答，但只许答账本里算过的数。
 *
 * 立案形状：core 的 `askFollowup` 无条件调模型端口 ⇒ 不使用 AI 模型档追问必然失败，
 * 而引擎那一路的替身本来能答。这一组钉的是「答得出」与「不编」两侧。
 */
class FactFollowupTest {
    private fun ledgerOf(csv: String, name: String = "门店表") =
        FactLedgerBuilder.build(datasetFromParsed(name, 0L, Csv.parseDelimited(csv)), ColumnRoles())

    private val twoStores = "门店,金额\nA,100\nB,50\n"

    @Test
    fun 排名问句按从大到小取材且数字与账本同源() {
        val ledger = ledgerOf(twoStores)
        val out = FactFollowup.answer(ledger, "哪个门店卖得最好？", "数据分析师")
        assertTrue("抬头要带智能体名", out.contains("【数据分析师 · 追问】"))
        assertTrue("问题要原样回显", out.contains("问题：哪个门店卖得最好？"))
        val a = out.indexOf("A = 100.0")
        val b = out.indexOf("B = 50.0")
        assertTrue("账本里的聚合值要在场（A）", a >= 0)
        assertTrue("账本里的聚合值要在场（B）", b >= 0)
        assertTrue("从大到小：A 必须排在 B 前面", a < b)
        assertTrue("出处要写明这一问没走模型", out.contains("这一问没有调用模型"))
    }

    @Test
    fun 没算出的那一格明说没算而不是拿别的数顶() {
        val ledger = ledgerOf(twoStores)
        assertNull("前提：这份表没有日期列 ⇒ 账本里就没有趋势那一格", ledger.trend)
        val out = FactFollowup.answer(ledger, "最近走势怎么样？", "数据分析师")
        assertTrue("要说清这一轮没算趋势", out.contains("没有算出分组趋势"))
        assertTrue("不许拿聚合值冒充趋势结论", !out.contains("A = 100.0"))
    }

    @Test
    fun 没点名主题时把算过的都摆出来() {
        val out = FactFollowup.answer(ledgerOf(twoStores), "再说点什么", "数据分析师")
        assertTrue("兜底要说清给的是全部", out.contains("全部内容"))
        assertTrue("兜底也要带上算过的数", out.contains("A = 100.0"))
        assertTrue("兜底同样写明出处", out.contains("这一问没有调用模型"))
    }

    /* 出处那一行的**位置**也是判据：答复正文在界面上按 20 段折叠（`AgentModule.kt` 的 `PreviewPieces`），
     * 写在最后的那一句归因会被折进「展开全文」里——用户没点开就读不到自己看到的结论是谁算的
     * （2026-11-13 设备读数 D-160 抓到的就是这一形）。 */
    @Test
    fun 出处那句排在取材之前因为折叠只给前二十段() {
        val out = FactFollowup.answer(ledgerOf(twoStores), "再说点什么", "数据分析师")
        val provenance = out.indexOf("这一问没有调用模型")
        val body = out.indexOf("问题里没点名的部分")
        assertTrue("前提：这句出处与那段取材都在答复里", provenance >= 0 && body >= 0)
        assertTrue("归因必须排在取材之前：折叠之后才写就等于屏上没有", provenance < body)
    }

    @Test
    fun 空表照样答但答的是没算出什么() {
        val out = FactFollowup.answer(ledgerOf("门店,金额\n"), "哪个最好？", "数据分析师")
        assertTrue("空表不许编数", out.contains("不编数"))
        assertTrue("空表也要有出处那句", out.contains("这一问没有调用模型"))
    }

    @Test
    fun 合计含负值时占比如实说没算出来() {
        val ledger = ledgerOf("门店,金额\nA,-10\nB,50\n")
        assertTrue("前提：这一份的 share 是 NaN 哨兵", ledger.aggregates.all { !it.share.isFinite() })
        val out = FactFollowup.answer(ledger, "各门店占比是多少？", "数据分析师")
        assertTrue("占比算不出就要说算不出", out.contains("占比这一轮没算出来"))
        assertTrue("不许把 NaN 印给用户", !out.contains("NaN"))
    }

    @Test
    fun 异常问句在没有发现时说清扫过没有发现() {
        val ledger = ledgerOf(twoStores)
        assertTrue("前提：这份表扫不出非 LOW 发现", ledger.anomalies.findings.none { it.severity != com.stragent.core.report.AnomalySeverity.LOW })
        val out = FactFollowup.answer(ledger, "有什么异常吗？", "数据分析师")
        assertTrue("没有发现 ≠ 没扫，要把这句话说出来", out.contains("没有扫出条目"))
        assertTrue("要把覆盖情况交出来", out.contains("个月份"))
        assertTrue("不许编一条异常出来", !out.contains("HIGH/") && !out.contains("MEDIUM/"))
    }
}
