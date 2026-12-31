package zcx.datainsight

import kotlinx.coroutines.flow.update

import java.io.File
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.InProcessSettings
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ModelUsageLedger
import zcx.datainsight.platform.addSessionMessage
import zcx.datainsight.platform.analysis.AnalysisRunPort
import zcx.datainsight.platform.data.ReportHistoryFiles
import zcx.datainsight.platform.data.ReportHistoryStore
import zcx.datainsight.platform.data.SandboxDatasetRepository
import zcx.datainsight.platform.data.StoredCredentialRepository
import zcx.datainsight.platform.data.StoredReportRepository
import zcx.datainsight.platform.data.toArchived
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.DatasetRepository
import zcx.datainsight.platform.domain.repository.ReportRepository
import zcx.datainsight.platform.domain.usecase.access.ModelAccessUseCase
import zcx.datainsight.platform.domain.usecase.dataset.LoadDatasetsUseCase
import zcx.datainsight.platform.domain.usecase.report.SaveReportUseCase
import zcx.datainsight.platform.listSessions
import zcx.datainsight.platform.setSessionReport
import zcx.datainsight.platform.action.DataActionExecutor

/** AppViewModel 的仓库、用例与运行发布装配；保持与 ViewModel 同一生命周期。 */
internal class AppServices(private val vm: AppViewModel) {
    val datasetRepository: DatasetRepository by lazy { SandboxDatasetRepository(vm.sandbox) }
    val loadDatasetsUseCase: LoadDatasetsUseCase by lazy { LoadDatasetsUseCase(datasetRepository) }

    val credentialRepository: CredentialRepository by lazy {
        StoredCredentialRepository(
            loadProfiles = { vm.loadProfiles() },
            storeProfiles = { vm.accessPrefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(it)) },
            storeFor = { id -> vm.storeFor(id) },
        )
    }
    val modelAccessUseCase: ModelAccessUseCase by lazy { ModelAccessUseCase(credentialRepository) }

    val analysisRequestFactory by lazy {
        AnalysisRequestFactory(
            overrides = { InProcessSettings.overrides(vm.accessPrefs) },
            usageLine = { runStartedAt ->
                val usageDir = File(vm.app().filesDir, "usage")
                val endedAt = System.currentTimeMillis()
                val n = ModelUsageLedger.countBetween(usageDir, runStartedAt, endedAt)
                fun at(ms: Long) = java.time.Instant.ofEpochMilli(ms)
                    .truncatedTo(java.time.temporal.ChronoUnit.MILLIS).toString()
                val inProc = zcx.datainsight.platform.agent.RunCallCounter.count()
                if (n == null) "" else "本轮模型：$n 次（本轮回合按台账计） · " +
                    "进程内调用 $inProc 次（两本账${if (n == inProc) "一致" else "不一致"}） · " +
                    "本轮口径=这一次分析 ${at(runStartedAt)} → ${at(endedAt)}（台账每行的时刻与这两端是同一把钟）"
            },
            cancel = { vm.inProcessCanceled },
        )
    }

    val sessionRecorder by lazy {
        SessionRecorder(
            appendAssistant = { sessionId, text ->
                vm.localServices.addSessionMessage(sessionId, "assistant", text)
            },
            attachReport = { sessionId, reportId -> vm.localServices.setSessionReport(sessionId, reportId) },
            refresh = { vm.localServices.listSessions()?.let { arr -> vm.refreshSessionCache(arr) } },
        )
    }

    val reportPublisher by lazy {
        ReportPublisher(
            update = { transform -> vm.stateFlow.update(transform) },
            remember = { report -> vm.rememberReport(report) },
            notify = { outcome -> vm.notifyOutcome(outcome) },
            recordSession = { sessionId, report, reportId ->
                sessionRecorder.record(sessionId, report, reportId)
            },
        )
    }

    private val analysisRunHost by lazy { AnalysisRunHost(vm) }
    val analysisRunCoordinator by lazy { AnalysisRunCoordinator(analysisRunHost) }

    val reportHistoryStore: ReportHistoryStore by lazy {
        ReportHistoryStore(
            files = ReportHistoryFiles(File(vm.app().filesDir, "reports")),
            legacyLoad = { ReportArchive.decode(vm.prefs.getString(AppViewModel.KEY_REPORT_HISTORY, "").orEmpty()) },
            onChanged = { next -> vm.stateFlow.update { it.copy(reportHistory = next) } },
        )
    }
    val reportRepository: ReportRepository by lazy {
        StoredReportRepository(
            history = reportHistoryStore,
            toArchive = { report, now -> report.toArchived(now) },
        )
    }
    val saveReportUseCase: SaveReportUseCase by lazy { SaveReportUseCase(reportRepository) }

    val actionExecutor: DataActionExecutor by lazy { vm.actions.createActionExecutor() }
}
