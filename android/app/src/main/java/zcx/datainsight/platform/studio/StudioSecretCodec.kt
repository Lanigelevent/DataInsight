package zcx.datainsight.platform.studio

/**
 * Studio 会话凭据的加封口（P0-4）：生产由 AndroidKeyStore 实现；测试/PC 可注入替身或留空走旧行为。
 * 语义与 model Key 的 KeyProtector 相同：失败返回 null ⇒ 拒写、绝不降级明文。
 */
interface StudioSecretCodec {
    val available: Boolean
    fun seal(plain: String): ByteArray?
    fun open(bytes: ByteArray): String?
}
