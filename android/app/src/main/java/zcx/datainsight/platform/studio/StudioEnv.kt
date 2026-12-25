package zcx.datainsight.platform.studio

/**
 * Studio 登录链的出访配置（引擎 env 的进程内等价物）。
 * 路径与主机只从构造注入——安卓侧由宿主指进 files/studio/，测试指进本地 mock。
 */
@Suppress("LongParameterList")
class StudioEnv(
    loginHost: String = StudioProtocol.DEFAULT_LOGIN_HOST,
    apiBase: String = StudioProtocol.DEFAULT_API_BASE,
    val sessionPath: String = "",
    val configPath: String = "",
    sendCooldownMs: Long = StudioProtocol.DEFAULT_SEND_COOLDOWN_MS,
    timeoutMs: Int = StudioProtocol.DEFAULT_TIMEOUT_MS,
    /** 会话 cookie 加封口；null = 仅测试/PC 旧行为（生产必须注入 Keystore 实现）。 */
    val secretCodec: StudioSecretCodec? = null,
) {
    val loginHost: String = StudioProtocol.trimUrl(loginHost)
    val apiBase: String = StudioProtocol.trimUrl(apiBase)
    val sendCooldownMs: Long = sendCooldownMs.coerceIn(0, StudioProtocol.ATTEMPT_WINDOW_MS)
    val timeoutMs: Int = timeoutMs.coerceIn(1000, 60_000)

    /** STEPX_MODEL_BACKEND / STEPX_STUDIO_MODEL 的等价物（PC 开发态显式开关；安卓侧不注入）。 */
    var backendOverride: String = ""
    var modelOverride: String = ""
}

/** 进程内 cookie jar：只在内存与私有会话文件里，不落日志、不进返回值。 */
class StudioJar(var cookie: String = "")
