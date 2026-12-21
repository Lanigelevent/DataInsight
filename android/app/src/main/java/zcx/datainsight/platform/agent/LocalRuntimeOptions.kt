package zcx.datainsight.platform.agent

import java.io.File

/**
 * 本机模型的运行时选项（交给 MNN `set_config`；**必须在 load 之前**生效，所以换选项会重建句柄）。
 *
 * 为什么做成"文件可覆盖"而不是写死在代码里：这些键（use_mmap / reuse_kv / prompt_cache /
 * dynamic_option / thread_num / async）每一项都要在真机上 A/B 过才能定默认值——写死的话
 * 每换一组就要重编一次 APK，读数也没法在同一份产物上复现。文件在场就用文件，不在场用 [DEFAULT_JSON]。
 *
 * 注意：`backend_type` / `precision` / `memory` 的取值由模型自带 config.json 决定，这里不重复钉；
 * 这里只放"模型配置里没有、但 MNN 认"的那些键。
 */
internal object LocalRuntimeOptions {
    const val FILE_NAME = "local-runtime.json"

    /** 覆盖文件：`files/agent/local-runtime.json`（测试台/排障时用，正式用户不需要）。 */
    fun fileFor(filesDir: File): File = File(File(filesDir, "agent"), FILE_NAME)

    /**
     * 出厂默认：`use_mmap` **关**。
     *
     * 2026-12-07 真机 A/B（PZ261A，同提示词、768 新词，经应用自己的这个覆盖文件切臂）：
     * `use_mmap=false` 的 ttft 43.2s / 49.3s、decode 17.0 / 16.8 tok/s；
     * `use_mmap=true` 的 ttft 53.3s / 68.5s、decode 16.7 / 14.5 tok/s。
     * ⇒ mmap 对 decode 无益、prefill 反而慢约 20%；而 4GB 模拟器开着 mmap 时 anon-rss 仍冲到
     * 1.03GB 被 OOM（省内存没兑现）。模拟器上那点 4–7% 收益在真机不复现。
     * 低内存机仍可用覆盖文件打开（`use_mmap:true`），但默认按"本机 15.6GB + 真机实测"取 false。
     *
     * `precision` / `memory` / `thread_num` 显式钉住——它们必须与 llm_bench 真机口径同一套
     * （low 精度 / low 内存 / 4 线程），否则应用内读数与基准读数就不是同一件事。
     * `reuse_kv` / `prompt_cache` 留 false——已实测这两条路径上都不省 prefill。
     * `sampler_type` 钉 greedy：2026-12-11 PZ261A 同题 A/B 中，greedy 消除了采样随机性，
     * 合计/分组/严格输出更稳定；覆盖文件仍可显式改回 mixed。
     */
    const val DEFAULT_JSON =
        """{"precision":"low","memory":"low","thread_num":4,"use_mmap":false,""" +
            """"reuse_kv":false,"prompt_cache":false,"dynamic_option":0,"async":false,"sampler_type":"greedy"}"""

    /** 读覆盖文件；读不出来（不存在/不可读）就回默认——不回空串，空串等于"不调 set_config"。 */
    fun load(filesDir: File): String {
        val file = fileFor(filesDir)
        if (!file.isFile) return DEFAULT_JSON
        val text = runCatching { file.readText(Charsets.UTF_8).trim() }.getOrNull()
        return if (text.isNullOrEmpty()) DEFAULT_JSON else text
    }
}
