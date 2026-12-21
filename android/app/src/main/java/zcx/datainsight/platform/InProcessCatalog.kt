package zcx.datainsight.platform

import com.stragent.agent.plugin.PluginCapability

/**
 * 进程内那一路的能力面（批 CT-1-e；批 CT-1-f 收窄成唯一来路）。
 *
 * 为什么要有这一件：`AbilityCatalog` 的来路曾是引擎 `/search`（宿主能力 + 插件注册表 + 档案），
 * 本地默认值是空表 ⇒ 引擎不在场时目录恒空，而界面那句「引擎还没交回能力目录」是**假因**
 * （这一路压根不向引擎要目录）。归宿不是抄一份名单进来（那就是 `D5-T-327` 那一族：
 * 把写死的清单当现值），而是现读 core 的声明：`AgentHost.capabilities()` → `StrAgentHost.capabilities()`
 * → 插件清单的 `contributes`（上游 `DshContract.kt` 的 `STR_AGENT_CONTRIBUTE_SEAMS`）。
 *
 * 🔴 三条不许：
 *  1. **不许编中文名**：S4-C 起 core 的 agent-report 声明了参数面（`inputSchemaJson`：id 枚举 +
 *     上游自带的 `title`/`enumTitles`）；这里**原样读**，没有就显示 id、不造对照表。
 *  2. **不许编落位与风险级**：引擎那份 `surface` / `riskLevel` 是 `runtime-shared.publicShape()` 加的，
 *     core 没有这两格 ⇒ 本类型**根本没有这两个字段**，而不是填个默认值假装声明过。
 *  3. **不许把"声明"说成"已接线"**：core 声明了五条缝，本仓今天只接了出报告与追问两条；
 *     卡片副标题明写「声明不等于本机已接线」，这句话不随接线进度漂（接线变了它仍然为真）。
 */

/** core 声明的一条能力：只有这三格是真有的。 */
data class DeclaredCapability(
    val id: String,
    /** 上游 seam 的 contract（`agent-report` / `agent-followup` / `agent-review` / `agent-editorial` / `service`）。 */
    val kind: String,
    val description: String,
    /** 上游声明的参数面（S4-C）；没有就是 null，界面不编参数。 */
    val inputSchemaJson: String? = null,
)

/**
 * 目录的来路：界面按它说「这是谁声明的」。
 *
 * 批 CT-1-f 之后引擎运行面已退役，`ENGINE` 那一档**没有生产者**，所以连同它的措辞一起摘掉——
 * 留着一个永远选不到的档位就是留一句永远不会被念的假话。`UNKNOWN` 仍然有意义：
 * 它说的是"还没读到"，不是"读到了空表"，这两件事不许折成同一句。
 */
enum class CatalogOrigin(val slug: String) {
    /** 还没读到任何一份目录（刚启动 / 这一次没读成）。 */
    UNKNOWN("unknown"),

    /** core 自己声明的那一份。 */
    IN_PROCESS("in-process"),
}

object InProcessCatalog {

    /** 现读映射：一条声明进一条记录，顺序照 core 给的顺序（不重排、不去重、不补条目）。 */
    fun of(faces: List<PluginCapability>): List<DeclaredCapability> =
        faces.map { DeclaredCapability(id = it.id, kind = it.kind, description = it.description, inputSchemaJson = it.inputSchemaJson) }

    /**
     * 卡片抬头与副标题：来路不同就是两份不同的目录，说法必须跟着变。
     * 措辞住纯层（界面只念），这样 JVM 单测钉的就是屏上那两行。
     */
    fun title(origin: CatalogOrigin): String = when (origin) {
        CatalogOrigin.IN_PROCESS -> "本机能力清单（只读）"
        CatalogOrigin.UNKNOWN -> "能力目录（只读）"
    }

    fun subtitle(origin: CatalogOrigin): String = when (origin) {
        CatalogOrigin.IN_PROCESS -> "str-agent core 此刻声明的能力面；声明不等于本机已接线，这里不执行、不填参数"
        CatalogOrigin.UNKNOWN -> "还没读到能力目录：来路未知，不猜是哪一路"
    }

    /**
     * 空态那一句。**两档各说各的**：读到了 core 的声明而它是空的，与压根没读到，
     * 不是同一件事——把后者念成前者就是拿别人的缺席当自己的原因（A1 同族）。
     */
    fun emptyNote(origin: CatalogOrigin): String = when (origin) {
        CatalogOrigin.IN_PROCESS -> "core 这一份声明是空的（不是引擎没交回：这一路不向引擎要目录）。"
        CatalogOrigin.UNKNOWN -> "还没读到能力目录（来路未知，条数不说）。"
    }

    /**
     * 卡里那句「只读」的正文：两档共用同一句（这张卡的性质不随来路变）。
     * 措辞住纯层，界面只念——改措辞那天红要落在锚点表与台账上，而不是表现为"设备上找不到那颗按钮"。
     */
    const val READ_ONLY_NOTE =
        "只读：这一张不执行任何能力，也没有参数表单——要出报告请从分析页把数据交给智能体。"

    /** 折叠态那一行计数：只数真有的，不替谁补零。 */
    fun collapsedHint(origin: CatalogOrigin, declared: List<DeclaredCapability>): String = when (origin) {
        CatalogOrigin.IN_PROCESS -> "共 ${declared.size} 条声明 · 落位与风险级这一路不声明"
        CatalogOrigin.UNKNOWN -> "条数未知"
    }
}
