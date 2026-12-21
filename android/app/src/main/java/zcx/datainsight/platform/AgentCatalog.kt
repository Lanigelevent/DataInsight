package zcx.datainsight.platform

/**
 * 智能体清单：引擎此刻提供哪些智能体档案。
 *
 * 档案来自插件清单的 agents 段（插件声明，宿主不写死），
 * 客户端只读不写——插件换了档案，这里自动跟着变。
 */
class AgentCatalog(agents: List<AgentProfile>) {
    val all: List<AgentProfile> = agents.sortedBy { it.id }

    private val index: Map<String, AgentProfile> = all.associateBy { it.id }

    /** 按档案 id 取一个智能体。 */
    fun byId(id: String): AgentProfile? = index[id]

    /** 有没有可用档案（界面上据此决定「智能体模块」显示成什么）。 */
    val isEmpty: Boolean
        get() = all.isEmpty()
}
