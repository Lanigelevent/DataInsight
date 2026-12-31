package zcx.datainsight.presentation.datasets


import zcx.datainsight.copy
import android.app.Application
import android.net.Uri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.AppUiState
import zcx.datainsight.AppViewModel
import zcx.datainsight.HostApplication
import zcx.datainsight.cap.device.ReportNotifier
import zcx.datainsight.platform.AbilityCatalog
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.CatalogOrigin
import zcx.datainsight.platform.DeviceCap
import zcx.datainsight.platform.DeviceCapWording
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.Inbox
import zcx.datainsight.platform.InboxFile
import zcx.datainsight.platform.InProcessCatalog
import zcx.datainsight.platform.InProcessReportAbility
import zcx.datainsight.platform.SampleFlowCoordinator
import zcx.datainsight.platform.SampleStep
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.AnalysisPaths
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.InProcessAgents
import zcx.datainsight.platform.dataset.DatasetAuthority
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.dataset.DocxDocument
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.ocr.DocxImageOcr
import zcx.datainsight.platform.ocr.DocxOcrResult
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.ImportWording
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.StrictDatasetCsv
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase
import zcx.datainsight.platform.text.TextRecordView
import com.stragent.core.report.ReportLib
import java.io.File

internal interface DatasetHost {
    val stateFlow: MutableStateFlow<AppUiState>
    val scope: CoroutineScope
    fun app(): Application
    fun hostApplication(): HostApplication
    val accessPrefs: FilePrefsStore
    val sandbox: DatasetSandbox
    val sampleFlow: SampleFlowCoordinator
    val loadDatasetsUseCase: LoadDatasetsUseCase
    fun migrateOnce(): MigrationReport
    suspend fun runImport(
        name: String,
        payload: String,
        prose: Boolean = false,
        metrics: DatasetMetrics = DatasetMetrics(),
    ): ImportResult
    suspend fun runImportMixed(
        name: String,
        csv: String,
        proseText: String,
        metrics: DatasetMetrics = DatasetMetrics(),
    ): ImportResult
    suspend fun deleteDatasetNow(datasetId: String): Boolean
    fun selectDataset(datasetId: String)
    fun selectAgent(agentId: String)
    fun runAgentAnalysis()
    fun recognizeImage(uri: Uri, chinese: Boolean)
}

internal class DatasetController(private val host: DatasetHost) {
    private val stateFlow get() = host.stateFlow
    private val scope get() = host.scope
    private val app get() = host.app()
    private val accessPrefs get() = host.accessPrefs
    private val sandbox get() = host.sandbox
    private val sampleFlow get() = host.sampleFlow
    private val loadDatasetsUseCase get() = host.loadDatasetsUseCase

/**
 * 拉能力面 + 智能体档案（批 CT-1-f：引擎运行面退役后只有本机这一条出处）。
 *
 * 能力面现读 core 自己的声明（`AgentHost.declaredCapabilities()` → 上游清单的 contributes），
 * 档案由本机合成（`InProcessAgents.profile()`）——**不向引擎要目录、也不抄一份名单**。
 */
fun loadCatalog() {
    scope.launch {
        loadInProcessCatalog()
        /* 档案**一定在场且排最前**（2026-11-12 设备现场立案）：`AgentModule` 按
         * `agents.isEmpty()` 闸住整条分析，档案缺席等于分析功能整体不可用。 */
        val localId = AnalysisPaths.IN_PROCESS_AGENT_ID
        val local = InProcessAgents.profile()
        stateFlow.update { s ->
            s.copy(
                agents = listOf(local) + s.agents.filterNot { it.id == localId },
                selectedAgentId = localId,
            )
        }
    }
}

/**
 * 进程内那一路的目录（批 CT-1-e）：现读 core 的声明。
 *
 * 读的是 core 的**声明**（插件清单），所以既不起宿主也不造端口：读一份清单不该打模型，
 * 也不该为了凑形状去碰 CW-2 那把「不许给 AgentHost 写死占位端口」的锁。
 * 读不到就把来路记成 UNKNOWN 并保留上一份——不拿空表冒充"core 声明了零条"。
 */
suspend fun loadInProcessCatalog() {
    val faces = try {
        withContext(Dispatchers.IO) { AgentHost.declaredCapabilities() }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        WorkflowErrors.report(
            workflow = "CATALOG",
            stage = "load",
            cause = e,
            userMessage = "读取能力目录失败",
        )
        null
    }
    if (faces == null) {
        stateFlow.update { it.copy(catalogOrigin = CatalogOrigin.UNKNOWN) }
        return
    }
    stateFlow.update {
        /* S4-C：上游已声明报告参数面 ⇒ 目录不再是空表；选择项以 prefs 现值作初值，
         * 与 InProcessSettings.overrides 的发出口同源（用户没选过时显示的就是真会发出去的值）。 */
        val ability = InProcessReportAbility.ability(faces)
        val catalog = if (ability != null) AbilityCatalog(listOf(ability)) else AbilityCatalog(emptyList())
        val seeded = mapOf(
            "industry" to ReportLib.getIndustry(accessPrefs).id,
            "reportType" to ReportLib.getReportType(accessPrefs).id,
            "depth" to ReportLib.getDepth(accessPrefs),
        ) + it.analysisChoices
        it.copy(
            catalogOrigin = CatalogOrigin.IN_PROCESS,
            declaredCapabilities = InProcessCatalog.of(faces),
            catalog = catalog,
            analysisChoices = seeded,
        )
    }
}

/**
 * 拉数据集清单（只读，不改淘汰记账）。
 *
 * 两次防抖/乱序保护：
 * - 界面层对输入做 300ms 防抖（见数据集页），逐字敲不会变成逐次 /exec；
 * - 这里再用一个自增序号挡住**迟到的旧响应**——本地回环虽然快，但引擎重启/大表
 *   都可能让先发的请求后回，旧结果覆盖新查询会让"搜 A 显示 B"（[datasetSeq]）。
 */
fun loadDatasets(query: String) {
    val seq = ++datasetSeq
    scope.launch {
        stateFlow.update { it.copy(datasetsLoading = true, datasetsError = null, datasetQuery = query) }
        /* 批 CT-0a：清单改吃沙箱。引擎 down 的时候数据集页也该有话说——
         * 权威在本机，就不该被引擎的可用性闸住（这正是换面要买的东西）。 */
        val summaries = try {
            withContext(Dispatchers.IO) {
                host.migrateOnce()
                loadDatasetsUseCase.execute(query)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            /* 静默吞掉会把"沙箱初始化失败"演成"本机还没有数据集"（2026-11-23 全新安装现场：
             * 样例/导入全无操作、files/datasets 从不创建）。日志留真因，界面那侧仍按未读到处理。 */
            val message = "读取数据集清单失败：" + (e.message ?: e.javaClass.simpleName)
            WorkflowErrors.report(
                workflow = "DATASET",
                stage = "load",
                cause = e,
                userMessage = message,
                fields = mapOf("queryLength" to query.length),
            )
            if (seq == datasetSeq) stateFlow.update { it.copy(datasetsLoading = false, datasetsError = message) }
            null
        }
        if (seq != datasetSeq) return@launch
        if (summaries != null) {
            stateFlow.update {
                it.copy(
                    datasetsLoading = false,
                    datasetsError = null,
                    datasets = summaries.items.map { entry ->
                        DatasetSummary(
                            datasetId = entry.id,
                            name = entry.name,
                            rows = entry.rows,
                            columns = entry.columns,
                            importedAt = entry.importedAtMs,
                            hasTime = entry.hasTime,
                            format = entry.format,
                            sourceName = entry.sourceName,
                            proseChars = entry.proseChars,
                            tableCount = entry.tableCount,
                            imageCount = entry.imageCount,
                            ocrImageCount = entry.ocrImageCount,
                        )
                    },
                    dataProblems = summaries.problems.map { DatasetProblem(it.file, it.reason) },
                    // 份数是**未筛选**的清单长度：搜索框那页的条数不是"本机有几份"（两处不同数会被读成清单丢了）
                    sandboxUsed = summaries.used,
                    sandboxCapacity = summaries.capacity,
                    sandboxDir = summaries.directory,
                )
            }
        }
    }
}

/**
 * 清掉一件**读不出或不安全**的记录（`T-SANDBOX-ORPHAN-DEADEND-1` 的出路）。
 *
 * 走的仍是 `sandbox.remove` 的三件口径（`.json` / `.csv` / `.meta.json` 一起清）——
 * 只清其中两件会留下新的孤儿，那正是这条动线的起点。清完立刻重读清单：
 * 用户点完要看见"少了一格、导入恢复了"，而不是等下一次冷启动才发现。
 */
fun deleteProblemRecord(id: String) {
    scope.launch {
        val removed = try {
            withContext(Dispatchers.IO) { sandbox.remove(id) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "DATASET",
                stage = "delete_problem",
                cause = e,
                userMessage = "清掉「$id」没成功：${e.message ?: "原件未动"}",
                correlationId = id,
            )
            stateFlow.update { it.copy(runError = failure.userMessage) }
            return@launch
        }
        if (!removed) {
            val failure = WorkflowErrors.report(
                workflow = "DATASET",
                stage = "delete_problem",
                cause = null,
                userMessage = "读不出「$id」这一件：它已经不在盘上了（清单随后会重读）",
                correlationId = id,
                code = "NOT_FOUND",
                nextStep = "重读数据集清单后再试。",
            )
            stateFlow.update { it.copy(runError = failure.userMessage) }
        }
        loadDatasets(stateFlow.value.datasetQuery)
    }
}

/** 数据集查询的轮次号：只让最后一次请求的结果落地（旧响应迟到就丢）。 */
private var datasetSeq = 0

/** 关掉「上一次执行失败」的横幅（数据集页那颗"知道了"）。 */
fun dismissRunError() {
    stateFlow.update { it.copy(runError = null) }
}

/**
 * 导入一份材料（批 CT-0a 起走沙箱）。幂等由"内容 sha 编号"负责：同一份材料重导回到同一编号，
 * 与引擎旧口径同形；拒绝时原件未覆盖，原因照实进横幅。
 * 原来那条通用 `runAbility` 通道随换面一起退休——它没有别的调用者，留着就是第二权威的入口。
 */
fun importDataset(name: String, csv: String) {
    val sourceName = name.ifBlank { "粘贴的材料" }
    scope.launch {
        AppRuntimeLog.log("paste_import_started", fields = mapOf("chars" to csv.length))
        stateFlow.update { it.copy(running = true, runError = null, fileImportNotice = "") }
        val taskId = "DATASET_IMPORT:paste:${System.currentTimeMillis()}"
        TaskCheckpoints.begin(
            taskId = taskId,
            workflow = "DATASET_IMPORT",
            correlationId = sourceName,
            stage = "paste",
            metadata = mapOf("source" to "paste", "name" to sourceName, "chars" to csv.length.toString()),
        )
        var notice = ""
        val error = try {
            withContext(Dispatchers.IO) {
                host.migrateOnce()
                val decision = ImportDecision.decide("$sourceName.txt", csv.toByteArray(Charsets.UTF_8)).getOrThrow()
                val tableMetrics = DatasetMetrics(tableCount = 1)
                val result = when (decision) {
                    is ImportDecision.Table -> {
                        val payload = StrictDatasetCsv.encode(decision.table.columns, decision.table.rows)
                        host.runImport(sourceName, payload, metrics = tableMetrics).also { r ->
                            if (r is ImportResult.Ok) sandbox.attachSource(r.entry.id, "$sourceName.txt", csv.toByteArray(Charsets.UTF_8))
                        }
                    }
                    is ImportDecision.Prose -> {
                        val text = decision.prose.content.segments.joinToString("\n\n") { it.text }
                        host.runImport(sourceName, text, prose = true).also { r ->
                            if (r is ImportResult.Ok) sandbox.attachSource(r.entry.id, "$sourceName.txt", csv.toByteArray(Charsets.UTF_8))
                        }
                    }
                    is ImportDecision.Mixed -> {
                        val tableCsv = StrictDatasetCsv.encode(decision.table.columns, decision.table.rows)
                        val text = decision.prose.content.segments.joinToString("\n\n") { it.text }
                        host.runImportMixed(sourceName, tableCsv, text, metrics = tableMetrics).also { r ->
                            if (r is ImportResult.Ok) sandbox.attachSource(r.entry.id, "$sourceName.txt", csv.toByteArray(Charsets.UTF_8))
                        }
                    }
                }
                when (result) {
                    is ImportResult.Ok -> {
                        AppRuntimeLog.log(
                            "paste_import_finished",
                            fields = mapOf("kind" to decision::class.simpleName, "chars" to csv.length, "ok" to true),
                        )
                        val displayFormat = DatasetAuthority
                            .summary(result.entry, sandbox.sourceOf(result.entry.id))
                            .format
                            .ifBlank { "csv" }
                        notice = when (decision) {
                            is ImportDecision.Table -> ImportWording.table(
                                sourceName,
                                decision.table.copy(format = displayFormat),
                                tableMetrics,
                            )
                            is ImportDecision.Prose -> ImportWording.prose(
                                sourceName,
                                decision,
                                decision.prose.content.segments.joinToString("\n\n") { it.text },
                                decision.prose.content.segments.size,
                            )
                            is ImportDecision.Mixed -> ImportWording.mixed(
                                sourceName,
                                decision.table.copy(format = displayFormat),
                                decision.prose,
                                tableMetrics,
                            )
                        }
                        TaskCheckpoints.complete(taskId, metadata = mapOf("datasetId" to result.entry.id))
                        null
                    }
                    is ImportResult.Rejected -> {
                        AppRuntimeLog.log(
                            "paste_import_failed",
                            level = "ERROR",
                            fields = mapOf("kind" to decision::class.simpleName, "chars" to csv.length),
                            error = IllegalStateException(result.reason),
                        )
                        WorkflowErrors.report(
                            workflow = "DATASET_IMPORT",
                            stage = "paste",
                            cause = IllegalStateException(result.reason),
                            userMessage = result.reason,
                            correlationId = sourceName,
                            code = "REJECTED",
                            nextStep = "按提示修正材料后重新导入。",
                        ).userMessage
                    }
                }
            }
        } catch (e: CancellationException) {
            TaskCheckpoints.cancel(taskId, "paste", "用户取消导入")
            stateFlow.update { it.copy(running = false) }
            throw e
        } catch (e: Exception) {
            AppRuntimeLog.log("paste_import_failed", level = "ERROR", fields = mapOf("chars" to csv.length), error = e)
            WorkflowErrors.report(
                workflow = "DATASET_IMPORT",
                stage = "paste",
                cause = e,
                userMessage = e.message ?: "导入失败",
                correlationId = sourceName,
                fields = mapOf("chars" to csv.length),
            ).userMessage
        }
        stateFlow.update { it.copy(running = false, runError = error, fileImportNotice = if (error == null) notice else "") }
        loadDatasets(stateFlow.value.datasetQuery)
    }
}

/**
 * T1c：用户显式覆盖形状——拿**原件字节**按指定形状重判并原地替换（编号不变，报告历史保留）。
 * 没有保留原件的旧记录会如实拒绝（见 [DatasetSandbox.reimport]）。
 */
fun reimportDataset(id: String, shape: zcx.datainsight.platform.dataset.ReimportShape) {
    if (stateFlow.value.fileImporting) return
    scope.launch {
        stateFlow.update { it.copy(fileImporting = true, fileImportError = null, fileImportNotice = "") }
        val result = try {
            withContext(Dispatchers.IO) { sandbox.reimport(id, shape) }
        } catch (e: CancellationException) {
            stateFlow.update { it.copy(fileImporting = false) }
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "DATASET_IMPORT",
                stage = "reimport",
                cause = e,
                userMessage = "重导失败：${e.message ?: e.javaClass.simpleName}",
                correlationId = id,
                fields = mapOf("shape" to shape.name),
            )
            stateFlow.update { it.copy(fileImporting = false, fileImportError = failure.userMessage) }
            return@launch
        }
        loadDatasets(stateFlow.value.datasetQuery)
        val rejected = result as? ImportResult.Rejected
        val importError = rejected?.let {
            WorkflowErrors.report(
                workflow = "DATASET_IMPORT",
                stage = "reimport",
                cause = IllegalStateException(it.reason),
                userMessage = it.reason,
                correlationId = id,
                code = "REJECTED",
                nextStep = "确认这份记录仍保留原件，或重新导入原文件。",
                fields = mapOf("shape" to shape.name),
            ).userMessage
        }
        stateFlow.update {
            it.copy(
                fileImporting = false,
                fileImportError = importError,
                fileImportNotice = (result as? ImportResult.Ok)
                    ?.let { ok -> "已按${shape.label}重导《${ok.entry.name}》（编号不变，报告历史保留）" }
                    ?: "",
            )
        }
    }
}

/**
 * 导入样例并**直接跑一轮分析**（P1-3「导入即出报告」）。
 *
 * 确认动线落在按钮文案上（「导入样例并立即分析」）——用户点之前就知道它会分析，
 * 不会"还没看数据就冒出结论"。这是**「用户开始」**那一个回调：完成事件走
 * [consumeSampleImport]，两边不再互相指回对方（EX-03 / D11 F03）。
 * 一次点击只做一件事：放行后才发起一轮导入，回写由 [sampleFlow] 裁决——
 * 成功且拿到编号且有能报告的档案才选数据、开分析，其余分支留在原地把原因说清楚，不跳页。
 */
fun importSampleAndAnalyze() {
    when (val step = sampleFlow.userTapped()) {
        // 只有协调器放行才真的发起导入：快速双击、把完成事件误接回这里，都在这一步被拦下。
        // 按钮置灰只是让它"看起来没那么容易发生"，锁才是判据。
        is SampleStep.StartImport -> runSampleImport(step.generation)
        else -> Unit
    }
}

/** 第 [generation] 轮样例导入：回写交回协调器裁决，界面不自己决定"要不要再跑一次"。 */
fun runSampleImport(generation: Int) {
    scope.launch {
        stateFlow.update { it.copy(sampleImporting = true, sampleImportSucceeded = false, sampleImportError = "") }
        val imported = try {
            withContext(Dispatchers.IO) {
                host.migrateOnce()
                val result = host.runImport(
                    AppViewModel.SAMPLE_NAME,
                    AppViewModel.SAMPLE_CSV,
                    metrics = DatasetMetrics(tableCount = 1),
                )
                when (result) {
                    is ImportResult.Ok -> {
                        val entry = result.entry
                        val listing = sandbox.list()
                        val summaries = listing.map { item ->
                            DatasetAuthority.summary(item, sandbox.sourceOf(item.id))
                        }
                        Triple(entry.id, summaries, null)
                    }
                    is ImportResult.Rejected -> Triple(
                        null,
                        emptyList(),
                        WorkflowErrors.report(
                            workflow = "DATASET_IMPORT",
                            stage = "sample",
                            cause = IllegalStateException(result.reason),
                            userMessage = result.reason,
                            correlationId = AppViewModel.SAMPLE_NAME,
                            code = "REJECTED",
                            nextStep = "检查内置样例数据或重新尝试导入。",
                        ).userMessage,
                    )
                }
            }
        } catch (e: CancellationException) {
            stateFlow.update { it.copy(sampleImporting = false) }
            throw e
        } catch (e: Exception) {
            val failure = WorkflowErrors.report(
                workflow = "DATASET_IMPORT",
                stage = "sample",
                cause = e,
                userMessage = e.message ?: "调用失败",
                correlationId = AppViewModel.SAMPLE_NAME,
            )
            Triple(null, emptyList(), failure.userMessage)
        }
        val step = sampleFlow.importReturned(generation, imported.first, imported.third)
        when (step) {
            is SampleStep.HandoffToAgent -> {
                stateFlow.update { current ->
                    current.copy(
                        datasetQuery = "",
                        datasets = imported.second,
                        sandboxUsed = imported.second.size,
                        sampleImporting = false,
                        sampleImportSucceeded = true,
                    )
                }
                loadDatasets("")
                // 仍是"选数据 → 开始分析"（批 CD：智能体那一步已下架，档案由协调器按声明挑）。
                // 档案由协调器按声明挑（能报告的那一份），这里不写死任何 id；
                // 角色留给引擎自动挑选——刚换数据集，上一份数据的角色已经作废。
                host.selectDataset(step.datasetId)
                host.selectAgent(step.agentId)
                host.runAgentAnalysis()
            }
            is SampleStep.StayWithError -> stateFlow.update {
                it.copy(
                    sampleImporting = false,
                    sampleImportSucceeded = false,
                    sampleImportError = step.reason,
                )
            }
            // Ignore = 迟到或重复的回写：一条状态都不改。放开锁、清进度、跳页都是它的副作用。
            else -> Unit
        }
    }
}

/**
 * 消费样例动线的「导入完成」事件（数据集页跳页前调用）。
 *
 * 返回 true = 这一轮**该跳一次**页；同一轮里第二次来问（重组、旋转、从能力页返回数据集页）
 * 只会拿到 false——消费与导航都是一次性的，不靠延迟几秒躲重入。
 */
fun consumeSampleImport(): Boolean {
    val step = sampleFlow.handoffConsumed()
    stateFlow.update { it.copy(sampleImportSucceeded = false) }
    return step is SampleStep.NavigateOnce
}

/** 关掉样例导入失败提示（下次点击会重新试）。 */
fun dismissSampleImportError() {
    stateFlow.update { it.copy(sampleImportError = "") }
}

/** 删除一份数据集（危险动作：界面必须先确认，引擎侧还有一道声明闸门）。 */
fun deleteDataset(datasetId: String) {
    scope.launch {
        stateFlow.update { it.copy(running = true, runError = null) }
        /* 确认闸门在界面那道对话框（用户已确认过）；沙箱这边删完读回确认，
         * "删没删掉"以盘上事实回答，不拿返回值冒充（与凭据清除同一纪律）。 */
        val error = try {
            withContext(Dispatchers.IO) { host.deleteDatasetNow(datasetId) }
            null
        } catch (e: CancellationException) {
            stateFlow.update { it.copy(running = false) }
            throw e
        } catch (e: Exception) {
            WorkflowErrors.report(
                workflow = "DATASET",
                stage = "delete",
                cause = e,
                userMessage = "删除数据集失败：${e.message ?: e.javaClass.simpleName}",
                correlationId = datasetId,
            ).userMessage
        }
        stateFlow.update { it.copy(running = false, runError = error) }
        loadDatasets(stateFlow.value.datasetQuery)
    }
}

/**
 * 从系统选择器拿到的一份源文件导入数据集（批 F）。
 *
 * 动线：`content://` → 复制进 `files/inbox/`（25MB 上限）→ **本机解析**成表格
 * → 编码落进沙箱权威。无论成败，收件箱副本都会删掉——用户的原文件不留第二份在应用里。
 */
fun importFile(uri: Uri, chinese: Boolean = true) {
    if (stateFlow.value.fileImporting) return
    val app = app
    scope.launch {
        /* I-7（2026-12-29）：ContentProvider 查询（getType/displayName）可能跨进程，移进 IO 块。 */
        val route = withContext(Dispatchers.IO) {
            DeviceCap.routeShare(app.contentResolver.getType(uri), Inbox.displayName(app, uri))
        }
        if (route == DeviceCap.ShareRoute.IMAGE) {
            host.recognizeImage(uri, chinese)
            return@launch
        }
        stateFlow.update {
            it.copy(fileImporting = true, fileImportError = null, fileImportNotice = "")
        }
        var inbox: InboxFile? = null
        var taskId: String? = null
        var failure: String? = null
        var notice = ""
        try {
            val copied = withContext(Dispatchers.IO) { Inbox.copy(app, uri) }
            inbox = copied
            val fileTaskId = "DATASET_IMPORT:file:${System.currentTimeMillis()}"
            taskId = fileTaskId
            TaskCheckpoints.begin(
                taskId = fileTaskId,
                workflow = "DATASET_IMPORT",
                correlationId = copied.name,
                stage = "parse",
                metadata = mapOf(
                    "source" to "file",
                    "name" to copied.name,
                    "bytes" to copied.bytes.toString(),
                    "extension" to copied.name.substringAfterLast('.', ""),
                    "sourceRetained" to "false",
                ),
            )
            AppRuntimeLog.log(
                "file_import_started",
                fields = mapOf("bytes" to copied.bytes, "extension" to copied.name.substringAfterLast('.', "")),
            )
            withContext(Dispatchers.IO) { com.tom_roush.pdfbox.android.PDFBoxResourceLoader.init(app) }
            /* 批 CT-0b：解析搬到本机。原来这里把相对路径交给引擎 `insight_import_file`，
             * 再把引擎交回的表格镜像进沙箱——那是换面后最后一处"由引擎产数据"的入口。
             * 现在解析、编码、落盘都在进程内完成，引擎不再参与导入。
             * 路径只取 Inbox 自己生成的相对路径，且带 `..` 直接拒（不拿设备侧路径去猜）。 */
            var sourceBytes: ByteArray? = null
            val parsed = withContext(Dispatchers.IO) {
                host.migrateOnce()
                if (copied.relativePath.contains("..")) {
                    Result.failure(IllegalArgumentException("收件箱路径不正常（含 ..）：没有读它"))
                } else {
                    val file = File(app.filesDir, copied.relativePath)
                    val bytes = file.readBytes()
                    sourceBytes = bytes
                    /* S5：判定链搬到 `ImportDecision`（表格路优先 → 形状闸 → 正文路，次序逐字未动），
                     * VM 只剩取字节与落库；回执措辞在 `ImportWording`。 */
                    ImportDecision.decide(copied.name, bytes)
                }
            }
            parsed.fold(
                onSuccess = { payload ->
                    when (payload) {
                        is ImportDecision.Table -> {
                            val table = payload.table
                            val csv = StrictDatasetCsv.encode(table.columns, table.rows)
                            val name = copied.name
                            val metrics = fileMetrics(name, sourceBytes, tableFile = true, ocr = null)
                            val imported = withContext(Dispatchers.IO) {
                                host.runImport(name, csv, metrics = metrics)
                            }
                            when (imported) {
                                is ImportResult.Ok -> {
                                    sourceBytes?.let { bytes ->
                                        withContext(Dispatchers.IO) { sandbox.attachSource(imported.entry.id, copied.name, bytes) }
                                    }
                                    notice = ImportWording.table(name, table, metrics)
                                }
                                is ImportResult.Rejected -> failure = reportRejected(name, imported.reason, "file")
                            }
                        }
                        is ImportDecision.Prose -> {
                            val prose = payload.prose
                            val name = copied.name
                            val baseText = prose.content.segments.joinToString("\n\n") { it.text }
                            val enriched = enrichDocxText(name, sourceBytes, baseText)
                            val metrics = fileMetrics(name, sourceBytes, tableFile = false, ocr = enriched.ocr)
                            val imported = withContext(Dispatchers.IO) {
                                host.runImport(name, enriched.text, prose = true, metrics = metrics)
                            }
                            when (imported) {
                                is ImportResult.Ok -> {
                                    sourceBytes?.let { bytes ->
                                        withContext(Dispatchers.IO) { sandbox.attachSource(imported.entry.id, copied.name, bytes) }
                                    }
                                    val view = TextRecordView.of(imported.entry.id, name, enriched.text)
                                    notice = ImportWording.prose(
                                        name = name,
                                        payload = payload,
                                        text = enriched.text,
                                        segmentCount = view.stats.segmentCount,
                                    ) + enriched.notice
                                }
                                is ImportResult.Rejected -> failure = reportRejected(name, imported.reason, "file")
                            }
                        }
                        is ImportDecision.Mixed -> {
                            /* T3-b：表＋正文同一条记录。回执里两种内容各说各的数。 */
                            val name = copied.name
                            val csv = StrictDatasetCsv.encode(payload.table.columns, payload.table.rows)
                            val baseText = payload.prose.content.segments.joinToString("\n\n") { it.text }
                            val enriched = enrichDocxText(name, sourceBytes, baseText)
                            val metrics = fileMetrics(name, sourceBytes, tableFile = true, ocr = enriched.ocr)
                            val imported = withContext(Dispatchers.IO) {
                                host.runImportMixed(name, csv, enriched.text, metrics = metrics)
                            }
                            when (imported) {
                                is ImportResult.Ok -> {
                                    sourceBytes?.let { bytes ->
                                        withContext(Dispatchers.IO) { sandbox.attachSource(imported.entry.id, copied.name, bytes) }
                                    }
                                    notice = ImportWording.mixed(
                                        name = name,
                                        table = payload.table,
                                        prose = payload.prose,
                                        metrics = metrics,
                                        enrichedText = enriched.text,
                                    ) + enriched.notice
                                }
                                is ImportResult.Rejected -> failure = reportRejected(name, imported.reason, "file")
                            }
                        }
                    }
                    AppRuntimeLog.log(
                        "file_import_finished",
                        fields = mapOf(
                            "bytes" to copied.bytes,
                            "extension" to copied.name.substringAfterLast('.', ""),
                            "kind" to payload::class.simpleName,
                            "ok" to (failure == null),
                        ),
                    )
                    if (failure == null) {
                        taskId?.let { TaskCheckpoints.complete(it, metadata = mapOf("name" to copied.name)) }
                    }
                },
                onFailure = {
                    AppRuntimeLog.log(
                        "file_import_failed",
                        level = "ERROR",
                        fields = mapOf("bytes" to copied.bytes, "extension" to copied.name.substringAfterLast('.', "")),
                        error = it,
                    )
                    failure = WorkflowErrors.report(
                        workflow = "DATASET_IMPORT",
                        stage = "file",
                        cause = it,
                        userMessage = it.message ?: "文件解析失败",
                        correlationId = copied.name,
                        fields = mapOf("bytes" to copied.bytes),
                    ).userMessage
                },
            )
            loadDatasets(stateFlow.value.datasetQuery)
        } catch (e: CancellationException) {
            taskId?.let { TaskCheckpoints.cancel(it, "file", "用户取消导入") }
            AppRuntimeLog.log("file_import_cancelled", fields = mapOf("bytes" to inbox?.bytes), error = e)
            WorkflowErrors.report(
                workflow = "DATASET_IMPORT",
                stage = "file",
                cause = e,
                userMessage = "文件导入已取消",
                correlationId = inbox?.name,
            )
            stateFlow.update { it.copy(fileImporting = false, fileImportError = null) }
            throw e
        } catch (e: Exception) {
            AppRuntimeLog.log("file_import_failed", level = "ERROR", fields = mapOf("bytes" to inbox?.bytes), error = e)
            failure = WorkflowErrors.report(
                workflow = "DATASET_IMPORT",
                stage = "file",
                cause = e,
                userMessage = e.message ?: "导入失败",
                correlationId = inbox?.name,
                fields = mapOf("bytes" to inbox?.bytes),
            ).userMessage
        } finally {
            inbox?.let { file ->
                withContext(Dispatchers.IO) { Inbox.discard(app, file.relativePath) }
            }
        }
        stateFlow.update {
            it.copy(fileImporting = false, fileImportError = failure, fileImportNotice = notice)
        }
    }
    }

    private fun reportRejected(sourceName: String, reason: String, stage: String): String =
        WorkflowErrors.report(
            workflow = "DATASET_IMPORT",
            stage = stage,
            cause = IllegalStateException(reason),
            userMessage = reason,
            correlationId = sourceName,
            code = "REJECTED",
            nextStep = "按提示修正材料后重新导入。",
        ).userMessage

    private data class EnrichedDocxText(val text: String, val notice: String, val ocr: DocxOcrResult?)

    private suspend fun enrichDocxText(name: String, bytes: ByteArray?, text: String): EnrichedDocxText {
        if (bytes == null || !name.endsWith(".docx", ignoreCase = true)) return EnrichedDocxText(text, "", null)
        val result = withContext(Dispatchers.IO) { DocxImageOcr.append(app, bytes, text) }
        return EnrichedDocxText(result.text, result.notice(), result)
    }

    /** DOCX 数源表数/图片数；其他上传文件按表格/正文给 1/0 张表。 */
    private suspend fun fileMetrics(
        name: String,
        bytes: ByteArray?,
        tableFile: Boolean,
        ocr: DocxOcrResult?,
    ): DatasetMetrics {
        if (bytes != null && name.endsWith(".docx", ignoreCase = true)) {
            val counts = withContext(Dispatchers.IO) { DocxDocument.counts(bytes) }
            return DatasetMetrics(
                tableCount = counts.tableCount,
                imageCount = counts.imageCount,
                ocrImageCount = ocr?.attempted ?: 0,
            )
        }
        return DatasetMetrics(tableCount = if (tableFile) 1 else 0)
    }

/** 收起文件导入的回执 / 失败提示。 */
fun dismissFileImportNotice() {
    stateFlow.update { it.copy(fileImportError = null, fileImportNotice = "") }
}

/**
 * 识别一张图（D3-D-056 第 4 条）：原图复制进私有 `ocr/` → ML Kit 读框 → [OcrTable] 重建
 * → 结果**只进预览**，不进数据集。用户点确认才走 [importDataset]。
 *
 * 三条边界写在这里而不是界面上：① 语言这一格是**用户选的**，我们不替他猜这张图该按
 * 中文还是拉丁读（两份捆绑模型覆盖不同，猜错的代价是掉字）；② 拒收原因（体积 / 配额）
 * 由 [OcrRetention] 出话，原样带出，不改写成含糊的"存不下"；③ 识别失败或中途取消
 * **当场删掉那份副本**——不留一张没读出来的图占配额。
 */
/** 批 CJ（D-061 DC-1）：分享接收供给——按 MIME/扩展名路由喂现有导入/OCR 链，不另建路径。 */
fun handleShare(uri: Uri?, text: String?) {
    val app = app
    if (uri != null && !DeviceCap.shareUriAllowed(uri.scheme)) {
        stateFlow.update { it.copy(fileImportNotice = DeviceCapWording.Share.UNTRUSTED_URI) }
        return
    }
    scope.launch {
        /* I-7（2026-12-29）：分享入站的 MIME/显示名查询移到 IO，路由分支本身留在协程里照旧。 */
        val meta = withContext(Dispatchers.IO) {
            (uri?.let { app.contentResolver.getType(it) }) to (uri?.let { Inbox.displayName(app, it) })
        }
        when (DeviceCap.routeShare(meta.first, meta.second)) {
            DeviceCap.ShareRoute.TABLE -> if (uri != null) importFile(uri)
            DeviceCap.ShareRoute.IMAGE -> if (uri != null) host.recognizeImage(uri, true)
            DeviceCap.ShareRoute.TEXT -> when {
                text != null -> importDataset("分享", text)
                uri != null -> importFile(uri)
            }
            DeviceCap.ShareRoute.UNSUPPORTED ->
                stateFlow.update { it.copy(fileImportNotice = DeviceCapWording.Share.route(DeviceCap.ShareRoute.UNSUPPORTED)) }
        }
    }
}

/** 批 CJ（D-061 DC-2）：报告收口通知，只在后台发；决策/措辞在纯层，不编成功。 */
fun notifyOutcome(outcome: String) {
    val app = host.hostApplication()
    ReportNotifier.notifyReport(app, app.inBackground, outcome, 1001)
}

/** S2/R6：记录页（聊天 / 正文）是否占着全屏。列表页每次重组都重新对齐一次，不靠调用方各自记得关。 */
fun setRecordPageOpen(open: Boolean) {
    if (stateFlow.value.recordPageOpen != open) stateFlow.update { it.copy(recordPageOpen = open) }
}
}
