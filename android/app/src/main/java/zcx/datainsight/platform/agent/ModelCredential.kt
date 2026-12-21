package zcx.datainsight.platform.agent

import zcx.datainsight.platform.dataset.DatasetHashes

/**
 * 用户自备 API Key 的**决策层**（批 CW-1 · `T-MODEL-DEVICE-ENTRY-1` 约束①）。
 * 零 Android import（照 `DeviceCap` / `OcrRetention` 纪律）⇒ 校验、措辞、脱敏下限全在 JVM 问得到。
 *
 * **为什么 Key 允许落盘**：D7 记明用户已授权把"Key 不落盘"这条例外扩到**用户自己的** API Key。
 * 例外换来的是四条条件，一条都不许少：应用私有目录、0600、原子写、一键清除，
 * 并且**不进诊断包 / 不进 `/health` / 不进日志 / 不进报告**（后三条的产物侧读数是 CW 第三刀）。
 *
 * **盘上只放密文**（批 CW-1 定口径）：保护密钥由 AndroidKeyStore 生成且**不可导出**，
 * 本层只管"什么时候许写、写不出来说什么话"，密码学本身在 `cap/device/KeystoreProtector`。
 * 查过的主流口径（见 D4 批 CW-1 一节的出处）里有一条容易漏的耦合：
 * **密文与 Keystore 里的保护密钥必须当一个整体**——只把密文备份到另一台设备是解不开的，
 * 所以 `allowBackup=false` 不是可选项（`AndroidManifest.xml:21` 现状如此，由判据钉住不许漂）。
 * 推论：**解不开就点名要求重填，绝不退回明文落盘**——"降级成明文"在这条口径下不是可用性，是撒谎。
 */
object ModelCredential {

    /** 凭据文件名与所在子目录：单独一个目录，**不与 agent/prefs 混放**（别的读取方不该顺手扫到它）。 */
    const val FILE = "model-key"
    const val DIR = "credential"

    /** 短得不像真 Key 的门槛——低于它就当场拒收，而不是发出去拿一个 401 让用户猜。 */
    const val MIN_KEY = 12

    /** 指纹取 sha256 前 12 位：够说"换过没有"，不够反推内容。 */
    const val FINGERPRINT_LEN = 12
}

/** Key 本身不合格的三档（地址那一档不在这里——它只有一份口径，见 `ModelUrl.checked`）。 */
enum class KeyCause { BLANK, HAS_SPACE, TOO_SHORT }

/** 整张接入表单的校验结果。三个字段各说各的话，**不合并成一句"配置不完整"**。 */
data class FormCheck(val addressReason: String?, val modelReason: String?, val keyReason: KeyCause?) {
    val ready: Boolean get() = addressReason == null && modelReason == null && keyReason == null
}

/** 落盘结果：写成了（只交指纹出来）/ 没写（带原因）/ 写坏了（当场说，不假装成功）。没有"写了一半"这一档。 */
sealed class SaveOutcome {
    data class Saved(val fingerprint: String) : SaveOutcome()
    data class Rejected(val cause: KeyCause) : SaveOutcome()
    data class Failed(val reason: String) : SaveOutcome()
}

/**
 * 密码学那一半的**端口**（实现在 `cap/device/KeystoreProtector.kt`，本层不碰 javax.crypto）。
 *
 * 形状故意取"整包字节"而不是"密钥 + IV 分开交"：IV 怎么摆是实现的私事，
 * 以后换 StrongBox 或换算法不许动存储层，也不许把密钥材料递到纯层来（那才是真泄漏面）。
 */
interface KeyProtector {
    /** 保护密钥此刻可用吗？false ⇒ 存储层**拒写**，绝不降级成明文落盘。 */
    val available: Boolean

    /** 加密整包（含实现自定的 IV 前缀）；失败返回 null——不许抛出去把界面崩掉。 */
    fun wrap(plain: String): ByteArray?

    /** 解回明文；解不开返回 null ⇒ 调用方按"读不出来"那一档说话，不折成"没配过"。 */
    fun unwrap(bytes: ByteArray): String?
}

/**
 * 读回三态（C-079）：**没配过**、**配过但读不出来**、**有**。
 * 前两条绝不合并——"这一档没接"与"接了但读失败"是两句不同的话，
 * 混成一句会把"文件被外部改坏"洗成"用户没配"，用户就会去重填一把本来好好的 Key。
 */
sealed class KeyReceipt {
    object Absent : KeyReceipt()
    data class Unreadable(val reason: String) : KeyReceipt()
    data class Present(val fingerprint: String, val key: String) : KeyReceipt()
}

/** 校验与措辞：承诺住纯层，界面只念这里出来的句子。 */
object CredentialRules {

    /** 粘贴带进来的首尾空白按一次 trim 处理，并**只在这一处**——指纹、落盘、发请求吃的是同一个值。 */
    fun normalize(raw: String): String = raw.trim()

    fun keyCause(raw: String): KeyCause? {
        val key = normalize(raw)
        return when {
            key.isEmpty() -> KeyCause.BLANK
            key.any(Char::isWhitespace) -> KeyCause.HAS_SPACE
            key.length < ModelCredential.MIN_KEY -> KeyCause.TOO_SHORT
            else -> null
        }
    }

    /**
     * 表单级校验。**地址那一半委托给 `ModelUrl`**：本仓不许出现第二份 https / 登录信息 / 查询参数的规则
     * （`D5-T-230` / `D5-T-237` 那一族：同一件事两处各写一遍，早晚一边改一边没改）。
     */
    fun check(baseUrl: String, model: String, key: String): FormCheck {
        val address = (ModelUrl.checked(baseUrl) as? ModelUrl.Checked.Bad)?.reason
        val name = normalize(model)
        return FormCheck(address, if (name.isEmpty()) "模型名还没填：没有它就发不出请求。" else null, keyCause(key))
    }

    fun wording(cause: KeyCause): String = when (cause) {
        KeyCause.BLANK -> "还没填 Key：这条通道就用不了，界面会照实说没配，不会假装能出报告。"
        KeyCause.HAS_SPACE -> "Key 中间有空格或换行：多半是复制时带进来的，请只贴 Key 本身。"
        KeyCause.TOO_SHORT -> "这把 Key 短得不像真的（少于 ${ModelCredential.MIN_KEY} 位）：先确认没被截断。"
    }

    fun fingerprint(key: String): String = DatasetHashes.sha(key).take(ModelCredential.FINGERPRINT_LEN)

    /** 界面与日志只许念这个。出现明文就是泄漏，不管它来自哪一层。 */
    fun display(fingerprint: String): String = "尾号 ${fingerprint.take(4)}"

    /**
     * 三态各自的那句话（**措辞只在这一处**：存储层与界面都不许再写一份，
     * 否则"读不出来"与"没配过"这两句会在两个文件里各自漂移——那正是本仓反复立案的形状）。
     */
    fun status(receipt: KeyReceipt): String = when (receipt) {
        is KeyReceipt.Present -> "已配置（${display(receipt.fingerprint)}）"
        is KeyReceipt.Unreadable -> receipt.reason
        KeyReceipt.Absent -> "没配过：这条通道现在用不了，界面不会假装能出报告。"
    }

    /** 这把 Key 能不能当**脱敏替换表的锚点子串**：这一条不在本仓判——
     * 权威是引擎侧 `stepx/lib/diagnostics.js` 的 `looksLikeCredential`（长度下限 + 通用词黑名单 + 按长度倒序替换），
     * 本仓再写一份 `redactAnchor` 就是第二处真值，而且它今天没有任何消费者
     * （用户的 Key 只进请求头，不进引擎的替换表）。批 CW-3 现读后删掉这个占位函数，
     * 由判据 `credential-zero-leak` 反过来钉"依赖的那份下限仍在场"。 */

    /** 拒写那一档要说出口的话（承诺住纯层）：**不写 ≠ 写坏了**，前者是选择，后者是故障。 */
    const val REFUSED_REASON = "这台设备上的密钥库此刻不可用 ⇒ 没有把 Key 写成明文。要么先处理设备状态，要么这条通道这一轮用不了。"

    /** 解不开那一档：点名"读不出来"并要求重填，**不折成"没配过"**（C-079）。 */
    const val UNREADABLE_REASON = "已保存的凭据解不开了（多半是设备侧的保护密钥换了）：请重填一次 Key，旧的那份会被覆盖。"
}
