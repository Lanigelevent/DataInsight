package zcx.datainsight.presentation.archives


import zcx.datainsight.copy
import android.content.SharedPreferences
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.AppUiState
import zcx.datainsight.AppViewModel
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.platform.ReportArchive
import zcx.datainsight.platform.RoleStore
import zcx.datainsight.platform.data.ReportHistoryStore
import zcx.datainsight.platform.SessionRestore
import zcx.datainsight.platform.SessionStore
import zcx.datainsight.platform.listSessions
import zcx.datainsight.platform.readSession
import zcx.datainsight.platform.sessions
import androidx.core.content.edit

internal data class ArchivesStorage(
    val prefs: SharedPreferences,
    val historyStore: ReportHistoryStore,
    val localServices: LocalServices,
)

internal class ArchivesController(
    private val stateFlow: MutableStateFlow<AppUiState>,
    private val scope: CoroutineScope,
    private val storage: ArchivesStorage,
    private val onRemember: suspend (AgentReport) -> String,
    private val onRoleMemoryLoaded: (Map<String, Map<String, String>>) -> Unit,
) {
    /** 归档一份报告，返回**进历史的那一条的 id**：会话上挂的必须是同一枚，各算一次毫秒就会指向两条。 */
    suspend fun rememberReport(report: AgentReport): String = onRemember(report)

    /* S-1（2026-12-29）：落盘切到 IO（historyStore 内部 withContext(Dispatchers.IO)）。
     * 文本总结两个分支在协程里调用它，保持 suspend；表格分析那一路经 rememberReport 走同一入口。 */
    suspend fun rememberArchive(entry: ArchivedReport) {
        val ok = storage.historyStore.mutate { ReportArchive.remember(it, entry) }
        if (!ok) {
            WorkflowErrors.report(
                workflow = "ARCHIVE",
                stage = "save",
                cause = null,
                userMessage = "保存报告失败：报告历史写入失败",
                correlationId = entry.id,
                code = "STORAGE_WRITE",
                nextStep = "检查存储空间后重试。",
            )
        }
    }

    /** 删一条归档（id 含保存时刻：同一轮存两次也是两条，删哪条就清哪条）。
     *  清单怎么变交给 [ReportArchive.forget]——删除的产品语义在纯层里才有 JVM 判据。
     *  S-1：界面回调非 suspend，这里起协程把落盘挪到 IO；失败照旧报可读错误。 */
    fun deleteArchivedReport(id: String) {
        scope.launch {
            val ok = storage.historyStore.mutate { ReportArchive.forget(it, id) }
            if (!ok) {
                WorkflowErrors.report(
                    workflow = "ARCHIVE",
                    stage = "delete",
                    cause = null,
                    userMessage = "删除报告失败：报告历史写入失败",
                    correlationId = id,
                    code = "STORAGE_WRITE",
                    nextStep = "检查存储空间后重试。",
                )
            }
        }
    }

    /** 清空历史（危险动作：界面必须先确认）。S-1：落盘在 IO，成功由 onChanged 更新状态。 */
    fun clearReportHistory() {
        scope.launch {
            val ok = storage.historyStore.mutate { emptyList() }
            if (!ok) {
                WorkflowErrors.report(
                    workflow = "ARCHIVE",
                    stage = "clear",
                    cause = null,
                    userMessage = "清空报告历史失败：写入失败",
                    code = "STORAGE_WRITE",
                    nextStep = "检查存储空间后重试。",
                )
                return@launch
            }
            stateFlow.update { it.copy(reportHistory = emptyList()) }
        }
    }

    /** 标记引导已完成，写入 SharedPreferences，后续启动跳过引导页。 */
    fun completeOnboarding() {
        storage.prefs.edit { putBoolean(AppViewModel.KEY_ONBOARDING, true) }
        stateFlow.update { it.copy(onboardingCompleted = true) }
    }

    /**
     * 用引擎 /sessions list 的响应刷新本地缓存。
     *
     * 引擎是权威源；Kotlin 侧只缓存摘要用于列表展示。每次引擎可用时应调用此方法同步。
     * jsonArrayOfSessions 是 /sessions list 返回的 result 字段（JSONArray）。
     */
    fun refreshSessionCache(jsonArrayOfSessions: JSONArray) {
        val sessions = SessionStore.decode(jsonArrayOfSessions)
        storage.prefs.edit { putString(AppViewModel.KEY_SESSION_CACHE, SessionStore.encode(sessions)) }
        stateFlow.update { it.copy(sessionCache = sessions, sessionListLoaded = true, sessionListError = null) }
    }

    /** 从缓存中移除一个会话（本地删除；引擎侧需另调 /sessions delete）。 */
    fun removeSessionFromCache(sessionId: String) {
        val next = stateFlow.value.sessionCache.filter { it.id != sessionId }
        storage.prefs.edit { putString(AppViewModel.KEY_SESSION_CACHE, SessionStore.encode(next)) }
        stateFlow.update { it.copy(sessionCache = next) }
    }

    /** 清空会话缓存。 */
    fun clearSessionCache() {
        storage.prefs.edit { putString(AppViewModel.KEY_SESSION_CACHE, SessionStore.encode(emptyList())) }
        stateFlow.update { it.copy(sessionCache = emptyList()) }
    }

    /**
     * 从引擎拉取最新会话列表并刷新缓存（D5-T-200 UI 接线）。
     *
     * 在后台协程里跑：网络请求不进主线程。失败静默——列表展示不依赖引擎实时可用，
     * 缓存里还有一份上次同步的快照。
     */
    fun refreshSessionList() {
        scope.launch {
            stateFlow.update { it.copy(sessionListError = null) }
            try {
                val arr = withContext(Dispatchers.IO) { storage.localServices.listSessions() }
                if (arr == null) {
                    WorkflowErrors.report(
                        workflow = "SESSION",
                        stage = "refresh",
                        cause = null,
                        userMessage = "会话列表未取到，继续使用本地缓存",
                        code = "UNAVAILABLE",
                        nextStep = "稍后下拉刷新或重进页面重试。",
                    )
                    stateFlow.update { it.copy(sessionListError = "会话列表未取到，继续使用本地缓存") }
                    return@launch
                }
                refreshSessionCache(arr)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "SESSION",
                    stage = "refresh",
                    cause = e,
                    userMessage = "刷新会话列表失败：${e.message ?: e.javaClass.simpleName}",
                )
                stateFlow.update { it.copy(sessionListError = failure.userMessage) }
            }
        }
    }

    /**
     * 从会话历史"打开/继续"（批次C）：钉住当前会话并读回快照。
     * 读不出时快照交 null、id 照留——界面据此说"这份会话读不出"，不退回"没有会话"。
     */
    fun openSession(sessionId: String) {
        stateFlow.update {
            it.copy(currentSessionId = sessionId, restoredSession = null, sessionViewLoading = true, sessionViewError = null)
        }
        scope.launch {
            val restored = try {
                withContext(Dispatchers.IO) { storage.localServices.readSession(sessionId)?.let(SessionRestore::of) }
            } catch (e: CancellationException) {
                stateFlow.update { it.copy(sessionViewLoading = false) }
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "SESSION",
                    stage = "open",
                    cause = e,
                    userMessage = e.message ?: "会话读取失败",
                    correlationId = sessionId,
                )
                stateFlow.update { it.copy(sessionViewLoading = false, sessionViewError = failure.userMessage) }
                return@launch
            }
            stateFlow.update {
                if (restored == null) {
                    it.copy(sessionViewLoading = false, sessionViewError = "这份会话读不出（文件可能损坏或已被删除）")
                } else {
                    it.copy(restoredSession = restored, sessionViewLoading = false, sessionViewError = null)
                }
            }
        }
    }

    /** 删除一条会话：先通知引擎 /sessions delete，再从本地缓存移除。 */
    fun deleteSession(sessionId: String) {
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    storage.localServices.sessions("delete", JSONObject().put("sessionId", sessionId))
                }
                removeSessionFromCache(sessionId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "SESSION",
                    stage = "delete",
                    cause = e,
                    userMessage = "删除会话失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = sessionId,
                )
                stateFlow.update { it.copy(sessionViewError = failure.userMessage) }
            }
        }
    }

    /** 重命名一条会话：通知引擎 /sessions rename。成功后本地缓存会在下次 refreshSessionList 时同步。 */
    fun renameSession(sessionId: String, newTitle: String) {
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    storage.localServices.sessions("rename", JSONObject()
                        .put("sessionId", sessionId)
                        .put("title", newTitle))
                }
                // 立即刷一次列表，让 UI 上的标题尽快更新。
                val arr = withContext(Dispatchers.IO) { storage.localServices.listSessions() } ?: return@launch
                refreshSessionCache(arr)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "SESSION",
                    stage = "rename",
                    cause = e,
                    userMessage = "重命名会话失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = sessionId,
                )
                stateFlow.update { it.copy(sessionViewError = failure.userMessage) }
            }
        }
    }

    /** 归档/取消归档一条会话：通知引擎 /sessions archive。 */
    fun archiveSession(sessionId: String, archived: Boolean) {
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    storage.localServices.sessions("archive", JSONObject()
                        .put("sessionId", sessionId)
                        .put("archived", archived))
                }
                val arr = withContext(Dispatchers.IO) { storage.localServices.listSessions() } ?: return@launch
                refreshSessionCache(arr)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "SESSION",
                    stage = "archive",
                    cause = e,
                    userMessage = "归档会话失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = sessionId,
                    fields = mapOf("archived" to archived),
                )
                stateFlow.update { it.copy(sessionViewError = failure.userMessage) }
            }
        }
    }

    /** 读本机归档（报告历史 + 列角色记忆 + 会话缓存 + 引导完成标记）。坏掉的记录由 codec 丢弃，不半解析。 */
    fun loadArchives() {
        /* S-1：报告历史读盘/旧 prefs 迁移与其余本机偏好读取都不再占主线程（旧版在 init 主线程全量解析）。
         * 读完才置 reportHistoryLoaded=true——读盘期间界面按"未数过"的既有形状处理。 */
        scope.launch {
            val roleMemory = withContext(Dispatchers.IO) {
                RoleStore.decode(storage.prefs.getString(AppViewModel.KEY_ROLE_MEMORY, "").orEmpty())
            }
            val history = withContext(Dispatchers.IO) {
                runCatching { storage.historyStore.load() }.getOrDefault(stateFlow.value.reportHistory)
            }
            val sessions = withContext(Dispatchers.IO) {
                SessionStore.decode(storage.prefs.getString(AppViewModel.KEY_SESSION_CACHE, "").orEmpty())
            }
            val onboardingDone = withContext(Dispatchers.IO) {
                storage.prefs.getBoolean(AppViewModel.KEY_ONBOARDING, false)
            }
            onRoleMemoryLoaded(roleMemory)
            stateFlow.update {
                it.copy(
                    reportHistory = history,
                    // 读到这一刻之前，`reportHistory` 那个空表是"还没数过"，不是"没有东西"（批 CC）。
                    reportHistoryLoaded = true,
                    sessionCache = sessions,
                    sessionListLoaded = true,
                    sessionListError = null,
                    onboardingCompleted = onboardingDone,
                )
            }
        }
    }
}
