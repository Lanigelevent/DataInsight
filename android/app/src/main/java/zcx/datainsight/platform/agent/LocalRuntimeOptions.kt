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
     * `sampler_type` 钉 `mixed` + `mixed_samplers:["penalty","greedy"]` + `repetition_penalty:1.2`：
     * 2026-12-24 真机 A/B（同 chunk 同 prompt，4B）——纯 greedy（无惩罚）下模型穷举式输出不收敛
     * （3,000 token 撞顶 / 192s 还在写；18+ 分钟 ≈ 1.7 万 token）；mixed 采样 654 token / 41.8s 自然 EOS。
     * mixed_samplers 以 `greedy` 结尾 ⇒ `select_type="greedy"`（确定性保留，2026-12-11 的 greedy 稳定性不丢），
     * `penalty` 步带 repetition_penalty 1.2（MNN 文档推荐 1.05–1.5；1.1 实测 1543 token，1.2 实测 685 token ≈ mixed 的 654）抑制重复/穷举；覆盖文件仍可显式改。
     * `kvcache_mmap` 留 false（2026-12-24 真机 A/B）：它虽是 MNN 前缀缓存的硬前提（`setPrefixCacheFile`
     * 关闭时不 arm），但把 KV 全放磁盘 mmap 让普通调用 prefill +37%（53.5s vs 38.9s，同 prompt 同输出哈希）、
     * decode +12%；token 级前缀缓存一次命中只省 18s（prefill 43.4→25.4s，PendingRead 读回代价 ~24s），
     * 全链算总账净亏（≈+4 分钟）⇒ 默认保持关；覆盖文件显式写 `"kvcache_mmap":true` 时才启用
     * （[load] 会按 filesDir 注入 `tmp_path` / `prefix_cache_path`）。
     */
    const val DEFAULT_JSON =
        """{"precision":"low","memory":"low","thread_num":4,"use_mmap":false,""" +
            """"reuse_kv":false,"prompt_cache":false,"dynamic_option":0,"async":false,""" +
            """"sampler_type":"mixed","mixed_samplers":["penalty","greedy"],"repetition_penalty":1.2}"""

    /** 读覆盖文件；读不出来（不存在/不可读）就回默认——不回空串，空串等于"不调 set_config"。
     * 覆盖文件/默认里开了 kvcache_mmap 时，把可写目录注入 `tmp_path` / `prefix_cache_path`。 */
    fun load(filesDir: File): String {
        val file = fileFor(filesDir)
        if (!file.isFile) return withCacheDirs(DEFAULT_JSON, filesDir)
        val text = runCatching { file.readText(Charsets.UTF_8).trim() }.getOrNull()
        return withCacheDirs(if (text.isNullOrEmpty()) DEFAULT_JSON else text, filesDir)
    }

    /**
     * kvcache_mmap 打开时 MNN 需要两个绝对可写目录：`tmp_path`（KV mmap 文件）与
     * `prefix_cache_path`（前缀缓存）。Android 进程 cwd 不可写（相对路径静默失败），
     * 所以按 filesDir 注入；覆盖文件自己写了这两个键就原样用（不覆盖显式配置）。
     */
    private fun withCacheDirs(json: String, filesDir: File): String {
        val compact = json.filterNot { it.isWhitespace() }
        if (!compact.contains("\"kvcache_mmap\":true")) return json
        val needTmp = !compact.contains("\"tmp_path\"")
        val needPrefix = !compact.contains("\"prefix_cache_path\"")
        if (!needTmp && !needPrefix) return json
        val close = json.lastIndexOf('}')
        if (close < 0) return json
        val kvDir = File(filesDir, "local-kv-cache")
        val prefixDir = File(filesDir, "local-prefix-cache")
        kvDir.mkdirs()
        prefixDir.mkdirs()
        val base = json.substring(0, close).trimEnd()
        val sep = if (base.endsWith("{")) "" else ","
        val add = buildString {
            if (needTmp) append("\"tmp_path\":\"").append(jsonEscapedPath(kvDir)).append('"')
            if (needPrefix) {
                if (needTmp) append(',')
                append("\"prefix_cache_path\":\"").append(jsonEscapedPath(prefixDir)).append('"')
            }
        }
        return base + sep + add + json.substring(close)
    }

    private fun jsonEscapedPath(dir: File): String =
        dir.absolutePath.replace('\\', '/').replace("\"", "\\\"")
}
