package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.StudioModel
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioStatus

/**
 * 统一模型入口的决策层。六条各钉一件事：
 * 三来源**共存**不互斥 · 认不出就是没选 · 选了没就绪不悄悄换 · 档案编解码不半解析 ·
 * 凭据分槽不互相覆盖 · 没拉目录不替站点编清单。
 */
class ModelSourcesTest {

    private fun studio(ready: Boolean, model: String = "auto") = StudioStatus(
        enabled = true,
        ready = ready,
        mode = "sms",
        model = model,
        source = "sms",
        savedAt = 0L,
        verifiedStudio = true,
        configProblem = "",
        sessionProblem = "",
        canPersist = true,
    )

    private val profileA = KeyProfile("default", "主服务商", "https://a.example.com/v1", "gpt-4o")
    private val profileB = KeyProfile("key1", "备用", "https://b.example.com/v1", "claude")

    private fun inputs(
        profiles: List<KeyProfile> = listOf(profileA, profileB),
        keys: Map<String, KeyReceipt> = mapOf(
            "default" to KeyReceipt.Present("abcdef012345", "sk-abcdefghijklmnop"),
            "key1" to KeyReceipt.Absent,
        ),
        studio: StudioStatus? = studio(true),
        studioModels: StudioModels? = null,
        amooEnabled: Boolean = true,
        amooInstalled: Boolean = true,
        accessibilityOn: Boolean = true,
        amooBridgeEnabled: Boolean = false,
        localModelReady: Boolean = false,
        localModelLabel: String = ModelSources.LOCAL_LABEL,
    ) = SourceInputs(
        profiles, keys, studio, studioModels, amooEnabled, amooInstalled, accessibilityOn,
        amooBridgeEnabled, localModelReady, localModelLabel,
    )

    @Test
    fun `四种来源共存，清单把它们全列出来而不是多选一`() {
        val options = ModelSources.build(inputs())
        val channels = options.mapNotNull { it.channel }.toSet()
        assertTrue("API Key 那两把都要在", options.count { it.channel == Channel.OPENAI } == 2)
        assertTrue("Studio 登录着就要列出来", options.any { it.channel == Channel.STUDIO })
        assertTrue("AMOO 装着就要列出来", options.any { it.channel == Channel.AMOO })
        assertEquals(
            "四来源 + 不使用 AI 模型都在同一张平表里",
            setOf(Channel.OPENAI, Channel.STUDIO, Channel.AMOO, Channel.LOCAL),
            channels,
        )
        assertTrue("不用模型那一枚永远在场", options.any { it.id == ModelSources.RULE_ID && it.ready })
        val local = options.first { it.channel == Channel.LOCAL }
        assertFalse("模型没下载时本机那一枚不就绪", local.ready)
        assertTrue(local.blockedReason!!.contains("本机模型未下载"))
        assertTrue(ModelSources.build(inputs(localModelReady = true)).first { it.channel == Channel.LOCAL }.ready)
        assertEquals(
            "本机标签必须跟随当前所选模型，不能写死 Qwen3-1.7B",
            "Qwen3.5-2B-MNN（本机）",
            ModelSources.build(inputs(localModelReady = true, localModelLabel = "Qwen3.5-2B-MNN（本机）"))
                .first { it.channel == Channel.LOCAL }.label,
        )
    }

    @Test
    fun `几把 Key 各算各的就绪，没填的那把点名缺什么`() {
        val options = ModelSources.build(inputs())
        val a = options.first { it.id == ModelSources.openaiId("default") }
        val b = options.first { it.id == ModelSources.openaiId("key1") }
        assertTrue("填了 Key 的那把就绪", a.ready)
        assertNull(a.blockedReason)
        assertTrue("明细里只出现尾号，不出现 Key 本身", a.detail.contains("尾号 abcd"))
        assertFalse("没填 Key 的那把不就绪", b.ready)
        assertTrue("未就绪必须点名缺哪一样", b.blockedReason!!.contains("没配过"))
    }

    @Test
    fun `无需 Key 的本地服务商配置完整即可就绪`() {
        val profile = KeyProfile("ollama", "本机 Ollama", "http://127.0.0.1:11434/v1", "llama3.2")
        val option = ModelSources.build(inputs(profiles = listOf(profile), keys = emptyMap())).first { it.id == ModelSources.openaiId("ollama") }
        assertTrue(option.ready)
        assertNull(option.blockedReason)
        assertEquals("服务商 API", option.sourceLabel)
    }

    @Test
    fun `认不出就是没选，绝不猜一个最像的`() {
        val options = ModelSources.build(inputs())
        assertEquals(ModelSources.RULE_ID, ModelSources.resolve("gpt-4o", options).id)
        assertEquals(ModelSources.RULE_ID, ModelSources.resolve("", options).id)
        assertEquals(ModelSources.RULE_ID, ModelSources.resolve("openai:不存在的档案", options).id)
        assertNull("不使用 AI 模型没有通道", ModelSources.resolve(ModelSources.RULE_ID, options).channel)
    }

    @Test
    fun `选中的那枚没就绪时保留选中并带着原因，不悄悄换一枚能用的`() {
        val options = ModelSources.build(inputs(studio = studio(false)))
        val picked = ModelSources.resolve(ModelSources.studioId("auto"), options)
        assertEquals("不许偷偷换成不使用 AI 模型或别的通道", ModelSources.studioId("auto"), picked.id)
        assertFalse(picked.ready)
        assertTrue(picked.blockedReason!!.contains("登录态"))
    }

    @Test
    fun `AMOO 三件齐才算就绪，缺哪一件点名哪一件；没装也列着（可选）`() {
        val notInstalled = ModelSources.build(inputs(amooInstalled = false, amooBridgeEnabled = true)).first { it.id == ModelSources.AMOO_ID }
        assertFalse("没装时仍可选，但驱动这一步没就绪", notInstalled.ready)
        assertTrue("未装的原因要点名驱动会停在哪一步", notInstalled.blockedReason!!.contains("没有安装"))
        assertTrue(notInstalled.blockedReason!!.contains("驱动会停在"))
        val flagOff = ModelSources.build(inputs()).first { it.id == ModelSources.AMOO_ID }
        assertFalse(flagOff.ready)
        assertTrue(flagOff.blockedReason!!.contains("实验功能开关未启用"))
        val off = ModelSources.build(inputs(amooBridgeEnabled = true, amooEnabled = false)).first { it.id == ModelSources.AMOO_ID }
        assertFalse(off.ready)
        assertTrue(off.blockedReason!!.contains("开关没开"))
        val noA11y = ModelSources.build(inputs(amooBridgeEnabled = true, accessibilityOn = false)).first { it.id == ModelSources.AMOO_ID }
        assertFalse(noA11y.ready)
        assertTrue(noA11y.blockedReason!!.contains("无障碍"))
        assertTrue(ModelSources.build(inputs(amooBridgeEnabled = true)).first { it.id == ModelSources.AMOO_ID }.ready)
    }

    @Test
    fun `Studio 没拉目录时只列当前那一枚，不替站点编清单`() {
        val options = ModelSources.build(inputs(studio = studio(true, model = "step-2")))
        val studioOnes = options.filter { it.channel == Channel.STUDIO }
        assertEquals(1, studioOnes.size)
        assertEquals(ModelSources.studioId("step-2"), studioOnes[0].id)
        val listed = ModelSources.build(
            inputs(studioModels = StudioModels(listOf(StudioModel("m1", "模型一", false), StudioModel("m2", "模型二", true)), "site", "")),
        ).filter { it.channel == Channel.STUDIO }
        assertEquals("拉过目录就按目录列", 2, listed.size)
        assertEquals("站点清单", listed[0].detail)
    }

    @Test
    fun `档案编解码往返一致，坏记录与重复号整条丢弃`() {
        val profiles = listOf(profileA, profileB)
        assertEquals(profiles, KeyProfiles.decode(KeyProfiles.encode(profiles)))
        assertEquals(emptyList<KeyProfile>(), KeyProfiles.decode("不是 JSON"))
        assertEquals(emptyList<KeyProfile>(), KeyProfiles.decode(""))
        val dirty = """[{"id":"a","label":"甲","baseUrl":"https://a","model":"m"},{"id":"a","label":"重复"},{"id":"","label":"空号"},{"label":"没号"}]"""
        val decoded = KeyProfiles.decode(dirty)
        assertEquals("重复号与空号都不要", 1, decoded.size)
        assertEquals("a", decoded[0].id)
        assertEquals("甲", decoded[0].label)
    }

    @Test
    fun `凭据分槽：默认槽沿用原文件名，其余各存各的互不覆盖`() {
        assertEquals(ModelCredential.FILE, KeyProfiles.credentialFile(ModelSources.DEFAULT_PROFILE_ID))
        val other = KeyProfiles.credentialFile("key1")
        assertTrue(other != ModelCredential.FILE)
        assertTrue(other.contains("key1"))
        assertTrue(KeyProfiles.credentialFile("key2") != other)
    }

    @Test
    fun `新档案号不与现有的撞，也不复用默认号`() {
        assertEquals("key1", KeyProfiles.nextId(emptyList()))
        assertEquals("key2", KeyProfiles.nextId(listOf(profileA, profileB)))
        assertEquals("key1", KeyProfiles.nextId(listOf(profileA)))
    }

    @Test
    fun `id 与通道来回换算一致`() {
        assertEquals(Channel.OPENAI, ModelSources.channelOf(ModelSources.openaiId("default")))
        assertEquals(Channel.STUDIO, ModelSources.channelOf(ModelSources.studioId("auto")))
        assertEquals(Channel.AMOO, ModelSources.channelOf(ModelSources.AMOO_ID))
        assertNull(ModelSources.channelOf(ModelSources.RULE_ID))
        assertNull(ModelSources.channelOf("瞎写的"))
        assertEquals("default", ModelSources.profileIdOf(ModelSources.openaiId("default")))
        assertEquals("auto", ModelSources.studioModelOf(ModelSources.studioId("auto")))
        assertNull(ModelSources.profileIdOf(ModelSources.AMOO_ID))
        assertNull(ModelSources.studioModelOf(ModelSources.RULE_ID))
    }

    @Test
    fun `设置页三行概览各说各的现状`() {
        val summary = mapOf(
            Channel.OPENAI to SourceWording.apiSummary(listOf(profileA, profileB), 1),
            Channel.STUDIO to SourceWording.studioSummary(studio(true)),
            Channel.AMOO to SourceWording.amooSummary(true, false, true),
        )
        assertEquals("已存 2 个服务商 · 可用 1 个", summary[Channel.OPENAI])
        assertTrue(summary[Channel.STUDIO]!!.contains("已登录"))
        assertTrue(summary[Channel.AMOO]!!.contains("开关关着"))
        assertEquals("还没配置服务商", SourceWording.apiSummary(emptyList(), 0))
    }
}
