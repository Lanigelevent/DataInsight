package zcx.datainsight.platform

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.action.ActionEffectDiagnostics
import zcx.datainsight.platform.action.ActionEffectSummary
import zcx.datainsight.platform.agent.ModelCapabilityDiagnostics
import zcx.datainsight.platform.agent.ProviderCapabilitySummary

/**
 * 进程内那一路的诊断包供给（批 CT-1-e）：**本机真有的材料** + **引擎独有材料的具名缺席**。
 *
 * 为什么是「搬 + 分档」而不是整份照搬：引擎那份包里有三条材料只有引擎自己产得出来
 * （`/health` 快照、调用指标、审计尾巴）。进程内那一路没有等价物 ⇒ 逐条点名「这一路没有」，
 * **不留空文件、不拿别的顶位**（C-040：没有这份材料与这份材料是空的，是两件事）。
 * 脱敏、截断、成包、回执、保留策略这条算法与引擎逐字同形（[DiagnosticsBundle] / [DiagnosticsRedaction]，
 * 由 36 条跑出来的金标对账），所以「先脱敏再落盘」这条安全前提在两条路上是同一份实现口径。
 *
 * 🔴 黑名单一个字节都不进包：数据集明文、Studio 会话文件、宿主令牌文件、Key。
 * 它们只作为**脱敏输入**（读出具体值用于替换），内容本身不写入 zip。
 */
object DiagnosticsLocal {

    /** 引擎独有、这一路产不出来的三条材料：名字与原因都要进 manifest 与 notes。 */
    fun missingMaterials(): List<MissingMaterial> = listOf(
        MissingMaterial("health.json", "这一路没有引擎 /health 快照：进程内那一路不起引擎，健康面由本机状态承担"),
        MissingMaterial("calls.json", "这一路没有引擎调用指标：进程内那一路不经引擎 /exec，没有那份计数"),
        MissingMaterial("audit-tail.jsonl", "这一路没有引擎审计尾巴：审计写在引擎侧，进程内那一路不产这份记录"),
    )

    /** logcat 尾巴的读数（读不到就如实说读不到，不去掉 --pid 重试——那会把别的应用日志卷进包）。 */
    data class LogcatReading(val text: String, val note: String)

    /** 持久化运行日志的尾巴；与 logcat 不同，它不依赖系统缓冲区是否还在。 */
    data class RuntimeLogReading(val text: String, val note: String = "")

    /**
     * 本机配置摘要的输入：只交**非凭据**的格，Key 与 base 地址一律不进这一层。
     * 也不交「本机没有真源」的格（例如会话条数：进程内那一路的会话盘点要另读存储，
     * 本批不为一份摘要去开那条读法）——少一格比填一个假数好。
     */
    data class LocalConfig(
        val analysisPath: String,
        val channelSlug: String,
        val modelName: String,
        val keyConfigured: Boolean,
        val studioLoggedIn: Boolean,
        val datasetCount: Int,
        val actionEffects: List<ActionEffectSummary> = emptyList(),
        /** MA-2.3：当前通道的能力画像（非敏感）；不使用 AI 模型/null 时不出现在 config.json。 */
        val providerCapabilities: ProviderCapabilitySummary? = null,
    )

    /**
     * README：白名单按**这一路真有的条目**写，另起一段点名缺席的三条。
     * 照抄引擎那份 README 会把「包里有 health.json」这句假话一起抄进来。
     */
    fun readme(): String {
        val missing = missingMaterials()
        return buildString {
            appendLine("DataInsight 诊断包（格式 ${DiagnosticsBundle.FORMAT}）")
            appendLine()
            appendLine("这份包给排障用，生成时已经先脱敏再落盘。")
            appendLine("来路：进程内那一路（str-agent core），全部在本机完成，不联网。")
            appendLine()
            appendLine("白名单（只收这些）：")
            appendLine("- manifest.json     包自身的元信息与条目清单（含缺席材料点名）")
            appendLine("- config.json       脱敏后的本机配置摘要（分析路径、通道、模型名、有没有 Key、盘点条数）")
            appendLine("- logcat-tail.txt   本应用自身进程的 logcat 尾巴（最多 ${DiagnosticsBundle.LOGCAT_TAIL_LINES} 行；读不到就写明原因）")
            appendLine("- runtime-log.jsonl 应用持久化运行日志（关键状态、耗时、取消与异常；最多 512KB）")
            appendLine()
            appendLine("这一路没有的材料（不是空文件，是根本没有）：")
            for (m in missing) appendLine("- ${m.name}：${m.why}")
            appendLine()
            appendLine("黑名单（永远不进包）：")
            appendLine("- 数据集明文（沙箱里的用户表格）")
            appendLine("- Step Studio 会话文件（studio/session.json）")
            appendLine("- 宿主令牌文件（host-token）与模型 Key")
            appendLine("它们只作为脱敏输入：读出具体值用于替换，内容本身一个字节都不写入 zip。")
            appendLine()
            appendLine("脱敏口径：所有文本在写入前替换令牌/会话的具体值，并抹掉")
            appendLine("DSESSIONID / _uticket / Authorization / X-Sig / Cookie 等赋值形态（替换为 ${DiagnosticsRedaction.REDACTED}）。")
            append("如果仍然看到疑似凭据，请按 M3-C-029 处理并补判据，不要直接转发这份包。")
        }
    }

    /** 本机配置摘要：只列已知键，绝不把整份 prefs 交出去（那是凭据清单）。 */
    fun configJson(config: LocalConfig): String {
        val missing = JSONArray()
        for (m in missingMaterials()) missing.put(JSONObject().put("name", m.name).put("why", m.why))
        val json = JSONObject()
            .put("origin", "in-process")
            .put("analysisPath", config.analysisPath)
            .put("modelChannel", config.channelSlug)
            .put("modelName", config.modelName)
            .put("keyConfigured", config.keyConfigured)
            .put("studioLoggedIn", config.studioLoggedIn)
            .put("datasets", config.datasetCount)
            .put("actionEffects", JSONArray(ActionEffectDiagnostics.json(config.actionEffects)))
            .put("missing", missing)
        config.providerCapabilities?.let {
            json.put("providerCapabilities", JSONObject(ModelCapabilityDiagnostics.json(it)))
        }
        return json.toString(2)
    }

    /** 包自身的元信息：来路、脱敏实况、条目清单、缺席点名、notes。 */
    fun manifestJson(
        nowMs: Long,
        redacted: Boolean,
        secretsCount: Int,
        entryNames: List<String>,
        notes: List<String>,
    ): String {
        val missing = JSONArray()
        for (m in missingMaterials()) missing.put(JSONObject().put("name", m.name).put("why", m.why))
        return JSONObject()
            .put("format", DiagnosticsBundle.FORMAT)
            .put("createdAt", java.time.Instant.ofEpochMilli(nowMs).toString())
            .put("createdAtMs", nowMs)
            .put("generator", "platform/DiagnosticsBundle.kt + platform/DiagnosticsLocal.kt")
            .put("origin", "in-process")
            .put("redacted", redacted)
            .put("redaction", JSONObject().put("mode", if (redacted) "literal+shape" else "none").put("secrets", secretsCount))
            .put("entries", JSONArray(entryNames))
            .put("missing", missing)
            .put("notes", JSONArray(notes))
            .toString(2)
    }

    /**
     * 这一路的材料清单（五条）。manifest 里的 notes 是**打包那一刻**的快照；
     * 截断说明发生在它之后，随回执交给界面，不回头重写 zip 里的 manifest（引擎同口径）。
     */
    fun rawEntries(
        config: LocalConfig,
        logcat: LogcatReading,
        nowMs: Long,
        secretsCount: Int,
        runtimeLog: RuntimeLogReading = RuntimeLogReading("", "运行日志尚未初始化或还没有记录"),
    ): List<RawEntry> {
        val notes = ArrayList<String>()
        if (logcat.note.isNotEmpty()) notes.add(logcat.note)
        if (runtimeLog.note.isNotEmpty()) notes.add(runtimeLog.note)
        for (m in missingMaterials()) notes.add("这一路没有 ${m.name}：${m.why}")
        val names = listOf("README.txt", "manifest.json", "config.json", "logcat-tail.txt", "runtime-log.jsonl")
        return listOf(
            RawEntry("README.txt", readme()),
            RawEntry("manifest.json", manifestJson(nowMs, true, secretsCount, names, notes)),
            RawEntry("config.json", configJson(config)),
            RawEntry("logcat-tail.txt", logcat.text),
            RawEntry("runtime-log.jsonl", runtimeLog.text),
        )
    }

    /**
     * 落盘 + 保留策略 + 回执。目录是应用私有的 `files/export`（与引擎那份同一个位置，
     * 用户不必因为换了来路就去另一个目录找包）。
     *
     * 权限：写完把「其他人可读/可写」关掉（引擎用 mode 0600，Android 上没有那个位，
     * 用 File 的 owner-only 开关表达同一件事）。
     */
    @Suppress("LongParameterList") // 诊断包边界与 manifest 材料清单逐项对应，拆对象会隐藏白名单。
    fun export(
        dir: File,
        config: LocalConfig,
        logcat: LogcatReading,
        secrets: List<String>,
        nowMs: Long,
        runtimeLog: RuntimeLogReading = RuntimeLogReading("", "运行日志尚未初始化或还没有记录"),
    ): DiagnosticsReceipt {
        val collected = DiagnosticsRedaction.collectSecrets(secrets)
        val raw = rawEntries(config, logcat, nowMs, collected.size, runtimeLog)
        val bundle = DiagnosticsBundle.assemble(raw, collected)
        val zip = DiagnosticsBundle.makeZip(bundle.entries)
        if (!dir.exists()) dir.mkdirs()
        val name = DiagnosticsBundle.fileName(nowMs)
        val file = File(dir, name)
        file.writeBytes(zip)
        file.setReadable(false, false)
        file.setWritable(false, false)
        file.setExecutable(false, false)
        file.setReadable(true, true)
        file.setWritable(true, true)
        val existing = dir.list()?.toList() ?: emptyList()
        val plan = DiagnosticsBundle.pruneNames(existing)
        val pruned = ArrayList<String>()
        for (victim in plan.removed) {
            // 删不掉就留着：保留策略是尽力而为，不把导出带崩（引擎同口径）。
            if (File(dir, victim).delete()) pruned.add(victim)
        }
        return DiagnosticsReceipt(
            file = file.absolutePath,
            name = name,
            bytes = zip.size,
            entries = bundle.entries.map { EntrySize(it.name, it.data.size) },
            notes = bundle.notes,
            redacted = bundle.redacted,
            secretsRedacted = bundle.secretsRedacted,
            pruned = pruned,
        )
    }
}
