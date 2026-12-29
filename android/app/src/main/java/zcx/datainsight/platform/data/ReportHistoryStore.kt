package zcx.datainsight.platform.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import zcx.datainsight.platform.ArchivedReport

/**
 * 报告历史的唯一读写入口（S-1，2026-12-29）：每报告一文件 + 全部切到 IO 线程。
 *
 * 口径与旧版一致的一格：落盘成功才通知状态（失败不改内存态，错误由调用方报出）。
 * 其余三处刻意：
 *   ① 启动首次加载（旧 prefs 单串 → 分文件）在这里做一次，且**不删旧 prefs**——
 *      回滚到 1.2.25 时它仍能读到旧历史，旧键从此只作只读备份；
 *   ② 写入按 diff 落盘（删被移除的、写新增/变更的），不做整库重写；
 *   ③ 所有磁盘动作都在 `Dispatchers.IO` 上执行，主线程只接收 `onChanged` 更新状态。
 */
class ReportHistoryStore(
    private val files: ReportHistoryFiles,
    private val legacyLoad: () -> List<ArchivedReport>,
    private val onChanged: (List<ArchivedReport>) -> Unit,
) {
    private val lock = Any()
    private var loaded = false
    private var cache: List<ArchivedReport> = emptyList()

    /** 启动加载：新文件库优先；首次（无迁移标记）从旧 prefs 迁移；迁移失败退回旧数据先显示、不丢。 */
    suspend fun load(): List<ArchivedReport> = withContext(Dispatchers.IO) {
        synchronized(lock) {
            if (!loaded) {
                cache = loadLocked()
                loaded = true
            }
            cache
        }
    }

    /** 读当前内存镜像（不触盘）；未加载时返回空表，不在这里做 IO。 */
    fun snapshot(): List<ArchivedReport> = synchronized(lock) { cache }

    suspend fun mutate(transform: (List<ArchivedReport>) -> List<ArchivedReport>): Boolean = withContext(Dispatchers.IO) {
        synchronized(lock) {
            val current = if (loaded) cache else loadLocked().also { cache = it; loaded = true }
            val next = transform(current)
            val ok = persistDiff(current, next)
            if (ok) {
                cache = next
                onChanged(next)
            }
            ok
        }
    }

    private fun loadLocked(): List<ArchivedReport> {
        if (!files.needsLegacyMigration()) return files.list()
        val legacy = legacyLoad()
        if (legacy.isNotEmpty() && !files.migrateLegacy(legacy)) return legacy
        files.markLegacyMigrated()
        return files.list()
    }

    private fun persistDiff(current: List<ArchivedReport>, next: List<ArchivedReport>): Boolean {
        val before = current.associateBy { it.id }
        val after = next.associateBy { it.id }
        for (id in before.keys) {
            if (id !in after && !files.delete(id)) return false
        }
        for ((id, entry) in after) {
            if (before[id] != entry && !files.save(entry)) return false
        }
        return true
    }
}
