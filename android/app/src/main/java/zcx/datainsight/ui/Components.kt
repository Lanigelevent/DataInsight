package zcx.datainsight.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuItemColors
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.dp
import zcx.datainsight.ui.SectionUi
import zcx.datainsight.platform.ResultShape
import zcx.datainsight.platform.TableColumn

/** 状态语气：成功 / 提醒 / 出错 / 信息 / 中性。 */
enum class Tone { SUCCESS, WARNING, ERROR, INFO, NEUTRAL }

/** 卡片功能色：数据、模型、产出与系统层共用同一套低饱和语义。 */
enum class SectionTone { NEUTRAL, DATA, MODEL, OUTPUT, SYSTEM }

@Composable
fun sectionAccent(tone: SectionTone): Color {
    val scheme = MaterialTheme.colorScheme
    return when (tone) {
        SectionTone.DATA -> scheme.secondary
        SectionTone.MODEL -> scheme.primary
        SectionTone.OUTPUT -> scheme.tertiary
        SectionTone.SYSTEM -> scheme.onSurfaceVariant
        SectionTone.NEUTRAL -> scheme.primary
    }
}

/** 所有内容卡共用的渐层外壳：功能色只参与背景与描边，不改变正文对比色。 */
@Composable
fun TintedCard(
    tone: SectionTone,
    modifier: Modifier = Modifier,
    elevation: Dp = 2.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val accent = sectionAccent(tone)
    val surface = MaterialTheme.colorScheme.surface
    val shape = MaterialTheme.shapes.large
    val brush = remember(accent, surface) {
        Brush.verticalGradient(
            listOf(
                accent.copy(alpha = 0.12f),
                accent.copy(alpha = 0.035f),
                surface,
            ),
        )
    }
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = shape,
        colors = CardDefaults.cardColors(
            containerColor = Color.Transparent,
            contentColor = MaterialTheme.colorScheme.onSurface,
        ),
        elevation = CardDefaults.cardElevation(defaultElevation = elevation),
        border = androidx.compose.foundation.BorderStroke(1.dp, accent.copy(alpha = 0.22f)),
    ) {
        Box(Modifier.fillMaxWidth().background(brush, shape)) {
            Column(content = content)
        }
    }
}

/** 语气对应的前景色与底色（明暗都由色板给出，不硬编码）。 */
@Composable
fun toneColors(tone: Tone): Pair<Color, Color> {
    val extra = AppTheme.colors
    val scheme = MaterialTheme.colorScheme
    return when (tone) {
        Tone.SUCCESS -> extra.success to extra.successContainer
        Tone.WARNING -> extra.warning to extra.warningContainer
        Tone.ERROR -> scheme.error to scheme.errorContainer
        Tone.INFO -> extra.info to extra.infoContainer
        Tone.NEUTRAL -> scheme.onSurfaceVariant to scheme.surfaceVariant
    }
}

/** 状态胶囊：一点就点（可选）。 */
@Composable
fun StatusPill(
    text: String,
    tone: Tone,
    onClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
) {
    val (fg, bg) = toneColors(tone)
    val shape = RoundedCornerShape(999.dp)
    /* 语气不只靠颜色：色弱用户与黑白截图里，圆点/图标 + 文字仍然分得开三态。 */
    val content: @Composable () -> Unit = {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.heightIn(min = 24.dp).padding(horizontal = 10.dp, vertical = 4.dp),
        ) {
            if (icon != null) {
                Icon(icon, contentDescription = null, tint = fg, modifier = Modifier.size(14.dp))
            } else {
                Box(Modifier.size(7.dp).clip(CircleShape).background(fg))
            }
            Text(
                text = text,
                style = MaterialTheme.typography.labelSmall,
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
    if (onClick == null) {
        Box(modifier.background(bg, shape).border(1.dp, fg.copy(alpha = 0.12f), shape)) { content() }
    } else {
        TextButton(onClick = onClick, modifier = modifier.padding(0.dp)) {
            Box(modifier.background(bg, shape).border(1.dp, fg.copy(alpha = 0.12f), shape)) { content() }
        }
    }
}

/**
 * 通用卡片：标题 + 副标题 + 内容。
 *
 * `collapsible = true` 时卡头的**标题那一格与右侧那枚展开图标**是开关：点它就展开 / 收起，
 * 收起后只留标题、副标题与一句 `collapsedHint`（摘要），内容整块不组成节点。
 * 行本身**不**可点——批 BF 之前它是整行 `clickable`，于是 `trailing` 里的按钮被行的可点框盖住，
 * 走查时"想展开"的落点真重启了一次引擎（清单 B-3）。
 * 设置页那些"参考信息"卡用它——一句话就能看完的状态不必各占半屏，
 * 但要看细节时点一下就在那儿（不是删掉，是收进二级）。
 */
/** 卡片外壳的七件（S5-27：把八个入参收成一件；函数体内的名字逐条取回，排版代码未动）。 */
data class SectionUi(
    val title: String,
    val modifier: Modifier = Modifier,
    val subtitle: String? = null,
    val trailing: (@Composable () -> Unit)? = null,
    val collapsible: Boolean = false,
    val collapsedHint: String = "",
    val expandedByDefault: Boolean = true,
    val tone: SectionTone = SectionTone.NEUTRAL,
    /** 可选语义图标（Material Symbols；仅装饰，标题文本仍是读屏主信息）。 */
    val icon: ImageVector? = null,
)

@Composable
fun SectionCard(
    ui: SectionUi,
    content: @Composable () -> Unit,
) {
    val title = ui.title
    val modifier = ui.modifier
    val subtitle = ui.subtitle
    val trailing = ui.trailing
    val collapsible = ui.collapsible
    val collapsedHint = ui.collapsedHint
    val expandedByDefault = ui.expandedByDefault
    var open by rememberSaveable(title) { mutableStateOf(expandedByDefault) }
    val accent = sectionAccent(ui.tone)
    TintedCard(
        tone = ui.tone,
        modifier = modifier
            .fillMaxWidth()
            .animateContentSize(motionSpringOrSnap(AppTheme.motion)),
    ) {
        val sp = AppTheme.spacing
        Column(Modifier.padding(sp.card), verticalArrangement = Arrangement.spacedBy(sp.md)) {
            Row(
                /* 批 BF（真机 UI 走查 P0-① / 清单 B-3）：**行的可点区不许把 trailing 里的按钮盖进去**。
                 * 旧写法把 `.clickable { open = !open }` 挂在这条 `fillMaxWidth()` 的行上，而 `trailing`
                 * 是这条行的子节点——设置页那两枚按钮实测就叠在行框里：
                 *   行 [104,458][1096,614] ⊃ 「重启引擎」[424,458][672,614] ⊃ 「刷新」[685,458][1018,614]
                 *   （证据 `docs/evidence/ui-audit-2026-11-05/20-settings.xml`：同一 y 带、整行高重叠）。
                 * 后果不是"看起来怪"：走查时一次"想展开引擎"的落点 (600,536) 横坐标正落在按钮框内，
                 * 引擎被真重启了一次（pid 13320 → 29414）。
                 * 改法：开关只绑在**标题那一格**（`weight(1f)` 那一列）与右侧那枚展开图标（独立 IconButton）上，
                 * 行本身不再可点 ⇒ 可点区两两互不重叠，`trailing` 里那颗按钮也不会再被行"冒充"。
                 * 触摸下限仍有 48dp：IconButton 自带，标题那一格由 `heightIn(min = 48.dp)` 兜住。
                 *
                 * 批 U4（审美重构）：**副标题从标题列里搬到下一行、独占整宽**——原来它和 trailing 药丸挤在
                 * 同一行，长副标题被压成三行（设置页真机截图实抓）。标题行仍只放 title + trailing + 展开件。 */
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(sp.sm),
                ) {
                    if (ui.tone != SectionTone.NEUTRAL) {
                        Box(
                            Modifier
                                .width(4.dp)
                                .height(20.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(accent),
                        )
                    }
                    Column(
                        modifier = if (collapsible) {
                            Modifier.weight(1f).heightIn(min = 48.dp)
                                .clickable(onClickLabel = if (open) "收起$title" else "展开$title") { open = !open }
                        } else {
                            Modifier.weight(1f)
                        },
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(sp.sm),
                        ) {
                            if (ui.icon != null) {
                                Icon(
                                    imageVector = ui.icon,
                                    contentDescription = null,
                                    tint = accent,
                                    modifier = Modifier.size(20.dp),
                                )
                            }
                            Text(
                                title,
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
                trailing?.invoke()
                if (collapsible) {
                    IconButton(onClick = { open = !open }) {
                        Icon(
                            imageVector = if (open) AppIcons.ExpandLess else AppIcons.ExpandMore,
                            contentDescription = if (open) "收起$title" else "展开$title",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
            if (subtitle != null) {
                Text(
                    subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (!collapsible || open) {
                content()
            } else if (collapsedHint.isNotEmpty()) {
                // 收起态必须自己说清"里面有什么"，否则用户不知道该不该点开。
                Text(
                    collapsedHint,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** 卡面上的一枚菜单动作（收进「更多动作」里的那一条）。 */
data class CardAction(
    val text: String,
    val icon: ImageVector,
    val onClick: () -> Unit,
    val enabled: Boolean = true,
    val danger: Boolean = false,
)

/**
 * 卡上的「更多动作」菜单：把次要动作从"一排按钮"收成"一次点按"。
 *
 * 主路径（交给智能体）留在卡面上——那才是用户来这一页要做的事；
 * 导出 / 用单条能力 / 删除这类低频或危险动作收进这里，**每一项都仍是一指点到**
 * （D5-T-082 的教训：收进二级可以，收进二级后找不到不行）。
 */
@Composable
fun CardActionsMenu(label: String, actions: List<CardAction>, modifier: Modifier = Modifier) {
    var open by rememberSaveable(label) { mutableStateOf(false) }
    Box(modifier) {
        IconButton(onClick = { open = true }) {
            Icon(AppIcons.MoreVert, contentDescription = label)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for (action in actions) {
                DropdownMenuItem(
                    text = { Text(action.text) },
                    onClick = {
                        open = false
                        action.onClick()
                    },
                    enabled = action.enabled,
                    leadingIcon = { Icon(action.icon, contentDescription = null) },
                    colors = MenuItemColors(
                        // 删除这类动作要红着写；其余跟着正文色走（不借 MenuItemDefaults，
                        // 这个 material3 版本里它不在这个包路径下）。
                        textColor = if (action.danger) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.onSurface
                        },
                        leadingIconColor = if (action.danger) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        trailingIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                        disabledTextColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.38f),
                        disabledLeadingIconColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.38f),
                        disabledTrailingIconColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.38f),
                    ),
                )
            }
        }
    }
}

/**
 * 一行下拉选择器：左边标签、右边当前值，点整行弹出选项清单。
 *
 * 用它替代"一个维度一行标签 + 一行横滚 chip"：选项一个不少，竖向省掉一整行，
 * 而且当前值始终显示在行上（chip 那版要往右滑才看得见选中的那枚）。
 * 当前值写成「当前：X」——界面上说人话，回归判据也照这一行对账。
 */
/** 报告卡的两格附加语义（旧目标标记 + 出站脱敏命中数）：合并后参数不再膨胀。 */
data class ReportCardExtras(
    val redactionHits: Int = 0,
    val usesOldGoal: Boolean = false,
    val onShareText: ((String, String) -> Unit)? = null,
)

/** 一行下拉的静态描述：标签、当前值与选项，参数合并后仍保持单一调用形状。 */
data class DropdownSpec(val label: String, val current: String, val options: List<String>)

@Composable
fun DropdownPicker(
    spec: DropdownSpec,
    modifier: Modifier = Modifier,
    optionLabel: (String) -> String = { it },
    description: String? = null,
    onSelect: (String) -> Unit,
) {
    var open by rememberSaveable(spec.label) { mutableStateOf(false) }
    val shape = MaterialTheme.shapes.medium
    Box(modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
                    .clickable { open = true }
                    .heightIn(min = 48.dp)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        spec.label,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Text(
                        "当前：${optionLabel(spec.current)}",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Icon(
                    AppIcons.ArrowDropDown,
                    contentDescription = "展开${spec.label}的选项",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (!description.isNullOrBlank()) {
                Text(
                    description,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 4.dp),
                )
            }
        }
        /* 菜单自己要有下限宽与限高：原先它按最宽那一项收窄，长模型名被裁成半句；
         * 选项一多（列角色候选列、声明出来的设定档）又会顶出屏幕。限高之后每一项都读得全、
         * 也都点得到（DropdownMenu 内部自带滚动）。 */
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            modifier = Modifier.widthIn(min = 240.dp).heightIn(max = 320.dp),
        ) {
            for (value in spec.options) {
                DropdownMenuItem(
                    text = { Text(optionLabel(value), maxLines = 2, overflow = TextOverflow.Ellipsis) },
                    onClick = {
                        open = false
                        onSelect(value)
                    },
                    trailingIcon = {
                        if (value == spec.current) {
                            Icon(AppIcons.Check, contentDescription = "当前选中", tint = MaterialTheme.colorScheme.primary)
                        }
                    },
                )
            }
        }
    }
}

/** 键值清单：左键右值，值可换行。 */
@Composable
fun KeyValueList(entries: List<Pair<String, String>>, modifier: Modifier = Modifier) {
    val sp = AppTheme.spacing
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(sp.sm)) {
        for ((key, value) in entries) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(sp.md)) {
                Text(
                    key,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.widthIn(min = 88.dp, max = 132.dp),
                )
                Text(
                    value,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

/** 空态：图标或插画 + 一句人话 + 可选动作。 */
@Composable
fun EmptyState(
    icon: ImageVector,
    title: String,
    hint: String,
    modifier: Modifier = Modifier,
    illustration: AppDoodle? = null,
    action: (@Composable () -> Unit)? = null,
) {
    val sp = AppTheme.spacing
    val shape = MaterialTheme.shapes.extraLarge
    val accent = MaterialTheme.colorScheme.primary
    val surface = MaterialTheme.colorScheme.surface
    val brush = remember(accent, surface) {
        Brush.verticalGradient(listOf(accent.copy(alpha = 0.10f), surface))
    }
    Box(
        modifier
            .fillMaxWidth()
            .shadow(2.dp, shape)
            .clip(shape)
            .background(brush)
            .border(1.dp, accent.copy(alpha = 0.18f), shape)
            .padding(horizontal = sp.lg, vertical = if (illustration != null) sp.lg else sp.xl),
    ) {
        Column(
            Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(sp.sm),
        ) {
            if (illustration != null) {
                DoodleIllustration(
                    doodle = illustration,
                    modifier = Modifier.width(128.dp).height(96.dp),
                )
            } else {
                Box(
                    Modifier.size(56.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(26.dp))
                }
            }
            Text(
                title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.padding(top = sp.xs),
            )
            Text(
                hint,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                modifier = Modifier.widthIn(max = 320.dp),
            )
            if (action != null) {
                Box(Modifier.padding(top = sp.sm)) { action() }
            }
        }
    }
}

/** 出错横幅：错误必须看得见（不能只写在日志里）。 */
@Composable
fun ErrorBanner(message: String, modifier: Modifier = Modifier, onRetry: (() -> Unit)? = null) {
    val scheme = MaterialTheme.colorScheme
    Box(
        modifier
            .fillMaxWidth()
            .shadow(1.dp, MaterialTheme.shapes.medium)
            .background(scheme.errorContainer, MaterialTheme.shapes.medium)
            .border(1.dp, scheme.error.copy(alpha = 0.35f), MaterialTheme.shapes.medium)
            .padding(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(AppIcons.Warning, contentDescription = null, tint = scheme.error, modifier = Modifier.size(18.dp))
            Text(
                message,
                style = MaterialTheme.typography.bodySmall,
                color = scheme.onErrorContainer,
                modifier = Modifier.weight(1f),
            )
            if (onRetry != null) {
                TextButton(onClick = onRetry) { Text("重试") }
            }
        }
    }
}

/** 提示横幅（口径、说明这类长文本）。 */
@Composable
fun NoteBanner(text: String, modifier: Modifier = Modifier) {
    val extra = AppTheme.colors
    Box(
        modifier
            .fillMaxWidth()
            .shadow(1.dp, MaterialTheme.shapes.medium)
            .background(extra.infoContainer, MaterialTheme.shapes.medium)
            .border(1.dp, extra.info.copy(alpha = 0.18f), MaterialTheme.shapes.medium)
            .padding(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(AppIcons.Info, contentDescription = null, tint = extra.info, modifier = Modifier.size(16.dp).padding(top = 2.dp))
            Text(text, style = MaterialTheme.typography.bodySmall, color = extra.onInfoContainer, modifier = Modifier.weight(1f))
        }
    }
}

/** 等宽字体（方法名、编号这类要能对齐着看的东西）。 */
@Composable
fun MonoText(
    text: String,
    modifier: Modifier = Modifier,
    style: androidx.compose.ui.text.TextStyle = MaterialTheme.typography.bodySmall,
    color: Color = MaterialTheme.colorScheme.onSurface,
) {
    Text(text, modifier = modifier, style = style.copy(fontFamily = FontFamily.Monospace), color = color)
}

/**
 * 结果呈现：表 / 键值 / 文本，三种形状分别画（判据在 platform 层的 ResultShaper）。
 * 表以外的顶层键值一并给出——数据集编号、口径说明这些不能被表格挤掉。
 */
@Composable
fun ResultView(shape: ResultShape, modifier: Modifier = Modifier) {
    when (shape) {
        is ResultShape.Table -> TableView(shape, modifier)
        is ResultShape.Pairs -> KeyValueList(shape.entries, modifier)
        is ResultShape.Text -> Text(shape.text, modifier = modifier, style = MaterialTheme.typography.bodyMedium)
    }
}

/** 一张表：表头固定一行，行可横向滚动。 */
@Composable
fun TableView(table: ResultShape.Table, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (table.facts.isNotEmpty()) {
            KeyValueList(table.facts)
        }
        Column(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        ) {
            Row(
                Modifier
                    .background(MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.shapes.small)
                    .padding(horizontal = 10.dp, vertical = 8.dp),
            ) {
                for (column in table.columns) {
                    HeaderCell(column)
                }
            }
            table.rows.forEachIndexed { index, row ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .background(
                            if (index % 2 == 0) Color.Transparent else MaterialTheme.colorScheme.surfaceContainerLow,
                            MaterialTheme.shapes.extraSmall,
                        )
                        .padding(horizontal = 10.dp, vertical = 7.dp),
                ) {
                    row.forEachIndexed { cellIndex, cell ->
                        val numeric = table.columns.getOrNull(cellIndex)?.type == "number"
                        Text(
                            cell,
                            style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                            color = MaterialTheme.colorScheme.onSurface,
                            textAlign = if (numeric) TextAlign.End else TextAlign.Start,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.widthIn(min = 84.dp, max = 220.dp).padding(end = 14.dp),
                        )
                    }
                }
            }
        }
        if (table.expandedNote.isNotEmpty()) {
            Text(
                table.expandedNote,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun HeaderCell(column: TableColumn) {
    Column(Modifier.widthIn(min = 84.dp, max = 220.dp).padding(end = 14.dp)) {
        val numeric = column.type == "number"
        Text(
            column.name,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = if (numeric) TextAlign.End else TextAlign.Start,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        if (column.type != null) {
            Text(
                column.type,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** 统计小方块：一个数字 + 一句说明。 */
@Composable
fun StatTile(value: String, label: String, modifier: Modifier = Modifier, tone: SectionTone = SectionTone.NEUTRAL) {
    val sp = AppTheme.spacing
    val shape = MaterialTheme.shapes.medium
    val accent = sectionAccent(tone)
    val surface = MaterialTheme.colorScheme.surfaceContainerLow
    val brush = remember(accent, surface) {
        Brush.verticalGradient(listOf(accent.copy(alpha = 0.10f), surface))
    }
    Column(
        modifier
            .animateContentSize(motionSpringOrSnap(AppTheme.motion))
            .shadow(1.dp, shape)
            .clip(shape)
            .background(brush)
            .border(1.dp, accent.copy(alpha = 0.16f), shape)
            .padding(horizontal = sp.md, vertical = sp.md),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            value,
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            /* 200% 字体下长数字（如 83654）会超出窄瓦片：按可用宽度自动缩字号，不裁切。 */
            autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = 22.sp, stepSize = 1.sp),
        )
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            /* 200% 字体 / 320dp 窄屏下标签最多需三行，不能截断成省略号。 */
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** 搜索框（本地过滤用，不打引擎）。 */
@Composable
fun SearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier.fillMaxWidth(),
        placeholder = { Text(placeholder, style = MaterialTheme.typography.bodyMedium) },
        leadingIcon = { Icon(AppIcons.Search, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant) },
        singleLine = true,
        shape = MaterialTheme.shapes.medium,
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            focusedBorderColor = Color.Transparent,
            unfocusedBorderColor = Color.Transparent,
        ),
    )
}

/** iOS 式开关：绿色轨道、白色滑块，尺寸与触摸区域仍由 Material 控件保证。 */
@Composable
fun IosSwitch(
    checked: Boolean,
    onCheckedChange: ((Boolean) -> Unit)?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        modifier = modifier,
        enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedTrackColor = AppTheme.colors.success,
            checkedThumbColor = Color.White,
            checkedBorderColor = Color.Transparent,
            uncheckedTrackColor = MaterialTheme.colorScheme.surfaceContainerHighest,
            uncheckedThumbColor = Color.White,
            uncheckedBorderColor = Color.Transparent,
        ),
    )
}

/** 整行可切换，读屏只报一个开关用途；视觉开关本身不再重复吞点击。 */
@Composable
fun SwitchRow(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    title: String,
    summary: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onCheckedChange)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
            Text(summary, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        IosSwitch(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}

/** 一枚可选的小标签（枚举值单选）。 */
@Composable
fun ChoiceChip(label: String, selected: Boolean, onClick: () -> Unit) {
    FilterChip(
        selected = selected,
        onClick = onClick,
        label = { Text(label, style = MaterialTheme.typography.labelMedium) },
    )
}

/** 小标签（只读标记：类型、必填、通道……）。 */
@Composable
fun TagChip(text: String, tone: Tone = Tone.NEUTRAL, modifier: Modifier = Modifier) {
    val (fg, bg) = toneColors(tone)
    Box(modifier.background(bg, RoundedCornerShape(999.dp)).border(1.dp, fg.copy(alpha = 0.10f), RoundedCornerShape(999.dp))) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = fg,
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
        )
    }
}
