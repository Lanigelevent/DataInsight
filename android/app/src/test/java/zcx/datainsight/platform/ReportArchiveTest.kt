package zcx.datainsight.platform

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.export.ReportSanitizer
import zcx.datainsight.platform.export.SanitizedSource

/**
 * 报告历史（P1-1）与本地编码的判据。
 *
 * 两条底线：
 * - **转义不串行**：Markdown 天生带换行与竖线，落盘后原样读回来，不能少一段；
 * - **新的在前、同 id 覆盖、超上限裁剪**：历史列表的语义不能靠界面记，得钉在这里。
 *
 * D12 EX-11 第 7 步补的是第三条件：**用户看得见的那几段，走一趟盘不能变形**。
 * 样本按卡片点名的七类来（非空正文轨迹 / 质量 / 图表 / 中文换行转义 / 20→21 裁剪 /
 * 删除 / 分享复制字节相同），刻意**不**要求归档序列化完整 [AgentReport]——
 * D3-D-051 定的是 Markdown 快照，把结构化 loop 塞进历史是另一件事（D11 末条同样写法）。
 */
class ReportArchiveTest {

    @Test
    fun `正文导出只含正文，辅助信息单独保留`() {
        val report = sampleReport()
        val markdown = ReportExport.markdown(report)
        assertEquals("## 结论\n东城店最好", markdown)
        assertFalse(markdown.contains("由谁生成"))
        assertFalse(markdown.contains("口径抬头"))
        assertFalse(markdown.contains("分析要点"))

        val auxiliary = ReportExport.auxiliary(report)
        assertTrue(auxiliary.contains("## 分析要点"))
        assertTrue(auxiliary.contains("**结构**：东城店占比 40%"))
        assertTrue(auxiliary.contains("## 质量维度"))
        assertTrue(auxiliary.contains("完整性：通过 — 30 行全部有值"))
        assertTrue(auxiliary.contains("## 图表"))
        assertTrue(auxiliary.contains("东城店 2400 / 西城店 5400"))
        assertFalse(auxiliary.contains("列角色"))
        assertTrue(auxiliary.contains("## 口径与依据"))
        assertTrue(auxiliary.contains("口径抬头"))
    }

    /**
     * 图的两格口径要跟着 Markdown 出应用（挂账批 B 第二条）。
     *
     * 屏上有「值列（单位）」与「有 N 个点没画进图」两句，复制/分享的 Markdown 里过去一句都没有：
     * 同一张图一出门就变成一串没有单位、也看不出少画了什么的裸数字。
     * 两格都没读到的时候也不许摆出空括号或编一句"另有 0 个点"。
     */
    @Test
    fun `Markdown 里的图带单位与少画说明`() {
        val base = sampleReport().charts.first()
        val markdown = ReportExport.auxiliary(
            sampleReport().copy(
                charts = listOf(base.copy(series = base.series.copy(unit = "%", skipped = 2))),
            ),
        )
        assertTrue("单位要出得来：$markdown", markdown.contains("各门店销售额（%）："))
        assertTrue("少画的点要出得来：$markdown", markdown.contains("（另有 2 个点没画进图）"))

        val plain = ReportExport.auxiliary(sampleReport())
        assertFalse("没单位不许摆空括号", plain.contains("（%）"))
        assertFalse("没少画不许编一句说明", plain.contains("没画进图"))
    }

    @Test
    fun `归档读写原样往返（换行制表反斜杠都不串行）`() {
        val weird = ArchivedReport(
            id = "a|b|c|1",
            savedAt = 1_700_000_000_000L,
            title = "带\t制表\n换行\\反斜杠",
            subtitle = "由谁生成\t不使用 AI 模型",
            markdown = "## 结论\n\n第一行\n第二行\t带制表\\尾巴",
            datasetId = "ds-1",
            generatedAt = "2026-10-28 10:00:00",
        )
        val decoded = ReportArchive.decode(ReportArchive.encode(listOf(weird)))
        assertEquals(1, decoded.size)
        assertEquals(weird, decoded.first())
    }

    @Test
    fun `同 id 覆盖且新的在前`() {
        val old = entry("id-1", 100L)
        val other = entry("id-2", 200L)
        val overwritten = entry("id-1", 300L)
        val list = ReportArchive.remember(
            ReportArchive.remember(ReportArchive.remember(emptyList(), old), other),
            overwritten,
        )
        assertEquals(listOf("id-1", "id-2"), list.map { it.id })
        assertEquals(300L, list.first().savedAt)
        assertEquals(2, list.size)
    }

    @Test
    fun `超过提醒阈值仍全部保留且新的在前`() {
        var list = emptyList<ArchivedReport>()
        for (index in 1..ReportArchive.WarningThreshold + 5) {
            list = ReportArchive.remember(list, entry("id-$index", index.toLong()))
        }
        assertEquals(ReportArchive.WarningThreshold + 5, list.size)
        assertEquals("id-${ReportArchive.WarningThreshold + 5}", list.first().id)
        assertTrue("第 1 份不应被阈值淘汰", list.any { it.id == "id-1" })
    }

    @Test
    fun `同 id 覆盖不淘汰其他条目`() {
        val list = ReportArchive.remember(
            ReportArchive.remember(emptyList(), entry("id-1", 1L)),
            entry("id-1", 2L),
        )
        assertEquals(listOf("id-1"), list.map { it.id })
        assertEquals(2L, list.first().savedAt)
    }

    @Test
    fun `认不出的版本标记整份丢弃`() {
        assertTrue(ReportArchive.decode("DIH9\na\t1\tb\tc\td").isEmpty())
        assertTrue(ReportArchive.decode("").isEmpty())
        assertTrue(ReportArchive.decode("随便一段旧格式").isEmpty())
    }

    @Test
    fun `旧版 DIH1 仍可读取且关联字段留空但可按旧 id 回退匹配`() {
        val decoded = ReportArchive.decode("DIH1\na|ds-old|time|1\t2\t标题\t副标题\t正文")
        assertEquals(1, decoded.size)
        assertEquals("", decoded.first().datasetId)
        assertTrue(decoded.first().belongsTo("ds-old"))
    }

    @Test
    fun `新版归档保留数据集关联且旧 id 也能回退匹配`() {
        val entry = ReportArchive.entryOf(sampleReport(), savedAt = 42L)
        assertEquals("ds-1", entry.datasetId)
        assertTrue(entry.belongsTo("ds-1"))
        assertFalse(entry.belongsTo("ds-2"))
        val legacy = entry.copy(datasetId = "")
        assertTrue(legacy.belongsTo("ds-1"))
    }

    @Test
    fun `字段不足的坏行跳过而不半解析`() {
        val text = ReportArchive.encode(listOf(entry("id-1", 1L))) + "\n只\t两列"
        val decoded = ReportArchive.decode(text)
        assertEquals(1, decoded.size)
        assertEquals("id-1", decoded.first().id)
    }

    @Test
    fun `归档条目的副标题写明由谁生成`() {
        val entry = ReportArchive.entryOf(sampleReport(), savedAt = 42L)
        assertTrue(entry.subtitle.startsWith("不使用 AI 模型（固定规则）"))
        assertTrue(entry.subtitle.contains("2026-10-28 10:00:00"))
        assertFalse(entry.id.isBlank())
    }

    // ------------------------------------------------ ---- 第 7 步：用户可见内容走一趟盘不变形

    /** 带 id 的归档条目：三条的标题/正文/副标题各不相同，"删一条不许动别的"才量得出来。 */
    private fun richEntry(id: String, savedAt: Long) = ArchivedReport(
        id = id,
        savedAt = savedAt,
        title = "标题·$id",
        subtitle = "不使用 AI 模型（固定规则） · 2026-10-28 10:00:00",
        markdown = "# 数据分析师 · 门店销售\n\n## 正文\n\n这一份的正文属于 $id\n含换行与\t制表",
    )

    @Test
    fun `非空正文逐行进归档，读回来还是同一串字节`() {
        val body = "## 结论\n东城店最好（占比 40%）\n|门店|销售额|\n|-|-|\n|西城店|5400|\n第二行带\t制表与\\反斜杠"
        val report = sampleReport().copy(reportBody = body)
        val archived = ReportArchive.decode(
            ReportArchive.encode(listOf(ReportArchive.entryOf(report, savedAt = 1_700_000_000_000L))),
        ).single()
        assertArrayEquals(body.toByteArray(), archived.markdown.toByteArray())
        assertTrue("执行口径留在辅助信息里", archived.auxiliary.contains("口径抬头"))
        val back = ReportArchive.decode(ReportArchive.encode(listOf(archived))).single()
        assertArrayEquals(body.toByteArray(), back.markdown.toByteArray())
        assertArrayEquals(archived.auxiliary.toByteArray(), back.auxiliary.toByteArray())
    }

    @Test
    fun `正文缺失时回落全文，历史里不留空正文段`() {
        // 旧引擎只回 report、新引擎回 reportBody：归档不能因为走的是旧形状就存一段空白。
        val archived = ReportArchive.entryOf(
            sampleReport().copy(reportBody = "", report = "全文那份：西城店 5400"),
            savedAt = 1L,
        )
        assertEquals("全文那份：西城店 5400", archived.markdown)
        assertFalse("正文不能是空的", archived.markdown.isBlank())
    }

    @Test
    fun `缺数据那几段整段不出现，正文永远在`() {
        val sparse = sampleReport().copy(
            highlights = emptyList(), quality = emptyList(), charts = emptyList(), reportHeader = "",
        )
        val markdown = ReportExport.markdown(sparse)
        val auxiliary = ReportExport.auxiliary(sparse)
        for (heading in listOf("## 分析要点", "## 质量维度", "## 图表", "## 口径与依据")) {
            assertFalse("没数据就不该在辅助信息里摆出这个标题：$heading", auxiliary.contains(heading))
        }
        assertEquals("## 结论\n东城店最好", markdown)
    }

    @Test
    fun `质量三态与两张图都按原样进归档`() {
        val report = sampleReport().copy(
            quality = listOf(
                QualityDimension("completeness", "完整性", "pass", "30 行全部有值"),
                QualityDimension("accuracy", "准确性", "gap", "3 行金额为负"),
                QualityDimension("timeliness", "时效性", "unchecked", "这一轮没检查"),
            ),
            charts = listOf(
                ReportChart(
                    "structure", "各门店销售额",
                    ChartSeries(
                        ChartKind.Bar, "门店", "销售额",
                        listOf(
                            ChartPoint("东城店", 2400.0, "2400", 0.3),
                            ChartPoint("西城店", 5400.0, "5400", 0.7),
                            ChartPoint("南城店", 600.0, "600"),
                        ),
                    ),
                ),
                ReportChart(
                    "trend", "按月走势",
                    ChartSeries(
                        ChartKind.Line, "月份", "销售额",
                        listOf(ChartPoint("1月", 100.0, "100"), ChartPoint("2月", 260.0, "260")),
                    ),
                ),
            ),
        )
        val markdown = ReportExport.auxiliary(report)
        assertTrue(markdown.contains("- 完整性：通过 — 30 行全部有值"))
        assertTrue(markdown.contains("- 准确性：有缺口 — 3 行金额为负"))
        assertTrue(markdown.contains("- 时效性：未检查 — 这一轮没检查"))
        assertTrue(markdown.contains("- 各门店销售额：东城店 2400 / 西城店 5400 / 南城店 600"))
        assertTrue(markdown.contains("- 按月走势：1月 100 / 2月 260"))
        // 走一趟盘再比：图不重排、点不丢、状态文案不换口径
        val back = ReportArchive.decode(ReportArchive.encode(listOf(ReportArchive.entryOf(report, 9L)))).single()
        assertEquals(markdown, back.auxiliary)
    }

    @Test
    fun `中文全角竖线与字面反斜杠都不被当成转义`() {
        val weird = ArchivedReport(
            id = "数据分析师|ds-门店|2026-10-28 10:00:00|1700000000000",
            savedAt = 1_700_000_000_000L,
            title = "全角：（占比 40%）｜竖线 | 与 # 井号",
            // 反斜杠正好落在字段末尾——转义实现最容易在这里"吃掉"下一列分隔符
            subtitle = "行尾反斜杠 \\",
            markdown = "第一行的 \\n 是两个字面字符\n第二行才是真换行\r\n第三行 Windows 换行\t制表\t尾巴",
        )
        val back = ReportArchive.decode(ReportArchive.encode(listOf(weird))).single()
        assertEquals(weird, back)
        assertTrue("字面反斜杠+n 不能被展开成换行", back.markdown.contains("\\n 是两个字面字符"))
        assertTrue("真换行与 CRLF 都要按原样回来", back.markdown.contains("\n第二行才是真换行\r\n第三行"))
        assertTrue("CRLF 要按 CRLF 读回来", back.markdown.contains("\r\n第三行"))
        assertTrue("字段末尾的反斜杠不能吞掉下一列", back.subtitle.endsWith("反斜杠 \\"))
        assertArrayEquals(weird.markdown.toByteArray(), back.markdown.toByteArray())
    }

    @Test
    fun `第 21 份进来全部保留且第 1 份仍在`() {
        var list = emptyList<ArchivedReport>()
        for (index in 1..ReportArchive.WarningThreshold) {
            list = ReportArchive.remember(list, entry("id-$index", index.toLong()))
        }
        list = ReportArchive.remember(list, entry("id-new", 99L))
        assertEquals(ReportArchive.WarningThreshold + 1, list.size)
        assertEquals("id-new", list.first().id)
        assertTrue("历史不设上限，最旧那份不能被裁掉", list.any { it.id == "id-1" })
        assertEquals(
            (ReportArchive.WarningThreshold downTo 1).map { "id-$it" },
            list.drop(1).map { it.id },
        )
    }

    @Test
    fun `盘上多出一行全部读回`() {
        val rows = (1..ReportArchive.WarningThreshold + 1).map { entry("id-$it", it.toLong()) }.reversed()
        val decoded = ReportArchive.decode(ReportArchive.encode(rows))
        assertEquals(ReportArchive.WarningThreshold + 1, decoded.size)
        assertEquals("id-${ReportArchive.WarningThreshold + 1}", decoded.first().id)
        assertTrue("超出旧上限的那条（最旧）也必须读回来", decoded.any { it.id == "id-1" })
    }

    @Test
    fun `删一条只带走那一条，别的字节不动`() {
        val three = listOf(richEntry("id-1", 1L), richEntry("id-2", 2L), richEntry("id-3", 3L))
        val after = ReportArchive.forget(three, "id-2")
        assertEquals(listOf("id-1", "id-3"), after.map { it.id })
        // 留下的两条：标题、副标题、正文一个字节都不能变（删除不许顺手"整理"用户的报告）
        assertEquals(listOf(three[0].title, three[2].title), after.map { it.title })
        assertEquals(listOf(three[0].subtitle, three[2].subtitle), after.map { it.subtitle })
        assertArrayEquals(three[0].markdown.toByteArray(), after[0].markdown.toByteArray())
        assertArrayEquals(three[2].markdown.toByteArray(), after[1].markdown.toByteArray())
        // 落盘与内存同体：删完写下去、再读回来还是这两条
        assertEquals(after, ReportArchive.decode(ReportArchive.encode(after)))
        // 删一个不存在的 id ⇒ 一条不少
        assertEquals(three, ReportArchive.forget(three, "id-404"))
        // 逐条删空 ⇒ 干净的空清单（坏行、半条残留都不许在这里被读成一条）
        var list = three
        for (id in listOf("id-1", "id-2", "id-3")) list = ReportArchive.forget(list, id)
        assertTrue(list.isEmpty())
        assertTrue(ReportArchive.decode(ReportArchive.encode(list)).isEmpty())
    }

    @Test
    fun `复制与归档是原文那一份，分享是脱敏后的那一份（干净输入三者相同）`() {
        val report = sampleReport()
        // 归档与本机复制用的是 ReportExport.markdown(report) 这一串原文
        val live = ReportExport.markdown(report)
        val archived = ReportArchive.entryOf(report, savedAt = 1_700_000_000_000L)
        assertArrayEquals(live.toByteArray(), archived.markdown.toByteArray())
        // 从盘上读回来再比一次：历史里那条复制出去的字节，与现场这一份仍然相同
        val back = ReportArchive.decode(ReportArchive.encode(listOf(archived))).single()
        assertArrayEquals(live.toByteArray(), back.markdown.toByteArray())
        // 标题也同源：列表里写的、归档存的不是两套说法
        assertEquals(report.headline, back.title)
        assertEquals(archived.title, back.title)
        /* MA-3.2：分享出去的是脱敏件。干净输入上它与原文逐字节相同（脱敏器不误杀）；
         * 带手机号的输入上它必须不同，且原文不再出现。 */
        val cleanShare = ReportSanitizer.sanitize(report.headline, live, source = SanitizedSource.REPORT)
        assertEquals(live, cleanShare.markdown)
        val dirty = report.copy(reportBody = "## 结论\n东城店最好，联系 13800138000")
        val dirtyLive = ReportExport.markdown(dirty)
        val dirtyShare = ReportSanitizer.sanitize(dirty.headline, dirtyLive, source = SanitizedSource.REPORT)
        assertFalse(dirtyShare.markdown.contains("13800138000"))
        assertNotEquals(dirtyLive, dirtyShare.markdown)
    }

    @Test
    fun `提示词与诊断不进入正文但归档可恢复`() {
        val report = sampleReport().copy(
            prompt = "只供核对的提示词",
            diagnostics = "<thinking>内部推导</thinking>",
        )
        val archived = ReportArchive.entryOf(report, savedAt = 1L)
        assertFalse(archived.markdown.contains("提示词"))
        assertFalse(archived.markdown.contains("内部推导"))
        assertTrue(archived.auxiliary.contains("只供核对的提示词"))
        assertTrue(archived.auxiliary.contains("内部推导"))
        val back = ReportArchive.decode(ReportArchive.encode(listOf(archived))).single()
        assertEquals(archived.auxiliary, back.auxiliary)
    }

    @Test
    fun `同一轮换个时刻再存是两条，同刻重存只留一条`() {
        val report = sampleReport()
        val first = ReportArchive.entryOf(report, savedAt = 1L)
        val again = ReportArchive.entryOf(report, savedAt = 1L)
        val later = ReportArchive.entryOf(report, savedAt = 2L)
        // id 里带保存时刻是既定设计（AppViewModel 的注释也这么写）：同一轮存两次是两条，删哪条清哪条
        assertNotEquals(first.id, later.id)
        assertEquals(first.id, again.id)
        assertEquals(2, ReportArchive.remember(ReportArchive.remember(emptyList(), first), later).size)
        assertEquals(1, ReportArchive.remember(ReportArchive.remember(emptyList(), first), again).size)
        // 但两条的字节仍是同一份报告：重复保存不会"改稿"
        assertArrayEquals(first.markdown.toByteArray(), later.markdown.toByteArray())
    }

    private fun entry(id: String, savedAt: Long) = ArchivedReport(
        id = id,
        savedAt = savedAt,
        title = "标题 $id",
        subtitle = "副标题",
        markdown = "# 正文\n内容",
    )

    private fun sampleReport() = AgentReport(
        agentId = "data_analyst",
        agentName = "数据分析师",
        datasetId = "ds-1",
        datasetName = "门店销售",
        goal = "看看哪家店卖得好",
        report = "全文",
        steps = emptyList(),
        calls = 3,
        failed = 0,
        degraded = false,
        generatedAt = "2026-10-28 10:00:00",
        brief = linkedMapOf("industry" to "零售", "detail" to "详尽"),
        engine = ExecutionEngine("local", "rule", "", "", ""),
        reportHeader = "口径抬头",
        reportBody = "## 结论\n东城店最好",
        highlights = listOf(ReportHighlight("结构", "东城店占比 40%", "good")),
        roles = linkedMapOf("metric" to "销售额", "dimension" to "门店"),
        rolesSource = "user",
        quality = listOf(QualityDimension("completeness", "完整性", "pass", "30 行全部有值")),
        charts = listOf(
            ReportChart(
                id = "structure",
                title = "各门店销售额",
                series = ChartSeries(
                    kind = ChartKind.Bar,
                    labelColumn = "门店",
                    valueColumn = "销售额",
                    points = listOf(
                        ChartPoint("东城店", 2400.0, "2400", 0.3),
                        ChartPoint("西城店", 5400.0, "5400", 0.7),
                    ),
                ),
            ),
        ),
    )
}
