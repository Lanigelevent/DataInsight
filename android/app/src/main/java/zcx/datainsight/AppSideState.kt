package zcx.datainsight

import androidx.lifecycle.viewModelScope

import androidx.core.content.edit
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import zcx.datainsight.platform.ReportBackup
import zcx.datainsight.platform.Telemetry
import zcx.datainsight.platform.TelemetryPolicy
import zcx.datainsight.platform.ThemeMode
import zcx.datainsight.platform.agent.EgressConsentGate
import zcx.datainsight.platform.agent.EgressPreview
import zcx.datainsight.platform.agent.EgressPrompt
import zcx.datainsight.platform.agent.UsageReport
import zcx.datainsight.platform.agent.UsageSummary
import zcx.datainsight.platform.listSessions
import zcx.datainsight.presentation.usage.UsageUiState

/** AppViewModel 的设置、备份恢复与用量台账副作用；状态与协程仍归 ViewModel 所有。 */
internal class AppSideState(private val vm: AppViewModel) {
    val themeMode: MutableStateFlow<ThemeMode> =
        MutableStateFlow(ThemeMode.parse(vm.prefs.getString(AppViewModel.KEY_THEME_MODE, null)))

    fun setThemeMode(mode: ThemeMode) {
        vm.prefs.edit { putString(AppViewModel.KEY_THEME_MODE, mode.id) }
        themeMode.value = mode
    }

    val telemetryOptIn: MutableStateFlow<Boolean> =
        MutableStateFlow(TelemetryPolicy.parseStored(vm.prefs.getString(TelemetryPolicy.KEY_OPT_IN, null)))

    fun setTelemetryOptIn(enabled: Boolean) {
        Telemetry.setOptIn(vm.app(), enabled)
        telemetryOptIn.value = enabled
    }

    fun buildBackup(passphrase: String, done: (String?, String?) -> Unit) {
        vm.viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val sessionArray = vm.localServices.listSessions(includeArchived = true)
                        ?: error("本机会话列表读不出，备份未生成")
                    val sessions = (0 until sessionArray.length()).mapNotNull { sessionArray.optJSONObject(it) }
                    ReportBackup.encode(vm.stateFlow.value.reportHistory, sessions, passphrase)
                }
            }
            result.fold(
                onSuccess = { done(it, null) },
                onFailure = { done(null, it.message ?: "备份生成失败") },
            )
        }
    }

    fun restoreBackup(text: String, passphrase: String, done: (String?, String?) -> Unit) {
        vm.viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val snapshot = ReportBackup.decode(text, passphrase)
                    val repo = vm.localServices.sessionRepository ?: error("本机会话存储未接线，备份未恢复")
                    var reportAdded = 0
                    var reportSkipped = 0
                    val persisted = vm.reportHistoryStore.mutate { current ->
                        val pair = ReportBackup.mergeReports(current, snapshot.reports)
                        reportAdded = pair.second.reportsAdded
                        reportSkipped = pair.second.reportsSkipped
                        pair.first
                    }
                    if (!persisted) error("报告历史写入失败，备份未恢复")
                    val outcome = repo.importSnapshot(JSONArray().apply { snapshot.sessions.forEach { put(it) } })
                    val refreshed = vm.localServices.listSessions(includeArchived = true) ?: JSONArray()
                    vm.refreshSessionCache(refreshed)
                    "已恢复：新增 $reportAdded 份报告、${outcome.added} 个会话（跳过已有/无效：报告 $reportSkipped、会话 ${outcome.skipped}）"
                }
            }
            result.fold(
                onSuccess = { done(it, null) },
                onFailure = { done(null, it.message ?: "恢复失败") },
            )
        }
    }


    /** 外发同意闸状态机（纯层可测）：挂起/确认/持久化都在 gate 内部，这里只做中转。 */
    private val egressGate by lazy {
        EgressConsentGate(
            granted = vm.prefs.getStringSet(AppViewModel.KEY_EGRESS_CONSENTS, emptySet()).orEmpty(),
            persist = { keys -> vm.prefs.edit { putStringSet(AppViewModel.KEY_EGRESS_CONSENTS, HashSet(keys)) } },
        )
    }
    val egressPrompt: kotlinx.coroutines.flow.StateFlow<EgressPrompt?> get() = egressGate.prompt
    suspend fun ensureEgressConsent(preview: EgressPreview): Boolean = egressGate.ensureConsent(preview)
    fun resolveEgressConsent(granted: Boolean) = egressGate.resolve(granted)

    val usage = MutableStateFlow(UsageUiState())
    private var usageRequest = 0

    fun loadUsage(periodDays: Int = usage.value.periodDays) {
        val days = periodDays.coerceIn(1, 30)
        val request = ++usageRequest
        usage.update {
            it.copy(
                periodDays = days,
                loading = true,
                error = null,
                summary = if (it.periodDays == days) it.summary else null,
            )
        }
        vm.viewModelScope.launch {
            val now = System.currentTimeMillis()
            val result = withContext(Dispatchers.IO) {
                val dir = File(vm.app().filesDir, "usage")
                val from = UsageReport.windowStart(now, days)
                /* 目录不存在 = 还没记过一笔用量，是正常空态；目录存在却读不出才是错误（不把零伪装成读失败）。 */
                val rows = if (!dir.exists()) emptyList() else UsageReport.read(dir, from, now)
                if (rows == null) {
                    Result.failure<UsageSummary>(
                        IllegalStateException("读不到用量台账（台账目录存在但这次读不出）"),
                    )
                } else {
                    Result.success(UsageReport.summarize(rows, days, from, now))
                }
            }
            if (request != usageRequest) return@launch
            result.fold(
                onSuccess = { summary -> usage.update { it.copy(loading = false, summary = summary, error = null) } },
                onFailure = { error ->
                    usage.update { it.copy(loading = false, summary = null, error = error.message ?: "用量台账读取失败") }
                },
            )
        }
    }
}
