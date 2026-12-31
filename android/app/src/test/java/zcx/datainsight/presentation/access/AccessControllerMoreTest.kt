package zcx.datainsight.presentation.access

import zcx.datainsight.copy

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelAccess
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ProviderFailureWording
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.domain.model.KeyProfile as DomainKeyProfile
import zcx.datainsight.platform.domain.model.KeyStatus
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.KeyWriteOutcome
import zcx.datainsight.platform.domain.usecase.access.ModelAccessUseCase
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase

/** 1.2.30 M2-2：AccessController 档案/凭据/保存校验/模型客户端与自证就绪路径。 */
@RunWith(RobolectricTestRunner::class)
class AccessControllerMoreTest {
    private class FakeRepo : CredentialRepository {
        var profiles: List<DomainKeyProfile> = emptyList()
        var saveOverride: KeyWriteOutcome? = null
        var clearResult: Boolean = true
        override fun profiles(): List<DomainKeyProfile> = profiles
        override fun saveProfile(profile: DomainKeyProfile) { profiles = profiles + profile }
        override fun deleteProfile(profileId: String) { profiles = profiles.filterNot { it.id == profileId } }
        override fun status(profileId: String): KeyStatus = KeyStatus("未配置", false)
        override fun saveKey(profileId: String, key: String): KeyWriteOutcome =
            saveOverride ?: KeyWriteOutcome.Saved("ab12")
        override fun clearKey(profileId: String): Boolean = clearResult
    }

    private class FakeHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        private val app: Application,
        override val accessPrefs: FilePrefsStore,
        override val modelAccessUseCase: ModelAccessUseCase,
        override val credentialSlots: ConcurrentHashMap<String, CredentialStore>,
        override val localServices: LocalServices,
        override val sandbox: DatasetSandbox,
        override val modelChannelUseCase: ModelChannelUseCase = ModelChannelUseCase(),
    ) : AccessHost {
        override fun app(): Application = app
    }

    private class Ctx(
        val controller: AccessController,
        val state: MutableStateFlow<AppUiState>,
        val host: FakeHost,
        val repo: FakeRepo,
        val prefs: FilePrefsStore,
    )

    private fun setup(): Ctx {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-access-more").toFile()
        val state = MutableStateFlow(AppUiState())
        val prefs = FilePrefsStore(File(dir, "prefs"))
        val repo = FakeRepo()
        val host = FakeHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            accessPrefs = prefs,
            modelAccessUseCase = ModelAccessUseCase(repo),
            credentialSlots = ConcurrentHashMap(),
            localServices = LocalServices(dir),
            sandbox = DatasetSandbox(File(dir, "sandbox")),
        )
        return Ctx(AccessController(host), state, host, repo, prefs)
    }

    private suspend fun waitUntil(tag: String, cond: () -> Boolean) {
        withTimeout(5000) { while (!cond()) delay(10) }
    }

    @Test
    fun `loadProfiles 读已有档案 或把老键位迁成默认档案`() {
        val ctx = setup()
        val saved = listOf(KeyProfile("p1", "标签", "https://api.example.com/v1", "m1"))
        ctx.prefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(saved))
        assertEquals(saved, ctx.controller.loadProfiles())

        val legacy = setup()
        legacy.prefs.set(ModelAccess.KEY_BASE, "https://api.example.com/v1")
        legacy.prefs.set(ModelAccess.KEY_MODEL, "m2")
        val migrated = legacy.controller.loadProfiles()
        assertEquals(1, migrated.size)
        assertEquals(ModelSources.DEFAULT_PROFILE_ID, migrated[0].id)
        assertEquals("https://api.example.com/v1", migrated[0].baseUrl)
        assertEquals("m2", migrated[0].model)
        assertTrue(KeyProfiles.decode(legacy.prefs.get(ModelSources.KEY_PROFILES, "")).isNotEmpty())
    }

    @Test
    fun `reloadSources 派生选中档案的地址模型与通道 编辑空档案回默认`() = runBlocking {
        val ctx = setup()
        ctx.prefs.set(
            ModelSources.KEY_PROFILES,
            KeyProfiles.encode(listOf(KeyProfile("p1", "标签", "https://api.example.com/v1", "m1"))),
        )
        ctx.prefs.set(ModelSources.KEY_SELECTED, "openai:p1")
        ctx.controller.reloadSources()
        val s = ctx.state.value
        assertEquals(listOf("p1"), s.keyProfiles.map { it.id })
        assertEquals(ModelSources.DEFAULT_PROFILE_ID, s.editingProfileId)
        assertEquals("openai:p1", s.selectedModelId)
        assertEquals("https://api.example.com/v1", s.accessBase)
        assertEquals("m1", s.accessModel)
        assertEquals("openai", s.accessChannel)
        assertFalse(s.keyReady)
    }

    @Test
    fun `editKeyProfile 切换清空目录 同 id 保留目录 新档案用下一个编号`() = runBlocking {
        val ctx = setup()
        ctx.state.value = AppUiState(
            editingProfileId = "p1",
            modelOptions = listOf("x"),
            modelCatalogBase = "https://base",
        )
        ctx.controller.editKeyProfile("p1")
        waitUntil("same id should keep options") { ctx.state.value.keyStates.containsKey("p1") }
        assertEquals(listOf("x"), ctx.state.value.modelOptions)
        assertEquals("https://base", ctx.state.value.modelCatalogBase)

        ctx.controller.editKeyProfile("p2")
        waitUntil("switch should clear options") { ctx.state.value.editingProfileId == "p2" }
        assertTrue(ctx.state.value.modelOptions.isEmpty())
        assertEquals("", ctx.state.value.modelCatalogBase)

        ctx.controller.editKeyProfile("")
        waitUntil("new id") { ctx.state.value.editingProfileId == "key1" }
        assertEquals("key1", ctx.state.value.editingProfileId)
    }

    @Test
    fun `saveModelKey 成功 拒绝 失败都给回执并回调结果`() = runBlocking {
        val ctx = setup()
        val results = mutableListOf<Boolean>()
        ctx.controller.saveModelKey("p1", "sk-abcdefghijklmnop") { results.add(it) }
        waitUntil("saved notice") { results.size == 1 }
        assertTrue(ctx.state.value.keyNotice.orEmpty().contains("已保存"))
        assertNull(ctx.state.value.keyError)
        assertEquals(listOf(true), results)

        ctx.repo.saveOverride = KeyWriteOutcome.Rejected("Key 格式不对")
        ctx.controller.saveModelKey("p1", "") { results.add(it) }
        waitUntil("rejected") { results.size == 2 }
        assertEquals("Key 格式不对", ctx.state.value.keyError)
        assertEquals(listOf(true, false), results)

        ctx.repo.saveOverride = KeyWriteOutcome.Failed("盘满了")
        ctx.controller.saveModelKey("p1", "sk-abcdefghijklmnop") { results.add(it) }
        waitUntil("failed") { results.size == 3 }
        assertEquals("盘满了", ctx.state.value.keyError)
        assertEquals(listOf(true, false, false), results)
    }

    @Test
    fun `clearModelKey 读回确认成功与失败两句话`() = runBlocking {
        val ctx = setup()
        ctx.repo.clearResult = true
        ctx.controller.clearModelKey("p1")
        waitUntil("cleared") { !ctx.state.value.keyNotice.isNullOrBlank() }
        assertTrue(ctx.state.value.keyNotice.orEmpty().contains("已清除"))
        assertNull(ctx.state.value.keyError)

        ctx.repo.clearResult = false
        ctx.state.value = ctx.state.value.copy(keyNotice = null, keyError = null)
        ctx.controller.clearModelKey("p1")
        waitUntil("clear failed") { ctx.state.value.keyError != null }
        assertTrue(ctx.state.value.keyError.orEmpty().contains("没清掉"))
        assertNull(ctx.state.value.keyNotice)
    }

    @Test
    fun `deleteKeyProfile 清档案与老键位 选中项回规则`() = runBlocking {
        val ctx = setup()
        val p1 = KeyProfile("p1", "一", "https://api.example.com/v1", "m1")
        val p2 = KeyProfile("p2", "二", "https://api2.example.com/v1", "m2")
        ctx.prefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(listOf(p1, p2)))
        ctx.prefs.set(ModelSources.KEY_SELECTED, "openai:p1")
        ctx.controller.deleteKeyProfile("p1")
        waitUntil("deleted notice") { !ctx.state.value.keyNotice.isNullOrBlank() }
        assertEquals(listOf("p2"), ctx.controller.loadProfiles().map { it.id })
        assertEquals(ModelSources.RULE_ID, ctx.prefs.get(ModelSources.KEY_SELECTED, ""))
        assertEquals(ModelSources.DEFAULT_PROFILE_ID, ctx.state.value.editingProfileId)

        ctx.prefs.set(ModelAccess.KEY_BASE, "https://legacy.example.com/v1")
        ctx.prefs.set(ModelAccess.KEY_MODEL, "legacy")
        ctx.controller.deleteKeyProfile("p2")
        waitUntil("last deleted") {
            ctx.prefs.get(ModelSources.KEY_PROFILES, "") == "[]" && ctx.prefs.get(ModelAccess.KEY_BASE, "").isEmpty()
        }
        assertTrue(ctx.controller.loadProfiles().isEmpty())
        assertEquals("", ctx.prefs.get(ModelAccess.KEY_BASE, ""))
        assertEquals("", ctx.prefs.get(ModelAccess.KEY_MODEL, ""))
    }

    @Test
    fun `saveAccess 拒绝非法地址和缺模型 合法保存并更新现有档案`() = runBlocking {
        val ctx = setup()
        ctx.controller.saveAccess("p1", "标签", "not-a-url", "m1")
        waitUntil("bad url") { ctx.state.value.accessError != null }
        assertFalse(ctx.state.value.accessSaved)

        ctx.state.value = ctx.state.value.copy(accessError = null)
        ctx.controller.saveAccess("p1", "标签", "https://api.example.com/v1", "  ")
        waitUntil("missing model") { ctx.state.value.accessError != null }
        assertFalse(ctx.state.value.accessSaved)

        ctx.state.value = ctx.state.value.copy(accessError = null)
        ctx.controller.saveAccess("p1", " 标签 ", "https://api.example.com/v1", " m1 ")
        waitUntil("saved") { ctx.state.value.accessSaved }
        assertNull(ctx.state.value.accessError)
        assertEquals("p1", ctx.state.value.editingProfileId)
        assertEquals("https://api.example.com/v1", ctx.state.value.accessBase)
        assertEquals("m1", ctx.state.value.accessModel)
        val loaded = ctx.controller.loadProfiles()
        assertEquals(1, loaded.size)
        assertEquals("标签", loaded[0].label)
        assertEquals("m1", loaded[0].model)
        assertEquals("https://api.example.com/v1", ctx.prefs.get(ModelAccess.KEY_BASE, ""))

        ctx.state.value = ctx.state.value.copy(accessSaved = false)
        ctx.controller.saveAccess("p1", "新标签", "https://api2.example.com/v1", "m2")
        waitUntil("updated") { ctx.state.value.accessSaved }
        val updated = ctx.controller.loadProfiles()
        assertEquals(1, updated.size)
        assertEquals("新标签", updated[0].label)
        assertEquals("https://api2.example.com/v1", updated[0].baseUrl)
    }

    @Test
    fun `selectModel 已知与未知 id 都落盘 setAmooEnabled 开关落盘`() = runBlocking {
        val ctx = setup()
        ctx.state.value = AppUiState(
            modelChoices = listOf(
                ModelOption("openai:p1", "模型", "服务商", Channel.OPENAI, "", true, null),
            ),
        )
        ctx.controller.selectModel("openai:p1")
        waitUntil("selected known") { ctx.prefs.get(ModelSources.KEY_SELECTED, "") == "openai:p1" }
        ctx.state.value = ctx.state.value.copy(modelChoices = emptyList())
        ctx.controller.selectModel("bogus")
        waitUntil("unknown falls back") { ctx.prefs.get(ModelSources.KEY_SELECTED, "") == ModelSources.RULE_ID }
        ctx.controller.setAmooEnabled(true)
        waitUntil("amoo on") { ctx.prefs.get(ModelSources.KEY_AMOO, "") == "on" }
        ctx.controller.setAmooEnabled(false)
        waitUntil("amoo off") { ctx.prefs.get(ModelSources.KEY_AMOO, "") == "" }
    }

    @Test
    fun `realClient 与 readinessOf 各通道读数正确`() {
        val ctx = setup()
        val openai = AccessSnapshot(Channel.OPENAI, "https://api.example.com/v1", "m1", KeyReceipt.Absent, false, apiReady = true)
        assertNotNull(ctx.controller.clientFor(ChannelPlan.Classic(Channel.OPENAI), openai))
        assertEquals("0", System.getProperty("stragent.skip.semantic.review"))
        val local = AccessSnapshot(Channel.LOCAL, "", "local", KeyReceipt.Absent, false)
        assertNotNull(ctx.controller.realClient(Channel.LOCAL, local))
        assertEquals("1", System.getProperty("stragent.skip.semantic.review"))
        assertNotNull(ctx.controller.realClient(Channel.STUDIO, AccessSnapshot(Channel.STUDIO, "", "auto", KeyReceipt.Absent, false)))
        assertNotNull(ctx.controller.realClient(Channel.AMOO, AccessSnapshot(Channel.AMOO, "", "", KeyReceipt.Absent, false)))
        assertEquals("原样", ctx.controller.providerFailureText(ChannelPlan.Deterministic(null), openai, "原样"))
        val amoo = AccessSnapshot(Channel.AMOO, "", "", KeyReceipt.Absent, true)
        assertEquals("原样", ctx.controller.providerFailureText(ChannelPlan.Classic(Channel.AMOO), amoo, "原样"))
        assertEquals(
            ProviderFailureWording.message(configured = true, reason = "原因"),
            ctx.controller.providerFailureText(ChannelPlan.Classic(Channel.OPENAI), openai, "原因"),
        )
        assertFalse(ctx.controller.studioInProcessReady())
        val read = ctx.controller.readinessOf(openai)
        assertEquals(true, read.openAiReady)
        System.clearProperty("stragent.skip.semantic.review")
    }

    @Test
    fun `reloadSources 无档案也能给出规则档与本地模型标签`() = runBlocking {
        val ctx = setup()
        ctx.controller.reloadSources()
        val s = ctx.state.value
        assertEquals(ModelSources.RULE_ID, s.selectedModelId)
        assertTrue(s.modelChoices.any { it.id == ModelSources.RULE_ID })
        assertNull(s.accessChannel.ifBlank { null })
        assertEquals("", s.accessBase)
    }
}
