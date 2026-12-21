package zcx.datainsight.platform

import com.stragent.core.ports.ChatResult
import org.json.JSONObject
import zcx.datainsight.platform.agent.CatalogOutcome

/**
 * 本机自证的装配层（批 CT-1-e）：把本仓已有的两块件接成 [ModelVerifyTransport]，交回界面那份报告。
 *
 * 装的是**本机真有的东西**，不新造第三处设定权威：
 *  - 列目录：OPENAI 那档走 [CatalogOutcome]（`ModelCatalog.fetch`，实时 `GET {base}/models`），
 *    Studio 那档走 `StudioClient.listModels()` 的回执；
 *  - 试调用：走 `core.ports.LlmClient.chat(...)`——**上游没有"列模型目录"这个方法**（现读：
 *    `chat` / `streamChat` / `supportsNativeTools` / `chatTools` 四个成员里没这一项），
 *    所以目录那一半只能由本仓那两个件供，这不是绕路，是实况（记在 `docs/03-decisions/ct1-e-three-cards-design.md` §2①）。
 *
 * 🔴 三档角色在本机只有一档有出处（`access.model` 那一格）：另两档交**缺键**，
 * 于是 `skipped` 会老老实实说「这一档没有配置模型名；而且这一档目前没有消费者（…）」——
 * 那不是缺陷，那是本机设定面今天的真相。补齐另两档的设定面属另一条任务，不在本批偷偷加。
 *
 * 🔴 同名 `ChatResult` 有两个，按包解析：这里吃的是 `core.ports.ChatResult(text, totalTokens, truncated)`
 * （运输口的回执），**不是** `core.ai.ChatResult(content, ...)`（追问那一路的成果）。
 * 就近 import 错了不会报"用错类型"，只会在一处 `.text` / `.content` 上炸——本批第一版就撞在这上面。
 */
object ModelVerifyLocal {

    /** 引擎那侧的通道名（`rule` / `real` / `studio`）在本机沿用同一批 slug：界面的话术表只认这套。 */
    const val CHANNEL_RULE = "rule"
    const val CHANNEL_REAL = "real"
    const val CHANNEL_STUDIO = "studio"

    /** 目录回执 → 判定核的输入。四档各有各的话，**不并档**（并档就是把"没连上"说成"没模型"）。 */
    fun listReturnOf(outcome: CatalogOutcome): ListReturn = when (outcome) {
        is CatalogOutcome.Listed -> ListReturn.Shaped(source = "live", models = outcome.models, message = null)
        is CatalogOutcome.Auth -> ListReturn.Shaped(source = "failed", models = null, message = "认证没过（HTTP ${outcome.code}）")
        is CatalogOutcome.Network -> ListReturn.Shaped(source = "failed", models = null, message = outcome.reason)
        is CatalogOutcome.NotConfigured -> ListReturn.Shaped(source = "failed", models = null, message = outcome.reason)
        is CatalogOutcome.HttpError -> ListReturn.Shaped(source = "failed", models = null, message = "模型列表返回 HTTP ${outcome.code}")
        is CatalogOutcome.Unsupported -> ListReturn.Shaped(source = "none", models = emptyList(), message = outcome.reason)
        is CatalogOutcome.InvalidResponse -> ListReturn.Shaped(source = "failed", models = null, message = outcome.reason)
    }

    /**
     * Studio 目录回执 → 判定核的输入。
     * 照引擎同一条纪律：只有 `source == "site"`（真从站点列出来的）才算 `live`，
     * 内置兜底清单**不算**"服务商列出的"——把它报成 live 就是把一份写死的清单当现值（**D5-T-327** 那一族）。
     */
    fun studioListReturnOf(envelope: JSONObject): ListReturn {
        val result = envelope.optJSONObject("result")
        val source = result?.optString("source") ?: ""
        val note = result?.optString("note") ?: ""
        if (source != "site") {
            return ListReturn.Shaped(
                source = "none",
                models = emptyList(),
                message = note.ifEmpty { "这次没拿到站点模型目录（内置兜底清单不算\"服务商列出的\"）" },
            )
        }
        val models = result.optJSONArray("models").let { arr ->
            if (arr == null) emptyList() else (0 until arr.length()).mapNotNull { i ->
                val item = arr.opt(i)
                (item as? JSONObject)?.optString("id")?.takeIf { it.isNotBlank() } ?: item?.toString()?.takeIf { it.isNotBlank() }
            }
        }
        return ListReturn.Shaped(source = "live", models = models, message = null)
    }

    /**
     * 一次试调用的回执 → 判定核的输入。
     *
     * 只说自己看得见的：core 的 `ChatResult` 没有"回执带了模型名"这一格，所以这里**不写**那句
     * （引擎的 real 通道写它那一句是因为它的客户端看得见 `model` 字段）；
     * 空正文按"没通"报，不折成"通了但没内容"——那是把一次失败说成一次成功。
     */
    fun callReturnOf(result: ChatResult?, elapsedMs: Long): CallReturn {
        if (result == null) return CallReturn.Absent
        val text = result.text.trim()
        if (text.isEmpty()) {
            return CallReturn.Shaped(ok = false, kind = "empty", message = "模型回了个空正文", ms = elapsedMs)
        }
        val tail = if (result.truncated) "（正文被截断）" else ""
        return CallReturn.Shaped(ok = true, kind = "", message = "回了 ${text.length} 字$tail", ms = elapsedMs)
    }

    /**
     * 本机三档实况：只有「主」有出处。
     * 值取 `primaryModel`（界面那一格 `access.model`），空白就是没配——不拿通道默认名冒充某一档配好了。
     */
    fun rolesOf(primaryModel: String): List<ModelRoleStatus> =
        ModelRoles.statuses(
            configured = if (primaryModel.isBlank()) emptyMap() else mapOf(ModelRoles.ENV_NAMES[0] to primaryModel),
            channelModel = primaryModel,
        )

    /** 判定核的产出 → 界面那份报告（字段逐个对得上，消费者一字不改）。 */
    fun reportOf(channelSlug: String, run: ModelVerifyRun, blockedReason: String): ModelVerifyReport =
        ModelVerifyReport(
            channel = channelSlug,
            listed = run.listed,
            listedReason = run.listedReason,
            candidates = run.candidates.map {
                ModelVerifyCandidate(
                    model = it.model,
                    role = it.role,
                    state = ModelVerifyPayloads.state(it.outcome),
                    reason = it.reason,
                    ms = it.ms?.toInt(),
                    hasConsumer = it.hasConsumer,
                )
            },
            skipped = run.skipped.map { ModelVerifySkipped(it.role, it.reason) },
            tried = run.summary.tried,
            passed = run.summary.passed,
            failed = run.summary.failed,
            unverified = run.summary.unverified,
            maxCandidates = run.maxCandidates,
            note = run.note,
            blockedReason = blockedReason,
        )
}
