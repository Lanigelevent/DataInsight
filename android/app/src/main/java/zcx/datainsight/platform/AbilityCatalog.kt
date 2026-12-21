package zcx.datainsight.platform

/**
 * 能力目录：客户端拿到的是「引擎此刻能做什么」的清单，**不是写死的 12 条**。
 *
 * 一切皆插件的第一层落法：产品能力与插件能力同在一个目录里，
 * 加一条能力 = 引擎里加一个 .js + 声明，客户端**零改动**自动出现。
 *
 * 目录按引擎声明的 surface 分三摊（落位由引擎说了算，客户端不猜）：
 * - [catalog] 进目录，用户逐条点得开；
 * - [builtin] 收进系统内置功能（数据进出类四条），不再单独占界面位置；
 * - [agentTools] 智能体自己用的工具（出报告 / 追问），由智能体在分析中自动调用。
 */
class AbilityCatalog(abilities: List<AbilityDescriptor>) {
    val all: List<AbilityDescriptor> = abilities.sortedWith(compareBy({ it.namespace }, { it.method }))

    /** 进能力目录的那批（surface=catalog）。 */
    val catalog: List<AbilityDescriptor> = all.filter { it.surface == Surfaces.CATALOG }

    /** 收进系统内置功能的那批（surface=builtin）。 */
    val builtin: List<AbilityDescriptor> = all.filter { it.surface == Surfaces.BUILTIN }

    /** 智能体自己用的工具（surface=agent）。 */
    val agentTools: List<AbilityDescriptor> = all.filter { it.surface == Surfaces.AGENT }

    private val index: Map<String, AbilityDescriptor> = all.associateBy { it.method }

    fun byMethod(method: String): AbilityDescriptor? = index[method]

    /** 某条能力是不是内置功能（界面据此把它从目录里收起来）。 */
    fun isBuiltin(method: String): Boolean = byMethod(method)?.surface == Surfaces.BUILTIN

    /** 本地过滤（方法名 / 描述 / 关键词）；界面即时反馈用这份，不必每敲一个字都打一次引擎。 */
    fun filter(query: String): List<AbilityDescriptor> {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) return catalog
        return catalog.filter { ability ->
            ability.method.lowercase().contains(needle) ||
                ability.description.lowercase().contains(needle) ||
                ability.displayName.lowercase().contains(needle) ||
                ability.keywords.any { it.lowercase().contains(needle) }
        }
    }

    /** 按命名空间归类：界面拿它分「产品能力 / 插件能力」两栏。 */
    fun groups(): List<AbilityGroup> = catalog
        .groupBy { it.namespace }
        .map { (namespace, items) -> AbilityGroup(namespace, items) }
        .sortedBy { it.namespace }
}

/** 目录里的一组能力（同一命名空间）。 */
data class AbilityGroup(val namespace: String, val abilities: List<AbilityDescriptor>)
