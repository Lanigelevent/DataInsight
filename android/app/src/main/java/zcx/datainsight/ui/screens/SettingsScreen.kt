@file:Suppress("TooManyFunctions")

package zcx.datainsight.ui.screens

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.ui.LocalAppWindowSize
import zcx.datainsight.AppUiState
import zcx.datainsight.BuildConfig
import zcx.datainsight.platform.InProcessCatalog
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.DiagnosticsReport
import zcx.datainsight.platform.StorageRows
import zcx.datainsight.platform.ThemeMode
import zcx.datainsight.platform.OcrImages
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.ModelChannels
import zcx.datainsight.platform.agent.ModelProvider
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ProviderBilling
import zcx.datainsight.platform.agent.ProviderCatalog
import zcx.datainsight.platform.agent.ProviderGroup
import zcx.datainsight.platform.agent.SourceWording
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.SwitchRow
import zcx.datainsight.ui.KeyValueList
import zcx.datainsight.ui.MonoText
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.SectionCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.SectionUi
import zcx.datainsight.ui.StatusPill
import zcx.datainsight.ui.TagChip
import zcx.datainsight.ui.Tone
import android.annotation.SuppressLint

/**
 * 设置页：存储、模型服务、诊断包与识别原图、
 * 引擎能力清单（只读）。
 * （这里**不写张数**——"现读五张卡"那句是第三次撞同一处的幻影计数：加卡的人改得动代码、
 *   改不动那句括号，于是注释长期说谎。名单以本文件里的 `title =` 为唯一出处。）
 * （批 CL 回正：原文还列着「权限体检」与「诊断」，两张卡已分别随批 CH 与批 CI 整卡下架。）
 *
 * 这一页回答的是"这台手机上的数据与设置现在是什么状态"——凡是实况数字都来自引擎的实时声明，
 * 界面不缓存、不复述、自己也不写死。
 *
 * 批 BN 第三、四刀（**D3-D-057 口径 2b**）把"运行诊断"与"模型用量台账"两处**读数**从这一页下架：
 * 少掉的只是"在设置页再念一遍"。留下的是两件必须由用户亲手做的事：
 *   1) 诊断包由本机**先脱敏后落盘**，界面只显示回执——不把"已经导出"说成"已经干净"；
 *   2) OCR 识别原图的留存要有一个"我现在就清掉"的入口（**D3-D-056** 第 5 条）。
 */
/** 设置页能做的事（13 件按族收一件）：接线只在 AppRoot 一处，页面不再背 13 个入参。 */
data class SettingsActions(
    val onExportDiagnostics: () -> Unit = {},
    val onDismissDiagnostics: () -> Unit = {},
    val onOpenStudio: () -> Unit = {},
    /** 清掉识别原图的留存（批 N）。 */
    val onClearOcrImages: () -> Unit = {},
    val onSaveAccess: (String, String, String, String) -> Unit = { _, _, _, _ -> },
    val onSaveModelKey: (String, String, (Boolean) -> Unit) -> Unit = { _, _, _ -> },
    val onClearModelKey: (String) -> Unit = {},
    val onTestModelAccess: (String, String, String, String) -> Unit = { _, _, _, _ -> },
    val onFetchModelList: (String, String, String) -> Unit = { _, _, _ -> },
    val onFetchOfficialModels: (String, String) -> Unit = { _, _ -> },
    val onDeleteKeyProfile: (String) -> Unit = {},
    val onEditKeyProfile: (String) -> Unit = {},
    val onSetAmooEnabled: (Boolean) -> Unit = {},
    val onRefreshLocalModel: () -> Unit = {},
    val onDownloadLocalModel: () -> Unit = {},
    val onSelectLocalModel: (String) -> Unit = {},
    /** 释放常驻的本机模型内存（5.2）。 */
    val onReleaseLocalModel: () -> Unit = {},
    val onOpenAccess: () -> Unit = {},
    /** P6.3：设置页唯一的模型入口——模型与接入二级页。 */
    val onOpenModels: () -> Unit = {},
    /** 外观模式（跟随系统/浅色/深色）。 */
    val onSetThemeMode: (ThemeMode) -> Unit = {},
    /** 模型用量统计页。 */
    val onOpenUsage: () -> Unit = {},
    /** 生成备份文本（第二个回调：成功内容/失败原因）。 */
    val onBuildBackup: (String, (String?, String?) -> Unit) -> Unit = { _, done -> done(null, "备份功能未接线") },
    /** 从备份文本恢复（报告历史 + 本机会话）。 */
    val onRestoreBackup: (String, String, (String?, String?) -> Unit) -> Unit = { _, _, done -> done(null, "恢复功能未接线") },
    /** 崩溃/核心指标 opt-in 开关（默认关闭）。 */
    val onSetTelemetryOptIn: (Boolean) -> Unit = {},
)

/** API Key 那一栏的六件动作（与 [SettingsActions] 同名同签名，便于原样转发）。 */
data class ApiKeyActions(
    val onSaveAccess: (String, String, String, String) -> Unit = { _, _, _, _ -> },
    val onSaveModelKey: (String, String, (Boolean) -> Unit) -> Unit = { _, _, _ -> },
    val onClearModelKey: (String) -> Unit = {},
    val onTestModelAccess: (String, String, String, String) -> Unit = { _, _, _, _ -> },
    val onFetchModelList: (String, String, String) -> Unit = { _, _, _ -> },
    val onFetchOfficialModels: (String, String) -> Unit = { _, _ -> },
    val onDeleteKeyProfile: (String) -> Unit = {},
    val onEditKeyProfile: (String) -> Unit = {},
)

@Composable
fun SettingsScreen(
    state: AppUiState,
    actions: SettingsActions = SettingsActions(),
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    telemetryOptIn: Boolean = false,
) {
    /* 13 个回调按"这一页能做的事"收成一件；四张卡各自只取自己要的那几件（批 S5-19 段搬件）。
     * 不写成一整行解构：规则对"单条解构条目 >5"另有一条，逐条取不会把一条债换成另一条。 */
    /* 批 CT-1-f：引擎运行面已退役，这一页的读数与动作全部由本机供给，
     * 不再有任何"等引擎就绪"的闸（2026-11-12 设备现场立案的那两颗禁用键从此永久可用）。 */
    /* V3 自适应：Expanded（≥840dp）拆成左右两栏（本机/外观/备份/通知 | 模型/遥测/诊断/能力），
     * 中窄屏仍保持单列 LazyColumn，原有滚动锚点与设备走查路径不变。 */
    if (LocalAppWindowSize.current.isExpandedWidth) {
        Row(Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                StorageCard(state)
                AppearanceCard(themeMode, actions)
                BackupCard(actions)
                NotificationPermissionCard()
            }
            VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                ModelsEntryCard(actions)
                TelemetryCard(telemetryOptIn, actions)
                DiagnosticsCard(state, actions)
                CapabilitiesCard(state)
            }
        }
        return
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item { ModelsEntryCard(actions) }
        item { StorageCard(state) }
        item { AppearanceCard(themeMode, actions) }
        item { BackupCard(actions) }
        item { NotificationPermissionCard() }
        item { TelemetryCard(telemetryOptIn, actions) }
        item { DiagnosticsCard(state, actions) }
        item { CapabilitiesCard(state) }

        /* 批 CI（D3-D-057 减法第二刀）：原来的「诊断」卡整张下架（客户端版本 / 能力分组 / 数据集 /
         * 最近一次执行 + 引擎重启说明）。它是 `D-156` 的载体，读数随卡片一起退休（台账同批标 retired）。 */
    }
}


@Composable
private fun AppearanceCard(themeMode: ThemeMode, actions: SettingsActions) {
    SectionCard(
        SectionUi(
            title = "外观",
            tone = SectionTone.SYSTEM,
            icon = AppIcons.Tune,
            subtitle = "选择浅色、深色或跟随系统；立即生效并记住",
        ),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (mode in ThemeMode.entries) {
                FilterChip(
                    selected = themeMode == mode,
                    onClick = { actions.onSetThemeMode(mode) },
                    label = { Text(mode.label) },
                    colors = FilterChipDefaults.filterChipColors(),
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun TelemetryCard(optIn: Boolean, actions: SettingsActions) {
    SectionCard(
        SectionUi(
            title = "崩溃与诊断上报",
            tone = SectionTone.SYSTEM,
            icon = AppIcons.Monitoring,
            subtitle = "默认关闭；开启后只把脱敏后的崩溃/核心事件排进本机队列，端点未配置前不联网",
        ),
    ) {
        SwitchRow(
            checked = optIn,
            onCheckedChange = actions.onSetTelemetryOptIn,
            title = "允许收集匿名崩溃与核心指标",
            summary = if (optIn) {
                "已开启：仅本机暂存脱敏事件；关闭会清空待发队列"
            } else {
                "默认关闭：不记录上报事件"
            },
        )
        Text(
            "事件只含事件类型、版本、SDK、耗时与脱敏后的异常栈；不含数据集、提示词、回答或凭据。" +
                "上报端点后续配置，关闭后不采集且立即清空待发队列。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun BackupCard(actions: SettingsActions) {
    var passphrase by remember { mutableStateOf("") }
    var notice by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    val onResult: (String?, String?) -> Unit = { message, err ->
        notice = message.orEmpty()
        error = err.orEmpty()
    }
    SectionCard(
        SectionUi(
            title = "备份与恢复",
            tone = SectionTone.DATA,
            icon = AppIcons.Backup,
            subtitle = "报告历史与本机会话；可选口令加密，不包含模型凭据",
        ),
    ) {
        OutlinedTextField(
            value = passphrase,
            onValueChange = { passphrase = it },
            label = { Text("备份口令（可选）") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            "留空导出明文备份；填写口令后加密导出，恢复时需要同一口令。导入只新增缺失项，不覆盖已有记录。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            BackupExportButton(actions, passphrase, onResult, Modifier.weight(1f))
            BackupRestoreButton(actions, passphrase, onResult, Modifier.weight(1f))
        }
        if (notice.isNotBlank()) {
            Text(
                notice,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        if (error.isNotBlank()) {
            Text(
                error,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
}

@Composable
private fun BackupExportButton(
    actions: SettingsActions,
    passphrase: String,
    onResult: (String?, String?) -> Unit,
    modifier: Modifier,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pendingText by remember { mutableStateOf<String?>(null) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        val text = pendingText
        pendingText = null
        if (uri != null && text != null) {
            scope.launch {
                val bytes = writeBackupFile(context, uri, text)
                if (bytes != null) onResult("备份已保存（$bytes 字节）", null)
                else onResult(null, "写入备份文件失败，请换一个保存位置重试")
            }
        } else if (uri != null) {
            // 选保存位置期间页面被重建时内存里的待写内容会丢，不能静默当成已保存。
            onResult(null, "页面已重建，备份内容已失效，请重新点导出")
        }
    }
    OutlinedButton(
        onClick = {
            onResult("", null)
            actions.onBuildBackup(passphrase) { content, err ->
                if (content != null && err == null) {
                    pendingText = content
                    launcher.launch("datainsight-backup-${backupStamp()}.json")
                } else {
                    onResult(null, err ?: "备份生成失败")
                }
            }
        },
        modifier = modifier,
    ) { Text("导出备份") }
}

@Composable
private fun BackupRestoreButton(
    actions: SettingsActions,
    passphrase: String,
    onResult: (String?, String?) -> Unit,
    modifier: Modifier,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            readBackupFile(context, uri).fold(
                onSuccess = { text ->
                    actions.onRestoreBackup(text, passphrase) { message, err ->
                        onResult(if (err == null) message ?: "备份已恢复" else null, err)
                    }
                },
                onFailure = { failure ->
                    val message = failure.message?.takeIf { it.startsWith("备份文件过大") } ?: "读取备份文件失败"
                    onResult(null, message)
                },
            )
        }
    }
    OutlinedButton(
        onClick = {
            onResult("", null)
            launcher.launch(arrayOf("application/json", "text/plain", "*/*"))
        },
        modifier = modifier,
    ) { Text("从备份恢复") }
}

private suspend fun writeBackupFile(context: Context, uri: Uri, text: String): Int? =
    withContext(Dispatchers.IO) {
        runCatching {
            val bytes = text.toByteArray(Charsets.UTF_8)
            context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                ?: error("无法打开输出文件")
            bytes.size
        }.getOrNull()
    }

private const val MaxBackupFileBytes = 64 * 1024 * 1024

private suspend fun readBackupFile(context: Context, uri: Uri): Result<String> =
    withContext(Dispatchers.IO) {
        runCatching {
            val input = context.contentResolver.openInputStream(uri) ?: error("无法读取备份文件")
            input.use { stream ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val read = stream.read(buffer)
                    if (read < 0) break
                    if (out.size() + read > MaxBackupFileBytes) error("备份文件过大（超过 64MB 上限）")
                    out.write(buffer, 0, read)
                }
                String(out.toByteArray(), Charsets.UTF_8)
            }
        }
    }

private fun backupStamp(): String = SimpleDateFormat("yyyyMMdd-HHmm", Locale.getDefault()).format(Date())

@Composable
private fun ModelsEntryCard(actions: SettingsActions) {
    SectionCard(
        SectionUi(
        title = "模型与接入",
        tone = SectionTone.MODEL,
        icon = AppIcons.AutoAwesome,
        subtitle = "服务商 API、Step Studio、AMOO 与本机模型统一在这一页；不配置也能先用固定规则出报告",
        ),
    ) {
        OutlinedButton(onClick = actions.onOpenModels, modifier = Modifier.fillMaxWidth()) {
            Text("打开模型与接入")
        }
        OutlinedButton(
            onClick = actions.onOpenUsage,
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        ) {
            Text("查看模型用量")
        }
    }
}

@Composable
private fun StorageCard(state: AppUiState) {
    /* 存储（D5 `T-398` 第二半）：数据权威在本机沙箱（批 CT-0a），份数与读不出的件数
     * 本机本来就数得出来。落盘开关与最近写盘错误**没有本机对应物**，那一格明写出处缺席，
     * 不折成「开」/「无」（把没观测过的东西装扮成确认值是 C-040 禁的）。 */
    SectionCard(
        SectionUi(
        title = "存储",
        tone = SectionTone.DATA,
        icon = AppIcons.Database,
        /* 副标题原来写「数据集只落在本机应用私有目录，不出设备」，而下面第一行就是
         * 「数据集落在本机私有目录 · 已用 N / M 份」——同一件事在一张卡里说了两遍。
         * 这里改成说这句话**不说的那一半**：换机会怎样。 */
        subtitle = "换机不会跟着走：数据、正文、报告与识别原图都只留在这台设备上",
        // 收起态也要把最要紧的那个数摆出来：用了几份、有几份读不出。
        collapsedHint = StorageRows.collapsedHint(state.sandboxUsed, state.sandboxCapacity, state.dataProblems.size),
        collapsible = true,
        expandedByDefault = state.dataProblems.isNotEmpty(),
        ),
    ) {
        KeyValueList(
            StorageRows.local(
                state.sandboxDir, state.sandboxUsed, state.sandboxCapacity, state.dataProblems.size,
            ),
        )
    }
}

/** targetSdk 33+ 的通知运行时权限（4.6）：报告完成通知在用户授予后才发得出去。
 *  只做"看状态 + 点一次请求"，不在进页时自动弹（系统对话框一进设置就拦人不是用户要的）。
 *  API < 33 不显示这张卡：那一档系统没有这个权限。 */
@Composable
private fun NotificationPermissionCard() {
    if (Build.VERSION.SDK_INT < 33) return
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var granted by remember { mutableStateOf(notificationPermissionGranted(context)) }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) granted = notificationPermissionGranted(context)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        granted = ok || notificationPermissionGranted(context)
    }
    SectionCard(
        SectionUi(
        title = "通知权限",
        tone = SectionTone.SYSTEM,
        icon = AppIcons.Notifications,
        subtitle = "报告完成时发一条本机通知；拒绝后系统会静默拦下",
        trailing = {
            StatusPill(
                text = if (granted) "已允许" else "未允许",
                tone = if (granted) Tone.SUCCESS else Tone.WARNING,
            )
        },
        ),
    ) {
        if (!granted) {
            Button(
                onClick = { launcher.launch(Manifest.permission.POST_NOTIFICATIONS) },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("允许报告完成通知") }
        }
        TextButton(
            onClick = {
                runCatching {
                    context.startActivity(notificationSettingsIntent(context))
                }
            },
            modifier = Modifier.fillMaxWidth(),
        ) { Text("打开系统通知设置") }
    }
}

@SuppressLint("InlinedApi")
private fun notificationPermissionGranted(context: Context): Boolean =
    context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

@Composable
internal fun ModelAccessCard(state: AppUiState, actions: SettingsActions) {
    /* Plutrol 式模型服务入口：这里只配置后端，不在设置页选择本轮模型。
     * Key 永不回填；模型名来自服务商默认值或实时 /models 回执。 */
    LaunchedEffect(Unit) { actions.onOpenAccess() }
    var openSource by rememberSaveable { mutableStateOf<String?>(null) }
    val summaries = mapOf(
        Channel.OPENAI to SourceWording.apiSummary(
            state.keyProfiles,
            state.modelChoices.count { it.ready && it.channel == Channel.OPENAI },
        ),
        Channel.STUDIO to SourceWording.studioSummary(state.studio),
        Channel.AMOO to SourceWording.amooSummary(state.amooInstalled, state.amooEnabled, state.accessibilityOn),
    )
    val usableModels = state.modelChoices.count { it.ready && it.channel != null }
    SectionCard(
        SectionUi(
        title = "模型接入",
        tone = SectionTone.MODEL,
        icon = AppIcons.SmartToy,
        subtitle = "配置 API 服务商、Step Studio、AMOO 或本机模型；分析页自动列出已就绪后端供选择",
        trailing = {
            StatusPill(
                text = if (usableModels > 0) "$usableModels 枚可用" else "还没配好",
                tone = if (usableModels > 0) Tone.SUCCESS else Tone.NEUTRAL,
            )
        },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (usableModels == 0) {
                NoteBanner(
                    "还没接入 AI 模型：不接入也能用固定规则出报告。要用 AI，复杂分析或长文推荐先选「服务商 API」填入 Key" +
                        "或登录 Step Studio；离线简略报告可下载本机模型，AMOO 为可选进阶。",
                )
            }
            ModelRouteNote(state)
            /* 三行来源概览常驻，细节收进二级（点开才占版面）。三行之间**不是互斥选择**：
             * 它们各自配置、彼此共存，所以这里没有"选中哪一条"的语义，只有"展开哪一份细节"。 */
            Channel.values().forEach { channel ->
                val open = openSource == channel.slug
                SourceRow(
                    title = ModelChannels.shortLabel(channel),
                    summary = summaries[channel].orEmpty(),
                    tone = channelTone(channel, state),
                    open = open,
                    onToggle = { openSource = if (open) null else channel.slug },
                )
                if (open) {
                    when (channel) {
                        Channel.OPENAI -> ApiKeyPanel(
                            state = state,
                            actions = ApiKeyActions(
                                onSaveAccess = actions.onSaveAccess,
                                onSaveModelKey = actions.onSaveModelKey,
                                onClearModelKey = actions.onClearModelKey,
                                onTestModelAccess = actions.onTestModelAccess,
                                onFetchModelList = actions.onFetchModelList,
                                onFetchOfficialModels = actions.onFetchOfficialModels,
                                onDeleteKeyProfile = actions.onDeleteKeyProfile,
                                onEditKeyProfile = actions.onEditKeyProfile,
                            ),
                        )
                        Channel.STUDIO -> StudioPanel(state = state, onOpenStudio = actions.onOpenStudio)
                        Channel.AMOO -> AmooPanel(state = state, onSetAmooEnabled = actions.onSetAmooEnabled)
                        Channel.LOCAL -> LocalModelPanel(state = state, actions = actions)
                    }
                }
            }
        }
    }
}

@Composable
private fun DiagnosticsCard(state: AppUiState, actions: SettingsActions) {
    /* 批 CC（D7 `T-UI-DESTRUCTIVE-1` ③）：清除识别原图从"一按就删光"改成两下才删。
     * 张数**在按下那一瞬间现数**（不在组合期读盘），`null` 就是"还没在确认"。 */
    val context = LocalContext.current
    var pendingClearImages by remember { mutableStateOf<Int?>(null) }
    /* 诊断包与识别原图（批 BN 第三、四刀起这张卡只剩两个动作）：
     * 「运行诊断」的读数区与「模型用量台账」那七行随产品收窄下架（**D3-D-057 口径 2b**）。
     * 留在屏上的必须是**用户摸得到才有意义**的两件事：把证据取出去（导出诊断包，
     * 先脱敏再落盘），把识别原图收回来（清除已存图片，D3-D-056 第 5 条的隐私控制）。 */
    SectionCard(
        SectionUi(
        title = "诊断包与识别原图",
        tone = SectionTone.SYSTEM,
        icon = AppIcons.Description,
        subtitle = "两份都只留在本机：诊断包先脱敏再落盘，识别原图可随时清除",
        ),
    ) {
        /* 批 U5：落位说明从按钮旁边挪到下一行——原来它被挤在按钮右侧只剩两行窄条。 */
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(
                onClick = actions.onExportDiagnostics,
                enabled = !state.diagnosing,
            ) {
                Text(if (state.diagnosing) "正在脱敏打包…" else "导出诊断包")
            }
        }
        Text(
            "保存在本机私有目录，最多保留 10 份",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            "运行日志自动记录启动、导入、模型调用、分析、取消与异常，随诊断包导出 runtime-log.jsonl；" +
                "不记录数据集正文、提示词或凭据。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        /* 原图留存的**删除入口**（D3-D-056 第 5 条）：留存只为"同一张图重跑 / 换列重试"，
         * 所以必须有一个"现在就清掉"的按钮，而不是只靠 12 张 / 24 小时那把自动剪刀。
         * 话术写清它只清我们自己那一份（files/ocr/ 下带 di-ocr- 前缀的），不碰别的文件。
         * 批 CC：这一处原来是**一按就删光**——比报告历史那处还轻，而它删的是用户拍下的原图。
         * 现在与其余三处走同一套确认形状（两下才删、取消一份没少），张数在按下那一瞬间现数。 */
        if (pendingClearImages == null) {
            OutlinedButton(
                onClick = { pendingClearImages = OcrImages.list(context).size },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("清除识别原图")
            }
        } else {
            Text(
                DestructiveWording.clearImages(pendingClearImages),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.error,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(onClick = {
                    pendingClearImages = null
                    actions.onClearOcrImages()
                }) { Text("确认清除") }
                TextButton(onClick = { pendingClearImages = null }) { Text("取消") }
            }
        }
        Text(
            "识别原图只留在这台设备，最多 12 张、每张最长 24 小时；确认后会一次清除，图片从不进入引擎与诊断包",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        state.diagnosticsError?.let { ErrorBanner(message = it) }
        DiagnosticsReceipt(state.diagnostics, onDismiss = actions.onDismissDiagnostics)

        // 白名单是"要不要把这份包转发出去"时才需要核对的一段话：
        // 收成一行入口，点开才占版面——常驻一整块提示会把真正要看的回执顶出屏。
        WhitelistToggle()
    }
}

@Composable
private fun CapabilitiesCard(state: AppUiState) {
    /* 本机能力清单（**D3-D-057 口径 2b** 里"可观测性收进设置页一个只读折叠区"那一格）。
     * 这张卡**只读**：不执行、不预置参数表单、不给任何入口。
     * 条数只来自真源：core 自己声明的能力面（`state.declaredCapabilities`，批 CT-1-e）。
     * 界面不自己攒清单、不复述旧值；文案全部住纯层 `InProcessCatalog`，这里只念——
     * 改措辞那天红要落在锚点表与台账上。 */
    val origin = state.catalogOrigin
    val declared = state.declaredCapabilities
    SectionCard(
        SectionUi(
        title = InProcessCatalog.title(origin),
        tone = SectionTone.SYSTEM,
        icon = AppIcons.AccountTree,
        subtitle = InProcessCatalog.subtitle(origin),
        collapsible = true,
        expandedByDefault = false,
        collapsedHint = InProcessCatalog.collapsedHint(origin, declared),
        ),
    ) {
        /* 念 core 自己声明的三格（id / kind / description）。不编中文名、不编落位与风险级——
         * 那三格这一路根本不声明（见 InProcessCatalog 的三条不许）。 */
        if (declared.isEmpty()) {
            Text(
                InProcessCatalog.emptyNote(origin),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            KeyValueList(declared.map { "${it.id}（${it.kind}）" to it.description })
            NoteBanner(InProcessCatalog.READ_ONLY_NOTE)
        }
    }
}


// ------------------------------------------------------- 统一模型入口的二级面板

/**
 * 一行来源概览：短名 + 一句现状 + 状态药丸 + 展开箭头。
 *
 * 它**不是**"选一条通道"的单选钮：三种来源共存，这一行只决定"展开哪一份细节"。
 * 可点区只绑在整行上，行内没有别的动作件，所以不存在"行的可点框盖住按钮"那一形（走查 B-3）。
 */
@Composable
private fun SourceRow(title: String, summary: String, tone: Tone, open: Boolean, onToggle: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .clickable(onClickLabel = if (open) "收起$title" else "展开$title", onClick = onToggle)
            .heightIn(min = 56.dp)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurface)
            Text(
                summary,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        StatusPill(text = if (tone == Tone.SUCCESS) "就绪" else "待配", tone = tone)
        Icon(
            imageVector = if (open) AppIcons.ExpandLess else AppIcons.ExpandMore,
            contentDescription = if (open) "收起$title" else "展开$title",
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/**
 * API Key 那一份细节：**可多把**。已存档案逐条列出（名字 / 模型 / 地址 / 尾号），
 * 下面那张表单编辑的是"当前选中的那一份"，新增则开一份空档案。
 *
 * 三条纪律与旧接入面一字不差：Key 栏永远空白起手、按钮名固定、模型名只吃实时回执。
 */
@Composable
private fun ApiKeyPanel(
    state: AppUiState,
    actions: ApiKeyActions,
) {
    var pendingDelete by remember { mutableStateOf<KeyProfile?>(null) }
    var pickerOpen by rememberSaveable { mutableStateOf(false) }
    var editorOpen by rememberSaveable { mutableStateOf(false) }

    /* 三级收纳（2026-12-07 真机反馈重做）：
     *   一级＝这张卡里只留"现在是谁 + 地址 + 已配置与否"和一颗入口；
     *   二级＝服务商清单（弹层，按云端 / 本机 / 自定义分组）；
     *   三级＝那一份的字段与 Key 动作（弹层）。
     * 旧版把 12 颗厂商按钮平铺在卡里、字段接在下面：一屏塞不下，点完还把编辑对象丢回默认值。 */
    AccessSummaryRow(state = state, onOpenPicker = { pickerOpen = true })
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    KeyProfilesSection(
        state = state,
        onAskDelete = { pendingDelete = it },
        onEdit = { id ->
            actions.onEditKeyProfile(id)
            editorOpen = true
        },
    )

    if (pickerOpen) {
        ProviderPickerDialog(
            state = state,
            onPick = { id ->
                pickerOpen = false
                actions.onEditKeyProfile(id)
                editorOpen = true
            },
            onDismiss = { pickerOpen = false },
        )
    }
    if (editorOpen) {
        ProviderEditorDialog(state = state, actions = actions, onDismiss = { editorOpen = false })
    }

    val target = pendingDelete
    if (target != null) {
        DeleteProfileDialog(
            target = target,
            onConfirm = {
                pendingDelete = null
                actions.onDeleteKeyProfile(target.id)
            },
            onDismiss = { pendingDelete = null },
        )
    }
}

/** 一级卡里那一行：现在的编辑对象是谁、地址是什么、Key 是否已配置，以及"选择服务商"入口。 */
@Composable
private fun AccessSummaryRow(state: AppUiState, onOpenPicker: () -> Unit) {
    val editing = state.keyProfiles.firstOrNull { it.id == state.editingProfileId }
    val provider = ProviderCatalog.of(state.editingProfileId)
    val title = when {
        editing != null -> KeyProfiles.labelOf(editing)
        provider != null -> "${provider.label}（未保存）"
        state.editingProfileId != ModelSources.DEFAULT_PROFILE_ID -> "自定义接入（未保存）"
        else -> "还没选过服务商"
    }
    // 空态不配地址副标题："自定义地址（下一层填）"只说给已挑中自定义、还没填地址的那一行
    val address = (editing?.baseUrl ?: provider?.baseUrl).orEmpty()
        .ifBlank { if (editing != null || provider != null) "自定义地址（下一层填）" else "" }
    val ready = if (provider?.requiresKey == false) editing != null else state.keyStates[state.editingProfileId]?.ready == true
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (address.isNotBlank()) {
                Text(
                    address,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (ready) StatusPill(text = "已配置", tone = Tone.SUCCESS)
        OutlinedButton(onClick = onOpenPicker) { Text("选择服务商") }
    }
}

/**
 * 服务商清单（二级）：先按 国内/国际/本机/自定义 分组，再按厂商聚合。
 * 同一厂商有多种接入（按量 / Plan）时先给厂商行，点开展开各自的接入方式——
 * 两者端点与 Key 不通用，不并成一行（参考 Plutrol 的厂商预设层级）。
 */
@Composable
private fun ProviderPickerDialog(state: AppUiState, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    var expandedVendor by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    val searching = query.trim().isNotEmpty()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("选择服务商") },
        text = {
            Column(
                Modifier.fillMaxWidth().heightIn(max = 520.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                ProviderSearchField(query = query, onChange = { query = it })
                if (searching) {
                    ProviderSearchResults(query = query, state = state, onPick = onPick)
                } else {
                    ProviderGroupedList(
                        state = state,
                        expandedVendor = expandedVendor,
                        onToggleVendor = { vendor ->
                            expandedVendor = if (expandedVendor == vendor) null else vendor
                        },
                        onPick = onPick,
                    )
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
    )
}

@Composable
private fun ProviderSearchField(query: String, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = query,
        onValueChange = onChange,
        label = { Text("搜索服务商") },
        singleLine = true,
        leadingIcon = { Icon(AppIcons.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
        trailingIcon = {
            if (query.isNotEmpty()) {
                IconButton(onClick = { onChange("") }) {
                    Icon(AppIcons.Close, contentDescription = "清空服务商搜索", modifier = Modifier.size(18.dp))
                }
            }
        },
        modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
    )
}

@Composable
private fun ProviderSearchResults(query: String, state: AppUiState, onPick: (String) -> Unit) {
    val matches = mutableListOf<ModelProvider>()
    ProviderCatalog.providers.forEach { provider ->
        if (providerMatchesQuery(provider, query)) matches += provider
    }
    if (matches.isEmpty()) {
        Text(
            "没有匹配的服务商；换个关键词，或清空搜索看全部。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(12.dp),
        )
        return
    }
    for (provider in matches) {
        ProviderPickRow(provider = provider, state = state, onPick = onPick, indent = false)
    }
}

@Composable
private fun ProviderGroupedList(
    state: AppUiState,
    expandedVendor: String?,
    onToggleVendor: (String) -> Unit,
    onPick: (String) -> Unit,
) {
    for (group in ProviderGroup.entries) {
        val vendors = ProviderCatalog.vendorsOf(group)
        if (vendors.isNotEmpty()) {
            ProviderGroupSection(
                group = group,
                vendors = vendors,
                state = state,
                expandedVendor = expandedVendor,
                onToggleVendor = onToggleVendor,
                onPick = onPick,
            )
        }
    }
}

@Composable
private fun ProviderGroupSection(
    group: ProviderGroup,
    vendors: List<Pair<String, List<ModelProvider>>>,
    state: AppUiState,
    expandedVendor: String?,
    onToggleVendor: (String) -> Unit,
    onPick: (String) -> Unit,
) {
    Text(
        group.label,
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(top = 8.dp, bottom = 2.dp),
    )
    for ((vendor, items) in vendors) {
        if (items.size == 1) {
            ProviderPickRow(provider = items[0], state = state, onPick = onPick, indent = false)
        } else {
            ProviderVendorRow(
                vendor = vendor,
                items = items,
                state = state,
                expanded = expandedVendor == vendor,
                onToggle = { onToggleVendor(vendor) },
                onPick = onPick,
            )
        }
    }
}

@Composable
private fun ProviderVendorRow(
    vendor: String,
    items: List<ModelProvider>,
    state: AppUiState,
    expanded: Boolean,
    onToggle: () -> Unit,
    onPick: (String) -> Unit,
) {
    val configuredCount = items.count { p -> state.keyProfiles.any { it.id == p.id } }
    TextButton(
        onClick = onToggle,
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
    ) {
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.Start) {
            Text(vendor, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                "${items.size} 种接入 · " + items.map { it.billing.short }.distinct().joinToString(" / ") +
                    if (configuredCount > 0) " · 已配 $configuredCount" else "",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(if (expanded) "收起" else "选择", style = MaterialTheme.typography.labelSmall)
    }
    if (expanded) {
        for (provider in items) {
            ProviderPickRow(provider = provider, state = state, onPick = onPick, indent = true)
        }
    }
}

/** 服务商搜索的纯判定：名称、厂商、id、默认模型、地址与说明都算命中。 */
internal fun providerMatchesQuery(provider: ModelProvider, query: String): Boolean {
    val q = query.trim().lowercase()
    if (q.isEmpty()) return true
    return listOf(
        provider.label,
        provider.vendor,
        provider.id,
        provider.defaultModel,
        provider.baseUrl,
        provider.note.orEmpty(),
    ).any { it.lowercase().contains(q) }
}

/** 一行接入：名称 + 计费徽标 + 默认地址 + 已配置状态；厂商行展开后的子行缩进。 */
@Composable
private fun ProviderPickRow(provider: ModelProvider, state: AppUiState, onPick: (String) -> Unit, indent: Boolean) {
    val configured = state.keyProfiles.firstOrNull { it.id == provider.id }
    val ready = state.keyStates[provider.id]?.ready == true
    TextButton(
        onClick = { if (provider.supported) onPick(provider.id) },
        enabled = provider.supported,
        modifier = Modifier.fillMaxWidth().padding(start = if (indent) 16.dp else 0.dp),
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
    ) {
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.Start) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    provider.label,
                    style = MaterialTheme.typography.bodyMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (provider.billing == ProviderBilling.PLAN) BillingPill(provider.billing)
            }
            Text(
                provider.baseUrl.ifBlank { "自定义地址" },
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            provider.note?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        when {
            !provider.supported -> StatusPill(text = "暂不支持", tone = Tone.NEUTRAL)
            configured != null -> StatusPill(
                text = if (ready) "已配置" else "已存",
                tone = if (ready) Tone.SUCCESS else Tone.NEUTRAL,
            )
            else -> Text("选择", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        }
    }
}

/** 计费徽标：Plan 与按量付费必须一眼分开（Plan 的 Key/端点不通用）。 */
@Composable
private fun BillingPill(billing: ProviderBilling) {
    Text(
        billing.short,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(MaterialTheme.colorScheme.primaryContainer)
            .padding(horizontal = 6.dp, vertical = 1.dp),
    )
}

@Composable
private fun KeyProfilesSection(
    state: AppUiState,
    onAskDelete: (KeyProfile) -> Unit,
    onEdit: (String) -> Unit,
) {
    val accessText = MaterialTheme.typography.bodySmall
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (state.keyProfiles.isEmpty()) {
            Text(
                "点「选择服务商」挑一家，会带出它的默认地址与模型名；也可以在下面「新增自定义接入」里自己填。" +
                    "保存后可以同时存好几份，互不覆盖。",
                style = accessText,
                color = muted,
            )
        } else {
            Text("已存 ${state.keyProfiles.size} 份接入档案", style = accessText, color = muted)
            for (profile in state.keyProfiles) {
                val keyState = state.keyStates[profile.id]
                val provider = ProviderCatalog.of(profile.id)
                val isEditing = profile.id == state.editingProfileId
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(
                            if (isEditing) MaterialTheme.colorScheme.primaryContainer
                            else MaterialTheme.colorScheme.surfaceContainerLow,
                        )
                        .clickable { onEdit(profile.id) }
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(
                                KeyProfiles.labelOf(profile),
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                /* 行里只放短状态：完整那句（"这条通道现在用不了…"）留在编辑弹层里，
                                 * 列表里念它会被折两行再截断成"…报…"，反而看不出能不能用。 */
                                "${profile.model.ifBlank { "模型名未填" }} · " +
                                    when {
                                        provider?.requiresKey == false -> "无需 Key"
                                        keyState?.ready == true -> keyState.status.ifBlank { "Key 已配置" }
                                        else -> "未配 Key"
                                    },
                                style = MaterialTheme.typography.labelSmall,
                                color = muted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        IconButton(onClick = { onEdit(profile.id) }) {
                            Icon(AppIcons.Edit, contentDescription = "编辑 ${KeyProfiles.labelOf(profile)}")
                        }
                        IconButton(onClick = { onAskDelete(profile) }) {
                            Icon(
                                AppIcons.Delete,
                                contentDescription = "删除 ${KeyProfiles.labelOf(profile)}",
                                tint = MaterialTheme.colorScheme.error,
                            )
                        }
                    }
                }
            }
        }
        OutlinedButton(onClick = { onEdit("") }, modifier = Modifier.fillMaxWidth()) {
            Icon(AppIcons.Add, contentDescription = null, modifier = Modifier.padding(end = 4.dp))
            Text("新增自定义接入")
        }
    }
}

@Composable
private fun DeleteProfileDialog(target: KeyProfile, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("删除这份接入档案？") },
        text = {
            Text(
                "「${KeyProfiles.labelOf(target)}」的地址、模型名与它那把 Key 会一起从本机删掉，不可恢复。" +
                    "别的档案不动；分析页若正选着它，会退回「不使用 AI 模型（按固定规则计算）」。",
            )
        },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text("确认删除", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}


/** Step Studio 那一份细节：登录态摘要 + 一个进入登录页的入口（登录动线长，不挤在这一张卡里）。 */
@Composable
private fun StudioPanel(state: AppUiState, onOpenStudio: () -> Unit) {
    val studio = state.studio
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        KeyValueList(
            listOf(
                "登录态" to when {
                    studio == null -> "登录状态读取中…"
                    !studio.canPersist -> "不可用：无法读取登录信息"
                    studio.ready -> "已登录 · 来源 ${studio.sourceLabel}"
                    else -> "未登录"
                },
                "Studio 验证" to (studio?.verifiedLabel ?: "—"),
                "当前模型" to (studio?.model?.ifBlank { "auto" } ?: "—"),
            ),
        )
        Text(
            "登录与开关都在那一页完成；登录态存在本机应用私有目录，界面与诊断包都不含 cookie。" +
                "登录好之后，分析页「选模型」里就会出现 Studio 的模型，与你的 API Key 并列可选。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Button(onClick = onOpenStudio, modifier = Modifier.fillMaxWidth()) {
            Text(if (studio?.ready == true) "管理登录与模型" else "登录 Step Studio")
        }
    }
}

@Composable
private fun AmooPanel(state: AppUiState, onSetAmooEnabled: (Boolean) -> Unit) {
    val context = LocalContext.current
    var launchError by remember { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        KeyValueList(
            listOf(
                "这台手机装了 AMOO 吗" to if (state.amooInstalled) "已安装" else "没有安装（可选；驱动会停在打开目标应用）",
                "本应用的无障碍服务" to if (state.accessibilityOn) "已开启" else "没开启",
                "实验功能开关" to if (BuildConfig.AMOO_BRIDGE_ENABLED) "已启用（实验）" else "未启用：本版不驱动屏幕",
            ),
        )
        SwitchRow(
            checked = state.amooEnabled,
            onCheckedChange = onSetAmooEnabled,
            title = "启用 AMOO 这一路",
            summary = "AMOO 的通道是屏幕，不占模型目录；它靠本应用的无障碍服务读屏，所以那一件必须先开。",
        )
        if (!state.accessibilityOn) {
            NoteBanner(
                "无障碍服务还没开：AMOO 这一路即使打开开关也不会被选中。点下面那颗去系统设置里开启「DataInsight」那一项。",
            )
            OutlinedButton(
                onClick = {
                    launchError = null
                    runCatching { context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                        .onFailure { launchError = "打不开系统无障碍设置：${it.message ?: it.javaClass.simpleName}" }
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("去开启无障碍服务") }
        }
        launchError?.let { ErrorBanner(message = it) }
        Text(
            "开关与 API Key、Studio 登录互不影响：三者可以同时配好，这一轮用谁在分析页选。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/* S5-19 二刀：第一刀把设置页分卡之后，三个新函数各自顶到阈值（DiagnosticsCard 91、
 * ModelChannelCard 80、ModelAccessCard 复杂度 19）。下面四件只搬不改：话术、顺序、状态都随件。 */
internal fun channelTone(channel: Channel, state: AppUiState): Tone = when (channel) {
    Channel.OPENAI -> if (state.keyStates.any { it.value.ready }) Tone.SUCCESS else Tone.NEUTRAL
    Channel.STUDIO -> if (state.studio?.let { it.ready && it.enabled } == true) Tone.SUCCESS else Tone.WARNING
    Channel.AMOO -> when {
        !state.amooInstalled -> Tone.NEUTRAL
        state.amooEnabled && state.accessibilityOn -> Tone.SUCCESS
        else -> Tone.WARNING
    }
    Channel.LOCAL -> if (state.localModelReady) Tone.SUCCESS else Tone.NEUTRAL
}

@Composable
private fun DiagnosticsReceipt(report: DiagnosticsReport?, onDismiss: () -> Unit) {
    if (report == null) return
    KeyValueList(
        listOf(
            "包名" to report.name.ifBlank { report.file.ifBlank { "—" } },
            "体积" to report.sizeLabel,
            "条目" to "${report.entries} 项",
            "脱敏" to if (report.redacted) {
                "已先脱敏后落盘 · 抹掉 ${report.secretsRedacted} 条凭据"
            } else {
                "未标注已脱敏（不要转发这份包）"
            },
            "旧包清理" to if (report.pruned > 0) "删了 ${report.pruned} 份旧的" else "未触发上限",
        ),
    )
    for (note in report.notes) {
        Text(
            "· $note",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    TextButton(onClick = onDismiss) { Text("收起回执") }
}

@Composable
private fun WhitelistToggle() {
    var whitelistOpen by remember { mutableStateOf(false) }
    TextButton(
        onClick = { whitelistOpen = !whitelistOpen },
        contentPadding = PaddingValues(0.dp),
    ) {
        Icon(
            imageVector = if (whitelistOpen) AppIcons.ExpandLess else AppIcons.ExpandMore,
            contentDescription = null,
            modifier = Modifier.padding(end = 4.dp),
        )
        Text(if (whitelistOpen) "收起诊断包白名单" else "诊断包里到底有什么（白名单）")
    }
    if (whitelistOpen) {
        NoteBanner(
            "白名单：README、manifest、本机接入配置（不含凭据）、本应用进程的 logcat 尾、持久化运行日志。" +
                "会话文件、宿主令牌、数据集明文永不入包——它们只作为脱敏输入。",
        )
    }
}
