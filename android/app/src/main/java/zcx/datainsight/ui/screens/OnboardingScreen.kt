@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package zcx.datainsight.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.ui.AppTheme
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.TintedCard

/**
 * 首次运行引导页（D5-T-199，从 dsh-go 的并行初始化引进）。
 *
 * 为什么要有它：DataInsight 原来直接进主界面——用户第一次打开看到的是一堆空白的
 * 数据集列表和能力目录，不知道这个 App 能做什么、引擎在哪、要不要等。引导页解决三件事：
 *   1. 说清这个 App 做什么（统一消费表格、文档、图片与文字；本机优先，远端需用户同意）
 *   2. 引擎初始化有可见进度（不是黑箱等白屏）
 *   3. 首次进入给一个「导入样例」的快捷入口（与主界面 EX-03 同一条动线）
 *
 * 三页结构：欢迎 → 初始化 → 准备就绪。用 `page` 状态机驱动，不引入导航库。
 */
@Composable
fun OnboardingScreen(
    localReady: Boolean,
    onComplete: () -> Unit,
    onImportSample: () -> Unit,
) {
    var page by remember { mutableIntStateOf(0) }
    val motion = AppTheme.motion

    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        AnimatedContent(
            targetState = page,
            transitionSpec = {
                if (motion.mediumMs == 0 || motion.fastMs == 0) {
                    EnterTransition.None togetherWith ExitTransition.None
                } else {
                    fadeIn(tween(motion.mediumMs)) togetherWith fadeOut(tween(motion.fastMs))
                }
            },
            label = "onboarding-page",
        ) { targetPage ->
            when (targetPage) {
                0 -> WelcomePage(onNext = { page = 1 })
                1 -> InitPage(
                    localReady = localReady,
                    onNext = { page = 2 },
                )
                2 -> ReadyPage(
                    onComplete = onComplete,
                    onImportSample = onImportSample,
                )
            }
        }

        Spacer(Modifier.height(24.dp))
        PageIndicator(current = page, total = 3)
    }
}

/** 第一页：欢迎——说清 App 做什么。 */
@Composable
private fun WelcomePage(onNext: () -> Unit) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Box(
            modifier = Modifier
                .size(72.dp)
                .background(MaterialTheme.colorScheme.primary, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                "数",
                style = MaterialTheme.typography.headlineMedium,
                color = MaterialTheme.colorScheme.onPrimary,
            )
        }
        Spacer(Modifier.height(12.dp))
        zcx.datainsight.ui.DoodleIllustration(
            doodle = zcx.datainsight.ui.AppDoodle.ReadingSide,
            modifier = Modifier.width(200.dp).height(150.dp),
        )
        Spacer(Modifier.height(12.dp))
        Text(
            "欢迎使用 DataInsight",
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(12.dp))
        Text(
            "导入表格、文档、图片或文字，智能体统一完成结构化统计、正文理解、异常扫描与趋势归因。默认本机处理；配置远端模型时，仅发送经你同意的材料。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
        Spacer(Modifier.height(32.dp))
        Button(
            onClick = onNext,
            modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
            shape = MaterialTheme.shapes.medium,
        ) {
            Text("开始")
        }
    }
}

/** 第二页：初始化——引擎启动进度可见。 */
@Composable
private fun InitPage(localReady: Boolean, onNext: () -> Unit) {
    /* 本机就绪时自动跳下一步（不让用户多点一次）；但给 600ms 最短停留，
     * 否则初始化秒完成的场景下这一页闪一下就过，用户看不清写的什么。 */
    LaunchedEffect(localReady) {
        if (localReady) {
            delay(600)
            onNext()
        }
    }

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.fillMaxWidth(),
    ) {
        if (localReady) {
            Box(
                modifier = Modifier
                    .size(56.dp)
                    .background(MaterialTheme.colorScheme.primaryContainer, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text("✓", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onPrimaryContainer)
            }
        } else {
            LoadingIndicator(modifier = Modifier.size(56.dp))
        }
        Spacer(Modifier.height(20.dp))
        Text(
            if (localReady) "本机已就绪" else "正在准备本机分析…",
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            if (localReady)
                "本机分析已就绪：默认用固定规则在本机生成报告，不出网；配置远端模型时，发送前会展示脱敏预览并征求你的同意。"
            else
                "正在读取 core 的能力声明并合成本机智能体档案，通常不到一秒。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(horizontal = 24.dp),
        )
    }
}

/** 第三页：准备就绪——给两条入口（进主界面 / 直接导样例）。 */
@Composable
private fun ReadyPage(onComplete: () -> Unit, onImportSample: () -> Unit) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            "准备就绪",
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(16.dp))
        Text(
            "你可以：",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(12.dp))

        TintedCard(
            tone = SectionTone.DATA,
            modifier = Modifier.fillMaxWidth().clickable(
                onClick = onImportSample,
                role = Role.Button,
                onClickLabel = "导入样例数据并立即体验",
            ),
            elevation = 1.dp,
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f)) {
                Text(
                    "导入样例数据，立即体验",
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.primary,
                    )
                Spacer(Modifier.height(4.dp))
                Text(
                    "一份门店月度销售样例表，导入后自动生成第一份分析报告。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                }
                Icon(
                    AppIcons.ChevronRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.outline,
                )
            }
        }

        Spacer(Modifier.height(12.dp))

        TintedCard(
            tone = SectionTone.NEUTRAL,
            modifier = Modifier.fillMaxWidth().clickable(
                onClick = onComplete,
                role = Role.Button,
                onClickLabel = "直接进入主界面",
            ),
            elevation = 1.dp,
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        "直接进入主界面",
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "导入数据、文档、图片或文字，开始自己的分析。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Icon(
                    AppIcons.ChevronRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.outline,
                )
            }
        }
    }
}

/** 页码指示器：当前页是一枚胶囊，其余是圆点——进度一眼可读，不靠数圆点大小。 */
@Composable
private fun PageIndicator(current: Int, total: Int) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(total) { index ->
            val active = index == current
            Box(
                modifier = Modifier
                    .height(8.dp)
                    .width(if (active) 24.dp else 8.dp)
                    .background(
                        if (active) MaterialTheme.colorScheme.primary
                        else MaterialTheme.colorScheme.outlineVariant,
                        if (active) RoundedCornerShape(999.dp) else CircleShape,
                    ),
            )
        }
    }
}
