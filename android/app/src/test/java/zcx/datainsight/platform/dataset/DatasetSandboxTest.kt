package zcx.datainsight.platform.dataset

import com.stragent.core.dataset.summarizeColumn
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNoException
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.FileTime

/** 各 suite 独立临时根，由 JUnit 在所有退出路径清理，不触碰真实沙箱。 */
class SandboxTestFiles : TestRule {
    private val temporary = TemporaryFolder()

    override fun apply(base: Statement, description: Description): Statement = temporary.apply(base, description)

    fun directory(): File = temporary.newFolder()

    fun node(name: String = "销售.csv", value: Any = 10): JSONObject = JSONObject()
        .put("name", name).put("importedAt", 42L).put("sourceRows", 1).put("columns", JSONArray(listOf("门店", "金额")))
        .put("rows", JSONArray().put(JSONArray(listOf("A店", value))))

    fun source(dir: File, id: String, data: JSONObject = node()): File = File(dir, "$id.json").apply {
        writeText(data.toString(), Charsets.UTF_8)
    }

    fun imported(sb: DatasetSandbox, now: Long = 1, id: String? = null): DatasetEntry =
        (sb.import("销售.csv", "门店,金额\nA店,$now\n", now, keepId = id) as ImportResult.Ok).entry

    fun link(link: Path, target: Path) {
        try {
            Files.createSymbolicLink(link, target)
        } catch (e: UnsupportedOperationException) {
            assumeNoException("当前文件系统不支持符号链接", e)
        } catch (e: IOException) {
            assumeNoException("当前 Windows 会话没有创建符号链接权限", e)
        }
    }
}

class DatasetSandboxTest {
    @get:Rule val temporary = TemporaryFolder()

    @Test
    fun `金标七份原文保存且全量读回`() {
        val golden = File("src/test/resources/golden").absoluteFile
        val files = golden.listFiles { x -> x.name.endsWith(".csv") }
        assertNotNull("金标目录缺失不能静默跳过", files)
        assertEquals(7, files!!.size)
        val directory = temporary.newFolder()
        val sb = DatasetSandbox(directory)
        files.forEach { file ->
            val text = file.readText(Charsets.UTF_8)
            val result = sb.import(file.name, text, 1) as ImportResult.Ok
            val ds = sb.load(result.entry.id)!!
            assertEquals(file.name, text.trimEnd('\n').split('\n').size - 1, ds.rows.size)
            assertEquals(result.entry.columns, ds.columns.size)
            assertEquals(text, JSONObject(File(directory, "${result.entry.id}.json").readText()).getString("rawCSV"))
            assertFalse(ds.truncated)
        }
        assertEquals(7, sb.list().size)
        assertTrue(sb.list().problems.isEmpty())
    }

    @Test
    fun `只有表头或空文本被拒绝并说明原因`() {
        val sb = DatasetSandbox(temporary.newFolder())
        listOf("列一,列二\n", "").forEach { csv ->
            val result = sb.import("empty.csv", csv, 1) as ImportResult.Rejected
            assertTrue(result.reason.isNotBlank())
        }
        assertTrue(sb.list().isEmpty())
    }

    @Test
    fun `一万零一行的合计包含最后一行且没有抽样`() {
        val directory = temporary.newFolder()
        val sb = DatasetSandbox(directory)
        val csv = buildString {
            append("金额\n")
            repeat(10_000) { append("1\n") }
            append("1000\n")
        }
        val result = sb.import("全量.csv", csv, 1) as ImportResult.Ok
        val dataset = sb.load(result.entry.id)!!
        assertEquals(10_001, dataset.rows.size)
        assertEquals(10_001, dataset.sourceRows)
        assertEquals(11_000.0, summarizeColumn(dataset, 0).sum!!, 0.0)
        assertFalse(dataset.truncated)
        assertNull(dataset.sampling)
        assertEquals(csv, JSONObject(File(directory, "${result.entry.id}.json").readText()).getString("rawCSV"))
    }

    @Test
    fun `删除后无任何版本复活`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val entry = sb.import("x.csv", "a\n1\n", 1) as ImportResult.Ok
        assertTrue(sb.remove(entry.entry.id))
        assertNull(sb.load(entry.entry.id))
        assertFalse(sb.remove(entry.entry.id))
        assertTrue(sb.list().isEmpty())
    }

    @Test
    fun `尾部多余单元格短行重名重头及未闭合引号都拒绝`() {
        val directory = temporary.newFolder()
        val sb = DatasetSandbox(directory)
        val cases = listOf(
            "a,b\n1,2,不能丢\n" to "数据行 1",
            "a,b\n1\n" to "数据行 1",
            "a,a\n1,2\n" to "重复列名",
            "a,b\n1,2\na,b\n" to "数据行 2",
            "a,b\n1,\"尾部没闭合\n" to "引号",
        )
        cases.forEach { (text, reason) ->
            val result = sb.import("拒绝.csv", text, 1) as ImportResult.Rejected
            assertTrue(result.reason, result.reason.contains(reason))
        }
        assertTrue(directory.listFiles()!!.isEmpty())
    }

    @Test
    fun `CSV TSV BOM 引号换行和尾部空格原文保持不变`() {
        val directory = temporary.newFolder()
        val sb = DatasetSandbox(directory)
        val texts = listOf("\uFEFF门店\t备注\r\nA店\t尾部空格  \r\n", "a,b\n1,\"含,逗号\n含\"\"引号\"\n")
        texts.forEachIndexed { index, text ->
            val result = sb.import("格式$index", text, index.toLong()) as ImportResult.Ok
            assertEquals(text, JSONObject(File(directory, "${result.entry.id}.json").readText()).getString("rawCSV"))
            assertEquals(1, sb.load(result.entry.id)!!.rows.size)
        }
    }
}

class DatasetSandboxPathTest {
    @get:Rule val fixture = SandboxTestFiles()

    @Test
    fun `全部 id 入口阻止点点斜杠且不能删除沙箱外文件`() {
        val root = fixture.directory()
        val directory = File(root, "sandbox")
        val sb = DatasetSandbox(directory)
        val outside = File(root, "victim.csv").apply { writeText("必须保留") }
        val meta = File(root, "victim.meta.json").apply { writeText("必须保留元数据") }
        listOf("../victim", "..\\victim", "/victim", "ds_ABCDEF012345", "ds_123", "ds_0123456789ab\n").forEach { id ->
            assertThrows(IllegalArgumentException::class.java) { sb.load(id) }
            assertThrows(IllegalArgumentException::class.java) { sb.contains(id) }
            assertThrows(IllegalArgumentException::class.java) { sb.remove(id) }
            val result = sb.import("bad.csv", "a\n1\n", 1, keepId = id) as ImportResult.Rejected
            assertTrue(result.reason.contains("非法数据集编号"))
        }
        assertEquals("必须保留", outside.readText())
        assertEquals("必须保留元数据", meta.readText())
        assertTrue(directory.listFiles()!!.isEmpty())
    }

    @Test
    fun `显式 keepId 导入不会偷换编号`() {
        val sb = DatasetSandbox(fixture.directory())
        val id = "ds_0123456789ab"
        assertEquals(id, fixture.imported(sb, id = id).id)
        assertTrue(sb.contains(id))
        assertEquals(listOf(id), sb.list().map { it.id })
    }

    @Test
    fun `目录创建失败和运行中目录消失必须大声失败`() {
        val root = fixture.directory()
        val blocked = File(root, "blocked").apply { writeText("不是目录") }
        assertThrows(Exception::class.java) { DatasetSandbox(File(blocked, "child")) }
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        assertTrue(directory.delete())
        assertThrows(Exception::class.java) { sb.list() }
        assertThrows(Exception::class.java) { sb.load("ds_0123456789ab") }
    }

    @Test
    fun `数据文件符号链接不可读不可覆盖不可删除且 list 点名`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val external = File(fixture.directory(), "external.json").apply { writeText("保留原件") }
        val id = "ds_0123456789ab"
        fixture.link(File(directory, "$id.json").toPath(), external.toPath())
        assertThrows(IllegalArgumentException::class.java) { sb.load(id) }
        assertThrows(IllegalArgumentException::class.java) { sb.contains(id) }
        assertThrows(IllegalArgumentException::class.java) { sb.remove(id) }
        assertEquals(id, sb.list().problems.single().file)
        assertTrue(sb.import("new.csv", "a\n1\n", 1, keepId = id) is ImportResult.Rejected)
        assertEquals("保留原件", external.readText())
        assertTrue(Files.isSymbolicLink(File(directory, "$id.json").toPath()))
    }

    /**
     * D7 `T-SANDBOX-ORPHAN-DEADEND-1`：删除非原子 ⇒ 崩溃窗口能留下孤儿（这里造的是 `.csv` 在场而
     * `.json` / `.meta.json` 缺席）。既有设计是「有损坏件时不接受新件、原件一件不动」
     * （`损坏的迁移保全件…` 与 `事务元数据类型损坏…` 两格钉着），本批**不反它**；
     * 反的是两句：① 那句文案只说"拒绝自动淘汰"而实际拦的是导入；② 界面上没有出路 ⇒ 永久卡死。
     * 所以这里钉「文案逐字对齐」＋「清掉孤儿之后导入恢复」（出路真的能走）。
     */
    @Test
    fun `孤儿件在场时导入被拒的文案点名拦的是导入且清掉之后恢复`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val orphan = "ds_0123456789ab"
        val orphanCsv = File(directory, "$orphan.csv").apply { writeText("a\n1\n", Charsets.UTF_8) }
        val before = orphanCsv.readText(Charsets.UTF_8)
        assertTrue("前提：这一枚孤儿要让 list 点名", sb.list().problems.any { it.file == orphan })

        val blocked = sb.import("new.csv", "b\n2\n", 2)
        assertTrue("有损坏件时不接受新件（既有设计）", blocked is ImportResult.Rejected)
        val reason = (blocked as ImportResult.Rejected).reason
        assertTrue("文案要说清拦的是导入，不只是淘汰：$reason", reason.contains("导入被拒绝"))
        assertTrue("文案要逐件点名：$reason", reason.contains(orphan))
        assertEquals("孤儿原件字节不动", before, orphanCsv.readText(Charsets.UTF_8))

        // 出路：清掉这一件（数据集页那颗「清掉这一件」走的就是 remove 的三件口径），之后导入恢复
        File(directory, "$orphan.csv").delete()
        assertTrue("清掉之后 list 不再点名", sb.list().problems.isEmpty())
        val after = sb.import("new.csv", "b\n2\n", 3)
        assertTrue("清掉孤儿之后导入必须恢复（否则就是永久卡死）：${(after as? ImportResult.Rejected)?.reason}", after is ImportResult.Ok)
        assertNotNull(sb.load((after as ImportResult.Ok).entry.id))
    }

    @Test
    fun `没有孤儿时自动淘汰照常（既有设计不许被文案改动带偏）`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory, max = 1)
        val first = fixture.imported(sb, now = 1)
        assertTrue(sb.list().problems.isEmpty())
        val second = sb.import("new.csv", "b\n2\n", 2) as ImportResult.Ok
        assertEquals("上限 1 ⇒ 旧那份该被淘汰", listOf(first.id), second.evicted)
        assertNull(sb.load(first.id))
        assertNotNull(sb.load(second.entry.id))
    }

    @Test
    fun `根目录和父目录符号链接拒绝而不跟随逃逸`() {
        val root = fixture.directory()
        val external = fixture.directory()
        val link = File(root, "linked")
        fixture.link(link.toPath(), external.toPath())
        assertThrows(IllegalArgumentException::class.java) { DatasetSandbox(link) }
        assertThrows(IllegalArgumentException::class.java) { DatasetSandbox(File(link, "child")) }
        assertFalse(File(external, "child").exists())
    }
}

class DatasetSandboxTransactionTest {
    @get:Rule val fixture = SandboxTestFiles()

    @Test
    fun `原子替换失败保留旧版本的 CSV 名称时间和元数据不发生部分更新`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = fixture.imported(sb).id
        val file = File(directory, "$id.json")
        val original = file.readBytes()
        val failing = DatasetSandbox(directory, mover = { _, _ -> throw IOException("模拟 ATOMIC_MOVE 失败") })
        val result = failing.import("新名字.csv", "门店,金额\nB店,999\n", 999, keepId = id) as ImportResult.Rejected
        assertTrue(result.reason.contains("ATOMIC_MOVE"))
        assertTrue(original.contentEquals(file.readBytes()))
        val dataset = DatasetSandbox(directory).load(id)!!
        assertEquals("销售.csv", dataset.name)
        assertEquals(1L, dataset.importedAt)
        assertEquals("1", dataset.rows.single()[1])
        assertEquals(listOf("$id.json"), directory.list()!!.toList())
    }

    @Test
    fun `新导入提交失败不会先淘汰原有数据`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory, max = 1)
        val old = fixture.imported(sb).id
        val original = File(directory, "$old.json").readBytes()
        val failing = DatasetSandbox(directory, max = 1, mover = { _, _ -> throw IOException("提交失败") })
        assertTrue(failing.import("new.csv", "a\n9\n", 2) is ImportResult.Rejected)
        assertEquals(listOf(old), sb.list().map { it.id })
        assertTrue(original.contentEquals(File(directory, "$old.json").readBytes()))
    }

    @Test
    fun `旧双文件读取后事务升级且删除不复活旧版本`() {
        val directory = fixture.directory()
        val id = "ds_0123456789ab"
        val csv = "a,b\n1,2\n"
        File(directory, "$id.csv").writeText(csv)
        File(directory, "$id.meta.json").writeText(DatasetSandbox.metaJson(DatasetEntry(id, "旧名字", 42, 1, 2)))
        val sb = DatasetSandbox(directory)
        val ds = sb.load(id)!!
        assertEquals("旧名字", ds.name)
        assertEquals(42L, ds.importedAt)
        val record = JSONObject(File(directory, "$id.json").readText())
        assertEquals(1, record.getInt("schema"))
        assertEquals(csv, record.getString("rawCSV"))
        assertTrue(sb.remove(id))
        assertTrue(directory.listFiles()!!.isEmpty())
        assertNull(sb.load(id))
    }

    @Test
    fun `旧记录升级失败原件都在且清单明确报告失败`() {
        val directory = fixture.directory()
        val id = "ds_0123456789ab"
        val csv = File(directory, "$id.csv").apply { writeText("a\n1\n") }
        val meta = File(directory, "$id.meta.json").apply {
            writeText(DatasetSandbox.metaJson(DatasetEntry(id, "old", 42, 1, 1)))
        }
        val before = meta.readBytes()
        val sb = DatasetSandbox(directory, mover = { _, _ -> throw IOException("迁入事务失败") })
        assertThrows(DatasetCorruptionException::class.java) { sb.load(id) }
        assertTrue(before.contentEquals(meta.readBytes()))
        assertEquals("a\n1\n", csv.readText())
        assertFalse(File(directory, "$id.json").exists())
        assertTrue(sb.list().problems.single().reason.contains("迁入事务失败"))
    }

    @Test
    fun `损坏元数据和 csv meta 混版不能当空库也不能被淘汰`() {
        val directory = fixture.directory()
        val id = "ds_0123456789ab"
        val csv = File(directory, "$id.csv").apply { writeText("a\n1\n") }
        val meta = File(directory, "$id.meta.json").apply { writeText("{坏元数据") }
        val sb = DatasetSandbox(directory, max = 1)
        val result = sb.import("new.csv", "a\n9\n", 2) as ImportResult.Rejected
        assertTrue(result.reason.contains(id))
        assertEquals(id, sb.list().problems.single().file)
        assertThrows(DatasetCorruptionException::class.java) { sb.load(id) }
        assertEquals("{坏元数据", meta.readText())
        assertTrue(csv.isFile)
        meta.writeText(DatasetSandbox.metaJson(DatasetEntry(id, "混版", 42, 2, 1)))
        assertTrue(sb.list().problems.single().reason.contains("混版"))
        assertTrue(sb.import("new.csv", "a\n9\n", 2) is ImportResult.Rejected)
    }

    @Test
    fun `损坏的迁移保全标注不能降级为可淘汰普通件`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory, max = 1)
        val id = "ds_0123456789ab"
        fixture.source(node, id)
        NodeDatasetMigration.migrate(node, sb, directory)
        val file = File(directory, "$id.json")
        file.writeText(JSONObject(file.readText()).put("preserved", false).toString())
        val original = file.readBytes()
        assertThrows(DatasetCorruptionException::class.java) { sb.load(id) }
        assertTrue(sb.list().problems.single().reason.contains("保全标注"))
        assertTrue(sb.import("new", "a\n9\n", 9) is ImportResult.Rejected)
        assertTrue(NodeDatasetMigration.migrate(node, sb, directory).failed.isNotEmpty())
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
        assertTrue(original.contentEquals(file.readBytes()))
    }

    @Test
    fun `事务元数据类型损坏不会静默返回 null 或自动淘汰`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory, max = 1)
        val id = fixture.imported(sb).id
        val file = File(directory, "$id.json")
        file.writeText(JSONObject(file.readText()).put("importedAt", "42").toString())
        val bytes = file.readBytes()
        assertThrows(DatasetCorruptionException::class.java) { sb.contains(id) }
        assertThrows(DatasetCorruptionException::class.java) { sb.load(id) }
        assertEquals(id, sb.list().problems.single().file)
        assertTrue(sb.import("new.csv", "a\n9\n", 2) is ImportResult.Rejected)
        assertTrue(bytes.contentEquals(file.readBytes()))
    }
}

class DatasetSandboxRetentionTest {
    @get:Rule val fixture = SandboxTestFiles()

    @Test
    fun `本地导入超过默认二十份淘汰最久未用件`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val ids = (1..20).map { now ->
            fixture.imported(sb, now.toLong()).id.also { id ->
                Files.setLastModifiedTime(File(directory, "$id.json").toPath(), FileTime.fromMillis(now * 1000L))
            }
        }
        val result = sb.import("第21份", "a\n999\n", 21) as ImportResult.Ok
        assertEquals(listOf(ids.first()), result.evicted)
        assertEquals(20, sb.list().size)
        assertFalse(sb.contains(ids.first()))
        assertTrue(ids.drop(1).all { sb.contains(it) })
    }

    @Test
    fun `读更新 LRU 盘点不改 LRU`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory, max = 2)
        val first = fixture.imported(sb, 1).id
        val second = fixture.imported(sb, 2).id
        Files.setLastModifiedTime(File(directory, "$first.json").toPath(), FileTime.fromMillis(1))
        Files.setLastModifiedTime(File(directory, "$second.json").toPath(), FileTime.fromMillis(2))
        sb.list()
        assertEquals(1L, File(directory, "$first.json").lastModified())
        sb.load(first)
        val result = sb.import("third", "a\n3\n", 3) as ImportResult.Ok
        assertEquals(listOf(second), result.evicted)
        assertTrue(sb.contains(first))
    }

    @Test
    fun `混合库只淘汰本地件不淘汰更旧的迁移件`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory, max = 2)
        val protected = "ds_0123456789ab"
        fixture.source(node, protected)
        NodeDatasetMigration.migrate(node, sb, directory)
        Files.setLastModifiedTime(File(directory, "$protected.json").toPath(), FileTime.fromMillis(1))
        val local = fixture.imported(sb).id
        val result = sb.import("new", "a\n3\n", 3) as ImportResult.Ok
        assertEquals(listOf(local), result.evicted)
        assertTrue(sb.contains(protected))
        assertTrue(sb.list().first { it.id == protected }.preserved)
    }

    @Test
    fun `二十一份迁移保全全部保留容量冲突拒绝本地新导入`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val ids = (1..21).map { "ds_%012x".format(it) }
        ids.forEach { fixture.source(node, it) }
        val originals = node.listFiles()!!.associate { it.name to it.readText() }
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(report.failed.toString(), report.failed.isEmpty())
        assertEquals(ids.toSet(), report.migrated.toSet())
        assertEquals(21, sb.list().size)
        assertTrue(sb.list().all { it.preserved })
        assertTrue(ids.all { sb.contains(it) })
        val rejected = sb.import("new", "a\n22\n", 22) as ImportResult.Rejected
        assertTrue(rejected.reason.contains("容量 20 冲突"))
        assertEquals(21, sb.list().size)
        assertEquals(originals, node.listFiles()!!.associate { it.name to it.readText() })
    }
}

class NodeDatasetMigrationResumeTest {
    @get:Rule val fixture = SandboxTestFiles()

    @Test
    fun `坏 JSON 不写完成修复后续跑只补失败件且保留 id`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val good = "ds_0123456789ab"
        val bad = "ds_aaaaaaaaaaaa"
        fixture.source(node, good)
        val broken = File(node, "$bad.json").apply { writeText("{坏 json") }
        File(node, "notes.json").writeText("{}")
        val first = NodeDatasetMigration.migrate(node, sb, directory)
        assertEquals(listOf(good), first.migrated)
        assertEquals(listOf("$bad.json"), first.failed.map { it.first })
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
        assertEquals("{坏 json", broken.readText())
        val successfulBytes = File(directory, "$good.json").readBytes()
        broken.writeText(fixture.node().toString())
        val resumed = NodeDatasetMigration.migrate(node, sb, directory)
        assertEquals(listOf(bad), resumed.migrated)
        assertEquals(listOf(good), resumed.skipped)
        assertTrue(resumed.failed.isEmpty())
        assertTrue(successfulBytes.contentEquals(File(directory, "$good.json").readBytes()))
        assertTrue(JSONObject(File(directory, NodeDatasetMigration.MARKER).readText()).getBoolean("completed"))
        assertEquals(setOf(good, bad), sb.list().map { it.id }.toSet())
        assertTrue(NodeDatasetMigration.migrate(node, sb, directory).alreadyDone)
    }

    @Test
    fun `已经完成也重检源摘要且不能覆盖同 id 新版本`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        val source = fixture.source(node, id)
        NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(sb.import("本地新版", "门店,金额\nB店,999\n", 999, keepId = id) is ImportResult.Ok)
        val updated = File(directory, "$id.json").readBytes()
        val rerun = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(rerun.alreadyDone)
        assertEquals(listOf(id), rerun.skipped)
        assertTrue(updated.contentEquals(File(directory, "$id.json").readBytes()))
        source.writeText(fixture.node(value = 888).toString())
        val changed = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(changed.failed.single().second.contains("其他版本"))
        assertFalse(changed.alreadyDone)
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
        assertTrue(updated.contentEquals(File(directory, "$id.json").readBytes()))
    }

    @Test
    fun `没有源目录视为无事可搬且绝不创建假 completed`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val node = File(fixture.directory(), "missing")
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertFalse(report.alreadyDone)
        assertTrue(report.migrated.isEmpty())
        /* 全新安装没有旧引擎库：不报"没搬成"，也不凭空造 completed。 */
        assertTrue(report.failed.isEmpty())
        assertTrue(sb.list().isEmpty())
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
        assertFalse(node.exists())
        File(directory, NodeDatasetMigration.MARKER).writeText("migrated=1 failed=1\n")
        assertFalse(NodeDatasetMigration.migrate(node, sb, directory).alreadyDone)
    }

    @Test
    fun `源路径在场但不是目录照实记失败`() {
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val node = File(fixture.directory(), "data").apply { writeText("not a dir") }
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertFalse(report.alreadyDone)
        assertTrue(report.failed.isNotEmpty())
    }

    @Test
    fun `旧失败 marker 不能阻止补迁`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        fixture.source(node, id)
        File(directory, NodeDatasetMigration.MARKER).writeText("migrated=0 failed=1\n")
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertEquals(listOf(id), report.migrated)
        assertFalse(report.alreadyDone)
        assertTrue(sb.contains(id))
    }

    @Test
    fun `数据提交后 receipt 失败可恢复而不重写数据`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val id = "ds_0123456789ab"
        fixture.source(node, id)
        val failing = DatasetSandbox(directory, mover = { from, to ->
            if (to.fileName.toString() == NodeMigrationReceipts.FILE) throw IOException("receipt 提交失败")
            AtomicDatasetFiles.replace(from, to)
        })
        val first = NodeDatasetMigration.migrate(node, failing, directory)
        assertTrue(first.failed.single().second.contains("receipt 提交失败"))
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
        val data = File(directory, "$id.json").readBytes()
        val resumed = NodeDatasetMigration.migrate(node, DatasetSandbox(directory), directory)
        assertTrue(resumed.failed.isEmpty())
        assertTrue(resumed.migrated.isEmpty())
        assertEquals(listOf(id), resumed.skipped)
        assertTrue(data.contentEquals(File(directory, "$id.json").readBytes()))
        val receipts = JSONObject(File(directory, NodeMigrationReceipts.FILE).readText()).getJSONArray("receipts")
        assertTrue(receipts.getString(0).startsWith("$id:"))
        assertEquals(1, receipts.length())
    }

    @Test
    fun `completed 写失败不丢已迁移清单且重跑不重写数据`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val id = "ds_0123456789ab"
        fixture.source(node, id)
        val failing = DatasetSandbox(directory, mover = { from, to ->
            if (to.fileName.toString() == NodeDatasetMigration.MARKER) throw IOException("标记提交失败")
            AtomicDatasetFiles.replace(from, to)
        })
        val report = NodeDatasetMigration.migrate(node, failing, directory)
        assertEquals(listOf(id), report.migrated)
        assertEquals(NodeDatasetMigration.MARKER, report.failed.single().first)
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
        val bytes = File(directory, "$id.json").readBytes()
        val resumed = NodeDatasetMigration.migrate(node, DatasetSandbox(directory), directory)
        assertTrue(resumed.failed.isEmpty())
        assertEquals(listOf(id), resumed.skipped)
        assertTrue(bytes.contentEquals(File(directory, "$id.json").readBytes()))
    }

    @Test
    fun `目标目录不一致与源文件链接都不能迁移或写标记`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val other = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        val external = fixture.source(fixture.directory(), id)
        val mismatch = NodeDatasetMigration.migrate(node, sb, other)
        assertTrue(mismatch.failed.single().second.contains("不一致"))
        assertTrue(other.listFiles()!!.isEmpty())
        fixture.link(File(node, "$id.json").toPath(), external.toPath())
        val linked = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(linked.failed.single().second.contains("符号链接"))
        assertTrue(sb.list().isEmpty())
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
        assertTrue(external.isFile)
    }
}

class NodeDatasetMigrationShapeTest {
    @get:Rule val fixture = SandboxTestFiles()

    @Test
    fun `Node 单元格逗号引号及内嵌换行无损往返`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        val value = "含,逗号与\"引号\"\n第二行"
        val original = fixture.source(node, id, fixture.node(value = value)).readText()
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(report.failed.toString(), report.failed.isEmpty())
        assertEquals(value, sb.load(id)!!.rows.single()[1])
        val origin = JSONObject(File(directory, "$id.json").readText()).getJSONObject("origin")
        assertEquals(original, origin.getString("rawJSON"))
        assertEquals(DatasetHashes.sha(original), origin.getString("sha256"))
    }

    @Test
    fun `Node 尾部单元格坏 row 和坏 values 拒绝并点名原件不变`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val rows = listOf(
            JSONArray().put(JSONArray(listOf("A店", 1, "尾部不能丢"))),
            JSONArray().put("坏行"),
            JSONArray().put(JSONObject().put("values", "不是数组")),
            JSONArray().put(JSONObject()),
            JSONArray().put(JSONArray().put("A店").put(JSONObject().put("嵌套", 1))),
            JSONArray().put(JSONArray().put("A店")),
        )
        rows.forEachIndexed { index, value ->
            fixture.source(node, "ds_%012x".format(index), fixture.node().put("rows", value))
        }
        val originals = node.listFiles()!!.associate { it.name to it.readText() }
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertEquals(rows.size, report.failed.size)
        assertTrue(report.migrated.isEmpty())
        assertTrue(report.failed.all { it.second.contains("rows[0]") })
        assertEquals(originals, node.listFiles()!!.associate { it.name to it.readText() })
        assertTrue(sb.list().isEmpty())
        assertFalse(File(directory, NodeDatasetMigration.MARKER).exists())
    }

    @Test
    fun `columns rows 类型重复列名和重复表头均拒绝而不删行`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val cases = listOf(
            fixture.node().put("columns", "不是数组"),
            fixture.node().put("rows", JSONObject()),
            fixture.node().put("columns", JSONArray(listOf("门店", 3))),
            fixture.node().put("columns", JSONArray(listOf("门店", "门店"))),
            fixture.node().put("rows", JSONArray().put(JSONArray(listOf("门店", "金额")))),
            fixture.node().put("rows", JSONArray().put(JSONArray(listOf(" A店 ", 10)))),
        )
        cases.forEachIndexed { index, data -> fixture.source(node, "ds_%012x".format(index), data) }
        val originals = node.listFiles()!!.associate { it.name to it.readText() }
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertEquals(cases.size, report.failed.size)
        assertTrue(report.migrated.isEmpty())
        assertTrue(sb.list().isEmpty())
        assertEquals(originals, node.listFiles()!!.associate { it.name to it.readText() })
    }

    @Test
    fun `values 行对象可迁移数值布尔和 null 不被任意字符串化`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        val data = fixture.node().put("columns", JSONArray(listOf("数值", "布尔", "空")))
            .put("rows", JSONArray().put(JSONObject().put("values", JSONArray().put(7).put(true).put(JSONObject.NULL))))
        fixture.source(node, id, data)
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(report.failed.toString(), report.failed.isEmpty())
        assertEquals(listOf("7", "true", ""), sb.load(id)!!.rows.single())
    }

    @Test
    fun `Node sampled sourceRows fullStats 保留原 JSON 并公开样本范围`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        val data = fixture.node().put("sampled", true).put("sourceRows", 10_001)
            .put("fullStats", JSONObject().put("sum", 123456).put("validRows", 10_001))
            .put("source", JSONObject().put("format", "xlsx").put("sheet", "Sheet1"))
        val original = fixture.source(node, id, data).readText()
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(report.failed.toString(), report.failed.isEmpty())
        val dataset = sb.load(id)!!
        assertEquals(1, dataset.rows.size)
        assertEquals(10_001, dataset.sourceRows)
        assertTrue(dataset.truncated)
        val entry = sb.list().single()
        assertEquals(10_001, entry.sourceRows)
        assertTrue(entry.scope.contains("样本/截断"))
        assertTrue(entry.scope.contains("10001"))
        val origin = JSONObject(File(directory, "$id.json").readText()).getJSONObject("origin")
        assertEquals(original, origin.getString("rawJSON"))
        assertEquals(123456, JSONObject(origin.getString("rawJSON")).getJSONObject("fullStats").getInt("sum"))
    }

    @Test
    fun `未知来源总行数的样本不冒充完整数据`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        val data = fixture.node().put("sampling", JSONObject().put("rowNumbers", JSONArray(listOf(5))))
        data.remove("sourceRows")
        fixture.source(node, id, data)
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(report.failed.isEmpty())
        assertNull(sb.list().single().sourceRows)
        assertTrue(sb.list().single().scope.contains("未知"))
        assertTrue(sb.load(id)!!.truncated)
    }

    @Test
    fun `不兼容的采样描述和缺失时间保留原 JSON 并标注未知`() {
        val node = fixture.directory()
        val directory = fixture.directory()
        val sb = DatasetSandbox(directory)
        val id = "ds_0123456789ab"
        val data = fixture.node().put("sampled", JSONArray(listOf(5))).put("sourceRows", JSONObject.NULL)
        data.remove("importedAt")
        val original = fixture.source(node, id, data).readText()
        val report = NodeDatasetMigration.migrate(node, sb, directory)
        assertTrue(report.failed.toString(), report.failed.isEmpty())
        val entry = sb.list().single()
        assertNull(entry.sourceRows)
        assertTrue(entry.scope.contains("原导入时刻未知"))
        assertEquals(0L, entry.importedAt)
        assertTrue(sb.load(id)!!.truncated)
        val origin = JSONObject(File(directory, "$id.json").readText()).getJSONObject("origin")
        assertEquals(original, origin.getString("rawJSON"))
    }

    @Test
    fun `含多个候选分隔符的列名正确引用而不缩小可迁移范围`() {
        val columns = JSONArray(listOf("a;b;c|d", "金额"))
        val rows = JSONArray().put(JSONArray(listOf("x\ty", 3)))
        val csv = NodeDatasetMigration.toCsv(columns, rows)
        val parsed = StrictDatasetCsv.parse(csv)
        assertEquals(listOf("a;b;c|d", "金额"), parsed.columns)
        assertEquals(listOf("x\ty", "3"), parsed.rows.single())
    }

    @Test
    fun `toCsv 独立入口也不能截掉尾部 cell`() {
        val columns = JSONArray(listOf("a", "b"))
        val rows = JSONArray().put(JSONArray(listOf("1", "2", "尾部")))
        val error = assertThrows(IllegalArgumentException::class.java) { NodeDatasetMigration.toCsv(columns, rows) }
        assertTrue(error.message!!.contains("rows[0]"))
        assertEquals(3, rows.getJSONArray(0).length())
    }
}
