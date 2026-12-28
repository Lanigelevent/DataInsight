package zcx.datainsight.benchmark

import androidx.benchmark.macro.BaselineProfileMode
import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.StartupTimingMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * 步 5.5（2026-11-23）：冷启动基线。
 *
 * 口径：同一台模拟器、同一枚 debug/R8 包、同一份数据；`iterations = 5` 由 macrobenchmark
 * 自己跑完取中位数（它按次报告，取中位数写进 `perf-baseline-2026-11-18.md`）。
 * 这不是性能承诺，是趋势读数——模拟器绝对值不外推真机（口径同该文档 §1）。
 */
@RunWith(AndroidJUnit4::class)
class StartupBenchmark {

    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun coldStartup() = rule.measureRepeated(
        packageName = "zcx.datainsight",
        metrics = listOf(StartupTimingMetric()),
        iterations = 5,
        startupMode = StartupMode.COLD,
        /* API 36 模拟器上 profileinstaller 的基线安装会拒跑（设备 SDK 36 不在它支持表里，
         * 首跑 a-55-bench-adb-1.log 抓到）。趋势基线不依赖 profile 安装 ⇒ 用 None，如实记在读数旁。 */
        compilationMode = CompilationMode.None(),
        setupBlock = { pressHome() },
    ) {
        startActivityAndWait()
    }

    /** 正式 Baseline Profile 对照：要求安装 APK 自带 baseline.prof；设备/系统不支持时如实失败。 */
    @Test
    fun coldStartupWithBaselineProfile() = rule.measureRepeated(
        packageName = "zcx.datainsight",
        metrics = listOf(StartupTimingMetric()),
        iterations = 5,
        startupMode = StartupMode.COLD,
        compilationMode = CompilationMode.Partial(BaselineProfileMode.Require),
        setupBlock = { pressHome() },
    ) {
        startActivityAndWait()
    }
}