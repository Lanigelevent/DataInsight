#!/usr/bin/env node
/* ci-probe.mjs —— 安卓端「结构探针」：不需要 Android SDK 也能跑的静态闸门。
 *
 * 为什么要有它（背景见 D3-D-032）：
 *   安卓端有四道本地闸门（detekt / JVM 单测 / assembleDebug / 真机回归），但**本地闸门
 *   进不了 CI**——CI 没有 Android SDK，也没有连接用户的手机。于是安卓端在 CI 上是
 *   **零覆盖**的：谁把 Gradle 工程删了、谁把 targetSdk 从 28 挪到 33（exec 约束就破了）、
 *   谁把 WebView 壳又塞回客户端，CI 一声不吭。
 *
 * 它守什么（全部是**静态**判据，零依赖、零工具链）：
 *   ① 工程齐备性——决策写下的文件必须都在；
 *   ② 版本口径钉版——AGP / Kotlin / Compose BOM 与 SDK 三档必须还是 Plutrol 那套；
 *   ③ targetSdk 34 这条钉（4.6 拍板 9 之后）不许被悄悄改回 28；
 *   ④ detekt 口径——只扫 platform/ 且 maxIssues 0；
 *   ⑤ 客户端里不许再有 WebView（D3-D-032 决策 3：WebView 控制台不再进 APK）；
 *   ⑥ .cmd 脚本必须纯 ASCII（D5-T-036/T-037：UTF-8 中文注释在 GBK 代码页下会吃掉后面的 ASCII）；
 *   ⑦ 产物与 payload 资产不入库（.gitignore 口径）；
 *   ⑧ 报告正文不许内嵌竖向滚动（D5-T-052：嵌套滚动吞掉页面滑动，提示词入口与追问卡滑不到）。
 *   ⑨ EX-12：输入指纹与构建证据——包的身份只比字节不比时间、五态核验的路由口径、
 *      出包串行锁与证据落位的先后顺序、打包范围只有一份权威。
 *
 * 尾巴上有一段**变异自证**：故意把工程改坏（改 targetSdk / 塞 WebView / 去掉 maxIssues /
 * 塞中文注释 / 给报告正文套回内嵌滚动），断言对应判据**确实变红**——探针自己要是没有牙，就是个摆设。
 *
 * 用法：node android/ci-probe.mjs        （退出码 0 = 全绿，1 = 有红）
 */
import {
  readFileSync, existsSync, cpSync, rmSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync, statSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname, relative, basename } from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { normalizeEol } from './eol.mjs'
import { createContractsChecks } from './probes/probe-checks-contracts.mjs'
import { createAppPlatformChecks } from './probes/probe-checks-app-platform.mjs'
import { createDeviceBuildChecks } from './probes/probe-checks-device-build.mjs'
import { createDataIoChecks } from './probes/probe-checks-data-io.mjs'
import { createEvidenceOpsChecks } from './probes/probe-checks-evidence-ops.mjs'
import { createParityTextChecks } from './probes/probe-checks-parity-text.mjs'
import { createContractsMutations } from './probes/probe-mutations-contracts.mjs'
import { createAppPlatformMutations } from './probes/probe-mutations-app-platform.mjs'
import { createDeviceBuildMutations } from './probes/probe-mutations-device-build.mjs'
import { createDataIoMutations } from './probes/probe-mutations-data-io.mjs'
import { createEvidenceOpsMutations } from './probes/probe-mutations-evidence-ops.mjs'
import { createParityTextMutations } from './probes/probe-mutations-parity-text.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..')

/* ------------------------------------------------------------------ 检查项 */

/** @typedef {{id:string,title:string,run:(ctx:Ctx)=>{ok:boolean,detail:string[]}}} Check */

/** 工程齐备性：决策 D3-D-032 写下的文件，一个都不能少。 */
const REQUIRED_FILES = [
  'settings.gradle',
  'build.gradle',
  'gradle.properties',
  'gradle/libs.versions.toml',
  'config/detekt/detekt.yml',
  'app/build.gradle',
  'app/proguard-rules.pro',
  'app/src/main/AndroidManifest.xml',
  'app/src/main/java/zcx/datainsight/MainActivity.kt',
  'app/src/main/java/zcx/datainsight/ui/AppRoot.kt',
  'di-gate.cmd',
  'build-apk.ps1',
  'make-payload.mjs',
  'device-check.mjs',
  'ci-probe-union.mjs',
  'audit-apk.mjs',
  // EX-01：判据与许可源。少了任何一个，回归脚本就退化成"凭手感删数据"。
  'device-guard.mjs',
  'emulator/dedicated-avds.json',
  // EX-02 那五个生命周期判据层文件与两支 JVM 单测随批 CT-1-f 运行面退役（件真删了，
  // 名单同批摘；对应的三把尺 probe-watchdog / engine-cycle-safety / cycle-evidence 整条退役，
  // 理由与取代者写在 android/engine-retirement.json 与 D4，不是静默缩水）。
  // EX-03：样例一键动线的判据层与它的 JVM 计数测试。少了任何一个，"一次点击几次导入"
  // 又只能靠读代码或上真机赌一次。
  'app/src/main/java/zcx/datainsight/platform/SampleFlow.kt',
  'app/src/test/java/zcx/datainsight/platform/SampleFlowTest.kt',
  'app/src/test/java/zcx/datainsight/SampleImportFlowTest.kt',
  // EX-04：轮次身份的判据层与它的 JVM 排序测试。少了任何一个，"迟到的那份算不算当前轮"
  // 又只剩两种下场：要么写回界面里只能上真机赌一次，要么靠读代码看出来。
  'app/src/main/java/zcx/datainsight/platform/RunIdentity.kt',
  'app/src/test/java/zcx/datainsight/platform/RunIdentityTest.kt',
  // 批 CJ（D-061 DC-1/2）：设备能力供给纯契约 + 措辞 + JVM 判据。少了任何一个，
  // "剪贴板只用户触发/通知不编成功/分享路由" 又退回只能上真机赌一次。
  'app/src/main/java/zcx/datainsight/platform/DeviceCap.kt',
  'app/src/main/java/zcx/datainsight/platform/DeviceCapWording.kt',
  'app/src/test/java/zcx/datainsight/platform/DeviceCapTest.kt',
  /* T-AGENT-CORE-1 阶段 A：进程内 str-agent 的宿主适配层与它的最小链 */
  'app/src/main/java/zcx/datainsight/platform/agent/FileStores.kt',
  'app/src/main/java/zcx/datainsight/platform/agent/OpenAiCompatLlmClient.kt',
  'app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt',
  // 步 5.1（拍板 10）：语义层单一出处与它的 JVM 金标。
  'app/src/main/java/zcx/datainsight/platform/agent/SemanticDefinitions.kt',
  'app/src/test/java/zcx/datainsight/platform/agent/SemanticDefinitionsTest.kt',
  // 步 5.4-B（拍板 13）：网页表格解析（纯层）与它的 JVM 金标。
  'app/src/main/java/zcx/datainsight/platform/HtmlTable.kt',
  'app/src/test/java/zcx/datainsight/platform/HtmlTableTest.kt',
  'app/src/test/java/zcx/datainsight/platform/agent/AgentCoreChainTest.kt',
  'app/src/test/java/zcx/datainsight/platform/agent/AgentPortsTest.kt',
  // 批 G（D5-T-202）：会话 / 插件配置 / 流式执行 / 行内标记 / 加密分享的判据层。
  // 这些文件不在场 ⇒ 对应的是"只能上真机赌一次"或"同一套口径各自演化"（批 G 的原始缺陷）。
  'app/src/main/java/zcx/datainsight/platform/SseParser.kt',
  'app/src/main/java/zcx/datainsight/platform/InlineMarkdown.kt',
  'app/src/main/java/zcx/datainsight/platform/SessionStore.kt',
  'app/src/main/java/zcx/datainsight/platform/ShareCrypto.kt',
  // 绘制层留在 ui/：解析（纯 JVM）与套样式（Compose）分开，前者才跑得进 JVM 单测。
  'app/src/main/java/zcx/datainsight/ui/MarkdownRichText.kt',
  'app/src/test/java/zcx/datainsight/platform/SseParserTest.kt',
  'app/src/test/java/zcx/datainsight/platform/InlineMarkdownTest.kt',
  'app/src/test/java/zcx/datainsight/platform/SessionStoreTest.kt',
  'app/src/test/java/zcx/datainsight/platform/ShareCryptoTest.kt',
  // 批 L-1：模型用量台账的客户端判据层。删掉它，"没报 usage 与 0 token 是两句话"这条口径
  // 只剩静态锚点，界面把缺读数念成"没花钱"就没人拦得住。
  'app/src/test/java/zcx/datainsight/platform/ModelUsageTest.kt',
  // 批 N：OCR 表格重建的两份同源（算法 + JVM 判据）。删掉任何一份，"同一张图在界面与
  // 引擎侧重建出同一张表"这件事就只剩一边的话——跨语言分叉正是这一族最贵的错。
  'app/src/main/java/zcx/datainsight/platform/OcrTable.kt',
  'app/src/test/java/zcx/datainsight/platform/OcrTableTest.kt',
  'app/src/test/java/zcx/datainsight/platform/OcrPreviewTest.kt',
  'app/src/test/java/zcx/datainsight/platform/OcrRetentionTest.kt',
  // 本机模型目录与基准台：候选可以未下载，但目录、选择、纯文本边界与采证口径必须在场。
  'app/src/main/assets/local-model/catalog.json',
  'app/src/main/assets/local-model/qwen3.5-4b.json',
  'app/src/main/assets/local-model/overrides/qwen3.5-4b/config.json',
  'app/src/main/assets/local-model/overrides/qwen3.5-4b/llm_config.json',
  'app/src/main/java/zcx/datainsight/platform/agent/LocalModelCatalog.kt',
  'app/src/main/java/zcx/datainsight/platform/agent/ModelRoutes.kt',
  'app/src/test/java/zcx/datainsight/platform/agent/ModelRoutesTest.kt',
  'app/src/main/java/zcx/datainsight/ui/screens/LocalModelPanel.kt',
  'app/src/main/java/zcx/datainsight/ui/screens/ModelRouteNote.kt',
  'app/src/test/java/zcx/datainsight/platform/agent/LocalModelCatalogTest.kt',
  'app/src/androidTest/java/zcx/datainsight/LocalModelBenchmarkDeviceTest.kt',
  'app/src/androidTest/assets/local-model-benchmark.json',
  'app/src/qa/AndroidManifest.xml',
  'app/src/qa/java/zcx/datainsight/LocalModelBenchmarkActivity.kt',
  // EX-11：判据台账与界面文案锚点表。删掉任何一个，回归汇总退回"数 record() 调用点"，
  // 漏跑又把分母带走（D5-T-069 的那次失真会原地复活）。
  'judgment-registry.mjs',
  'ui-anchors.mjs',
  // EX-11 第 9 步：行尾归一化的唯一出处。没有它，CI 的整树 CRLF 检出下跨行锚点会静默落空。
  'eol.mjs',
  // T-BCRED-1 ③（拍板 14）：browser-check 新鲜度算式。没它，守卫就只剩一句没有牙的文案。
  'browser-freshness.mjs',
  // EX-12：输入指纹器。删掉它，"这枚包出自当前源码"这句话就没有出处。
  // 批 CU（2026-11-15）：payload-spec / payload-zip / payload-marker-check 与
  // emulator/expected-app-zip-sha.txt 四件随 payload 面整件退役（app.zip 不再打、标记不再存在），
  // 名单同批摘；两条对应的尺（payload-single-source / payload-marker）整条退役，理由见 D4 同日。
  'build-fingerprint.mjs',
  // 批 CT-1-b：Studio 站点协议的本地四件 + 金标取数/冻结器 + JVM 对账。
  // 删掉任何一件，"协议搬进本机且与引擎逐字对账"就退回只剩一边的话。
  'app/src/main/java/zcx/datainsight/platform/studio/StudioProtocol.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioCookie.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioEnv.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioBoundary.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioTransport.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioSessionStore.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioPrivateFiles.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioFlow.kt',
  'app/src/main/java/zcx/datainsight/platform/studio/StudioClient.kt',
  'app/src/test/java/zcx/datainsight/platform/studio/StudioLoginParityTest.kt',
  'studio-probe-harness.mjs',
  'studio-baseline-build.mjs',
  'app/src/test/resources/studio-baseline/baseline.json',
  // 批 CT-1-c：会话本地权威四件 + 金标取数/冻结器 + JVM 对账。
  'app/src/main/java/zcx/datainsight/platform/session/SessionFiles.kt',
  'app/src/main/java/zcx/datainsight/platform/session/SessionStorage.kt',
  'app/src/main/java/zcx/datainsight/platform/session/SessionRepository.kt',
  'app/src/main/java/zcx/datainsight/platform/session/SessionRoute.kt',
  'app/src/test/java/zcx/datainsight/platform/session/SessionParityTest.kt',
  'session-probe-harness.mjs',
  'session-baseline-build.mjs',
  'app/src/test/resources/session-baseline/baseline.json',
  // Maeve M0/MA-1.1：动作/证据/评测契约与效果账本。少一件，纯层纪律就只剩文档措辞。
  'app/src/main/java/zcx/datainsight/platform/action/DataActionContracts.kt',
  'app/src/main/java/zcx/datainsight/platform/action/DataActionCodec.kt',
  'app/src/main/java/zcx/datainsight/platform/action/ActionEffectLedger.kt',
  'app/src/main/java/zcx/datainsight/platform/action/ActionEffectLedgerCodec.kt',
  'app/src/main/java/zcx/datainsight/platform/action/FileActionEffectStore.kt',
  'app/src/main/java/zcx/datainsight/platform/action/DataActionExecutor.kt',
  'app/src/main/java/zcx/datainsight/platform/action/ActionEffectDiagnostics.kt',
  'app/src/main/java/zcx/datainsight/platform/action/ActionEffectWording.kt',
  'app/src/main/java/zcx/datainsight/platform/TextShare.kt',
  'app/src/main/java/zcx/datainsight/presentation/actions/ActionController.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/EvidenceContracts.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/EvidenceCodec.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/EvalTaskContracts.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/EvalTaskCodec.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/ReportEvidenceCodec.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/ReportEvidenceCodecTest.kt',
  'app/src/test/java/zcx/datainsight/platform/session/SessionEvidencePersistenceTest.kt',
  'app/src/test/java/zcx/datainsight/platform/action/DataActionContractsTest.kt',
  'app/src/test/java/zcx/datainsight/platform/action/DataActionExecutorTest.kt',
  'app/src/test/java/zcx/datainsight/platform/action/ActionEffectDiagnosticsTest.kt',
  'app/src/test/java/zcx/datainsight/platform/action/ActionEffectLedgerTest.kt',
  'app/src/test/java/zcx/datainsight/platform/action/FileActionEffectStoreTest.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/EvidenceContractsTest.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/EvalTaskContractsTest.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/ReportProvenanceVerifier.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/ReportEvidenceBuilder.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/ReportEvidenceWording.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/EvalRunner.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/EvalComparer.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/EvalRunnerTest.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/EvalComparerTest.kt',
  'app/src/main/java/zcx/datainsight/platform/evidence/EvalSummaryCodec.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/EvalSummaryCodecTest.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/EvalBaselineTest.kt',
  'app/src/test/resources/eval-baseline/baseline.json',
  'app/src/test/java/zcx/datainsight/platform/evidence/ReportProvenanceVerifierTest.kt',
  'app/src/test/java/zcx/datainsight/platform/evidence/ReportEvidenceBuilderTest.kt',
  'app/src/main/java/zcx/datainsight/platform/context/ContextEnvelope.kt',
  'app/src/main/java/zcx/datainsight/platform/context/ContextGuard.kt',
  'app/src/main/java/zcx/datainsight/platform/context/ProductionContextBuilder.kt',
  'app/src/main/java/zcx/datainsight/platform/context/CoreContextMapper.kt',
  'app/src/test/java/zcx/datainsight/platform/context/ContextEnvelopeTest.kt',
  'app/src/test/java/zcx/datainsight/platform/context/ProductionContextBuilderTest.kt',
  'patches/str-agent-public-anomaly-api.patch',
  'prepare-context-pin.mjs',
  'app/src/test/resources/eval-tasks/tasks.json',
  'app/src/test/java/zcx/datainsight/platform/evidence/EvalTaskSetTest.kt',
  'app/src/test/java/zcx/datainsight/platform/dataset/DatasetSandboxActionFactsTest.kt',
  'app/src/test/java/zcx/datainsight/platform/FileDigestsTest.kt',
  'app/src/test/java/zcx/datainsight/ui/screens/SettingsSimplificationTest.kt',
  'app/src/test/java/zcx/datainsight/ui/screens/OverviewScreenTest.kt',
  'app/src/main/java/zcx/datainsight/platform/agent/ModelCapabilities.kt',
  'app/src/main/java/zcx/datainsight/platform/agent/ProviderAdapter.kt',
  'app/src/main/java/zcx/datainsight/platform/agent/ProviderPresentation.kt',
  'app/src/test/java/zcx/datainsight/platform/agent/ModelCapabilitiesTest.kt',
]

/** 版本口径：照搬 Plutrol（见 gradle/libs.versions.toml 的注释）。 */
const PINNED_VERSIONS = {
  agp: '9.4.1',
  kotlin: '2.5.0',
  composeBom: '2026.12.00',
}

/** @type {Check[]} */
/* studio-protocol-parity 的重跑缓存：按**输入摘要**复用上一趟读数（覆盖四份引擎源 + 取数器 + 冻结器 + 金标）。
 * 变异自证每支都跑全量判据，而 788 支里绝大多数不碰这些字节 ⇒ 不缓存会把一条链拖成几小时。 */
const studioParityCache = { digest: '', rerun: null }
const sessionParityCache = { digest: '', rerun: null }
/* 接入自证金标的重跑缓存（同 studio/session：字节没变就复用上一趟读数，变异自证才不会把链拖成几小时）。 */
const modelVerifyParityCache = { digest: '', rerun: null }
const diagnosticsParityCache = { digest: '', rerun: null }

/* ------------------------------------------------------------------ 判据用例 */

/**
 * device-guard 的固定输入 → 期望分支。
 *
 * 期望值写在这把**外部尺子**里（而不是 device-guard 自己）：D3-D-045 给门禁定的口径——
 * 量别人的尺子不能是被量的那把。每条都带一句"为什么要这样期望"，红的时候能直接读懂。
 */
const FULL = (items, total) => ({
  status: 200,
  json: { ok: true, result: { total: total ?? items.length, returned: items.length, items } },
})
const IDS = (n) => Array.from({ length: n }, (_, i) => ({ datasetId: `ds_${String(i + 1).padStart(12, '0')}` }))

/** 按 key 取判据里的某一项。items 是固定顺序，但按下标取会让"判据自己换了顺序"
 *  这种变异悄悄溜过去——按 key 取认的才是"哪一项"这个身份。 */
const itemOf = (r, key) => r.items.find((i) => i.key === key)

/** 一份"三项全绿"的清场观察值底座（owned 模式：只删本轮造的那一枚）。 */
const CLEANUP_OK = (over = {}) => ({
  plan: { mode: 'owned', ids: ['ds_new'], beforeIds: ['ds_old'], why: '只删本轮造的' },
  beforeIds: ['ds_old'],
  accepted: ['ds_new'],
  probe: { attempted: true, rejected: true, reason: 'riskLevel=high', inventoryUnchanged: true },
  verdict: { verified: true, ok: true, code: 'removed', note: '逐枚比对一致' },
  ...over,
})

/**
 * 批 AJ 两把尺子的固定输入样本（**合成**的三行小段源码，不是真树）：
 * 真树上的读数由 frame-geometry 那一步现取，这两段只证"尺子本身分得清欠账与已宣布"。
 * `AJ_DEBT`：甲只活在 if 里且没人宣布 ⇒ 欠账；乙无条件进账 ⇒ 不算；丙活在 if 里但宣布过 ⇒ 不算。
 */
const AJ_DEBT = [
  "record('设备在线', online, serial);",
  'if (box) {',
  "  record('甲判据', true, '跑到了');",
  '}',
  "record('乙判据', true, '无条件进账');",
  'if (historyEntry) {',
  "  record('丙判据', true, '也只在这一支里');",
  '}',
  "skipGroup('丙那一格没做过', ['丙判据'], '上游没到位');",
].join('\n')
const AJ_DECLARED = [
  "record('设备在线', online, serial);",
  'if (box) {',
  "  record('甲判据', true, '跑到了');",
  '}',
  "record('乙判据', true, '无条件进账');",
  'if (historyEntry) {',
  "  record('丙判据', true, '也只在这一支里');",
  '}',
  "skipGroup('甲那一格没做过', ['甲判据'], '上游没到位');",
  "skipGroup('丙那一格没做过', ['丙判据'], '上游没到位');",
].join('\n')
/** 名单是 `const 名字 = [...]` + `.slice(1)` 的那种写法：认不出来就会把已宣布的报成欠账。 */
const AJ_LISTVAR = [
  'if (box) {',
  "  record('甲判据', true, '跑到了');",
  "  record('乙判据', true, '也跑到了');",
  '}',
  "const L = ['甲判据', '乙判据'];",
  "skipGroup('两个都没做', L.slice(1), '只跳过乙');",
].join('\n')
const AJ_TITLES = ['甲判据', '乙判据', '丙判据']
/* 批 BN 第三、四刀的连带修复（括号机那一步）的固定输入：条件体里放一颗**含落单引号的正则**
 * （`/['"]/`、`/text="([^"]*)"/` 都是取证脚本里的常客），再看紧随其后的那条**顶层**判据。
 * 两种坏法各响过一次：range 被正则里的引号吞到文件尾 ⇒ 分支里的欠账隐身（`blocks` 少一个）；
 * range 配到几百行之外 ⇒ 顶层那条被错报成欠账（本批删设置页两格取证时撞上的正是这一种，
 * 而它报的是邻居 D-086 / D-087）。所以这一格同时钉 `blocks === 2` 与"欠账只有甲"。
 * 期望值不是推的：`android/build/bn-k34-rxsample.mjs` 把同一份源码分别喂给改动前后两把尺子，
 * 读回 `HEAD：blocks=1 欠账=[甲判据]` 与 `现：blocks=2 欠账=[甲判据]`。 */
const AJ_REGEX = `if (hdr) {
  const hit = /['"]/.test(frame)
  sheetOpen = hit
}
record('丁判据', true, '顶层那一条')
if (sheetOpen) {
  record('甲判据', true, '分支里的一条')
}
`
const AJ_RX_TITLES = ['甲判据', '丁判据']
/** 批 AK 尺子②的固定输入：在场可信、缺席不可信那面镜子的四档。 */
const FE_CLEAN = [
  'const xml = uiDump();',
  "record('协议那条', okJson.done === true, '读的是引擎应答');",
  "evidence('入口那条', judgePresence({ found: findNodes(xml, '按钮').length > 0, captureFailed: captureFailed() }), '入口那条（本轮采集失效）');",
].join('\n')
const FE_DIRTY = [
  'const xml = uiDump();',
  "record('入口那条', xml.includes('按钮'), '界面上有按钮');",
].join('\n')
const FE_INDIRECT = [
  'const xml = uiDump();',
  "const seen = findNodes(xml, '按钮').length > 0;",
  "record('间接那条', seen, 'n');",
].join('\n')
/** 批 BB（**D5-T-307**）：`matchAll` 那一形。真机第十七轮（作废件 `wr17-1-run.txt`）里 `D-038`
 *  就是靠 `[...cardFrame.matchAll(/自带 (\d+) 个工具/g)]` 取数，而旧词表只认
 *  `includes / match / indexOf / search` ⇒ 这条判据在"帧观察全部走三态判定"那句绿灯下
 *  裸奔了一整批，红还是红在"前台是别人家应用"的时刻。
 *  观察词表少一个方法名，就等于那一族判据整批不在射程里——与批 BA 的 **D5-T-306** 同族。 */
const FE_MATCHALL = [
  'const xml = uiDump();',
  'const counts = [...xml.matchAll(/自带 (\\d+) 个工具/g)].map((m) => Number(m[1]));',
  "record('卡面计数那条', counts.length > 0 && counts.every((n) => n > 0), 'n');",
].join('\n')
/** 截图留证那一族**不走帧变量**（它自己按快门），所以这把尺子天生看不见它。
 *  看不见就要**数出来并宣布**，而不是让它躲在"零漏网"那句话后面（**M3-C-123**：
 *  报"0 处问题"必须同时报"看了几处"，分母不在产物里，零就没有含义）。 */
const FE_SHOTS = [
  'const xml = uiDump();',
  "record('协议那条', okJson.done === true, '读的是引擎应答');",
  "shotRecord('概览截图留证', 'home');",
  "shotRecord('报告卡截图留证', 'agent-report');",
].join('\n')
/** 两层间接（批 AS 补的那层盲区）：`shown ← rows ← findNodes(xml,…)`。
 *  真机上这类写法照出过 5 条（`roleOpened`／`promptShown`／`canAsk`／`answerTag`／`onStudio`），
 *  全部已在设备侧改成 `recordSeen`。 */
const FE_INDIRECT2 = [
  'const xml = uiDump();',
  "const rows = ['甲', '乙'].filter((t) => findNodes(xml, t).length > 0);",
  'const shown = rows.length === 2;',
  "record('两层那条', shown, 'n');",
].join('\n')
/** 字面量里的碎片**不是变量名**：正则 `[^\n]` 会吐出一个 `n`，只要文件别处有一条同名的
 *  帧观察，两态判据就会被误判成漏网（真树第一版就是这样把 `主界面在前台` 与 `清理回归导出的诊断包`
 *  报成缺陷的）。这条固定输入钉的是"误报不许回来"，与"漏报"那条一样要紧。 */
const FE_LITERAL_NOISE = [
  'const xml = uiDump();',
  "const n = xml.includes('按钮');",
  "const resumed = adb(['shell', 'dumpsys', 'activity']);",
  "record('前台那条', /mResumedActivity[^\\n]*zcx/.test(resumed.out), 'n');",
].join('\n')
/** 远处同名复用不等于同一个变量：解析只认**紧邻**的定义（第二跳封顶 NEARBY）。
 *  `far = n` 离调用点很近，而 `n` 的真身在 40 行之前——那一层就不许再认。 */
const FE_FAR_NAME = [
  'const xml = uiDump();',
  "const n = findNodes(xml, '按钮').length > 0;",
  ...Array.from({ length: 40 }, (_, i) => `const 占位${i} = ${i}; // 把上面那条推远，模拟同名复用横跨整个文件`),
  'const far = n;',
  "record('远名那条', far, 'n');",
].join('\n')
/** 环：`a ← b ← a`。没有 visited 就会把解析器转死（这条固定输入顺带当"不许挂"的门）。 */
const FE_CYCLE = [
  'const xml = uiDump();',
  'let 甲 = false;',
  'let 乙 = false;',
  '甲 = 乙;',
  '乙 = 甲;',
  "record('环那条', 甲, 'n');",
].join('\n')
const FE_WRAPPER = [
  'const xml = uiDump();',
  "recordSeen('包装那条', xml.includes('按钮'), 'n');",
  "recordGone('收起那条', !xml.includes('明细'), 'n');",
  "record('协议那条', res.json?.ok === true, 'n');",
].join('\n')
/** 名字复用：同一个标识符在**调用点之后**被重新赋值成帧观察。解析只看"调用点之前最近的那一次"，
 *  否则协议类判据（这里读的是 adb 返回值）会被后面那行借用同名的写法误报成帧观察。 */
const FE_COLLISION = [
  'const xml = uiDump();',
  "let marker = adb(['shell', 'getprop', 'ro.build']);",
  "record('版本标记', marker === localText, 'n');",
  "marker = xml.includes('按钮'); // 后面复用同一个名字，与上面那条判据无关",
].join('\n')
/** 三态 `evidence(...)` 自带出口（invalid 时内部就 skipGroup）⇒ 不该再逼作者补一份字面名单。 */
const AJ_TRISTATE = [
  'if (box) {',
  "  evidence('甲判据', judgePresence({ found: false, captureFailed: captureFailed(), note: '采不到' }), '甲判据（本轮采集失效）');",
  "  record('乙判据', true, '这一格只在条件里进账，也没人宣布');",
  '}',
  "record('丙判据', true, '无条件进账');",
].join('\n')

/**
 * EX-12 第 8 步：来源核验的状态词（探针这边钉住的一份名单，与 device-guard 的处置表一一对得上）。
 * 少一个 ⇒ 那种状态没人接住；多一个 ⇒ 核验层根本给不出它。
 * 声明在 GUARD_CASES 之前：下面那张表要按它逐条展开处置用例。
 */
const FP_VERDICTS = ['current', 'stale', 'unknown-source', 'unverifiable']

/** 每个状态词该走哪条路。`judged` = 进台账判一次；`skipped` = 按未跑入账；`stop` = 停下本轮。 */
const DISPOSITION_WANT = {
  current: { judged: true, skipped: false, ok: true, stop: false },
  stale: { judged: true, skipped: false, ok: false, stop: true },
  'unknown-source': { judged: false, skipped: true, ok: false, stop: false },
  unverifiable: { judged: false, skipped: true, ok: false, stop: false },
}

/* 批 BA（**D5-T-283** 第二步 / D7 `T-MODEL-HEADER-SCOPE-1`）固定输入用的抬头原文与两个窗。
 * 原文按 `agent-runtime.js:modelUsageLine()` 的真实拼装抄（含 ` · ` 分隔与全角括号），
 * 因为这一批改的是**抬头自己把范围说出来**——样本长得不像真读数，尺子就只能证明自己没在看。 */
const BA_ISO_FROM = '2026-11-05T02:00:00.000Z'
const BA_ISO_TO = '2026-11-05T02:06:52.000Z'
const BA_HEADER_DECLARED_3 = `本轮模型：3 次（成 3 / 败 0） · 本轮口径=这一次分析 ${BA_ISO_FROM} → ${BA_ISO_TO}（台账每行的时刻与这两端是同一把钟） · token 1200`
const BA_HEADER_ZERO = `本轮模型：0 次（成 0 / 败 0） · 本轮口径=这一次分析 ${new Date(1000).toISOString()} → ${new Date(1000).toISOString()}（台账每行的时刻与这两端是同一把钟）`
/** 抬头声明的那一次分析的窗（设备钟；台账每行的 `at` 就在同一把钟上）。 */
const BA_WIN_DECLARED = { fromMs: Date.parse(BA_ISO_FROM), toMs: Date.parse(BA_ISO_TO) }
/** 驱动第 ⑫ 段那一段观察窗：比抬头的窗宽，**第十六轮那个 +7 就是这么来的**（不是矛盾，是两个窗）。 */
const BA_WIN_POLL = { fromMs: Date.parse('2026-11-05T01:40:00.000Z'), toMs: Date.parse('2026-11-05T02:20:00.000Z') }

const GUARD_CASES = [
  {
    name: '回灌：本轮后来出现冻结帧 ⇒ 取自界面帧的红按未跑折掉，且必须留"不是赦免"那句',
    call: (g) => g.foldRedsByLateFreeze({
      reds: [{ name: '帧上那条入口', ok: false }, { name: '引擎回执少了字段', ok: false }],
      staleFrames: 36,
      frameTitles: ['帧上那条入口'],
    }),
    expect: (r) => r.toFold.length === 1 && r.toFold[0] === '帧上那条入口'
      && r.kept.length === 1 && r.note.includes('降级不是赦免') && r.note.includes('36'),
    why: '11-11 的 c 段就是这个现场（36 帧、4 格被记成产品红）；折的是来历，不是结论',
  },
  {
    name: '回灌：名册外的红不折（协议 / 引擎侧 / adb 读数的红与树冻不冻无关）',
    call: (g) => g.foldRedsByLateFreeze({
      reds: [{ name: '引擎回执少了字段', ok: false }],
      staleFrames: 12,
      frameTitles: ['帧上那条入口'],
    }),
    expect: (r) => r.toFold.length === 0 && r.kept.length === 1,
    why: '折它就是替产品开脱（`foldRedByFocus` 同一个取舍：不登记就不折）',
  },
  {
    name: '回灌：本轮没有冻结证据 ⇒ 一条都不折（防"回灌"退化成万能豁免）',
    call: (g) => g.foldRedsByLateFreeze({
      reds: [{ name: '帧上那条入口', ok: false }],
      staleFrames: 0,
      frameTitles: ['帧上那条入口'],
    }),
    expect: (r) => r.toFold.length === 0 && r.note.includes('不开豁免'),
    why: '这一挡是判据的方向盘：没证据时红必须留在产品侧',
  },
  {
    name: '回灌：帧数读不出（null，本轮一次帧都没采过）⇒ 不折也不冒充"0 帧"',
    call: (g) => g.foldRedsByLateFreeze({
      reds: [{ name: '帧上那条入口', ok: false }],
      staleFrames: null,
      frameTitles: ['帧上那条入口'],
    }),
    expect: (r) => r.toFold.length === 0 && r.note.includes('没有冻结帧证据'),
    why: '`Number(null)===0` 那一族：读不出不能当成"采过且没冻"（C-040 / 批 AL 同口径）',
  },
  {
    name: '预览identity：无标题列表报告的原文片段回到阅读版 ⇒ 通过（2026-12-18 真机 D-084 回归）',
    call: (g) => g.judgeMarkdownPreview({
      rawModeOpened: true,
      rawSnippet: g.markdownPreviewSnippet(['- 门店分化是本期主线：East 与 West 行数同为 2，合计 2,710 对 1,740。']),
      readingTexts: ['门店分化是本期主线：East 与 West 行数同为 2，合计 2,710 对 1,740。'],
    }),
    expect: (r) => r.ok === true && r.state === 'agree',
    why: '旧驱动只认 Markdown 标题，遇到合法列表正文就误报产品红；新判据按真实正文片段核对',
  },
  {
    name: '预览identity：带标题报告仍通过（收紧不能罚合法形状）',
    call: (g) => g.judgeMarkdownPreview({
      rawModeOpened: true,
      rawSnippet: g.markdownPreviewSnippet(['# 数据快讯\n- East 合计 2,710，占 60.9%。']),
      readingTexts: ['数据快讯', 'East 合计 2,710，占 60.9%。'],
    }),
    expect: (r) => r.ok === true && r.state === 'agree',
    why: '标题只是正文的一种形状，不能因为修列表形状又把标题形状挡掉',
  },
  {
    name: '预览identity：阅读版没回到原文那段 ⇒ 红',
    call: (g) => g.judgeMarkdownPreview({
      rawModeOpened: true,
      rawSnippet: g.markdownPreviewSnippet(['- 门店分化是本期主线：East 与 West 行数同为 2，合计 2,710 对 1,740。']),
      readingTexts: ['另一段完全不同的正文内容，长度足够但不在原文里。'],
    }),
    expect: (r) => r.ok === false && r.state === 'disagree',
    why: '同一份预览的核心承诺：阅读版必须回到原文那段，不能只验证开关存在',
  },
  {
    name: '预览identity：原文开关没点到 ⇒ 未跑，不判产品红',
    call: (g) => g.judgeMarkdownPreview({ rawModeOpened: false, rawSnippet: '一段真实正文', readingTexts: ['一段真实正文'] }),
    expect: (r) => r.ok === false && r.state === 'no-basis',
    why: '没有原文帧就没有可比的一侧；这是采证缺口，不是预览坏了',
  },
  {
    name: '预览identity：阅读版仍带 Markdown 列表标记 ⇒ 红',
    call: (g) => g.judgeMarkdownPreview({
      rawModeOpened: true,
      rawSnippet: g.markdownPreviewSnippet(['- 门店分化是本期主线：East 与 West 行数同为 2，合计 2,710 对 1,740。']),
      readingTexts: ['- 门店分化是本期主线：East 与 West 行数同为 2，合计 2,710 对 1,740。'],
    }),
    expect: (r) => r.ok === false && r.state === 'disagree',
    why: '回到同一段但仍是裸 Markdown，说明阅读版那层没生效',
  },
  {
    name: '模型隔离：给了许可、本机具备 ⇒ 这一支才许说"本轮走真模型"（正向对照）',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: true, ready: true, mode: 'studio', model: 'auto' } },
      allowModel: true,
    }),
    expect: (r) => r.safe === true && r.claim === 'real-model' && r.note.includes('本轮走真模型'),
    why: '正向对照：收紧不能把合法那一支一起禁掉。批 CT-1-f 换源后 status 来自本机权威而非引擎侧回执',
  },
  {
    name: '模型隔离：信封 ok 但 result 不是对象 ⇒ 仍按 unknown 停口',
    call: (g) => g.assertModelIsolation({ status: { ok: true, result: null }, allowModel: true }),
    expect: (r) => r.safe === false && r.mode === 'stop' && r.code === 'unknown',
    why: '"答上来了但没内容"与"没答上来"同样不可据以开跑；换源后这一条守的是本机文件解析出空对象那一形',
  },
  {
    name: '模型隔离：只有登录态没有开关（ready 而 enabled=false）+ 没许可 ⇒ 仍停手',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: false, ready: true, mode: 'studio', model: 'auto' } },
      allowModel: false,
    }),
    expect: (r) => r.safe === false && r.code === 'on-without-permission',
    why: '两个键是**或**的关系：只钉 enabled 会漏掉"开关关着但登录态还在"那一支，而它同样可能花用户额度',
  },
  {
    name: '对账：闸说真模型、报告由谁生成说规则支 ⇒ disagree（这一轮真模型凭据不成立）',
    call: (g) => g.reconcileModelObservation({ gate: { claim: 'real-model' }, branch: 'rule' }),
    expect: (r) => r.ok === false && r.state === 'disagree',
    why: '三源里只要有一源反口，就不能把这轮记成"真模型验过"',
  },
  {
    name: '对账：闸说不会有模型、报告却落在模型支 ⇒ disagree（**进程内那一路不再豁免**）',
    call: (g) => g.reconcileModelObservation({ gate: { claim: 'deterministic' }, branch: 'model' }),
    expect: (r) => r.ok === false && r.state === 'disagree',
    why: '批 CT-1-f 收紧：旧版对进程内那一路直接判"不相关"，理由是"闸量的是引擎、进程内可用自备 Key"。闸换源后量的就是本机通道 ⇒ 豁免理由消失，这一支必须红',
  },
  {
    name: '对账：由谁生成没读到 ⇒ unreadable，既不报一致也不报矛盾',
    call: (g) => g.reconcileModelObservation({ gate: { claim: 'real-model' }, branch: '' }),
    expect: (r) => r.state === 'unreadable' && r.ok === true,
    why: '"没采到"要走未跑那条道，不许借道成"对上了"（C-040 三态）',
  },
  {
    name: '对账：两源对上 ⇒ agree（正向对照，防恒红）',
    call: (g) => g.reconcileModelObservation({ gate: { claim: 'real-model' }, branch: 'model' }),
    expect: (r) => r.state === 'agree' && r.ok === true,
    why: '只覆盖坏形状的判据会把合法形状一起罚掉',
  },
  {
    name: '清单：应答不是一个对象',
    call: (g) => g.parseInventory(undefined),
    expect: (r) => r.safe === false && r.code === 'transport',
    why: '连应答都没有 ⇒ 只能报"读不到"，绝不能报"本机没有数据集"',
  },
  {
    name: '清单：请求没发出去（status 0）',
    call: (g) => g.parseInventory({ status: 0, text: 'fetch failed' }),
    expect: (r) => r.safe === false && r.code === 'transport',
    why: '转发口断了与空库是两件事',
  },
  {
    name: '清单：引擎报业务失败',
    call: (g) => g.parseInventory({ status: 200, json: { ok: false, error: 'no such method' } }),
    expect: (r) => r.safe === false && r.code === 'refused',
    why: 'HTTP 200 + ok:false 是业务失败，不是空清单',
  },
  {
    name: '清单：items 不是数组',
    call: (g) => g.parseInventory({ status: 200, json: { ok: true, result: {} } }),
    expect: (r) => r.safe === false && r.code === 'shape',
    why: '形状不对就是读不出内容',
  },
  {
    name: '清单：某条缺 datasetId',
    call: (g) => g.parseInventory(FULL([{ name: '甲' }], 1)),
    expect: (r) => r.safe === false && r.code === 'bad-item',
    why: '编号不完整的清单不能拿去删（会删错或漏删）',
  },
  {
    name: '清单：只给了半份（total 58 / returned 50）',
    call: (g) => g.parseInventory(FULL(IDS(50), 58)),
    expect: (r) => r.safe === false && r.code === 'truncated',
    why: 'limit=50 读到 50 份而全库 58 份：当全量去清场就留下 8 份还自称"已清空"',
  },
  {
    name: '清单：协议完整且 total=0',
    call: (g) => g.parseInventory(FULL([], 0)),
    expect: (r) => r.safe === true && r.state === 'known-empty',
    why: '这才是唯一能说出"本来就是空的"那一支',
  },
  {
    name: '清场：没有导入前快照',
    call: (g) => g.planCleanup({ inventory: g.parseInventory(FULL(IDS(2), 2)), beforeIds: null, target: { serial: 'emulator-5554', qemu: '1', dedicated: true } }),
    expect: (r) => r.mode === 'refused' && r.ids.length === 0 && r.notCovered.length > 0,
    why: '说不出哪几份是本轮造出来的，就一份也不动（datasetId 由内容决定，"我导入过"证明不了归属）',
  },
  {
    name: '清场：有快照 ⇒ 只清新增那枚',
    call: (g) => g.planCleanup({ inventory: g.parseInventory(FULL(IDS(3), 3)), beforeIds: ['ds_000000000001', 'ds_000000000002'], target: { serial: 'emulator-5554', qemu: '1', dedicated: false } }),
    expect: (r) => r.mode === 'owned' && JSON.stringify(r.ids) === JSON.stringify(['ds_000000000003']),
    why: '本轮新建的编号 = 现在有的 − 导入前有的（集合差，不是计数）',
  },
  {
    name: '清场：导入前已有数据、本轮重导命中同一编号 ⇒ 一份都不删',
    call: (g) => g.planCleanup({ inventory: g.parseInventory(FULL(IDS(2), 2)), beforeIds: ['ds_000000000001', 'ds_000000000002'], target: { serial: 'emulator-5554', qemu: '1', dedicated: false } }),
    expect: (r) => r.mode === 'refused' && r.ids.length === 0 && r.owned.length === 0,
    why: 'datasetId 由内容 sha256 决定：重导同一份表格回到原有编号，它不是"本轮造出来的"，删它就是删用户的数据',
  },
  {
    name: '清场：真机 + --allow-wipe ⇒ 拒绝',
    call: (g) => g.planCleanup({ inventory: g.parseInventory(FULL(IDS(2), 2)), beforeIds: [], target: { serial: 'YOUR_DEVICE_HOST:5555', qemu: '', dedicated: false }, allowWipe: true }),
    expect: (r) => r.mode === 'refused' && r.notCovered.length >= 2,
    why: '用户手机上永远不清场；未覆盖要如实记进分母',
  },
  {
    name: '清场：登记过的专用模拟器 ⇒ 放行',
    call: (g) => g.planCleanup({ inventory: g.parseInventory(FULL(IDS(2), 2)), beforeIds: [], target: { serial: 'emulator-5554', qemu: '1', dedicated: true }, allowWipe: true }),
    expect: (r) => r.mode === 'wipe' && r.ids.length === 2 && r.permissionSource === 'dedicated-avd',
    why: '三重许可同时成立才允许清空专用测试机',
  },
  {
    name: '真机外部许可保留自己的来源，D-117 不许念成专用 AVD 三重许可',
    call: (g) => {
      const plan = g.planCleanup({ inventory: g.parseInventory(FULL(IDS(2), 2)), beforeIds: ['ds_old'], target: { serial: 'YOUR_DEVICE_HOST:33245', qemu: '0', dedicated: false }, allowWipe: true, externalAdmission: { proceed: true, note: '五件齐' } });
      const scope = g.judgeCleanupScope({ plan, beforeIds: ['ds_old'], accepted: plan.ids, probe: { attempted: true, rejected: true, inventoryUnchanged: true }, verdict: { verified: true, ok: true, code: 'removed', note: '逐枚一致' } });
      return { plan, ownership: scope.items.find((i) => i.key === 'ownership') };
    },
    expect: (r) => r.plan.permissionSource === 'real-allowance' && /真机外部许可/.test(r.ownership.note) && !/专用登记/.test(r.ownership.note),
    why: '许可路径是结构化事实：真机走外部五件闸，模拟器走专用登记 + qemu + --allow-wipe；两种不能共用一句归因',
  },
  {
    name: '删后核对：条数相同但删错了那份',
    call: (g) => {
      const before = g.parseInventory(FULL(IDS(2), 2))
      const plan = { mode: 'owned', ids: ['ds_000000000002'], beforeIds: ['ds_000000000001'] }
      return g.verifyRemoval({ plan, before, accepted: ['ds_000000000002'], after: g.parseInventory(FULL([{ datasetId: 'ds_000000000002' }], 1)) })
    },
    expect: (r) => r.ok === false && r.code === 'wrong-delete' && r.residual.length === 1 && r.wrongDelete.length === 1,
    why: '库里还剩 1 份、说好也该剩 1 份——计数相等会把它放成绿；集合比对才看得见"删错了谁 + 漏删了谁"，且误删比漏删先报',
  },
  {
    name: '删后核对：删除回了成功、重读却还在',
    call: (g) => g.verifyRemoval({
      plan: { mode: 'owned', ids: ['ds_000000000002'], beforeIds: ['ds_000000000001'] },
      before: g.parseInventory(FULL(IDS(2), 2)),
      accepted: ['ds_000000000002'],
      after: g.parseInventory(FULL(IDS(2), 2)),
    }),
    expect: (r) => r.ok === false && r.code === 'not-removed',
    why: '引擎说"删了"不算，以删后重读的实际余集为准（只回成功不删除是真实形态）',
  },
  {
    name: '删后核对：重读失败',
    call: (g) => g.verifyRemoval({ plan: { mode: 'wipe', ids: ['ds_000000000001'], beforeIds: [] }, before: g.parseInventory(FULL(IDS(1), 1)), accepted: ['ds_000000000001'], after: g.parseInventory({ status: 0, text: 'boom' }) }),
    expect: (r) => r.ok === false && r.verified === false && r.note.includes('无法确认'),
    why: '"删完读不到"要报成无法确认，既不算删干净、也不算没删干净',
  },
  {
    name: '删后核对：真的清干净了',
    call: (g) => g.verifyRemoval({ plan: { mode: 'wipe', ids: ['ds_000000000001', 'ds_000000000002'], beforeIds: [] }, before: g.parseInventory(FULL(IDS(2), 2)), accepted: ['ds_000000000001', 'ds_000000000002'], after: g.parseInventory(FULL([], 0)) }),
    expect: (r) => r.ok === true && r.residual.length === 0,
    why: '期望余集是空且实际读到空 ⇒ 这才配说"已清空"',
  },
  {
    /* 真机第八轮（2026-11-02）D-106 / D-118 的实况形状，固定输入复刻：第七轮崩在半路，把样例那份
     * 留在机上；第八轮开头的快照因此把它算成"该留的"，中途『清理回归样本』又把它删了（样本按内容
     * 定号，本轮导入拿到的是同一枚），最后一轮清场删的是用户那份。旧的全集取 快照 ∪ 删前清单，
     * 于是把"本轮自己在清场前删掉的一次离开"报成"本次清场误删"。 */
    name: '删后核对：快照里那枚在动手前就被本轮删掉了 ⇒ 不算本次误删',
    call: (g) => g.verifyRemoval({
      plan: { mode: 'wipe', ids: ['ds_000000000001'], beforeIds: ['ds_000000000001', 'ds_34b4d5917bf6'] },
      before: g.parseInventory(FULL(IDS(1), 1)),
      accepted: ['ds_000000000001'],
      after: g.parseInventory(FULL([], 0)),
    }),
    expect: (r) => r.ok === true && r.code === 'clean'
      && r.vanishedBeforeAction.length === 1 && r.vanishedBeforeAction[0] === 'ds_34b4d5917bf6'
      && r.note.includes('动手前就不在库中'),
    why: '期望余集的全集＝动手那一刻库里的实况；快照里已被本轮自删的那枚只当证据报出来，不进余集、不背这次的锅',
  },
  {
    /* 上面那条收窄不能顺手放过真误删：只要一枚在 `before.ids` 里（动手时还在），又不在删除集合里，
     * 重读时没了就必须红——这一条与快照怎么写无关，专门钉"收窄 ≠ 放宽"。 */
    name: '删后核对：动手时还在库里、又不在删除集合的那枚被删了 ⇒ 仍报误删',
    call: (g) => g.verifyRemoval({
      plan: { mode: 'owned', ids: ['ds_000000000002'], beforeIds: ['ds_000000000001', 'ds_000000000003'] },
      before: g.parseInventory(FULL(IDS(3), 3)),
      accepted: ['ds_000000000002'],
      after: g.parseInventory(FULL(IDS(1), 1)),
    }),
    expect: (r) => r.ok === false && r.code === 'wrong-delete'
      && r.wrongDelete.join() === 'ds_000000000003' && r.vanishedBeforeAction.length === 0,
    why: '收窄的是全集的来历，不是误删的触发条件：动到"动手时还在、且没同意删"的一枚，必须当场红',
  },
  {
    name: '删后核对：动手前清单里没有、重读时却在库里（计划外新增）',
    call: (g) => g.verifyRemoval({
      plan: { mode: 'owned', ids: ['ds_000000000001'], beforeIds: [] },
      before: g.parseInventory(FULL(IDS(1), 1)),
      accepted: ['ds_000000000001'],
      after: g.parseInventory(FULL([{ datasetId: 'ds_000000000009' }], 1)),
    }),
    expect: (r) => r.ok === false && r.code === 'unexpected-presence'
      && r.unplanned.join() === 'ds_000000000009' && !/误删|漏删/.test(r.note),
    why: '第三种形状不许塞进"漏删/误删"：库里多出来的那枚既不是本轮删的、动手前也不在，说明有人在轮中往里写',
  },
  /* 批 AD 第一组：清场结论的折句 `summarizeRemovalVerdict`。立的账是"尾巴里那句才是结论"——
   * 过去 `brief(note, 80)` 会先把最后落笔的"引擎未接受 N 笔"截掉，读数看起来只是难看。 */
  {
    name: '折句：误删与"引擎没接受"同时在场时，两句都要在（不许谁被截掉）',
    call: (g) => g.summarizeRemovalVerdict({
      verified: true, ok: false, code: 'wrong-delete',
      wrongDelete: ['ds_old_user'], residual: [], unplanned: [],
      notAccepted: ['ds_new_1', 'ds_new_2'], vanishedBeforeAction: [],
    }),
    expect: (r) => /误删 ds_old_user/.test(r) && /引擎未接受 ds_new_1、ds_new_2/.test(r),
    why: 'code 只带最严重那一类；另外两类靠结构化字段补报——摘掉补报就只剩"误删"，读者会以为删除调用全被接受了',
  },
  {
    name: '折句：同类超过两枚时折成"另有 N 枚"，不铺开也不静默丢',
    call: (g) => g.summarizeRemovalVerdict({
      verified: true, ok: false, code: 'not-removed',
      residual: ['ds_a', 'ds_b', 'ds_c', 'ds_d'], wrongDelete: [], unplanned: [], notAccepted: [], vanishedBeforeAction: [],
    }),
    expect: (r) => r.includes('漏删 ds_a、ds_b（另有 2 枚未列）') && !/ds_d/.test(r),
    why: '限长是为了不吃掉结论，不是为了让台账好看：少列的枚数必须写出来（D5-T-064 那一族：说不清就是没核对）',
  },
  {
    name: '折句：过了也如实带上"本轮清场前自删"那一句',
    call: (g) => g.summarizeRemovalVerdict({
      verified: true, ok: true, code: 'clean', vanishedBeforeAction: ['ds_ghost_1'],
    }),
    expect: (r) => /逐枚比对一致/.test(r) && /本轮清场前自删 ds_ghost_1/.test(r),
    why: '批 AC 把 vanished 从判定里挪出去，但**不许挪出产物体**：绿格上也得看得见上一轮留下了什么',
  },
  {
    name: '折句：没核verified 时回落到原文，不编一句"一致"',
    call: (g) => g.summarizeRemovalVerdict({ verified: false, note: '删除后没能重读清单：这是无法确认' }),
    expect: (r) => r.includes('无法确认') && !/一致/.test(r),
    why: '"读不到"与"读到了且一致"必须长得不一样（C-040 那一族）',
  },
  /* 批 AD 第二组：长等待的屏幕复查覆盖 `findLongUiWaitGaps`——覆盖是算出来的，不是数正则数出来的。 */
  {
    name: '长等待覆盖：90s 的 UI 轮询带了复查 ⇒ 通过',
    call: (g) => g.findLongUiWaitGaps({
      source: "async function seg() {\n  for (let i = 0; i < 30; i++) {\n    await new Promise((r) => setTimeout(r, 3000));\n    if (i % 10 === 9) await wakeGuard('x');\n    const x = uiDump();\n  }\n}\n",
    }),
    expect: (r) => r.ok === true && r.required === 1 && r.checked === 1 && r.gaps.length === 0,
    why: '这是批 AC 之后的目标形状：段首查一次不够，长轮询里要周期查',
  },
  {
    name: '长等待覆盖：同一处把复查摘掉 ⇒ 必须点名（计数式写法在这里会漏）',
    call: (g) => g.findLongUiWaitGaps({
      source: "async function seg() {\n  for (let i = 0; i < 30; i++) {\n    await new Promise((r) => setTimeout(r, 3000));\n    await wakeGuard('别处');\n    const y = 1;\n  }\n  for (let i = 0; i < 45; i++) {\n    await new Promise((r) => setTimeout(r, 2000));\n    const x = uiDump();\n  }\n}\n",
    }),
    expect: (r) => r.ok === false && r.gaps.length === 1 && /45/.test(r.gaps[0].name) && r.gaps[0].budgetMs === 90000,
    why: '整份文件里 wakeGuard 有 1 处（另一段），单看调用点计数"≥8"式的老写法会绿；按块体算才知道这 90s 的 UI 轮询里没人复查',
  },
  {
    name: '长等待覆盖：10s 的 UI 轮询不必查（阈值不是随手写的，也不许松到看不见 90s）',
    call: (g) => g.findLongUiWaitGaps({
      source: "for (let i = 0; i < 10; i++) {\n  await new Promise((r) => setTimeout(r, 1000));\n  const x = uiDump();\n}\n",
    }),
    expect: (r) => r.ok === true && r.required === 0,
    why: '把阈值压到 0 会把每一帧都当长等待（噪声 ⇒ 常年黄灯）；把默认调到 300s 会让上面那两条 90s 的漏过去——两支变异钉的就是这两端',
  },
  {
    name: '长等待覆盖：只读 pid、不消费 UI 帧的 90s 轮询不算',
    call: (g) => g.findLongUiWaitGaps({
      source: "for (let i = 0; i < 45; i++) {\n  await new Promise((r) => setTimeout(r, 2000));\n  pidAfter = await pidOf();\n}\n",
    }),
    expect: (r) => r.ok === true && r.required === 0 && r.loops === 0,
    why: '黑屏不会让 pidOf 读出假东西：要求它复查只是把 adb 调用塞进不需要它的地方（判据要认得出"这一段看不见界面"）',
  },
  {
    name: '长等待覆盖：reveal 一族带解构默认参数时，块体必须从箭头之后起算（本轮真踩过）',
    call: (g) => g.findLongUiWaitGaps({
      source: "const reveal = async (needle, { exact = true, maxSwipes = 6 } = {}) => {\n  for (let i = 0; i < maxSwipes; i++) {\n    await new Promise((r) => setTimeout(r, 900));\n    const next = uiDump();\n  }\n}\n",
    }),
    expect: (r) => r.ok === false && r.gaps.length === 1 && r.gaps[0].name === 'reveal',
    why: '屏上出现「参数对象」那一对花括号就停住的话，量到的是形参不是函数体 ⇒ reveal 整族从尺子里消失（批 AD 首跑正是这形：required 少 3）',
  },
  /* 批 AD 第三组：输入面扩充的前置 `normalizeForTyping`——它只做变形，裁决权留在 inputSafety。 */
  {
    name: '归一化：空白折下划线并报 rewritten（不折就会被设备 shell 截成前半截）',
    call: (g) => g.normalizeForTyping('top store 2026'),
    expect: (r) => r.canonical === 'top_store_2026' && r.rewritten === true && r.mapped.length === 1 && r.unmapped.length === 0,
    why: '折形必须说出来；静默折形就是把"你问这句"变成"设备收到那串"（D5-T-243 的放大版）',
  },
  {
    name: '归一化：控制字符删掉并记一笔（换行等价于一次回车）',
    call: (g) => g.normalizeForTyping('a\nb\rc'),
    expect: (r) => r.canonical === 'abc' && r.rewritten === true && /控制字符 2 处/.test(r.mapped.join()),
    why: '留着换行等于自己按了一次发送键',
  },
  {
    name: '分工钉子：元字符原样保留 ⇒ 由 inputSafety 拒发（裁决不搬到归一化那层）',
    call: (g) => {
      const n = g.normalizeForTyping('x$(id)y')
      return `${n.canonical}|${n.unmapped.length}|${g.inputSafety(n.canonical).safe}`
    },
    expect: (r) => r === 'x$(id)y|1|false',
    why: '把元字符映射成别的字母＝替用户改了问题。归一化只登记、不动手，拒发由闸门判——两层顶包过一次，批 Y 那支"摘掉闸门"的变异就抓不到了',
  },
  {
    name: '分工钉子：非 ASCII 原样保留 ⇒ 由 inputSafety 拒，不猜罗马字',
    call: (g) => {
      const n = g.normalizeForTyping('门店')
      return `${n.canonical}|${g.inputSafety(n.canonical).safe}`
    },
    expect: (r) => r === '门店|false',
    why: '"该转成哪个拼音"没有读数，替用户转就是编（与 D3-D-056 那条"语言交给用户选"同一条口径）',
  },
  {
    name: '超长载荷不截断（长度原样保留，由闸门按上限拒）',
    call: (g) => {
      const long = 'k'.repeat(70)
      const n = g.normalizeForTyping(long)
      return `${n.canonical.length}|${g.inputSafety(n.canonical).safe}`
    },
    expect: (r) => r === '70|false',
    why: '截断就是把"你问这一长句"变成"你问前半句"，而读回那一格会忠实说逐字相等',
  },
  {
    name: '不是字符串时不 String()：undefined 不许变成 "undefined" 这条真问题',
    call: (g) => {
      const n = g.normalizeForTyping(undefined)
      return `${n.notAString}|${n.canonical.length}|${g.inputSafety(n.canonical).code}`
    },
    expect: (r) => r === 'true|0|empty',
    why: '"没传"与"传了空"必须分得开（T-READBACK-1 那一族），而 String(undefined) 会把前者伪装成一条能发送的载荷',
  },
  /* 批 AD：出口发 `norm.canonical` 这个新形状，只在出口真的按 normalize → 裁决 排过时才认。 */
  {
    name: '打字点形状：出口发归一化变量、且出口确实 normalize→gate 排过序 ⇒ 认',
    call: (g) => g.judgeInputCallSites({ rawSites: 1, inGateSites: 1, typeSites: 1, literalTypeSites: 1, canonicalSites: 1, gateNormalizes: true }),
    expect: (r) => r.ok === true && r.canonicalSites === 1,
    why: '批 AD 之后出口里送的是"折过形的那一串"而不是原话；顺序在场时这是允许的（而且比原话更安全）',
  },
  {
    name: '打字点形状：出口发归一化变量、但那处出口没做归一化 ⇒ 红（闸门摘了也照样发）',
    call: (g) => g.judgeInputCallSites({ rawSites: 1, inGateSites: 0, typeSites: 1, literalTypeSites: 1, canonicalSites: 1, gateNormalizes: false }),
    expect: (r) => r.ok === false && /顺序/.test(r.why),
    why: '"发的是 canonical"这个名字本身不证明任何东西：把 normalize 摘掉、只留 inputSafety(payload) 再发 norm.canonical，四个计数照样全绿——所以认的是顺序在场',
  },
  /* 批 AF：跨 App 自动化（SAF / DocumentsUI）的失败归因层。现在**故意没接线**（真机暂缓），
   * 所以这一层先把"归因怎么写"钉死，等接线那天脚本只交读数、不再临场决定算谁的。 */
  {
    name: '外部面板：这一步根本没做 ⇒ na（不许写成"点了没反应"）',
    call: (g) => g.judgeExternalPanelStep({ attempted: false, panelMarkersExpected: ['最近项目'], panelMarkersSeen: [] }),
    expect: (r) => r.state === 'na' && r.code === 'not-attempted' && r.ok === false && /根本没做/.test(r.note),
    why: 'D5-T-251 那一族：采证句替没做过的步骤编失败原因，下一轮就有人去改一个本来就好的产品',
  },
  {
    name: '外部面板：需要用户授权 ⇒ gap 且停在按钮之前（unauthorized）',
    call: (g) => g.judgeExternalPanelStep({ attempted: true, grantNeeded: true, panelMarkersExpected: ['允许'], panelMarkersSeen: ['允许'] }),
    expect: (r) => r.state === 'gap' && r.code === 'unauthorized' && /不替用户点/.test(r.note),
    why: '授权的主体是人（C-092 的边界，也是"不为凑绿翻别人开关"那条在设备侧的镜像）；把它折成产品红就等于诬告',
  },
  {
    name: '外部面板：树采不到 ⇒ gap，不是"面板上没有"',
    call: (g) => g.judgeExternalPanelStep({ attempted: true, treeReadable: false, panelMarkersExpected: ['最近项目'], panelMarkersSeen: [] }),
    expect: (r) => r.state === 'gap' && r.code === 'unreadable' && /不等于/.test(r.note),
    why: '别的 App 的窗口经常不给 dump，或屏在这一步黑了——采不到与没有是两件事（C-091 同族）',
  },
  {
    name: '外部面板：一个标志都没读到 ⇒ panel-unrecognized，说不出"少了什么"更说不出"产品坏了"',
    call: (g) => g.judgeExternalPanelStep({ attempted: true, panelMarkersExpected: ['最近项目', '浏览应用文件'], panelMarkersSeen: [] }),
    expect: (r) => r.state === 'gap' && r.code === 'panel-unrecognized' && r.missing.length === 2,
    why: '认不出这一屏是哪一个版本的 DocumentsUI 时，任何"缺项"结论都是猜——先证明认得出来，才有资格数少了什么',
  },
  {
    name: '外部面板：认得出但少了两个标志 ⇒ panel-changed，归因给那个 App 的界面',
    call: (g) => g.judgeExternalPanelStep({
      attempted: true, panelMarkersExpected: ['最近项目', '浏览应用文件', '文件'], panelMarkersSeen: ['最近项目', '浏览应用文件'],
    }),
    expect: (r) => r.state === 'gap' && r.code === 'panel-changed' && r.missing.join() === '文件' && !/产品缺陷/.test(r.note),
    why: '那是另一个 App，它升级不改我们的代码；把"它的界面变了"报成"产品坏了"是诬告，且会把真缺陷挤到背景噪声里',
  },
  {
    name: '外部面板：面板齐、动作做了、读不到产品侧回执 ⇒ gap（no-outcome）',
    call: (g) => g.judgeExternalPanelStep({
      attempted: true, panelMarkersExpected: ['最近项目'], panelMarkersSeen: ['最近项目'], actionDone: true, productOutcome: null, productExpected: '已选择',
    }),
    expect: (r) => r.state === 'gap' && r.code === 'no-outcome',
    why: '"我们做完动作"与"产品真的接住了"之间还差一次读数；缺那次读数就报无法确认，不许默认成通过（C-094 那一族）',
  },
  {
    name: '外部面板：四件齐而产品侧没接住 ⇒ 这才是 failed（唯一的红档）',
    call: (g) => g.judgeExternalPanelStep({
      attempted: true, panelMarkersExpected: ['最近项目'], panelMarkersSeen: ['最近项目'], actionDone: true,
      productOutcome: '导入失败：读取被取消', productExpected: '已导入',
    }),
    expect: (r) => r.state === 'failed' && r.ok === false && r.code === 'product-red' && /产品缺陷/.test(r.note),
    why: '前面六种落点都排除了，这一支才配指控产品——归因层的价值就在于让"红"只剩一个入口',
  },
  /* 批 AP：接线那天补的两块纯层——落点→来历的查表，与按 content-desc 认条目的取标器。
   * 下面这些形状全部来自本批在 PZ261A-API36 上实测到的面板树（不是编的样例）。 */
  {
    name: '面板落点查表：gap 那几种各有各的来历，绿与产品红都不进未跑清单',
    call: (g) => ['unreadable', 'unauthorized', 'panel-changed', 'not-attempted', 'ok', 'product-red']
      .map((code) => ({ code, m: g.mapPanelStepCause({ code }) })),
    expect: (rs) => rs.every((r) => r.m.ok === true)
      && rs.find((r) => r.code === 'unreadable').m.cause === 'no-basis'
      && rs.find((r) => r.code === 'unauthorized').m.cause === 'no-permission'
      && rs.find((r) => r.code === 'panel-changed').m.cause === 'not-run'
      && rs.find((r) => r.code === 'ok').m.cause === ''
      && rs.find((r) => r.code === 'product-red').m.cause === '',
    why: '"面板读不到"不许标成 capture（那一档与帧计数绑死，标了会在正常轮次里造自相矛盾的红）；而绿与产品红**不许**被折成未跑——折了就等于给真缺陷发通行证',
  },
  {
    name: '面板落点查表：表里没有的落点 ⇒ 红（不许当成"没有来历"混进未跑）',
    call: (g) => g.mapPanelStepCause({ code: 'panel-mysterious' }),
    expect: (r) => r.ok === false && r.known === false && /不许把它静默当成/.test(r.note),
    why: '批 AM 把"缺标签"立成一档红，这一条是它在映射层的对应物：新落点没登记就走不到宣布点，红在这里而不是安静地漏在那里',
  },
  {
    name: '面板落点查表：映射指向词表外的标签 ⇒ 红（两处词表对不上）',
    call: (g) => g.mapPanelStepCause({ code: 'unreadable', table: { unreadable: 'capture-ish' } }),
    expect: (r) => r.ok === false && r.inVocabulary === false && /词表/.test(r.note),
    why: '查表这一层自己也可能拼错一个词——那时运行时会得到 SKIP_CAUSES 里没有的标签，分档又数不到它（正是批 AM 抓的那种形状）',
  },
  {
    name: '取标器：按 content-desc **前缀**命中（实测文件名不住在 text 里）',
    call: (g) => g.pickPanelTarget({
      xml: '<node text="" content-desc="table-en.png, 14.94 kB, 07:54" clickable="false" bounds="[120,760][366,866]"/>',
      wantName: 'table-en.png',
    }),
    expect: (r) => r.found === true && r.x === 243 && r.y === 813 && r.authHit === '',
    why: '只按 text 找的那版探针把这枚条目读成了"不在"——**按内容认元素要先知道内容住在哪个属性**（与"读到值不等于写入落地"同族）',
  },
  {
    name: '取标器：预览那一条不算条目（startsWith，不是 includes）',
    call: (g) => g.pickPanelTarget({
      xml: '<node content-desc="预览“table-en.png”文件" clickable="true" bounds="[300,700][360,752]"/>',
      wantName: 'table-en.png',
    }),
    expect: (r) => r.found === false && r.candidates === 0 && /认不出≠没有/.test(r.note),
    why: '同一枚文件在树上会出现两条：条目与预览入口。点预览不会把 URI 交回我们 ⇒ 前缀匹配是这里的语义，写成 includes 就是把动线点到死路上',
  },
  {
    name: '取标器：树里有授权那一格 ⇒ 先停，found 一律给 false',
    call: (g) => g.pickPanelTarget({
      xml: '<node content-desc="table-en.png, 1 kB" bounds="[1,2][3,4]"/><node content-desc="允许访问全部文件" clickable="true" bounds="[10,20][30,40]"/>',
      wantName: 'table-en.png',
    }),
    expect: (r) => r.found === false && /允许访问全部文件/.test(r.authHit) && /不替用户点/.test(r.note),
    why: '授权的主体是人（C-092）；取标器把"看见授权"报成硬条件，调用方就没法"顺手先点了再说"——顺序本身就是守卫',
  },
  {
    name: '取标器：只有 text 没有 desc ⇒ 默认仍读不出，不报"面板上没有"',
    call: (g) => g.pickPanelTarget({ xml: '<node text="table-en.png" bounds="[1,2][3,4]"/>', wantName: 'table-en.png' }),
    expect: (r) => r.found === false && r.candidates === 0 && r.nodes === 1 && /认不出≠没有/.test(r.note),
    why: '默认路径仍只认 content-desc；OEM 的 text 回退必须由调用方按面板包名显式开（见下一条），不许把默认面放宽到"任何 text 都点"',
  },
  {
    name: '取标器：OEM 文件管理器把文件名放在 text ⇒ allowText 时按 text 前缀命中',
    call: (g) => g.pickPanelTarget({ xml: '<node text="table-en.png" clickable="true" bounds="[52,1058][390,1188]"/>', wantName: 'table-en.png', allowText: true }),
    expect: (r) => r.found === true && r.x === 221 && r.y === 1123 && r.via === 'text',
    why: '2026-11-26 真机实测：com.stepos.filemanager 的 content-desc 为空、文件名住在 text；不加这一路，面板认得却永远选不中（6 格 OCR/SAF 未跑的直接原因）',
  },
  {
    name: '取标器：OEM 的预览入口在 text 里也不点（allowText 仍用 startsWith）',
    call: (g) => g.pickPanelTarget({ xml: '<node text="预览“table-en.png”文件" clickable="true" bounds="[300,700][360,752]"/>', wantName: 'table-en.png', allowText: true }),
    expect: (r) => r.found === false && r.candidates === 0,
    why: '回退不是把"前缀匹配"换掉：预览入口的文字以「预览」开头，点它不会把 URI 交回我们——两路都必须是 startsWith',
  },
  {
    name: '取标器：没树或没目标名 ⇒ 空手不硬判（不许把"没交参数"读成"面板是空的"）',
    call: (g) => g.pickPanelTarget({ xml: '', wantName: '' }),
    expect: (r) => r.found === false && r.nodes === 0 && /不等于面板上没有/.test(r.note),
    why: '调用方在面板根本没起来时也走这一支；措辞必须留在"没读到"，否则下一轮就有人拿它当"系统没给文件"的证据',
  },
  /* 批 AP：组名必须字面量这条**由尺子判红**了（过去只写在 D5-T-261 的警告里）。
   * 两条样例各钉一面：非字面量要红，evidence 那一处漏斗要豁免。 */
  {
    name: '宣布点：组名写成模板 ⇒ 红（名单抠不出，已宣布的格子会变成欠账）',
    call: (g) => g.judgeSkipCauseLabels({ source: "skipGroup(`甲（${code}）`, ['甲判据'], '为什么', 'not-run');" }),
    expect: (r) => r.ok === false && r.anonNames.length === 1,
    why: '落点码一顺手插进组名，台账与"跳过要宣布"那把尺子就同时看不见这份名单——红要落在写下的那一刻，不是落在下一轮的 [!] 上',
  },
  {
    name: '宣布点：evidence 那一处漏斗的组名来自调用方 ⇒ 豁免（但只有这一支）',
    call: (g) => g.judgeSkipCauseLabels({ source: [
      'function evidence(title, item) {',
      "  skipGroup(why ?? `证据「${title}」没读到`, [title], '没有观察值', item?.cause);",
      '}',
    ].join('\n') }),
    expect: (r) => r.ok === true && r.anonNames.length === 0 && r.byForward['判定透传'] === 1,
    why: '豁免要给得准：写成"凡是透传形态都免检"会让面板那一处的模板组名一起漏掉（本批第一版就是这么写的，变异当场报了没有牙）',
  },
  {
    name: '外部面板：全绿形状 ⇒ passed',
    call: (g) => g.judgeExternalPanelStep({
      attempted: true, panelMarkersExpected: ['最近项目'], panelMarkersSeen: ['最近项目'], actionDone: true,
      productOutcome: '已导入 1 份表格', productExpected: '已导入',
    }),
    expect: (r) => r.state === 'passed' && r.ok === true,
    why: '正向形状也要有钉子，否则"红"这一支可以随便挪位置而没人发现',
  },
  {
    name: '接线状态：未接线但**宣布过** ⇒ 可接受（缺口不是通过）',
    call: (g) => g.judgePanelWiring({ exported: true, registered: true, callSites: 0, declared: true }),
    expect: (r) => r.ok === true && r.wired === false && /未接线/.test(r.why),
    why: '带开关的判据不许静默跳过：没接线必须是被宣布过的状态，等真接线那天 `wired` 从 false 变 true 是看得见的',
  },
  {
    name: '接线状态：未接线也没宣布 ⇒ 红（某天发现空白的代价太大）',
    call: (g) => g.judgePanelWiring({ exported: true, registered: true, callSites: 0, declared: false }),
    expect: (r) => r.ok === false && /宣布/.test(r.why),
    why: '"接了但坏"与"从来没接"在产物里必须长得不一样——这正是本项目反复立的那条账',
  },
  /* 批 AK 尺子②：缺席那一面的三态判定（在场可信、缺席不可信）。 */
  {
    name: '缺席 + 本轮采证失效 ⇒ 未跑（冻住的一帧不能把"不在"写成通过）',
    call: (g) => g.judgeAbsence({ absent: true, captureFailed: true, note: '它不在场' }),
    expect: (r) => r.ok === false && r.state === 'invalid' && /采不到不能当成/.test(r.note),
    why: 'judgePresence 在这一档会先返回通过、根本不看采集状态——"该不在场"的判据拿它当出口，等于把假绿的钥匙交给最不可信的那种读数',
  },
  {
    name: '缺席 + 树是活的 ⇒ 通过（该不见的确实不见了）',
    call: (g) => g.judgeAbsence({ absent: true, captureFailed: false, note: '目录里不再露那四项' }),
    expect: (r) => r.ok === true && r.state === 'passed' && r.note === '目录里不再露那四项',
    why: '正向钉子：这一档不许被折成未跑，否则"收起生效了"这类判据永远证不了',
  },
  {
    name: '该不见的还在场 ⇒ 红（这一档与采没采到无关）',
    call: (g) => g.judgeAbsence({ absent: false, captureFailed: true, note: '还露着' }),
    expect: (r) => r.ok === false && r.state === 'failed' && r.note === '还露着',
    why: '读到东西是可信的：冻结的一帧"看见"了不该在的东西，仍然是产品的事——只许折"看不见"那一侧',
  },
  {
    name: '两个参数都没给 ⇒ 红而不是通过（默认值不许把自己判成绿）',
    call: (g) => g.judgeAbsence({}),
    expect: (r) => r.ok === false && r.state === 'failed',
    why: '读不到就是不判定；缺省值只能朝"不许通过"那一侧倒（C-040 同一口径）',
  },
  /* 批 AK 尺子③：帧观察必须走三态出口——钉的是取数来历，不是文案也不是条数。 */
  {
    name: '帧观察的合成样本：走 evidence+judgePresence 的那条不算漏网、两态 record 那条算',
    call: (g) => g.judgeFrameEvidence({ source: FE_DIRTY + '\n' + FE_CLEAN }),
    expect: (r) => r.ok === false && r.offenders.length === 1 && r.offenders[0] === '入口那条',
    why: '协议类那条（读引擎应答）不许被卷进来——这条尺子只禁"拿一次采样的形状指控产品"，不是"全仓都得三态"',
  },
  {
    name: '一层间接：条件引用的是"定义在帧上"的布尔 ⇒ 照样点名',
    call: (g) => g.judgeFrameEvidence({ source: FE_INDIRECT }),
    expect: (r) => r.ok === false && r.offenders[0] === '间接那条',
    why: '`seen` 这种一眼看不出的中间变量是这一族最常见的写法；只认裸 `xml.includes(` 就等于放过九成',
  },
  /* 批 AS 把解析扩到两层，同时把"误报"三面各钉一条固定输入——扩检测面积这件事，
   * 假红与假绿一样致命：一条乱指的尺子会让人给协议类判据硬套三态（批 AK 立它时就警告过）。 */
  {
    name: '两层间接（shown ← rows ← 帧）⇒ 第二跳也要点名',
    call: (g) => g.judgeFrameEvidence({ source: FE_INDIRECT2 }),
    expect: (r) => r.ok === false && r.offenders.includes('两层那条'),
    why: '真机上这类写法照出 5 条（roleOpened / promptShown / canAsk / answerTag / onStudio），只解一层等于宣称收口了、其实盲区还在',
  },
  {
    name: '定罪要留下链条：chains 里能看出它经由哪个变量、哪一行赋值',
    call: (g) => g.judgeFrameEvidence({ source: FE_INDIRECT2 }),
    expect: (r) => Array.isArray(r.chains['两层那条']) && r.chains['两层那条'].length >= 3
      && r.chains['两层那条'].some((hop) => hop.includes('rows')) && r.chains['两层那条'].some((hop) => hop.includes('findNodes')),
    why: '尺子判了就得能让人复核——本次两条误报正是靠链条才当场看出是字面量碎片在冒充变量名',
  },
  {
    name: '正则字面量里的碎片（`[^\\n]` 吐出 n）不许当成变量名去解析',
    call: (g) => g.judgeFrameEvidence({ source: FE_LITERAL_NOISE }),
    expect: (r) => r.ok === true && r.offenders.length === 0,
    why: '第一版两层解析就是这么把 `主界面在前台`（读 dumpsys，不是界面帧）定成罪名的：取词前不剥字面量，远处的同名帧观察会被借用',
  },
  {
    name: '远处的同名复用不定罪：第二跳只认紧邻的定义',
    call: (g) => g.judgeFrameEvidence({ source: FE_FAR_NAME }),
    expect: (r) => r.ok === true && r.offenders.length === 0,
    why: '`far = n` 而 `n` 的真身在 40 行之前——再往前认就又是"拿别人的定义给这条判据定罪"；宁可漏一层，不误判一条',
  },
  {
    name: '循环定义（甲 ← 乙 ← 甲）不许把解析器转死，也不许当成帧观察',
    call: (g) => g.judgeFrameEvidence({ source: FE_CYCLE }),
    expect: (r) => r.ok === true && r.offenders.length === 0,
    why: '没有 visited 集合时这条会无限递归；有界递归必须自带防环，否则一次误报变成整个闸门挂住',
  },
  {
    name: '转发者（recordSeen / recordGone）算合格出口 ⇒ 零漏网',
    call: (g) => g.judgeFrameEvidence({ source: FE_WRAPPER }),
    expect: (r) => r.ok === true && r.offenders.length === 0,
    why: '批 AK 把 34 条并进两个转发者；尺子若不认它们，收口那天就会齐刷刷报 34 条漏网（假红一片，下次真漏网没人信）',
  },
  {
    name: '名字复用不等于帧观察：`marker` 在别处被赋成帧，这条判据读的是 adb 返回值',
    call: (g) => g.judgeFrameEvidence({ source: FE_COLLISION }),
    expect: (r) => r.ok === true && r.offenders.length === 0,
    why: '解析标识符时只看**在调用点之前最近的那一次**赋值；把全文件同名赋值都算进来，协议类判据会被误报成帧观察，逼下一位给不需要三态的判据硬套三态',
  },
  /* —— 批 BB（**D5-T-307** / **M3-C-123**）：射程与分母。这两条都是"真机照出来的盲区"的形状，
   *  不是假想：`D-038` 靠 `matchAll` 躲过整批，`shotRecord` 那一族压根不在这把尺子的名词表里。 */
  {
    name: '`matchAll` 那一形必须被认成帧观察（第十七轮作废件里 `D-038` 就是靠它躲过"零漏网"）',
    call: (g) => g.judgeFrameEvidence({ source: FE_MATCHALL }),
    expect: (r) => r.ok === false && r.offenders.includes('卡面计数那条'),
    why: '观察词表少一个方法名＝那一族判据整批不在射程里，而产物照打"帧观察全部走三态判定"——**射程不足而报零**比不报更坏',
  },
  {
    name: '截图进账要数得出分母并在 note 里宣布（不许躲在"零漏网"那句话后面）',
    call: (g) => g.judgeFrameEvidence({ source: FE_SHOTS }),
    expect: (r) => r.shotSites === 2 && /另数到 shotRecord 进账 2 处/.test(r.note) && r.offenders.length === 0,
    why: '报"0 处问题"必须同时报"看了几处"：分母不在产物里，零就没有含义（这一条同时是 `shotRecord` 改走焦点复查那一步的读数面）',
  },
  {
    name: '一条 record 都没扫到 ⇒ 不绿（空转）',
    call: (g) => g.judgeFrameEvidence({ source: 'const xml = uiDump();\nconsole.log(xml);' }),
    expect: (r) => r.ok === false && /空转/.test(r.note),
    why: '进账形状改名后扫描数到 0，会被读成"没有漏网"——那是把尺子搬家当成修好了',
  },
  {
    name: '取帧入口认不出来 ⇒ 不绿（空转）',
    call: (g) => g.judgeFrameEvidence({ source: "record('甲', a.includes('x'), 'n');\nrecord('乙', b.includes('y'), 'n');" }),
    expect: (r) => r.ok === false && r.frameVars === 0 && /空转/.test(r.note),
    why: '帧变量名单来自 `uiDump` / `reveal*` 的赋值；认不出帧就等于整条判据失效，必须出声',
  },
  /* 批 AT：顶层重名声明。立案的现场是**我自己写的第二个 `imeShown`**——它不是"静默盖掉"，
   * 而是 `.mjs` 装载那一刻的 SyntaxError（当场在合成样本上 `node --check` 复现）；
   * 而这一层今天不解析驱动脚本，所以那种错要等真机那一轮才响，白烧一次单独授权的窗口。 */
  {
    name: '重名：同一份文件里两个顶层 `function` ⇒ 点名到行',
    call: (g) => g.judgeTopLevelNameCollisions({ sources: [{ file: 'a.mjs', src: 'function imeShown(a) {\n}\nfunction imeShown(a) {\n}\n' }] }),
    expect: (r) => r.ok === false && r.collisions.length === 1 && r.collisions[0].name === 'imeShown' && r.collisions[0].lines.join(',') === '1,3',
    why: '正向钉子：这条尺子存在的唯一理由就是抓到这一形，且不许只说"有重名"而不交出第几行',
  },
  {
    name: '重名：`const` 也算（同样是装载即死的 SyntaxError，只是报得更直白）',
    call: (g) => g.judgeTopLevelNameCollisions({ sources: [{ file: 'a.mjs', src: 'const SAF_FIXTURE = {\n}\nconst SAF_FIXTURE = {\n}\n' }] }),
    expect: (r) => r.ok === false && r.collisions.length === 1 && r.collisions[0].kind === 'const',
    why: '只扫 `function` 的话，"两份常量表"那种复制粘贴照样漏——而它会先炸在装载上',
  },
  {
    name: '误报护栏①：块作用域里的同名（缩进）不算重名',
    call: (g) => g.judgeTopLevelNameCollisions({ sources: [{ file: 'a.mjs', src: 'function go() {\n  function help() {}\n}\nfunction other() {\n  function help() {}\n}\nconst top = 1;\n' }] }),
    expect: (r) => r.ok === true && r.collisions.length === 0 && r.declarations === 3,
    why: '嵌套同名既合法也常见；把它算进来就是一条常年误报的尺子，下一位会直接把整条删掉（分母只数列 0 的声明）',
  },
  {
    name: '误报护栏②：跨文件同名不算重名（模块作用域一个文件一份）',
    call: (g) => g.judgeTopLevelNameCollisions({ sources: [{ file: 'a.mjs', src: 'function parse(x) {\n}\n' }, { file: 'b.mjs', src: 'function parse(x) {\n}\n' }] }),
    expect: (r) => r.ok === true && r.files === 2 && r.declarations === 2,
    why: '计数键若只按名字，整目录里那些各文件自用的同名工具函数会被报成一片红——键必须是"文件::名字"',
  },
  {
    name: '名单空 ⇒ 不绿（空转）：文件清单没接上时不许读成"没有重名"',
    call: (g) => g.judgeTopLevelNameCollisions({ sources: [] }),
    expect: (r) => r.ok === false && /空转/.test(r.note),
    why: '与 `judgeFrameEvidence` 同一口径：扫到 0 条不等于都干净，把尺子搬家当成修好了是最坏的一种绿',
  },
  {
    name: '分母闸：只读到 1 份却要求 3 份 ⇒ 红（"无重名"此时只是没在看）',
    call: (g) => g.judgeTopLevelNameCollisions({ sources: [{ file: 'a.mjs', src: 'function one() {\n}\n' }], minFiles: 3 }),
    expect: (r) => r.ok === false && r.files === 1 && /少于要求的 3 份/.test(r.note),
    why: '这条不放在调用方而行——调用方（ci-probe）的代码打不到自己的变异，判定住纯层才谈得上被打断言',
  },
  /* 批 AU（T-PARSE-1 档甲）：装载解析闸门的判定。真实后果是本批立案那一形——同一份 .mjs 里
   * 两份顶层同名函数 ⇒ 装载即 SyntaxError，而这一层从不解析驱动脚本，于是第一次出声在真机上。 */
  {
    name: '全过形状：读数齐、退出码全 0 ⇒ 绿，且交出分母',
    call: (g) => g.judgeParseGate({ checks: [{ file: 'a.mjs', present: true, exit: 0, stderr: '' }, { file: 'b.mjs', present: true, exit: 0, stderr: '' }], expected: ['a.mjs', 'b.mjs'] }),
    expect: (r) => r.ok === true && r.green === 2 && r.failed.length === 0 && r.missing.length === 0,
    why: '正向钉子：绿的时候要说得出"过几份 / 名单几份"，只说"没问题"的闸门下次没人知道它跑没跑',
  },
  {
    name: '一份解析不过 ⇒ 红，且点名文件与解析器自己那句 `SyntaxError`',
    call: (g) => g.judgeParseGate({
      checks: [{ file: 'device-check.mjs', present: true, exit: 1, stderr: 'C:\\x\\android\\device-check.mjs:1416\nfunction imeShown(runner = adb) {\n^\n\nSyntaxError: Identifier \'imeShown\' has already been declared\n    at checkSyntax (node:internal/main/check_syntax:74:5)\n' }],
      expected: ['device-check.mjs'],
    }),
    expect: (r) => r.ok === false && r.failed.length === 1 && r.failed[0].file === 'device-check.mjs' && /SyntaxError: Identifier/.test(r.failed[0].reason) && /SyntaxError: Identifier/.test(r.note),
    why: '**取"第一行"会取到文件路径**（解析器的原话排版如此，当场量过）——原因必须由 `Error:` 那一行给出，否则下一位只知道没过、不知道为啥没过；栈帧（`at ...`）也不许当原因',
  },
  {
    name: '名单里有、读数里没有 ⇒ 红并点名（"看盘上有什么就查什么"正好漏掉被改名那一枚）',
    call: (g) => g.judgeParseGate({ checks: [{ file: 'a.mjs', present: true, exit: 0, stderr: '' }], expected: ['a.mjs', 'device-check.mjs'] }),
    expect: (r) => r.ok === false && r.missing.join(',') === 'device-check.mjs' && /没有解析读数/.test(r.note),
    why: '这条是名单与读数两套东西的对账：少了读数不是"没东西可坏"，是这一格根本没跑',
  },
  {
    name: '文件不在场 ⇒ 缺口，不拦也不算过（部分检出的树不许被读成"全过"）',
    call: (g) => g.judgeParseGate({ checks: [{ file: 'emulator/run-check.mjs', present: false, exit: null, stderr: '' }], expected: ['emulator/run-check.mjs'] }),
    expect: (r) => r.ok === true && r.gaps.length === 1 && /缺口 1 份/.test(r.note),
    why: '与批 AE 那道同一分档（0/1/2）：缺口由调用方落退出码 2，红才落 1；把缺口判成绿或判成红都是失真',
  },
  {
    name: '名单空 ⇒ 不绿（这条闸月在空转）',
    call: (g) => g.judgeParseGate({ checks: [{ file: 'a.mjs', present: true, exit: 0, stderr: '' }], expected: [] }),
    expect: (r) => r.ok === false && /名单是空的/.test(r.note),
    why: '名单是这张闸门的分母；它一旦被清空，"1 / 1 过"就是最像绿的假话',
  },
  {
    name: '一条读数都没拿到 ⇒ 不绿（空转），且 missing 交出整张名单',
    call: (g) => g.judgeParseGate({ checks: [], expected: ['a.mjs', 'b.mjs'] }),
    expect: (r) => r.ok === false && r.checked === 0 && r.missing.length === 2 && /空转/.test(r.note),
    why: 'spawn 那一步整体失败（node 不在 PATH / 参数拼错）会表现成"没读数"，而不是"全过"',
  },
  /* 批 AU：文本锁的**作用域**尺子。立案那一幕是老变异不再变红——同一句分档写进两段之后，
   * 按整文件搜的锁在别的段落里找到了那句话（D5-T-279）。 */
  {
    name: '步体只切到自己那一段：下一步的 echo 之前必须收口',
    call: (g) => g.findGateStep({ gate: 'echo === [1/6] a ===\nnode one\necho === [2/6] b ===\nnode two\necho DONE\n', label: '[1/6] a' }),
    expect: (r) => typeof r === 'string' && r.includes('node one') && !r.includes('node two') && !r.includes('[2/6]'),
    why: '正向钉子：锁要说的是"这一格里必须有那句话"，切出整文件就等于没有作用域——本批那支老变异正是这样失去牙的',
  },
  {
    name: '同形文案在**下一步**里 ⇒ 本步的锁必须报缺（不许在别处搜到就放行）',
    call: (g) => {
      const gate = 'echo === [1/6] a ===\nnode one\necho === [2/6] b ===\nif not errorlevel 2 if errorlevel 1 ( echo STALE & exit /b 1 )\n'
      const step = g.findGateStep({ gate, label: '[2/6] b' })
      const other = g.findGateStep({ gate, label: '[1/6] a' })
      return { ok: typeof step === 'string' && /errorlevel 2/.test(step) && typeof other === 'string' && !/errorlevel 2/.test(other) }
    },
    expect: (r) => r.ok === true,
    why: '这条把"两份同形文案"的形状钉死：一整一步有、另一整一步没有，按步体切才分得开——按整文件切两边都绿',
  },
  {
    name: '正文里引用了别的步号（注释、echo 出来的话）不算步界',
    /* 标签要选**同一串字面量在正文里也出现**的那一种：`[1/6] parse check` 既写在注释里、
     * 也写在真正的 `echo === [..]` 那一行——只按"这行含标签"找步界，就会从注释那行起算，
     * 把上一段的尾巴接进步体里（本批一支变异没牙就是被这条固定输入照出来的）。 */
    call: (g) => g.findGateStep({ gate: 'rem see [1/6] parse check here\necho === [1/6] parse check ===\nnode one\necho === [2/6] next ===\nnode two\n', label: '[1/6] parse check' }),
    expect: (r) => typeof r === 'string' && r.split(/\r?\n/)[0].startsWith('echo === [1/6]') && r.includes('node one') && !r.includes('node two') && !r.includes('rem see'),
    why: '步号以行首的 `echo === [` 为唯一形状；让正文引用也算，一句"see [1/6]"就能把锁的作用域往前挪（与 C-048「带窗口的锁滑到邻居身上」同族）',
  },
  {
    name: '标签找不到 ⇒ null（调用方据此报红，不许退化成整文件）',
    call: (g) => g.findGateStep({ gate: 'echo === [9/9] x ===\nnode x\n', label: '[1/6] a' }),
    expect: (r) => r === null,
    why: '返回整文件会让所有"这一格里必须有 Y"的锁在改名之后照样绿——那是把判据搬家当成修好了',
  },
  /* 批 AV（D5-T-280）：导航点击的**落点**判定。立案那一轮的原话是
   * `导航点过 2 次` 与 `底部那条带读到「复制 Markdown / 分享 / 加密分享」（没有「数据集」）` 同时成立——
   * 计数说不出点中的是谁，于是"点了没换页"这一支再也分不下去。 */
  {
    name: '带内命中：那一下落在底部带里（≥82%）⇒ 说得出"带内"',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2441, hits: 1 }], count: 1, screenH: 2670 }),
    expect: (r) => r.state === 'landed-in-band' && r.inBand === 1 && /91%·带内/.test(r.note),
    why: '正向钉子：占比由 y ÷ 屏高现算并写进产物，不写死像素（换台手机仍是同一句）',
  },
  {
    name: '偏好命中：点着的是全帧同名里最靠下那颗，但仍在带外 ⇒ 明说"底部那条带里没有被点着的一颗"',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 1203, hits: 2 }], count: 1, screenH: 2670 }),
    expect: (r) => r.state === 'landed-out-of-band' && r.outOfBand === 1 && /带外/.test(r.note) && /没有被点着的一颗/.test(r.note),
    why: '这一档就是 `w40` 那一轮缺的话——它把"点了没换页"与"点的不是导航那颗"分开；`hits: 2` 还顺带说出全帧里有几颗同名（偏好替人选了一颗）',
  },
  {
    name: '计数与落点对不上 ⇒ 说破差额（只留计数、删掉落点就是这一形）',
    call: (g) => g.judgeNavTapLanding({ landings: [], count: 2, screenH: 2670 }),
    expect: (r) => r.state === 'no-tap' && /对不上/.test(r.note) && /计数写着 2 下/.test(r.note),
    why: '**没落到带里**与**根本没点到**是两件事；而"列表空但计数非零"只能是读数被删了，不能读成"没点过"',
  },
  {
    name: '屏高读不到 ⇒ `unreadable`，不许折成"没点到"或"带外"（第三态）',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 100 }], count: 1, screenH: 0 }),
    expect: (r) => r.state === 'unreadable' && /没被观察过/.test(r.note),
    why: '没有分母就没有占比；把"量不出"说成一种结论，是本项目最贵的那类错（C-040）',
  },
  {
    name: '一下都没点着（计数 0、列表空）⇒ `no-tap`，说"没命中任何节点"而不是"点了没换页"',
    call: (g) => g.judgeNavTapLanding({ landings: [], count: 0, screenH: 2670 }),
    expect: (r) => r.state === 'no-tap' && /没命中任何节点/.test(r.note),
    why: '两支的修法不同：没命中是文案/锚点对不上，命中了没换页才是手势或落点的事',
  },
  /* 批 AX（**D5-T-282** / D7 `T-TAPTARGET-1`）：命中那颗**收不收点击**。第十四轮读出"带内同一颗而页面没换"，
   * 再往前一格就得看层级——`parseFrameNodes` 是那一层的唯一实现，`findNodes` 只是它的挑名字外壳。 */
  {
    name: '父行可点、文字子节点不可点 ⇒ 子上报 clickable=false 且可点祖先=上 1 层（Compose 底部导航的常见形状）',
    call: (g) => g.parseFrameNodes('<hierarchy><node class="Row" clickable="true" bounds="[0,2400][300,2500]"><node text="数据集" clickable="false" bounds="[10,2440][120,2470]"/></node></hierarchy>'),
    expect: (r) => r.length === 2 && r[1].clickable === false && r[1].clickableAncestor === 1 && r[1].y === 2455,
    why: '这一形就是"点在导航那个位置上，可那颗节点不接收点击"——旧实现只读 text/bounds，说不出这件事；层数给成 1 而不是布尔，"父行就是那颗"与"要往上三层"是两种修法',
  },
  {
    name: '自身可点 ⇒ clickable=true、可点祖先记 `null`（不许报"上 0 层"这种自指）',
    call: (g) => g.parseFrameNodes('<node text="数据集" clickable="true" bounds="[0,2400][300,2500]"/>'),
    expect: (r) => r[0].clickable === true && r[0].clickableAncestor === null,
    why: '自身可点时"祖先"那一格没有意义；写成 0 会和"往上 0 层"混起来，读的人分不清点的是哪一颗',
  },
  {
    name: '整条链都没有可点祖先 ⇒ `null`（这是读数，不是"没读到"）',
    call: (g) => g.parseFrameNodes('<node clickable="false" bounds="[0,0][9,9]"><node text="数据集" clickable="false" bounds="[0,0][8,8]"/></node>'),
    expect: (r) => r[1].clickable === false && r[1].clickableAncestor === null,
    why: '`null`（链上确实没有）与 `undefined`（这一格没读）必须两种写法两种后果——把前者写成后者就又是"没观察到 ≠ 观察到了否"（C-040）',
  },
  {
    name: '可点的在上一层的上面 ⇒ 层数照实算（这里应是 3，不是"有一个可点祖先"）',
    call: (g) => g.parseFrameNodes('<node clickable="true" bounds="[0,0][900,900]"><node clickable="false" bounds="[0,0][800,800]"><node clickable="false" bounds="[0,0][700,700]"><node text="数据集" clickable="false" bounds="[0,0][600,600]"/></node></node></node>'),
    expect: (r) => r[3].clickableAncestor === 3,
    why: '深度是这一格唯一的新信息，写错就等于回到布尔；四层嵌套也是"祖先扫描不许转死"的现场样本',
  },
  {
    name: '自闭合的兄弟不许进祖先栈：同层那颗可点，不能算成我的可点祖先',
    call: (g) => g.parseFrameNodes('<node clickable="false" bounds="[0,0][90,90]"><node text="甲" clickable="true" bounds="[0,0][10,10]"/><node text="乙" clickable="false" bounds="[20,20][30,30]"/></node>'),
    expect: (r) => r.length === 3 && r[1].text === '甲' && r[1].clickable === true && r[2].text === '乙' && r[2].depth === 1 && r[2].clickableAncestor === null,
    why: '嵌套解析最容易错的一形：自闭合也压栈 ⇒ 兄弟被当成父，"链上有可点祖先"这句就永远是假的真',
  },
  /* —— 批 BD（**D5-T-311** / D7 `T-NAV-TARGET-IDENT-1` / 新格 `D-150`）：身份是一维，不是 state 的第四档。
   *  下面每条的期望文本都来自先跑一遍真输出的冒烟（**D5-T-302** 的规矩在这里继续被执行）。 */
  {
    name: '改点之后身份取**祖先那颗**自报的 `content-desc` ⇒ 与要点的那颗名字相符 ⇒ `matches-nav`',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, clickable: false, clickableAncestor: 1, redirected: 1, intendedY: 2473, tappedText: '', tappedDesc: '数据集', tappedRid: 'zcx.datainsight:id/nav' }], count: 1, screenH: 2670, wantLabel: '数据集' }),
    expect: (r) => r.identityState === 'matches-nav' && r.identityMismatch.length === 0 && /身份相符：1 下/.test(r.note),
    why: '正向钉子：这一维读到的必须是"挨了这一下的那颗"自己的名字，不是查找词——否则"我打算点什么"冒充"我点到了什么"',
  },
  {
    name: '第十七轮·重跑那一形：带内、身份可读而**不含**目标名（点到的是报告卡的动作行）⇒ `not-nav`',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, clickable: true, redirected: 0, intendedY: 2423, tappedText: '复制 Markdown', tappedDesc: '', tappedRid: '' }], count: 1, screenH: 2670, wantLabel: '数据集' }),
    expect: (r) => r.identityState === 'not-nav' && r.state === 'landed-in-band' && r.identityMismatch.join() === '1' && /落的却不是导航项/.test(r.note),
    why: '**几何与身份两维并存不合并**：`state` 仍是"带内"（那是事实），身份那一维单独说"不符"——把两维挤成一个词，下一轮就又分不清"导航不在这一屏"与"点错了那颗"',
  },
  {
    name: '一下都没交出身份 ⇒ `unreadable`：不许读成"点的就是导航项"（C-040）',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, clickable: true, redirected: 0, intendedY: 2423 }], count: 1, screenH: 2670, wantLabel: '数据集' }),
    expect: (r) => r.identityState === 'unreadable' && r.identityKnownCount === 0 && /没被观察过/.test(r.note),
    why: '旧包 / 旧读数没接 `parseFrameNodes` 时这一格是"没读到"，折成"相符"就等于把这一轮的静默改进当成修好了',
  },
  /* —— 批 BE（第十八轮 `wr18-1` 首读数，立案 **D5-T-314**）：身份这条链的**中间那层**（投影）与
   *  Compose 那一形（可点的无名容器包着带标签的子节点）。下面每条的期望文本都来自
   *  `android/build/be-smoke-1.mjs` 打出的真输出（**D5-T-302** 的规矩继续执行）。 */
  {
    name: '被点那颗**自己没有名字、子节点写着「数据集」**（Compose 导航项那一形）⇒ `matches-nav`，且名字来源说清在子节点上',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, clickable: false, clickableAncestor: 1, redirected: 1, intendedY: 2473, tappedText: '', tappedDesc: '', tappedRid: '', tappedClass: 'android.view.View', tappedSub: ['数据集'] }], count: 1, screenH: 2670, wantLabel: '数据集' }),
    expect: (r) => r.identityState === 'matches-nav' && r.marks[0].identity.via === 'subtree' && /名字在\*\*子节点\*\*上/.test(r.note) && /身体里=数据集/.test(r.note),
    why: '第十八轮读到的正是这一形：外层可点、标签在子节点。只取祖先自己那一行会读成"没身份"（恒 `unreadable`），把它判成"点的不是导航"又是**假红**——两样都不许，要它说"点着的这颗身体里写着数据集"',
  },
  {
    name: '子树里写着「复制 Markdown / 分享」（报告卡的动作行）⇒ `not-nav`：这才是"落的不是导航项"',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, clickable: false, clickableAncestor: 1, redirected: 1, intendedY: 2473, tappedText: '', tappedDesc: '', tappedRid: '', tappedClass: 'android.view.View', tappedSub: ['复制 Markdown', '分享'] }], count: 1, screenH: 2670, wantLabel: '数据集' }),
    expect: (r) => r.identityState === 'not-nav' && r.identityMismatch.join() === '1' && /落的却不是导航项/.test(r.note),
    why: '有了子树标签，"带内却不换页"与"点的不是导航"才第一次能被同一份产物分开写；这一支是那一门真正的钥匙',
  },
  {
    name: '只交出 `class`、子树也空 ⇒ 仍算 `unreadable`，并点明"无名容器"——两边都不下结论',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, clickable: false, clickableAncestor: 1, redirected: 1, intendedY: 2473, tappedText: '', tappedDesc: '', tappedRid: '', tappedClass: 'android.view.View', tappedSub: [] }], count: 1, screenH: 2670, wantLabel: '数据集' }),
    expect: (r) => r.identityState === 'unreadable' && r.identityKnownCount === 0 && /只交出 class=android\.view\.View/.test(r.note) && /无名容器/.test(r.note),
    why: '`class` 说"这是哪种东西"，不说"它叫什么"。把它算作有名字，无名容器就会被判成"点的不是导航"（假红）；把它折成"什么都没交出"又丢了"这颗确实被读到了"这一事实——所以它单列一句',
  },
  {
    name: '两下里一下有名字、一下没有 ⇒ 结论只由认出的那一半撑，note 交出这个分母',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, clickable: false, clickableAncestor: 1, redirected: 1, intendedY: 2473, tappedSub: ['数据集'] }, { y: 2423, clickable: true, redirected: 0, intendedY: 2423 }], count: 2, screenH: 2670, wantLabel: '数据集' }),
    expect: (r) => r.identityState === 'matches-nav' && r.identityKnownCount === 1 && /另有 1\/2 下没交出名字/.test(r.note),
    why: '整体档位由"认出名字的那些"给，但**没认出的那些必须点名并报分母**（C-123：报结论要带它看了几处）——否则"1 下相符"会被读成"两下都点对了"',
  },
  {
    name: '`parseFrameNodes` 给可点祖先算出**子树标签**：子节点的 `text` 进 `clickableAncestorIdentity.sub`',
    call: (g) => g.parseFrameNodes('<node text="" content-desc="" resource-id="" class="android.view.View" clickable="true" bounds="[0,2400][300,2500]"><node text="数据集" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[0,2420][200,2480]"/></node>'),
    expect: (r) => r.length === 2 && r[0].subtreeLabels.join() === '数据集' && r[1].clickableAncestorIdentity.sub.join() === '数据集',
    why: '原料在这一层就得算对：子树标签是**后序**信息（祖先要等后代读完才填得出），所以它只能在解析收口那一趟填，不能边扫边填',
  },
  {
    name: '子树标签去重且限量（同名的兄弟只算一次，读数不拖一整棵树进产物）',
    call: (g) => g.parseFrameNodes('<node clickable="true" bounds="[0,2400][300,2500]"><node text="数据集" bounds="[0,2420][100,2480]"/><node text="数据集" bounds="[110,2420][200,2480]"/><node text="导入" bounds="[210,2420][300,2480]"/></node>'),
    expect: (r) => r[0].subtreeLabels.join() === '数据集,导入' && r.length === 4,
    why: '落点读数给人看，也进产物文件；不去重会把"这一层有几个同名节点"读成"名字不一样"，不限量会把整棵树塞进一行',
  },
  /* —— 批 BF（真机 UI 走查 P0-① / 清单 B-3，D7 `T-UI-HITZONE-1`，新格 `D-151`）：可点区的整框包含。
   *    期望文本全部来自 `android/build/bf-smoke-3.txt` 的真输出（D5-T-302）；其中第一条用的是
   *    走查那一帧的**真形状**（行 [104,458][1096,614] ⊃ 按钮 [424,458][672,614] / [685,458][1018,614]，
   *    证据 `docs/evidence/ui-audit-2026-11-05/20-settings.xml`）。 */
  {
    name: '卡片头部的行把两枚动作按钮**整框包住** ⇒ `nested` 并点名两处（走查实测那一形）',
    call: (g) => g.judgeClickableNesting({ nodes: g.parseFrameNodes('<hierarchy><node text="" clickable="true" bounds="[104,458][1096,614]"><node text="引擎" bounds="[104,479][200,542]"/><node text="" clickable="true" bounds="[424,458][672,614]"><node text="重启引擎" bounds="[463,507][633,566]"/></node><node text="" clickable="true" bounds="[685,458][1018,614]"><node text="刷新" bounds="[854,507][940,566]"/></node></node></hierarchy>'), actionLabels: ['重启引擎', '刷新'] }),
    expect: (r) => r.state === 'nested' && r.pairs.length === 2 && r.found === 3 && /被可点祖先整框包住 2 处/.test(r.note),
    why: '这一形不是美观问题：走查时"想展开"的落点 (600,536) 挨的是**重启引擎**（pid 13320 → 29414）。`found === 3` 也是有牙的一半——外层那一行靠子树标签也命中名字，只取"第一颗命中"的写法会去比外层框、于是恒 clean（**D5-T-320**）',
  },
  {
    name: '修好之后的形状（行不可点、标题列与展开图标各自可点）⇒ `clean`，note 交出看了几处',
    call: (g) => g.judgeClickableNesting({ nodes: g.parseFrameNodes('<hierarchy><node text="" clickable="false" bounds="[104,458][1096,614]"><node text="" clickable="true" bounds="[104,479][400,593]"><node text="引擎" bounds="[104,479][200,542]"/></node><node text="" clickable="true" bounds="[424,458][672,614]"><node text="重启引擎" bounds="[463,507][633,566]"/></node><node text="" clickable="true" bounds="[685,458][1018,614]"><node text="刷新" bounds="[854,507][940,566]"/></node><node content-desc="收起引擎" class="android.widget.ImageButton" clickable="true" bounds="[1018,486][1096,564]"/></node></hierarchy>'), actionLabels: ['重启引擎', '刷新'] }),
    expect: (r) => r.state === 'clean' && r.ok === true && r.found === 2 && /动作名单 2 颗 · 这一帧读到可点框 2 颗 · 被可点祖先整框包住 0 处/.test(r.note),
    why: '绿的话也要说清它看了几处（**C-123**）；这一条同时是第一条的反向对照——同一把尺子两个方向都有读数',
  },
  {
    name: '两块可点框只是**部分交叠**、没有整框包住 ⇒ `clean`（正常排版不许读成缺陷）',
    call: (g) => g.judgeClickableNesting({ nodes: g.parseFrameNodes('<hierarchy><node text="" clickable="true" bounds="[400,400][700,500]"><node text="重启引擎" clickable="true" bounds="[424,458][672,614]"/></node></hierarchy>'), actionLabels: ['重启引擎', '刷新'] }),
    expect: (r) => r.state === 'clean' && r.pairs.length === 0,
    why: '判据钉的是"整框被包住 ⇒ 落点归谁由 z 序决定"，不是"框挨得近"；把边相交也算红会制造一排假红（新判据首跑的红先怀疑尺子那一族的反向：也要防它咬太多）',
  },
  {
    name: '名字只在**子节点**上（可点容器自己空文本）⇒ 仍命中并按包含判红',
    call: (g) => g.judgeClickableNesting({ nodes: g.parseFrameNodes('<hierarchy><node text="" clickable="true" bounds="[0,400][1200,700]"><node text="" clickable="true" bounds="[424,458][672,614]"><node text="重启引擎" bounds="[463,507][633,566]"/></node></node></hierarchy>'), actionLabels: ['重启引擎', '刷新'] }),
    expect: (r) => r.state === 'nested' && r.found === 2 && r.nested.join() === '重启引擎',
    why: 'Compose 常态是"可点的是容器、文字在子里"——这一维靠批 BE 补的 `subtreeLabels` 才成立，原料断供时这一条会一起红（同一条链的两端）',
  },
  {
    name: '空节点 ⇒ `unreadable`，不许折成"不重叠"',
    call: (g) => g.judgeClickableNesting({ nodes: [], actionLabels: ['重启引擎', '刷新'] }),
    expect: (r) => r.state === 'unreadable' && r.ok === false && /没被观察过/.test(r.note),
    why: '这一格的红话是"可点区叠在一起"；一帧没读到 ⇒ 这一维没被观察过，把它读成绿就是无据（C-040）',
  },
  {
    name: '这一屏读不到那两颗按钮 ⇒ `no-actions`（不是"没问题"，也不是"按钮丢了"）',
    call: (g) => g.judgeClickableNesting({ nodes: g.parseFrameNodes('<hierarchy><node text="数据集" clickable="true" bounds="[0,0][100,100]"/></hierarchy>'), actionLabels: ['重启引擎', '刷新'] }),
    expect: (r) => r.state === 'no-actions' && /都没读到可点框/.test(r.note) && /不许读成"可点区不重叠"/.test(r.note),
    why: '没切到那一页 / 文案换了都可能——两种都推不出"不重叠"。调用点必须把它按 `no-basis` 宣布，而不是记红（**D5-T-316** 那一形，本格从第一天就分开）',
  },
  {
    name: '这一屏只读到名单里的一颗 ⇒ 纯层仍是 clean，但 foundLabels 如实只报这一颗',
    call: (g) => g.judgeClickableNesting({ nodes: g.parseFrameNodes('<hierarchy><node text="重启引擎" clickable="true" bounds="[0,0][100,100]"/></hierarchy>'), actionLabels: ['重启引擎', '刷新'] }),
    expect: (r) => r.state === 'clean' && r.foundLabels.join() === '重启引擎',
    why: '单帧只判它看到的动作；多帧调用点必须按 foundLabels 汇总，不能把"至少一颗 clean"冒充"三颗全覆盖"',
  },
  {
    name: '调用点没交动作名单 ⇒ `no-labels`（无从比，而不是绿）',
    call: (g) => g.judgeClickableNesting({ nodes: g.parseFrameNodes('<hierarchy><node text="重启引擎" clickable="true" bounds="[0,0][10,10]"/></hierarchy>'), actionLabels: [] }),
    expect: (r) => r.state === 'no-labels' && r.ok === false && /无从比/.test(r.note),
    why: '名单是判据的输入；空名单进来时若判 clean，就等于"没查的人拿一条绿"',
  },
  {
    name: '属性值含双引号 ⇒ uiautomator 改用单引号包裹，那一块必须仍读得出 text（走查两条假否定式结论的根因）',
    call: (g) => g.parseFrameNodes("<hierarchy><node index=\"1\" text='带 \"双引号\" 的值' class=\"android.widget.TextView\" content-desc=\"\" bounds=\"[20,0][30,10]\"/></hierarchy>"),
    expect: (r) => r.length === 1 && r[0].text === '带 "双引号" 的值' && r[0].class === 'android.widget.TextView' && r[0].bounds === '[20,0][30,10]',
    why: '真帧实测：`docs/evidence/ui-audit-2026-11-05/13-report-expanded.xml` 里那一整块报告正文是 `text=\'…\'`，只认双引号时它被读成空 ⇒ 判据会报"屏上没有那句话"（**D5-T-321**，缺口当初是靠"52 块 vs 取到 51 个 text"这两个数并列暴露的）',
  },
  {
    name: '同一帧里两种引号并存 ⇒ 各按自己的包裹形式读，双引号那一支不被抢走',
    call: (g) => g.parseFrameNodes("<hierarchy><node text=\"普通标题\" class=\"a\" bounds=\"[0,0][9,9]\"/><node text='带 \"引号\"' class=\"b\" bounds=\"[10,0][19,9]\"/></hierarchy>"),
    expect: (r) => r.length === 2 && r[0].text === '普通标题' && r[1].text === '带 "引号"' && r[0].class === 'a' && r[1].class === 'b',
    why: '补单引号不能把既有主形换掉：既有 67 节点的普通帧读数要逐字不变（本批用真帧对过：`android/build/bf-smoke-2.txt` 的 ② 节点 67 / text 非空 31 / 可点 8，与修前一致）',
  },
  {
    name: '两种引号都取不到时仍是空串（不新造值、也不把"缺属性"读成"值是空引号"）',
    call: (g) => g.parseFrameNodes('<hierarchy><node index="0" class="android.widget.FrameLayout" bounds="[0,0][5,5]"/></hierarchy>'),
    expect: (r) => r.length === 1 && r[0].text === '' && r[0].desc === '' && r[0].rid === '',
    why: '取法的语义边界要保持：空串=没这个属性/没值，与"读不到"在下游是同一个既有约定（改成抛错或返回 null 会让一整批调用点变形状）',
  },
  {
    name: '导出的 `readFrameAttr` 自己也要认两种包裹形式（device-check 的 EditText 读法委托的就是它）',
    call: (g) => [
      g.readFrameAttr('<node text="普通值" bounds="[0,0][9,9]"/>', 'text'),
      g.readFrameAttr("<node text='带 \"双引号\" 的值' bounds=\"[0,0][9,9]\"/>", 'text'),
      g.readFrameAttr('<node bounds="[0,0][9,9]"/>', 'text'),
    ],
    expect: (r) => r[0] === '普通值' && r[1] === '带 "双引号" 的值' && r[2] === '',
    why: '这一处是**唯一权威**：帧解析与输入框读回都委托它。只测 parseFrameNodes 的话，导出函数自己被改坏（例如只留双引号那一支）仍然全绿，而含双引号的输入框会被读成空串 ⇒「字有没有落地」假红',
  },
  {
    name: '没交 `wantLabel` ⇒ `no-want`（无从比，而不是"不符"）',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, tappedDesc: '数据集' }], count: 1, screenH: 2670 }),
    expect: (r) => r.identityState === 'no-want' && /wantLabel/.test(r.note),
    why: '基准没交出来时不许把"身份在场"直接判成不符——那是拿判据自己的缺输入去定产品的罪（与 `no-basis` 那一档同一口径）',
  },
  {
    name: '身份匹配看的是 `text` / `content-desc` / `resource-id` **三样**，只认 text 会漏',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, tappedText: '', tappedDesc: '', tappedRid: 'com.x:id/nav_datasets', tappedClass: 'android.view.View' }], count: 1, screenH: 2670, wantLabel: 'nav_datasets' }),
    expect: (r) => r.identityState === 'matches-nav',
    why: 'Compose 的导航项常把标签放在 `content-desc` 或 id 上而不是 `text`；只认 `text` 会把"点着了导航"读成"点错了东西"——那是反向的假红',
  },
  {
    name: '早退那一档也要交出身份维（屏高读不出 ⇒ `identityState` 是 `unreadable`，不是 `undefined`）',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2423, tappedDesc: '数据集' }], count: 1, screenH: 0, wantLabel: '数据集' }),
    expect: (r) => r.state === 'unreadable' && r.identityState === 'unreadable',
    why: '`want` 定义在早退之前不是排版：调用方读 `undefined` 与读"没匹配上"在产物里必须长得不一样（本批冒烟前一处 TDZ 隐患就是这么被抓出来的）',
  },
  {
    name: '`bounds` 解析不出 ⇒ x/y 是 `null`，不是 0',
    call: (g) => g.parseFrameNodes('<node text="数据集" clickable="true"/>'),
    expect: (r) => r[0].x === null && r[0].y === null,
    why: '按 0 去点就是点左上角——"读不到坐标"与"坐标是 0"必须是两句话（同 `findNodes` 原来那条 `if (!nums) continue` 的取舍，只是这里交出去让调用方决定）',
  },
  {
    name: '落点读数带可点性：带内、自身不可点、链上也没有可点祖先 ⇒ `deadInBand` 计数与那句现场',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2473, hits: 1, clickable: false, clickableAncestor: null }], count: 1, screenH: 2670 }),
    expect: (r) => r.state === 'landed-in-band' && r.deadInBand === 1 && /可点=否/.test(r.note) && /自身不可点/.test(r.note),
    why: '这一档与"点着了可点的导航"从此在产物里长得不一样——它就是第十四轮那句"带内却不换页"欠的那格读数（根因仍不由判据宣布）',
  },
  {
    name: '旧读数没交可点性 ⇒ 说"读不到"，并且**不许**算进 `deadInBand`',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2473, hits: 1 }], count: 1, screenH: 2670 }),
    expect: (r) => r.deadInBand === 0 && r.clickableUnread === 1 && /可点=读不到/.test(r.note) && /没被观察过/.test(r.note),
    why: '把"没读"折成"读到不可点"，这条新锁就会在换机器 / 换实现时自己造出一条结论（C-040 那一族的第三种写法）',
  },
  {
    name: '父行可点（上 1 层）⇒ 不算 dead-in-band，但 note 说出层数',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2473, hits: 1, clickable: false, clickableAncestor: 1 }], count: 1, screenH: 2670 }),
    expect: (r) => r.deadInBand === 0 && /可点祖先=上 1 层/.test(r.note),
    why: '"点在不可点的文字上、可它父亲就是那颗可点的行"是另一种修法（改点父行中心），必须与"整条链都不可点"分开写',
  },
  /* 批 AX（`T-STAYON-1` / `T-MODEL-COUNT-1`，立案 **D5-T-284** / **D5-T-283**）：
   * 设备设置那一类外部状态的"备份 / 还原 / 读回"，与同一事物两处权威"互相说破差额"。 */
  {
    name: '设备写备份回执齐 ⇒ 过（读到值、有还原命令、写了备份落在哪个文件）',
    call: (g) => g.judgeDeviceWriteBackup({ entries: [{ id: 'stayon', table: 'global', key: 'stay_on_while_plugged_in', read: true, original: '15', restoreArgv: ['shell', 'settings', 'put', 'global', 'stay_on_while_plugged_in', '15'], backupFile: 'android/build/device-writes-before-X.json' }], minEntries: 1 }),
    expect: (r) => r.ok === true && r.read === 1 && r.bad.length === 0,
    why: '正向钉子：三件齐才算备份成立，为下一节的"还原"提供可信的原值',
  },
  {
    name: '原值没读到 ⇒ 判红并点名（读不到 ≠ 没写过，更 ≠ 已备份）',
    call: (g) => g.judgeDeviceWriteBackup({ entries: [{ id: 'stayon', table: 'global', key: 'stay_on_while_plugged_in', read: false, restoreArgv: [], backupFile: 'android/build/device-writes-before-X.json' }], minEntries: 1 }),
    expect: (r) => r.ok === false && r.bad.some((s) => /没读到原值/.test(s)),
    why: '第十四轮那枚 15 之所以变成欠账，就是因为历轮**从没读过这一键**——读这一动作本身要被判据盯着',
  },
  {
    name: '清单空转 ⇒ 红（"没有格子要还原"不能由一张空清单宣布）',
    call: (g) => g.judgeDeviceWriteBackup({ entries: [], minEntries: 1 }),
    expect: (r) => r.ok === false && /空转|没清点/.test(r.bad.join(' ')),
    why: '批 AT 那条口径的复用：名单空 ⇒ "无重名/无遗漏"只是没在看；这里是"没在清点自己写过什么"',
  },
  {
    name: '名单被删短（声明 2 格只交 1 格）⇒ 红，且红在份数上而不是"没有缺陷"',
    call: (g) => g.judgeDeviceWriteBackup({ entries: [{ id: 'stayon', table: 'global', key: 'stay_on_while_plugged_in', read: true, original: '0', restoreArgv: ['shell', 'svc', 'power', 'stayon', 'false'], backupFile: 'b.json' }], minEntries: 2 }),
    expect: (r) => r.ok === false && /少于声明/.test(r.bad.join(' ')),
    why: '**按"我发出的每一条写"清点**这一句的机器形状：谁从名单里悄悄删一格，这份回执就红在份数上',
  },
  {
    name: '还原：写回 + 读回 + 与原值逐字相等 ⇒ 过，note 说清走过哪条退出路径',
    call: (g) => g.judgeDeviceWriteRestore({ entries: [{ table: 'global', key: 'stay_on_while_plugged_in', restoreAttempted: true, readback: '15', original: '15' }], restoredOnPaths: ['normal'] }),
    expect: (r) => r.ok === true && /逐格核对过 1 格/.test(r.note) && /normal/.test(r.note),
    why: '还原＝写回**且**读回逐字核对；只写回是"我改了"，不是"我改回去了"（记忆里那条同族规矩的机器形状）',
  },
  {
    name: '写回但没读回 ⇒ 红（不许把"发了命令"读成"已还原"）',
    call: (g) => g.judgeDeviceWriteRestore({ entries: [{ table: 'global', key: 'stay_on_while_plugged_in', restoreAttempted: true, readbackMissing: true }], restoredOnPaths: ['normal'] }),
    expect: (r) => r.ok === false && /没读回/.test(r.note),
    why: '"读到了值"≠"写入落地了"的反面同样成立：发了写回命令 ≠ 设备真是那个值',
  },
  {
    name: '读回与原值不等 ⇒ 红，并把两侧原样交出来',
    call: (g) => g.judgeDeviceWriteRestore({ entries: [{ table: 'global', key: 'stay_on_while_plugged_in', restoreAttempted: true, original: '15', readback: '0' }], restoredOnPaths: ['early'] }),
    expect: (r) => r.ok === false && /读回 0 与动笔前的 15 不逐字相等/.test(r.note),
    why: '差额不许折成"差不多回去了"；两侧的值必须原样出现在产物里，下一轮才有得查',
  },
  {
    name: '`null ↔ null` 算一致（这台机器本来没写过这一键，还原目标就是"没写过"）',
    call: (g) => g.judgeDeviceWriteRestore({ entries: [{ table: 'global', key: 'stay_on_while_plugged_in', restoreAttempted: true, original: null, readback: null }], restoredOnPaths: ['normal'] }),
    expect: (r) => r.ok === true,
    why: '"没写过"是一种合法读数（`settings get` 打印的 `null`），把它当"读不到"就永远还原不了',
  },
  {
    name: '同一窗里两处都是 3 ⇒ `consistent`，note 把窗边界与两个数一起交出',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: BA_HEADER_DECLARED_3, ledgerRows: 3, countedWindow: BA_WIN_DECLARED }),
    expect: (r) => r.state === 'consistent' && r.basis === 'same-window' && /同一窗（2026-11-05T02:00:00\.000Z → 2026-11-05T02:06:52\.000Z）里抬头 3 ↔ 台账 3 行/.test(r.note),
    why: '对上了也要写清**是怎么对上的**（哪一个窗）：第十三轮那次 6↔6 对上，下一轮 8↔3 对上不了就没人知道该看哪儿',
  },
  {
    name: '同一窗里抬头 3 / 台账 7 ⇒ `gap` +4，且话说死"没有窗口口径可怪"',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: BA_HEADER_DECLARED_3, ledgerRows: 7, countedWindow: BA_WIN_DECLARED }),
    expect: (r) => r.state === 'gap' && r.gap === 4 && /同窗差额 \+4/.test(r.note) && /没有窗口口径可怪/.test(r.note),
    why: '批 BA 之后 `gap` 才只剩一种意思：**同一把钟、同一对边界**还数出两个数——这才是一格真红，不再混着"两侧窗不同"',
  },
  {
    name: '第十四轮那一形（抬头"没有模型调用"、台账 8 行、**抬头没声明窗**）⇒ `cross-window`，红话不冒充"两处计数不等"',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: '本轮模型：这一轮没有模型调用（走的是不使用 AI 模型路径，或分析未经模型） · token 未报（0 笔）', ledgerRows: 8, countedWindow: BA_WIN_POLL }),
    expect: (r) => r.state === 'cross-window' && r.basis === 'scope-undeclared' && r.header === 0 && r.ledger === 8 && r.gap === 8 && /同窗对账不成立/.test(r.note) && /产品侧欠的那一格由「报告抬头把本轮窗口边界写进文本」/.test(r.note),
    why: '立案那一轮的现场原样做成固定输入，而这一批改的是**归因**：那 `+8` 从前被说成"两处权威互相矛盾"，实际是两侧各数各的窗——红要有，但要红在"抬头没交窗"这一格上',
  },
  {
    name: '抬头交了窗、驱动数的却是另一段（观察窗）⇒ `cross-window` / `window-mismatch`，两个窗的边界都点名',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: BA_HEADER_DECLARED_3, ledgerRows: 7, countedWindow: BA_WIN_POLL }),
    expect: (r) => r.state === 'cross-window' && r.basis === 'window-mismatch' && /2026-11-05T02:00:00\.000Z/.test(r.note) && /2026-11-05T01:40:00\.000Z/.test(r.note),
    why: '第十六轮 `+7` 的真实形状（那 7 行是整段走查的账）：这一形从此由判据自己认出"比的不是同一段时间"，不再等人读代码发现',
  },
  {
    name: '抬头交了窗但驱动没交出它按哪个窗数 ⇒ `cross-window` / `window-not-given`（不许拿"缺哪一侧"折成 unreadable）',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: BA_HEADER_DECLARED_3, ledgerRows: 7, countedWindow: null }),
    expect: (r) => r.state === 'cross-window' && r.basis === 'window-not-given' && /驱动没交出它按哪个窗数/.test(r.note),
    why: '对账没做成是**驱动侧的缺陷**，不是"这一轮没观察到"；把它塞进 unreadable 就等于让脚本的洞冒充环境',
  },
  {
    name: '零宽窗（from == to）+ 抬头 0 次 + 台账 0 行 ⇒ `consistent`，不因为窗宽 0 就拒判',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: BA_HEADER_ZERO, ledgerRows: 0, countedWindow: { fromMs: 1000, toMs: 1000 } }),
    expect: (r) => r.state === 'consistent' && r.gap === 0,
    why: '"这一次分析一次模型没调"是合法读数：把零宽窗判成窗不正，就等于把不使用 AI 模型那一轮全判成没跑',
  },
  {
    name: '抬头那行没读到 ⇒ `unreadable`：不说一致，也不说矛盾',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: '', ledgerRows: 4, countedWindow: BA_WIN_POLL }),
    expect: (r) => r.state === 'unreadable' && /没被观察过/.test(r.note),
    why: '一侧缺读数时把另一侧当结论，正是本仓反复出现的那类假话（C-040）',
  },
  {
    name: '台账那侧不是数（目录读不到）⇒ `unreadable`，与两个数看着相等无关',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: BA_HEADER_DECLARED_3, ledgerRows: null, countedWindow: BA_WIN_DECLARED }),
    expect: (r) => r.state === 'unreadable' && /台账窗内行数不是数/.test(r.note),
    why: '批 W-2 那条"台账时钟"教训的复用：没有可信的行数，0 只是**没算过**，不是"没调用"',
  },
  {
    name: '台账整块关着那一支（「用量台账没开」）⇒ `unreadable`，不许被读成"这一轮 0 次"',
    call: (g) => g.judgeModelCountReconciliation({ headerLine: '本轮模型：这一轮走的是模型，但用量台账没开（DATAINSIGHT_MODEL_USAGE=0）——次数、token、耗时都没记到，不等于零次 · 本轮口径=这一次分析 2026-11-05T02:00:00.000Z → 2026-11-05T02:06:52.000Z（台账每行的时刻与这两端是同一把钟）', ledgerRows: 0, countedWindow: BA_WIN_DECLARED }),
    expect: (r) => r.state === 'unreadable' && /台账整块关着/.test(r.note),
    why: '**M3-C-079** 那一格：跑了十二次而抬头说没跑是假话，反过来把"没记到"当成"零次"也是（`Number(null) === 0` 那一族）',
  },
  /* 批 BA（**D5-T-283** 第二步 / D7 `T-MODEL-HEADER-SCOPE-1`）：抬头声明的窗**怎么解析**也只住这一处，
   * 驱动拿它的端点去数台账行，所以解析错一档 = 两侧从此各数各的（三态都要有样本，第三态不许由固定输入替真树走到）。 */
  {
    name: '抬头交出 ISO 起止 ⇒ `declared`，端点换算成毫秒且跨度由读数算出',
    call: (g) => g.judgeModelHeaderScope({ headerLine: BA_HEADER_DECLARED_3 }),
    expect: (r) => r.state === 'declared' && r.fromMs === 1793844000000 && r.toMs === 1793844412000 && r.spanMs === 412000 && /跨度 412s/.test(r.note),
    why: '正向钉子：解析出的必须是**能拿去数行的数**，不是留在文本里给人看的一句话',
  },
  {
    name: 'ISO 不带毫秒的那一形也认（`toISOString` 之外还有手写时刻）⇒ 不误判成没声明',
    call: (g) => g.judgeModelHeaderScope({ headerLine: '本轮模型：1 次（成 1 / 败 0） · 本轮口径=这一次分析 2026-11-05T02:00:00Z → 2026-11-05T02:06:00Z（台账每行的时刻与这两端是同一把钟）' }),
    expect: (r) => r.state === 'declared' && r.spanMs === 360000,
    why: '正则把毫秒写成必需时，站点/版本换一种写法就把"声明了"读成"没声明"，红会错怪产品',
  },
  {
    name: '那一行读到了但没写口径 ⇒ `undeclared`，并把读到的前半句原样交出来',
    call: (g) => g.judgeModelHeaderScope({ headerLine: '本轮模型：3 次（成 3 / 败 0） · token 1200 · 首次反馈 200ms' }),
    expect: (r) => r.state === 'undeclared' && /没写窗口边界/.test(r.note) && /本轮模型：3 次/.test(r.note),
    why: '这一档就是**产品侧欠的那一格**（旧包 / 改动被回退）：它必须与"这行没读到"长得不一样，否则下一轮分不清是没装新包还是没采到',
  },
  {
    name: '写了「本轮口径」但那两端不是 ISO ⇒ `undeclared` 且点名解析不出',
    call: (g) => g.judgeModelHeaderScope({ headerLine: '本轮模型：3 次（成 3 / 败 0） · 本轮口径=这一次分析 今天 → 现在' }),
    expect: (r) => r.state === 'undeclared' && /解析不出 ISO 时刻/.test(r.note) && /今天 → 现在/.test(r.note),
    why: '"写了两个字样的口径"不等于"交了可数的窗"：拿解析不出的串去数行会数出一个猜的窗',
  },
  {
    name: '起止倒挂 ⇒ `undeclared`：这一形不能拿去数行（数出来恒为 0，看着像"这一轮没调模型"）',
    call: (g) => g.judgeModelHeaderScope({ headerLine: '本轮模型：2 次（成 2 / 败 0） · 本轮口径=这一次分析 2026-11-05T02:06:00.000Z → 2026-11-05T02:00:00.000Z（台账每行的时刻与这两端是同一把钟）' }),
    expect: (r) => r.state === 'undeclared' && /倒挂/.test(r.note),
    why: '倒挂的窗在驱动里会安静地数出 0 行，于是"抬头 2 次 / 台账 0 行"看着像台账漏写——**没观察过 ≠ 观察到了否**',
  },
  {
    name: '整行没读到 ⇒ `unreadable`，不许折成"没声明"（那是把没采到写成产品缺陷）',
    call: (g) => g.judgeModelHeaderScope({ headerLine: '' }),
    expect: (r) => r.state === 'unreadable' && /谈不上声明/.test(r.note),
    why: '第三态由真树走得到（`reveal` 那一步滚过去时前台正被别的东西占着）：三档只靠固定输入打到前两档，就等于没走到',
  },
  /* 批 AY（**D5-T-289** / D7 `T-CAPTURE-BOOKING-1`）：同一现场只许有一种记账。 */
  {
    name: '回灌后正向锁：折过且无残留红 ⇒ `folded`，并必须带"降级不是赦免"',
    call: (g) => g.judgeCaptureBooking({
      staleFrames: 36, frameTitles: ['甲', '乙'], failedTitles: ['丁'], foldedTitles: ['甲'],
    }),
    expect: (r) => r.state === 'folded' && r.ok === true && r.folded === 1 && /不是赦免/.test(r.note),
    why: '回灌把帧判据搬走之后，只看"还有没有红"会恒绿；这一档要求降级动作真的发生并被点名',
  },
  {
    name: '回灌后正向锁：折了一半、还剩一格帧判据红 ⇒ 仍 `mixed`（新档不许吞反向红）',
    call: (g) => g.judgeCaptureBooking({
      staleFrames: 36, frameTitles: ['甲', '乙'], failedTitles: ['乙'], foldedTitles: ['甲'],
    }),
    expect: (r) => r.state === 'mixed' && r.ok === false && r.violators.join('、') === '乙',
    why: '加正向锁最容易犯的错是把"做过一点"当成"做完了"——折叠没做全必须照旧红',
  },
  {
    name: '回灌越权：折了名册之外的格 ⇒ `over-fold` 红（万能豁免那一形）',
    call: (g) => g.judgeCaptureBooking({
      staleFrames: 9, frameTitles: ['甲'], failedTitles: [], foldedTitles: ['引擎侧回执少了字段'],
    }),
    expect: (r) => r.state === 'over-fold' && r.ok === false && r.violators.join('、') === '引擎侧回执少了字段',
    why: '只准折取自界面帧的红；折别的就是把非采集问题的红洗成未跑',
  },
  {
    name: '零冻结却折了格 ⇒ `fold-without-freeze` 红（回灌退化成每轮都有理由不红）',
    call: (g) => g.judgeCaptureBooking({
      staleFrames: 0, frameTitles: ['甲'], failedTitles: [], foldedTitles: ['甲'],
    }),
    expect: (r) => r.state === 'fold-without-freeze' && r.ok === false,
    why: '`no-freeze` 那一档不能因为"有人折了"就被绕过：没证据时折就是洗绿',
  },
  {
    name: '没有冻结帧 ⇒ `no-freeze`：这一格要防的形状没在场，但要说清防的是什么',
    call: (g) => g.judgeCaptureBooking({ staleFrames: 0, frameTitles: ['甲', '乙'], failedTitles: ['甲'] }),
    expect: (r) => r.state === 'no-freeze' && r.ok === true && /没有冻结帧/.test(r.note),
    why: '活帧上的红就是产品红，不该被这条一致性判据折掉——**它只在"同一轮承认采不到"时才构成矛盾**',
  },
  {
    name: '有冻结、界面帧那几格全按通过或未跑入账 ⇒ `consistent`',
    call: (g) => g.judgeCaptureBooking({ staleFrames: 24, frameTitles: ['甲', '乙', '丙'], failedTitles: ['丁'] }),
    expect: (r) => r.state === 'consistent' && r.ok === true && /冻结 24 帧/.test(r.note),
    why: '正数由读数算（24 来自 `staleTreeFrames`），"丁"不是界面帧判据所以不算混用——两族红各有各的来历',
  },
  {
    name: '第十五轮那一幕：冻结 24 帧而 `D-061` 这类界面帧判据记成产品红 ⇒ `mixed` 并**点名**',
    call: (g) => g.judgeCaptureBooking({ staleFrames: 24, frameTitles: ['报告卡自动滚进视野', '三轴都点得上（零售 / 周报 / 详尽）'], failedTitles: ['报告卡自动滚进视野', '别的格'] }),
    expect: (r) => r.state === 'mixed' && r.ok === false && r.violators.length === 1 && r.violators[0] === '报告卡自动滚进视野' && /同一现场两种记账/.test(r.note),
    why: '立案那一轮原样做成固定输入：混用必须能被**指着名字**说出来，不然下一轮还是"五格像回归、其实又冻结了"',
  },
  {
    name: '冻结计数读不出 ⇒ `unreadable`：不说一致，也不说矛盾',
    call: (g) => g.judgeCaptureBooking({ staleFrames: null, frameTitles: ['甲'], failedTitles: ['甲'] }),
    expect: (r) => r.state === 'unreadable' && /没被观察过/.test(r.note),
    why: '分母不明时把"没算出来"写成任何一种结论都是假话（C-040）',
  },
  /* —— 批 BC（**D5-T-310** / D7 `T-FOCUS-FOLD-2` 的余集）：红话像界面观察却没声明来历 ⇒ 运行时自证。
   *  这六条的期望全部来自先跑一遍真输出的冒烟（**D5-T-302** 那条规矩在这里被执行：不凭形状写数）。 */
  {
    name: '本轮没读到任何采集失效的因 ⇒ `no-capture`：要防的形状没在场，但三个分母照样交出来',
    call: (g) => g.judgeRedSourceDeclaration({ reds: [{ title: '甲', note: '这一帧没把它采进树' }, { title: '乙', note: '引擎应答不是一个对象' }], declared: ['甲'], causes: { staleFrames: 0, focusForeign: 0 } }),
    expect: (r) => r.state === 'no-capture' && r.ok === true && /红 2 条 · 红话像界面观察 1 条 · 其中在名册上 1 条/.test(r.note),
    why: '正向钉子：这一格防的是"红与采不到同时成立"，没有因时它必须绿而不是"没在看"——分母在 note 里（**M3-C-123**）',
  },
  {
    name: '有因（冻结 3 帧）而像界面观察的红都在名册上 ⇒ `clean`（它们要么已被折走，要么焦点证明过前台是我们）',
    call: (g) => g.judgeRedSourceDeclaration({ reds: [{ title: '甲', note: '这一帧没把它采进树' }, { title: '乙', note: '引擎应答不是一个对象' }], declared: ['甲'], causes: { staleFrames: 3, focusForeign: 0 } }),
    expect: (r) => r.state === 'clean' && r.ok === true && /有采集失效的因/.test(r.note),
    why: '协议类的红（"应答不是一个对象"）不吃界面词表 ⇒ 它不该被算进嫌疑人，这一条钉的是**误报面积**',
  },
  {
    name: '第十七轮作废件那一形：有外来前台的因，两条红写着"滑到页底也没 / 屏上没有"而名册是空的 ⇒ `undeclared` 并逐条点名',
    call: (g) => g.judgeRedSourceDeclaration({ reds: [{ title: '丙', note: '滑到页面底也没看到按钮' }, { title: '丁', note: '屏上没有那张卡' }], declared: [], causes: { staleFrames: 0, focusForeign: 2 } }),
    expect: (r) => r.state === 'undeclared' && r.ok === false && r.suspects.join('/') === '丙/丁' && /要么让它走三态出口/.test(r.note),
    why: '立案的现场原样做成固定输入：批 BB 的折叠只能折名册上的，而这一形（分支里置位的旗标）静态解析看不见——运行时这一查补的就是这个洞',
  },
  {
    name: '两个因都读不出 ⇒ `unreadable`：不写"本轮没有采集失效"（`Number(null)===0` 那一族）',
    call: (g) => g.judgeRedSourceDeclaration({ reds: [], declared: ['甲'], causes: { staleFrames: null, focusForeign: null } }),
    expect: (r) => r.state === 'unreadable' && r.ok === false && /判不了/.test(r.note),
    why: '第一版冒烟当场读到的是 `no-capture`——"一次帧都没采过"被 `Number(null)` 折成"零次冻结"，正是本仓反复抓的那一格（**M3-C-079 / D5-T-247**）',
  },
  {
    name: '一个因读不出而另一个读得出 ⇒ 说破"这一半在撑判定"，不拿读不出那一半当 0；同时"没有采集因却有嫌疑人"单独成一档（先取读数，不判红）',
    call: (g) => g.judgeRedSourceDeclaration({ reds: [{ title: '甲', note: '屏上没有' }], declared: [], causes: { staleFrames: null, focusForeign: 0 } }),
    expect: (r) => r.state === 'no-capture-suspects' && r.ok === true && r.suspects.join('/') === '甲' && /只由外来前台那一半撑/.test(r.note) && /冻结 读不出/.test(r.note) && /先取读数/.test(r.note),
    why: '半边缺读数时整句结论的来源必须可追（归因半句由观测值算，不由文案给）；而正常轮里"未声明"也不再静默（批 CF·2 把 T-FOCUS-FOLD-2 的余集取成读数：条款先出声，基线攒够再谈判红）',
  },
  {
    name: '真树可达路径：一次帧都没采过（早停在装载/许可那一步）⇒ `unreadable` 由调用点交回 null 走到',
    call: (g) => g.judgeRedSourceDeclaration({ reds: [], declared: [], causes: { staleFrames: null, focusForeign: null } }),
    expect: (r) => r.state === 'unreadable' && r.declaredCount === 0,
    why: '三态自证的第三态要能由**真树路径**走到（`captureSeq === 0` 时驱动交 null），只靠固定输入打到就等于没走到（记忆里那一课）',
  },
  {
    name: '缺席类判据：该不见的还见着，但那一帧与动手前逐字相同 ⇒ 按采不到（`invalid`）而不是产品红',
    call: (g) => g.judgeAbsence({ absent: false, captureFailed: false, staleFrameRisk: true, note: '提示还在', staleNote: '那一帧与点选之前逐字相同 ⇒ 旧现场' }),
    expect: (r) => r.state === 'invalid' && r.ok === false && /旧现场/.test(r.note),
    why: '第十五轮 `D-056` 就是这么红的：树没更新时"还在"不能归因成"动作没生效"。批 AK 只修了缺席不可信那一半，**测动作有没有改变界面的判据要求的是变过的帧**（在场方向同理）',
  },
  {
    name: '同一形但帧确实变过 ⇒ 还是产品红（不许把 staleFrameRisk 写成万能豁免）',
    call: (g) => g.judgeAbsence({ absent: false, captureFailed: false, staleFrameRisk: false, note: '提示还在，说明选中没生效' }),
    expect: (r) => r.state === 'failed' && r.ok === false,
    why: '这条是上一条的对照组：豁免只在"帧没变"那一支生效，写宽了就把真缺陷折成未跑（**不折绿也不折红**）',
  },
  /* 批 AY（D7 `T-TAP-ANCESTOR-1`，**D5-T-282** 的下一步）：改点可点祖先——坐标与层数都得来自读数。 */
  {
    name: '父行可点 ⇒ 子的 clickableAncestorXY 是**父亲自己的中心**（改点要用它，不是猜一个偏移）',
    call: (g) => g.parseFrameNodes('<node class="Row" clickable="true" bounds="[0,2400][300,2500]"><node text="数据集" clickable="false" bounds="[10,2440][120,2470]"/></node>'),
    expect: (r) => r[1].clickableAncestor === 1 && r[1].clickableAncestorXY.x === 150 && r[1].clickableAncestorXY.y === 2450 && r[1].y === 2455,
    why: '第十五轮那颗的中心是 y=2455（文字子节点），可点那一行的中心是 2450——差 5px 也是**两个不同的对象**，改点必须落在后者上并留下两边的坐标',
  },
  {
    name: '可点祖先的 bounds 读不出 ⇒ clickableAncestorXY 是 null，不是 0 坐标',
    call: (g) => g.parseFrameNodes('<node clickable="true"><node text="数据集" clickable="false" bounds="[0,0][10,10]"/></node>'),
    expect: (r) => r[0].x === null && r[1].clickableAncestor === 1 && r[1].clickableAncestorXY.x === null,
    why: '调用方据此**不改点**（宁可保留原形状）：发一个 NaN/0 坐标是拿猜出来的位置去点用户的屏幕',
  },
  {
    name: '落点读数交出"从哪一处上移几层改点"与实发坐标（redirected + intendedY）',
    call: (g) => g.judgeNavTapLanding({ landings: [{ y: 2450, hits: 1, clickable: false, clickableAncestor: 1, redirected: 1, intendedY: 2473 }], count: 1, screenH: 2670 }),
    expect: (r) => r.state === 'landed-in-band' && /←自 y=2473 那颗上移 1 层改点/.test(r.note),
    why: '记"想点的那颗"就把改点这件事从读数里抹掉了——下一轮读到"带内"会以为是那颗文字的中心；实发与意图两个都要在场',
  },
  /* 批 AY（`T-LEDGER-WINDOW-1`，**D5-T-289** 同族）：并列打印这一步只说破差额，不判谁错。 */
  {
    name: '第十五轮那一形：窗内 0 行而界面报"调用 4 步" ⇒ `gap`，五个数全交出且不判谁错',
    call: (g) => g.judgeLedgerWindow({ dailyFiles: 4, rowsBefore: 166, rowsAfter: 166, inWindow: 0, stepCount: 4, clockJudged: true }),
    expect: (r) => r.state === 'gap' && /差额 -4/.test(r.note) && /166→166（增量 0）/.test(r.note) && /不判谁错|本轮不判/.test(r.note),
    why: '立案那一轮原样做成固定输入：差额由观测值算（0−4），五个数一起在场；"步"与"调用次数"是不是同一件事没被任何一侧声明 ⇒ 判据不许替它编',
  },
  {
    name: '两个数相等 ⇒ `aligned`，但仍要写明"相等不等于同义"',
    call: (g) => g.judgeLedgerWindow({ dailyFiles: 4, rowsBefore: 10, rowsAfter: 14, inWindow: 4, stepCount: 4, clockJudged: true }),
    expect: (r) => r.state === 'aligned' && /相等不等于同义/.test(r.note) && /增量 4/.test(r.note),
    why: '对上过一次不是通道可靠的证据（`D5-T-283` 那条）；这一格今天只负责把两个数并排放好',
  },
  {
    name: '钟差读不出（窗没算）⇒ `unreadable`：不说"0 行"，也不说"没走模型"',
    call: (g) => g.judgeLedgerWindow({ dailyFiles: 4, rowsBefore: 9, rowsAfter: 12, inWindow: null, stepCount: 2, clockJudged: false }),
    expect: (r) => r.state === 'unreadable' && /没算窗/.test(r.note) && /不说一致也不说矛盾/.test(r.note),
    why: '**批 W-2 台账时钟那一格的复用**：没有可信的窗，行数就不是观察值；把"没算"写成结论正是 D5-T-247 那句假话的原形',
  },
  /* 批 AZ（D7 `T-FOCUS-READ-1`，立案 **D5-T-293**）：谁在前台——三种走法各一档，读不到不许折成"在我们这一侧"。 */
  {
    name: '焦点是自己家（`包名/Activity` 形状）⇒ `ours`',
    call: (g) => g.judgeFocusOwnership({ focusLine: 'mCurrentFocus=Window{1234567 u0 zcx.datainsight/zcx.datainsight.MainActivity}', ourPackages: ['zcx.datainsight'] }),
    expect: (r) => r.state === 'ours' && r.foreign === false && r.pkg === 'zcx.datainsight',
    why: '归因到产品那一支要有这一句撑着：红之前确认过前台确实是本应用',
  },
  {
    name: '真机第十六轮那一形（`NotificationShade`，没有包名形状）⇒ `foreign`',
    call: (g) => g.judgeFocusOwnership({ focusLine: 'mCurrentFocus=Window{3028290 u0 NotificationShade}', ourPackages: ['zcx.datainsight'] }),
    expect: (r) => r.state === 'foreign' && r.foreign === true && r.pkg === null && /不是本应用/.test(r.note),
    why: '立案那一轮的现场原样做成固定输入：系统窗口没有 `包名/Activity` 形状，**按"没有包名"就当读不到**就会把那三条红原样留在产品账上',
  },
  {
    name: '别人的包名（`com.android.systemui`）⇒ `foreign` 并交出包名',
    call: (g) => g.judgeFocusOwnership({ focusLine: 'mCurrentFocus=Window{abc u0 com.android.systemui/.Recents}', ourPackages: ['zcx.datainsight'] }),
    expect: (r) => r.state === 'foreign' && r.pkg === 'com.android.systemui',
    why: '2026-10-27 那一轮抢到前台的是 `com.plutrol.relay`——按包名点名，才写得出"红在环境"那半句',
  },
  {
    name: '近似前缀不算自己：`zcx.datainsight.debug` ⇒ `foreign`（比对用集合，不用前缀）',
    call: (g) => g.judgeFocusOwnership({ focusLine: 'mCurrentFocus=Window{a u0 zcx.datainsight.debug/M}', ourPackages: ['zcx.datainsight'] }),
    expect: (r) => r.state === 'foreign' && r.pkg === 'zcx.datainsight.debug',
    why: '"以我们的包名开头"会把别人家那一款认成自己，而这两款的界面可以完全不同（flavor 不同 ⇒ 锚点也不同）',
  },
  {
    name: '焦点那一行读不到（空串）⇒ `unreadable`，**foreign 为假且不折成 ours**',
    call: (g) => g.judgeFocusOwnership({ focusLine: '', ourPackages: ['zcx.datainsight'] }),
    expect: (r) => r.state === 'unreadable' && r.foreign === false && /没观察过|不折成/.test(r.note),
    why: '取数层替判据编默认值是 `screenSize()` 那一格立过的错（M3）；"没看到别的应用"不等于"在我们这一侧"',
  },
  {
    name: '有 mCurrentFocus 那一行但没有 `Window{…}` 形状 ⇒ 也是 `unreadable`',
    call: (g) => g.judgeFocusOwnership({ focusLine: 'mCurrentFocus=null', ourPackages: ['zcx.datainsight'] }),
    expect: (r) => r.state === 'unreadable' && r.window === 'mCurrentFocus=null',
    why: '某些版本/某些时刻交出的就是这一形；把它读成"没有焦点窗口"⇒ 折成 ours，是同一族错的第二个入口',
  },
  /* 批 AZ：段名单按声明数实到——"每段都读了"由读数证明，不由作者的记性证明。 */
  {
    name: '声明五段、五段都有读数 ⇒ `complete`',
    call: (g) => g.judgeFocusCoverage({ segments: ['甲', '乙', '丙', '丁', '戊'], readings: [{ segment: '甲', state: 'ours' }, { segment: '乙', state: 'ours' }, { segment: '丙', state: 'foreign', expected: true }, { segment: '丁', state: 'unreadable' }, { segment: '戊', state: 'ours' }] }),
    expect: (r) => r.ok === true && r.state === 'complete' && /声明 5 段/.test(r.note) && r.missing.length === 0,
    why: '覆盖这一格只管"读没读"，不管读到什么：`foreign`/`unreadable` 在 note 里说破但不判红——判红会把"归因难"写成"我们的走查坏了"',
  },
  {
    name: '少一段交焦点 ⇒ `gap` 并点名是哪一段（就是"只在两处读"那一形）',
    call: (g) => g.judgeFocusCoverage({ segments: ['甲', '乙', '设置页', '丁'], readings: [{ segment: '甲', state: 'ours' }, { segment: '乙', state: 'ours' }, { segment: '丁', state: 'ours' }] }),
    expect: (r) => r.ok === false && r.state === 'gap' && r.missing.length === 1 && r.missing[0] === '设置页' && /没交焦点读数的段/.test(r.note),
    why: '第十六轮缺的正是设置页那一段的焦点；这条固定输入钉住"少一段要能指着名字说"，否则下一轮还是两句各自绿',
  },
  {
    name: '滑动循环里的中途复查（名单外）⇒ 只宣布、不判红',
    call: (g) => g.judgeFocusCoverage({ segments: ['甲'], readings: [{ segment: '甲', state: 'ours' }, { segment: 'reveal 往回扫的那一段', state: 'ours' }] }),
    expect: (r) => r.ok === true && r.extra.length === 1 && /中途复查（名单外，只宣布）：1 处/.test(r.note),
    why: '`wakeGuard` 在循环里也会被调用，那些本来就不在段名单上；把它们算成缺陷等于惩罚读得更多',
  },
  {
    name: '预期内的离席（跨 App 那一段）不进"要按采集失效走"那一列',
    call: (g) => g.judgeFocusCoverage({ segments: ['甲', '面板段'], readings: [{ segment: '甲', state: 'foreign', expected: false }, { segment: '面板段', state: 'foreign', expected: true }] }),
    expect: (r) => r.unexpectedForeign.length === 1 && r.unexpectedForeign[0] === '甲' && r.foreign.length === 2 && /预期内离席/.test(r.note),
    why: '把系统文件选择器那一段的离席也算成外来前台，等于让那六格自己把自己折成未跑（口径②）',
  },
  {
    name: '段名单或读数取不到 ⇒ `unreadable`，不许把"没登记"读成"齐"',
    call: (g) => g.judgeFocusCoverage({ segments: [], readings: [] }),
    expect: (r) => r.ok === false && r.state === 'unreadable',
    why: '与 `judgeLedgerWindow` 同一族：空表在"取差集"的写法下天然全等，必须显式区分"没得比"与"比过了"',
  },
  /* 批 AL：未跑按来历分档。分档数字与归因半句都由这份纯函数算，汇总只是念一遍。 */
  {
    name: '分档：冻结 1 帧 + 两组未跑 ⇒ 各归各的数，归因半句由读数算出',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 1, groups: [{ judgments: ['甲', '乙'], cause: 'capture' }, { judgments: ['丙'], cause: 'not-run' }] }),
    expect: (r) => r.ok === true && r.capture.length === 2 && r.other.length === 1 && /其中 2 格/.test(r.note) && /另 1 格/.test(r.note),
    why: '"未跑 3"要能读成"2 格被采集闸门折掉、1 格是别的来历"；那两个数必须从 groups 算，写死在文案里的话下一轮就失真',
  },
  {
    name: '分档：冻结了却一格都没折 ⇒ 只报形状、不猜根因',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 2, groups: [{ judgments: ['丙'], cause: 'no-permission' }] }),
    expect: (r) => r.ok === true && r.capture.length === 0 && /不猜根因/.test(r.note),
    why: '这一形有两种真相（没走到界面段 / 那几步缺退路），未复现就不许挑一种写成结论（D5-T-237 那条规矩）',
  },
  {
    name: '分档：一帧没冻却有格子标成"采不到" ⇒ 红（标签与实测对不上）',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [{ judgments: ['甲'], cause: 'capture' }] }),
    expect: (r) => r.ok === false && /自相矛盾|对不上/.test(r.note),
    why: '要么有人手写了 cause、要么帧计数在某条路上丢了——两种都值得响，都不许安静躺在产物里',
  },
  {
    name: '分档：没冻帧、但前台被换走折了一格 ⇒ 不判"对不上"，把第二种折因念出来',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, focusForeign: 2, groups: [{ judgments: ['甲'], cause: 'capture' }] }),
    expect: (r) => r.ok === true && r.capture.length === 1 && /前台被换走/.test(r.note) && !/对不上/.test(r.note),
    why: '真机第七轮的真实形状：D-048 的「更多动作」菜单是系统窗口（没有包名形状），焦点复查读到"前台不是我们"、这一格按采集失效折走；只拿冻帧数当凭证，它会被冤枉成"谁手写了 cause"——第二种采集失效也是 capture 的合法折因',
  },
  {
    name: '分档：没冻、没折、只有别种未跑 ⇒ 说清来历而不是一句 N 格',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [{ judgments: ['丙'], cause: 'not-run' }, { judgments: ['丁'], cause: 'no-basis' }] }),
    expect: (r) => r.ok === true && r.other.length === 2 && /没做成|没许可|没基准/.test(r.note),
    why: '正向钉子：本轮跑得干净时这句要能区分"未跑"的性质，否则读的人只能再去翻未跑清单',
  },
  {
    name: '分档：groups 空 ⇒ 全零而不是"未跑 0"以外的任何话',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [] }),
    expect: (r) => r.ok === true && r.capture.length === 0 && r.other.length === 0 && !/没做过|没许可|没基准/.test(r.note),
    why: '空集不是错误，但也不许凭空造出格数；更不许在"一格未跑都没有"的轮次里还念"未跑都是某一类来历"——那句话暗示存在未跑（烟测第二轮就是靠打印整句抓到的）',
  },
  {
    name: '分档：同一格在同一档里被两组宣布（互斥分支）⇒ 并集只数一次',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 1, groups: [{ judgments: ['甲', '乙'], cause: 'capture' }, { judgments: ['甲'], cause: 'capture' }] }),
    expect: (r) => r.ok === true && r.capture.length === 2 && /未跑共 2 格/.test(r.note) && /采不到 2 格/.test(r.note),
    why: '"未跑共 N 格"与每一档的格数都按并集数：相加会把一格数成两格，而这个数正是要拿去和台账对账的',
  },
  /* 批 AM：分档分到底。三条新红线各自一枚钉子（来历不明 / 词表外 / 同一格两种来历），
   * 加上"每个宣布点都得标来历"那把静态尺子的六形固定输入。 */
  {
    name: '分档：折进未跑却没标来历 ⇒ 红，且把那几格点名',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 1, groups: [{ judgments: ['甲'], cause: 'capture' }, { judgments: ['乙', '丙'] }] }),
    expect: (r) => r.ok === false && r.untagged.length === 2 && r.reasons.length === 1 && /来历/.test(r.note) && /乙/.test(r.note) && /未跑共 3 格/.test(r.note),
    why: '"另一种没跑"其实是三种完全不同的事；来历不明的格子必须出声，不许安静躺在"另 1 格"这种读数里。`reasons` 单独一份是给汇总那行 `[!]` 用的——红线要能只念红线，整条读数仍在 `note` 里',
  },
  {
    name: '分档：标签不在词表里 ⇒ 红（写错的标签不许被算成"另一类"混过去）',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [{ judgments: ['甲'], cause: 'not-permited' }] }),
    expect: (r) => r.ok === false && r.unknownLabels.length === 1 && /词表/.test(r.note),
    why: '拼错的标签昨天还能被"其它来历"接住，今天按档数格子时它就掉进谁都对不上的那一档',
  },
  {
    name: '分档：同一格被两种来历各宣布一次 ⇒ 红（两笔账互相顶包）',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 1, groups: [{ judgments: ['甲'], cause: 'not-run' }, { judgments: ['甲'], cause: 'no-permission' }] }),
    expect: (r) => r.ok === false && r.conflicts.length === 1 && /两种来历/.test(r.note),
    why: '互斥分支不会同时给同一格两个标签；真出现了就是两处宣布对不上，那一格的"没跑"没人说得清是哪种',
  },
  {
    name: '分档：note 判红时也要念出分母',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [{ judgments: ['甲'] }] }),
    expect: (r) => r.ok === false && /未跑共 1 格/.test(r.note),
    why: '旧写法把整句读数让位给红线，读的人只知道"有问题"而不知道这一轮到底折了几格——分母要一直可见',
  },
  /* 批 AO 四形：分档那句与末行那句"未跑 N"必须互相说破差额（w28 那轮差的就是没人宣布的 D-135），
   * 以及读回 rewritten 要交码点（`_` 与 `＿` 在引文里几乎同形，看一眼分不出来）。 */
  {
    name: '分档：末行未跑比宣布过的多 ⇒ 说破"多出来的没人宣布"',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [{ judgments: ['甲'], cause: 'no-permission' }], skippedTotal: 2 }),
    expect: (r) => r.ok === true && r.tallyMismatch === 1 && /末行未跑共 2 条，比这里多 1 条/.test(r.note) && /没人宣布/.test(r.note),
    why: '分档只数得到有人宣布的格子，末行才是真分母；两个数各说各的话，读的人得拿计算器去对——w28 那轮就是这么漏掉 D-135 的',
  },
  {
    name: '分档：两数相等 ⇒ 不多嘴',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [{ judgments: ['甲'], cause: 'no-permission' }], skippedTotal: 1 }),
    expect: (r) => r.ok === true && r.tallyMismatch === 0 && !/末行未跑/.test(r.note),
    why: '正向钉子：对得上就不加一句，否则每轮多一行噪声，那句 [!] 的分量会被磨掉',
  },
  {
    name: '分档：末行比宣布过的少 ⇒ 也说破（宣布的格子有几条其实跑了）',
    call: (g) => g.judgeCaptureAttribution({ staleFrames: 0, groups: [{ judgments: ['甲', '乙'], cause: 'not-run' }], skippedTotal: 1 }),
    expect: (r) => r.tallyMismatch === -1 && /少 1 格/.test(r.note),
    why: '反方向同样要出声：宣布了但其实跑了的是串档（由台账 declaredButRan 点名），这里负责让两行数字对得上号',
  },
  {
    name: '读回 rewritten：报出首个不同位置的双侧码点（模拟器把 `_` 交成全角 `＿` 那种形状）',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'top_store', before: [''], matches: ['top＿store'], candidates: [] }),
    expect: (r) => r.code === 'rewritten' && /第 4 字起不同/.test(r.note) && /U\+005F/.test(r.note) && /U\+FF3F/.test(r.note),
    why: '引文里 `top_store` 与 `top＿store` 几乎同形，码点才分得清"哪一格被换成了什么"；只报观测、不写根因（D5-T-237）',
  },
  {
    name: '宣布点全标了来历 ⇒ 绿，并逐档报处数（含模板插值与三元两种形状）',
    call: (g) => g.judgeSkipCauseLabels({ source: [
      "function skipGroup(name, judgments, why, cause) { log(name); }",
      "skipGroup('甲格', ['甲判据'], '上游没到位', 'not-run');",
      "skipGroup('乙格', ['乙判据'],",
      "  `弹窗开了 ${x} 尾巴`, 'no-basis');",
      "skipGroup('丙格', ['丙判据'], '回执读不回', createdBundle ? 'no-basis' : 'not-run');",
      "function evidence(title, item) {",
      "  skipGroup('丁格', [title], item?.note ?? '没有观察值', item?.cause);",
      "}",
    ].join('\n') }),
    expect: (r) => r.ok === true && r.sites === 4 && r.labelled === 3 && r.forwarded === 1
      && r.counts['not-run'] === 2 && r.counts['no-basis'] === 2,
    why: '定义体不是调用点（数进去就多一处"没标来历"）；`${…}` 与三元都得读得出第 4 参数，否则真树那 22 处会集体报成读不出来',
  },
  {
    name: '宣布点漏标 ⇒ 红，且点名组名（不是只报一个数）',
    call: (g) => g.judgeSkipCauseLabels({ source: "skipGroup('甲格', ['甲判据'], '上游没到位');" }),
    expect: (r) => r.ok === false && r.unlabelled.length === 1 && r.unlabelled[0].name === '甲格',
    why: '只报"漏了 1 处"的话，读的人还得自己去找是哪一处；组名是那份清单里唯一的地址',
  },
  {
    name: '第 4 参数是变量 ⇒ 红（不认字面量以外的标签）',
    call: (g) => g.judgeSkipCauseLabels({ source: "skipGroup('甲格', ['甲判据'], '上游没到位', myCause);" }),
    expect: (r) => r.ok === false && r.unlabelled.length === 1 && /不是词表字面量/.test(r.unlabelled[0].reason),
    why: '标签一旦能从变量来，静态那一层就数不到它，词表外的值也可以一路带到运行时——两个出口都得堵',
  },
  {
    name: '标签写错一档 ⇒ 红（词表外的字面量）',
    call: (g) => g.judgeSkipCauseLabels({ source: "skipGroup('甲格', ['甲判据'], '没许可那一档', 'no-permist');" }),
    expect: (r) => r.ok === false && r.unknown.length === 1 && /no-permist/.test(r.unknown[0].label),
    why: '字面量拼错时运行时那一档会掉进"另一类"，静态这一层必须在出包前就把它念出来',
  },
  {
    name: '括号没配对 ⇒ 红并点名（读不出不等于有）',
    call: (g) => g.judgeSkipCauseLabels({ source: "skipGroup('甲格', ['甲判据'], 'why'" }),
    expect: (r) => r.ok === false && r.unreadable.length === 1 && r.unreadable[0] === '甲格',
    why: '实参数被读断时，那一处看起来"没标签"其实是"没读全"；两种红必须分开说，否则下一次去修的是错的那一处',
  },
  {
    name: '一处宣布点都扫不到 ⇒ 空转红',
    call: (g) => g.judgeSkipCauseLabels({ source: "const x = 1;\nfunction skipGroup(name, judgments, why, cause) { log(name); }\n" }),
    expect: (r) => r.ok === false && /空转/.test(r.note),
    why: '函数改名或整段消失时 sites 掉到 0，会被读成"大家都标得很好"——那是把尺子搬家当成修好了',
  },
  {
    name: '判定自带的 invalid 配齐 cause ⇒ 绿（含三元那一形）',
    call: (g) => g.judgeInvalidCauseCoverage({ source: [
      "export function judgeCleanupScope() {",
      "  items.push({ key: 'protocol', ok: false, state: 'invalid', cause: 'not-run', note: '没做过' });",
      "  items.push({ key: 'app', ok: false, state: 'invalid', cause: 'no-basis', note: '读不到' });",
      "  items.push({ key: 'node', ok: false, state: health.uiMatches === false ? 'failed' : 'invalid', cause: 'no-basis' });",
      "  const invalid = items.filter((i) => i.state === 'invalid').map((i) => i.key);",
      "}",
    ].join('\n') }),
    expect: (r) => r.ok === true && r.producers === 3 && r.tagged === 3,
    why: '`i.state === "invalid"` 那行是**读数**不是分支，不能算进分母——把它当分支会把这条尺子调成永远绿',
  },
  {
    name: 'invalid 少了 cause ⇒ 红并报出配了几个',
    call: (g) => g.judgeInvalidCauseCoverage({ source: [
      "export function judgeCleanupScope() {",
      "  items.push({ key: 'app', ok: false, state: 'invalid', cause: 'no-basis', note: '读不到' });",
      "  items.push({ key: 'node', ok: false, state: 'invalid', note: '读不到' });",
      "}",
    ].join('\n') }),
    expect: (r) => r.ok === false && /2 处 invalid 只配了 1 个/.test(r.note),
    why: '少配的那一格折进未跑时带着"来历不明"，运行时那条红线要等一次设备轮才响——这条在 CI 上就响',
  },
  {
    name: '判定用了词表外的 cause ⇒ 红',
    call: (g) => g.judgeInvalidCauseCoverage({ source: "export function judgeCleanupScope() {\n  items.push({ key: 'app', state: 'invalid', cause: 'no-permist' });\n}" }),
    expect: (r) => r.ok === false && r.offVocab.length === 1 && /词表/.test(r.note),
    why: '判定侧的标签与宣布点侧的词表必须同一权威，各写各的就会有一格永远落不进任何一档',
  },
  {
    name: '被点的函数里没有 invalid 了 ⇒ 红（改回两态就是又能把"没采到"写成缺陷）',
    call: (g) => g.judgeInvalidCauseCoverage({ source: "export function judgeCleanupScope() {\n  items.push({ key: 'app', state: 'failed', note: '变了' });\n}" }),
    expect: (r) => r.ok === false && /一处 invalid 都没有/.test(r.note),
    why: 'invalid 消失有两种真相（改回两态 / 函数改名），两种都不能让这条覆盖检查悄悄绿灯',
  },
  {
    name: '函数名读不到 ⇒ 红（搬家了就是没检查）',
    call: (g) => g.judgeInvalidCauseCoverage({ source: "export function judgeCleanupScope() {\n  items.push({ state: 'invalid', cause: 'no-basis' });\n}", fnNames: ['judgeCleanupScop'] }),
    expect: (r) => r.ok === false && /读不到定义/.test(r.note),
    why: '名单里的函数没找到时不能当"这一族没问题"，那是尺子看不见人',
  },
  {
    name: '三个采集类判定各自带 cause ⇒ 分档不靠文案猜（judgePresence 那一支）',
    call: (g) => g.judgePresence({ found: false, captureFailed: true, note: 'n' }),
    expect: (r) => r.state === 'invalid' && r.cause === 'capture',
    why: '来历由判定给：汇总与尺子都读这个字段，谁改文案都不会把分档改掉',
  },
  {
    name: '同上两支：coverList 与 judgeAbsence 的 invalid 也带 cause',
    call: (g) => [g.coverList({ required: ['甲'], observed: [], captureFailed: true, frames: 3 }), g.judgeAbsence({ absent: true, captureFailed: true })],
    expect: (rs) => rs.every((r) => r.state === 'invalid' && r.cause === 'capture'),
    why: '覆盖类与"该不在场"那面共用同一道闸门，分档必须同进同退——漏一个就把那类格子算到"别的来历"里去',
  },
  /* 批 AJ 尺子①：跳过要说第二遍（第十一轮汇总里那句"有 4 条既没跑也没人宣布跳过"的通用化）。 */
  {
    name: '跳过账：条件分支里的判据没人宣布 ⇒ 只点名那一条',
    call: (g) => g.judgeConditionalAccounting({ source: AJ_DEBT, expectedTitles: AJ_TITLES }),
    expect: (r) => r.ok === false && r.unannounced.length === 1 && r.unannounced[0] === '甲判据',
    why: '乙有无条件调用点、丙被别的语句宣布过 ⇒ 都不该进欠账；把不该报的报出来，下一次就没人信这条判据了',
  },
  {
    name: '跳过账：同一段源码补上宣布 ⇒ 绿（判据认的是"有没有说"，不是"分支长什么样"）',
    call: (g) => g.judgeConditionalAccounting({ source: AJ_DECLARED, expectedTitles: AJ_TITLES }),
    expect: (r) => r.ok === true && r.unannounced.length === 0 && r.blocks === 2,
    why: '正向形状要有钉子，否则"欠账"那一支可以随便挪位置而没人发现',
  },
  {
    name: '跳过账：名单写成 const 数组 + .slice(1) ⇒ 认得出，且只认切掉之后的那半份',
    call: (g) => g.judgeConditionalAccounting({ source: AJ_LISTVAR, expectedTitles: AJ_TITLES }),
    expect: (r) => r.ok === false && r.unannounced.length === 1 && r.unannounced[0] === '甲判据',
    why: '三种名单写法（字面数组 / 常量 / slice）与台账那把尺子同口径：认漏一种就把已宣布的格子误报成欠账，认过头（不切 slice）就把没宣布的报成已宣布',
  },
  {
    name: '名单解析：精确序列号命中 ⇒ via=exact（USB 那条路照旧）',
    call: (g) => g.resolveListedDevice({ devices: { YOUR_DEVICE_SERIAL: { model: 'PZ261A' } }, serial: 'YOUR_DEVICE_SERIAL' }),
    expect: (r) => r !== null && r.via === 'exact' && r.key === 'YOUR_DEVICE_SERIAL',
    why: '精确匹配必须优先：前缀格是给无线调试那条路的，不能让它抢走 USB 那台的命中方式',
  },
  {
    name: '名单解析：地址前缀格命中有端口的序列号 ⇒ via=prefix（端口是会话产物）',
    call: (g) => g.resolveListedDevice({ devices: { '100.120.205.126:': { model: 'PZ261A' } }, serial: '100.120.205.126:41234' }),
    expect: (r) => r !== null && r.via === 'prefix' && r.key === '100.120.205.126:',
    why: '无线调试每次重开都换端口；不认前缀就得每轮改名单，而改名单是"换机器先问过用户"那条规矩的入口',
  },
  {
    name: '名单解析：前缀只认"同地址 + 那个冒号"——碰巧同前缀的地址不许被放进来',
    call: (g) => g.resolveListedDevice({ devices: { '100.120.205.126:': { model: 'PZ261A' } }, serial: '100.120.205.1266:1' }),
    expect: (r) => r === null,
    why: '前缀边界写成 startsWith(key) 时，key 自带的冒号就是边界；少了它 1266 会被当成 126 放进来（身份面放宽）',
  },
  {
    name: '名单解析：空序列号 / 名单里没有 ⇒ null（读不到就当不在场，不猜）',
    call: (g) => [g.resolveListedDevice({ devices: { '100.120.205.126:': {} }, serial: '' }), g.resolveListedDevice({ devices: { '100.120.205.126:': {} }, serial: '10.0.0.9:5555' })],
    expect: (rs) => rs.every((r) => r === null),
    why: '空序列号若被当成"随便哪台"，准入在"读不到"那一档就折成了通过（与 parseInventory"读不到 ≠ 空清单"同一条尺子）',
  },
  {
    name: '跳过账：正则字面量里的落单引号不许改变条件体边界（批 BN 连带修复）',
    call: (g) => g.judgeConditionalAccounting({ source: AJ_REGEX, expectedTitles: AJ_RX_TITLES }),
    expect: (r) => r.blocks === 2 && r.unannounced.length === 1 && r.unannounced[0] === '甲判据',
    why: '两半都要钉：range 被吞到文件尾 ⇒ 分支里的欠账隐身（blocks 少一个）；range 配到几百行外 ⇒ 顶层那条"丁判据"被错报成欠账。改动前后各响过一次，所以这不是假想形状',
  },
  {
    name: '跳过账：三态 evidence 自带出口 ⇒ 不催第二份名单，同分支里的两态判据仍点名',
    call: (g) => g.judgeConditionalAccounting({ source: AJ_TRISTATE, expectedTitles: AJ_TITLES }),
    expect: (r) => r.ok === false && r.unannounced.length === 1 && r.unannounced[0] === '乙判据',
    why: '认契约不认抄写：invalid 会自己进未跑组的调用点不该被逼着再补一份字面名单；同一条分支里没出口的那条照样是欠账',
  },
  {
    name: '跳过账：期望集为空 ⇒ 不绿（读不到台账等于空转）',
    call: (g) => g.judgeConditionalAccounting({ source: AJ_DEBT, expectedTitles: [] }),
    expect: (r) => r.ok === false && /空转|空的/.test(r.note),
    why: '分母来自别处，取空集时后面每条都会"全绿通过"（C-023 同一条规矩）',
  },
  {
    name: '跳过账：一个调用点都扫不到 ⇒ 不绿（尺子在空转，不等于没有欠账）',
    call: (g) => g.judgeConditionalAccounting({ source: '// 这一轮读回来的源码是空的\n'.repeat(8), expectedTitles: AJ_TITLES }),
    expect: (r) => r.ok === false && /空转/.test(r.note),
    why: '文件搬家、前缀改名都会让扫描数到 0；把 0 当"没有欠账"就是把自己修绿',
  },
  /* 批 AJ 尺子②：采证失效闸门不许引用它自己正在判的那个量。 */
  {
    name: '死闸门：captureFailed 用的就是 found 那个量 ⇒ 红',
    call: (g) => g.judgeCaptureGate({ source: "evidence('卡', judgePresence({ found: collapsed, captureFailed: collapsed && captureFailed(), note: 'n' }));" }),
    expect: (r) => r.ok === false && r.dead.length === 1,
    why: '第十一轮 D-089 那一形：judgePresence 在 found 为真时先返回通过、为假时这字段必然为假 ⇒ 闸门恒不触发，采不到被写成产品缺陷',
  },
  {
    name: '活闸门（否定形）：只在"没读到"时才谈未跑 ⇒ 绿',
    call: (g) => g.judgeCaptureGate({ source: "evidence('正文', judgePresence({ found: bodyFound, captureFailed: !bodyFound && captureFailed(), note: 'n' }));" }),
    expect: (r) => r.ok === true && r.presenceSites === 1,
    why: '这一形与死闸门只差一个 `!`，但它能在真缺口时触发——尺子必须分得开，否则整仓 20 多处都得红',
  },
  {
    name: '活闸门（直采形）：captureFailed 走独立闸门 ⇒ 绿',
    call: (g) => g.judgeCaptureGate({ source: "evidence('导航', judgePresence({ found: toSettings, captureFailed: captureFailed(), note: 'n' }));" }),
    expect: (r) => r.ok === true && r.presenceSites === 1,
    why: '这是本项目要求的形状，正向钉子留在表上，改判定的人一眼知道哪种写法才是想要的',
  },
  {
    name: '死闸门（去掉 && 的那一支）：闸门 = found 本身 ⇒ 红',
    call: (g) => g.judgeCaptureGate({ source: "evidence('导出', judgePresence({ found: exportSeen, captureFailed: exportSeen }));" }),
    expect: (r) => r.ok === false && r.dead.length === 1,
    why: '"读到了才算采到"是同一句废话的另一种写法：采不到那一支照样没有退路',
  },
  {
    name: '焊死的闸门（captureFailed: false）⇒ 红：采不到永远成产品缺陷',
    call: (g) => g.judgeCaptureGate({ source: "evidence('预览', judgePresence({ found: previewIdentity.ok, captureFailed: false, note: 'n' }));" }),
    expect: (r) => r.ok === false && r.dead.length === 1 && /恒不触发/.test(r.dead[0]),
    why: '第十一轮那四条假红就是这个形状被逐个写回去的样子；退路可以"在"但永远关上',
  },
  {
    name: '焊死的闸门（captureFailed: true）⇒ 红：真缺陷也能按"没采到"放行',
    call: (g) => g.judgeCaptureGate({ source: "evidence('回执', judgePresence({ found: receipt, captureFailed: true, note: 'n' }));" }),
    expect: (r) => r.ok === false && r.dead.length === 1 && /恒触发/.test(r.dead[0]),
    why: '反方向一样是焊死：无条件按未跑入账 = 给真缺陷发通行证（规则⑥盯的是同一件事的另一半）',
  },
  {
    name: '表达式 found（不比对，只跳过）：不误伤 ⇒ 绿',
    call: (g) => g.judgeCaptureGate({ source: "evidence('入口', judgePresence({ found: Boolean(node), captureFailed: captureFailed() }));" }),
    expect: (r) => r.ok === true && r.presenceSites === 1,
    why: '判据钉形状不钉文案：found 是个表达式时这条判据没话可说，不许瞎报（M3：钉意图不钉实现字符串）',
  },
  {
    name: '一个 judgePresence 都扫不到 ⇒ 不绿（空转）',
    call: (g) => g.judgeCaptureGate({ source: 'const a = 1;\nconst b = 2;\n' }),
    expect: (r) => r.ok === false && r.presenceSites === 0 && /空转/.test(r.note),
    why: 'helper 改名或搬走时，扫描数到 0 会被读成"没有死闸门"——那是把尺子搬家当成修好了',
  },
  {
    name: '目标：没给 --serial',
    call: (g) => g.resolveTarget({ serialFlag: '', devicesText: 'emulator-5554   device product:a model:b\n' }),
    expect: (r) => r.ok === false,
    why: '不再兜底取第一台在线模拟器：改配置的与跑回归的可能不是同一台',
  },
  {
    name: '目标：串号端口与启动端口不一致',
    call: (g) => g.resolveTarget({ serialFlag: 'emulator-5556', devicesText: 'emulator-5554   device\nemulator-5556   device\n', port: '5554' }),
    expect: (r) => r.ok === false && r.problems.some((p) => p.includes('不一致')),
    why: 'launcher 按端口算串号、run-check 按参数取设备，两者必须说同一台',
  },
  {
    name: '目标：要求某 AVD 而设备自证另一个',
    call: (g) => g.resolveTarget({ serialFlag: 'emulator-5554', devicesText: 'emulator-5554   device\n', expectedAvd: 'PZ261A-API36', avdName: 'Other-AVD', registeredDedicated: ['PZ261A-API36'] }),
    expect: (r) => r.ok === false && r.dedicated === false,
    why: '设备自证的 AVD 名才是许可依据，命令行参数只是意图',
  },
  {
    name: '目标：三方对齐 ⇒ 专用机',
    call: (g) => g.resolveTarget({ serialFlag: 'emulator-5554', devicesText: 'emulator-5554   device product:a model:b\n', avdName: 'PZ261A-API36', registeredDedicated: ['PZ261A-API36'], qemu: '1' }),
    expect: (r) => r.ok === true && r.dedicated === true,
    why: '在线 + 自证 AVD + 登记簿三者一致才算专用测试机',
  },
  {
    name: '写盘前闸门：清场请求落在未登记的机',
    call: (g) => g.preflight({ target: g.resolveTarget({ serialFlag: 'emulator-5554', devicesText: 'emulator-5554   device\n', avdName: 'Other', registeredDedicated: ['PZ261A-API36'], qemu: '1' }), request: { mode: 'wipe' } }),
    expect: (r) => r.proceed === false && r.writesAllowed === false && r.reasons.length > 0,
    why: '不合格 ⇒ 零写入（config.ini、install、settings put 一条都不发）',
  },
  {
    name: '模型隔离：状态读不到',
    call: (g) => g.assertModelIsolation({ status: undefined, allowModel: false }),
    expect: (r) => r.safe === false && r.mode === 'stop',
    why: '"没读到"不等于"没开着"：按关着去跑就可能真的花用户的额度',
  },
  {
    name: '模型隔离：开着但没许可 ⇒ 停，且不动用户的开关',
    call: (g) => g.assertModelIsolation({ status: { ok: true, result: { enabled: true, ready: true, mode: 'studio', model: 'x' } }, allowModel: false }),
    expect: (r) => r.safe === false && r.mode === 'stop' && r.note.includes('不为了凑绿'),
    why: '翻开关/注销登录态是改用户的数据，比判据红严重',
  },
  {
    name: '模型隔离：引擎侧关着 ⇒ 规则路径可跑',
    call: (g) => g.assertModelIsolation({ status: { ok: true, result: { enabled: false, ready: false } }, allowModel: false }),
    expect: (r) => r.safe === true && r.mode === 'rule-only',
    why: '这一支才是"本轮零模型请求"的证据',
  },
  {
    name: '模型隔离：给了许可但引擎侧不具备',
    call: (g) => g.assertModelIsolation({ status: { ok: true, result: { enabled: false, ready: false } }, allowModel: true }),
    expect: (r) => r.safe === false && r.code === 'not-capable',
    why: '许可不等于能力：不能把"没配好"报成"真模型验过了"',
  },
  {
    name: '模型隔离：给了许可但选中不使用 AI 模型 ⇒ 记成确定性（不许按能力记成真模型）',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: true, ready: true, mode: 'studio', model: 'auto' } },
      allowModel: true,
      selected: { known: true, id: null },
    }),
    expect: (r) => r.safe === true && r.claim === 'deterministic' && r.code === 'selected-no-model',
    why: '2026-11-15 真机轮：Studio 就绪 + 给了许可，但 access.selected 缺席 = 默认不使用 AI 模型；闸按能力记真模型 ⇒ 对账停手',
  },
  {
    name: '模型隔离：选中项认不出（不在任何来源前缀里）⇒ 应用按不使用 AI 模型处理，闸也记确定性',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: true, ready: true, mode: 'studio', model: 'auto' } },
      allowModel: true,
      selected: { known: true, id: 'mystery' },
    }),
    expect: (r) => r.safe === true && r.claim === 'deterministic',
    why: '应用侧口径是"认不出就是没选"；闸若按能力记真模型，就是替产品猜了一条它不会走的路',
  },
  {
    name: '模型隔离：选中本机模型（local）且给了许可 ⇒ local-model（不按 deterministic 记账）',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: false, ready: true } },
      allowModel: true,
      selected: { known: true, id: 'local' },
    }),
    expect: (r) => r.safe === true && r.mode === 'local-model' && r.claim === 'local-model' && r.code === 'selected-local-model',
    why: '2026-12-04 真机：access.selected=local 是本机 Qwen3-1.7B，不是不使用 AI 模型；不耗外部额度但非确定性',
  },
  {
    name: '模型隔离：选中本机模型（local）但没许可 ⇒ 停',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: false, ready: true } },
      allowModel: false,
      selected: { known: true, id: 'local' },
    }),
    expect: (r) => r.safe === false && r.mode === 'stop' && r.code === 'on-without-permission',
    why: '本机模型也会产报告；没有模型许可就停，不把本机推理冒充不使用 AI 模型',
  },
  {
    name: '模型隔离：选中服务商 API（openai）且给了许可 ⇒ 按真实模型路径放行',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: false, ready: false } },
      allowModel: true,
      selected: { known: true, id: 'openai:custom' },
    }),
    expect: (r) => r.safe === true && r.mode === 'real' && r.claim === 'real-model' && r.code === 'selected-openai',
    why: 'OpenAI 兼容服务的就绪与鉴权由服务商配置决定，不能拿 Studio 的 enabled/ready 冒充它的能力闸',
  },
  {
    name: '模型隔离：选中服务商 API（openai）但没许可 ⇒ 停',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: false, ready: false } },
      allowModel: false,
      selected: { known: true, id: 'openai:custom' },
    }),
    expect: (r) => r.safe === false && r.mode === 'stop' && r.code === 'on-without-permission',
    why: '服务商 API 可能真的发请求；没有模型许可时不能因为 Studio 关着就放行',
  },
  {
    name: '模型隔离：选中 Studio 型号但后端没就绪 ⇒ 仍停（not-capable 一字未改）',
    call: (g) => g.assertModelIsolation({
      status: { ok: true, result: { enabled: true, ready: false } },
      allowModel: true,
      selected: { known: true, id: 'studio:auto' },
    }),
    expect: (r) => r.safe === false && r.code === 'not-capable',
    why: '新加的那一路只改"选中不使用 AI 模型"的记账；选中真模型时的能力与许可两闸一寸没放宽',
  },
  {
    name: '选中来源解析：键缺席 = 默认档（known 且 id 为 null，不是未知）',
    call: (g) => g.parseSelectedAccess('<map><string name="onboarding.completed">x</string></map>'),
    expect: (r) => r.known === true && r.id === null,
    why: '键缺席是应用自己的默认值（不使用 AI 模型），不等于"读不到"；把它读成未知会让每一轮都退回按能力判定',
  },
  {
    name: '选中来源解析：xml 读空 ⇒ known false（不猜默认档）',
    call: (g) => g.parseSelectedAccess(''),
    expect: (r) => r.known === false,
    why: '"文件没读到"与"没有这个键"是两件事：前者不许冒充后者的默认值',
  },
  {
    name: '选中来源解析：值原样返回（来源归类留给调用方）',
    call: (g) => g.parseSelectedAccess('<map><string name="access.selected">studio:auto</string></map>'),
    expect: (r) => r.known === true && r.id === 'studio:auto',
    why: '解析器只管从一个键里取出值；哪几种前缀算模型来源由闸一处判（C-036）',
  },
  {
    name: '选中来源解析：SharedPreferences 无键但 FilePrefsStore 有值 ⇒ 以落盘值为准',
    call: (g) => g.parseSelectedAccess('<map></map>', 'studio:auto'),
    expect: (r) => r.known === true && r.id === 'studio:auto',
    why: '2026-12-02 真机轮：应用把 access.selected 落在 files/agent/prefs，SharedPreferences 不再有该键；读源必须跟上，否则闸把 Studio 误报成不使用 AI 模型',
  },
  {
    name: '选中来源解析：FilePrefsStore 读不出（null）时回退 SharedPreferences',
    call: (g) => g.parseSelectedAccess('<map><string name="access.selected">studio:auto</string></map>', null),
    expect: (r) => r.known === true && r.id === 'studio:auto',
    why: '文件读不出不等于键缺席；旧存储仍要能在新读源缺席时兜底',
  },
  {
    name: '按钮定位：多卡同屏 ⇒ 认领夹具那一格里的那颗',
    call: (g) => g.bindCardButton({
      titleNodes: [{ text: '真机回归样本', y: 700 }, { text: '别的表', y: 1100 }],
      buttonNodes: [{ text: '交给智能体分析', y: 980 }, { text: '交给智能体分析', y: 1380 }],
      fixtureTitle: '真机回归样本',
    }),
    expect: (r) => r.ok === true && r.node.y === 980,
    why: '主按钮文案每份数据一模一样，只有卡归属能把"我验的是这份夹具"说清楚',
  },
  {
    name: '按钮定位：夹具标题重复',
    call: (g) => g.bindCardButton({ titleNodes: [{ text: '甲', y: 100 }, { text: '甲', y: 900 }], buttonNodes: [{ text: '交给智能体分析', y: 300 }, { text: '交给智能体分析', y: 1100 }], fixtureTitle: '甲' }),
    expect: (r) => r.ok === false && r.code === 'fixture-ambiguous',
    why: '同名两份就切不出唯一的卡，不猜',
  },
  {
    name: '按钮定位：夹具不在屏上',
    call: (g) => g.bindCardButton({ titleNodes: [{ text: '别的表', y: 700 }], buttonNodes: [{ text: '交给智能体分析', y: 980 }], fixtureTitle: '真机回归样本' }),
    expect: (r) => r.ok === false && r.code === 'fixture-absent',
    why: '滚过界了：宁可判据未跑，也不点别人家的卡冒充验过',
  },
  {
    name: '卡归属：编号在屏上唯一命中',
    call: (g) => g.selectFixtureCard([{ text: 'ds_000000000003', y: 410 }], { datasetId: 'ds_000000000003' }),
    expect: (r) => r.ok === true && r.code === 'unique',
    why: '标题是文案、编号是内容寻址：认领到编号才算认领到本轮那份数据',
  },
  {
    name: '卡归属：屏上找不到那个编号',
    call: (g) => g.selectFixtureCard([{ text: 'ds_000000000001', y: 410 }], { datasetId: 'ds_000000000009' }),
    expect: (r) => r.ok === false && r.code === 'absent',
    why: '夹具没渲染出来（滚过界/导入没成功）：不点，让调用方按未跑记账',
  },
  {
    name: '卡归属：编号命中两颗卡',
    call: (g) => g.selectFixtureCard([{ text: 'ds_000000000003', y: 410 }, { text: 'ds_000000000003', y: 900 }], { datasetId: 'ds_000000000003' }),
    expect: (r) => r.ok === false && r.code === 'ambiguous',
    why: '同一份数据渲染出两颗卡就是界面异常，猜一颗等于没验',
  },
  {
    name: '卡归属：没给身份（导入失败的空编号）',
    call: (g) => g.selectFixtureCard([{ text: 'ds_000000000003', y: 410 }], { datasetId: '' }),
    expect: (r) => r.ok === false && r.code === 'no-identity',
    why: '编号为空时"点第一颗"必然落到别人的卡上：直接拒',
  },
  {
    name: '归档安全：历史条数读不出也不拦（无上限）',
    call: (g) => g.stateSafety({ willArchive: true, historyCount: null, canRestoreAppState: false }),
    expect: (r) => r.canRunArtifactProducingChecks === true && r.note.includes('不设硬上限'),
    why: '报告历史不自动淘汰；条数读不出不再是产出报告的阻塞',
  },
  {
    name: '归档安全：已满 20 仍可产出（只提醒）',
    call: (g) => g.stateSafety({ willArchive: true, historyCount: 20, canRestoreAppState: false }),
    expect: (r) => r.canRunArtifactProducingChecks === true && r.notCovered.length === 0,
    why: '20 份是提醒阈值不是硬上限；不备份 prefs 也不会挤掉旧条目',
  },
  {
    name: '归档安全：还有余量',
    call: (g) => g.stateSafety({ willArchive: true, historyCount: 3, canRestoreAppState: false }),
    expect: (r) => r.canRunArtifactProducingChecks === true,
    why: '不设上限，产报告安全',
  },
  {
    name: '历史条数：正常落盘形状数得出条数',
    call: (g) => g.parseHistoryCount('<map><string name="report.history">DIH1&#10;a&#10;b&#10;c</string></map>'),
    expect: (r) => r.known === true && r.count === 3,
    why: '真实换行被 XML 转义成 &#10;，正文里的换行早被 TextCodec 转成两字 \\n，不会冒充记录分隔符',
  },
  {
    name: '历史条数：键不在场 ⇒ 0 条',
    call: (g) => g.parseHistoryCount('<map><string name="role.memory">x</string></map>'),
    expect: (r) => r.known === true && r.count === 0,
    why: '没有这个键才是真的没存过报告',
  },
  {
    name: '历史条数：换行没转义 ⇒ 未知',
    call: (g) => g.parseHistoryCount('<map><string name="report.history">DIH1\na</string></map>'),
    expect: (r) => r.known === false,
    why: '落盘形状和预期不符时不猜条数（猜少了就会去做挤掉用户历史的事）',
  },
  {
    name: '最新归档：正文中段续写推理 ⇒ 纯净度判红',
    call: (g) => g.judgeArchivedReportPurity(g.parseLatestArchivedReport('<map><string name="report.history">DIH1&#10;id&#9;1&#9;标题&#9;由谁生成&#9;#### 运营建议\\n\\n然后，用户可能在此处被截断。&#9;## 过程与调试信息\\n\\n原始稿</string></map>')),
    expect: (r) => r.ok === false && r.state === 'failed' && /过程性续写标记/.test(r.note),
    why: '预览层读到同一份不代表那份干净；正文里混入续写推理必须是产品红',
  },
  {
    name: '最新归档：干净正文且辅助信息单列 ⇒ 纯净度判绿',
    call: (g) => g.judgeArchivedReportPurity(g.parseLatestArchivedReport('<map><string name="report.history">DIH1&#10;id&#9;1&#9;标题&#9;由谁生成&#9;## 结论\\n\\n销售额为 4450。&#9;## 过程与调试信息\\n\\n原始稿</string></map>')),
    expect: (r) => r.ok === true && r.state === 'passed' && /辅助信息 \d+ 字/.test(r.note),
    why: '正文干净才通过；辅助信息可以单独保留，不能因非空误判',
  },
  {
    name: '最新归档：DIH2 仍按同一正文/辅助字段读取',
    call: (g) => g.parseLatestArchivedReport('<map><string name="report.history">DIH2&#10;id&#9;1&#9;标题&#9;由谁生成&#9;## 结论\\n\\n正文。&#9;## 过程与调试信息\\n\\n辅助&#9;ds_1&#9;2026-12-18T00:00:00Z</string></map>'),
    expect: (r) => r.known === true && r.markdown === '## 结论\n\n正文。' && r.auxiliary === '## 过程与调试信息\n\n辅助',
    why: 'ReportArchive 现行表头是 DIH2；旧尺子只认 DIH1 会把纯净度判据整格变成未跑',
  },
  {
    name: '最新归档：坏形 ⇒ 未跑而不是通过',
    call: (g) => g.judgeArchivedReportPurity(g.parseLatestArchivedReport('<map><string name="report.history">DIH1&#10;id&#9;1</string></map>')),
    expect: (r) => r.ok === false && r.state === 'invalid' && r.cause === 'no-basis',
    why: '归档读不出是"没有可比基准"，不能折成通过或产品红',
  },
  {
    name: '分文件归档：dih-file/1 正文与辅助/ID 按字段读回',
    call: (g) => g.parseArchivedReportJson(JSON.stringify({
      schema: 'dih-file/1', id: 'stragent-in-process|ds_1|t|1', savedAt: 7, title: '报告', subtitle: '规则',
      markdown: '## 结论\n\n正文。', auxiliary: '- 由谁生成：不使用 AI 模型（固定规则）', datasetId: 'ds_1', generatedAt: 'g',
    })),
    expect: (r) => r.known === true && r.id === 'stragent-in-process|ds_1|t|1' && r.markdown === '## 结论\n\n正文。'
      && r.auxiliary === '- 由谁生成：不使用 AI 模型（固定规则）' && r.markdownChars === 10,
    why: 'S-1 起归档是 files/reports/*.json：D-174 与 D-162 都读这条形状，字段名对不上会把整格变未跑',
  },
  {
    name: '分文件归档：正文含过程性续写 ⇒ 纯净度判红',
    call: (g) => g.judgeArchivedReportPurity(g.parseArchivedReportJson(JSON.stringify({
      schema: 'dih-file/1', id: 'id1', savedAt: 1, title: 't', subtitle: '', markdown: '然后，用户可能在此处被截断。', auxiliary: '',
    }))),
    expect: (r) => r.ok === false && r.state === 'failed' && /过程性续写标记/.test(r.note),
    why: '分文件存储不能成为绕过纯净度判据的新路',
  },
  {
    name: '分文件归档：schema 不符/非 JSON ⇒ 未跑且说原因',
    call: (g) => [g.parseArchivedReportJson('{不是 JSON'), g.parseArchivedReportJson(JSON.stringify({ schema: 'dih/0', id: 'x', markdown: '正文' }))],
    expect: (rs) => rs.every((r) => r.known === false && /读不出/.test(r.note)),
    why: '坏件与旧格式都不能冒充可核对归档，也不许崩在 JSON.parse',
  },
  {
    name: '备份：字节数对不上 ⇒ 备份不可信',
    call: (g) => g.verifyBackup({ originalBytes: 100, backupBytes: 99 }),
    expect: (r) => r.ok === false && r.stage === 'backup',
    why: '"命令返回 0"不等于备份成了：还原时才发现是残档就晚了',
  },
  /* EX-11 第 4 步：清场三项的"各自成像"。每一对都是同一句话的两种错法——
   * 把没观察到折成通过（假绿），或把没观察到折成缺陷（假红）；两种都不许。
   * 重启那一半（四项证据的 9 条固定输入）随引擎退役整段摘掉（2026-11-15，T-ENGINE-PURE-ORPHAN-1）。 */
  {
    name: '清场：没有许可时三项一律 invalid（什么都没删 ≠ 归属成立）',
    call: (g) => g.judgeCleanupScope({ plan: { mode: 'refused', ids: [], why: '用户手机不清场' }, beforeIds: ['ds_old'], accepted: [] }),
    expect: (r) => r.code === 'unproven' && r.items.every((i) => i.state === 'invalid'),
    why: 'trivially true 不是被验的那件事：这一场根本没发生',
  },
  {
    name: '清场：没按下确认却少了一份 ⇒ 确认闸没拦住',
    call: (g) => g.judgeCleanupScope(CLEANUP_OK({ probe: { attempted: true, rejected: false, reason: 'ok:true' } })),
    expect: (r) => itemOf(r, 'protocol').state === 'failed',
    why: '界面那句点名代价的确认在场，实际不按下也能删——这是产品缺陷',
  },
  {
    name: '清场：那次"不按下确认"的对照没做 ⇒ invalid',
    call: (g) => g.judgeCleanupScope(CLEANUP_OK({ probe: undefined })),
    expect: (r) => itemOf(r, 'protocol').state === 'invalid',
    why: '"删除受确认闸约束"从没被观察过，不能拿文档当证据',
  },
  {
    name: '清场：确认闸对照没给出明确的"挡住 / 没挡住" ⇒ invalid',
    call: (g) => g.judgeCleanupScope(CLEANUP_OK({ probe: { attempted: true, rejected: undefined, reason: 'fetch failed' } })),
    expect: (r) => itemOf(r, 'protocol').state === 'invalid',
    why: '把一次"没读到 / 没走到"记成"挡住了"，等于替产品证明闸门是好的',
  },
  {
    name: '清场：说挡住了却少了一份 ⇒ failed（挡住与不动作没同时成立）',
    call: (g) => g.judgeCleanupScope(CLEANUP_OK({ probe: { attempted: true, rejected: true, reason: 'x', inventoryUnchanged: false } })),
    expect: (r) => itemOf(r, 'protocol').state === 'failed',
    why: '嘴上说挡住、手上删了：确认闸只是文案',
  },
  {
    name: '清场：删掉了导入前就存在的编号 ⇒ 归属越界',
    call: (g) => g.judgeCleanupScope(CLEANUP_OK({ accepted: ['ds_old'] })),
    expect: (r) => itemOf(r, 'ownership').state === 'failed',
    why: '本轮没造过它，也没有全量许可：那是用户的数据',
  },
  {
    name: '清场：全量模式靠三重许可记账',
    call: (g) => g.judgeCleanupScope(CLEANUP_OK({ plan: { mode: 'wipe', ids: ['ds_old', 'ds_new'], why: '专用模拟器 + --allow-wipe' } })),
    expect: (r) => itemOf(r, 'ownership').state === 'passed' && itemOf(r, 'ownership').note.includes('许可'),
    why: 'wipe 与 owned 是两个不同的许可来源，红的时候要说清靠的是哪一个',
  },
  {
    name: '清场：删后没重读到清单 ⇒ "无法确认"而不是"没删干净"',
    call: (g) => g.judgeCleanupScope(CLEANUP_OK({ verdict: { verified: false, ok: false, code: 'unverified', note: '转发口断了' } })),
    expect: (r) => itemOf(r, 'recheck').state === 'invalid',
    why: '两种写在汇总上是不同的结论：一种要修脚本，一种要修产品',
  },
  /* EX-11 第 6 步：界面读数的三态与几何口径。
   * 用例的期望值全部写在**判据之外**（这把尺子不属于 device-guard），
   * 每条都带一句"为什么非要这样期望"，红的时候能直接读懂是哪一类缺陷复活了。 */
  {
    name: '在屏上：节点采到了就是采到了（哪怕本轮别处冻结过）',
    call: (g) => g.judgePresence({ found: true, captureFailed: true, note: '按钮在屏上' }),
    expect: (r) => r.state === 'passed' && r.ok === true,
    why: '采到证据那一侧不受采集失效影响，否则冻结一次就把已有的绿也抹掉',
  },
  {
    name: '采不到 + 本轮采集失效 ⇒ invalid（不许写成产品红）',
    call: (g) => g.judgePresence({ found: false, captureFailed: true, note: '滑遍 24 次没看到' }),
    expect: (r) => r.state === 'invalid' && r.ok === false,
    why: '屏在变、树不变时"没采到"不等于"界面上没有"（D5-T-075）；但也不许反过来顺路放行',
  },
  {
    name: '采不到 + 采得到树 ⇒ failed，并把取证文字原样带走',
    call: (g) => g.judgePresence({ found: false, captureFailed: false, note: '滑遍 24 次没看到' }),
    expect: (r) => r.state === 'failed' && r.ok === false && r.note === '滑遍 24 次没看到',
    why: '这才是产品侧的红；红的时候必须说清扫了多少步，不能只留一句"没找到"',
  },
  {
    name: '采集失效那一支也要带取证文字（不许糊成通用一句）',
    call: (g) => g.judgePresence({ found: false, captureFailed: true, note: '不该用', staleNote: '冻结 12 帧' }),
    expect: (r) => r.state === 'invalid' && r.note === '冻结 12 帧',
    why: '读日志的人要一眼看出这轮为什么没结论；换成通用一句就把现场数字丢了',
  },
  {
    name: '长清单：三项分散在三帧里也算覆盖（并集，不要求同帧）',
    call: (g) => g.coverList({ required: ['甲', '乙', '丙'], observed: ['甲', '乙', '丙'], frames: 3 }),
    expect: (r) => r.state === 'passed' && r.ok === true,
    why: '真机一帧装不下整张卡（模拟器装得下）——要求同帧共现就是把设备几何写成产品缺陷',
  },
  {
    name: '长清单：扫完仍缺一项 ⇒ failed 并点名缺哪项',
    call: (g) => g.coverList({ required: ['甲', '乙', '丙'], observed: ['甲', '乙'], frames: 4 }),
    expect: (r) => r.state === 'failed' && r.missing.length === 1 && r.missing[0] === '丙',
    why: '"没说全"要指出说的是哪一项，否则下一轮无从核对是否修好',
  },
  {
    name: '长清单：缺项 + 本轮采集失效 ⇒ invalid（采不到 ≠ 没写）',
    call: (g) => g.coverList({ required: ['甲', '乙', '丙'], observed: ['甲'], captureFailed: true, frames: 6 }),
    expect: (r) => r.state === 'invalid' && r.ok === false,
    why: '与单条判据同一口径：工具的岔子不进缺陷数，也不进通过数',
  },
  {
    name: '长清单：不许拿坐标当覆盖（只看文本露没露面）',
    call: (g) => g.coverList({ required: ['甲'], observed: [], frames: 2 }),
    expect: (r) => r.state === 'failed' && r.missing[0] === '甲',
    why: 'observed 只由"哪一帧里出现过这个词"填；帧里没这个词，任何几何都补不上这一项',
  },
  {
    name: '同帧比序：同一帧里上下关系成立才算数',
    call: (g) => g.sameFramePair({ y: 300, frame: 7 }, { y: 800, frame: 7 }),
    expect: (r) => r.comparable === true && r.above === true,
    why: '这是"要点在正文之前"这类真实同屏关系的唯一合法形态',
  },
  {
    name: '不同帧的 y 不许拼几何',
    call: (g) => g.sameFramePair({ y: 300, frame: 7 }, { y: 800, frame: 8 }),
    expect: (r) => r.comparable === false,
    why: '两帧之间页面滚过：上一帧的 300 与下一帧的 800 说的不是同一个位置',
  },
  {
    name: '来源不明的节点（合并串里解析出来的）也不许比',
    call: (g) => g.sameFramePair({ y: 300, frame: 0 }, { y: 800, frame: 0 }),
    expect: (r) => r.comparable === false,
    why: '把两帧字符串拼起来再取节点，frame 号一律为 0——这种"看着像同一帧"最骗人',
  },
  {
    name: '缺一侧节点时无从比序（不猜上下）',
    call: (g) => g.sameFramePair(null, { y: 800, frame: 3 }),
    expect: (r) => r.comparable === false && r.above === null,
    why: '另一侧根本没采到，比出来的序是编的',
  },
  /* EX-12 第 6 步：APK 来源五态的处置。这张表住在探针这边而不是 device-guard 那边——
   * 量别人的尺子不能是被量的那把（D3-D-045）。它的价值在"不许默认放行"那一格：
   * 状态词以后加了新值而这张表没跟上，最坏的下场是新态被当成"没事发生"把整轮跑完。 */
  ...FP_VERDICTS.map((state) => ({
    name: `来源态 ${state} 的处置`,
    call: (g) => g.sourceDisposition(state),
    expect: (r) => {
      const w = DISPOSITION_WANT[state]
      return w.judged === r.judged && w.skipped === r.skipped && w.ok === r.ok && w.stop === r.stop && r.unknown === false
    },
    why: `${state} ⇒ ${DISPOSITION_WANT[state].judged
      ? (DISPOSITION_WANT[state].stop ? '判红并停下本轮' : '判绿放行')
      : '按未跑入账（既不判红也不放绿）'}`,
  })),
  {
    name: '处置表没见过的新状态一律不许默认放行',
    call: (g) => g.sourceDisposition('future-state'),
    expect: (r) => r.unknown === true && r.judged === false && r.skipped === false
      && r.ok === false && r.stop === false && /没见过的来源态/.test(r.why),
    why: '状态词加了值而处置表没跟上时，这一格必须让调用方当场停手而不是"照常跑完"',
  },
  /* 真机准入（EX-15 前置加固，2026-11-01）：序列号必须配设备自证型号，四种"不通过"各说各的话。 */
  {
    name: '真机准入：名单里没这一格',
    call: (g) => g.realDeviceAdmission({ serial: 'OTHERPHONE', listed: null, attestedModel: 'PZ261A' }),
    expect: (r) => r.proceed === false && r.code === 'unlisted',
    why: '换机器就是换机器 ⇒ 去问用户；型号对得上也不算（型号人人一样，序列号才指"那一台"）',
  },
  {
    name: '真机准入：名单这一格忘了钉期望型号',
    call: (g) => g.realDeviceAdmission({ serial: 'X', listed: { note: '某台' }, attestedModel: 'PZ261A' }),
    expect: (r) => r.proceed === false && r.code === 'model-unpinned',
    why: '只认序列号等于不认身份——`YOUR_DEVICE_HOST:5555` 是网络地址，谁占着它谁就"在名单里"了',
  },
  {
    name: '真机准入：设备自证读不到（没给 / 只有空白 两档）',
    call: (g) => [
      g.realDeviceAdmission({ serial: 'X', listed: { model: 'PZ261A' } }),
      g.realDeviceAdmission({ serial: 'X', listed: { model: 'PZ261A' }, attestedModel: '   ' }),
    ],
    expect: (rs) => rs.length === 2 && rs.every((r) => r.proceed === false && r.code === 'model-unreadable'),
    why: '读不到是"没观察到"，既不能算通过也不能算"另一台"（与"读不到 ≠ 空清单"同一条尺子）',
  },
  {
    name: '真机准入：自证型号与名单不符',
    call: (g) => g.realDeviceAdmission({
      serial: 'YOUR_DEVICE_SERIAL', listed: { model: 'PZ261A' }, attestedModel: 'bd10square',
    }),
    expect: (r) => r.proceed === false && r.code === 'model-mismatch',
    why: '序列号在名单里也不算：这是另一台机器，或者有人把序列号改成了名单里那串',
  },
  {
    name: '真机准入：两件都对上才放行，且放行要留一行说得清对上了什么',
    call: (g) => g.realDeviceAdmission({
      serial: 'YOUR_DEVICE_SERIAL', listed: { model: 'PZ261A' }, attestedModel: 'PZ261A',
    }),
    expect: (r) => r.proceed === true && r.code === 'granted' && r.note.includes('PZ261A'),
    why: '这一行会进真机那轮的日志头——一轮真机读数的可追溯性系在它身上',
  },
  /* 「自证接入」回执（批 M-6 第三段立，2026-11-01 真机第一轮重写）：两种合法形状 + 三种坏形状。 */
  {
    name: '自证回执：不使用 AI 模型那一档（三档全在"没试"、零结论词）',
    call: (g) => g.judgeVerifyReceipt({ labels: 2, ruleChannel: true, skippedRows: 3, verdictRows: 0 }),
    expect: (r) => r.ok === true && r.rows === 3,
    why: '模拟器那一路的形状：没有模型通道 ⇒ 一个候选都不试',
  },
  {
    name: '自证回执：真通道那一档（逐候选真试了，落选 2 + 结论 1）',
    call: (g) => g.judgeVerifyReceipt({ labels: 2, ruleChannel: false, skippedRows: 2, verdictRows: 1 }),
    expect: (r) => r.ok === true && r.rows === 3,
    why: '真机第一轮的形状——**这一条就是那次假红的反例**：有真通道时段位可以真试，'
      + '「没过：model_unavailable」是唯一诚实的说法，无条件禁结论词就是把正确读数判成红',
  },
  {
    name: '自证回执：没有模型通道却出现结论词',
    call: (g) => g.judgeVerifyReceipt({ labels: 2, ruleChannel: true, skippedRows: 2, verdictRows: 1 }),
    expect: (r) => r.ok === false && /改写成了结论/.test(r.why),
    why: '"没试"被界面改写成了"没过"：用户会去查一个不存在的服务商故障（C-040）',
  },
  {
    name: '自证回执：三档静默少了一档',
    call: (g) => g.judgeVerifyReceipt({ labels: 2, ruleChannel: true, skippedRows: 2, verdictRows: 0 }),
    expect: (r) => r.ok === false && /三档只摊开 2 行/.test(r.why),
    why: '某一档既没试、也没说为什么没试——这一层存在的理由就是不让它静默',
  },
  {
    name: '自证回执：通道与目录那两行没齐',
    call: (g) => g.judgeVerifyReceipt({ labels: 1, ruleChannel: true, skippedRows: 3, verdictRows: 0 }),
    expect: (r) => r.ok === false && /两行没齐/.test(r.why),
    why: '回执只摊出一行 = 引擎答了但界面没画全（或点了没反应）',
  },
  /* 批 X · 真机清场（T-REALWIPE-1）：五件缺一件就不许删，且"读不到"永远不写成"没有"。
   * 这 12 条是**离线**跑的——CI 上没有设备，更没有用户的手机；住在脚本行文里的话，
   * 这些分支就只会在真机上第一次被执行（那是拿用户的机器当第一次）。 */
  {
    name: '真机清场：五件齐才放行，且放行话里要说得清是哪台哪个型号',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'YOUR_DEVICE_SERIAL', model: 'PZ261A', isEmulator: false },
      entry: { serial: 'YOUR_DEVICE_SERIAL', model: 'PZ261A', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-30T00:00:00Z', scope: ['datasets'] },
      now: Date.parse('2026-11-02T00:00:00Z'), requestedScope: ['datasets'], backup: { complete: true, note: '3 份齐' },
    }),
    expect: (r) => r.proceed === true && r.code === 'admitted' && r.note.includes('PZ261A'),
    why: '这一行会进真机那轮的日志头：一轮"删过用户数据"的可追溯性全系在它身上',
  },
  {
    name: '真机清场：拿真机的许可去清模拟器（两份许可互借）',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'emulator-5554', model: 'PZ261A', isEmulator: true, qemu: '1', dedicated: true },
      entry: { serial: 'emulator-5554', model: 'PZ261A', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-30T00:00:00Z', scope: ['datasets'] },
      now: Date.parse('2026-11-02T00:00:00Z'), requestedScope: ['datasets'], backup: { complete: true },
    }),
    expect: (r) => r.proceed === false && /不许互借/.test(r.reasons.join('')),
    why: '一次授权当两次花：专用 AVD 那条路有它自己的登记簿与判据，不该被真机许可顶掉',
  },
  {
    name: '真机清场：许可表里没有这一格',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'OTHERPHONE', model: 'PZ261A', isEmulator: false },
      entry: undefined, now: Date.parse('2026-11-02T00:00:00Z'), requestedScope: ['datasets'], backup: { complete: true },
    }),
    expect: (r) => r.proceed === false && /不是"任意串号都收"/.test(r.reasons.join('')),
    why: '换机器就是换机器 ⇒ 回去问用户，而不是"型号一样就算"',
  },
  {
    name: '真机清场：设备自证的型号与许可那一格对不上',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'YOUR_DEVICE_SERIAL', model: 'bd10square', isEmulator: false },
      entry: { serial: 'YOUR_DEVICE_SERIAL', model: 'PZ261A', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-30T00:00:00Z', scope: ['datasets'] },
      now: Date.parse('2026-11-02T00:00:00Z'), requestedScope: ['datasets'], backup: { complete: true },
    }),
    expect: (r) => r.proceed === false && /型号自证对不上/.test(r.reasons.join('')),
    why: '串号是命令行上自己声明的，型号是机器报的——只核串号等于让声明决定删谁的库',
  },
  {
    name: '真机清场：许可没有到期时刻（永不过期＝常备许可）',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'S1', model: 'M1', isEmulator: false },
      entry: { serial: 'S1', model: 'M1', grantedAt: '2026-11-01T00:00:00Z', scope: ['datasets'] },
      now: Date.parse('2027-01-01T00:00:00Z'), requestedScope: ['datasets'], backup: { complete: true },
    }),
    expect: (r) => r.proceed === false && /永不过期的许可/.test(r.reasons.join('')),
    why: '用户原话是"这一轮允许"；一张没有失效时间的许可，下一次批 X 会替上一次的授权做主',
  },
  {
    name: '真机清场：许可已过期',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'S1', model: 'M1', isEmulator: false },
      entry: { serial: 'S1', model: 'M1', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-02T00:00:00Z', scope: ['datasets'] },
      now: Date.parse('2026-11-03T00:00:00Z'), requestedScope: ['datasets'], backup: { complete: true },
    }),
    expect: (r) => r.proceed === false && /已于/.test(r.reasons.join('')),
    why: '过期时刻与本轮时刻都要印在拒绝话里，否则下一轮看不出差在哪',
  },
  {
    name: '真机清场：本轮要动的范围超出许可 ⇒ 整单拒掉（不"只删覆盖得到的那部分"）',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'S1', model: 'M1', isEmulator: false },
      entry: { serial: 'S1', model: 'M1', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-30T00:00:00Z', scope: ['datasets'] },
      now: Date.parse('2026-11-02T00:00:00Z'), requestedScope: ['datasets', 'prefs'], backup: { complete: true },
    }),
    expect: (r) => r.proceed === false && /整单拒掉/.test(r.reasons.join('')),
    why: '把一次看得见的越界拆成若干次看不见的越界，是最容易长出来的那种半改',
  },
  {
    name: '真机清场：许可全对而备份没齐 ⇒ 仍然不许删',
    call: (g) => g.realWipeAdmission({
      target: { ok: true, serial: 'S1', model: 'M1', isEmulator: false },
      entry: { serial: 'S1', model: 'M1', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-30T00:00:00Z', scope: ['datasets'] },
      now: Date.parse('2026-11-02T00:00:00Z'), requestedScope: ['datasets'], backup: { complete: false, note: '1 份没取到' },
    }),
    expect: (r) => r.proceed === false && /备份没齐/.test(r.reasons.join('')),
    why: '许可回答"能不能删"，备份回答"删完还得回来"——两件事各自成闸，少一件就停',
  },
  {
    name: '备份：设备侧清单读不到 ⇒ 等于没备份（不写成"本机没有"）',
    call: (g) => g.judgeBackupReceipt({ listed: undefined }),
    expect: (r) => r.complete === false && r.code === 'unlisted' && /等于没备份/.test(r.note),
    why: '读不到与没有是两件事；把前者当成后者，清场就成了一次"没有备份也照样删"',
  },
  {
    name: '备份：本机本来一份都没有 ⇒ 备份这一格没有对象，而不是"成功备份 0 份"',
    call: (g) => g.judgeBackupReceipt({ listed: [] }),
    expect: (r) => r.complete === true && r.code === 'empty' && /没有对象/.test(r.note),
    why: '把缺席印成成就是本仓反复立案的那族（C-040 / M3-C-079），空集尤其容易犯',
  },
  {
    name: '备份：少取一份就整单不齐（不是"其余的照删"）',
    call: (g) => g.judgeBackupReceipt({
      listed: ['a', 'b'], fetched: ['a'], deviceHashes: [['a', '1'], ['b', '2']], hostHashes: [['a', '1']],
    }),
    expect: (r) => r.complete === false && r.missing.join() === 'b',
    why: '一份没落到宿主磁盘上，删掉的那一份就再也回不来',
  },
  {
    name: '备份：取到了但哈希不是同一枚（传输被加工过）',
    call: (g) => g.judgeBackupReceipt({
      listed: ['a'], fetched: ['a'], deviceHashes: [['a', '1']], hostHashes: [['a', '9']],
    }),
    expect: (r) => r.complete === false && r.hashMismatch.length === 1,
    why: 'D5-T-216 那一族：`adb shell cat` 被 tty 加过 CR，两份"看起来都在"的文件其实不是同一份',
  },
  {
    name: '还原：长度相同而字节不同 ⇒ 红，并且点名"只比长度的尺子会放行"',
    call: (g) => g.judgeRestoreByteEqual({
      backup: [{ path: 'a', sha256: 'x', bytes: 10 }], restored: [{ path: 'a', sha256: 'y', bytes: 10 }],
    }),
    expect: (r) => r.ok === false && r.lengthOnly.join() === 'a' && /长度相同/.test(r.note),
    why: 'D-121 立的正是"逐字节，不只看长度"；改一个字段不改长度那种还原，长度尺子永远绿',
  },
  {
    name: '还原：读不回设备侧实况 ⇒ gap（无法确认），不许写成"没还原"',
    call: (g) => g.judgeRestoreByteEqual({ backup: [{ path: 'a', sha256: 'x', bytes: 1 }], restored: undefined }),
    expect: (r) => r.state === 'gap' && r.ok === false && /不等于"没还原"/.test(r.note),
    why: '工具的岔子判成产品缺陷（D5-T-064 那一族）：还原可能真做了，只是这一轮没看见',
  },
  {
    name: '还原：单个文件读取失败 ⇒ gap，空哈希不再冒充字节不同',
    call: (g) => g.judgeRestoreByteEqual({ backup: [{ path: 'a', sha256: 'x', bytes: 1 }], restored: [{ path: 'a', readable: false, sha256: '', bytes: undefined }] }),
    expect: (r) => r.state === 'gap' && r.unreadable.join() === 'a' && r.byteDiff.length === 0,
    why: 'sha256sum/ls 失败是"没读到"，不是"读到了但字节不同"；调用点的 gap 分支必须真的可达',
  },
  {
    name: '还原：文件可读但哈希缺一边 ⇒ invalid（逐字节没核对上）',
    call: (g) => g.judgeRestoreByteEqual({ backup: [{ path: 'a', sha256: 'x', bytes: 1 }], restored: [{ path: 'a', readable: true, sha256: '', bytes: 1 }] }),
    expect: (r) => r.state === 'invalid' && r.unreadable.length === 0 && r.byteDiff.length === 1,
    why: '可读不等于核对通过：哈希缺失仍须保留原来的失败档，不能把 gap 扩大成"什么都算没还原"',
  },
  {
    name: '还原：逐字节相同才 ok',
    call: (g) => g.judgeRestoreByteEqual({
      backup: [{ path: 'a', sha256: 'x', bytes: 10 }], restored: [{ path: 'a', sha256: 'x', bytes: 10 }],
    }),
    expect: (r) => r.ok === true && r.state === 'ok' && /sha256/.test(r.note),
    why: '这一句是"回到原样"唯一说得出口的凭据',
  },
  /* 批 AA-2（真机第五轮实抓）：同一台机器在表里可以有多格——上一轮那条按规矩留成已过期记录，
   * 这一轮又是一格。`find()` 取第一条 ⇒ 拿到过期那格 ⇒ 本轮明明有效却被拒。 */
  {
    name: '许可挑选：同机两格，过期那条不许挡住本轮那条',
    call: (g) => g.pickWipeAllowance({
      serial: 'S1', model: 'M1', now: Date.parse('2026-11-02T06:00:00Z'),
      entries: [
        { serial: 'S1', model: 'M1', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-02T00:00:00Z', scope: ['datasets'] },
        { serial: 'S1', model: 'M1', grantedAt: '2026-11-02T05:00:00Z', expiresAt: '2026-11-02T08:00:00Z', scope: ['datasets', 'prefs'] },
      ],
    }),
    expect: (r) => r.entry?.expiresAt === '2026-11-02T08:00:00Z' && /已于 2026-11-02T00:00:00\.000Z 过期/.test(r.skipped.join('')),
    why: '本轮真机第五轮就是栽在取第一条：备份做完了、哈希对上了，闸却引用昨天那条说"已过期"（第一版把期望写成"跳到"，是**期望自己错**，红件留号 w7-probe-device-guard-2.txt）',
  },
  {
    name: '许可挑选：多条同时有效时取 grantedAt 最新那格，并说明其余仍在表里',
    call: (g) => g.pickWipeAllowance({
      serial: 'S1', model: 'M1', now: Date.parse('2026-11-02T06:00:00Z'),
      entries: [
        { serial: 'S1', model: 'M1', grantedAt: '2026-11-02T04:00:00Z', expiresAt: '2026-11-02T09:00:00Z', scope: ['datasets'] },
        { serial: 'S1', model: 'M1', grantedAt: '2026-11-02T05:30:00Z', expiresAt: '2026-11-02T07:00:00Z', scope: ['prefs'] },
      ],
    }),
    expect: (r) => r.code === 'multiple-valid' && r.entry.grantedAt === '2026-11-02T05:30:00Z',
    why: '"多条都有效"本身要报出来——一张表里同时有两格授权是异常状态，不该静默挑一条',
  },
  {
    name: '许可挑选：全部过期 ⇒ 逐条交出被跳过的原因（不是只说"过期"）',
    call: (g) => g.pickWipeAllowance({
      serial: 'S1', model: 'M1', now: Date.parse('2026-12-01T00:00:00Z'),
      entries: [
        { serial: 'S1', model: 'M1', grantedAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-02T00:00:00Z', scope: ['datasets'] },
        { serial: 'S1', model: 'M1', grantedAt: '2026-11-05T00:00:00Z', expiresAt: '2026-11-06T00:00:00Z', scope: ['prefs'] },
      ],
    }),
    expect: (r) => r.entry === null && r.code === 'no-valid-entry' && r.skipped.length === 2,
    why: '下一轮要看得出差在哪一刻：一条过期、一条还没生效，混成一句"没许可"就没法追',
  },
  {
    name: '许可挑选：型号自证与那一格不符 ⇒ 不挑它（串号相同也不算同一台）',
    call: (g) => g.pickWipeAllowance({
      serial: 'S1', model: 'OTHER', now: Date.parse('2026-11-02T06:00:00Z'),
      entries: [{ serial: 'S1', model: 'M1', grantedAt: '2026-11-02T05:00:00Z', expiresAt: '2026-11-02T08:00:00Z', scope: ['datasets'] }],
    }),
    expect: (r) => r.entry === null && /型号写 M1/.test(r.skipped.join('')),
    why: '串号能被声明，型号是机器自证的——挑凭据也要核自证那一枚',
  },
  {
    name: '许可挑选：表读不出与表里没有分开报',
    call: (g) => `${g.pickWipeAllowance({ entries: undefined }).code}/${g.pickWipeAllowance({ entries: [], serial: 'S1' }).code}`,
    expect: (r) => r === 'no-table/unlisted',
    why: '"读不到"与"没有这一格"是两件事（C-023 同口径）',
  },
  /* 批 AB（真机第六轮）：全黑截图与轮中息屏。 */
  {
    name: '截图：全黑帧不算证据（实测形状 0.00% / 0.0）',
    call: (g) => g.judgeScreenshotProof({ bytes: 260285, brightRatio: 0, meanLuma: 0 }),
    expect: (r) => r.ok === false && r.code === 'blank-frame' && /全黑帧/.test(r.note),
    why: '那一轮这张 1200×2670 的黑图在"字节数 > 5000"下打了 ✓：一张没有内容的画面不能当"用户看得到"',
  },
  {
    name: '截图：深色界面（亮像素 3%）不许被误判成黑帧',
    call: (g) => g.judgeScreenshotProof({ bytes: 300000, brightRatio: 0.03, meanLuma: 22 }),
    expect: (r) => r.ok === true && r.code === 'has-content',
    why: '阈值若只看平均亮度，深色主题 + 亮字的正常一屏会被自己判死',
  },
  {
    /* 批 AC 现量：把第八轮那七张留证截图逐张解出来测——`home 2.30%/3.3`、`abilities 2.31%/3.2`、
     * `datasets 2.14%/3.0`、`agent-report 2.08%/2.9`、`agent-followup 2.72%/3.8`、`settings 2.15%/3.0`、
     * `studio 1.94%/2.7`。**七张全部落在"平均亮度 < 8"那一侧**，只有亮像素占比把它们与黑帧分开。
     * 上一那条 3%/22 的用例证不到这一半（把 `&&` 改成 `||` 它仍然绿）——所以这条按实测形状立，
     * 专门钉"两个条件必须同时成立"那一半不是客气，是把尺子从"每屏都黑"里救出来的东西。 */
    name: '截图：实测形状（亮像素 1.94% / 平均亮度 2.7）必须判通过——黑帧要两个条件同时成立',
    call: (g) => g.judgeScreenshotProof({ bytes: 295474, brightRatio: 0.0194, meanLuma: 2.7 }),
    expect: (r) => r.ok === true && r.code === 'has-content',
    why: '这台机器的深色界面平均亮度本来就低于 8：判据若改成"任一条件成立即黑帧"，七张真截图会全被判成没有画面',
  },
  {
    name: '截图：量不出亮像素 ⇒ gap（没核对过，不说通过）',
    call: (g) => g.judgeScreenshotProof({ bytes: 300000, brightRatio: NaN, meanLuma: NaN }),
    expect: (r) => r.ok === false && r.state === 'gap' && /没被核对过/.test(r.note),
    why: 'PNG 解不出来时"文件挺大"不等于"画面有效"',
  },
  {
    name: '息屏：读不到 mWakefulness 与"睡着"分开，两者都不许继续按产品缺陷记账',
    call: (g) => `${g.judgeWake({ wakefulness: '' }).code}/${g.judgeWake({ wakefulness: 'mWakefulness=Asleep' }).code}/${g.judgeWake({ wakefulness: 'mWakefulness=Awake' }).code}`,
    expect: (r) => r === 'unreadable/asleep/awake',
    why: '息屏是采集失败：那一轮二十多条界面红全是它造的，硬止损却在更后面',
  },
  /* 批 Y · 打字安全子集（T-INPUTSAFE-1）：五类载荷各试一类，外加"混合载荷两类都要报"。
   * 这些不是假想的形状——空格截断与 `$( )` 执行是 2026-11-01 在专用模拟器上按我们自己的
   * 调用姿势实测出来的（D5-T-244）。 */
  {
    name: '打字：纯 ASCII 无空白无元字符才放行',
    call: (g) => g.inputSafety('top_store'),
    expect: (r) => r.safe === true && r.code === 'ok',
    why: '今天唯一那处载荷就是这个形状——放行条件要能把它放过去，否则闸门是装饰',
  },
  {
    name: '打字：含空格 ⇒ 设备 shell 在空格处截断',
    call: (g) => g.inputSafety('a b'),
    expect: (r) => r.safe === false && /空白/.test(r.reasons.join('')),
    why: '实测 `' + "'a b'" + '` 只剩 `a`，且没有任何异常信号：静默截断必须被闸门拦住',
  },
  {
    name: '打字：含 $() ⇒ 设备 shell 会执行它',
    call: (g) => g.inputSafety('x$(echo ECHOED)y'),
    expect: (r) => r.safe === false && /shell/.test(r.reasons.join('')),
    why: '实测载荷变成 `xECHOEDy`：那不是"输入了一段字"，是在设备上跑了一条命令',
  },
  {
    name: '打字：含反引号与引号同样算元字符',
    call: (g) => [g.inputSafety('a`id`b').safe, g.inputSafety('a"b').safe],
    expect: (r) => r[0] === false && r[1] === false,
    why: '反引号是命令替换，引号会改变 shell 的分词——两类都不许进（expect 拿不到 g，两件事要在 call 里一起取）',
  },
  {
    name: '打字：非 ASCII 送不过去（真机注释里那句"传不了中文"）',
    call: (g) => g.inputSafety('中文问题'),
    expect: (r) => r.safe === false && /非 ASCII/.test(r.reasons.join('')),
    why: '送不过去与"送过去了但界面没答"在判据上是两件事，必须先分开',
  },
  {
    name: '打字：换行等价于一次回车',
    call: (g) => g.inputSafety('a\nb'),
    expect: (r) => r.safe === false && /控制字符/.test(r.reasons.join('')),
    why: '一个"打字"动作顺手把提交按钮按了，后面所有坐标读数都挂在错的界面上',
  },
  {
    name: '打字：空载荷与不是字符串都不放行',
    call: (g) => `${g.inputSafety('').code}/${g.inputSafety(undefined).code}/${g.inputSafety(42).code}`,
    expect: (r) => r === 'empty/not-string/not-string',
    why: '"送了没答"与"压根没送"分得开，是 T-READBACK-1 的前半段',
  },
  {
    name: '打字：混合载荷要**逐类**报（报一件漏一件＝下一轮以为另一类没问题）',
    call: (g) => g.inputSafety('a b$(id)'),
    expect: (r) => r.safe === false && r.reasons.length >= 2 && /空白/.test(r.reasons.join('')) && /shell/.test(r.reasons.join('')),
    why: '截断与执行是两件事；只报一类，有人去掉那一类就以为剩下的能发',
  },
  {
    name: '打字点形状：裸发点不在出口里 ⇒ 红（另一处免检）',
    call: (g) => g.judgeInputCallSites({ rawSites: 2, inGateSites: 1, typeSites: 1, literalTypeSites: 1 }),
    expect: (r) => r.ok === false && /另一处免检/.test(r.why),
    why: '闸门只包住常走那处＝多出来的那处从来没被验过（多处拼装只钉一处的同族）',
  },
  {
    name: '打字点形状：出口被喂了变量 ⇒ 红（用户来源的字符串正在进 shell）',
    call: (g) => g.judgeInputCallSites({ rawSites: 1, inGateSites: 1, typeSites: 2, literalTypeSites: 1 }),
    expect: (r) => r.ok === false && /不是字面量/.test(r.why),
    why: '形状判"将来"不判"今天"：今天唯一那处是字面量，判据要能在第二处不是字面量时就响',
  },
  {
    name: '打字点形状：一个裸发点都没扫到 ⇒ 红（读不到不等于没有）',
    call: (g) => g.judgeInputCallSites({ rawSites: 0, inGateSites: 0, typeSites: 1, literalTypeSites: 1 }),
    expect: (r) => r.ok === false && /读不到不等于没有/.test(r.why),
    why: '采集方式变了或动线被删了，都不能让这条判据安静地绿',
  },
  /* 批 Z · 读回（T-READBACK-1）：闸门放行 ≠ 字进了框。四态各一条，且"读到送字前那一格"
   * 必须被点名成未落地——空框时 uiautomator 的 text 交出的是 hint 原文（2026-11-01 复现），
   * 所以"读到了字"本身不证明落地。 */
  {
    name: '读回：逐字相等才算 ok',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'top_store', before: [''], matches: ['top_store'], candidates: [] }),
    expect: (r) => r.state === 'ok' && r.ok === true && /逐字相等/.test(r.note),
    why: '这是这一格唯一说得出口的凭据',
  },
  {
    name: '读回：闸门没放行 ⇒ na，不许记成"读回失败"',
    call: (g) => g.judgeTypedReadback({ sent: false, expected: 'x', before: [], matches: [], candidates: [] }),
    expect: (r) => r.state === 'na' && r.code === 'not-sent',
    why: '没送就没有读回的对象；记成失败会把一次正确的拒绝读成一次产品缺陷',
  },
  {
    name: '读回：送完读不到任何 text ⇒ gap（无法确认），不等于没送进去',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'x', before: [''], matches: [], candidates: [] }),
    expect: (r) => r.state === 'gap' && /不等于没送进去/.test(r.note),
    why: '工具的岔子判成产品缺陷那一族（D5-T-064）',
  },
  {
    name: '读回：读到的是送字**之前**那一格 ⇒ 点名未落地（空框那句其实是 hint 原文）',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'top_store', before: ['搜索数据集'], matches: ['搜索数据集'], candidates: [] }),
    expect: (r) => r.code === 'not-landed' && /没落地/.test(r.note),
    why: '没有送字前的基线，"读到了字"与"字落地了"在产物里会写成同一句话',
  },
  {
    name: '读回：空框的 hint 原文也算"送字前那一格"，不许蒙成 ok',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'top_store', before: ['请输入问题'], matches: ['请输入问题'], candidates: ['请输入问题'] }),
    expect: (r) => r.code === 'not-landed',
    why: 'hint 落进 text 是复现过的机器事实（fieldstate 那一族），不是猜测',
  },
  {
    name: '读回：断点落在空白处 ⇒ 截断（input text 的静默截断形状）',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'a b c', before: [''], matches: ['a'], candidates: [] }),
    expect: (r) => r.code === 'truncated' && /前 1 字/.test(r.note),
    why: '实测 `a b` 只剩 `a` 且没有任何异常信号：必须与"被改写"分开点名',
  },
  {
    name: '读回：读回里有载荷没有的内容 ⇒ 被设备 shell 改写',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'xECHOEDy2', before: [''], matches: ['xECHOEDy'], candidates: [] }),
    expect: (r) => r.code === 'rewritten' && /相同前缀 8 字/.test(r.note),
    why: '`$( )` 被执行过的形状；与截断混成一条就看不出是哪一层动了手',
  },
  {
    name: '读回：坐标认不出那一格时用兜底堆，但话里要说清用的是哪一堆',
    call: (g) => g.judgeTypedReadback({ sent: true, expected: 'top_store', before: [''], matches: [], candidates: ['top_store', ''] }),
    expect: (r) => r.state === 'ok' && /在场 2 格/.test(r.note),
    why: '键盘把输入框推离原位是常态；只按坐标认会让"读不到"变成常态',
  },
  /* —— 批 BI（D7 `T-NAV-TAP-NOOP-1` / 立案 D5-T-328，新格 `D-152` `D-153`）：
   *    "点了导航却不换页"剩下三条候选，这一族给它们**各自的读数**。
   *    期望文本全部来自 `android/build/bi-smoke-1.mjs` 的真输出（D5-T-302：先打印再落笔，不写"我以为它会说"）。 */
  {
    name: '第二十轮那一帧的形状：可点的是外层行，「数据集」写在内层那颗**不可点**的文本节点 ⇒ `ancestor-clickable`，并把差几层与改没改点一起交出',
    call: (g) => g.judgeTapTargetProfile({ target: g.parseFrameNodes('<hierarchy><node class="android.view.View" clickable="true" enabled="true" bounds="[0,2400][360,2473]"><node text="数据集" class="android.view.View" clickable="false" enabled="true" bounds="[140,2455][220,2470]"/></node></hierarchy>').find((n) => n.text === '数据集'), redirected: 1, hits: 1, label: '数据集' }),
    expect: (r) => r.state === 'ancestor-clickable' && r.ok === true && r.clickable === false && r.enabled === true && r.ancestor === 1 && /可点祖先=上 1 层 · 改点=上移 1 层/.test(r.note),
    why: '这一形是本轮的**起点现场**：`可点=否·可点祖先=上 1 层` 以前只有一句话，现在它拆开交出三样（自身可点性 / 是否被禁用 / 差几层 + 改没改点）。少了 `redirected` 这一半，"点的是不可点的字"与"点的是可点的行"就又是同一条读数（**D5-T-311** 同一课）',
  },
  {
    name: '那颗自己就是可点的 ⇒ `self-clickable`：候选(a)"外层收事件不转发"在这一颗上不成立',
    call: (g) => g.judgeTapTargetProfile({ target: g.parseFrameNodes('<hierarchy><node text="数据集" class="android.view.View" clickable="true" enabled="true" bounds="[0,2400][360,2473]"/></hierarchy>')[0], redirected: 0, hits: 1, label: '数据集' }),
    expect: (r) => r.state === 'self-clickable' && /候选\(a\)/.test(r.note),
    why: '绿话也要说清它排除了哪一支——否则下一轮读到绿的人会以为"什么都没排除"',
  },
  {
    name: '那颗当时 `enabled="false"` ⇒ `disabled`（这一支**以前根本没有字段**，所以从来没有读数）',
    call: (g) => g.judgeTapTargetProfile({ target: g.parseFrameNodes('<hierarchy><node class="android.view.View" clickable="true" enabled="true" bounds="[0,2400][360,2473]"><node text="数据集" clickable="false" enabled="false" bounds="[140,2455][220,2470]"/></node></hierarchy>').find((n) => n.text === '数据集'), redirected: 0, label: '数据集' }),
    expect: (r) => r.state === 'disabled' && r.ok === false && r.clickable === false && /禁用态/.test(r.note),
    why: '"点了没反应"有两种成因：事件没人转发，与它此刻不接受操作。以前只有 `可点=否` 一句话，罩着这两种——修法完全不同（前者改点目标，后者是产品态）。优先级放在 `self-clickable` 之前，但 note 仍交出 `clickable`，不由状态吞掉另一个事实',
  },
  {
    name: '整条祖先链都没有可点的节点 ⇒ `no-clickable-in-chain`（这一下没有接收者的**形状**，仍不点根因）',
    call: (g) => g.judgeTapTargetProfile({ target: g.parseFrameNodes('<hierarchy><node class="android.view.View" clickable="false" enabled="true" bounds="[0,2400][360,2473]"><node text="数据集" clickable="false" enabled="true" bounds="[140,2455][220,2470]"/></node></hierarchy>').find((n) => n.text === '数据集'), redirected: 0, label: '数据集' }),
    expect: (r) => r.state === 'no-clickable-in-chain' && r.ok === false && r.ancestor === null && /祖先链里没有可点的/.test(r.note) && /不点根因/.test(r.note),
    why: '这一档可能真是"无人接"，也可能是**树不全**（`uiautomator` 只给视口内、Compose 懒渲染）。判据只报形状、把归因留给下一格——这是"未复现只装归因读数不编根因"那一条的执行面',
  },
  {
    name: '没交目标（那一下压根没命中）⇒ `unreadable`：既不能说"它接了"，也不能说"没人接"',
    call: (g) => g.judgeTapTargetProfile({ target: null, label: '数据集' }),
    expect: (r) => r.state === 'unreadable' && r.ok === false && /没被观察过/.test(r.note),
    why: '调用方缺读数时要**交回 null** 而不是造一个（**C-040** / 规则 AI 那一族：`Number(null)===0` 在同一仓踩过三次，这一形是它的布尔版）',
  },
  {
    name: '旧帧形状：节点**根本没有 `enabled` 属性** ⇒ note 写"(没读到)"，不许折成"被禁用"',
    call: (g) => g.judgeTapTargetProfile({ target: g.parseFrameNodes('<hierarchy><node text="数据集" class="android.view.View" clickable="true" bounds="[0,2400][360,2473]"/></hierarchy>')[0], redirected: 0, label: '数据集' }),
    expect: (r) => r.state === 'self-clickable' && r.enabled === null && /enabled=\(没读到\)/.test(r.note),
    why: '`clickable` 缺属性＝`false` 是那种节点的默认形状；`enabled` 缺属性折成 `false` 就会**凭空造出一条从没观察过的产品缺陷**（"那颗被禁用"）。三态的边界就在这一条上',
  },
  {
    name: '投影层 `findNodes` 不带 `enabled` ⇒ 画像仍要落到"没读到"，而不是把 `undefined` 读成 `false`',
    call: (g) => g.judgeTapTargetProfile({ target: { clickable: false, clickableAncestor: 1 }, redirected: 0, label: '数据集' }),
    expect: (r) => r.state === 'ancestor-clickable' && r.enabled === null && /enabled=\(没读到\)/.test(r.note),
    why: '第十八轮那一格（**D5-T-314**）的形状：纯层算得出、中间投影折掉 ⇒ 真机恒"没读到"而离线全绿。这一条钉的是**消费侧对缺字段的态度**，与驱动侧那条投影锁配成一对',
  },
  {
    name: '约 400ms 那一帧就读到顶栏副标题 ⇒ `arrived-near`（时序与迟到两支都不成立）',
    call: (g) => g.judgeNavFrameEffect({ near: 'a'.repeat(600) + 'DI / 数据集 / 导入、导出，或交给智能体分析', late: 'b'.repeat(600) + 'DI / 数据集 / 导入、导出，或交给智能体分析', anchor: 'DI / 数据集 / 导入、导出，或交给智能体分析', nearCaptured: true, lateCaptured: true, framesIdentical: false }),
    expect: (r) => r.state === 'arrived-near' && r.ok === true && r.nearHit === true && /两帧不同/.test(r.note),
    why: '本轮要分辨的是"迟到 vs 没换页"，第一帧就到位直接排除两支——但它**不排除**候选(a)，那由上面 `D-152` 那一格说（两格各管一维，不互相冒领）',
  },
  {
    name: '短帧没有、长帧读到 ⇒ `arrived-late`：**候选(c)"副标题迟到"成立**，"没换页"这句从此不许由短帧下',
    call: (g) => g.judgeNavFrameEffect({ near: 'a'.repeat(600), late: 'b'.repeat(600) + 'DI / 数据集 / 导入、导出，或交给智能体分析', anchor: 'DI / 数据集 / 导入、导出，或交给智能体分析', framesIdentical: false }),
    expect: (r) => r.state === 'arrived-late' && r.ok === true && r.nearHit === false && r.lateHit === true,
    why: '这一条是第十七~二十轮那六格最想要的一档：以前等一次 1400ms 采一帧，"页面在换"与"页面没换"读起来一模一样（`T-NAV-TAP-NOOP-1` 立的正是这一维没有读数）',
  },
  {
    name: '两帧都真采到而都没有副标题 ⇒ `not-arrived`（"点了而不换页"这个形状第一次成立，红）',
    call: (g) => g.judgeNavFrameEffect({ near: 'a'.repeat(600), late: 'b'.repeat(600), anchor: 'DI / 数据集 / 导入、导出，或交给智能体分析', framesIdentical: false }),
    expect: (r) => r.state === 'not-arrived' && r.ok === false && /页面没换/.test(r.note) && /仍不点根因/.test(r.note),
    why: '这一档是本轮可能首读数即红的那一格——红的是**形状**（点了没换页），不是根因；把它记成绿就等于把追了三周的缺陷洗成"没发生"。**首跑的红先怀疑尺子**同样适用于反向：这条真红了也要先核对那枚顶栏副标题锚点是不是取自 `anchorText` 那处定义',
  },
  {
    name: '两帧都没有锚点**且逐字相同** ⇒ note 要点名"这与无障碍树冻结是同一个形状"',
    call: (g) => g.judgeNavFrameEffect({ near: 'same'.repeat(200), late: 'same'.repeat(200), anchor: 'DI / 数据集 / 导入、导出，或交给智能体分析', framesIdentical: true }),
    expect: (r) => r.state === 'not-arrived' && /两帧逐字相同/.test(r.note) && /本轮不分辨/.test(r.note),
    why: 'D3-D-046 那一族的教训：树冻结时"没看到"既不算产品缺陷也不放行。两帧相同是这一档的**共同外观**，note 不写出来就会被读成"内容真没动"（同一份产物的两种解读，C-104 要的是在一行里说破）',
  },
  {
    name: '短帧是空串（采集失效）⇒ `unreadable`，此时"没换页"既不算成立也不算被排除',
    call: (g) => g.judgeNavFrameEffect({ near: '', late: 'b'.repeat(600) + 'DI / 数据集 / 导入、导出，或交给智能体分析', anchor: 'DI / 数据集 / 导入、导出，或交给智能体分析', nearCaptured: true, lateCaptured: true }),
    expect: (r) => r.state === 'unreadable' && r.ok === false && /没有读数/.test(r.note),
    why: '这是 `not-arrived` 的**反向对照**：同样的"短帧没锚点"，一帧没采到时不许定形状（EX-11 第 6 步 / 第十七轮那次冻住的一帧就是被这样折成产品缺陷的）',
  },
  {
    name: '调用方没交锚点文本 ⇒ `unreadable` 并点名是它没交（而不是"页面没换"）',
    call: (g) => g.judgeNavFrameEffect({ near: 'a'.repeat(600), late: 'b'.repeat(600), anchor: '' }),
    expect: (r) => r.state === 'unreadable' && /没给锚点文本/.test(r.note),
    why: '判据的第三态要能由**真树路径**走到（规则 AI），也要能由"输入没交"走到——两种缺都要说得出口，否则调用方一旦漏传就变成静默判红',
  },
  /* —— 批 BI（**D5-T-330** / 第二十一轮被拦那一形）：APK 新鲜度粗筛的输入面。
   *    期望同样先由 `android/build/bi-freshness-smoke-1.mjs` 打出真输出再落笔（D5-T-302）。 */
  {
    name: '真实形状：main/java + gradle 配置算界面输入，src/test 与 assets 都不算（与 GROUPS 同源）',
    call: (g) => g.filterApkFreshnessInputs({ paths: ['android/app/src/main/java/zcx/datainsight/ui/Components.kt', 'android/app/src/test/java/zcx/datainsight/ui/SectionCardShapeTest.kt', 'android/app/src/main/assets/app.zip', 'android/app/build.gradle', 'android/gradle/libs.versions.toml'] }),
    expect: (r) => r.counts.total === 5 && r.counts.kept === 3 && r.counts.dropped === 2 && r.kept.some((p) => p.endsWith('Components.kt')) && !r.kept.some((p) => p.includes('src/test')),
    why: '第二十一轮就是被这条拦的：`apkFreshness` 把 `app/src/test/**` 也算成界面源码，而批 BG 新加的 JVM 测试比 APK 新 ⇒ 报"跑的是错版产物"、整轮（含一次模型授权）在第 ② 步收场。`build-fingerprint.mjs` 的 `GROUPS` 明写 test 属 criteria（不进包）——**两处权威各执一词时，代价由真机那一轮付**',
  },
  {
    name: '只有 src/test 变新 ⇒ kept 为空 ⇒ 新鲜度这一格不构成结论（不许拿测试文件当"界面旧了"）',
    call: (g) => g.filterApkFreshnessInputs({ paths: ['android/app/src/test/java/zcx/datainsight/ui/SectionCardShapeTest.kt'] }),
    expect: (r) => r.kept.length === 0 && r.dropped.length === 1 && /criteria/.test(r.dropped[0].why),
    why: '驱动侧据此走 `checked:false` 那一路（并宣布跳过），而不是判红：测试源码改变的是判据面，不是包',
  },
  {
    name: 'androidTest（仪器测试）同样不进包 ⇒ 一起排',
    call: (g) => g.filterApkFreshnessInputs({ paths: ['android/app/src/androidTest/java/zcx/datainsight/Smoke.kt', 'android/app/src/main/res/values/strings.xml'] }),
    expect: (r) => r.kept.length === 1 && r.kept[0].endsWith('strings.xml'),
    why: '仪器测试也是 test 族；只排 `src/test` 会留下半个坑',
  },
  {
    name: '名字里带 test 的**包内路径**不许被误排（按 `/src/<档>/` 片段判，不按子串判）',
    call: (g) => g.filterApkFreshnessInputs({ paths: ['android/app/src/main/java/zcx/datainsight/test/RegistryProbe.kt', 'android/app/src/test/java/zcx/datainsight/ui/SectionCardShapeTest.kt'] }),
    expect: (r) => r.kept.length === 1 && r.kept[0].includes('main/java') && r.dropped.length === 1,
    why: '写成 `p.includes("test/")` 会把一个**真进包的类**排掉 ⇒ 那一路改动再也拦不住（排除面大于判定域，规则：计数域必须等于判定域）。这一条就是专门咬那种写法的',
  },
  {
    name: 'Windows 反斜杠路径也认（`path.join` 交出来的就是这形状）',
    call: (g) => g.filterApkFreshnessInputs({ paths: ['android\\app\\src\\main\\assets\\node.zip', 'android\\app\\src\\test\\java\\x\\Y.kt', 'android\\app\\src\\main\\java\\x\\Y.kt'] }),
    expect: (r) => r.kept.length === 1 && r.dropped.length === 2,
    why: '本仓在 Windows 上跑，驱动传的是 `path.join` 的结果；只按正斜杠判会让 test 与 assets 在真机上从来没被排掉过——那正是这次拦错的前提',
  },
  {
    name: '空输入 ⇒ 全零（防恒真：不许把"没收到文件"读成"输入面都排干净了"）',
    call: (g) => g.filterApkFreshnessInputs({ paths: [] }),
    expect: (r) => r.counts.total === 0 && r.counts.kept === 0 && r.counts.dropped === 0,
    why: '自检的样本要先断言真的量到了东西（新自检三态自证那一族）；空表在这里必须是三个 0，而不是"kept 里最新 undefined"',
  },
  /* 批 CT-0a-D：权威换成 `files/datasets` 之后，"本机有几份"这把尺子换了出处，
   * 但档位必须一个都不少——尤其"读不出"与"本来就没有"那一刀，是 C-023 的老账。 */
  {
    name: '沙箱清单：应答不是一个对象',
    call: (g) => g.parseSandboxListing(null),
    expect: (r) => r.safe === false && r.code === 'transport',
    why: '连 `ls` 都没答 ⇒ 只能报"读不到"，绝不能报"本机没有数据集"',
  },
  {
    name: '沙箱清单：ls 非 0 而父目录里认得到 datasets',
    call: (g) => g.parseSandboxListing({ code: 1, out: 'run-as: permission denied' }, { dirExists: true }),
    expect: (r) => r.safe === false && r.code === 'transport',
    why: '目录明明在却读不出：那是读法坏了，不是库空了',
  },
  {
    name: '沙箱清单：ls 非 0 且父目录认不到 datasets（新装机）',
    call: (g) => g.parseSandboxListing({ code: 1, out: '' }, { dirExists: false }),
    expect: (r) => r.safe === true && r.state === 'known-empty' && r.code === 'dir-absent' && r.ids.length === 0,
    why: '`files/datasets` 是第一次写入才建的（DatasetSandbox.kt:143）⇒ 没建过就是真的 0 份，不许挂"读不出"这一格',
  },
  {
    name: '沙箱清单：只有 .json 的事务件（真机现读那九枚的形状）',
    call: (g) => g.parseSandboxListing({ code: 0, out: 'ds_a818708edb92.json\nds_c5f32655f38e.json\n' }),
    expect: (r) => r.safe === true && r.state === 'populated' && r.ids.length === 2 && r.problems.length === 0,
    why: '新格式只写事务 JSON。把"三件不齐"当孤儿会把每一份真数据集报成孤儿——那是判据自己造出来的现场',
  },
  {
    name: '沙箱清单：事务 JSON 与保留原件两件同时在场',
    call: (g) => g.parseSandboxListing({ code: 0, out: 'ds_777777777777.json\nds_777777777777.source\nds_777777777777.source.name\n' }),
    expect: (r) => r.safe === true && r.state === 'populated' && r.ids.length === 1 && r.ids[0] === 'ds_777777777777' && r.problems.length === 0,
    why: 'T1c 起数据集会保留 .source / .source.name；它们是合法原件，不是认不出的坏件',
  },
  {
    name: '沙箱清单：某枚只有 csv + meta，缺 .json',
    call: (g) => g.parseSandboxListing({ code: 0, out: 'ds_222222222222.csv\nds_222222222222.meta.json\nds_333333333333.json\n' }),
    expect: (r) => r.safe === false && r.code === 'orphan' && r.problems.length === 1 && !r.ids.includes('ds_222222222222') && r.ids.includes('ds_333333333333'),
    why: '这一枚在产品那一侧 read() 必抛，而 SandboxImport 每次导入都 require(problems.isEmpty()) ⇒ 不 SAFE 才对，清场"看着成功"而用户仍导入不了是本族最贵的形状',
  },
  {
    name: '沙箱清单：出现认不出的 ds_ 件名',
    call: (g) => g.parseSandboxListing({ code: 0, out: 'ds_444444444444.tmp\n' }),
    expect: (r) => r.safe === false && r.code === 'bad-item',
    why: '不在三件之内的 ds_ 名字说不清是谁的 ⇒ 宁可不动盘，也不拿猜出来的清单去删',
  },
  {
    name: '沙箱清单：CRLF 与 LF 的目录读数同一答案',
    call: (g) => g.parseSandboxListing({ code: 0, out: 'ds_555555555555.json\r\nds_666666666666.json\r\n' }),
    expect: (r) => r.safe === true && r.ids.length === 2 && r.ids[0] === 'ds_555555555555',
    why: 'adb 在 Windows 上回的是 CRLF；行尾参与判断就会今天少读一枚、明天多读一枚',
  },
]

/**
 * EX-12 第 8 步：输入指纹的核验口径。全部喂**造的** info/fp（不落盘、不哈希），
 * 因为这条判据会随每次变异再跑一遍；落盘级的行为归 `build-fingerprint.mjs --selftest`。
 *
 * 两个问题各有答案（见 build-fingerprint 的 PACKAGE_GROUPS 注释）：
 *   `verdictOf`        四组——"这份证据描述的还是不是当前这整棵树"
 *   `packageVerdictOf` 进包三组——"手上这枚包是不是当前产品源码的产物"
 * 混成一个会两头都错：拿尺子的改动判包"过期"，等于每改一行测试代码就重打一次包。
 */
/* 批 CU（2026-11-15）：payload / runtime 两组随设备内 Node 引擎退役，6→4；schema 升 /2。
 * upstream 留着——str-agent 经组合构建编进 classes.dex，它的源码就是这枚包的输入。 */
const FP_GROUPS = ['shell', 'capability', 'upstream', 'criteria']
const DIGESTS = () => Object.fromEntries(FP_GROUPS.map((g) => [g, `${g}#digest`]))
const SCHEMA_WORD = 'datainsight-build-info/2'
const INFO_OK = (over = {}) => ({ schema: SCHEMA_WORD, aggregate: 'a'.repeat(64), groups: DIGESTS(), ...over })
const TREE_OK = (over = {}) => ({ groups: DIGESTS(), incomplete: false, absent: [], missing: [], ...over })
/** 只让点名的组变动，其余逐字不动——"只改一处就只红那一组"是这张证据的基本形状。 */
const treeChanged = (...names) => {
  const t = TREE_OK()
  t.groups = { ...t.groups, ...Object.fromEntries(names.map((n) => [n, `${n}#moved`])) }
  return t
}
const FP_OBJECT = () => ({
  aggregate: 'b'.repeat(64),
  groups: DIGESTS(),
  details: Object.fromEntries(FP_GROUPS.map((g) => [g, { digest: `${g}#digest`, files: 7 }])),
  absent: [],
  missing: [],
  incomplete: false,
})

const FP_CASES = [
  {
    name: '口径：输入组名单逐字就是这四个',
    call: (m) => m.GROUP_ORDER,
    expect: (r) => JSON.stringify(r) === JSON.stringify(FP_GROUPS),
    why: '加一组/删一组要同时改证据形状、进包名单与处置表——悄悄改会让旧包的证据"少比一组"还判通过',
  },
  {
    name: '口径：进包组就是四组去掉 criteria',
    call: (m) => m.PACKAGE_GROUPS,
    expect: (r) => JSON.stringify(r) === JSON.stringify(FP_GROUPS.filter((g) => g !== 'criteria')),
    why: 'criteria 是宿主侧验包的那把尺子，APK 里没有它一个字节',
  },
  {
    name: 'schema 词钉住',
    call: (m) => m.SCHEMA,
    expect: (r) => r === SCHEMA_WORD,
    why: '换 schema 就是换口径：随包件、sidecar、审计与这张表要同一批改，不许悄悄换',
  },
  {
    name: '四组逐字相同 ⇒ current',
    call: (m) => m.verdictOf(INFO_OK(), TREE_OK()),
    expect: (r) => r.verdict === 'current',
    why: '同一批输入必须认得出彼此（卡片验收的后半句）',
  },
  {
    name: '只改 shell ⇒ stale 且只点名 shell',
    call: (m) => m.verdictOf(INFO_OK(), treeChanged('shell')),
    expect: (r) => r.verdict === 'stale' && JSON.stringify(r.changedGroups) === '["shell"]',
    why: '点名要说清对不上的是哪一组，否则下一轮无从核对是否修好',
  },
  {
    name: '只改 criteria ⇒ 全四组口径仍 stale',
    call: (m) => m.verdictOf(INFO_OK(), treeChanged('criteria')),
    expect: (r) => r.verdict === 'stale' && JSON.stringify(r.changedGroups) === '["criteria"]',
    why: '全四组问的是"证据还描述整棵树吗"——尺子变了它就不描述（进包口径另问，见下面两条）',
  },
  {
    name: '上一代 schema（/1）的证据 ⇒ unknown-source（批 CU 升版负例）',
    call: (m) => m.verdictOf({ ...INFO_OK(), schema: 'datainsight-build-info/1' }, TREE_OK()),
    expect: (r) => r.verdict === 'unknown-source',
    why: '组数 6→4、去 abi 与 payloadMarker 之后旧证据不可比；不许拿新尺子给旧包判绿，也不许判成产品缺陷',
  },
  {
    name: '没有 build-info ⇒ unknown-source（不显示通过）',
    call: (m) => m.verdictOf(null, TREE_OK()),
    expect: (r) => r.verdict === 'unknown-source',
    why: '旧包没有随包证据 ⇒ 来源无法核对，既不许判绿也不许按产品缺陷判红',
  },
  {
    name: 'schema 不认 ⇒ unknown-source（不猜字段）',
    call: (m) => m.verdictOf({ schema: '别的版本' }, TREE_OK()),
    expect: (r) => r.verdict === 'unknown-source',
    why: '认不出的证据形状一律按"无法核对"处理，不许按字段名猜',
  },
  {
    name: '判不了的树不许冒充当前（缺件时各组"看起来全等"）',
    call: (m) => m.verdictOf(INFO_OK(), {
      ...TREE_OK(), incomplete: true, absent: ['upstream'], missing: ['shell:android/app/src/main/AndroidManifest.xml'],
    }),
    expect: (r) => r.verdict === 'unverifiable',
    why: '"没东西可比"推不出"全都对得上"——半棵树把整轮洗绿的入口就在这儿',
  },
  {
    name: 'schema 不认与"判不了"同时成立 ⇒ 先答来源（顺序锁）',
    call: (m) => m.verdictOf({ ...INFO_OK(), schema: '别的版本' }, {
      ...TREE_OK(), incomplete: true, absent: ['upstream'],
    }),
    expect: (r) => r.verdict === 'unknown-source',
    why: '顺序是有意的：先问能不能判会把"根本没有来源"洗成"本机缺件"，两者的处置不同',
  },
  {
    name: '进包口径：都不变 ⇒ current 且不出声漂移',
    call: (m) => m.packageVerdictOf(INFO_OK(), TREE_OK()),
    expect: (r) => r.verdict === 'current' && r.criteriaDrift === false,
    why: '没漂移就别制造噪音，否则真漂移会被淹在每轮都有的假警报里',
  },
  {
    name: '进包口径：只改尺子 ⇒ 包仍是当前产物，但必须出声',
    call: (m) => m.packageVerdictOf(INFO_OK(), treeChanged('criteria')),
    expect: (r) => r.verdict === 'current' && r.criteriaDrift === true,
    why: '改一行测试代码不该逼出 42MB 的重打包，但"这轮的尺子变了"要让读证据的人看见',
  },
  {
    name: '进包口径：尺子与进包组同时变 ⇒ 只点名进包组',
    call: (m) => m.packageVerdictOf(INFO_OK(), treeChanged('shell', 'criteria')),
    expect: (r) => r.verdict === 'stale' && JSON.stringify(r.changedGroups) === '["shell"]' && r.criteriaDrift === true,
    why: '停下这一轮的理由只能是"进包的字节不是当前源码"，不能是"测试文件动过"',
  },
  {
    name: '进包口径：来源不可核对时直通（不掺 drift）',
    call: (m) => m.packageVerdictOf(null, TREE_OK()),
    expect: (r) => r.verdict === 'unknown-source' && r.criteriaDrift === undefined,
    why: '连来源都没有的时候谈尺子漂移没有意义，处置表要拿到干净的那一格',
  },
  {
    name: '随包件的形状：apk 字段为空',
    call: (m) => m.buildInfoOf(FP_OBJECT(), {}),
    expect: (r) => r.apk === null && r.schema === SCHEMA_WORD && r.abi === undefined,
    why: '包不能哈希自己——"哪份证据配得上哪一枚包"只由 sidecar 回答',
  },
  {
    name: 'sidecar 的形状：包身份原样记进去',
    call: (m) => m.buildInfoOf(FP_OBJECT(), { apk: { sha256: 'c'.repeat(64), bytes: 42 } }),
    expect: (r) => r.apk.sha256 === 'c'.repeat(64)
      && r.payloadMarker === undefined && JSON.stringify(Object.keys(r.files)) === JSON.stringify(FP_GROUPS),
    why: '证据字段由指纹器一处构造（脚本不许手抄，C-004）',
  },
]

/**
 * EX-12 第 8 步：包↔证据配对的形状各喂一遍（临时小树上，每枚"包"就几个字节）。
 * 期望的是**话术落点**（哪种形状走哪句话），因为 device-check 的处置按 `info === null` 走，
 * 而"为什么不通过"必须让读日志的人一眼分得清：没写、写旧了、形状不对、读不出。
 */
const EVIDENCE_CASES = [
  {
    name: '没有 sidecar ⇒ 来源无法核对',
    setup: (h) => h.rm(),
    expect: (r) => r.info === null && /不在场/.test(r.why),
    why: '旧包没有配得上它的证据时，这句话必须由证据层给出——跳过 freshness 不能悄悄等于"来源没问题"',
  },
  {
    name: 'sidecar 记的是另一枚包的字节 ⇒ 不认',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaB } }),
    expect: (r) => r.info === null && /不是同一份字节/.test(r.why),
    why: '同目录里躺着上一轮的旧证据，认了就等于给这枚包贴上前一轮的身份',
  },
  {
    name: '随包件形状（apk 字段为空）配不上具体一枚包',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: null }),
    expect: (r) => r.info === null && /没记 APK 身份/.test(r.why),
    why: 'assets/build-info.json 说不出"我描述的是哪一枚包"，任何旧 json 都配不上任何一枚包',
  },
  {
    name: 'sidecar 不是合法 JSON ⇒ 判不了',
    setup: (h) => h.write('{ 坏掉的 json'),
    expect: (r) => r.info === null && /读不出/.test(r.why),
    why: '读不出的证据不是通过的证据',
  },
  {
    name: 'sidecar 记的正是这枚包 ⇒ 取回证据与包字节',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaA, bytes: 12 } }),
    expect: (r, helpers) => r.info !== null && r.apkSha256 === helpers.shaA,
    why: '配对成立时把包摘要一起交出去（C5 的 apkSha256 从这里取，不让人抄）',
  },
  {
    name: '查过哪里要说清，且只说相对路径',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaA } }),
    expect: (r) => r.lookedAt === 'android/artifacts/DataInsight-A.apk.build-info.json'
      && !/[A-Za-z]:[\\/]/.test(r.lookedAt) && !r.lookedAt.startsWith('\\\\'),
    why: '绝对路径不进证据与日志（D5-T-089 同族）；落位按包名分家，读的人才知道查的是哪份',
  },
  {
    name: '同一目录的另一枚包认不出 A 的证据',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaA } }),
    expect: (r, helpers) => {
      const b = helpers.lookB()
      return b.info === null && /不在场/.test(b.why)
    },
    why: '生产包与 emu 包各认各的证据，拿错台的那份必须判不出来',
  },
  /* 批 AH：**发现**也要按哈希。第九轮的现场是——出包脚本把 gradle 原名的 `app-debug.apk` 复制成
   * `DataInsight-<ver>.apk` 之后再落 sidecar，而回归装的仍是原名；两枚字节逐字相同（我按哈希核过），
   * 但按名字找不到证据 ⇒ D-119 报 `unknown-source`。"身份只比 SHA-256"这句话不能只管比、不管找。 */
  {
    name: '批 AH：按名找不到、同一目录里有一份记着同一枚字节的证据 ⇒ 认上并说清是按哈希配对的',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaA } }),
    expect: (r, helpers) => {
      const a = helpers.lookAt(helpers.alias())
      return a.info !== null && a.matchedBy === 'by-hash' && a.apkSha256 === helpers.shaA
        && /DataInsight-A\.apk\.build-info\.json/.test(a.lookedAt) && /按包字节 SHA-256/.test(a.why)
    },
    why: '改名不许把证据弄丢；但也不能假装是按名找到的——读日志的人要看得见这次是怎么配上的',
  },
  {
    name: '批 AH：两份证据都声称是同一枚而聚合不同 ⇒ 无从确定，不挑一份来凑绿',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaB } }),
    expect: (r, helpers) => {
      const p = helpers.alias()
      helpers.writeNamed('Q1.apk.build-info.json', { schema: SCHEMA_WORD, groups: {}, aggregate: 'a'.repeat(64), apk: { sha256: helpers.shaA } })
      helpers.writeNamed('Q2.apk.build-info.json', { schema: SCHEMA_WORD, groups: {}, aggregate: 'b'.repeat(64), apk: { sha256: helpers.shaA } })
      const a = helpers.lookAt(p)
      return a.info === null && /聚合互不相同/.test(a.why)
    },
    why: '两份都说自己是这枚包而说的聚合不同 ⇒ 说明其中至少一份不是当场写下的；这里挑一份就能把来源判成 current，正是最坏的凑绿方式',
  },
  {
    name: '批 AH：按名就配得上时不许改口说"按哈希"（matchedBy 只能是 by-name）',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaA } }),
    expect: (r, helpers) => r.matchedBy === 'by-name' && r.why === ''
      && r.lookedAt === 'android/artifacts/DataInsight-A.apk.build-info.json',
    why: '常态路径必须保持常态读数：如果按名能中也被标成 by-hash，那条"扫描真的在兜底"的宣告就再也没信息量了',
  },
  {
    name: '已算好的摘要传进去 ⇒ 结论一致且不重复读包',
    setup: (h) => h.write({ schema: SCHEMA_WORD, groups: {}, apk: { sha256: h.shaA } }),
    expect: (r, helpers) => r.info !== null && helpers.lookWith(helpers.shaA).info !== null
      && helpers.lookWith('d'.repeat(64)).info === null,
    why: '审计那边为身份已经流式哈希过一次 42MB，配对不许再来一遍；传错摘要照样认不出',
  },
]

/* ------------------------------------------------------------------ 执行 */

/**
 * 去掉注释再判内容。
 *
 * 为什么需要：注释里常写着「不再有 WebView 壳」这类**说明性否定句**，
 * 拿注释当命中＝判据自己打自己（第一版就踩了这条，红在了一句正确的注释上）。
 *
 * 按字符扫而不是按正则替换：**字符串里的注释记号不是注释**。旧实现用
 * `/\/\*[\s\S]*?\*\//g` 全局删，遇到 MIME 字面量（斜杠星号那三个字符）就把后面的真代码
 * 一起当成块注释吃掉（批 F 的文件选择器一接上，sample-import 的空态分支整段消失，
 * 基线直接红）。这里整段跳过字符串（含 Kotlin 的 `"""` 三引号与模板字符串），
 * 注释记号只在字符串之外才认。
 */
/* 批 BE（**D5-T-314**）：**抠函数体**这件事在本文件里现在有两处要用——批 BB 的 `record` / `evidence`
 * 与批 BE 的 `findNodes`（身份那条链的中间那层）。同一件事只许有一处实现（**M3-C-124**：
 * 两条进账道共用一段逻辑时抽成单一实现），所以它住在这里，而不是各自在块里抄一遍正则。
 * 口径不变：**按行首 `}` 收口**，不用短懒惰窗（懒惰窗会在第一个内层 `}` 就截断，
 * 把函数体读成半截，锁于是恒过——批 BB 记过这一条）。 */
function extractFnBody(src, name) {
  const re = new RegExp(`function ${name}\\([^\\n]*\\) \\{([\\s\\S]*?)\\n\\}`)
  const m = re.exec(src)
  return m ? m[0] : null
}

function stripComments(text) {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text.startsWith('//', i)) {
      const end = text.indexOf('\n', i)
      i = end < 0 ? text.length : end
      continue
    }
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 2
      out += ' '
      continue
    }
    const quote = text[i]
    if (text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3)
      const stop = end < 0 ? text.length : end + 3
      out += text.slice(i, stop)
      i = stop
      continue
    }
    if (quote === '"' || quote === "'" || quote === '`') {
      let j = i + 1
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue }
        if (text[j] === quote) { j += 1; break }
        if (quote !== '`' && text[j] === '\n') { j += 1; break } // 单行字符串不跨行
        j += 1
      }
      out += text.slice(i, j)
      i = j
      continue
    }
    out += quote
    i += 1
  }
  return out
}

/**
 * 建一份上下文。root 指向仓库根（探针自己会从 android/ 定位，变异自证时会指向副本）。
 */
function makeCtx(root) {
  const android = join(root, 'android')
  const srcRoot = join(android, 'app/src/main/java')
  const sourceFiles = []
  const walk = (dir) => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (p.endsWith('.kt')) sourceFiles.push(p)
    }
  }
  walk(srcRoot)
  return {
    root,
    android,
    repo: root,
    sourceFiles,
    read: (rel) => normalizeEol(readFileSync(join(android, rel), 'utf8')),
    readFile: (p) => normalizeEol(readFileSync(p, 'utf8')),
    readBuffer: (p) => readFileSync(p),
  }
}

/** 跑一遍全部判据，返回结果数组。判据可以是 async（device-guard 要动态 import 被测模块）。 */
async function runChecks(ctx) {
  const out = []
  for (const c of CHECKS) {
    let res
    try {
      res = await c.run(ctx)
    } catch (err) {
      res = { ok: false, detail: [`判据自己抛错了：${err.message}`] }
    }
    out.push({ id: c.id, title: c.title, ok: res?.ok === true, detail: res?.detail ?? ['判据没返回结论'] })
  }
  return out
}

function report(results, prefix = '') {
  for (const r of results) {
    console.log(`  [${r.ok ? 'ok' : 'FAIL'}] ${prefix}${r.title}`)
    for (const d of r.detail) console.log(`         ${d}`)
  }
}


/* 判据与变异按域拆到 probes/，这里只负责汇总与执行；env 只暴露各域判据真正引用的共享工具/夹具。 */
const PROBE_ENV = { EVIDENCE_CASES, FP_CASES, FP_VERDICTS, GUARD_CASES, PINNED_VERSIONS, REQUIRED_FILES, createHash, createRequire, diagnosticsParityCache, existsSync, extractFnBody, join, mkdirSync, mkdtempSync, modelVerifyParityCache, pathToFileURL, readFileSync, readdirSync, relative, rmSync, sessionParityCache, spawnSync, statSync, stripComments, studioParityCache, tmpdir, writeFileSync }
const CHECKS = [
  ...createContractsChecks(PROBE_ENV),
  ...createAppPlatformChecks(PROBE_ENV),
  ...createDeviceBuildChecks(PROBE_ENV),
  ...createDataIoChecks(PROBE_ENV),
  ...createEvidenceOpsChecks(PROBE_ENV),
  ...createParityTextChecks(PROBE_ENV),
]

async function main() {
  /* 迭代用的窄口：`--only=id1,id2` 只看这几条（正向 + 它们各自的变异），`--no-mutations` 只跑正向。
   * 默认（不带参数）仍是全量正向 + 全量变异——CI 走的就是默认全量，窄口不会把闸门跑松。 */
  const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean)
  const pick = (list, idOf) => (only.length ? list.filter((x) => only.includes(idOf(x))) : list)
  console.log('== 安卓端结构探针（CI 无 SDK 也能跑的静态闸门）==\n')
  console.log('[1/2] 正向：现状逐条判定')
  const results = pick(await runChecks(makeCtx(repoRoot)), (r) => r.id)
  report(results)
  const failed = results.filter((r) => !r.ok)
  console.log(`\n  小结：${results.length - failed.length} / ${results.length} 条通过`)

  console.log('\n[2/2] 变异自证：把工程改坏，对应判据必须变红')

  /** 变异落点必须**恰好命中一次**：命中 0 次 = 变异没生效，会被误读成"判据没有牙"；
   *  命中 >1 次 = 改到了不该改的地方，红得没有说服力。两种都直接报错停手。
   *
   *  锚点一律按 LF 书写，但副本树可能是整树 CRLF（CI 检出、crlf-probe 的探针树都是这样）：
   *  直接 split 会命中 0 次，于是"CRLF 检出下的变异自证"退化成"变异根本没做"。
   *  这里先把落点归一再比，写回时还原原来的行尾风格——改的是**匹配**，不是锚点内容。 */
  /* 变异锚点前置体检（D7-T-QA-1 / **D5-T-241**）：
   * `patch()` 本来就要求"恰好命中一次"，但那是**惰性**的——要等那一支变异轮到、把整棵树
   * 复制一份、跑完四次 facet 才知道锚点落空。全量 295 支要 6 分钟，而这条信息在保存文件之后
   * 2 秒就完全可判定。所以这里先按真实树把**所有走 patch 的锚点**各数一遍：
   * 命中 ≠ 1 就当场点名（哪支变异 / 哪个文件 / 实际几次）并以 1 退出——**沿用今天的行为**，
   * 不改成"不作数"：锚点落空是探针自己的缺陷（本仓的产品），不是环境没采到，退 2 会把它
   * 降格成"这一轮没验"，而它其实是"这一轮的这条守卫已经失效"。
   * 覆盖面必须说实话：不走 `patch()` 的那几支（自己 readFileSync + 正则替换 / 前插一行）
   * 没有"from 串"可数，本趟不覆盖，逐条列名——否则"N 支全过"会被读成"295 支全过"。 */
  let anchorAudit = null
  let anchorAuditName = ''

  function runAnchorAudit () {
    /* 只数**走 patch 的**那些：判据是 `apply` 的源码里不含任何文件系统写动作
     * （`writeFileSync` / `rmSync` / `mkdirSync` / `cpSync` / `spawn` / `exec`）。
     * 这一条筛子让体检可以**直接对着真实树读**——不复制、不写、不需要还原，
     * 295 支约一两秒跑完。含写动作的那几支逐条列名，不混进"全过"里冒充覆盖。 */
    const WRITERS = /writeFileSync|rmSync|mkdirSync|cpSync|spawnSync|execFileSync|appendFileSync/
    /* 先剥掉字符串字面量再判：有一支变异的**锚点文本**里就写着 `fs.writeFileSync(`
     * （"备份不落盘"那一支），不剥就会把它当成"自己写文件的"漏掉——筛子筛的是动作，
     * 不是被改的那段文字。 */
    const withoutStrings = (fn) => Function.prototype.toString.call(fn)
      .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
    const covered = []
    const uncovered = []
    let coveredMutations = 0
    for (const m of mutations) {
      if (WRITERS.test(withoutStrings(m.apply))) {
        uncovered.push(m.name)
        continue
      }
      anchorAudit = []
      anchorAuditName = m.name
      try {
        m.apply(repoRoot)
        covered.push(...anchorAudit)
        coveredMutations += 1
      } catch (e) {
        uncovered.push(`${m.name}（apply 抛了：${e.message.slice(0, 48)}）`)
      } finally {
        anchorAudit = null
        anchorAuditName = ''
      }
    }
    const bad = covered.filter((a) => a.hits !== 1)
    /* 自测：这把尺子自己也得有牙。故意数一条注定不在场的锚点，它必须被数成命中 0 次——
     * 数不出来的"前置体检"就是一份空证书（C-023 同族）。 */
    const probeHits = (() => {
      try {
        return normalizeEol(readFileSync(join(repoRoot, 'android/ci-probe.mjs'), 'utf8'))
          .split('anchorAuditProbe\u0000NoSuchAnchor').length - 1
      } catch {
        return -2
      }
    })()
    console.log('\n  变异锚点前置体检（对着真实树只读，不复制、不改写）')
    console.log(`  · 覆盖 ${coveredMutations} 支变异 / ${covered.length} 条锚点（一支可以落多个文件）；` +
      `不覆盖 ${uncovered.length} 支（apply 自己读写，无 from 可数）` +
      `${uncovered.length ? `：\n      ${uncovered.map((u) => u.slice(0, 46)).join('\n      ')}` : ''}`)
    if (probeHits !== 0) {
      console.log(`  [FAIL] 体检自己的尺子是空的：注定不存在的锚点数出来是 ${probeHits}（应为 0）`)
      return false
    }
    if (!covered.length) {
      console.log('  [FAIL] 一支锚点都没数到 ⇒ 前置体检在空转（变异表被搬空了？还是筛子太紧）')
      return false
    }
    for (const a of bad) {
      console.log(`  [FAIL] 锚点落空：「${a.name}」→ ${a.rel} 命中 ${a.hits} 次（要求恰好 1 次）：` +
        `${a.from.slice(0, 56).replace(/\n/g, '\\n')}`)
    }
    if (!bad.length) console.log(`  ✓ ${covered.length} 条锚点各命中一次（自测：注定不存在的那条被数成 0）`)
    return bad.length === 0
  }

  const patch = (dir, rel, from, to) => {
    /* 前置体检模式：不写文件、只按**真实树**数命中并记账（见下面 runAnchorAudit 那段注释）。
     * 这是本函数唯一的旁路，且只在体检那一趟打开——变异阶段仍走下面这条真改真跑的路，
     * 所以"提前数一遍"不会让任何一支变异少被真的执行一次。 */
    if (anchorAudit) {
      let hits = -2
      try {
        hits = normalizeEol(readFileSync(join(repoRoot, rel), 'utf8')).split(from).length - 1
      } catch {
        hits = -2   // 文件不在场：单独一档，报出来的是"锚点指向的文件都没了"
      }
      anchorAudit.push({ name: anchorAuditName, rel, from, hits })
      return
    }
    const p = join(dir, rel)
    const raw = readFileSync(p, 'utf8')
    const hadCrlf = raw.includes('\r\n')
    const src = normalizeEol(raw)
    const hits = src.split(from).length - 1
    if (hits !== 1) {
      throw new Error(`${rel} 的变异锚点命中 ${hits} 次（要求恰好 1 次）：${from.slice(0, 48)}`)
    }
    const patched = src.replace(from, to)
    writeFileSync(p, hadCrlf ? patched.replace(/\n/g, '\r\n') : patched)
    touchedRel.push(rel)
  }
  /* 每支变异落到了哪些文件（由 patch 记账，不靠读 diff）。用来做"改完仍可解析"这道护栏。 */
  let touchedRel = []

    const mutationEnv = { join, normalizeEol, patch, readFileSync, rmSync, writeFileSync }
  const mutations = [
    ...createContractsMutations(mutationEnv),
    ...createAppPlatformMutations(mutationEnv),
    ...createDeviceBuildMutations(mutationEnv),
    ...createDataIoMutations(mutationEnv),
    ...createEvidenceOpsMutations(mutationEnv),
    ...createParityTextMutations(mutationEnv),
  ]

  /* expect 可以是单条 id 或数组（一支变异打红多条尺子时，每条都要点名，漏一条就算没咬住）。 */
  const expectsOf = (m) => (Array.isArray(m.expect) ? m.expect : [m.expect])
  const shard = Number(process.env.DI_PROBE_MUTATION_SHARD || 0)
  const shards = Number(process.env.DI_PROBE_MUTATION_SHARDS || 0)
  if (shard > 0 && shards <= 0) {
    throw new Error(`DI_PROBE_MUTATION_SHARD=${shard} 但未给 DI_PROBE_MUTATION_SHARDS：拒绝空跑`)
  }
  if (shards > 0 && (!Number.isInteger(shard) || shard < 1 || shard > shards)) {
    throw new Error(`DI_PROBE_MUTATION_SHARD=${shard} 不在 1..${shards}：拒绝空跑`)
  }
  const mutationList = process.argv.includes('--no-mutations')
    ? []
    : mutations.filter((m, index) => (!shards || index % shards === shard - 1) &&
      (!only.length || expectsOf(m).some((id) => only.includes(id))))
  /* 体检跑在真改之前，而且数的是**全表**的锚点（不是 `--only=` 选中的那几条）——
   * 否则"窄口跑两条 facet"就成了漏检的口子（D7-T-QA-1 的验收里明写这条）。
   * 退 1 而不是退 2：锚点落空是探针自己的缺陷（本仓的产品就是这样定义的），
   * 与"环境没采到证"是两档；今天的行为就是 `[FAIL] 没落到点上` + 计入失败，这里沿用。 */
  if (mutationList.length && !runAnchorAudit()) {
    console.log('\n== 汇总：变异锚点前置体检未过 ⇒ 变异自证不再往下跑（先修锚点，别猜哪条守卫失效） ==')
    process.exit(1)
  }
  let mutationFailed = 0
  for (const m of mutationList) {
    const tmp = mkdtempSync(join(tmpdir(), 'di-ci-probe-'))
    try {
      cpSync(repoRoot, tmp, {
        recursive: true,
        filter: (src) => {
          const rel = relative(repoRoot, src)
          if (!rel) return true
          const parts = rel.split(/[\\/]/)
          // 构建产物与依赖树一律不复制：node_modules 有几百 MB，
          // 变异自证要跑四次，每次全量复制会把探针变成慢动作。
          if (parts.some((p) => p === 'node_modules' || p === '.git' || p === '.gradle'
            || p === '.kotlin' || p === 'runtime' || p === 'artifacts' || p === 'deb-cache')) {
            return false
          }
          /* 仓库根的出包产物（`DataInsight-*.apk`，根 .gitignore 里就忽略它）同样不复制：
           * 一支变异 42MB × 两百多支，把探针变成慢动作；更要紧的是 Windows 上反复复制这种
           * 大二进制会被实时扫描按住，2026-10-31 全量跑到中途就断在
           * `UNKNOWN: unknown error, copyfile …\DataInsight-1.1.0.apk`（整支探针以崩溃收场）。
           * 没有任何 facet 读仓库根的**真**包——只有两支自造的假包，写在各自的临时目录里。 */
          if (parts.length === 1 && /^DataInsight-.*\.apk$/i.test(parts[0])) return false
          if (parts.includes('build')) {
            if (parts[0] !== 'android' || parts[1] !== 'build') return false
            if (parts.length === 2) return true
            if (parts[2] !== 'upstream-pin-context-v4') return false
            const rest = parts.slice(3)
            if (rest.length === 0) return true
            if ((rest[0] === 'core' || rest[0] === 'str-agent') && (rest.length === 1 || rest[1] === 'src')) return true
            return false
          }
          return true
        },
      })
      touchedRel = []
      try {
        m.apply(tmp)
      } catch (e) {
        console.log(`  [FAIL] 变异「${m.name}」没落到点上：${e.message}`)
        mutationFailed += 1
        continue
      }
      /* 护栏：变异之后**改过的 JS 必须还能解析**。锚点落在一行中间时，行尾注释会把后半行吃掉
       * ⇒ 工程变成"语法错"，于是每个 require 到它的 facet 集体变红——那种红分不清归属
       * （批 D-3 就是被这条绊到的：chart-labels 的一支把 real-model-honesty 一起打红了，
       * 红的其实是"门禁装不起来"）。语法错当场判这支变异无效，不留给下一批猜。 */
      const broken = touchedRel.filter((rel) => /\.(?:js|mjs|cjs)$/.test(rel)).filter((rel) => {
        const chk = spawnSync(process.execPath, ['--check', join(tmp, rel)], { encoding: 'utf8' })
        return chk.status !== 0
      })
      if (broken.length) {
        console.log(`  [FAIL] 变异「${m.name}」把 ${broken.join('、')} 改到不可解析（变异本身无效：红会是语法错的红，不是判据的红）`)
        mutationFailed += 1
        continue
      }
      const res = await runChecks(makeCtx(tmp))
      const expects = expectsOf(m)
      const targets = expects.map((id) => res.find((r) => r.id === id))
      const others = res.filter((r) => !r.ok && !expects.includes(r.id)).map((r) => r.id)
      /* 变异自证有两面：该红的要红，**不该红的不能跟着红**。
       * 文案改名这种变异如果把结构判据一起打红，说明判据又被文案绑住了（D11 F15 复发），
       * 那种闸门改一次措辞红一片，下一次真红没人信。 */
      const wronglyRed = (m.stillGreen ?? []).filter((id) => {
        const c = res.find((r) => r.id === id)
        return !c || !c.ok
      })
      if (wronglyRed.length) {
        console.log(`  [FAIL] 变异「${m.name}」把不该红的 ${wronglyRed.join('、')} 一起打红了（判据被文案绑住）`)
        mutationFailed += 1
      } else if (targets.every((t) => t && !t.ok)) {
        console.log(`  [ok] 变异「${m.name}」→ ${expects.join('、')} 精确变红` +
          (others.length ? `（附带变红：${others.join('、')}——查一下是不是同一条约束的镜像判据）` : '（其余判据未受影响）'))
      } else {
        const missed = expects.filter((id, i) => !targets[i] || targets[i].ok)
        console.log(`  [FAIL] 变异「${m.name}」→ ${missed.join('、')} 没有变红（判据没有牙）`)
        mutationFailed += 1
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }

  console.log(`\n== 汇总：正向 ${results.length - failed.length}/${results.length} 通过，变异自证 ${mutationList.length - mutationFailed}/${mutationList.length} 有效` +
    (mutationList.length < mutations.length ? `（窄口运行：全量变异有 ${mutations.length} 条）` : '') + ' ==')
  if (failed.length > 0 || mutationFailed > 0) {
    console.log('== PROBE FAILED ==')
    process.exit(1)
  }
  console.log('== PROBE PASSED ==')
}

main().catch((e) => {
  console.error(`== PROBE CRASHED：${e?.stack ?? e} ==`)
  process.exit(1)
})
