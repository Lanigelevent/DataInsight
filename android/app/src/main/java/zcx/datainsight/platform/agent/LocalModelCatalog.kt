package zcx.datainsight.platform.agent

import org.json.JSONArray
import org.json.JSONObject

/** 本机模型目录：默认型号与可选型号；型号清单仍由各自 asset 单独承载。 */
data class LocalModelCatalog(
    val defaultModelId: String,
    val models: List<LocalModelSpec>,
) {
    fun spec(id: String?): LocalModelSpec? =
        models.firstOrNull { it.id == id } ?: models.firstOrNull { it.id == defaultModelId }

    companion object {
        fun parse(text: String, loadSpec: (String) -> LocalModelSpec?): LocalModelCatalog {
            val obj = JSONObject(text)
            val array = obj.getJSONArray("models")
            val models = ArrayList<LocalModelSpec>(array.length())
            for (i in 0 until array.length()) {
                val asset = array.getString(i)
                loadSpec(asset)?.let(models::add)
            }
            require(models.isNotEmpty()) { "本机模型目录为空" }
            val defaultId = obj.optString("defaultModelId", models.first().id)
            require(models.any { it.id == defaultId }) { "默认本机模型不在目录中：$defaultId" }
            return LocalModelCatalog(defaultId, models)
        }
    }
}
