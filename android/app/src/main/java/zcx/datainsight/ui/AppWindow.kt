package zcx.datainsight.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.window.core.layout.WindowSizeClass
import kotlin.math.roundToInt

/**
 * 应用自适应断点：直接使用 AndroidX WindowSizeClass 的官方 compute 口径（600 / 840 / 1200dp），
 * 宽度来自 Compose 官方 `LocalWindowInfo.containerSize`，不再读 `LocalConfiguration.screenWidthDp`。
 * `material3-adaptive` 未进入离线依赖缓存，因此不新增依赖；宽度/高度断点以 window-core 为准。
 */
@Immutable
data class AppWindowSize(
    val widthDp: Int,
    val heightDp: Int,
    val sizeClass: WindowSizeClass,
) {
    val isCompactWidth: Boolean get() = widthDp < WindowSizeClass.WIDTH_DP_MEDIUM_LOWER_BOUND
    val isMediumWidth: Boolean get() = widthDp >= WindowSizeClass.WIDTH_DP_MEDIUM_LOWER_BOUND && widthDp < WindowSizeClass.WIDTH_DP_EXPANDED_LOWER_BOUND
    val isExpandedWidth: Boolean get() = widthDp >= WindowSizeClass.WIDTH_DP_EXPANDED_LOWER_BOUND
    /** 中宽屏及以上使用侧边导航栏（compact 仍用底部导航）。 */
    val useNavigationRail: Boolean get() = widthDp >= WindowSizeClass.WIDTH_DP_MEDIUM_LOWER_BOUND
    /** 840dp 及以上启用列表-详情双栏。 */
    val isTwoPaneWidth: Boolean get() = widthDp >= WindowSizeClass.WIDTH_DP_EXPANDED_LOWER_BOUND
    /** 矮屏（横屏/分屏）仍走紧凑列表布局。 */
    val isCompactHeight: Boolean get() = heightDp < 480
}

internal fun appWindowSizeOf(widthDp: Int, heightDp: Int): AppWindowSize {
    val w = widthDp.coerceAtLeast(0)
    val h = heightDp.coerceAtLeast(0)
    return AppWindowSize(w, h, WindowSizeClass.compute(w.toFloat(), h.toFloat()))
}

val LocalAppWindowSize = staticCompositionLocalOf { appWindowSizeOf(360, 800) }

@Composable
fun rememberAppWindowSize(): AppWindowSize {
    val density = LocalDensity.current
    val container = LocalWindowInfo.current.containerSize
    val widthDp = with(density) { container.width.toDp().value }.roundToInt()
    val heightDp = with(density) { container.height.toDp().value }.roundToInt()
    return remember(widthDp, heightDp) {
        if (widthDp <= 0 || heightDp <= 0) appWindowSizeOf(360, 800)
        else appWindowSizeOf(widthDp, heightDp)
    }
}
