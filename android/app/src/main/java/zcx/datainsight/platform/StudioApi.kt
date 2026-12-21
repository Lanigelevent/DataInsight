package zcx.datainsight.platform

import org.json.JSONObject
import zcx.datainsight.platform.studio.StudioClient

/**
 * Studio 登录的七个动作（D3-D-041 · 批 CT-1-b 起走本地）。
 *
 * 供给方从引擎 `/studio/…` 换成了进程内的 [StudioClient]（站点协议逐字搬进 Kotlin，
 * 金标对账见 StudioLoginParityTest 与 ci-probe 的 studio-protocol-parity）。
 * **签名与回执形状一字未动**：界面与 ViewModel 的调用点因此不需要改。
 *
 * 为什么单独成文件而不是塞进传输层（批 CT-1-f 起接收者是 [LocalServices]，与引擎无关）：
 * - 传输层只认字节，产品面（健康 / 搜索 / 执行 / 诊断）与后端模型面（登录 / 开关 / 模型）
 *   是两类改动，分开住以后互不牵扯；
 * - cookie 的落盘、验证、打码全在 StudioClient 里，这里既不保存也不回显，
 *   界面因此没有东西可泄漏。
 *
 * 回执统一为 `{ok:true,result:{…}}` / `{ok:false,error,code}`——契约失败是**结果**，
 * 界面要说得清「验证码错了」还是「连不上站点」，而不是一句"调用失败"。
 */

/** 登录组件实况：开关、登录态、登录方式、模型。永远不含 cookie。 */
fun LocalServices.studioStatus(): StudioOutcome<StudioStatus> =
    studioEnvelope({ it.status() }) { StudioPayloads.status(it) }

/** 发验证码（本地件有 60s 冷却与账号规整；回执里的账号已打码）。 */
fun LocalServices.studioSendCode(phone: String, cycode: String = "86"): StudioOutcome<StudioSendResult> =
    studioEnvelope({ it.sendLoginCode(JSONObject().put("phone", phone).put("cycode", cycode)) }) {
        StudioPayloads.send(it)
    }

/** 短信验证码登录：成功后本地件写会话文件并当场验证 Studio 接口是否接受。 */
fun LocalServices.studioLogin(phone: String, code: String, cycode: String = "86"): StudioOutcome<StudioLoginResult> =
    studioEnvelope({ it.loginWithCode(JSONObject().put("phone", phone).put("code", code).put("cycode", cycode)) }) {
        StudioPayloads.login(it)
    }

/** 粘贴登录态（兜底通道）：本地件**先验证再落盘**，401 直接拒绝。 */
fun LocalServices.studioPasteSession(cookie: String): StudioOutcome<StudioLoginResult> =
    studioEnvelope({ it.savePastedSession(JSONObject().put("cookie", cookie)) }) { StudioPayloads.login(it) }

/** 退出登录：删会话文件并复验确实没了、清内存 jar；开关与模型配置保持不动。 */
fun LocalServices.studioLogout(): StudioOutcome<StudioStatus> =
    studioEnvelope({ it.logout() }) { StudioPayloads.status(it) }

/** 开关模型后端（可选同时指定模型）；写的是应用私有的配置文件。 */
fun LocalServices.studioEnable(enabled: Boolean, model: String? = null): StudioOutcome<StudioStatus> {
    val payload = JSONObject().put("enabled", enabled)
    if (!model.isNullOrBlank()) payload.put("model", model)
    return studioEnvelope({ it.setBackendEnabled(payload) }) { StudioPayloads.status(it) }
}

/** 站点模型目录（公开接口）；拿不到时本地件交回兜底清单并写明来源。 */
fun LocalServices.studioModels(): StudioOutcome<StudioModels> =
    studioEnvelope({ it.listModels() }) { StudioPayloads.models(it) }

/** 七个动作共用的信封判定：ok=false 时把本地件的可读原因原样交出去。 */
private fun <T> LocalServices.studioEnvelope(
    action: (StudioClient) -> JSONObject,
    parse: (JSONObject) -> T,
): StudioOutcome<T> {
    val local = studioClient
        ?: return StudioOutcome.Failure("Studio 本地登录件没有接线：宿主没有提供会话目录")
    val body = action(local)
    if (!body.optBooleanOr("ok", false)) {
        return StudioOutcome.Failure(body.optString("error", "登录件没有给出失败原因"))
    }
    val result = body.optJSONObject("result")
        ?: return StudioOutcome.Failure("登录件没有返回结果段")
    return StudioOutcome.Success(parse(result))
}
