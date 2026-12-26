package zcx.datainsight.ui

import android.animation.ValueAnimator
import android.app.Activity
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.snap
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import zcx.datainsight.platform.ThemeMode

// iOS 式系统蓝：主操作、链接与选中态共用一色；辅助色只用于状态与图表。
private val Primary = Color(0xFF005BBB)
private val PrimaryDark = Color(0xFF66AFFF)
private val Secondary = Color(0xFF0A7D6C)
private val SecondaryDark = Color(0xFF5EEAD4)

private val LightScheme = lightColorScheme(
    primary = Primary,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE8F1FF),
    onPrimaryContainer = Color(0xFF123B73),
    secondary = Secondary,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFDDF5EF),
    onSecondaryContainer = Color(0xFF053B36),
    tertiary = Color(0xFFB45309),
    onTertiary = Color.White,
    tertiaryContainer = Color(0xFFFFF3D6),
    onTertiaryContainer = Color(0xFF6B3F00),
    background = Color(0xFFF3F6FA),
    onBackground = Color(0xFF17202E),
    surface = Color(0xFFFCFDFE),
    onSurface = Color(0xFF17202E),
    surfaceVariant = Color(0xFFE7EDF4),
    onSurfaceVariant = Color(0xFF5B6778),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF7F9FC),
    surfaceContainer = Color(0xFFEEF2F7),
    surfaceContainerHigh = Color(0xFFE7EDF4),
    surfaceContainerHighest = Color(0xFFDDE5EE),
    outline = Color(0xFFB8C4D2),
    outlineVariant = Color(0xFFDCE4ED),
    error = Color(0xFFDC2626),
    onError = Color.White,
    errorContainer = Color(0xFFFEE7E7),
    onErrorContainer = Color(0xFF8F1D1D),
    inverseSurface = Color(0xFF1E293B),
    inverseOnSurface = Color(0xFFF1F5F9),
    inversePrimary = Color(0xFF9CC5FF),
    surfaceTint = Primary,
    scrim = Color.Black,
    surfaceBright = Color(0xFFFFFFFF),
    surfaceDim = Color(0xFFDDE5EE),
    primaryFixed = Color(0xFFD6E9FF),
    primaryFixedDim = Color(0xFFA8CCFF),
    onPrimaryFixed = Color(0xFF001B3B),
    onPrimaryFixedVariant = Color(0xFF004785),
    secondaryFixed = Color(0xFFB9F0E6),
    secondaryFixedDim = Color(0xFF8ADACE),
    onSecondaryFixed = Color(0xFF00201C),
    onSecondaryFixedVariant = Color(0xFF005149),
    tertiaryFixed = Color(0xFFFFE2B8),
    tertiaryFixedDim = Color(0xFFFFC985),
    onTertiaryFixed = Color(0xFF2B1700),
    onTertiaryFixedVariant = Color(0xFF6B3F00),
)

private val DarkScheme = darkColorScheme(
    primary = PrimaryDark,
    onPrimary = Color(0xFF17163C),
    primaryContainer = Color(0xFF15324A),
    onPrimaryContainer = Color(0xFFD6E9FF),
    secondary = SecondaryDark,
    onSecondary = Color(0xFF053B36),
    secondaryContainer = Color(0xFF12403B),
    onSecondaryContainer = Color(0xFFB8F5E9),
    tertiary = Color(0xFFFBBF24),
    onTertiary = Color(0xFF3A2A0C),
    tertiaryContainer = Color(0xFF3A2A0C),
    onTertiaryContainer = Color(0xFFFDE68A),
    background = Color(0xFF0A0F16),
    onBackground = Color(0xFFF3F6FA),
    surface = Color(0xFF111925),
    onSurface = Color(0xFFF3F6FA),
    surfaceVariant = Color(0xFF1A2533),
    onSurfaceVariant = Color(0xFF93A1B3),
    surfaceContainerLowest = Color(0xFF080D13),
    surfaceContainerLow = Color(0xFF131C28),
    surfaceContainer = Color(0xFF1A2533),
    surfaceContainerHigh = Color(0xFF223040),
    surfaceContainerHighest = Color(0xFF2B3A4C),
    outline = Color(0xFF516176),
    outlineVariant = Color(0xFF293648),
    error = Color(0xFFF87171),
    onError = Color(0xFF2B0B0B),
    errorContainer = Color(0xFF3C1B1B),
    onErrorContainer = Color(0xFFFFD4D4),
    inverseSurface = Color(0xFFE6EBF2),
    inverseOnSurface = Color(0xFF17202A),
    inversePrimary = Color(0xFF005BBB),
    surfaceTint = PrimaryDark,
    scrim = Color.Black,
    surfaceBright = Color(0xFF2B3A4C),
    surfaceDim = Color(0xFF080D13),
    primaryFixed = Color(0xFFD6E9FF),
    primaryFixedDim = Color(0xFFA8CCFF),
    onPrimaryFixed = Color(0xFF001B3B),
    onPrimaryFixedVariant = Color(0xFF004785),
    secondaryFixed = Color(0xFFB9F0E6),
    secondaryFixedDim = Color(0xFF8ADACE),
    onSecondaryFixed = Color(0xFF00201C),
    onSecondaryFixedVariant = Color(0xFF005149),
    tertiaryFixed = Color(0xFFFFE2B8),
    tertiaryFixedDim = Color(0xFFFFC985),
    onTertiaryFixed = Color(0xFF2B1700),
    onTertiaryFixedVariant = Color(0xFF6B3F00),
)

private val AppTypography = Typography(
    displayLarge = TextStyle(
        fontFamily = FontFamily.Default,
        fontWeight = FontWeight.Bold,
        fontSize = 57.sp,
        lineHeight = 64.sp,
        letterSpacing = (-0.5).sp,
        fontFeatureSettings = "tnum",
    ),
    displayMedium = TextStyle(
        fontFamily = FontFamily.Default,
        fontWeight = FontWeight.Bold,
        fontSize = 45.sp,
        lineHeight = 52.sp,
        letterSpacing = (-0.4).sp,
        fontFeatureSettings = "tnum",
    ),
    displaySmall = TextStyle(
        fontFamily = FontFamily.Default,
        fontWeight = FontWeight.Bold,
        fontSize = 34.sp,
        lineHeight = 41.sp,
        letterSpacing = (-0.4).sp,
        fontFeatureSettings = "tnum",
    ),
    headlineLarge = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 32.sp, lineHeight = 38.sp, letterSpacing = (-0.3).sp),
    headlineMedium = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 28.sp,
        lineHeight = 34.sp,
        letterSpacing = (-0.3).sp,
        fontFeatureSettings = "tnum",
    ),
    headlineSmall = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 24.sp,
        lineHeight = 30.sp,
        letterSpacing = (-0.2).sp,
        fontFeatureSettings = "tnum",
    ),
    titleLarge = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 22.sp,
        lineHeight = 28.sp,
        letterSpacing = (-0.2).sp,
        fontFeatureSettings = "tnum",
    ),
    titleMedium = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 17.sp,
        lineHeight = 22.sp,
        letterSpacing = (-0.1).sp,
        fontFeatureSettings = "tnum",
    ),
    titleSmall = TextStyle(fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 20.sp),
    bodyLarge = TextStyle(fontWeight = FontWeight.Normal, fontSize = 17.sp, lineHeight = 24.sp, letterSpacing = (-0.1).sp),
    bodyMedium = TextStyle(fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 21.sp, fontFeatureSettings = "tnum"),
    bodySmall = TextStyle(fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 18.sp),
    labelLarge = TextStyle(fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontWeight = FontWeight.Medium, fontSize = 13.sp, lineHeight = 18.sp, fontFeatureSettings = "tnum"),
    labelSmall = TextStyle(
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.sp,
        fontFeatureSettings = "tnum",
    ),
)

private val AppShapes = Shapes(
    extraSmall = RoundedCornerShape(10.dp),
    small = RoundedCornerShape(14.dp),
    medium = RoundedCornerShape(18.dp),
    large = RoundedCornerShape(22.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

/** 系统关闭动画时的 M3 动效方案：所有规格直接 snap，保证 Material 组件也遵守减少动效。 */
private object ReducedMotionScheme : MotionScheme {
    override fun <T> defaultSpatialSpec(): FiniteAnimationSpec<T> = snap()
    override fun <T> fastSpatialSpec(): FiniteAnimationSpec<T> = snap()
    override fun <T> slowSpatialSpec(): FiniteAnimationSpec<T> = snap()
    override fun <T> defaultEffectsSpec(): FiniteAnimationSpec<T> = snap()
    override fun <T> fastEffectsSpec(): FiniteAnimationSpec<T> = snap()
    override fun <T> slowEffectsSpec(): FiniteAnimationSpec<T> = snap()
}

val LocalAppDarkTheme = staticCompositionLocalOf { false }

/**
 * 间距节奏：全站只用这一档 4dp 网格，不再各屏各写 10/12/14/16。
 *
 * 为什么收进主题：同一个"卡片内边距"在设置页写 16、在数据集页写 14、在报告卡写 12，
 * 用户看到的是"每页松紧不一样"，而代码里没有任何一处说得出该用哪一档。
 * 令牌化之后，改一处就全站一致（与色板同一口径：不在调用点硬编码）。
 */
@Immutable
data class AppSpacing(
    val xs: androidx.compose.ui.unit.Dp = 4.dp,
    val sm: androidx.compose.ui.unit.Dp = 8.dp,
    val md: androidx.compose.ui.unit.Dp = 12.dp,
    val lg: androidx.compose.ui.unit.Dp = 16.dp,
    val xl: androidx.compose.ui.unit.Dp = 20.dp,
    val xxl: androidx.compose.ui.unit.Dp = 24.dp,
    /** 卡片内边距：iOS 分组卡片常用 16dp，卡与卡之间再用间距拉开层次。 */
    val card: androidx.compose.ui.unit.Dp = 16.dp,
    /** 触摸下限：保留 Material 的 48dp 无障碍下限，视觉高度可以更紧凑。 */
    val touch: androidx.compose.ui.unit.Dp = 48.dp,
)

val LocalAppSpacing = staticCompositionLocalOf { AppSpacing() }

/** Material 色板之外的状态色（成功 / 提醒 / 信息 / 代码块），明暗各一套。 */
@Immutable
data class AppExtraColors(
    val success: Color,
    val successContainer: Color,
    val onSuccessContainer: Color,
    val warning: Color,
    val warningContainer: Color,
    val onWarningContainer: Color,
    val info: Color,
    val infoContainer: Color,
    val onInfoContainer: Color,
    val codeBackground: Color,
    val codeForeground: Color,
    /** OCR 预览里"待确认格"的浅色高亮底；原先硬编码在对话框里。 */
    val ocrUncertain: Color,
)

private val LightExtraColors = AppExtraColors(
    success = Color(0xFF067A57),
    successContainer = Color(0xFFE3F8EE),
    onSuccessContainer = Color(0xFF04543D),
    warning = Color(0xFF9A5B00),
    warningContainer = Color(0xFFFFF3D6),
    onWarningContainer = Color(0xFF6B3F00),
    info = Color(0xFF005BBB),
    infoContainer = Color(0xFFE3F0FF),
    onInfoContainer = Color(0xFF003D80),
    codeBackground = Color(0xFF1C1C1E),
    codeForeground = Color(0xFFF2F2F7),
    ocrUncertain = Color(0x33FFB300),
)

private val DarkExtraColors = AppExtraColors(
    success = Color(0xFF34D399),
    successContainer = Color(0xFF123B2A),
    onSuccessContainer = Color(0xFFA7F3D0),
    warning = Color(0xFFFBBF24),
    warningContainer = Color(0xFF3A2A0C),
    onWarningContainer = Color(0xFFFDE68A),
    info = Color(0xFF66AFFF),
    infoContainer = Color(0xFF15324A),
    onInfoContainer = Color(0xFFD6E9FF),
    codeBackground = Color(0xFF000000),
    codeForeground = Color(0xFFF2F2F7),
    ocrUncertain = Color(0x33FBBF24),
)

val LocalAppExtraColors = staticCompositionLocalOf { LightExtraColors }

/**
 * 图表分类色板：8 个色相，明暗各一套。
 *
 * 为什么不只用 primary：报告里一张条形图常常并排 5-8 个分类，单色时"哪根条对应哪个标签"
 * 只能靠位置数，色弱用户与黑白打印里更是完全分不开。这里给每个分类一个独立色相，
 * 且相邻色相之间同时拉开**明度**（深/浅交替），保证去色之后仍然可分。
 * 2026-12-26 视觉审计后替换为经过对比度/色盲模拟校核的 8 色色板：
 * 每个色对主题 surface 的对比度 ≥3:1（图形对象 WCAG AA），明暗两套在
 * protan/deutan/tritan 模拟下的最小 CIELAB 距离分别 ≥8 / ≥15（见 ChartPaletteAccessibilityTest）；
 * 目的不是装饰，而是保证色弱、黑白打印与深色模式下仍能与直接标签配合读懂分类。
 */
@Immutable
data class AppChartPalette(val hues: List<Color>)

private val LightChartPalette = AppChartPalette(
    listOf(
        Color(0xFF005BBB), // 品牌蓝
        Color(0xFF0E7490), // 青
        Color(0xFFB45309), // 琥珀
        Color(0xFF166534), // 森林绿
        Color(0xFFBE185D), // 品红
        Color(0xFF6D28D9), // 紫
        Color(0xFF1E293B), // 石墨灰
        Color(0xFFB91C1C), // 红
    ),
)

private val DarkChartPalette = AppChartPalette(
    listOf(
        Color(0xFF66AFFF), // 品牌蓝（暗色抬亮）
        Color(0xFFD6D3D1), // 浅石色（中性）
        Color(0xFFA855F7), // 紫
        Color(0xFFFB923C), // 橙
        Color(0xFF64748B), // 石板灰
        Color(0xFF4ADE80), // 绿
        Color(0xFFFACC15), // 黄
        Color(0xFFEF4444), // 红
    ),
)

val LocalAppChartPalette = staticCompositionLocalOf { LightChartPalette }

/**
 * 动效节奏：全站只从这一档取时长，避免各处各写 100/200/300ms 造成"有的页面硬、有的页面飘"。
 * fast＝按压/着色等即时反馈；medium＝卡片展开、页面切换；slow＝大区块入场；stagger＝列表依次入场的步进。
 */
@Immutable
data class AppMotion(
    val fastMs: Int = 140,
    val mediumMs: Int = 240,
    val slowMs: Int = 420,
    val staggerMs: Int = 45,
) {
    companion object {
        /** 系统关闭动画（Animator duration scale = 0 或省电模式）时使用的零时长令牌。 */
        val Reduced = AppMotion(fastMs = 0, mediumMs = 0, slowMs = 0, staggerMs = 0)
    }
}

/** 动效降级策略：只读系统开关；读取失败按可用处理，不因探测异常卡死界面。 */
internal object MotionPolicy {
    fun animatorsEnabled(): Boolean = runCatching { ValueAnimator.areAnimatorsEnabled() }.getOrDefault(true)

    fun motionFor(enabled: Boolean): AppMotion = if (enabled) AppMotion() else AppMotion.Reduced
}

val LocalAppMotion = staticCompositionLocalOf { AppMotion() }

/** 状态色 / 代码块 / 间距节奏的快捷入口。 */
object AppTheme {
    val colors: AppExtraColors
        @Composable get() = LocalAppExtraColors.current

    /** 全站间距节奏（4dp 网格）：组件与屏幕都从这里取，不在调用点各写一个数。 */
    val spacing: AppSpacing
        @Composable get() = LocalAppSpacing.current

    /** 图表分类色板（8 色相，明暗各一套）：多系列对比时每个分类一个独立色相。 */
    val chart: AppChartPalette
        @Composable get() = LocalAppChartPalette.current

    /** 动效时长令牌：按压/切换/入场共用一档，保持全站手感一致。 */
    val motion: AppMotion
        @Composable get() = LocalAppMotion.current
}

/** 跟随系统明暗（Compose 原生能力），也支持设置页固定的浅色/深色模式；启用 M3 Expressive 主题方案。 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DataInsightTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    content: @Composable () -> Unit,
) {
    val dark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }
    val motion = MotionPolicy.motionFor(MotionPolicy.animatorsEnabled())
    val windowSize = rememberAppWindowSize()
    val view = LocalView.current
    SideEffect {
        val window = (view.context as? Activity)?.window
        if (window != null) {
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }
    CompositionLocalProvider(
        LocalAppExtraColors provides if (dark) DarkExtraColors else LightExtraColors,
        LocalAppSpacing provides AppSpacing(),
        LocalAppChartPalette provides if (dark) DarkChartPalette else LightChartPalette,
        LocalAppMotion provides motion,
        LocalAppWindowSize provides windowSize,
        LocalAppDarkTheme provides dark,
    ) {
        MaterialExpressiveTheme(
            colorScheme = if (dark) DarkScheme else LightScheme,
            motionScheme = if (motion.mediumMs == 0) ReducedMotionScheme else MotionScheme.expressive(),
            shapes = AppShapes,
            typography = AppTypography,
            content = content,
        )
    }
}
