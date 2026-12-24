package zcx.datainsight.platform.agent

import com.stragent.core.ai.GenerationCancelled
import zcx.datainsight.platform.AppRuntimeLog
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** 一次本机生成的读数（毫秒口径；读不到留 null，不折成 0）。 */
internal data class LocalGenReadings(
    val ttftMs: Long?,
    val prefillMs: Long?,
    val decodeMs: Long?,
    val tokens: Int,
) {
    internal companion object {
        fun of(raw: LongArray): LocalGenReadings {
            val ttft = raw.getOrNull(0)?.takeIf { it >= 0 }
            val prefill = raw.getOrNull(1)?.takeIf { it >= 0 }
            val decode = raw.getOrNull(2)?.takeIf { it >= 0 }
            val tokens = raw.getOrNull(3)?.coerceAtLeast(0)?.toInt() ?: 0
            return LocalGenReadings(ttft, prefill, decode, tokens)
        }
    }
}

internal data class LocalGenResult(
    val text: String,
    val readings: LocalGenReadings,
    val cancelled: Boolean = false,
)

/** Token 级前缀缓存参数（2026-12-24）：前 [prefixChars] 个字符（原生侧对齐到 token 边界）走前缀 KV 复用。 */
internal data class PrefixCacheSpec(val cacheName: String, val prefixChars: Int)

/** 一次带前缀缓存的生成请求（[onToken] 为 null = 非流式）。 */
internal class PrefixGeneration(
    val prompt: String,
    val maxTokens: Int,
    val readings: LongArray,
    val cache: PrefixCacheSpec,
    val onToken: ((String) -> Unit)?,
)

/** 原生引擎口子：JVM 测试用假实现顶替 libdilocal。 */
internal interface LocalLlmEngine {
    fun create(modelDir: String): Long

    /** 带运行时选项的创建（`set_config` 必须在 load 之前）。默认实现忽略选项：假引擎不用改。 */
    fun create(modelDir: String, optionsJson: String): Long = create(modelDir)

    fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String

    /** 逐段回调的生成。默认把整段当一个增量交出去：不支持增量的引擎表现为"一次亮完"，那是实况。 */
    fun generateStream(
        handle: Long,
        prompt: String,
        maxTokens: Int,
        readings: LongArray,
        onToken: (String) -> Unit,
    ): String = generate(handle, prompt, maxTokens, readings).also { if (it.isNotEmpty()) onToken(it) }

    /** Request cancellation from another thread; default keeps JVM fakes source-compatible. */
    fun cancel(handle: Long) = Unit

    /** Clear a consumed cancellation before the next independent prompt. */
    fun resetCancel(handle: Long) = Unit

    /** Whether the last native generation ended in USER_CANCEL. */
    fun wasCancelled(handle: Long): Boolean = false

    /** Token 级前缀缓存生成（2026-12-24）：默认实现忽略前缀、照常整段生成（= 回退；假引擎无需改）。 */
    fun generatePrefixed(handle: Long, request: PrefixGeneration): String =
        if (request.onToken == null) {
            generate(handle, request.prompt, request.maxTokens, request.readings)
        } else {
            generateStream(handle, request.prompt, request.maxTokens, request.readings, request.onToken)
        }

    fun destroy(handle: Long)
}

internal object NativeLocalLlmEngine : LocalLlmEngine {
    override fun create(modelDir: String): Long = NativeLocalLlm.nativeCreate(modelDir, "")

    override fun create(modelDir: String, optionsJson: String): Long =
        NativeLocalLlm.nativeCreate(modelDir, optionsJson)

    override fun generate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String =
        NativeLocalLlm.nativeGenerate(handle, prompt, maxTokens, readings)

    override fun generateStream(
        handle: Long,
        prompt: String,
        maxTokens: Int,
        readings: LongArray,
        onToken: (String) -> Unit,
    ): String = NativeLocalLlm.nativeGenerateStream(
        handle, prompt, maxTokens, readings, LocalTokenSink { onToken(it) },
    )

    override fun cancel(handle: Long) = NativeLocalLlm.nativeCancel(handle)

    override fun resetCancel(handle: Long) = NativeLocalLlm.nativeResetCancel(handle)

    override fun wasCancelled(handle: Long): Boolean = NativeLocalLlm.nativeWasCancelled(handle)

    override fun generatePrefixed(handle: Long, request: PrefixGeneration): String {
        val payload = request.cache.cacheName + "\n" + request.cache.prefixChars + "\n" + request.prompt
        return NativeLocalLlm.nativeGenerateWithPrefix(
            handle,
            payload,
            request.maxTokens,
            request.readings,
            request.onToken?.let { onToken -> LocalTokenSink { onToken(it) } },
        )
    }

    override fun destroy(handle: Long) = NativeLocalLlm.nativeDestroy(handle)
}

/**
 * 进程级常驻句柄（5.2）：模型只加载一次，分析与追问复用；释放走 [release]。
 *
 * 每个客户端各持句柄的旧形态会让第二次本机分析再加载一份 1.9GB 权重，且旧句柄从不销毁——
 * 常驻在这里收成一个实例，设置页给手动释放。
 *
 * 5.3（本轮）：运行时选项（use_mmap / reuse_kv / dynamic_option / thread_num …）也在这里管——
 * MNN 只在 `load()` 之前读这些键，所以选项一变就必须重建句柄，不能指望"改了下一个请求就生效"。
 */
internal class ResidentLocalLlm(
    private val engine: LocalLlmEngine,
    private val generationTimeoutMs: Long = DEFAULT_LOCAL_GENERATION_TIMEOUT_MS,
) {
    private val handle = AtomicLong(0)
    private val lock = ReentrantLock()
    private data class ActiveGeneration(val id: Long, val handle: Long)
    private val activeGeneration = AtomicReference<ActiveGeneration?>()
    private val generationCounter = AtomicLong(0)
    private val cancelledGeneration = AtomicLong(-1)
    private var loadedDir: String = ""
    private var loadedOptions: String = ""

    /* 2026-12-13：native 生成挪到单线程执行器上等超时——JNI 调用无法从 Java 侧中断，
     * 卡住时调用线程必须能带着诚实失败返回，而不是无限等锁/等 native。 */
    private var generationExecutor: ExecutorService? = null

    /** 非 null = 上一次生成超时未返回，模型已停用；释放后清除。 */
    private var poisonedReason: String? = null

    private fun executor(): ExecutorService = generationExecutor ?: Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "local-llm-native").apply { isDaemon = true }
    }.also { generationExecutor = it }

    @Volatile
    private var optionsJson: String = ""

    fun loaded(): Boolean = handle.get() != 0L

    /** 换运行时选项：与当前已加载的那份不同就释放句柄，下一次生成按新选项重建。 */
    fun setOptions(json: String) {
        lock.withLock {
            if (json == optionsJson) return@withLock
            optionsJson = json
            if (poisonedReason != null) return@withLock
            if (handle.get() != 0L) releaseLocked()
        }
    }

    /** 当前运行时选项是否开了 kvcache_mmap（token 级前缀缓存的前提；选项变更即重建句柄）。 */
    val prefixCacheEnabled: Boolean
        get() = optionsJson.isNotEmpty() &&
            optionsJson.filterNot { it.isWhitespace() }.contains("\"kvcache_mmap\":true")

    fun generate(modelDir: File, prompt: String, maxTokens: Int): LocalGenResult =
        generate(modelDir, prompt, maxTokens, null)

    /**
     * 一次本机生成。[prefix] 非 null 时走 token 级前缀缓存（2026-12-24）：
     * 命中则跳过前缀 prefill、只 prefill 后缀；缺失则本次整段生成并顺带把 KV 写成该前缀缓存；
     * 原生侧切分对不齐/未开 kvcache_mmap 时自动回退整段生成（行为与不传 prefix 一致）。
     */
    fun generate(
        modelDir: File,
        prompt: String,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
        prefix: PrefixCacheSpec? = null,
    ): LocalGenResult =
        lock.withLock {
            poisonedReason?.let {
                throw LlmTransportException("本机模型上一次生成超时未返回，已停用（$it）；请先释放模型再重试")
            }
            val active = ensureHandle(modelDir)
            val id = generationCounter.incrementAndGet()
            val generation = ActiveGeneration(id, active)
            activeGeneration.set(generation)
            engine.resetCancel(active)
            if (cancelledGeneration.get() == id) {
                activeGeneration.compareAndSet(generation, null)
                return@withLock LocalGenResult("", LocalGenReadings(null, null, null, 0), cancelled = true)
            }
            val readings = LongArray(4)
            val future = executor().submit(
                Callable {
                    if (prefix != null) {
                        engine.generatePrefixed(
                            active, PrefixGeneration(prompt, maxTokens, readings, prefix, onToken),
                        )
                    } else if (onToken == null) {
                        engine.generate(active, prompt, maxTokens, readings)
                    } else {
                        engine.generateStream(active, prompt, maxTokens, readings, onToken)
                    }
                },
            )
            val text = try {
                future.get(generationTimeoutMs, TimeUnit.MILLISECONDS)
            } catch (e: TimeoutException) {
                runCatching { engine.cancel(active) }
                poisonedReason = "超过 ${generationTimeoutMs / 60_000} 分钟未返回（已请求取消）"
                runCatching {
                    AppRuntimeLog.log(
                        "local_model_timeout", level = "ERROR", tag = "local-llm",
                        fields = mapOf("timeoutMs" to generationTimeoutMs),
                    )
                }
                throw LlmTransportException("本机模型生成超时：$poisonedReason；模型已停用，释放后可重试", e)
            } catch (e: ExecutionException) {
                throw executionFailure(e)
            } catch (e: InterruptedException) {
                Thread.currentThread().interrupt()
                runCatching { engine.cancel(active) }
                throw LlmTransportException("本机模型生成被中断", e)
            } finally {
                activeGeneration.compareAndSet(generation, null)
            }
            val cancelled = cancelledGeneration.get() == id || engine.wasCancelled(active)
            LocalGenResult(text, LocalGenReadings.of(readings), cancelled)
        }

    /** Stop the in-flight native generation without taking the generation lock (that would wait for it to finish). */
    fun cancelActive() {
        val generation = activeGeneration.get() ?: return
        cancelledGeneration.set(generation.id)
        engine.cancel(generation.handle)
    }

    /** 释放常驻模型；返回是否真的销毁了一个句柄（没加载过 = false，不冒充）。 */
    fun release(): Boolean = lock.withLock {
        /* 停用状态：native 线程可能永远不返回，销毁调用可能同样卡住 ⇒ 放弃旧句柄与执行器，
         * 重置状态让下一次生成按新句柄重建（旧线程为 daemon，不阻塞进程退出）。 */
        if (poisonedReason != null) {
            val current = handle.getAndSet(0)
            loadedDir = ""
            loadedOptions = ""
            poisonedReason = null
            generationExecutor?.shutdownNow()
            generationExecutor = null
            return@withLock current != 0L
        }
        releaseLocked()
    }

    private fun releaseLocked(): Boolean {
        val current = handle.getAndSet(0)
        loadedDir = ""
        loadedOptions = ""
        if (current == 0L) return false
        engine.destroy(current)
        return true
    }

    private fun ensureHandle(modelDir: File): Long {
        val current = handle.get()
        val dir = modelDir.absolutePath
        val options = optionsJson
        if (current != 0L && dir == loadedDir && options == loadedOptions) return current
        if (current != 0L) {
            /* 换模型目录或换选项：旧句柄先销毁，不把两份权重同时留在内存里。 */
            handle.set(0)
            loadedDir = ""
            loadedOptions = ""
            runCatching { engine.destroy(current) }
        }
        val created = try {
            engine.create(dir, options)
        } catch (e: Throwable) {
            throw LlmTransportException("本机模型加载失败：${e.message ?: e.javaClass.simpleName}", e)
        }
        if (created == 0L) throw LlmTransportException("本机模型加载失败：配置或权重读不出来")
        loadedDir = dir
        loadedOptions = options
        handle.set(created)
        return created
    }

    companion object {
        /** 单次本机生成的最长等待：超时即请求取消并把模型停用，避免整条分析无限挂起。
         * 2026-12-24：取消 token 上限后单次生成可超 5 分钟（4B greedy 实测 5 分钟未返回被看门狗杀掉），
         * 5 分钟 → 60 分钟——仍保留挂起保护（无限挂起 60 分钟后变诚实失败），不再误杀正常长生成。 */
        const val DEFAULT_LOCAL_GENERATION_TIMEOUT_MS = 60 * 60_000L
    }
}

/** 进程内唯一实例：分析、追问与设置页释放共用同一句柄。 */
internal val residentLocalLlm = ResidentLocalLlm(NativeLocalLlmEngine)

private fun executionFailure(e: ExecutionException): Throwable = when (val cause = e.cause) {
    is GenerationCancelled -> cause
    is LlmTransportException -> cause
    else -> LlmTransportException("本机模型生成失败：${cause?.message ?: cause?.javaClass?.simpleName}", cause ?: e)
}
