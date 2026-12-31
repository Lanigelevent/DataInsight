package zcx.datainsight.presentation.actions

import zcx.datainsight.copy

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.io.File
import java.nio.file.Files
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
import zcx.datainsight.platform.ExportFileResult
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.action.ActionApproval
import zcx.datainsight.platform.action.ActionEffectLedger
import zcx.datainsight.platform.action.ActionPreflight
import zcx.datainsight.platform.action.ActionPreflightDecision
import zcx.datainsight.platform.action.DataActionCommand
import zcx.datainsight.platform.action.DataActionExecutor
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.action.FileActionEffectStore
import zcx.datainsight.platform.dataset.DatasetMetrics
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.MigrationReport
import zcx.datainsight.platform.dataset.hasAnyFile
import zcx.datainsight.platform.export.SanitizedReportDocument

/** 1.2.30 M2-2：ActionController 数据动作执行/删除/构建/分享预览与模型动作入口分支。 */
@RunWith(RobolectricTestRunner::class)
class ActionControllerMoreTest {
    private class FakeHost(
        override val stateFlow: MutableStateFlow<AppUiState>,
        override val scope: CoroutineScope,
        private val app: Application,
        override val sandbox: DatasetSandbox,
        override val actionExecutor: DataActionExecutor,
        override val localServices: LocalServices,
        private val secrets: List<String> = emptyList(),
    ) : ActionHost {
        var secretsThrow: Throwable? = null
        override fun app(): Application = app
        override fun migrateOnce(): MigrationReport = MigrationReport(emptyList(), emptyList(), alreadyDone = true)
        override suspend fun exportSecrets(): List<String> {
            secretsThrow?.let { throw it }
            return secrets
        }
        override var pendingShare: SanitizedReportDocument? = null
    }

    private class Ctx(
        val controller: ActionController,
        val host: FakeHost,
        val state: MutableStateFlow<AppUiState>,
        val sandbox: DatasetSandbox,
        val executor: DataActionExecutor,
        val ledger: ActionEffectLedger,
    )

    private fun setup(secrets: List<String> = emptyList(), preflight: ActionPreflightDecision = ActionPreflightDecision.Approved): Ctx {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = Files.createTempDirectory("di-action-more").toFile().apply { mkdirs() }
        val ledger = ActionEffectLedger(FileActionEffectStore(File(dir, "effects")))
        val executor = DataActionExecutor(ledger, ActionPreflight { _, _, _ -> preflight })
        val state = MutableStateFlow(AppUiState())
        val sandbox = DatasetSandbox(File(dir, "sandbox"))
        val host = FakeHost(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            sandbox = sandbox,
            actionExecutor = executor,
            localServices = LocalServices(dir),
            secrets = secrets,
        )
        return Ctx(ActionController(host), host, state, sandbox, executor, ledger)
    }

    private suspend fun waitUntil(tag: String, cond: () -> Boolean) {
        withTimeout(5000) { while (!cond()) delay(10) }
    }

    @Test
    fun `executeImport 表格 正文 混合三档成功并拒绝坏输入`() = runBlocking {
        val ctx = setup()
        val csv = "名称,值\nA,1\nB,2"
        val table = ctx.controller.executeImport("销售.csv", csv, metrics = DatasetMetrics(tableCount = 1))
        assertTrue(table is ImportResult.Ok)
        val proseText = "第一段正文内容。\n\n第二段正文内容。"
        val prose = ctx.controller.executeImport("笔记", proseText, prose = true)
        assertTrue(prose is ImportResult.Ok)
        val mixed = ctx.controller.executeImportMixed("混合", csv, proseText, metrics = DatasetMetrics(tableCount = 1))
        assertTrue(mixed is ImportResult.Ok)
        val bad = ctx.controller.executeImport("坏表", "   ")
        assertTrue(bad is ImportResult.Rejected)
        assertEquals(3, ctx.sandbox.list().size)
    }

    @Test
    fun `executeDelete 删掉数据集 不存在时抛错`() = runBlocking {
        val ctx = setup()
        val ok = ctx.sandbox.import("销售.csv", "名称,值\nA,1", 1000L, metrics = DatasetMetrics(tableCount = 1)) as ImportResult.Ok
        assertTrue(ctx.controller.executeDelete(ok.entry.id))
        assertFalse(ctx.sandbox.hasAnyFile(ok.entry.id))
        val missing = runCatching { ctx.controller.executeDelete("ds_000000000001") }
        assertTrue(missing.isFailure)
        assertTrue(missing.exceptionOrNull()?.message.orEmpty().contains("没删掉"))
    }

    @Test
    fun `executeExportBuild 成功 失败回执 与异常抛出`() = runBlocking {
        val ctx = setup()
        val file = File(ctx.sandbox.store.paths.root.toFile(), "out.md").apply { writeText("x") }
        val export = ExportFileResult(
            format = "md", filename = "out.md", mime = "text/markdown", bytes = 1,
            file = file, title = "标题", digest = "d".repeat(64),
        )
        val ok = ctx.controller.executeExportBuild(DataActionTarget(DataActionTargetType.FILE, "out.md"), "a".repeat(64)) {
            export to null
        }
        assertEquals(export, ok.first)
        assertNull(ok.second)

        val failed = ctx.controller.executeExportBuild(DataActionTarget(DataActionTargetType.FILE, "out2.md"), "b".repeat(64)) {
            null to "构建失败"
        }
        assertNull(failed.first)
        assertEquals("构建失败", failed.second)

        val thrown = runCatching {
            ctx.controller.executeExportBuild(DataActionTarget(DataActionTargetType.FILE, "out3.md"), "c".repeat(64)) {
                error("渲染炸了")
            }
        }
        assertTrue(thrown.isFailure)

        val rejected = setup(preflight = ActionPreflightDecision.Denied(zcx.datainsight.platform.action.ActionFailureCode.PREFLIGHT_DENIED))
        val denied = rejected.controller.executeExportBuild(DataActionTarget(DataActionTargetType.FILE, "x"), "d".repeat(64)) {
            export to null
        }
        assertNull(denied.first)
        assertTrue(denied.second.orEmpty().contains("导出未执行"))
    }

    @Test
    fun `shareText 脱敏预览 确认 关闭 与失败路径`() = runBlocking {
        val ctx = setup(secrets = listOf("sk-secret-0123456789"))
        ctx.controller.shareText("标题 13800138000", "正文 key=sk-secret-0123456789 手机 13800138000")
        waitUntil("preview") { ctx.state.value.sharePreview != null }
        val preview = ctx.state.value.sharePreview!!
        assertFalse(preview.title.contains("13800138000"))
        assertFalse(preview.snippet.contains("sk-secret-0123456789"))
        assertFalse(ctx.state.value.sharePreparing)
        assertNotNull(ctx.host.pendingShare)
        ctx.controller.confirmSharePreview()
        assertNull(ctx.host.pendingShare)
        assertNull(ctx.state.value.sharePreview)
        delay(100)

        val ctx2 = setup()
        ctx2.controller.shareText("标题", "正文")
        waitUntil("preview2") { ctx2.state.value.sharePreview != null }
        ctx2.controller.dismissSharePreview()
        assertNull(ctx2.host.pendingShare)
        assertNull(ctx2.state.value.sharePreview)

        ctx2.state.value = ctx2.state.value.copy(sharePreparing = true)
        ctx2.controller.shareText("标题", "正文")
        delay(30)
        assertNull(ctx2.host.pendingShare)
        ctx2.state.value = AppUiState()
        ctx2.controller.shareText("预构建", "datainsight://share/abc")
        delay(100)
        assertNull(ctx2.host.pendingShare)
        assertNull(ctx2.state.value.sharePreview)

        val ctx3 = setup()
        ctx3.host.secretsThrow = IllegalStateException("秘密读不到")
        ctx3.controller.shareText("标题", "正文")
        waitUntil("share error") { !ctx3.state.value.sharePreparing && ctx3.state.value.actionError != null }
        assertTrue(ctx3.state.value.actionError.orEmpty().contains("秘密读不到"))
        assertNull(ctx3.host.pendingShare)
    }

    @Test
    fun `beginModelAction 正常与占用 缺失编号返回空`() = runBlocking {
        val ctx = setup()
        val ok = ctx.sandbox.import("销售.csv", "名称,值\nA,1", 1000L, metrics = DatasetMetrics(tableCount = 1)) as ImportResult.Ok
        assertNull(ctx.controller.beginModelAction("ds_000000000001"))
        val start = ctx.controller.beginModelAction(ok.entry.id)
        assertNotNull(start)
        val busy = ctx.controller.beginModelAction(ok.entry.id)
        assertNull(busy)
        assertNotNull(ctx.state.value.agentError)
        assertNotNull(start?.receipt?.invocationId)
    }

    @Test
    fun `verifyFollowupArchived 无会话返回空`() = runBlocking {
        val ctx = setup()
        assertNull(ctx.controller.verifyFollowupArchived(null, "答案"))
        assertNull(ctx.controller.verifyFollowupArchived("missing", "答案"))
    }

    @Test
    fun `恢复刷新动作账本与纯函数构造`() = runBlocking {
        val ctx = setup()
        ctx.controller.recoverActionEffects()
        waitUntil("recovered") { ctx.state.value.actionEffectsLoaded }
        assertTrue(ctx.state.value.actionError == null)
        ctx.state.value = ctx.state.value.copy(actionEffectsLoaded = false, actionEffects = emptyList())
        ctx.controller.refreshActionEffects()
        waitUntil("refreshed") { ctx.state.value.actionEffectsLoaded }
        assertTrue(ctx.state.value.actionEffects.isEmpty())

        val approval = ctx.controller.actionApproval()
        assertTrue(approval.userTriggered)
        assertTrue(approval.expiresAt > approval.approvedAt)
        val command = ctx.controller.actionCommand(
            DataActionVerb.EXPORT, DataActionTarget(DataActionTargetType.FILE, "x"), "digest",
        )
        assertEquals(DataActionVerb.EXPORT, command.verb)
        assertEquals("x", command.target.id)
        assertNotNull(ctx.controller.createActionExecutor())
        val deniedExec = ctx.controller.createActionExecutor()
        assertNotNull(deniedExec)
    }
}
