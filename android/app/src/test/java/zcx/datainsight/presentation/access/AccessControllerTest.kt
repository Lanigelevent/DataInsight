package zcx.datainsight.presentation.access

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
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ChannelPlan
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.domain.model.KeyProfile
import zcx.datainsight.platform.domain.model.KeyStatus
import zcx.datainsight.platform.domain.repository.CredentialRepository
import zcx.datainsight.platform.domain.repository.KeyWriteOutcome
import zcx.datainsight.platform.domain.usecase.access.ModelAccessUseCase
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase

@RunWith(RobolectricTestRunner::class)
class AccessControllerTest {
    private class FakeCredentialRepository : CredentialRepository {
        var profiles: List<KeyProfile> = emptyList()
        private val keys = mutableMapOf<String, String>()
        override fun profiles(): List<KeyProfile> = profiles
        override fun saveProfile(profile: KeyProfile) { profiles = profiles + profile }
        override fun deleteProfile(profileId: String) { profiles = profiles.filterNot { it.id == profileId } }
        override fun status(profileId: String): KeyStatus =
            KeyStatus(if (keys.containsKey(profileId)) "已配置" else "未配置", keys.containsKey(profileId))
        override fun saveKey(profileId: String, key: String): KeyWriteOutcome {
            if (key.isBlank()) return KeyWriteOutcome.Rejected("Key 为空")
            keys[profileId] = key
            return KeyWriteOutcome.Saved("ab12")
        }
        override fun clearKey(profileId: String): Boolean = keys.remove(profileId) != null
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
    ) : AccessHost {
        override fun app(): Application = app
        override val modelChannelUseCase = ModelChannelUseCase()
    }

    private fun setup(): Triple<AccessController, MutableStateFlow<AppUiState>, FakeHost> {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-access-test").toFile()
        val state = MutableStateFlow(AppUiState())
        val prefs = FilePrefsStore(File(dir, "prefs"))
        val host = FakeHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            accessPrefs = prefs,
            modelAccessUseCase = ModelAccessUseCase(FakeCredentialRepository()),
            credentialSlots = ConcurrentHashMap(),
            localServices = LocalServices(dir),
            sandbox = DatasetSandbox(File(dir, "sandbox")),
        )
        return Triple(AccessController(host), state, host)
    }

    @Test
    fun `无档案时 loadProfiles 返回空 且 accessSnapshot 为确定性`() = runBlocking {
        val (controller, _, _) = setup()
        assertTrue(controller.loadProfiles().isEmpty())
        val snapshot = controller.accessSnapshot()
        assertNull(snapshot.chosen)
        assertTrue(snapshot.apiReady)
        assertEquals(KeyReceipt.Absent, snapshot.key)
    }

    @Test
    fun `确定性计划造占位客户端 失败文案原样保留`() {
        val (controller, _, _) = setup()
        val snapshot = AccessSnapshot(null, "", "", KeyReceipt.Absent, false)
        val client = controller.clientFor(ChannelPlan.Deterministic(null), snapshot)
        assertNotNull(client)
        assertEquals("原样", controller.providerFailureText(ChannelPlan.Deterministic(null), snapshot, "原样"))
    }

    @Test
    fun `保存非法地址被拒 不落盘`() = runBlocking {
        val (controller, state, _) = setup()
        controller.saveAccess("p1", "标签", "not-a-url", "m1")
        withTimeout(3000) { while (state.value.accessError == null) delay(10) }
        assertFalse(state.value.accessSaved)
        assertFalse(state.value.accessError.isNullOrBlank())
    }

    @Test
    fun `保存合法地址落盘并可读出`() = runBlocking {
        val (controller, state, host) = setup()
        controller.saveAccess("p1", "标签", "https://api.example.invalid/v1", "m1")
        withTimeout(3000) { while (!state.value.accessSaved) delay(10) }
        val profiles = controller.loadProfiles()
        assertEquals(listOf("p1"), profiles.map { it.id })
        assertEquals("https://api.example.invalid/v1", host.accessPrefs.get("access.base", ""))
    }

    @Test
    fun `AMOO 开关写 prefs 并回读到状态`() = runBlocking {
        val (controller, state, host) = setup()
        controller.setAmooEnabled(true)
        withTimeout(3000) { while (!state.value.amooEnabled) delay(10) }
        assertEquals("on", host.accessPrefs.get("access.amoo", ""))
    }

    @Test
    fun `ensureMigrated 第二次返回 alreadyDone`() {
        val (controller, _, _) = setup()
        val first = controller.ensureMigrated()
        val second = controller.ensureMigrated()
        assertFalse(first.alreadyDone)
        assertTrue(second.alreadyDone)
    }
}
