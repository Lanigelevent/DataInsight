package zcx.datainsight.platform

/**
 * 接入自证的判定核（批 CT-1-e）：引擎 `stepx/lib/model-verify.js` 那套纯件的本机同形件。
 *
 * 形状与引擎逐字一致（文案、候选优先级、三态归因、摘要字段），只有两处按本仓口径换掉：
 *  1. 供给方：`env` 换成调用方交进来的「档位 → 值」表（见 [ModelRoles]），`transport` 换成本机的
 *     [ModelVerifyTransport]（列目录 = `ModelCatalog` / `StudioClient`，试调用 = `LlmClient.chat`）；
 *  2. 计时：`nowMs` 由调用方交毫秒整数，金标对账时两侧用同一颗常量时钟。
 *
 * 对账凭据：`app/src/test/resources/model-verify-baseline/baseline.json` 由
 * `android/model-verify-baseline-build.mjs` **跑引擎现算**生成（手写期望值一条都不许出现在里面），
 * `ModelVerifyParityTest` 把同一份输入喂给这里，读回逐字比。
 *
 * 🔴 覆盖面边界（生成器当场把关，不许当"两边都一样"想当然）：
 *  - 模型名一律是字符串：引擎对非字符串走 `String(v)`，JS 的数字转法与 Kotlin 不同（`1` vs `1.0`，
 *    `D5-T-311` 那一族），跨运行时比它就是把形状差异读成缺陷 ⇒ 用例里出现非字符串模型名，生成器直接拒。
 *  - `ms` 一律是整数或没有：引擎用 `Math.round`，小数在哪一侧舍法不同 ⇒ 同上拒。
 *
 * 三态口径不许漂：`unverified` 说的是「这一次自证没能力给结论」，不是「模型坏了」——
 * 把它折进 `failed` 就等于把"我们没测"报成"它不行"（C-040 三态同纪律）。
 */

/** 一轮自证里每个候选的结论档位（引擎 `OUTCOMES` 的三档）。 */
enum class ModelVerifyOutcome(val slug: String) {
    PASSED("passed"),
    FAILED("failed"),
    UNVERIFIED("unverified"),
    ;

    companion object {
        val SLUGS: List<String> = entries.map { it.slug }
    }
}

/**
 * `transport.listModels()` 的给法。分四档的理由与引擎一致：
 * 「抛出来」是**列没成**，「给了空数组」是**真给了 0 个模型**——混起来就把形状错读成空目录。
 */
sealed class ListReturn {
    /** 什么都没返（引擎侧的 `null` / `undefined` / 非对象）。 */
    object Absent : ListReturn()

    /**
     * 返了一枚回执，三个字段各自可缺：
     * `source` 不在三档里、`models` 根本不是数组（这里用 null 表达）、`message` 空——都按引擎的退档规则走。
     */
    data class Shaped(
        val source: String? = null,
        /** null = 「根本没给清单」；空表 = 「给了 0 个模型」。两者差一句话，不许合。 */
        val models: List<String>? = null,
        val message: String? = null,
    ) : ListReturn()

    /** 抛错：`kind` 是归因（没这个模型 / 鉴权没过 / 连不上…），`message` 出模块前必过脱敏。 */
    data class Raised(val kind: String? = null, val message: String? = null) : ListReturn()
}

/** `transport.callOnce()` 的给法（一枚候选的一次试调用）。 */
sealed class CallReturn {
    /** 什么都没返 ⇒ 「试调用没有返回」。 */
    object Absent : CallReturn()

    data class Shaped(
        /** `ok` 必须是布尔；给不出布尔就是「没能验」——这一档不许折成通过。 */
        val ok: Boolean? = null,
        val kind: String? = null,
        val message: String? = null,
        /** 毫秒整数；负数与缺省都折成「这一格没计时」。 */
        val ms: Long? = null,
    ) : CallReturn()

    /**
     * 抛错：引擎把它折成 `{ok:false, kind: kind||'network', message: message||String(e), ms: 现在-开始}` 再判。
     * `elapsedMs` 由运输侧量（引擎用注入的时钟算，金标两边都是常量时钟 ⇒ 同一个 0）；
     * 这一格不许省——「抛了但没计时」与「抛了且知道过了多久」在界面上是两句话。
     */
    data class Raised(
        val kind: String? = null,
        val message: String? = null,
        val elapsedMs: Long? = null,
    ) : CallReturn()
}

/**
 * 本机运输口。`hasListModels` / `hasCallOnce` 表达的是引擎那句「transport 没给这一半」——
 * 缺哪一半就说哪一半，不许拿另一半倒推（就绪度不许从别的进程反推，D5-T-341 同族）。
 */
interface ModelVerifyTransport {
    val hasListModels: Boolean
    val hasCallOnce: Boolean

    /** 通道侧更具体的解释（引擎 `transport.callNote`）；没有就交 null，让兜底那句上。 */
    val callNote: String?

    fun listModels(): ListReturn
    fun callOnce(model: String, prompt: String): CallReturn
}

/** 一个候选（引擎 `pickCandidates` 的元素）。 */
data class ModelCandidate(
    val model: String,
    val role: String,
    val source: String,
    val hasConsumer: Boolean,
    val pending: String,
)

/** 一个候选的判定结果（引擎逐候选 `results` 的元素，含 `outcome/ms/kind/reason`）。 */
data class ModelCandidateResult(
    val model: String,
    val role: String,
    val source: String,
    val hasConsumer: Boolean,
    val pending: String,
    val outcome: String,
    val ms: Long?,
    val kind: String,
    val reason: String,
)

/** 没进候选的档要说清为什么——**不许静默少一档**。 */
data class ModelSkipped(val role: String, val reason: String)

/** 计数摘要（引擎 `summary`）。 */
data class ModelVerifySummary(
    val tried: Int,
    val passed: Int,
    val failed: Int,
    val unverified: Int,
)

/** 归一后的目录（引擎 `normalizeList` 的返回三元组）。 */
data class ModelListNormal(val source: String, val models: List<String>, val reason: String)

/** 一轮自证的产出（引擎 `run` 的九个键，逐个都在金标里比）。 */
data class ModelVerifyRun(
    val at: Long,
    val listed: String,
    val listedReason: String,
    val listedCount: Int,
    val candidates: List<ModelCandidateResult>,
    val skipped: List<ModelSkipped>,
    val maxCandidates: Int,
    val summary: ModelVerifySummary,
    val note: String,
)

/** `/health` 那一格：只有计数与时刻，一个模型名与一条原因都不出。 */
data class ModelVerifyHealth(
    val at: Long,
    val listed: String,
    val tried: Int,
    val passed: Int,
    val failed: Int,
    val unverified: Int,
    val maxCandidates: Int,
)

object ModelVerifyCore {

    /** 目录来源的三档允许值（引擎 `['live','none','failed']`）。 */
    private val LIST_SOURCES = listOf("live", "none", "failed")

    /** 一轮自证最多试几个候选——写死在这里，调用方与界面都改不动（与知识包上限同一条思路）。 */
    const val MAX_CANDIDATES = 3

    /** 最小试调用正文：一个词。不带任何用户数据、不带表头、不带正文片段。 */
    const val PING_PROMPT = "ping"

    /** 从目录补进来的候选没有「档」，用这个标签，界面上不许显示成某个角色。 */
    const val LIST_LABEL = "目录"

    /** `safeReason` 的截断长度（引擎 220）。 */
    const val REASON_LIMIT = 220

    /** 三态的兜底文案，逐字与引擎同形（金标按这些串比，改一个标点都要同步金标）。 */
    const val NOTE_NO_CANDIDATE =
        "没有可试的候选：三档都没配出模型名，目录也没列出来（\"列不出目录\"不等于\"没有模型\"）。这一轮什么也没证明。"
    const val NOTE_NO_TRANSPORT = "调用方没给 transport（引擎不自己决定用哪条通道打网络）"
    const val NOTE_NO_CALL_CHANNEL = "这一轮没有试调用的通道（transport 没给 callOnce）"
    const val REASON_LIST_ABSENT = "列目录没有返回（transport 没给结果）"
    const val REASON_LIST_RAISED = "列目录时抛错（原因未给出）"
    const val REASON_LIST_NONE = "该服务商不提供模型清单端点（连通已证，目录不可列）"
    const val REASON_LIST_FAILED_GIVEN = "模型清单没列出来"
    const val REASON_LIST_FAILED_SHAPE = "服务商答了目录却没给出可数的清单（形状不合不叫\"列出了 0 个模型\"）"
    const val REASON_CALL_ABSENT = "试调用没有返回（transport 没给这一格的答案）"
    const val REASON_CALL_NO_VERDICT = "试调用的返回里没有可判定的结论（既不是通了也不是没通）"
    const val SKIP_BLANK = "这一档没有配置模型名（写了但值是空白，按\"没配\"处理）"
    const val SKIP_UNWRITTEN = "这一档没有配置模型名"
    const val SKIP_NO_FALLBACK = "，也没有可回落的通道模型"
    const val SKIP_NO_CONSUMER = "；而且这一档目前没有消费者（"
    const val SKIP_DEDUP = "与已试的候选同名，被去重（同一枚模型不试两次）"

    private fun text(value: String?): String = value?.trim() ?: ""

    /** 出模块前唯一的洗法：先 trim、截 220 字、再脱敏（截在洗之前，顺序不许换——见 [CredentialRedaction]）。 */
    private fun safeReason(value: String?): String {
        val raw = text(value).take(REASON_LIMIT)
        return if (raw.isNotEmpty()) CredentialRedaction.redact(raw) else ""
    }

    /** 抛错对象变成一句原因：`message` 非空就用它，空就退回异常的可读形式（引擎 `e.message || String(e)`）。 */
    private fun raisedMessage(message: String?): String =
        if (text(message).isNotEmpty()) message!! else "Error"

    /** 目录返回的归一：抛出来的是「没列成」，不是「没有模型」——这一格必须分得开。 */
    fun normalizeList(listed: ListReturn?, raised: ListReturn.Raised? = null): ModelListNormal {
        if (raised != null) {
            return ModelListNormal("failed", emptyList(),
                safeReason(raisedMessage(raised.message)).ifEmpty { REASON_LIST_RAISED })
        }
        if (listed == null || listed !is ListReturn.Shaped) {
            return ModelListNormal("failed", emptyList(), REASON_LIST_ABSENT)
        }
        val given = listed.models?.map { text(it) }?.filter { it.isNotEmpty() }
        var source = if (LIST_SOURCES.contains(listed.source)) listed.source!!
        else if (given != null) "live" else "failed"
        if (source == "live" && given == null) source = "failed"
        val reason = when (source) {
            "none" -> safeReason(listed.message).ifEmpty { REASON_LIST_NONE }
            "failed" -> safeReason(listed.message).ifEmpty {
                if (given != null) REASON_LIST_FAILED_GIVEN else REASON_LIST_FAILED_SHAPE
            }
            else -> ""
        }
        return ModelListNormal(source, if (source == "live") (given ?: emptyList()) else emptyList(), reason)
    }

    /** 选候选：三档已解析出的模型优先（主 → 看图 → 轻量），不足上限时按目录顺序补。 */
    fun pickCandidates(statuses: List<ModelRoleStatus>, listedModels: List<String>?): List<ModelCandidate> {
        val out = ArrayList<ModelCandidate>()
        val seen = HashSet<String>()
        for (status in statuses) {
            val model = text(status.effective)
            if (model.isEmpty() || !seen.add(model)) continue
            out.add(
                ModelCandidate(
                    model = model,
                    role = status.role,
                    source = status.source,
                    hasConsumer = status.hasConsumer,
                    pending = status.pending,
                ),
            )
        }
        for (item in (listedModels ?: emptyList())) {
            if (out.size >= MAX_CANDIDATES) break
            val name = text(item)
            // 一个 break 就够（detekt 的 LoopWithTooManyJumpStatements）；**不许**改成 take(剩余额度)：
            // 目录里的空白与重名不占额度，先截断就会比引擎少补几个候选（金标 b-目录里的空白与重复 那一格会红）。
            if (name.isNotEmpty() && seen.add(name)) {
                out.add(ModelCandidate(name, LIST_LABEL, "list", false, ""))
            }
        }
        return out.take(MAX_CANDIDATES)
    }

    /** 没进候选的档要说清为什么：压根没配／配了但与已试候选同名被去重，是两种处置。 */
    fun skippedRoles(statuses: List<ModelRoleStatus>, candidates: List<ModelCandidate>): List<ModelSkipped> {
        val tried = candidates.map { it.model }.toSet()
        val out = ArrayList<ModelSkipped>()
        for (status in statuses) {
            val effective = text(status.effective)
            // 试过的档不进跳过表；剩下的分「没配出来」与「配了但同名被去重」两种处置，各说各的话。
            if (effective.isNotEmpty() && tried.contains(effective)) continue
            if (effective.isEmpty()) {
                val why = if (status.written) SKIP_BLANK else SKIP_UNWRITTEN
                val reason = if (status.hasConsumer) "$why$SKIP_NO_FALLBACK"
                else "$why$SKIP_NO_CONSUMER${status.pending}）"
                out.add(ModelSkipped(status.role, reason))
            } else {
                out.add(ModelSkipped(status.role, SKIP_DEDUP))
            }
        }
        return out
    }

    /** 逐候选的判定：三态的唯一收口。 */
    fun judgeCandidate(candidate: ModelCandidate, verdict: CallReturn?): ModelCandidateResult {
        val base = ModelCandidateResult(
            model = candidate.model, role = candidate.role, source = candidate.source,
            hasConsumer = candidate.hasConsumer, pending = candidate.pending,
            outcome = "", ms = null, kind = "", reason = "",
        )
        if (verdict == null || verdict is CallReturn.Absent) {
            return base.copy(outcome = "unverified", reason = REASON_CALL_ABSENT)
        }
        val shaped = if (verdict is CallReturn.Raised) {
            CallReturn.Shaped(
                ok = false,
                kind = text(verdict.kind).ifEmpty { "network" },
                message = raisedMessage(verdict.message),
                ms = verdict.elapsedMs,
            )
        } else {
            verdict as CallReturn.Shaped
        }
        val withFields = base.copy(
            ms = shaped.ms?.takeIf { it >= 0L },
            kind = text(shaped.kind),
            reason = safeReason(shaped.message),
        )
        return when (shaped.ok) {
            true -> withFields.copy(outcome = "passed")
            false -> {
                // 嵌在插值里的 ifEmpty 会让这条字面量被内层引号截断（漂移尺按整串比就会误判），先算成局部量。
                val kindLabel = withFields.kind.ifEmpty { "未归因" }
                withFields.copy(outcome = "failed", reason = withFields.reason.ifEmpty { "试调用没通（kind=$kindLabel）" })
            }
            null -> withFields.copy(
                outcome = "unverified",
                reason = withFields.reason.ifEmpty { REASON_CALL_NO_VERDICT },
            )
        }
    }

    /** 一句话把「这一轮到底证明了什么」说清——界面上就念这句，不许界面自己推（C-016 同族）。 */
    fun buildNote(listedSource: String, summary: ModelVerifySummary, candidateCount: Int): String {
        if (summary.tried == 0) return NOTE_NO_CANDIDATE
        val head = "试了 ${summary.tried} 个候选：过 ${summary.passed} / 没过 ${summary.failed} / 没能验 ${summary.unverified}"
        val tails = ArrayList<String>()
        if (listedSource == "none") tails.add("服务商不提供模型清单端点，候选只来自三档配置")
        if (listedSource == "failed") tails.add("模型清单没列出来，这不等于服务商不可用")
        if (candidateCount >= MAX_CANDIDATES) tails.add("候选按上限 $MAX_CANDIDATES 截断，没试完的不表示不可用")
        if (summary.unverified > 0) tails.add("「没能验」是这一轮自证自己的状态，不是模型的错")
        // 先把尾巴拼成局部量：嵌在插值里的 joinToString("；") 会被内层引号截断字面量（漂移尺按整串比）。
        val tailText = tails.joinToString("；")
        return if (tails.isNotEmpty()) "$head（$tailText）" else head
    }

    /**
     * 跑一轮自证。`transport = null`、「transport 在但缺列目录那一半」、「缺试调用那一半」是三件事：
     * 前两样都落到目录档那句「调用方没给 transport」，第三样是每个候选各自说「这一轮没有试调用的通道」。
     */
    fun verifyAccess(
        statuses: List<ModelRoleStatus>,
        transport: ModelVerifyTransport?,
        blockedNote: String? = null,
        nowMs: Long = 0L,
    ): ModelVerifyRun {
        val listed: ModelListNormal = if (transport == null || !transport.hasListModels) {
            ModelListNormal("failed", emptyList(), text(blockedNote).ifEmpty { NOTE_NO_TRANSPORT })
        } else {
            when (val returned = transport.listModels()) {
                is ListReturn.Raised -> normalizeList(null, returned)
                else -> normalizeList(returned, null)
            }
        }

        val candidates = pickCandidates(statuses, listed.models)
        val results = ArrayList<ModelCandidateResult>()
        val noCallChannel = transport == null || !transport.hasCallOnce
        for (candidate in candidates) {
            if (noCallChannel) {
                val note = if (transport != null) text(transport.callNote) else ""
                results.add(
                    ModelCandidateResult(
                        model = candidate.model, role = candidate.role, source = candidate.source,
                        hasConsumer = candidate.hasConsumer, pending = candidate.pending,
                        outcome = "unverified", ms = null, kind = "",
                        reason = note.ifEmpty { NOTE_NO_CALL_CHANNEL },
                    ),
                )
                continue
            }
            results.add(judgeCandidate(candidate, transport.callOnce(candidate.model, PING_PROMPT)))
        }

        val summary = ModelVerifySummary(
            tried = results.size,
            passed = results.count { it.outcome == "passed" },
            failed = results.count { it.outcome == "failed" },
            unverified = results.count { it.outcome == "unverified" },
        )
        return ModelVerifyRun(
            at = nowMs,
            listed = listed.source,
            listedReason = listed.reason,
            listedCount = listed.models.size,
            candidates = results,
            skipped = skippedRoles(statuses, candidates),
            maxCandidates = MAX_CANDIDATES,
            summary = summary,
            note = buildNote(listed.source, summary, candidates.size),
        )
    }

    /** 没跑过就说 null——「没跑过自证」与「跑了但全没过」是两件事（M3-C-079 的 `null ≠ 0`）。 */
    fun summaryOf(run: ModelVerifyRun?): ModelVerifyHealth? {
        if (run == null) return null
        return ModelVerifyHealth(
            at = run.at,
            listed = run.listed,
            tried = run.summary.tried,
            passed = run.summary.passed,
            failed = run.summary.failed,
            unverified = run.summary.unverified,
            maxCandidates = run.maxCandidates,
        )
    }
}
