package zcx.datainsight.platform

import android.app.ActivityManager
import android.content.Context
import java.io.File
import zcx.datainsight.platform.agent.LocalModelCatalog
import zcx.datainsight.platform.agent.LocalModelSpec
import zcx.datainsight.platform.agent.LocalModelStatus
import androidx.core.content.edit

/** 端侧模型目录、选中项与落点；模型权重仍按需下载到 `files/models/<id>`。 */
object LocalModelStore {
    const val CATALOG_ASSET = "local-model/catalog.json"
    const val ASSET = "local-model/qwen3.5-4b.json"
    const val DIR = "models/qwen3.5-4b"
    private const val PREFS = "local-model"
    private const val KEY_SELECTED = "selected-model-id"

    fun catalog(context: Context): LocalModelCatalog? = runCatching {
        val text = context.assets.open(CATALOG_ASSET).bufferedReader(Charsets.UTF_8).use { it.readText() }
        LocalModelCatalog.parse(text) { asset ->
            runCatching {
                LocalModelSpec.parse(context.assets.open("local-model/$asset").bufferedReader(Charsets.UTF_8).use { it.readText() })
            }.getOrNull()
        }
    }.getOrNull()

    fun specs(context: Context): List<LocalModelSpec> = catalog(context)?.models.orEmpty()

    fun selectedId(context: Context): String {
        val catalog = catalog(context) ?: return "qwen3.5-4b"
        val saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SELECTED, null)
        return saved?.takeIf { id -> catalog.models.any { it.id == id } } ?: catalog.defaultModelId
    }

    fun select(context: Context, id: String): Boolean {
        val catalog = catalog(context) ?: return false
        if (catalog.models.none { it.id == id }) return false
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putString(KEY_SELECTED, id) }
        return true
    }

    fun spec(context: Context): LocalModelSpec? = catalog(context)?.spec(selectedId(context))

    fun root(context: Context): File = root(context, selectedId(context))

    fun root(context: Context, id: String): File = File(context.filesDir, "models/$id")

    fun status(context: Context): LocalModelStatus = status(context, selectedId(context))

    fun status(context: Context, id: String): LocalModelStatus {
        val model = catalog(context)?.models?.firstOrNull { it.id == id } ?: return LocalModelStatus.Absent
        val availableMb = totalRamMb(context)
        if (model.minRamMb > availableMb) return LocalModelStatus.InsufficientRam(model.minRamMb, availableMb)
        return model.status(root(context, id))
    }

    fun ready(context: Context): Boolean = status(context) is LocalModelStatus.Ready
}

private fun totalRamMb(context: Context): Int {
    val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val info = ActivityManager.MemoryInfo()
    manager.getMemoryInfo(info)
    return (info.totalMem / (1024L * 1024L)).toInt()
}
