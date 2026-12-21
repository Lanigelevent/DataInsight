package zcx.datainsight.platform

/**
 * 原图留存的**决策**那一半（D3-D-056 第 5 条）：给定目录里现在有什么、这张新图多大、此刻几点，
 * 算出"能不能收、该剪谁、为什么"。零 Android 依赖——真正的删文件住在 [OcrImages]，
 * 这里只出结论，所以每一条都能在 JVM 里正反两试（D3-D-045）。
 *
 * 三条口径是拍过板的，不是实现细节：
 *   ① **只剪自己前缀**（`di-ocr-`）：目录里出现别的文件，就当它们不归我们管——不删、
 *      也不算进配额。拿"看起来像"去猜别人的文件，是这套纪律最忌的形状。
 *   ② **数量 + 天数双上限**：任一先到就剪，剪完仍装不下就不收（不是"先收了再撑爆目录"）。
 *   ③ **单张超上限直接拒**，与收件箱/引擎同一条 25MB：超了要用户先在原工具里截一部分，
 *      而不是我们悄悄替他降采样——那会把一张表截断成半张表。
 *
 * 留存只为"同一张图重跑 / 换列重试"，不是为了攒用户数据；所以设置页必须有一个
 * 「清除已存图片」的入口（[OcrImages.clearAll]），且这条决策永远偏向早删。
 */
data class OcrEntry(val name: String, val modifiedMs: Long, val bytes: Long)

/**
 * 一次落盘前的裁决。
 *
 * `reason` 是**给用户看的一句话**，三种实话分开：装不下（配额）、单张太大（体积）、可以收（数量）。
 * 不许把它们都写成"暂时存不下"——用户看到的话不同，做的事就不同（前者等一等，后者去裁图）。
 */
data class OcrPlan(
    val accept: Boolean,
    val toDelete: List<String>,
    val reason: String,
    val keptAfter: Int,
)

object OcrRetention {
    /** 我们放进这个目录的文件都带这个前缀；**没有**它的一律不碰。 */
    const val Prefix = "di-ocr-"

    /** 最多留几张（超过就从最旧的开始剪）。 */
    const val MaxFiles = 12

    /** 一张图最多留多久（毫秒）。 */
    const val MaxAgeMs = 24L * 60L * 60L * 1000L

    /** 单张上限，与收件箱 / 引擎侧同一条（25MB）。 */
    const val MaxBytes = 25L * 1024L * 1024L

    fun isOurs(name: String): Boolean = name.startsWith(Prefix)

    /**
     * 决策顺序**有意为之**：先按天数过期剪（时间到了就该走，与配额无关），
     * 再看单张体积（超了直接拒，不必为它腾地方），最后才按数量剪到装得下。
     * 反过来写会让"一张 40MB 的图"把 11 张好图挤掉后才被拒——那是替用户做了他没要的决定。
     */
    fun plan(entries: List<OcrEntry>, incomingBytes: Long, nowMs: Long): OcrPlan {
        val ours = entries.filter { isOurs(it.name) }
        val expired = ours.filter { nowMs - it.modifiedMs > MaxAgeMs }.map { it.name }
        val alive = ours.filter { nowMs - it.modifiedMs <= MaxAgeMs }.sortedBy { it.modifiedMs }
        if (incomingBytes > MaxBytes) {
            return OcrPlan(
                accept = false,
                toDelete = expired,
                reason = "这张图 ${incomingBytes / 1024 / 1024}MB，超过 ${MaxBytes / 1024 / 1024}MB 上限：" +
                    "请先在原工具里截出需要的那部分再来一次（过期的一批已顺手清掉 ${expired.size} 张）",
                keptAfter = alive.size,
            )
        }
        // 留一个空位给这张新图：装不下就从最旧的开始剪。
        val room = MaxFiles - 1
        val overflow = if (alive.size > room) alive.take(alive.size - room) else emptyList()
        val delete = (expired + overflow.map { it.name }).distinct()
        val kept = alive.size - overflow.size + 1
        return OcrPlan(
            accept = true,
            toDelete = delete,
            reason = if (delete.isEmpty()) {
                "收下这张，本机留 $kept/$MaxFiles 张（每张最长 ${MaxAgeMs / 3600000} 小时）"
            } else {
                "收下这张，顺手清掉 ${delete.size} 张旧的（数量或天数到顶）"
            },
            keptAfter = kept,
        )
    }
}
