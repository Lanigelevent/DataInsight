package zcx.datainsight.presentation.actions

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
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
import zcx.datainsight.platform.action.ActionApproval
import zcx.datainsight.platform.action.ActionEffectLedger
import zcx.datainsight.platform.action.ActionEffectState
import zcx.datainsight.platform.action.ActionExecutionStart
import zcx.datainsight.platform.action.ActionPreflight
import zcx.datainsight.platform.action.ActionPreflightDecision
import zcx.datainsight.platform.action.DataActionCommand
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.action.FileActionEffectStore
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.export.SanitizedReportDocument

/**
 * I-5 / I-7（2026-12-29）：ActionController 的模型动作回执走 IO 线程落账——
 * 成功收口 APPLIED、失败收口 NOT_APPLIED、证据不合法时可见报错并转 UNKNOWN。
 */
@RunWith(RobolectricTestRunner::class)
class ActionControllerModelActionTest {
    private class FakeActionHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        private val app: Application,
        override val actionExecutor: DataActionExecutor,
        private val secrets: List<String> = emptyList(),
    ) : ActionHost {
        override fun app(): Application = app
        override val sandbox: DatasetSandbox get() = error("不应调用")
        override val localServices: LocalServices get() = error("不应调用")
        override fun migrateOnce(): MigrationReport = error("不应调用")
        override suspend fun exportSecrets(): List<String> = secrets
        override var pendingShare: SanitizedReportDocument? = null
    }

    private class Ctx(
        val controller: ActionController,
        val ledger: ActionEffectLedger,
        val executor: DataActionExecutor,
        val state: MutableStateFlow<AppUiState>,
    )

    private fun setup(secrets: List<String> = emptyList()): Ctx {
        val dir = Files.createTempDirectory("di-action-test").toFile()
        val ledger = ActionEffectLedger(FileActionEffectStore(File(dir, "effects")))
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> ActionPreflightDecision.Approved })
        val state = MutableStateFlow(AppUiState())
        val host = FakeActionHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = ApplicationProvider.getApplicationContext(),
            actionExecutor = executor,
            secrets = secrets,
        )
        return Ctx(ActionController(host), ledger, executor, state)
    }

    private fun begin(executor: DataActionExecutor, invocationId: String): ActionExecutionStart.Approved {
        val command = DataActionCommand(
            invocationId = invocationId,
            verb = DataActionVerb.MODEL_CALL,
            target = DataActionTarget(DataActionTargetType.MODEL_ENDPOINT, "ds_$invocationId"),
            contentDigest = "a".repeat(64),
            requestedAt = 0L,
        )
        val start = executor.begin(command, ActionApproval("ap-$invocationId", 0L, Long.MAX_VALUE, true))
        return start as ActionExecutionStart.Approved
    }

    @Test
    fun `completeModelAction 把模型调用回执收口为 APPLIED`() = runBlocking {
        val ctx = setup()
        val start = begin(ctx.executor, "inv-complete")
        ctx.controller.completeModelAction(start, "b".repeat(64))
        assertEquals(ActionEffectState.APPLIED, ctx.ledger.get("inv-complete")?.state)
        assertNull(ctx.state.value.actionError)
    }

    @Test
    fun `failModelAction 把模型调用回执收口为 NOT_APPLIED`() = runBlocking {
        val ctx = setup()
        val start = begin(ctx.executor, "inv-fail")
        ctx.controller.failModelAction(start, IllegalStateException("BOOM"))
        assertEquals(ActionEffectState.NOT_APPLIED, ctx.ledger.get("inv-fail")?.state)
        assertNull(ctx.state.value.actionError)
    }

    @Test
    fun `回执证据不合法时可见报错 不冒充 APPLIED`() = runBlocking {
        val ctx = setup()
        val start = begin(ctx.executor, "inv-bad")
        ctx.controller.completeModelAction(start, "short-not-sha256")
        assertNotNull(ctx.state.value.actionError)
        assertEquals(ActionEffectState.UNKNOWN, ctx.ledger.get("inv-bad")?.state)
    }

    @Test
    fun `sanitizeOutgoing 传入本机密钥值 并把凭据与 PII 都替换`() = runBlocking {
        val secret = "sk-test-not-real-0123456789abcdef"
        val ctx = setup(listOf(secret))
        val doc = ctx.controller.sanitizeOutgoing(
            title = "标题 13800138000",
            markdown = "正文 key=$secret 手机 13800138000 邮箱 a.b@example.com",
            source = zcx.datainsight.platform.export.SanitizedSource.REPORT,
        )
        assertFalse(doc.markdown.contains(secret))
        assertFalse(doc.markdown.contains("13800138000"))
        assertFalse(doc.markdown.contains("a.b@example.com"))
        assertFalse(doc.title.contains("13800138000"))
        assertTrue("命中数应记录（实际 ${doc.summary.totalHits}）", doc.summary.totalHits >= 2)
    }
}
