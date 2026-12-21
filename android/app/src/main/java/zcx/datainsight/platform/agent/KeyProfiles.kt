package zcx.datainsight.platform.agent

import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.StudioStatus

/**
 * Key 档案的编解码与分槽（与 [ModelSources] 分开住：那边管"这一轮有哪些模型可选"，
 * 这边管"档案怎么存、Key 存哪个文件"。两件事各自的函数都不超过 detekt 的对象上限）。
 *
 * 🔴 Key 的值不在这一层，也不进 prefs：它只走 [CredentialStore]（密文、0600、原子写、可清除）。
 */
object KeyProfiles {

    /** 档案列表的显示名：没起名就用模型名，模型名也没有才退回服务地址，不编一个"未命名"。 */
    fun labelOf(profile: KeyProfile): String = when {
        profile.label.isNotBlank() -> profile.label
        profile.model.isNotBlank() -> profile.model
        profile.baseUrl.isNotBlank() -> profile.baseUrl
        else -> profile.id
    }

    /**
     * 档案的凭据文件名。默认档案沿用 `ModelCredential.FILE`（老用户那把 Key 原地不动），
     * 其余按档案号分槽——同一套落盘纪律，只是各存各的，互不覆盖。
     */
    fun credentialFile(profileId: String): String =
        if (profileId == ModelSources.DEFAULT_PROFILE_ID) ModelCredential.FILE else "${ModelCredential.FILE}-$profileId"

    fun encode(profiles: List<KeyProfile>): String {
        val array = JSONArray()
        for (profile in profiles) {
            array.put(
                JSONObject()
                    .put("id", profile.id)
                    .put("label", profile.label)
                    .put("baseUrl", profile.baseUrl)
                    .put("model", profile.model),
            )
        }
        return array.toString()
    }

    /** 坏掉的记录整条丢弃，不半解析；id 空的、重复的都不要（重复会让两把 Key 互相顶位）。 */
    fun decode(raw: String): List<KeyProfile> {
        val array = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyList()
        val seen = HashSet<String>()
        return (0 until array.length())
            .mapNotNull { index -> array.optJSONObject(index) }
            .map { item ->
                KeyProfile(
                    id = item.optString("id").trim(),
                    label = item.optString("label"),
                    baseUrl = item.optString("baseUrl"),
                    model = item.optString("model"),
                )
            }
            .filter { it.id.isNotEmpty() && seen.add(it.id) }
    }

    /** 新档案号：不与现有的撞，也不复用刚删掉的号（复用会让残留凭据被当成新档案的）。
     *  必须走**惰性序列**：`map` 在 Range 上是急切的，会把 21 亿个字符串一次性建出来（OOM）。 */
    fun nextId(profiles: List<KeyProfile>): String {
        val taken = profiles.map { it.id }.toSet()
        return generateSequence(1) { it + 1 }
            .map { "key$it" }
            .first { it !in taken && it != ModelSources.DEFAULT_PROFILE_ID }
    }
}

/** 设置页那三行来源概览各自的说法（措辞住纯层，界面只念）。 */
object SourceWording {

    fun apiSummary(profiles: List<KeyProfile>, readyKeys: Int): String =
        if (profiles.isEmpty()) "还没配置服务商" else "已存 ${profiles.size} 个服务商 · 可用 $readyKeys 个"

    fun studioSummary(studio: StudioStatus?): String = when {
        studio == null -> "登录状态读取中…"
        studio.ready -> "已登录 · 来源 ${studio.sourceLabel}"
        else -> "未登录"
    }

    fun amooSummary(installed: Boolean, enabled: Boolean, accessibilityOn: Boolean): String = when {
        !installed -> "没安装 · 可选（驱动会停在打开目标应用）"
        !enabled -> "已安装 · 开关关着"
        !accessibilityOn -> "开关已开 · 无障碍服务没开"
        else -> "已开启 · 无障碍服务在位"
    }
}
