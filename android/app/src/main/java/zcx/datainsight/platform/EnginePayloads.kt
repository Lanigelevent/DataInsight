package zcx.datainsight.platform

import org.json.JSONObject

/**
 * 引擎返回的解析层：JSON → 领域模型（引擎实况与声明面）。
 *
 * 与 [EngineClient] 分开住的理由：传输层只管字节进字节出，解读层只管 JSON 进模型。
 * 引擎换了返回形状，要改的地方一眼可见——只有这个文件与 [EngineReportPayloads]
 * （那边管一次分析 / 追问的产出：轨迹、要点、质量、图、列画像）。
 */
internal object EnginePayloads {
    /** /health 的 result 段 → 引擎实况。 */
    fun health(result: JSONObject): EngineHealth {
        val storeJson = result.optJSONObject("store")
        /* 模型用量台账两段一次取好（批 L-1）：缺段就是 null（"引擎没说"）。 */
        val usageExtras = healthUsageExtras(result)
        /**
         * 没有 store 段 ⇒ **全空的不确定**，不是"落盘已关 + 0 份数据"（挂账批 B 第一条）。
         * 过去的 `StoreStatus("", false, 0, 0, 0, null)` 会让首页横幅凭空写"落盘已关（仅内存，重启即丢）"，
         * 那是把"引擎没说"渲染成了一次真实的降级。
         */
        val store = if (storeJson == null) {
            StoreStatus("", null, null, null, null, null)
        } else {
            StoreStatus(
                dir = storeJson.optString("dir", ""),
                persist = storeJson.optBooleanOrNull("persist"),
                max = storeJson.optIntOrNull("max"),
                datasets = storeJson.optIntOrNull("datasets"),
                unreadable = storeJson.optIntOrNull("unreadable"),
                lastWriteError = storeJson.optStringOrNull("lastWriteError"),
            )
        }
        return EngineHealth(
            service = result.optString("service", "unknown"),
            abilities = result.optIntOr("abilities", 0),
            pid = result.optIntOr("pid", 0),
            startedAt = result.optString("startedAt", ""),
            dataDir = result.optString("dataDir", store.dir),
            store = store,
            modelBackend = result.optJSONObject("modelBackend")?.let { mb ->
                /* 段在、但两个判定键没读到 ⇒ 这不是模型后端实况，交 null（挂账批 B）。
                 * 理由与本文件 engine()/ability()/agent() 同一条：缺判定键就整段不认，而不是
                 * 折成 enabled=false 后继续造出一个可读的「已关」——界面会照它写
                 * 「关（按不使用 AI 模型执行）」，那是替引擎宣布了一次执行方式（T-AGENT-4 的反面）。
                 * 引擎侧形状是硬契约（stepx/test/agent-check.js、studio-login-check.js、diag-check.js
                 * 各有一条断言钉着），真引擎永远走得到构造分支；这里只会挡住形状对不上的回执。
                 * mode 没有消费方，因此原样交出、缺键留空串，不替引擎写 "off"。
                 * 批 E-4：`real` 与 `active` 是**可选**两段——旧引擎没有它们就交 null / 空串，
                 * 界面按旧口径说话；`real` 段里三键缺一（state/written/ready）也不认这一段，
                 * 因为「真模型开没开」的结论只能来自引擎，不能由解析层补。 */
                val enabled = mb.optBooleanOrNull("enabled")
                val ready = mb.optBooleanOrNull("ready")
                if (enabled == null || ready == null) null
                else ModelBackendStatus(
                    mode = mb.optString("mode", ""),
                    enabled = enabled,
                    ready = ready,
                    model = mb.optString("model", ""),
                    real = mb.optJSONObject("real")?.let { r ->
                        val state = r.optStringOrNull("state")
                        val written = r.optBooleanOrNull("written")
                        val realReady = r.optBooleanOrNull("ready")
                        if (state == null || written == null || realReady == null) null
                        else RealModelStatus(
                            state = state,
                            written = written,
                            ready = realReady,
                            model = r.optString("model", ""),
                        )
                    },
                    active = mb.optString("active", ""),
                )
            },
            calls = result.optJSONObject("calls")?.let { c ->
                CallStats(
                    today = c.optIntOr("today", 0),
                    failed = c.optIntOr("failed", 0),
                    lastMethod = c.optString("lastMethod", ""),
                    lastCode = c.optString("lastCode", ""),
                )
            },
            audit = result.optJSONObject("audit")?.let { a ->
                AuditStatus(
                    enabled = a.optBooleanOr("enabled", false),
                    dir = a.optString("dir", ""),
                    today = a.optIntOr("today", 0),
                    writable = if (!a.has("writable") || a.isNull("writable")) null else a.optBoolean("writable", false),
                    lastError = a.optStringOrNull("lastError"),
                )
            },
            /* 模型用量台账（批 L-1）：两段都在 `healthUsageExtras()` 一处构造——
             * 一是让 health() 留在 detekt 的复杂度门槛内，二是让"缺段＝没说"只有一处写法可测。 */
            usage = usageExtras.first,
            modelUsage = usageExtras.second,
        )
    }

    /** /diagnostics 的 result 段 → 回执模型（条目数、说明、脱敏条数）。 */
    fun diagnostics(result: JSONObject): DiagnosticsReport {
        val notes = result.stringList("notes")
        return DiagnosticsReport(
            file = result.optString("file", ""),
            name = result.optString("name", ""),
            bytes = result.optLongOr("bytes", 0L),
            entries = result.optJSONArray("entries")?.length() ?: 0,
            notes = notes,
            redacted = result.optBooleanOr("redacted", false),
            secretsRedacted = result.optIntOr("secretsRedacted", 0),
            pruned = result.optJSONArray("pruned")?.length() ?: 0,
        )
    }

    /** 结果的 engine 段 → 由谁生成说明；没有 transport 就不是由谁生成说明（返回 null，不编）。 */
    fun engine(json: JSONObject?): ExecutionEngine? {
        if (json == null) return null
        val transport = json.optString("transport", "")
        if (transport.isEmpty()) return null
        return ExecutionEngine(
            transport = transport,
            backend = json.optString("backend", ""),
            model = json.optString("model", ""),
            fallbackReason = json.optString("fallbackReason", ""),
            note = json.optString("note", ""),
        )
    }

    /** 一条能力声明 → 能力描述；没有 method 的不是能力（返回 null）。 */
    fun ability(json: JSONObject?): AbilityDescriptor? {
        if (json == null) return null
        val method = json.optString("method", "")
        if (method.isEmpty()) return null
        return AbilityDescriptor(
            method = method,
            description = json.optString("description", ""),
            keywords = json.stringList("keywords"),
            params = params(json.optJSONObject("inputSchema")),
            timeoutSeconds = json.optIntOr("timeout", 15),
            execType = json.optString("execType", "LOCAL"),
            confirmRequired = json.optBooleanOr("confirmRequired", false),
            displayName = json.optString("displayName", ""),
            surface = json.optString("surface", Surfaces.CATALOG),
            /* riskLevel 优先；没声明时从 confirmRequired 推（向后兼容，D5-T-197）。 */
            riskLevel = json.optString("riskLevel", "").let { declared ->
                when {
                    declared in listOf("low", "medium", "high") -> declared
                    json.optBooleanOr("confirmRequired", false) -> "medium"
                    else -> "low"
                }
            },
        )
    }

    /** 一个智能体档案 → 档案模型；没有 id 的不是档案（返回 null）。 */
    fun agent(json: JSONObject?): AgentProfile? {
        if (json == null) return null
        val id = json.optString("id", "")
        if (id.isEmpty()) return null
        return AgentProfile(
            id = id,
            name = json.optString("name", id),
            summary = json.optString("summary", ""),
            focus = json.stringList("focus"),
            reportMethod = json.optString("reportMethod", ""),
            followupMethod = json.optString("followupMethod", ""),
            pluginId = json.optString("pluginId", ""),
            pluginName = json.optString("pluginName", ""),
            /* 档案的通道声明：没写就是空串「没说」，不折成 "local"（挂账批 B）。
             * 这个字段现在没有消费方，正是它该在此刻改干净的理由——留着一个会替插件
             * 宣布执行方式的缺省，下一个人读它时就是把猜测当实况（与本文件 engine()
             * 「没有 transport 就不是由谁生成说明」同一条口径：同一概念在两层不许相反）。 */
            transport = json.optString("transport", ""),
            /* 工具面权威与类别（D3-D-047）：原样交出来，「tools 优先、没声明退回 focus」
             * 这条规则只写在 AgentProfile.toolFace 一处，解析层不另判一次。 */
            tools = json.stringList("tools"),
            kind = json.optString("kind", ""),
        )
    }

    /** 一次自动分析的返回 → 报告模型；字段解析在 [EngineReportPayloads]（报告形状的改动面）。 */
    fun agentReport(result: JSONObject): AgentReport = EngineReportPayloads.agentReport(result)

    /** 一次追问的返回 → 答复模型；同上，解析在 [EngineReportPayloads]。 */
    fun agentAnswer(result: JSONObject): AgentAnswer = EngineReportPayloads.agentAnswer(result)

    /** inputSchema → 参数清单（名字、类型、必填、三段说明、枚举值）。 */
    fun params(schema: JSONObject?): List<ParamSpec> {
        val properties = schema?.optJSONObject("properties") ?: return emptyList()
        val required = schema.optJSONArray("required")
        val requiredNames = HashSet<String>()
        if (required != null) {
            for (i in 0 until required.length()) requiredNames.add(required.optString(i, ""))
        }
        val out = ArrayList<ParamSpec>()
        for (name in properties.keys()) {
            val spec = properties.optJSONObject(name) ?: JSONObject()
            out.add(
                ParamSpec(
                    name = name,
                    type = spec.optString("type", "string"),
                    required = name in requiredNames,
                    doc = parseParamDoc(spec.optString("description", "")),
                    enumValues = spec.stringList("enum"),
                    enumTitles = spec.optJSONObject("enumTitles")?.let { titles ->
                        val labels = linkedMapOf<String, String>()
                        for (key in titles.keys()) labels[key] = titles.optString(key, "")
                        labels
                    } ?: emptyMap(),
                    title = spec.optString("title", ""),
                    defaultValue = spec.optString("default", ""),
                ),
            )
        }
        return out
    }
}

/**
 * 参数描述是「作用: … 缺省处理: … 例值: …」三段式（契约里就是这么写的），
 * 拆成三段给界面分层显示；某段没写就留空，不编。
 */
fun parseParamDoc(raw: String): ParamDoc {
    val text = raw.trim()
    return ParamDoc(
        purpose = segment(text, "作用:", listOf("缺省处理:", "例值:")),
        fallback = segment(text, "缺省处理:", listOf("例值:")),
        example = segment(text, "例值:", emptyList()),
    )
}

private fun segment(text: String, marker: String, stops: List<String>): String {
    val start = text.indexOf(marker)
    if (start < 0) return ""
    val from = start + marker.length
    var end = text.length
    for (stop in stops) {
        val index = text.indexOf(stop, from)
        if (index in 0 until end) end = index
    }
    return text.substring(from, end).trim().trimEnd('。', '.')
}

/**
 * `/health` 里模型用量台账的两段（批 L-1）：一次取出、一起交回，
 * 免得 `health()` 里两处 `?.let` 把复杂度顶过门槛，也免得两处对"缺段"各判一次。
 */
private fun healthUsageExtras(result: JSONObject): Pair<UsageStatus?, ModelUsage?> = Pair(
    result.optJSONObject("usage")?.let(::parseUsageStatus),
    result.optJSONObject("modelUsage")?.let(::parseModelUsage),
)

/**
 * 台账自身状况四键（批 L-1）。缺段由调用方判成 `null`（"引擎没说"），这里不兜默认值。
 */
private fun parseUsageStatus(s: JSONObject): UsageStatus = UsageStatus(
    enabled = s.optBooleanOr("enabled", false),
    dir = s.optString("dir", ""),
    retainDays = s.optIntOr("retainDays", 0),
    lastError = s.optString("lastError", ""),
)

/**
 * 今日模型用量（批 L-1）。
 *
 * `null` 与 `0` 是两句不同的话：`tokens=null` 是服务商没报 usage、`ttftAvg=null` 是
 * 一次都没观测到首字到达——**都不许折成 0**，否则"没测到"会被界面念成"没花钱 / 秒回"。
 * 缺键与显式 null 都走 `optIntOrNull`，缺段的整体判断留给 `health()`。
 */
private fun parseModelUsage(m: JSONObject): ModelUsage {
    val channels = m.optJSONObject("byChannel")
    val modelArray = m.optJSONArray("models")
    val models = ArrayList<ModelUsageEntry>(modelArray?.length() ?: 0)
    if (modelArray != null) {
        for (i in 0 until modelArray.length()) {
            val one = modelArray.optJSONObject(i) ?: continue
            models.add(
                ModelUsageEntry(
                    model = one.optString("model", ""),
                    calls = one.optIntOr("calls", 0),
                    tokens = one.optIntOrNull("tokens"),
                    tokensUnknown = one.optIntOr("unknown", 0),
                ),
            )
        }
    }
    return ModelUsage(
        day = m.optString("day", ""),
        calls = m.optIntOr("calls", 0),
        ok = m.optIntOr("ok", 0),
        failed = m.optIntOr("failed", 0),
        tokens = m.optIntOrNull("tokens"),
        tokensUnknown = m.optIntOr("tokensUnknown", 0),
        ttftAvg = m.optIntOrNull("ttftAvg"),
        msAvg = m.optIntOrNull("msAvg"),
        studio = channels?.optIntOr("studio", 0) ?: 0,
        real = channels?.optIntOr("real", 0) ?: 0,
        models = models,
    )
}
