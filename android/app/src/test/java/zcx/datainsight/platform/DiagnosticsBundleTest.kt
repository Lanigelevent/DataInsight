package zcx.datainsight.platform

import java.io.File
import java.util.zip.ZipInputStream
import org.json.JSONObject
import zcx.datainsight.platform.action.ActionEffectDiagnostics
import zcx.datainsight.platform.action.ActionEffectReceipt
import zcx.datainsight.platform.action.ActionEffectState
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.action.DataActionVerb
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelCapabilityCatalog
import zcx.datainsight.platform.agent.ModelCapabilityDiagnostics
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * 诊断包组装算法与本机供给的形状测试（批 CT-1-e）。
 *
 * 脱敏/截断/zip 字节与引擎的逐字对账在 [DiagnosticsParityTest]（36 条跑出来的金标）；
 * 这里管金标**够不到**的那一半：组装算法（预算、截断说明、redacted 由用了哪枚脱敏器决定）、
 * 时刻与保留策略（引擎没导出这两个成员）、以及本机供给的诚实性
 * （缺席材料点名、黑名单不进包、canary 真的被抹掉）。
 */
class DiagnosticsBundleTest {

    private lateinit var root: File

    @Before
    fun setUp() {
        root = kotlin.io.path.createTempDirectory("di-diag-bundle-").toFile()
    }

    @After
    fun tearDown() {
        root.deleteRecursively()
    }

    private fun config() = DiagnosticsLocal.LocalConfig(
        analysisPath = "in-process",
        channelSlug = "openai",
        modelName = "some-model",
        keyConfigured = true,
        studioLoggedIn = false,
        datasetCount = 3,
    )

    private fun entriesOf(zip: ByteArray): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        ZipInputStream(zip.inputStream()).use { zis ->
            while (true) {
                val e = zis.nextEntry ?: break
                out[e.name] = zis.readBytes().toString(Charsets.UTF_8)
            }
        }
        return out
    }

    @Test
    fun `组装按整包余额截断并写明`() {
        val big = "x".repeat(DiagnosticsBundle.MAX_ENTRY_BYTES + 10)
        val raw = listOf(RawEntry("a.txt", big), RawEntry("b.txt", big), RawEntry("c.txt", "短"))
        val result = DiagnosticsBundle.assemble(raw, emptyList())
        assertEquals(3, result.entries.size)
        assertTrue("第一条就该被单条上限截断", result.truncated >= 1)
        assertTrue("截断说明要进 notes", result.notes.any { it.contains("已截断并写明") })
        val total = result.entries.sumOf { it.data.size }
        assertTrue("整包不许超上限（截断说明本身也占字节，所以只钉条目文本不超）", total <= DiagnosticsBundle.MAX_TOTAL_BYTES + 3 * 200)
        assertTrue(result.entries[0].data.size <= DiagnosticsBundle.MAX_ENTRY_BYTES + 200)
    }

    @Test
    fun `JSONL 截断保持完整行且逐行可解析`() {
        val line = "{\"event\":\"probe\",\"payload\":\"" + "a".repeat(1000) + "\"}\n"
        val result = DiagnosticsBundle.assemble(listOf(RawEntry("runtime-log.jsonl", line.repeat(400))), emptyList())
        val text = String(result.entries.single().data, Charsets.UTF_8)
        assertTrue("JSONL 超过单条上限时必须截断", result.truncated >= 1)
        assertTrue("截断后仍不许超单条上限", result.entries.single().data.size <= DiagnosticsBundle.MAX_ENTRY_BYTES)
        val rows = text.lineSequence().filter { it.isNotBlank() }.toList()
        assertTrue("至少保留一条完整日志", rows.isNotEmpty())
        for (row in rows) JSONObject(row)
    }

    @Test
    fun `JSONL 截断不把中文切成坏字节`() {
        val first = "{\"event\":\"first\"}\n"
        val prefix = "{\"event\":\"probe\",\"payload\":\""
        val suffix = "\"}\n"
        val padding = (DiagnosticsBundle.MAX_ENTRY_BYTES - first.toByteArray().size - prefix.toByteArray().size + 1) % 3
        val huge = prefix + "a".repeat(padding) + "中".repeat(DiagnosticsBundle.MAX_ENTRY_BYTES) + suffix
        val result = DiagnosticsBundle.assemble(listOf(RawEntry("runtime-log.jsonl", first + huge)), emptyList())
        val text = String(result.entries.single().data, Charsets.UTF_8)
        assertTrue("必须触发截断", result.truncated >= 1)
        assertEquals("截断点落在中文字节中间也只能留下第一条完整行", first, text)
        JSONObject(text.trim())
    }

    @Test
    fun `redacted 由实际用了哪枚脱敏器决定`() {
        val raw = listOf(RawEntry("a.txt", "token=abcdef123456"))
        val real = DiagnosticsBundle.assemble(raw, listOf("abcdef123456"))
        assertTrue("默认脱敏器 ⇒ redacted=true", real.redacted)
        assertEquals(1, real.secretsRedacted)
        assertFalse("值必须真被抹掉", String(real.entries[0].data, Charsets.UTF_8).contains("abcdef123456"))

        // 注入 identity 做正向对照：元信息必须如实说「没脱敏」，否则这份自证材料先撒了谎。
        val identity = DiagnosticsRedactor { text, _ -> text }
        val fake = DiagnosticsBundle.assemble(raw, listOf("abcdef123456"), emptyList(), identity)
        assertFalse("identity ⇒ redacted=false", fake.redacted)
        assertTrue(String(fake.entries[0].data, Charsets.UTF_8).contains("abcdef123456"))
    }

    @Test
    fun `notes 自己也过脱敏`() {
        val result = DiagnosticsBundle.assemble(
            listOf(RawEntry("a.txt", "内容")),
            listOf("secret-note-value"),
            listOf("读不出 secret-note-value 这一枚"),
        )
        assertTrue(result.notes.none { it.contains("secret-note-value") })
        assertTrue(result.notes.any { it.contains("***") })
    }

    @Test
    fun `时刻与文件名格式`() {
        assertEquals("20231114-221320.000", DiagnosticsBundle.fileStamp(1700000000000L))
        assertEquals("20231114-221320.007", DiagnosticsBundle.fileStamp(1700000000007L))
        assertTrue(DiagnosticsBundle.fileName(1700000000000L).startsWith("DataInsight-diagnostics-"))
        assertTrue(DiagnosticsBundle.fileName(1700000000000L).endsWith(".zip"))
    }

    @Test
    fun `保留策略只认同前缀后缀且删最旧`() {
        val names = listOf(
            "DataInsight-diagnostics-3.zip",
            "DataInsight-diagnostics-1.zip",
            "DataInsight-diagnostics-2.zip",
            "别的.txt",
            "DataInsight-diagnostics-4.zip.bak",
        )
        assertEquals(listOf("DataInsight-diagnostics-1.zip"), DiagnosticsBundle.pruneNames(names, 2).removed)
        assertEquals(emptyList<String>(), DiagnosticsBundle.pruneNames(names, 10).removed)
    }

    @Test
    fun `zip 能被标准解读器读回且是 STORED`() {
        val entries = listOf(
            BundleEntry("README.txt", "hello".toByteArray(Charsets.UTF_8)),
            BundleEntry("说明.txt", "中文内容".toByteArray(Charsets.UTF_8)),
        )
        val zip = DiagnosticsBundle.makeZip(entries)
        val read = entriesOf(zip)
        assertEquals(listOf("README.txt", "说明.txt"), read.keys.toList())
        assertEquals("hello", read["README.txt"])
        assertEquals("中文内容", read["说明.txt"])
        ZipInputStream(zip.inputStream()).use { zis ->
            val e = zis.nextEntry!!
            assertEquals("不压缩（与引擎同形）", java.util.zip.ZipEntry.STORED, e.method)
        }
    }

    @Test
    fun `本机供给只交真有的五条并点名缺席`() {
        val raw = DiagnosticsLocal.rawEntries(config(), DiagnosticsLocal.LogcatReading("日志一行", ""), 1700000000000L, 2)
        assertEquals(listOf("README.txt", "manifest.json", "config.json", "logcat-tail.txt", "runtime-log.jsonl"), raw.map { it.name })
        val manifest = JSONObject(raw.first { it.name == "manifest.json" }.text)
        assertEquals("in-process", manifest.getString("origin"))
        assertEquals(3, manifest.getJSONArray("missing").length())
        val missingNames = (0 until manifest.getJSONArray("missing").length())
            .map { manifest.getJSONArray("missing").getJSONObject(it).getString("name") }
        assertEquals(listOf("health.json", "calls.json", "audit-tail.jsonl"), missingNames)
        assertTrue("缺席要进 notes，不能只躺在 manifest 里", manifest.getJSONArray("notes").length() >= 3)

        val readme = raw.first { it.name == "README.txt" }.text
        assertTrue(readme.contains("这一路没有的材料"))
        assertFalse("README 不许声称包里有引擎那三条", readme.contains("- health.json     "))
        val cfg = JSONObject(raw.first { it.name == "config.json" }.text)
        assertEquals("some-model", cfg.getString("modelName"))
        assertTrue(cfg.getBoolean("keyConfigured"))
        assertFalse("Key 值不许进配置摘要", cfg.toString().contains("sk-"))
    }

    @Test
    fun `动作效果摘要进诊断且不含目标标识或正文`() {
        val receipt = ActionEffectReceipt(
            schemaVersion = 1,
            invocationId = "invoke-1",
            verb = DataActionVerb.EXPORT,
            target = DataActionTarget(DataActionTargetType.FILE, "sensitive-file"),
            contentDigest = "a".repeat(64),
            state = ActionEffectState.UNKNOWN,
            requestedAt = 1L,
            startedAt = 2L,
            finishedAt = 3L,
            reasonCode = "EXECUTION_FAILED",
            evidence = null,
        )
        val json = DiagnosticsLocal.configJson(config().copy(actionEffects = listOf(ActionEffectDiagnostics.summary(receipt))))
        assertFalse(json.contains("sensitive-file"))
        assertTrue(json.contains("invoke-1"))
        assertTrue(json.contains("UNKNOWN"))
    }

    @Test
    fun `诊断配置带当前通道能力画像但不带端点或凭据`() {
        val capabilities = ModelCapabilityDiagnostics.summary(ModelCapabilityCatalog.PROFILES.getValue(Channel.OPENAI))
        val json = DiagnosticsLocal.configJson(config().copy(providerCapabilities = capabilities))
        val root = JSONObject(json)
        val provider = root.getJSONObject("providerCapabilities")
        assertEquals("OPENAI", provider.getString("channel"))
        assertEquals("API_KEY", provider.getString("auth"))
        assertTrue(provider.isNull("contextWindowTokens"))
        assertFalse(json.contains("baseUrl"))
        assertFalse(json.contains("apiKey"))
        assertFalse(json.contains("Authorization"))
    }

    @Test
    fun `导出真落盘且 canary 一个字节都不进包`() {
        val canary = "sk-CANARY-ABCDEFGHIJ"
        val dir = File(root, "export")
        val receipt = DiagnosticsLocal.export(
            dir = dir,
            config = config(),
            logcat = DiagnosticsLocal.LogcatReading("模型调用失败，回执里带了 $canary 这一枚", ""),
            secrets = listOf(canary, "true", "ab"),
            nowMs = 1700000000000L,
            runtimeLog = DiagnosticsLocal.RuntimeLogReading("{\"event\":\"model_failed\",\"message\":\"$canary\"}", ""),
        )
        val file = File(receipt.file)
        assertTrue("包真落盘了", file.isFile)
        assertEquals(receipt.bytes.toLong(), file.length())
        assertEquals(5, receipt.entries.size)
        assertTrue("canary 必须被算进已抹条数", receipt.secretsRedacted >= 1)
        assertTrue(receipt.redacted)
        val read = entriesOf(file.readBytes())
        for ((name, text) in read) {
            assertFalse("$name 里出现了 canary", text.contains(canary))
            assertFalse("$name 里出现了 canary 的尾段", text.contains("CANARY-ABCDEFGHIJ"))
        }
        assertTrue("抹掉之后要留下占位串", read.getValue("logcat-tail.txt").contains("***"))
        assertTrue("运行日志也必须走同一套脱敏", read.getValue("runtime-log.jsonl").contains("***"))
        assertTrue("通用词 true 不许被抹平（否则整包 JSON 都坏了）", read.getValue("manifest.json").contains("true"))
        // 保留策略：再导 11 份，最旧的那些该被删掉
        for (i in 1..11) {
            DiagnosticsLocal.export(dir, config(), DiagnosticsLocal.LogcatReading("", ""), emptyList(), 1700000000000L + i)
        }
        val left = dir.list()!!.filter { it.startsWith("DataInsight-diagnostics-") && it.endsWith(".zip") }
        assertEquals("只留上限那么多份", DiagnosticsBundle.MAX_BUNDLES, left.size)
    }

    @Test
    fun `logcat 读不到时如实说读不到`() {
        val raw = DiagnosticsLocal.rawEntries(
            config(),
            DiagnosticsLocal.LogcatReading("", "logcat 读不出：退出码 1"),
            1700000000000L,
            0,
        )
        val manifest = JSONObject(raw.first { it.name == "manifest.json" }.text)
        val notes = (0 until manifest.getJSONArray("notes").length()).map { manifest.getJSONArray("notes").getString(it) }
        assertTrue(notes.any { it.contains("logcat 读不出") })
        assertEquals("读不到也仍是一个条目（空内容 + 说明），不是悄悄少一条", "", raw.first { it.name == "logcat-tail.txt" }.text)
    }
}
