package zcx.datainsight.platform.agent

import org.json.JSONArray
import org.json.JSONObject

/** 实时 /models 回执的纯解析：兼容 data/models/items 与字符串或对象数组，保留能力字段。 */
object ModelListParser {
    private val NON_CHAT_TYPES = setOf(
        "audio", "decision", "embedding", "image", "live", "moderation", "realtime",
        "reranking", "speech", "systemone", "transcription", "video",
    )

    fun parse(body: String): LiveParse {
        runCatching { JSONArray(body) }.getOrNull()?.let { array -> return entriesOf(array) }
        return runCatching {
            val root = JSONObject(body)
            entriesOfRoot(root)
        }.getOrDefault(LiveParse(false, emptyList()))
    }

    private fun entriesOfRoot(root: JSONObject): LiveParse {
        for (key in listOf("data", "models", "items")) {
            when (val value = root.opt(key)) {
                is JSONArray -> return entriesOf(value)
                is JSONObject -> {
                    val nested = entriesOfObject(value)
                    if (nested.valid) return nested
                    val mapped = entriesOfMap(value)
                    if (mapped.valid) return mapped
                }
            }
        }
        val result = root.optJSONObject("result") ?: return LiveParse(false, emptyList())
        val nested = entriesOfObject(result)
        return if (nested.valid) nested else entriesOfMap(result)
    }

    private fun entriesOf(array: JSONArray): LiveParse {
        if (array.length() == 0) return LiveParse(true, emptyList())
        val entries = LinkedHashMap<String, ModelEntry>()
        var recognized = false
        for (index in 0 until array.length()) {
            when (val item = array.opt(index)) {
                is String -> {
                    recognized = true
                    if (item.isNotBlank()) entries[item] = ModelEntry(item)
                }
                is JSONObject -> {
                    val entry = entryOf(item)
                    if (entry != null) {
                        recognized = true
                        entries.putIfAbsent(entry.id, entry)
                    }
                }
            }
        }
        return if (recognized) LiveParse(true, entries.values.toList()) else LiveParse(false, emptyList())
    }

    private fun entriesOfObject(root: JSONObject): LiveParse {
        for (key in listOf("data", "models", "items")) {
            when (val value = root.opt(key)) {
                is JSONArray -> return entriesOf(value)
                is JSONObject -> {
                    val nested = entriesOfMap(value)
                    if (nested.valid) return nested
                }
            }
        }
        return LiveParse(false, emptyList())
    }

    /** `models` 对象：键优先当 ID（网关别名），值对象里的 id 只作空键兜底。 */
    private fun entriesOfMap(map: JSONObject): LiveParse {
        if (map.length() == 0) return LiveParse(false, emptyList())
        val entries = LinkedHashMap<String, ModelEntry>()
        for (key in map.keys()) {
            val entry = map.optJSONObject(key)?.let { entryOf(it, key) }
            if (entry != null) entries.putIfAbsent(entry.id, entry)
        }
        return if (entries.isNotEmpty()) LiveParse(true, entries.values.toList()) else LiveParse(false, emptyList())
    }

    private fun entryOf(item: JSONObject, key: String? = null): ModelEntry? {
        val type = item.optString("type")
        if (type.isNotEmpty() && type in NON_CHAT_TYPES) return null
        val id = key?.takeIf { it.isNotBlank() }
            ?: listOf("id", "name", "model").firstNotNullOfOrNull { field ->
                item.optString(field).takeIf { it.isNotBlank() }
            }
            ?: return null
        val name = listOf("name", "display_name", "displayName")
            .map { item.optString(it) }
            .firstOrNull { it.isNotBlank() && it != id }
            ?: id
        val limit = item.optJSONObject("limit")
        val top = item.optJSONObject("top_provider")
        val architecture = item.optJSONObject("architecture")
        val capabilities = item.optJSONObject("capabilities")
        val outputs = stringList(item.optJSONObject("modalities")?.optJSONArray("output"))
        return ModelEntry(
            id = id,
            name = name,
            contextTokens = positiveInts(
                item.optInt("contextWindow"),
                item.optInt("context_window"),
                item.optInt("context_length"),
                item.optInt("max_context_length"),
                item.optInt("max_input_tokens"),
                item.optInt("input_token_limit"),
                item.optInt("inputTokenLimit"),
                limit?.optInt("context") ?: 0,
            ),
            maxTokens = positiveInts(
                item.optInt("maxOutputTokens"),
                item.optInt("max_output_tokens"),
                item.optInt("max_output_length"),
                item.optInt("max_completion_tokens"),
                item.optInt("maxTokens"),
                item.optInt("max_tokens"),
                item.optInt("outputTokenLimit"),
                limit?.optInt("output") ?: 0,
                top?.optInt("max_completion_tokens") ?: 0,
            ),
            inputModalities = modalitiesOf(item, architecture),
            reasoningEfforts = effortsOf(item, capabilities),
            origins = setOf(ModelOrigin.LIVE),
            category = ModelCategoryRules.of(id, type, outputs),
        )
    }

    private fun modalitiesOf(item: JSONObject, architecture: JSONObject?): List<String> {
        val declared = item.optJSONArray("input_modalities")
            ?: architecture?.optJSONArray("input_modalities")
            ?: item.optJSONObject("modalities")?.optJSONArray("input")
            ?: (item.opt("modalities") as? JSONArray)
        val kinds = stringList(declared).mapNotNull { value ->
            when {
                value == "text" || value.startsWith("text/") -> "text"
                value == "image" || value == "vision" || value.startsWith("image/") -> "image"
                else -> null
            }
        }.distinct()
        val vision = item.optJSONObject("capabilities")?.optBoolean("vision") == true
        return when {
            kinds.isNotEmpty() -> kinds
            vision -> listOf("text", "image")
            else -> emptyList()
        }
    }

    private fun effortsOf(item: JSONObject, capabilities: JSONObject?): List<String> {
        val direct = item.optJSONArray("reasoning_efforts") ?: item.optJSONArray("supported_reasoning_efforts")
        val nested = capabilities?.optJSONObject("reasoning")?.optJSONArray("effort")
        return stringList(direct ?: nested).distinct()
    }

    private fun stringList(array: JSONArray?): List<String> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { index ->
            val value = array.opt(index)
            if (value is String && value.isNotBlank()) value else null
        }
    }

    private fun positiveInts(vararg values: Int): Int? = values.firstOrNull { it > 0 }
}
