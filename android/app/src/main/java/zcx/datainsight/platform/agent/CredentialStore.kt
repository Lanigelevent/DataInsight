package zcx.datainsight.platform.agent

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * 用户自备 API Key 的落盘面（批 CW-1 · `T-MODEL-DEVICE-ENTRY-1` 约束①）。
 *
 * 只用 `java.io` / `java.nio` ⇒ 整个类在 JVM 里跑得动（真临时目录、真字节读回），
 * 密码学全部走 [KeyProtector] 端口。**盘上任何时刻都不存在明文**：
 * 临时文件先收紧成只有属主可读写，再原子改名到最终名——顺序反了就会出现
 * "明文以宽权限存在过几百毫秒"那一格，那一格在产物侧是读不出来的，只能靠形状钉住。
 */
class CredentialStore(
    dir: File,
    private val protector: KeyProtector,
    /* 一个档案一个槽：默认槽沿用原文件名（老用户那把 Key 原地不动），其余按档案号分文件。
     * 落盘纪律一字不改——同一套 0600 / 原子写 / 拒写不降级，只是各存各的，互不覆盖。 */
    fileName: String = ModelCredential.FILE,
) {

    private val root: File = dir
    private val target = File(dir, fileName)

    init {
        if (!root.isDirectory && !root.mkdirs()) throw IOException("凭据目录不可用：只能落在应用私有目录")
        ownerOnlyDir(root)
    }

    /** 校验 → 加密 → 原子落盘。任何一步不成都返回带原因的结果，**不许静默**。 */
    fun save(raw: String): SaveOutcome {
        val key = CredentialRules.normalize(raw)
        CredentialRules.keyCause(key)?.let { return SaveOutcome.Rejected(it) }
        if (!protector.available) return SaveOutcome.Failed(CredentialRules.REFUSED_REASON)
        val wrapped = protector.wrap(key) ?: return SaveOutcome.Failed(CredentialRules.REFUSED_REASON)
        return try {
            val tmp = File.createTempFile("kv-", ".tmp", root)
            try {
                tmp.writeBytes(wrapped)
                ownerOnly(tmp)
                Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally {
                Files.deleteIfExists(tmp.toPath())
            }
            SaveOutcome.Saved(CredentialRules.fingerprint(key))
        } catch (e: java.io.IOException) {
            SaveOutcome.Failed("凭据没写进去：${e.javaClass.simpleName}（旧的那份没动）")
        } catch (e: java.security.GeneralSecurityException) {
            SaveOutcome.Failed("凭据没写进去：${e.javaClass.simpleName}（旧的那份没动）")
        } catch (e: IllegalStateException) {
            SaveOutcome.Failed("凭据没写进去：${e.javaClass.simpleName}（旧的那份没动）")
        }
    }

    /** 三态读回：没配过 / 配过但读不出来 / 有。前两条**绝不合并**。 */
    fun read(): KeyReceipt {
        if (!target.isFile) return KeyReceipt.Absent
        val bytes = try {
            target.readBytes()
        } catch (e: java.io.IOException) {
            return KeyReceipt.Unreadable("读不出已保存的凭据：${e.javaClass.simpleName}")
        } catch (e: SecurityException) {
            return KeyReceipt.Unreadable("读不出已保存的凭据：${e.javaClass.simpleName}")
        }
        if (bytes.isEmpty()) return KeyReceipt.Unreadable("凭据文件是空的：不把它当成「没配过」")
        if (!protector.available) return KeyReceipt.Unreadable(CredentialRules.REFUSED_REASON)
        val key = protector.unwrap(bytes) ?: return KeyReceipt.Unreadable(CredentialRules.UNREADABLE_REASON)
        CredentialRules.keyCause(key)?.let { return KeyReceipt.Unreadable(CredentialRules.wording(it)) }
        return KeyReceipt.Present(CredentialRules.fingerprint(key), key)
    }

    /** 一键清除：删完必须**读回来确认不在**——`delete()` 的返回值不等于"没了"，确认才是那句人话。 */
    fun clear(): Boolean {
        runCatching { Files.deleteIfExists(target.toPath()) }
        return !target.isFile
    }

    /**
     * 0600 的写法：先把"其他人/其他组"的读写撤干净，再只给属主加回来。
     * 顺序有意义——反过来写会有一瞬是"谁都能读"。
     *
     * ⚠ 这一套**只适用于文件**。目录要走下面那条 [ownerOnlyDir]：
     * `setExecutable(false, false)` 里那个 `false` 是"连属主一起撤"，目录没有执行位就进不去，
     * 里面一个文件都创建不了——设备实测 `createTempFile` 抛 IOException，整条保存链当场废。
     * 而这几句在 JVM（Windows）上是空操作，所以 38 条 JVM 样本一条都照不出来（D5-T-274 那一族）。
     */
    private fun ownerOnly(file: File) {
        file.setReadable(false, false)
        file.setWritable(false, false)
        file.setExecutable(false, false)
        file.setReadable(true, true)
        file.setWritable(true, true)
    }

    /** 目录要的是 0700 而不是 0600：属主那三件（读 / 写 / **执行**）一件都不能少，其余人全撤。 */
    private fun ownerOnlyDir(dir: File) {
        dir.setReadable(false, false)
        dir.setWritable(false, false)
        dir.setExecutable(false, false)
        dir.setReadable(true, true)
        dir.setWritable(true, true)
        dir.setExecutable(true, true)
    }
}
