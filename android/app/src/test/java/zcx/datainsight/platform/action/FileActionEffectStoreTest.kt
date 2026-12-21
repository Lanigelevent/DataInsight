package zcx.datainsight.platform.action

import java.io.File
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val FILE_SHA256_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val FILE_THREAD_TIMEOUT_MS = 5_000L

class FileActionEffectStoreTest {
    @get:Rule
    val temp = TemporaryFolder()

    @Test
    fun `账本跨实例重启可读且锁文件稳定`() {
        val dir = temp.newFolder("effects")
        val first = ActionEffectLedger(FileActionEffectStore(dir), clock = { 0L })
        first.start(command("i-1", "file-1"), at = 1L)
        val second = ActionEffectLedger(FileActionEffectStore(dir), clock = { 0L })
        assertEquals(ActionEffectState.STARTED, second.get("i-1")?.state)
        assertTrue(File(dir, "ledger.lock").isFile)
        assertTrue(File(dir, "ledger.json").isFile)
        assertFalse(dir.listFiles()!!.any { it.name.startsWith(".action-effects-") && it.name.endsWith(".tmp") })
    }

    @Test
    fun `事务更新失败保留旧字节且不遗留临时文件`() {
        val dir = temp.newFolder("effects")
        val store = FileActionEffectStore(dir)
        val ledger = ActionEffectLedger(store, clock = { 0L })
        ledger.start(command("i-1", "file-1"), at = 1L)
        val file = File(dir, "ledger.json")
        val before = file.readBytes()
        assertThrows(IOException::class.java) {
            store.transact<Unit> { throw IOException("注入更新失败") }
        }
        assertEquals(before.toList(), file.readBytes().toList())
        assertFalse(dir.listFiles()!!.any { it.name.startsWith(".action-effects-") && it.name.endsWith(".tmp") })
    }

    @Test(timeout = FILE_THREAD_TIMEOUT_MS)
    fun `两个存储实例并发登记无丢失`() {
        val dir = temp.newFolder("effects")
        val first = ActionEffectLedger(FileActionEffectStore(dir), clock = { 0L })
        val second = ActionEffectLedger(FileActionEffectStore(dir), clock = { 0L })
        val executor = Executors.newFixedThreadPool(2)
        val barrier = CyclicBarrier(2)
        try {
            val tasks = listOf(
                first to command("i-1", "file-1"),
                second to command("i-2", "file-2"),
            ).map { (ledger, action) ->
                executor.submit(Callable { barrier.await(FILE_THREAD_TIMEOUT_MS, TimeUnit.MILLISECONDS); ledger.start(action, at = 1L) })
            }
            tasks.forEach { it.get(FILE_THREAD_TIMEOUT_MS, TimeUnit.MILLISECONDS) }
        } finally {
            executor.shutdownNow()
        }
        assertEquals(setOf("i-1", "i-2"), first.history().map { it.invocationId }.toSet())
    }

    private fun command(invocationId: String, targetId: String) = DataActionCommand(
        invocationId = invocationId,
        verb = DataActionVerb.EXPORT,
        target = DataActionTarget(DataActionTargetType.FILE, targetId),
        contentDigest = FILE_SHA256_A,
        requestedAt = 0L,
    )

}
