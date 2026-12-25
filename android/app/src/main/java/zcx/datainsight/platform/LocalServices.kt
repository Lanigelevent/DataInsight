package zcx.datainsight.platform

import java.io.File
import zcx.datainsight.platform.session.SessionRepository
import zcx.datainsight.platform.studio.StudioClient
import zcx.datainsight.platform.studio.StudioEnv
import zcx.datainsight.platform.studio.StudioSecretCodec

/**
 * 本机供给的持有者（批 CT-1-f 第一刀：**先搬后删**）。
 *
 * 为什么要有这一件：退役账是 CT-1-a 冻的，而 CT-1-b/c 把**本机供给搬进了两个"退役件"里**——
 * `EngineClient` 当时同时持有 `studioClient`（本机 Studio 协议）与 `sessionRepository`（本机会话权威），
 * 会话六件与 Studio 七动作都挂在 `EngineClient` 这个类型上。照账整文件删，会连本机供给一起删掉
 * （"退役成功、功能归零"）。所以 CT-1-f 的第一刀不是删，是把这两件搬到一个**与引擎无关**的持有者上。
 *
 * 搬法刻意最小：两个属性的构造逐字不变（连"未接线时为 null"这一档也保留），
 * 七动作与会话六件的**函数体一字未动**，只把扩展的接收者从 `EngineClient` 换成本件。
 * 于是行为零差异，调用点只换 receiver 变量名。
 *
 * 🔴 本件**不认识引擎**：没有 host/port、没有签名、没有 HTTP。引擎运行面退役之后它照样活着。
 */
class LocalServices(
    /**
     * App 私有 files 根：由它派生 `studio/`（登录会话与配置）与 `sessions/`（会话权威；
     * 旧引擎目录 `app/.data/sessions` 首次加载时迁入）。
     * null = 未接线（PC 开发态与旧测试），相关扩展会如实报"没有接线"而不是静默成功。
     */
    localFilesDir: File? = null,
    studioSecretCodec: StudioSecretCodec? = null,
) {

    /** Studio 本地件（进程内一份，冷却/限流/内存 jar 的状态住在这里）。 */
    internal val studioClient: StudioClient? = localFilesDir?.let {
        StudioClient(
            StudioEnv(
                sessionPath = File(it, "studio/session.json").absolutePath,
                configPath = File(it, "studio/config.json").absolutePath,
                secretCodec = studioSecretCodec,
            ),
        )
    }

    /** 会话本地权威（批 CT-1-c）：六件与列表都读这里；引擎旧目录只作一次性迁移来源。 */
    internal val sessionRepository: SessionRepository? = localFilesDir?.let {
        SessionRepository(dir = File(it, "sessions"), legacyDir = File(it, "app/.data/sessions"))
    }
}
