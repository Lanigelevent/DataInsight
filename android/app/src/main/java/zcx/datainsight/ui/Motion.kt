package zcx.datainsight.ui

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp

/**
 * 按压回弹：按下略缩、松开复位。只用 graphicsLayer 驱动，不触发重组也不改布局尺寸。
 * 与可点击/可选择组件共用同一个 [interactionSource]，触摸语义与无障碍行为保持不变。
 */
@Composable
fun Modifier.pressScale(
    interactionSource: MutableInteractionSource,
    pressedScale: Float = 0.96f,
): Modifier {
    val pressed by interactionSource.collectIsPressedAsState()
    val motion = AppTheme.motion
    val scale by animateFloatAsState(
        targetValue = if (pressed) pressedScale else 1f,
        animationSpec = tween(motion.fastMs, easing = FastOutSlowInEasing),
        label = "pressScale",
    )
    return this.graphicsLayer {
        scaleX = scale
        scaleY = scale
        transformOrigin = TransformOrigin.Center
    }
}

/**
 * 首帧渐显上浮：卡片/条目按 [delayIndex] 依次入场，营造层次感而不是整页硬切。
 * 动画收敛后透明度回到 1、位移回到 0，不改变任何布局测量与语义节点。
 */
@Composable
fun Reveal(
    delayIndex: Int = 0,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val motion = AppTheme.motion
    val reduced = motion.mediumMs == 0
    var shown by remember(reduced) { mutableStateOf(reduced) }
    LaunchedEffect(reduced) { if (!reduced) shown = true }
    val progress by animateFloatAsState(
        targetValue = if (shown) 1f else 0f,
        animationSpec = tween(
            durationMillis = motion.mediumMs,
            delayMillis = delayIndex * motion.staggerMs,
            easing = FastOutSlowInEasing,
        ),
        label = "reveal",
    )
    Box(
        modifier.graphicsLayer {
            alpha = progress
            translationY = (1f - progress) * 8.dp.toPx()
        },
    ) {
        content()
    }
}
