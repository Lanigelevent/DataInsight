package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject

/**
 * 报告 / 追问返回里的字段解析（P1-1…P1-7）：轨迹、设定、要点、角色、质量、图、列画像。
 *
 * 与 [EnginePayloads] 分开住：那边是「引擎实况与声明」，这边是「一次分析与追问的产出」。
 * 引擎换形状时改动面就这两个文件——报告新增字段只看这一个，界面只消费模型。
 *
 * 解析纪律：**认不出就当作没有，不猜**——质量状态缺失是 unchecked 不是 pass，
 * 图点读不出就不画，列画像缺 distinct 就是 null。
 */
internal object EngineReportPayloads {

    /** 一次自动分析的返回 → 报告模型（含调用轨迹与降级实况）。 */
    fun agentReport(result: JSONObject): AgentReport {
        val steps = steps(result)
        val calls = result.optIntOr("calls", steps.size)
        val failed = result.optIntOr("failed", steps.count { !it.ok })
        val roles = LinkedHashMap<String, String>()
        val rolesJson = result.optJSONObject("roles")
        if (rolesJson != null) {
            /* 空值也留着：引擎把「这一档没有列」报成 ""，保留它才能区分「没这一档」
             * 与「这一档没列」；展示层（roleLine / 报告卡）自己跳过空值。 */
            for (name in rolesJson.keys()) roles[name] = rolesJson.optString(name, "")
        }
        val full = ReportResponseSanitizer.sanitize(result.optString("report", ""))
        val body = ReportResponseSanitizer.sanitize(result.optString("reportBody", "").ifBlank { full.body })
        val diagnostics = listOf(result.optString("diagnostics", ""), full.diagnostics, body.diagnostics)
            .filter { it.isNotBlank() }.distinct().joinToString("\n\n")
        return AgentReport(
            agentId = result.optString("agentId", ""),
            agentName = result.optString("agentName", ""),
            datasetId = result.optString("datasetId", ""),
            datasetName = result.optString("datasetName", ""),
            goal = result.optString("goal", ""),
            report = full.body,
            steps = steps,
            calls = calls,
            failed = failed,
            degraded = result.optBooleanOr("degraded", failed > 0),
            generatedAt = result.optString("generatedAt", ""),
            brief = brief(result),
            prompt = result.optString("prompt", ""),
            engine = EnginePayloads.engine(result.optJSONObject("engine")),
            reportHeader = result.optString("reportHeader", ""),
            reportBody = body.body,
            diagnostics = diagnostics,
            highlights = highlights(result),
            roles = roles,
            rolesSource = result.optString("rolesSource", ""),
            quality = quality(result.optJSONArray("quality")),
            charts = charts(result.optJSONArray("charts")),
            loop = EngineLoopPayloads.loop(result.optJSONObject("loop")),
        )
    }

    /** 一次追问的返回 → 答复模型。 */
    fun agentAnswer(result: JSONObject): AgentAnswer = AgentAnswer(
        agentId = result.optString("agentId", ""),
        agentName = result.optString("agentName", ""),
        datasetId = result.optString("datasetId", ""),
        datasetName = result.optString("datasetName", ""),
        question = result.optString("question", ""),
        answer = result.optString("answer", ""),
        reused = result.optBooleanOr("reused", false),
        rerun = result.optBooleanOr("rerun", false),
        calls = result.optIntOr("calls", 0),
        failed = result.optIntOr("failed", 0),
        generatedAt = result.optString("generatedAt", ""),
        engine = EnginePayloads.engine(result.optJSONObject("engine")),
        diagnostics = result.optString("diagnostics", ""),
    )

    /** 调用轨迹：每步的序号 / 方法 / 中文名 / 成败 / 耗时 / 说明。 */
    private fun steps(result: JSONObject): List<AgentStep> {
        val array = result.optJSONArray("steps") ?: return emptyList()
        val out = ArrayList<AgentStep>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            out.add(
                AgentStep(
                    index = item.optIntOr("index", i + 1),
                    method = item.optString("method", ""),
                    label = item.optString("label", ""),
                    ok = item.optBooleanOr("ok", false),
                    ms = item.optIntOr("ms", 0),
                    detail = item.optString("detail", ""),
                    error = item.optString("error", ""),
                ),
            )
        }
        return out
    }

    /** 这轮分析用的设定（参数名 → 取值）；追问重跑时原样带回去。 */
    private fun brief(result: JSONObject): Map<String, String> {
        val json = result.optJSONObject("brief") ?: return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (name in json.keys()) out[name] = json.optString(name, "")
        return out
    }

    /** 结论要点卡：标题与说明都有的才算一条（缺一个就不是一张能读的卡）。 */
    private fun highlights(result: JSONObject): List<ReportHighlight> {
        val array = result.optJSONArray("highlights") ?: return emptyList()
        val out = ArrayList<ReportHighlight>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i)
            val title = item?.optString("title", "").orEmpty()
            val detail = item?.optString("detail", "").orEmpty()
            if (item != null && title.isNotEmpty() && detail.isNotEmpty()) {
                out.add(ReportHighlight(title, detail, item.optString("tone", "info")))
            }
        }
        return out
    }

    /** 质量四维 → 模型；认不出的状态交给 QualityDimension 按"未检查"画（不猜成通过）。 */
    fun quality(array: JSONArray?): List<QualityDimension> {
        if (array == null) return emptyList()
        val out = ArrayList<QualityDimension>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val key = item.optString("key", "")
            val label = item.optString("label", "")
            if (key.isNotEmpty() && label.isNotEmpty()) {
                out.add(QualityDimension(key, label, item.optString("status", "unchecked"), item.optString("detail", "")))
            }
        }
        return out
    }

    /** 报告内嵌图 → 图模型：点少于两个的图不画（退回只读正文，不摆一张空图）。 */
    fun charts(array: JSONArray?): List<ReportChart> {
        if (array == null) return emptyList()
        val out = ArrayList<ReportChart>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            chart(item, i)?.let { out.add(it) }
        }
        return out
    }

    private fun chart(item: JSONObject, index: Int): ReportChart? {
        val pointsArray = item.optJSONArray("points") ?: return null
        val points = points(pointsArray)
        if (points.size < 2) return null
        return ReportChart(
            id = item.optString("id", "chart-$index"),
            title = item.optString("title", ""),
            series = ChartSeries(
                kind = if (item.optString("kind", "bar") == "line") ChartKind.Line else ChartKind.Bar,
                labelColumn = item.optString("labelColumn", ""),
                valueColumn = item.optString("valueColumn", ""),
                points = points,
                // 引擎给了五个点、画出来两根，图下那句"有 N 个点没画"不能写 0：
                // 少画不吭声就是这张图在骗人（第 8 步）。整张数组的长度是唯一的分母，
                // 不靠引擎再报一个数（老引擎没有这个字段）。
                skipped = pointsArray.length() - points.size,
            ),
        )
    }

    /** 逐点解析：不是业务标签（含空值转成的 "undefined"/"null"）、缺值、非有限值、负值都不画。 */
    private fun points(array: JSONArray): List<ChartPoint> {
        val out = ArrayList<ChartPoint>()
        for (i in 0 until array.length()) {
            val point = array.optJSONObject(i) ?: continue
            val label = point.optString("label", "")
            val value = if (point.has("value") && !point.isNull("value")) {
                point.optDouble("value", Double.NaN)
            } else {
                Double.NaN
            }
            if (ChartShapes.isRealLabel(label) && value.isFinite() && value >= 0) {
                val display = point.optString("display", "").ifBlank { value.toString() }
                val share = if (point.has("share") && !point.isNull("share")) {
                    point.optDouble("share", Double.NaN).takeIf { it.isFinite() }
                } else {
                    null
                }
                out.add(ChartPoint(label, value, display, share))
            }
        }
        return out
    }

    /** 列画像返回 → 列选择项（列角色确认用）：只要界面要显示的字段。 */
    fun columns(result: JSONObject): List<ColumnChoice> {
        val items = result.optJSONArray("items") ?: return emptyList()
        val out = ArrayList<ColumnChoice>()
        for (i in 0 until items.length()) {
            val item = items.optJSONObject(i) ?: continue
            val name = item.optString("name", "")
            if (name.isNotEmpty()) {
                out.add(
                    ColumnChoice(
                        name = name,
                        type = item.optString("type", ""),
                        distinct = if (item.has("distinct") && !item.isNull("distinct")) item.optInt("distinct") else null,
                        missing = item.optIntOr("missing", 0),
                    ),
                )
            }
        }
        return out
    }
}
