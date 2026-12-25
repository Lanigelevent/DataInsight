package zcx.datainsight.platform.dataset

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.util.zip.ZipInputStream
import zcx.datainsight.vendor.stragent.ZipBudget

/**
 * 带解压预算与条目上限的 ZIP 读取（2026-12-25 安全加固）：
 * - 所有条目读取/扫描都经过 [ZipBudget]（累计解压字节上限）；
 * - 扫描风格条目时用预算流读到 EOF 再进下一条，避免 `closeEntry` 绕过预算无条件解压；
 * - 条目数上限挡“海量空条目”的 CPU 消耗。
 */
internal object SafeZip {
    const val MAX_ENTRIES = 2000
    private const val BUFFER = 8192

    fun entry(bytes: ByteArray, name: String, budget: ZipBudget = ZipBudget()): ByteArray? {
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val item = zip.nextEntry ?: return null
                val bounded = budget.open(zip)
                if (item.name == name) return bounded.readBytes()
                drain(bounded)
            }
        }
    }

    fun entries(bytes: ByteArray, maxEntries: Int = MAX_ENTRIES, budget: ZipBudget = ZipBudget()): Set<String> {
        val names = linkedSetOf<String>()
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val item = zip.nextEntry ?: break
                if (names.size >= maxEntries) throw IOException("压缩包条目数超过上限（$maxEntries）")
                names.add(item.name)
                drain(budget.open(zip))
            }
        }
        return names
    }

    private fun drain(input: InputStream) {
        val buffer = ByteArray(BUFFER)
        while (input.read(buffer) != -1) {
            // 读取即计费：由 ZipBudget 抛 IOException 中止
        }
    }
}
