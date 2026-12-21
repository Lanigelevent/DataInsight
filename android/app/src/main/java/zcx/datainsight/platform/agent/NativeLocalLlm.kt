package zcx.datainsight.platform.agent

/** 流式回调的 JNI 目标：必须是具名方法（`(String) -> Unit` 在 JVM 上叫 `invoke`，JNI 找不到）。 */
internal fun interface LocalTokenSink {
    fun onToken(text: String)
}

/** libdilocal.so 的 JNI 面：创建/生成/销毁 MNN LLM 句柄（模型目录由调用方保证已校验）。 */
internal object NativeLocalLlm {
    init {
        System.loadLibrary("dilocal")
    }

    /** [optionsJson] 是交给 MNN `set_config` 的运行时选项；空串 = 完全按模型自带 config.json。 */
    external fun nativeCreate(modelDir: String, optionsJson: String): Long

    /** [readings] 回填 4 格（与 [LocalGenReadings.of] 同序）：首 token / prefill / decode 毫秒与产出 token 数，读不到留 -1。 */
    external fun nativeGenerate(handle: Long, prompt: String, maxTokens: Int, readings: LongArray): String

    /** 与 [nativeGenerate] 同一条生成路径，但每切出一段完整 UTF-8 就回调 [sink]；返回值仍是整段。 */
    external fun nativeGenerateStream(
        handle: Long,
        prompt: String,
        maxTokens: Int,
        readings: LongArray,
        sink: LocalTokenSink,
    ): String

    /** Request cancellation from another thread; the decode loop observes it between tokens. */
    external fun nativeCancel(handle: Long)

    /** Clear a consumed cancellation before the next independent prompt. */
    external fun nativeResetCancel(handle: Long)

    /** Whether the last generation ended in USER_CANCEL. */
    external fun nativeWasCancelled(handle: Long): Boolean

    external fun nativeDestroy(handle: Long)
}
