package zcx.datainsight.platform.agent

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class LocalModelCatalogTest {
    private val dir = File("src/main/assets/local-model")

    @Test
    fun `目录含现役与两枚候选，默认切到 PZ261A 质量最优的 4B`() {
        val catalog = load()
        assertEquals("qwen3.5-4b", catalog.defaultModelId)
        assertEquals(listOf("qwen3-1.7b", "qwen3.5-2b", "qwen3.5-4b"), catalog.models.map { it.id })
        assertEquals("qwen3.5-4b", catalog.spec(null)?.id)
        assertEquals("qwen3-1.7b", catalog.spec("qwen3-1.7b")?.id)
        assertEquals("qwen3.5-2b", catalog.spec("qwen3.5-2b")?.id)
    }

    @Test
    fun `Qwen3_5 候选是纯文本目录且不带视觉权重`() {
        val catalog = load()
        for (id in listOf("qwen3.5-2b", "qwen3.5-4b")) {
            val spec = catalog.spec(id)!!
            assertTrue("$id 必须显式标为纯文本", spec.textOnly)
            assertTrue("$id 不应下载视觉权重", spec.files.none { it.path.startsWith("visual.") })
            assertTrue("$id 必须仍有文本权重", spec.files.any { it.path == "llm.mnn.weight" })
            for (name in listOf("config.json", "llm_config.json")) {
                val file = spec.files.first { it.path == name }
                assertTrue("$id 的 $name 必须来自内置纯文本配置", file.assetPath?.startsWith("local-model/overrides/$id/") == true)
                assertTrue("$id 的内置配置资产必须在场", File("src/main/assets", file.assetPath!!).isFile)
            }
        }
    }

    @Test
    fun `默认型号不在目录里时拒绝而不是偷偷换`() {
        val text = """{"defaultModelId":"missing","models":["qwen3-1.7b.json"]}"""
        try {
            LocalModelCatalog.parse(text) { loadSpec(it) }
            fail("坏默认值必须拒绝")
        } catch (_: IllegalArgumentException) {
            // 期望分支
        }
    }

    private fun load(): LocalModelCatalog = LocalModelCatalog.parse(File(dir, "catalog.json").readText()) { loadSpec(it) }

    private fun loadSpec(asset: String): LocalModelSpec? = File(dir, asset).takeIf { it.isFile }?.let { LocalModelSpec.parse(it.readText()) }
}
