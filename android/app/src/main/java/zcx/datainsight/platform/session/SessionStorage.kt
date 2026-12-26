package zcx.datainsight.platform.session

import java.io.File
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

/**
 * 会话的文件层（批 CT-1-c，口径逐字取自引擎 stepx/lib/session-store.js）：
 * 一个会话一个 `<id>.json`、进程内缓存、最近更新淘汰（归档不参与）、损坏件隔离。
 *
 * 为什么单独成件：Repository 只写业务语义（六件的判断），这一层只写"盘上怎么认、怎么落"。
 * 迁移（引擎旧目录 → 本机权威目录）也只在这里做一次——旧件**复制不搬**，引擎侧原件保留到 CT-1-f。
 */
internal class SessionStorage(val dir: File, private val legacyDir: File?) {
    val cache = LinkedHashMap<String, JSONObject>()
    val updatedAt = HashMap<String, Long>()
    val corrupt = HashMap<String, String>()
    var loaded = false
        private set
    var lastWriteError: String? = null
        private set

    fun loadOnce() {
        if (loaded) return
        loaded = true
        migrateFromLegacy()
        val files = dir.listFiles() ?: return // 目录还不存在 = 空库
        for (file in files) {
            val id = sessionIdOf(file) ?: continue
            try {
                val parsed = SessionFiles.parse(file.readText(Charsets.UTF_8))
                cache[id] = parsed
                val stamp = parsed.optLong("updatedAt", 0L)
                updatedAt[id] = if (stamp > 0) stamp else file.lastModified()
            } catch (e: IOException) {
                markCorrupt(id, file, e)
            } catch (e: JSONException) {
                markCorrupt(id, file, e)
            } catch (e: IllegalArgumentException) {
                markCorrupt(id, file, e)
            }
        }
    }

    /** 返回是否真的落盘成功；调用方按自己的语义决定是否把失败计入回执。 */
    fun write(id: String, session: JSONObject): Boolean {
        val file = SessionFiles.fileOf(dir, id)
        return try {
            dir.mkdirs()
            SessionFiles.writeAtomically(file, session.toString(2))
            lastWriteError = null
            true
        } catch (e: IOException) {
            /* 与引擎同口径：本进程仍可用，重启后需要重建；错误留在状态里让 status 说得出。 */
            lastWriteError = e.message
            false
        } catch (e: JSONException) {
            lastWriteError = e.message
            false
        } catch (e: SecurityException) {
            lastWriteError = e.message
            false
        }
    }

    fun drop(id: String) {
        cache.remove(id)
        updatedAt.remove(id)
        corrupt.remove(id)
        try {
            SessionFiles.fileOf(dir, id).delete()
        } catch (_: SecurityException) {
            /* 文件本来就不在 */
        }
    }

    /** 归档会话不参与淘汰——用户明确保留的不应被自动清理。 */
    fun evict(max: Int) {
        val ids = (cache.keys + corrupt.keys).distinct()
            .filter { cache[it]?.optBoolean("archived", false) != true }
            .sortedBy { rank(it) }
            .toMutableList()
        while (ids.size > max) drop(ids.removeAt(0))
    }

    /** 最近更新时间：更新表优先，否则看文件 mtime（都取不到算 0）。 */
    fun rank(id: String): Long {
        updatedAt[id]?.let { return it }
        return try {
            SessionFiles.fileOf(dir, id).lastModified()
        } catch (_: SecurityException) {
            0L
        }
    }

    /** 删除一份会话文件：如实交出"释放了多少、删没删掉、错在哪"（引擎 remove 的同口径）。 */
    fun deleteFile(file: File): FileOutcome {
        var freedBytes: Long? = null
        var removed = false
        var error: String? = null
        try {
            if (file.exists()) {
                freedBytes = file.length()
                if (file.delete()) removed = true else error = "删除失败（文件仍在）"
            }
        } catch (e: SecurityException) {
            if (file.exists()) error = e.message
        }
        return FileOutcome(freedBytes, removed, error)
    }

    data class FileOutcome(val freedBytes: Long?, val removed: Boolean, val error: String?)

    private fun markCorrupt(id: String, file: File, e: Throwable) {
        corrupt[id] = "${e.message}（文件 ${file.name} 保留未动）"
    }

    private fun sessionIdOf(file: File): String? {
        if (!file.name.endsWith(".json")) return null
        return file.name.removeSuffix(".json").takeIf { SessionFiles.isSessionId(it) }
    }

    /** 引擎旧目录里的会话复制进来（不删原件）：改的是权威位置，不是销毁历史。 */
    private fun migrateFromLegacy() {
        val legacy = legacyDir ?: return
        val files = legacy.listFiles() ?: return
        dir.mkdirs()
        val pending = files.mapNotNull { file ->
            sessionIdOf(file)?.let { id -> file to SessionFiles.fileOf(dir, id) }
        }.filter { (_, target) -> !target.exists() }
        for ((source, target) in pending) {
            try {
                target.writeBytes(source.readBytes())
            } catch (_: IOException) {
                /* 单份迁移失败不影响其余；下一进程再试 */
            } catch (_: SecurityException) {
                /* 同上 */
            }
        }
    }
}
