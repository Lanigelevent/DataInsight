package zcx.datainsight.cap.device

import zcx.datainsight.platform.studio.StudioSecretCodec

/** Studio 会话 cookie 的 Keystore 加封实现（与模型 Key 分用不同 alias）。 */
class KeystoreStudioSecretCodec(
    private val protector: KeystoreProtector = KeystoreProtector(STUDIO_ALIAS),
) : StudioSecretCodec {
    override val available: Boolean get() = protector.available
    override fun seal(plain: String): ByteArray? = protector.wrap(plain)
    override fun open(bytes: ByteArray): String? = protector.unwrap(bytes)

    companion object {
        const val STUDIO_ALIAS = "datainsight-studio-session"
    }
}
