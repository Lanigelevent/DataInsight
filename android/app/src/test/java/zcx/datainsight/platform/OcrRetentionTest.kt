package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 原图留存边界的判据（D3-D-056 第 5 条）。
 *
 * 尺子全部来自被验对象之外：期望写成"这个目录里最后该留下谁"这一事实，
 * 而不是"代码走到哪个分支"。三条最容易失手的形状各有正反两试：
 * **只剪自己前缀**、**双上限任一先到**、**单张超限不许挤掉好图**。
 */
class OcrRetentionTest {

    private val now = 1_800_000_000_000L
    private val hour = 3_600_000L

    private fun ours(index: Int, ageHours: Int = 1, bytes: Long = 512 * 1024) = OcrEntry(
        name = "${OcrRetention.Prefix}table-$index.jpg",
        modifiedMs = now - ageHours * hour,
        bytes = bytes,
    )

    @Test
    fun `空目录收一张小图 什么都不用剪`() {
        val plan = OcrRetention.plan(emptyList(), 512 * 1024, now)
        assertTrue(plan.accept)
        assertEquals(emptyList<String>(), plan.toDelete)
        assertEquals(1, plan.keptAfter)
        assertTrue("正常收下这句要报数量与时长，不是含糊的「已保存」", plan.reason.contains("12"))
    }

    @Test
    fun `只剪自己前缀 目录里别人的文件既不删也不占配额`() {
        val strangers = (1..20).map { OcrEntry("user-keeps-$it.jpg", now - hour, 1024) }
        val plan = OcrRetention.plan(strangers + ours(1), 1024, now)
        assertTrue(plan.accept)
        assertEquals("配额只数我们自己那一份：只有过期/超量的 di-ocr- 才可能被剪", emptyList<String>(), plan.toDelete)
    }

    @Test
    fun `天数到顶就先走 与数量是否满无关`() {
        val stale = ours(1, ageHours = 25)
        val fresh = ours(2, ageHours = 1)
        val plan = OcrRetention.plan(listOf(stale, fresh), 1024, now)
        assertTrue(plan.accept)
        assertEquals(listOf(stale.name), plan.toDelete)
    }

    @Test
    fun `恰好 24 小时不算过期 边界偏向留下`() {
        val edge = ours(1, ageHours = 24)
        val plan = OcrRetention.plan(listOf(edge), 1024, now)
        assertFalse("到点这一刻还不算过期（> 才剪）：把边界写成 >= 会让一张图在整点凭空消失", plan.toDelete.contains(edge.name))
    }

    @Test
    fun `数量满 12 张时剪掉最旧的一张腾位`() {
        val many = (1..12).map { ours(it, ageHours = it) }
        val plan = OcrRetention.plan(many, 1024, now)
        assertTrue(plan.accept)
        assertEquals(1, plan.toDelete.size)
        assertEquals("剪的必须是最旧那张", "${OcrRetention.Prefix}table-12.jpg", plan.toDelete[0])
        assertEquals(12, plan.keptAfter)
    }

    @Test
    fun `已经超量时一次剪够 不留着下次再撑`() {
        val many = (1..15).map { ours(it, ageHours = it) }
        val plan = OcrRetention.plan(many, 1024, now)
        assertEquals(4, plan.toDelete.size)
        assertEquals(12, plan.keptAfter)
    }

    @Test
    fun `单张超上限直接拒 且不为此挤掉好图`() {
        val keepers = (1..12).map { ours(it, ageHours = it) }
        val stale = ours(99, ageHours = 30)
        val plan = OcrRetention.plan(keepers + stale, OcrRetention.MaxBytes + 1, now)
        assertFalse(plan.accept)
        assertEquals("体积不合格时只顺手清过期的，一张都没过期就不许动", listOf(stale.name), plan.toDelete)
        assertTrue("原因要点名单张太大与怎么办，不能只说「存不下」", plan.reason.contains("25MB"))
    }

    @Test
    fun `恰好 25MB 收 多一字节拒`() {
        assertTrue(OcrRetention.plan(emptyList(), OcrRetention.MaxBytes, now).accept)
        assertFalse(OcrRetention.plan(emptyList(), OcrRetention.MaxBytes + 1, now).accept)
    }

    @Test
    fun `三种实话三种说法 体积与数量不共用一句`() {
        val tooBig = OcrRetention.plan(emptyList(), OcrRetention.MaxBytes + 1, now).reason
        val crowded = OcrRetention.plan((1..12).map { ours(it, ageHours = it) }, 1024, now).reason
        val plain = OcrRetention.plan(emptyList(), 1024, now).reason
        assertTrue(tooBig.contains("截出需要的那部分"))
        assertTrue(crowded.contains("旧的"))
        assertTrue(plain.contains("收下这张"))
        assertFalse("三条必须各不相同：写成同一句等于替用户把三种情况混成一团", tooBig == plain && crowded == plain)
    }

    /* 批 CR：清除入口的**运行时证明**。不是 grep 到函数名就算接线——排期点名要的是
     * "这张图真的被删掉了、别人的文件真的没动"，所以在临时目录里造出两类文件，
     * 走产品真正调用的那两个函数（[OcrImages.clearAll] / [OcrImages.pruneNames]），
     * 再看目录里最后剩下谁。 */
    private fun tempDir(tag: String): java.io.File =
        java.nio.file.Files.createTempDirectory("ocr-retention-$tag").toFile().apply { deleteOnExit() }

    @Test
    fun `清除入口一次删光我们自己那一份 用户的文件一张不动`() {
        val root = tempDir("clear")
        val ours = (1..3).map { java.io.File(root, "${OcrRetention.Prefix}table-$it.jpg").apply { writeText("x") } }
        val strangers = listOf(
            java.io.File(root, "user-notes.jpg").apply { writeText("keep") },
            java.io.File(root, "readme.txt").apply { writeText("keep") },
        )
        assertEquals(3, OcrImages.clearAll(root))
        ours.forEach { assertFalse("我们的图没被删掉：${it.name}", it.exists()) }
        strangers.forEach { assertTrue("清除把用户的文件一起删了：${it.name}", it.exists()) }
    }

    @Test
    fun `按名字删挡住路径穿越与不该我们管的名字`() {
        val root = tempDir("names")
        val outside = java.io.File(root.parentFile, "ocr-retention-outside.jpg").apply { writeText("keep"); deleteOnExit() }
        val target = java.io.File(root, "${OcrRetention.Prefix}one.jpg").apply { writeText("x") }
        val stranger = java.io.File(root, "user.jpg").apply { writeText("keep") }
        OcrImages.pruneNames(root, listOf("../${outside.name}", "user.jpg", target.name))
        assertTrue("名字里带 .. 的也去删了：越界读到目录外面", outside.exists())
        assertTrue("不是我们前缀的被删了", stranger.exists())
        assertFalse("该删的那张没删：确认/放弃后副本还留着", target.exists())
    }

    @Test
    fun `清除报的是真的删掉的张数 目录项不算一张`() {
        val root = tempDir("count")
        java.io.File(root, "${OcrRetention.Prefix}a.jpg").writeText("x")
        java.io.File(root, "${OcrRetention.Prefix}dir.jpg").mkdirs()
        assertEquals(1, OcrImages.clearAll(root))
    }
}
