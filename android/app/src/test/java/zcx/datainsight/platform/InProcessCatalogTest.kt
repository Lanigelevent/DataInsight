package zcx.datainsight.platform

import com.stragent.agent.plugin.PluginCapability
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.UnprovisionedLlmClient

/**
 * 进程内那一路能力面的形状测试（批 CT-1-e）。
 *
 * 钉三件事：① 映射只搬 core 真声明的三格、顺序与条数都不动；② 两档来路各说各的话，
 * 尤其**空态不许把"core 声明为空"说成"还没读到"**；③ 真去读一次 core 的声明，
 * 证明这条来路不是只在假样本上成立（端口给占位件：读目录不该打模型）。
 */
class InProcessCatalogTest {

    private lateinit var root: File

    @Before
    fun setUp() {
        root = kotlin.io.path.createTempDirectory("di-inprocess-catalog-").toFile()
    }

    @After
    fun tearDown() {
        root.deleteRecursively()
    }

    private fun faces() = listOf(
        PluginCapability("report", "agent-report", "深挖/标准数据分析报告"),
        PluginCapability("followup", "agent-followup", "对已有数据/报告做追问与答疑"),
        PluginCapability("mcp-bridge", "service", "localhost:7787 暴露 MCP Streamable HTTP"),
    )

    @Test
    fun `映射只搬三格且不动顺序与条数`() {
        val out = InProcessCatalog.of(faces())
        assertEquals(3, out.size)
        assertEquals(listOf("report", "followup", "mcp-bridge"), out.map { it.id })
        assertEquals(listOf("agent-report", "agent-followup", "service"), out.map { it.kind })
        assertEquals("深挖/标准数据分析报告", out[0].description)
        assertEquals("空声明就是空表，不补条目", emptyList<DeclaredCapability>(), InProcessCatalog.of(emptyList()))
    }

    @Test
    fun `两档来路各说各的话`() {
        assertEquals("本机能力清单（只读）", InProcessCatalog.title(CatalogOrigin.IN_PROCESS))
        assertEquals("能力目录（只读）", InProcessCatalog.title(CatalogOrigin.UNKNOWN))

        val localEmpty = InProcessCatalog.emptyNote(CatalogOrigin.IN_PROCESS)
        val unknownEmpty = InProcessCatalog.emptyNote(CatalogOrigin.UNKNOWN)
        assertFalse("空态不许归因给引擎：这一路压根不向引擎要目录", localEmpty.contains("引擎还没交回"))
        assertTrue(localEmpty.contains("core"))
        assertFalse(unknownEmpty.contains("引擎还没交回"))
        assertEquals("两档两句，不许并档（读到了空表 ≠ 还没读到）", 2, setOf(localEmpty, unknownEmpty).size)

        assertTrue(InProcessCatalog.subtitle(CatalogOrigin.IN_PROCESS).contains("声明不等于本机已接线"))
        assertTrue(InProcessCatalog.READ_ONLY_NOTE.contains("只读：这一张不执行"))
    }

    @Test
    fun `折叠态计数只数真有的`() {
        val local = InProcessCatalog.collapsedHint(CatalogOrigin.IN_PROCESS, InProcessCatalog.of(faces()))
        assertTrue(local.contains("共 3 条声明"))
        assertTrue("落位与风险级这一路不声明，要说出来", local.contains("不声明"))
        assertEquals("条数未知", InProcessCatalog.collapsedHint(CatalogOrigin.UNKNOWN, emptyList()))
        assertTrue("空声明要数成 0，不许说成未知", InProcessCatalog.collapsedHint(CatalogOrigin.IN_PROCESS, emptyList()).contains("共 0 条"))
    }

    @Test
    fun `真读一次 core 的声明`() {
        // 清单出口不需要端口也不需要宿主：这一格就是在证"读目录不打模型"。
        val declared = InProcessCatalog.of(AgentHost.declaredCapabilities())
        assertTrue("core 至少声明出报告与追问两条", declared.map { it.id }.containsAll(listOf("report", "followup")))
        assertTrue("每条都要有 kind 与描述（不许拿空串顶位）", declared.all { it.kind.isNotBlank() && it.description.isNotBlank() })
    }

    @Test
    fun `运行时视图与声明同源`() {
        val host = AgentHost(root, UnprovisionedLlmClient())
        assertEquals("装载后看到的能力面与清单声明一致", host.capabilityIds(), AgentHost.declaredCapabilities().map { it.id })
        assertEquals("capabilityIds 与 capabilities 同源", host.capabilityIds(), host.capabilities().map { it.id })
    }
}
