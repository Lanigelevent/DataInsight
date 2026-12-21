package zcx.datainsight.platform.longtext

import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** 一份可恢复的分块作业状态：进度、每块小结、失败原因、是否部分。 */
data class LongTextJob(
    val id: String,
    val totalBlocks: Int,
    /** 已完成块的小结，按块序；未完成的块不在表里。 */
    val done: List<BlockSummary> = emptyList(),
    val partial: Boolean = false,
    val lastError: String? = null,
) {
    fun isDone(): Boolean = done.size == totalBlocks
    fun missing(): List<Int> = (0 until totalBlocks).filter { i -> done.none { it.index == i } }
}

data class BlockSummary(val index: Int, val text: String)

/** 作业落盘（重启可续）：一作业一 JSON，原子写；坏文件如实报错，不静默当空作业。 */
class LongTextJobStore(private val dir: File) {

    fun save(job: LongTextJob) {
        dir.mkdirs()
        val obj = JSONObject()
            .put("schema", SCHEMA)
            .put("id", job.id)
            .put("total", job.totalBlocks)
            .put("partial", job.partial)
            .put("lastError", job.lastError ?: JSONObject.NULL)
            .put("done", JSONArray().also { arr -> job.done.forEach {
                arr.put(JSONObject().put("index", it.index).put("text", it.text))
            } })
        val target = fileOf(job.id)
        val tmp = File(dir, target.name + ".tmp")
        tmp.writeText(obj.toString(), Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(obj.toString(), Charsets.UTF_8)
            tmp.delete()
        }
    }

    fun load(id: String): LongTextJob? {
        val f = fileOf(id)
        if (!f.exists()) return null
        val o = JSONObject(f.readText(Charsets.UTF_8))
        require(o.optInt("schema", -1) == SCHEMA) { "不支持的作业 schema" }
        val arr = o.optJSONArray("done") ?: JSONArray()
        val done = (0 until arr.length()).mapNotNull { i ->
            val b = arr.optJSONObject(i) ?: return@mapNotNull null
            BlockSummary(b.optInt("index", -1), b.optString("text")).takeIf { it.index >= 0 }
        }.sortedBy { it.index }
        return LongTextJob(
            id = o.optString("id", id),
            totalBlocks = o.optInt("total", 0),
            done = done,
            partial = o.optBoolean("partial", false),
            lastError = o.optString("lastError").takeIf { it.isNotEmpty() },
        )
    }

    private fun fileOf(id: String): File = File(dir, "$id.json")

    companion object { const val SCHEMA = 1 }
}
