package zcx.datainsight.platform.data

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import org.json.JSONException
import org.json.JSONObject
import zcx.datainsight.platform.ArchivedReport

/**
 * 报告历史的分文件存储（S-1，2026-12-29）：一份报告一个 JSON 文件。
 *
 * 取代"整库编码成单个字符串塞进 SharedPreferences + 主线程 commit"：报告数增长后，
 * 旧形态每次保存/删除都要全量编码 + fsync，冷启动还要在主线程全量解析。
 * 这里只负责文件层：文件名取 id 的 sha256（id 含 `|` 等任意字符），文件内保留完整 id；
 * 坏件隔离（读不出就跳过、不删原件）；写走临时文件 + 原子改名。
 * 迁移标记 `.legacy-migrated` 与 `.json` 分开：清空历史只删 `.json`，标记仍在，
 * 下次启动不会把只读保留的旧 prefs 重新迁回来。
 * 所有方法都可能做磁盘 IO，只应由 [ReportHistoryStore]（内部切 IO 线程）调用。
 */
/* 文件层职责天然是一组小操作（list/save/delete/clear/migrate/标记/编解码）；
 * 拆成多个类只会把同一把锁与同一套命名散开——类函数数阈值在此按 DatasetSandbox 先例豁免。 */
@Suppress("TooManyFunctions")
class ReportHistoryFiles(private val dir: File) {
    @Synchronized
    fun list(): List<ArchivedReport> {
        val files = if (dir.isDirectory) dir.listFiles { file -> file.isFile && file.name.endsWith(SUFFIX) } else null
        return (files ?: emptyArray()).mapNotNull { file -> readFile(file) }.sortedByDescending { entry -> entry.savedAt }
    }

    /** 写一份（新增或同 id 覆盖）；失败返回 false，不留半份文件。 */
    @Synchronized
    fun save(entry: ArchivedReport): Boolean {
        if (!dir.exists() && !dir.mkdirs()) return false
        val target = fileOf(entry.id)
        val tmp = File(dir, "${target.name}.${System.nanoTime()}.tmp")
        return try {
            tmp.writeText(encode(entry), Charsets.UTF_8)
            moveReplacing(tmp, target)
            true
        } catch (_: IOException) {
            false
        } catch (_: JSONException) {
            false
        } catch (_: SecurityException) {
            false
        } finally {
            if (tmp.exists()) tmp.delete()
        }
    }

    @Synchronized
    fun delete(id: String): Boolean {
        return try {
            val file = fileOf(id)
            if (file.exists()) Files.deleteIfExists(file.toPath())
            true
        } catch (_: IOException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    /** 清空：只删本目录里的 `.json` 文件（名字是 hash，不会误伤别的文件；迁移标记保留）。 */
    @Synchronized
    fun clear(): Boolean {
        return try {
            if (dir.isDirectory) {
                val files = dir.listFiles { file -> file.isFile && file.name.endsWith(SUFFIX) }
                files?.forEach { file -> file.delete() }
            }
            true
        } catch (_: SecurityException) {
            false
        }
    }

    /** 旧单串迁移：把旧格式解出的条目逐份写盘（同 id 幂等覆盖）；全部成功才算完成。 */
    @Synchronized
    fun migrateLegacy(legacy: List<ArchivedReport>): Boolean {
        var allSaved = true
        for (entry in legacy) {
            if (!save(entry)) allSaved = false
        }
        return allSaved
    }

    /**
     * 旧 prefs 单串是否还没做过一次性迁移（靠标记文件而不是"目录是否为空"：
     * 清空报告历史会删光 `.json`，若按目录空判定，下次启动会把只读保留的旧 prefs 又迁回来）。
     */
    @Synchronized
    fun needsLegacyMigration(): Boolean = !markerFile().exists()

    /** 迁移走完（无论旧数据是否为空）就写标记；标记文件不受 [clear] 影响（只删 `.json`）。 */
    @Synchronized
    fun markLegacyMigrated(): Boolean {
        return try {
            if (!dir.exists() && !dir.mkdirs()) return false
            markerFile().writeText("1", Charsets.UTF_8)
            true
        } catch (_: IOException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    private fun markerFile(): File = File(dir, MARKER)

    private fun fileOf(id: String): File = File(dir, sha256Hex(id) + SUFFIX)

    private fun readFile(file: File): ArchivedReport? {
        return try {
            val doc = JSONObject(file.readText(Charsets.UTF_8))
            val id = doc.optString("id")
            if (doc.optString("schema") != SCHEMA || id.isBlank()) {
                null
            } else {
                ArchivedReport(
                    id = id,
                    savedAt = doc.optLong("savedAt", 0L),
                    title = doc.optString("title"),
                    subtitle = doc.optString("subtitle"),
                    markdown = doc.optString("markdown"),
                    auxiliary = doc.optString("auxiliary"),
                    datasetId = doc.optString("datasetId"),
                    generatedAt = doc.optString("generatedAt"),
                )
            }
        } catch (_: IOException) {
            null
        } catch (_: JSONException) {
            null
        } catch (_: SecurityException) {
            null
        }
    }

    private fun encode(entry: ArchivedReport): String {
        val doc = JSONObject()
        doc.put("schema", SCHEMA)
        doc.put("id", entry.id)
        doc.put("savedAt", entry.savedAt)
        doc.put("title", entry.title)
        doc.put("subtitle", entry.subtitle)
        doc.put("markdown", entry.markdown)
        doc.put("auxiliary", entry.auxiliary)
        doc.put("datasetId", entry.datasetId)
        doc.put("generatedAt", entry.generatedAt)
        return doc.toString()
    }

    private fun moveReplacing(from: File, to: File) {
        try {
            Files.move(from.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(from.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    companion object {
        private const val SCHEMA = "dih-file/1"
        private const val SUFFIX = ".json"
        private const val MARKER = ".legacy-migrated"

        private fun sha256Hex(text: String): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            return digest.joinToString("") { byte -> "%02x".format(byte) }
        }
    }
}
