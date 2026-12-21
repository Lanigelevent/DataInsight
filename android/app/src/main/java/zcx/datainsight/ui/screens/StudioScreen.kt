package zcx.datainsight.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.StudioModel
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioSlots
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.studio.StudioProtocol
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

/**
 * 模型后端（Step Studio）登录与开关，一页说完三件事：
 *
 *   1) **现在是什么状态**——开没开、登录没登录、会话被 Studio 接受过没有；
 *   2) **怎么登录**——短信验证码是主通道，粘贴登录态是兜底通道（站点要图形验证码时用）；
 *   3) **用哪个模型**——站点清单能拉就拉，拉不到就用本地兜底清单并写明来源。
 *
 * 三条诚实（T-AGENT-4 / D3-D-041）：
 *   · cookie 由本地登录件写进应用私有目录，界面**不显示、不回传、不进日志**；
 *   · 短信登录的成功路径只能在真机上人工取证一次——「Studio 验证」写的是本地件
 *     当场实测的结果，`未验证` 既不等于成功也不等于失败；
 *   · 开关与登录态是两件事：开关开着但没登录，分析仍按不使用 AI 模型执行，
 *     这一页要把这句话直接说出来（报告卡还会再标注一次「已回落」）。
 */
/** Studio 页能做的事（8 件按族收一件）；体内逐条取值，接线字面量与判据零改。 */
data class StudioActions(
    val onRefresh: () -> Unit = {},
    val onSendCode: (String, String) -> Unit = { _, _ -> },
    val onLogin: (String, String, String) -> Unit = { _, _, _ -> },
    val onPasteSession: (String) -> Unit = {},
    val onLogout: () -> Unit = {},
    val onToggle: (Boolean) -> Unit = {},
    val onLoadModels: () -> Unit = {},
    val onSelectModel: (String) -> Unit = {},
)

/** 模型卡的读数面（五个只读事实一处给；动作另收 [StudioActions]）。 */
data class StudioModelView(
    val status: StudioStatus?,
    val models: StudioModels?,
    val loading: Boolean,
    val error: String?,
    val busy: Boolean,
)

@Composable
fun StudioScreen(
    state: AppUiState,
    actions: StudioActions = StudioActions(),
) {
    val onRefresh = actions.onRefresh
    val onSendCode = actions.onSendCode
    val onLogin = actions.onLogin
    val onPasteSession = actions.onPasteSession
    val onLogout = actions.onLogout
    val onToggle = actions.onToggle
    val onLoadModels = actions.onLoadModels
    val onSelectModel = actions.onSelectModel
    val status = state.studio
    val loggedIn = status?.ready == true
    var showLoginForms by remember(status?.ready) { mutableStateOf(false) }
    var confirmLogout by remember { mutableStateOf(false) }

    // 进页面拉一次实况；已在拉就不重复发。
    LaunchedEffect(Unit) { onRefresh() }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        /* 每一格都挂**常量身份**（StudioSlots）：页顶那两条横幅是条件格，发码成功会凭空插一格，
         * 裸 item 的位置身份随之集体后移，短信卡里 rememberSaveable 寄存的手机号就被丢掉——
         * 用户报的"点一下发送验证码，号码栏自己空了"正是这一形。身份稳定后，插格不再牵连别人。 */
        state.studioError?.let { message ->
            item(key = StudioSlots.ERROR_BANNER) { ErrorBanner(message = message) }
        }
        state.studioNotice?.let { message ->
            item(key = StudioSlots.NOTICE_BANNER) { NoteBanner(text = message) }
        }

        item(key = StudioSlots.STATUS_CARD) {
            StatusCard(
                status = status,
                loading = state.studioLoading,
                busy = state.studioBusy,
                actions = actions.copy(onLogout = { confirmLogout = true }),
            )
        }

        if (showLoginForms) {
            item(key = StudioSlots.SMS_LOGIN) {
                SmsLoginCard(
                    state = state,
                    onSendCode = onSendCode,
                    onLogin = onLogin,
                )
            }
            item(key = StudioSlots.PASTE_SESSION) {
                PasteSessionCard(
                    state = state,
                    onPaste = onPasteSession,
                )
            }
        } else if (loggedIn) {
            item(key = StudioSlots.SIGNED_IN) {
                SignedInCard(
                    status = status,
                    busy = state.studioBusy,
                    onSwitchAccount = { showLoginForms = true },
                )
            }
        } else {
            item(key = StudioSlots.LOGIN_ENTRY) {
                SectionCard(
                    SectionUi(
                        title = "登录 Step Studio",
                        tone = SectionTone.MODEL,
                        subtitle = "可选后端；登录后可选择是否用模型驱动分析",
                    ),
                ) {
                    Button(onClick = { showLoginForms = true }, modifier = Modifier.fillMaxWidth()) {
                        Text("登录 Step Studio")
                    }
                }
            }
        }

        item(key = StudioSlots.MODEL_CARD) {
            ModelCard(
                view = StudioModelView(
                    status = status,
                    models = state.studioModels,
                    loading = state.studioModelsLoading,
                    error = state.studioModelsError,
                    busy = state.studioBusy,
                ),
                actions = actions,
            )
        }

        item(key = StudioSlots.HONESTY) { HonestyCard() }
    }

    if (confirmLogout) {
        StudioLogoutDialog(
            onDismiss = { confirmLogout = false },
            onLogout = onLogout,
        )
    }
}

/** 退出登录确认（页级弹窗搬成一件；两句代价说明逐字未改）。 */
@Composable
private fun StudioLogoutDialog(onDismiss: () -> Unit, onLogout: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("退出 Step Studio 登录？") },
        text = {
            Text(
                "会话文件会从应用私有目录删除；模型后端的开关与模型选择保持不变。" +
                    "退出后分析仍可按不使用 AI 模型执行。",
            )
        },
        confirmButton = {
            TextButton(
                onClick = {
                    onDismiss()
                    onLogout()
                },
            ) { Text("退出登录") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消") }
        },
    )
}

// ------------------------------------------------------------- 状态与开关

/** 状态卡：开关 / 登录态 / 验证结论 / 模型，四个事实各自说清。 */
@Composable
private fun StatusCard(
    status: StudioStatus?,
    loading: Boolean,
    busy: Boolean,
    actions: StudioActions,
) {
    val tone = when {
        status == null -> Tone.NEUTRAL
        status.problem.isNotBlank() -> Tone.ERROR
        status.ready -> Tone.SUCCESS
        else -> Tone.WARNING
    }
    val label = when {
        status == null -> if (loading) "读取中" else "未知"
        status.problem.isNotBlank() -> "需处理"
        status.ready -> "已登录"
        else -> "未登录"
    }
    SectionCard(
        SectionUi(
        title = "Step Studio",
        tone = SectionTone.MODEL,
        subtitle = "可选后端：默认关；登录只把会话存在本机应用私有目录",
        trailing = { StatusPill(text = label, tone = tone) },
        ),
    ) {
        if (status == null) {
            StatusFacts(status = null, loading = loading)
        } else {
            StatusFacts(status = status, loading = loading)
            StatusToggleRow(status = status, busy = busy, onToggle = actions.onToggle)
            StatusActionsRow(
                status = status,
                busy = busy,
                onLogout = actions.onLogout,
            )
        }
    }
}

/** 状态卡的事实区：四个读数 + 保存时间 + 两条问题提示（null = 还没读到实况）。 */
@Composable
private fun StatusFacts(status: StudioStatus?, loading: Boolean) {
    if (status == null) {
        if (loading) {
            LinearProgressIndicator(Modifier.fillMaxWidth())
            Text(
                "正在读登录组件实况…",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            Text(
                "还没读到登录组件实况；进入本页会自动刷新状态，稍候或离开再进。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        return
    }
    KeyValueList(
        listOf(
            "开关" to if (status.enabled) "已开启（分析由模型驱动）" else "关（分析按不使用 AI 模型执行）",
            "登录态" to when {
                !status.canPersist -> "不可用：无法读取登录信息"
                status.ready -> "已登录 · 来源 ${status.sourceLabel}"
                else -> "未登录"
            },
            "Studio 验证" to status.verifiedLabel,
            "当前模型" to status.model.ifBlank { "—" },
        ),
    )
    if (status.savedAt > 0L) {
        MonoText(
            text = "登录保存于 ${formatTime(status.savedAt)}",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    if (status.problem.isNotBlank()) {
        ErrorBanner(message = "登录组件有配置问题：${status.problem}")
    }
    if (status.enabled && !status.ready) {
        NoteBanner(
            "开关已开、但还没有登录会话：这一轮分析仍按不使用 AI 模型执行，" +
                "报告卡会标注「已回落：未登录 Step Studio」。登录后立刻生效。",
        )
    }
}

/** 「用模型驱动分析」开关行。 */
@Composable
private fun StatusToggleRow(status: StudioStatus, busy: Boolean, onToggle: (Boolean) -> Unit) {
    SwitchRow(
        checked = status.enabled,
        onCheckedChange = onToggle,
        title = "用模型驱动分析",
        summary = if (status.enabled) "已开启：智能体由模型挑能力并写报告" else "关闭：智能体按预设顺序调用能力",
        enabled = !busy,
    )
}

/** 退出登录（刷新已改为进页自动，不再给手动按钮）。 */
@Composable
private fun StatusActionsRow(
    status: StudioStatus,
    busy: Boolean,
    onLogout: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (status.ready) {
            TextButton(onClick = onLogout, enabled = !busy) { Text("退出登录") }
        }
    }
}

// ------------------------------------------------------------- 短信登录

/** 手机号那一格（说明 + 输入）：从 99 行的登录卡里搬出，文案与键盘参数逐字未改。 */
@Composable
private fun SmsPhoneField(phone: String, onPhone: (String) -> Unit) {
    StepLabel(1, "手机号", "大陆号码直接填 11 位；其他地区按 00<区号>:<号码> 填")
    OutlinedTextField(
        value = phone,
        onValueChange = onPhone,
        modifier = Modifier.fillMaxWidth(),
        label = { Text("手机号") },
        placeholder = { Text("例如 13800138000", style = MaterialTheme.typography.bodyMedium) },
        leadingIcon = { Text("+86", style = MaterialTheme.typography.bodyMedium) },
        singleLine = true,
        shape = MaterialTheme.shapes.medium,
        textStyle = MaterialTheme.typography.bodyMedium,
        keyboardOptions = KeyboardOptions(
            keyboardType = KeyboardType.Phone,
            imeAction = ImeAction.Next,
        ),
    )
}

/** 登录按钮与验证码格式提示（从登录卡搬出；启用条件由调用方按同一判据算好）。 */
@Composable
private fun SmsSubmitBlock(loggingIn: Boolean, enabled: Boolean, invalidHint: Boolean, onLogin: () -> Unit) {
    Button(
        onClick = onLogin,
        modifier = Modifier.fillMaxWidth(),
        enabled = enabled,
    ) {
        Text(if (loggingIn) "正在登录并验证…" else "登录")
    }
    if (invalidHint) {
        Text(
            "验证码应为 4–6 位数字。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** 短信验证码登录：手机号 → 验证码（发送 / 倒计时）→ 登录。 */
@Composable
private fun SmsLoginCard(
    state: AppUiState,
    onSendCode: (String, String) -> Unit,
    onLogin: (String, String, String) -> Unit,
) {
    var phone by rememberSaveable { mutableStateOf("") }
    /* 验证码与手机号同一口径寄存：这一格会被列表回收（滚出视口）也会被条件横幅推位，
     * 用 remember 的话滚回来就空了，用户得重新收一条短信。 */
    var code by rememberSaveable { mutableStateOf("") }
    val cycode = "86"
    val focus = LocalFocusManager.current
    val busy = state.studioBusy
    val phoneOk = phone.trim().length >= 5
    val codeOk = Regex("^\\d{4,6}$").matches(code.trim())

    SectionCard(
        SectionUi(
        title = "登录 Step Studio",
        tone = SectionTone.MODEL,
        subtitle = "短信验证码是主通道；站点要求图形验证码时改用下方「粘贴登录态」",
        trailing = { TagChip(text = "主通道", tone = Tone.INFO) },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SmsPhoneField(phone = phone, onPhone = { phone = it })

            StepLabel(2, "验证码", if (state.studioSentTo.isNotBlank()) "已发送到 ${state.studioSentTo}" else "点「发送验证码」后填 4–6 位数字")
            if (state.studioSentTo.isNotBlank() && !state.studioSending) {
                NoteBanner(
                    "验证码已发到 ${state.studioSentTo}，填进下面这一格再点「登录」。" +
                        "上面的手机号会一直留着，不用重填；收不到短信就等倒计时结束再发一次，或改用下方「粘贴登录态」。",
                )
            }
            SmsCodeRow(
                state = state,
                phone = phone,
                code = code,
                onCode = { code = it },
                actions = SmsCodeActions(
                    onSend = {
                        focus.clearFocus()
                        onSendCode(phone.trim(), cycode)
                    },
                    onLogin = {
                        focus.clearFocus()
                        onLogin(phone.trim(), code.trim(), cycode)
                    },
                ),
            )

            SmsSubmitBlock(
                loggingIn = state.studioLoggingIn,
                enabled = phoneOk && codeOk && !busy,
                invalidHint = !codeOk && code.isNotEmpty(),
                onLogin = {
                    focus.clearFocus()
                    onLogin(phone.trim(), code.trim(), cycode)
                },
            )
        }
    }
}

/** 验证码输入行与「发送 / 重发」：倒计时与占用判定在件内取，短信卡只剩编排。 */
private data class SmsCodeActions(
    val onSend: () -> Unit,
    val onLogin: () -> Unit,
)

@Composable
private fun SmsCodeRow(
    state: AppUiState,
    phone: String,
    code: String,
    onCode: (String) -> Unit,
    actions: SmsCodeActions,
) {
    val focus = LocalFocusManager.current
    val cooldown = rememberCooldownSeconds(state.studioCooldownUntil)
    val busy = state.studioBusy
    val phoneOk = phone.trim().length >= 5
    val codeOk = StudioProtocol.CODE_PATTERN.matches(code.trim())
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        OutlinedTextField(
            value = code,
            onValueChange = { input -> onCode(input.filter { it.isDigit() }.take(6)) },
            modifier = Modifier.weight(1f),
            label = { Text("验证码") },
            placeholder = { Text("4–6 位数字", style = MaterialTheme.typography.bodyMedium) },
            singleLine = true,
            shape = MaterialTheme.shapes.medium,
            textStyle = MaterialTheme.typography.bodyMedium,
            keyboardOptions = KeyboardOptions(
                keyboardType = KeyboardType.NumberPassword,
                imeAction = ImeAction.Done,
            ),
            keyboardActions = KeyboardActions(
                onDone = {
                    focus.clearFocus()
                    if (phoneOk && codeOk && !busy) actions.onLogin()
                },
            ),
        )
        OutlinedButton(
            onClick = {
                focus.clearFocus()
                actions.onSend()
            },
            enabled = phoneOk && !busy && cooldown == 0L,
        ) {
            Text(
                when {
                    state.studioSending -> "发送中…"
                    cooldown > 0L -> "重新发送（${cooldown}s）"
                    else -> "发送验证码"
                },
            )
        }
    }
}

// ------------------------------------------------------------- 粘贴登录态

/** 兜底通道：把电脑浏览器里的整条 Cookie 交给本地登录件，先验证再落盘。 */
@Composable
private fun PasteSessionCard(
    state: AppUiState,
    onPaste: (String) -> Unit,
) {
    var cookie by remember { mutableStateOf("") }
    var expanded by rememberSaveable { mutableStateOf(false) }
    val focus = LocalFocusManager.current

    SectionCard(
        SectionUi(
        title = "粘贴登录态（兜底）",
        tone = SectionTone.MODEL,
        subtitle = "站点要图形验证码、或短信收不到时用；本地件会先验证再落盘",
        trailing = { TagChip(text = "备用通道", tone = Tone.NEUTRAL) },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                "在电脑浏览器登录 studio.stepx.com → 开发者工具 → Network → 任选一条同站请求 → " +
                    "复制请求头里的整条 Cookie（形如 name=value; name2=value2）。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (!expanded) {
                OutlinedButton(
                    onClick = { expanded = true },
                    enabled = !state.studioBusy,
                ) { Text("展开粘贴框") }
            } else {
                OutlinedTextField(
                    value = cookie,
                    onValueChange = { cookie = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Cookie") },
                    placeholder = { Text("name=value; name2=value2", style = MaterialTheme.typography.bodyMedium) },
                    minLines = 3,
                    maxLines = 6,
                    shape = MaterialTheme.shapes.medium,
                    textStyle = MaterialTheme.typography.bodySmall,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                    visualTransformation = PasswordVisualTransformation(),
                )
                Button(
                    onClick = {
                        focus.clearFocus()
                        onPaste(cookie.trim())
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = cookie.isNotBlank() && !state.studioBusy,
                ) {
                    Text(if (state.studioSaving) "正在验证并保存…" else "验证并保存登录态")
                }
                TextButton(onClick = { expanded = false; cookie = "" }, enabled = !state.studioBusy) {
                    Text("收起并清空")
                }
            }
            NoteBanner(
                "登录态只落在本机应用私有目录（0600 原子写），不写进日志、不出现在任何回执里。" +
                    "别把 cookie 发到聊天、工单或截图里。",
            )
        }
    }
}

// ------------------------------------------------------------- 已登录摘要

/** 已登录时的摘要卡：登录方式、验证结论、换号。
 *
 * 「退出登录」只留一处（上面实况卡那颗，与「刷新状态」并排）：这一张卡过去也放了一颗，
 * 于是同一屏上有两个同名动作、点哪个都弹同一个确认框——用户无法判断它们是不是同一件事
 * （真机 21:07 那一屏实抓）。摘要卡保留「换账号」，因为那是这张卡独有的动作。 */
@Composable
private fun SignedInCard(
    status: StudioStatus,
    busy: Boolean,
    onSwitchAccount: () -> Unit,
) {
    SectionCard(
        SectionUi(
        title = "已登录",
        tone = SectionTone.MODEL,
        subtitle = "会话保存在应用私有目录；界面不显示、不回传 cookie",
        trailing = {
            StatusPill(
                text = if (status.verifiedStudio == true) "已验证" else "未验证",
                tone = if (status.verifiedStudio == true) Tone.SUCCESS else Tone.WARNING,
            )
        },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            KeyValueList(
                listOf(
                    "登录方式" to status.sourceLabel,
                    "Studio 验证" to status.verifiedLabel,
                    "保存时刻" to formatTime(status.savedAt),
                ),
            )
            if (status.verifiedStudio == null) {
                NoteBanner(
                    "保存时 Studio 接口没回话，所以这枚登录态「未验证」——不是说它无效。" +
                        "分析时若提示模型不可用，重新登录或改用粘贴登录态即可。",
                )
            } else if (status.verifiedStudio == false) {
                ErrorBanner(
                    "Studio 接口拒绝过这枚会话（401）：可能已过期。请重新登录，或在电脑浏览器重新复制 cookie 粘贴。",
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onSwitchAccount, enabled = !busy) { Text("重新登录 / 换账号") }
            }
        }
    }
}

// ------------------------------------------------------------- 模型

/** 模型卡：当前模型 + 站点目录（拿不到就用兜底清单，来源写在脸上）。 */
@Composable
private fun ModelCard(view: StudioModelView, actions: StudioActions) {
    val status = view.status
    val models = view.models
    val loading = view.loading
    val error = view.error
    val busy = view.busy
    val onLoad = actions.onLoadModels
    val onSelect = actions.onSelectModel
    val enabled = status?.enabled == true
    // 关着的时候实况按「不适用」回报模型名（空串）：界面不能把空串演成 auto，
    // 也不能让用户以为「选了没生效」——所以关着时不给选，先把话说明白。
    val current = if (enabled) status?.model?.ifBlank { "auto" } ?: "auto" else ""
    val canSelect = enabled && !busy
    SectionCard(
        SectionUi(
        title = "模型",
        tone = SectionTone.MODEL,
        subtitle = "默认 auto（由站点决定）；也可以从站点目录里挑一个",
        trailing = { TagChip(text = current.ifBlank { "未启用" }, tone = if (enabled) Tone.INFO else Tone.NEUTRAL) },
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (!enabled) {
                NoteBanner("模型选择只在开关打开后生效：关着的时候模型名按「不适用」给空串。先打开上面的开关。")
            }
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onLoad,
                    enabled = !loading && !busy,
                ) { Text(if (loading) "正在拉取…" else "从站点加载模型清单") }
                Text(
                    "公开接口；拿不到就用内置兜底清单",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            error?.let { ErrorBanner(message = it) }
            if (models != null) {
                ModelListSection(models = models, current = current, canSelect = canSelect, onSelect = onSelect)
            } else {
                Text(
                    if (enabled) {
                        "还没拉取站点清单。当前用的「$current」来自应用私有配置；" +
                            "直接点上面的按钮就能看到站点给了哪些模型。"
                    } else {
                        "还没拉取站点清单。开启模型后端后，可以在这里选一个模型（或保持 auto）。"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

// ------------------------------------------------------------- 口径说明

/** 诚实边界：这张卡只写「本页做不到什么」，避免把未验证说成已取证。 */
@Composable
private fun HonestyCard() {
    SectionCard(
        SectionUi(
        title = "口径与边界",
        tone = SectionTone.SYSTEM,
        subtitle = "这一页哪些已经实测、哪一条还没走过",
        ),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                "· 短信登录的成功路径（真号码 + 真验证码 → 站点回执 → Studio 接口接受）与用它产出的" +
                    "真模型报告，都已在真机各取证一次（2026-10-27）；本页「Studio 验证」显示的就是本地件当场的实测结论。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "· 站点要求图形验证码时应用内不假装能过，改用「粘贴登录态」——那一条" +
                    "还没在真实站点上走过。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "· 会话文件由本地登录件写（0600、原子替换）；/health 与所有 Studio 回执都不含 cookie。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "· 关掉开关不会删除登录态；退出登录也不会改开关与模型——两件事分开操作。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

// ------------------------------------------------------------- 小件

/** 步骤标签：圆点序号 + 标题 + 一句提示（与智能体模块同一套视觉语言）。 */
@Composable
private fun StepLabel(index: Int, title: String, hint: String) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier
                .size(20.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.primary),
            contentAlignment = Alignment.Center,
        ) {
            Text("$index", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onPrimary)
        }
        Text(title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurface)
        Text(hint, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 冷却倒计时：每 0.5s 重算一次，到 0 就停（不发无用 tick）。 */
@Composable
private fun rememberCooldownSeconds(until: Long): Long {
    var remain by remember { mutableLongStateOf(remainingSeconds(until)) }
    LaunchedEffect(until) {
        remain = remainingSeconds(until)
        while (remain > 0L) {
            kotlinx.coroutines.delay(500)
            remain = remainingSeconds(until)
        }
    }
    return remain
}

private fun remainingSeconds(until: Long): Long {
    val left = until - System.currentTimeMillis()
    return if (left <= 0L) 0L else (left + 999) / 1000
}
