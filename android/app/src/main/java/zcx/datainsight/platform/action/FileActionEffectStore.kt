package zcx.datainsight.platform.action

import java.io.File
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.util.concurrent.ConcurrentHashMap

class FileActionEffectStore(private val dir: File) : ActionEffectStore {
    init {
        require(dir.isDirectory || dir.mkdirs()) { "效果账本目录不可用" }
    }

    @Synchronized
    override fun <T> transact(update: (String) -> ActionEffectStoreUpdate<T>): T {
        val key = dir.canonicalPath
        synchronized(processLocks.computeIfAbsent(key) { Any() }) {
            Files.createDirectories(dir.toPath())
            val ledger = File(dir, "ledger.json")
            val lock = File(dir, "ledger.lock")
            FileChannel.open(lock.toPath(), StandardOpenOption.CREATE, StandardOpenOption.WRITE).use { channel ->
                channel.lock().use {
                    val current = if (ledger.isFile) String(Files.readAllBytes(ledger.toPath()), Charsets.UTF_8) else ""
                    val result = update(current)
                    if (result.text != current) writeAtomically(ledger.toPath(), result.text)
                    return result.value
                }
            }
        }
    }

    private fun writeAtomically(target: Path, text: String) {
        val parent = requireNotNull(target.parent) { "效果账本必须落在目录下" }
        val tmp = Files.createTempFile(parent, ".action-effects-", ".tmp")
        try {
            FileChannel.open(tmp, StandardOpenOption.WRITE).use { channel ->
                channel.write(ByteBuffer.wrap(text.toByteArray(Charsets.UTF_8)))
                channel.force(true)
            }
            Files.move(tmp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            Files.deleteIfExists(tmp)
        }
    }

    companion object {
        private val processLocks = ConcurrentHashMap<String, Any>()
    }
}
