#!/usr/bin/env node
/* =============================================================================
 * android/build-fingerprint.mjs —— 构建输入的**完整指纹**与**构建证据**（D3-D-052 / EX-12）
 *
 * 为什么需要它（红基见 `android/build/ex12-red-2.txt`，8/8 复现）：
 *   ① `payload-version.txt` 只摘要 `app.zip` 与 `node.zip` 两个产物 ⇒ **改一个 Kotlin 文件
 *      它一个字都不变**：拿"标记相同"当"产物相同"，跑的就是错版包（红①）。
 *   ② `audit-apk.mjs` 全文没有 `build-info` 这个词 ⇒ 一个**没有任何构建来源证据**的包
 *      照样判绿通过（红②）。
 *   ③ `device-check.mjs` 的 `apkFreshness` 只比 mtime ⇒ `touch` 一下旧包就"新鲜"；
 *      包在树外直接 `checked:false`，整条不进判据（红③）。
 *   ④ 三份出包脚本共用 `app/src/main/assets`，**没有任何锁/串行形状** ⇒ emu 出包把
 *      x86_64 临时打进同一处，与生产出包并行就是互相踩（红④）。
 *   这一支工具把"影响运行的输入"逐文件按字节列出来算聚合指纹，并给出 `build-info`
 *   的写法与核验、assets 的串行锁——四红的**最小修复**在卡片后续步骤里落进各自脚本。
 *
 * 口径（卡片第 1–2 步；**批 CU 2026-11-15 把 payload / runtime 两组退役，6→4**）：
 *   分组：`shell`（Kotlin / Manifest / res / 原生库 jniLibs / JNI 源码 / Gradle 与版本配置 / ProGuard / detekt /
 *   打包脚本）、`capability`（根插件声明）、`upstream`（编进 classes.dex 的 str-agent 源码）、
 *   `criteria`（判据与闸门：ci-probe / 台账 / device-check / audit-apk / gates / 行尾归一）。
 *   **stepx 不再进任何进包组**：app.zip 退役后它是 PC 侧门禁夹具，只有 `stepx/test/gates.js`
 *   以判据身份留在 criteria 组。改 stepx 不动这枚包的指纹——那是事实，不是漏算。
 *   每个输入文件单独 SHA-256（流式读，95MB 运行时不进内存），按**相对仓库根的路径**排序，
 *   组内以 `rel\0sha\0` 逐行摘要 ⇒ 组指纹；组按名排序以 `#<组>:<组指纹>\n` 摘要 ⇒ 聚合指纹。
 *   新增/删除文件天然改变清单 ⇒ 指纹变（不是"只 hash 旧名单"）。
 *
 * 排除（卡片第 2 步，避免循环哈希与秘密外流）：
 *   生成物 `build/ artifacts/ assets/ dist/ .gradle/ .kotlin/ node_modules/ runtime 缓存`、
 *   本机运行物 `*.log` `*.pid`、用户数据 `stepx/.data/`、凭据与签名材料（keystore/jks/p12/
 *   .env/local.properties/studio-session/host-token 按名字拒；私钥按**内容形状**拒——
 *   与 `audit-apk.mjs` 同族但不一刀切 `.pem`，因为运行时闭包自带的公共 CA 证书束是输入）。
 *   **两个方向都上锁**：命中秘密形状的路径一旦被扫到就直接抛错（不许静默跳过——静默跳过
 *   等于"名单里混进秘密但没人知道"）；时间戳一个字不参与哈希（含 build-info 自身与被验
 *   APK 的 mtime），产物身份只用内容 SHA-256。
 *   随包 `assets/build-info.json` 落在被排除的 `assets/` 里、且 `apk` 字段留空 ⇒
 *   指纹不哈希自己的产物，不存在循环。
 *
 * 核验态（卡片第 7 步要的"六类负例都不能冒当前"）：
 *   `current`          每个输入组逐字对得上
 *   `stale`            有组对不上（附 `changedGroups`；只改 Kotlin / 只改 capability /
 *                      只改上游 分别落进 shell / capability / upstream ⇒ 一律 stale）
 *   `unknown-source`   没有 build-info 或 schema 不认（旧包只显示"来源未知"，不显示通过）
 *   `unverifiable`     某一组在树侧根本取不到（必需文件不在场、上游目录缺席）⇒
 *                      判不了就明说判不了，不许当成"没变"
 *   两个问题、两把尺子（本轮由真树取证分出来的界，见 `PACKAGE_GROUPS`）：
 *     `verdictOf` 比全四组——"这份证据描述的还是不是当前这整棵树"（构建前后对账、--check-build-info）；
 *     `packageVerdictOf` 只比**进包的三组**——"手上这枚包是不是当前产品源码的产物"（device-check 的 D-119）。
 *
 * **批 CU 同批退役了 ABI 那一维（原 `wrong-abi` 态）**：现读交付包 448 个条目，`lib/` 里
 * `arm64-v8a` 与 `x86_64` 各 3 件——一枚 APK 本来就同时装得下两台。两 ABI 的包之所以不同，
 * 唯一的差别是 assets 里那份 `node.zip`；它退役之后 `abi` 只剩一句自我声明，
 * 拿它比来比去是"标签对标签"，量不到任何产品事实（C-023 恒真尺子那一族）。
 * 取代者是一条真事实：`audit-apk.mjs` 核「包内 `lib/` 的 ABI 集合 == `app/build.gradle`
 * 的 abiFilters 声明」，两侧各数一遍再比。设备侧「这台机器跑不跑得动」仍由
 * `device-check.mjs` 的 abilist 前置守卫承担，那一格量的是设备不是包。
 *     `criteria` 那组是宿主侧验包的尺子，APK 里没有它一个字节，所以它变了只出声、不算包过期。
 *
 * 用法：
 *   node android/build-fingerprint.mjs --print
 *   node android/build-fingerprint.mjs --json
 *   node android/build-fingerprint.mjs --snapshot <out.json>          构建前后各存一份
 *   node android/build-fingerprint.mjs --compare <a.json> <b.json>    不同 ⇒ exit 1
 *   node android/build-fingerprint.mjs --lock acquire|release|status [--owner <名>] [--wait <ms>] [--force]
 *       共用 assets 的串行锁。持有窗口见 MIN_HOLD_MS 那段——一次性调用也互斥。
 *   node android/build-fingerprint.mjs --write-build-info --in-package
 *   node android/build-fingerprint.mjs --write-build-info --sidecar <apk 路径> [--out <路径>]
 *   node android/build-fingerprint.mjs --check-build-info <build-info.json>
 *   node android/build-fingerprint.mjs --archive-previous              出包第一步：把上一轮的 XML/sidecar 保全走
 *       落在 android/build/evidence/<时刻>/（该目录不参与指纹）；APK 字节不复制，旧包靠 SHA-256+sidecar 认。
 *   node android/build-fingerprint.mjs --selftest                     合成树自证（不碰本仓）
 * 退出码：0 通过 / 1 判据不通过（stale、compare 不等、锁被占）/ 2 装配错误（缺件、秘密命中）
 * ============================================================================= */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const ANDROID_DIR = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(ANDROID_DIR, '..')

/* 批 CU 升到 /2：组数 6→4、去 abi 与 payloadMarker，与 /1 的证据**不兼容**。
 * 旧包因此一律 unknown-source（"来源未知"），这正是设计好的诚实降级——不许拿新尺子给旧包判绿。 */
export const SCHEMA = 'datainsight-build-info/2'
/* `upstream`（T-AGENT-CORE-1 阶段 A）：str-agent 经 Gradle 组合构建编进 classes.dex，它的源码就是这枚包的输入——
 * 不进指纹 ⇒ 对方改一行、本仓重出包，包侧照样判 current，正是这张证据要防的那种"来源说不清"。 */
export const GROUP_ORDER = ['shell', 'capability', 'upstream', 'criteria']

/**
 * str-agent 兄弟仓的位置：与 `android/settings.gradle` 的默认值同一个点（`<仓根>/../agent/str-agent`）。
 * 只有量**真树**时才认 `DI_STR_AGENT_DIR` 覆盖——合成树（自证）一律用自己身边那份，不许被环境变量带到真仓上去。
 */
export function upstreamDirFor(root) {
  if (path.resolve(root) === REPO_ROOT && process.env.DI_STR_AGENT_DIR) return path.resolve(process.env.DI_STR_AGENT_DIR)
  return path.resolve(root, '..', 'agent', 'str-agent')
}

/** 上游进包的范围：只有 App 依赖的两个模块（core + str-agent）与决定它们怎么编的构建文件。 */
const UPSTREAM = {
  dirs: ['core/src/main', 'str-agent/src/main'],
  files: ['settings.gradle.kts', 'build.gradle.kts', 'gradle.properties', 'core/build.gradle.kts', 'str-agent/build.gradle.kts'],
}

/** 整个目录不进指纹（生成物、缓存、本机物、用户数据）。 */
const SKIP_DIRS = new Set([
  'node_modules', '.gradle', '.kotlin', '.git', 'build', 'dist', 'artifacts', 'assets',
  'runtime', 'deb-cache', 'deb-cache-x86_64', 'deb-extract-x86_64', '.data',
  'runs', 'termux-x86_64', 'phone-profile',
])

/**
 * 禁止材料：与 `audit-apk.mjs` 的 NAME_BLACKLIST 同族（那边管"不许进包"，这边管
 * "不许进指纹清单"）。命中不是跳过，是**出声抛错**——指纹清单要落盘给人看，
 * 一条 `debug.keystore` 混进来必须当场炸，不能悄悄少算一项。
 *
 * **不列 `.pem`**：第一次对着真树跑就撞上了——当年运行时闭包自带的 `certs/cert.pem`
 * 是**公共 CA 证书束**，它确实影响运行时行为，属于必须进指纹的输入；按名字一刀切会把它
 * 排除出去，那是把输入清单算漏（运行时组已随批 CU 退役，这条口径留着：证书束不是凭据）。
 * 私钥的防线因此改到**内容**上
 * （见 PRIVATE_KEY_RE，与 audit-apk 的"私钥块"形状同源）：名字像凭据的照样拒，
 * 内容真是私钥的更拒。
 */
const SECRET_RES = [
  /(?:^|\/)\.env(?:\.[^/]+)?$/,
  /(?:^|\/)local\.properties$/,
  /(?:^|\/)[^/]*\.keystore$/,
  /(?:^|\/)[^/]*\.jks$/,
  /(?:^|\/)[^/]*\.p12$/,
  /(?:^|\/)[^/]*\.log$/,
  /(?:^|\/)[^/]*\.pid$/,
  /(?:^|\/)[^/]*studio[-_.]?session[^/]*$/,
  /(?:^|\/)host[-_]?token$/,
]

/** 私钥块：与 `audit-apk.mjs` 的 SECRET_SHAPES[0] 同一形状，在哈希时顺带查文件头。 */
const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/

/**
 * 各组的输入范围。`dirs` 整目录收（目录本身不在场 ⇒ 该组记一件"缺件"，
 * 判 unverifiable，不许因为"没东西可比"而判成没变）；`files` 点名收，缺一个同理。
 */
const GROUPS = {
  shell: {
    /* 2026-12-27：原生库 jniLibs 与 JNI 源码也是真进包的运行字节，之前漏在指纹外（改 .so 聚合不变）。 */
    dirs: ['android/app/src/main/java', 'android/app/src/main/res', 'android/app/src/main/jniLibs', 'android/prebuilt/mnn/jni'],
    files: [
      'android/app/src/main/AndroidManifest.xml',
      'android/app/build.gradle',
      'android/app/proguard-rules.pro',
      'android/build.gradle',
      'android/settings.gradle',
      'android/gradle.properties',
      'android/gradle/libs.versions.toml',
      // D3-D-062 补：决定 str-agent 编到哪个目录（不与对方并发的 gradle 抢 build/）——构建配置，进 shell。
      'android/gradle/str-agent-out.init.gradle',
      'android/config/detekt/detekt.yml',
      // 打包脚本决定进包字节的形状，属于构建配置，不是判据。
      'android/make-payload.mjs',
      'android/build-apk.ps1',
      'android/emulator/build-emu.mjs',
    ],
  },
  capability: {
    dirs: [],
    files: ['DataInsight.capability.json'],
  },
  criteria: {
    dirs: ['android/app/src/test'],
    files: [
      'android/ci-probe.mjs',
      'android/ci-probe-union.mjs',
      'android/judgment-registry.mjs',
      'android/ui-anchors.mjs',
      'android/device-check.mjs',
      'android/device-guard.mjs',
      'android/audit-apk.mjs',
      'android/crlf-probe.mjs',
      'android/eol.mjs',
      'android/credential-leak-check.mjs',
      'android/build-fingerprint.mjs',
      /* 批 AU（T-PARSE-1 档甲）：装载解析闸门本身是尺子——它决定"这些文件装不装得起来"，
       *  而它读的名单住在 device-guard（同组）。名单 PARSE_TARGETS 里含它自己，
       *  所以它改了没被解析到，是这台机器上唯一"自己不被自己量"的位置——由 ci-probe 那条
       *  "接线在不在"的锁兜住（接线判据没法自打变异，形状同批 AT 那条）。 */
      'android/parse-check.mjs',
      /* T-BCRED-1 ③（拍板 14）：新鲜度算式是守卫的牙所在——进 criteria，包里没有它。
       * 留档的写出方（browser-check.js）也进：改了留档形状而守卫不知道，等于两边各说一套。 */
      'android/browser-freshness.mjs',
      'stepx/test/browser-check.js',
      'stepx/test/gates.js',
    ],
  },
}

/* -------------------------------------------------------------------- 基础件 */

/** 流式 SHA-256：运行时单文件可达 50MB，不把整文件读进内存。顺手查文件头的私钥块。 */
export function sha256File(p, label = p) {
  const fd = fs.openSync(p, 'r')
  try {
    const h = createHash('sha256')
    const buf = Buffer.alloc(1 << 20)
    let headChecked = false
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      if (n === 0) break
      if (!headChecked) {
        headChecked = true
        if (PRIVATE_KEY_RE.test(buf.subarray(0, Math.min(n, 512)).toString('latin1'))) {
          throw new Error(`私钥块进了输入清单：${label}`)
        }
      }
      h.update(buf.subarray(0, n))
    }
    return h.digest('hex')
  } finally {
    fs.closeSync(fd)
  }
}

function isSecret(rel) {
  return SECRET_RES.some((re) => re.test(rel))
}

/** 目录递归列文件（点开头文件除 `.gitkeep` 外不收；SKIP_DIRS 整目录不 descend）。 */
function walkDir(root, relDir, bag) {
  const dir = path.join(root, relDir)
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') && e.name !== '.gitkeep') continue
    const rel = `${relDir}/${e.name}`
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue
      walkDir(root, rel, bag)
    } else if (e.isFile()) {
      if (isSecret(rel)) bag.secrets.push(rel)
      else bag.files.push(rel)
    }
  }
}

/**
 * 枚举全部输入（不哈希）：`{ abi, groups: { 名: [rel...] }, secrets: [...] }`。
 * 单独拆出来是为了让自证能直接看"清单里有没有生成物/秘密"，不必从指纹反解。
 */
export function listInputs({ root = REPO_ROOT } = {}) {
  const groups = {}
  const secrets = []
  const absentDirs = []
  for (const [name, spec] of Object.entries(GROUPS)) {
    const bag = { files: [], secrets }
    for (const d of spec.dirs) {
      if (!fs.existsSync(path.join(root, d))) absentDirs.push(`${name}:${d}/`)
      else walkDir(root, d, bag)
    }
    for (const f of spec.files) {
      if (isSecret(f)) secrets.push(f)
      else if (fs.existsSync(path.join(root, f))) bag.files.push(f)
    }
    groups[name] = bag.files
  }
  /* 上游在仓外：路径相对它自己的根记，哈希时按 upstreamRoot 解析（见 fingerprintOf）。
   * 目录不在场 ⇒ 记一件缺件 ⇒ unverifiable，不许因为"没东西可比"判成没变。 */
  const upstreamRoot = upstreamDirFor(root)
  const upBag = { files: [], secrets }
  if (!fs.existsSync(upstreamRoot)) absentDirs.push(`upstream:${upstreamRoot}/`)
  else {
    for (const d of UPSTREAM.dirs) {
      if (!fs.existsSync(path.join(upstreamRoot, d))) absentDirs.push(`upstream:${d}/`)
      else walkDir(upstreamRoot, d, upBag)
    }
    for (const f of UPSTREAM.files) if (fs.existsSync(path.join(upstreamRoot, f))) upBag.files.push(f)
  }
  groups.upstream = upBag.files
  return { root, upstreamRoot, groups, secrets, absentDirs }
}

/**
 * 逐文件哈希 ⇒ 组指纹 ⇒ 聚合指纹。`missing` = 点名必需但不在场；`absent` = 整组零文件。
 * 两者都让判定降到 `unverifiable`：没东西可比 ≠ 全都对得上。
 */
export function fingerprintOf(list) {
  if (list.secrets.length) {
    throw new Error(`禁止材料进了输入清单：${[...new Set(list.secrets)].join('、')}`)
  }
  const root = list.root ?? REPO_ROOT
  const groups = {}
  const details = {}
  const missing = [...list.absentDirs ?? []]
  const absent = []
  for (const name of GROUP_ORDER) {
    const rels = [...(list.groups[name] ?? [])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    const base = name === 'upstream' ? (list.upstreamRoot ?? upstreamDirFor(root)) : root
    const h = createHash('sha256')
    for (const rel of rels) {
      h.update(rel).update('\0').update(sha256File(path.join(base, rel), rel)).update('\n')
    }
    groups[name] = rels.length ? h.digest('hex') : 'ABSENT'
    details[name] = { digest: groups[name], files: rels.length }
    if (!rels.length) absent.push(name)
    const spec = GROUPS[name]
    const required = spec ? spec.files : name === 'upstream' ? UPSTREAM.files : []
    for (const f of required) if (!rels.includes(f)) missing.push(`${name}:${f}`)
  }
  const agg = createHash('sha256')
  for (const name of [...GROUP_ORDER].sort()) agg.update(`#${name}:${groups[name]}\n`)
  return {
    schema: SCHEMA,
    aggregate: agg.digest('hex'),
    groups,
    details,
    absent,
    missing,
    incomplete: missing.length > 0 || absent.length > 0,
  }
}

/** 取一次完整指纹（列清单 + 哈希）。`root` 可指到合成树。 */
export function fingerprint({ root = REPO_ROOT } = {}) {
  const list = listInputs({ root })
  return { list, fp: fingerprintOf(list) }
}

/* ---------------------------------------------------------------- build-info */

/** 随包/侧车证据的字段构造。`apk` 只在 sidecar 有值：包不能哈希自己。 */
export function buildInfoOf(fp, { apk = null, upstream = null } = {}) {
  return {
    schema: SCHEMA,
    aggregate: fp.aggregate,
    groups: fp.groups,
    files: Object.fromEntries(GROUP_ORDER.map((g) => [g, fp.details[g].files])),
    absentGroups: fp.absent,
    missingInputs: fp.missing,
    apk,
    upstream,
  }
}

/**
 * str-agent 兄弟仓的 git 身份 `{strAgent: {sha, dirty}}`——给人对账"这枚包对得上对方哪个提交"用。
 * **判定不读它**：upstream 组按工作树字节哈希，未提交改动照样进指纹；dirty 只说明"sha 不足以复现这枚包"。
 * 读不出（不是 git 仓 / 没装 git）⇒ 交 null 并带原因，不编一个 sha。
 */
export function upstreamIdentity(root = REPO_ROOT) {
  const dir = upstreamDirFor(root)
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return { strAgent: { dir, sha: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain').length > 0 } }
  } catch (e) {
    return { strAgent: { dir, sha: null, dirty: null, why: `读不出上游 git 身份（${e.code ?? e.message ?? '未知'}）` } }
  }
}

/**
 * 核验：包侧 build-info 对树侧当前指纹。
 * 顺序是有意的——先问"有没有来源"，再问"是不是这台 ABI"，再问"能不能判"，最后才比字节。
 * 反过来会让"运行时没 fetch"的树把旧包判成 current（没东西可比 = 全等）。
 */
export function verdictOf(info, fp) {
  if (!info || info.schema !== SCHEMA) {
    return { verdict: 'unknown-source', detail: info ? `schema=${info.schema ?? '(无)'}` : '包里没有 build-info' }
  }
  if (fp.incomplete) {
    const why = [...(fp.absent ?? []).map((g) => `整组缺席：${g}`), ...(fp.missing ?? []).map((m) => `缺件：${m}`)]
    return { verdict: 'unverifiable', detail: `当前树判不了——${why.join('；')}` }
  }
  const changed = GROUP_ORDER.filter((g) => (info.groups ?? {})[g] !== fp.groups[g])
  if (changed.length === 0) return { verdict: 'current', detail: `${GROUP_ORDER.length} 个输入组逐字对得上` }
  return { verdict: 'stale', changedGroups: changed, detail: `对不上的组：${changed.join('、')}` }
}

/**
 * 四组里**进了这枚包**的那几组 = 这枚包的输入。`criteria`（ci-probe / 台账 / device-check / audit-apk /
 * eol）不在里面：它们是**宿主侧验包的那把尺子**，APK 里没有它们的一个字节——批 CU 之后出包动作
 * 产出的只有根声明(capability) + classes.dex(shell)，而进程内 str-agent 的源码(upstream)也编进
 * 同一份 dex——它的输入面单列一组，不是 shell 的子集。
 *
 * 所以"这枚包出自当前源码吗"和"这一轮用的是哪把尺子"是**两个问题**，各有一个函数：
 *   `verdictOf`        全四组——问"这份证据描述的还是不是当前这整棵树"（构建前后对账、--check-build-info）
 *   `packageVerdictOf` 只比进包的三组——问"手上这枚包是不是当前产品源码的产物"（device-check 的 D-119）
 * 混成一个会两头都错：拿尺子的改动判包"过期"，等于每改一行测试代码就要重打一次包，
 * 而那次的包字节其实一模一样；真要问"这轮的尺子是谁"，D12 C5 另有 `criteriaFingerprint` 一个字段。
 * 尺子变了照样要**出声**——见 `criteriaDrift`，只是它不构成"这枚包不是当前产物"。
 *
 * **批 CL 写破一条不对称**：`upstream`（str-agent 活工作树）在这份进包名单里，所以对方动一个字节
 * ⇒ `packageVerdictOf` 报 `stale` ⇒ device-check 第 ② 步 `D-119` 红并 `finishEarly(…本轮到此作废)`。
 * 离线链末道对 `stale:upstream` 有「如实宣布 upstream_moved=1」的豁免口径（D3-D-062 ③），**真机那一侧没有**：
 * 链可以绿着收、真机整轮作废。处置是请上游冻结到真机收场（见 docs/06-operations/remote-device-playbook.md §5），
 * **不是把 upstream 移出本名单**——它的源码真的编进了这枚包，移出去就是恒真尺子。
 */
export const PACKAGE_GROUPS = GROUP_ORDER.filter((g) => g !== 'criteria')

/** 见 `PACKAGE_GROUPS` 上面那段：包侧来源核验（device-check D-119 用的就是它）。 */
export function packageVerdictOf(info, fp) {
  const base = verdictOf(info, fp)
  if (base.verdict !== 'current' && base.verdict !== 'stale') return base
  if (base.verdict === 'current') {
    return { ...base, criteriaDrift: false }
  }
  const pkgChanged = base.changedGroups.filter((g) => PACKAGE_GROUPS.includes(g))
  const criteriaDrift = base.changedGroups.includes('criteria')
  if (pkgChanged.length === 0) {
    return {
      verdict: 'current',
      criteriaDrift: true,
      detail: `${PACKAGE_GROUPS.length} 个进包的输入组逐字对得上；判据侧另有一组变了（criteria 不进 APK，` +
        '本轮跑的是当前尺子 + 这枚包，两件事都成立）',
    }
  }
  return { ...base, changedGroups: pkgChanged, criteriaDrift, detail: `对不上的进包组：${pkgChanged.join('、')}` }
}

/* ------------------------------------------------------------------------ 锁 */

export const lockDirFor = (root = REPO_ROOT) => path.join(root, 'android', 'build', 'assets.lock')
const lockFileFor = (root) => path.join(lockDirFor(root), 'owner.json')

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

function readLockAt(root) {
  try {
    return JSON.parse(fs.readFileSync(lockFileFor(root), 'utf8'))
  } catch {
    return null
  }
}

function writeLockAt(root, record) {
  fs.mkdirSync(lockDirFor(root), { recursive: true })
  const fd = fs.openSync(lockFileFor(root), 'wx')
  try {
    fs.writeSync(fd, JSON.stringify(record))
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * 最小持有窗口（ms）。为什么需要它——**这是真跑出来的坑，不是设想的**：
 * 第一次用命令行试锁（`android/build/ex12-fp-cli-1-lock-noop.txt`）是
 * `--lock acquire --owner smoke-probe` 成功、紧接第二次 acquire 也"成功"了，
 * 因为两次各是一个一次性进程，第一次那个进程一退出，pid 就判死、锁被"出声回收"——
 * 一把只在进程活着时才生效的锁，对"脚本调一次就退"的用法**形同虚设**（正是本卡抓的失真）。
 * 所以回收条件改成两条同时成立：持有者 pid 已死 **且** 占锁已满最小窗口。
 * 一次性调用靠这个窗口获得真正的互斥；真崩了的构建最多多等一个窗口就会出声自愈。
 * `--force`（API 里 `force: true`）给"我知道上一轮崩了，现在就抢回来"用。
 */
export const MIN_HOLD_MS = 30_000

export function lockAcquire({ owner = path.basename(process.argv[1] ?? 'node'), ownerPid, waitMs = 0, minHoldMs = MIN_HOLD_MS, force = false, root = REPO_ROOT } = {}) {
  const mine = { pid: ownerPid ?? process.pid, name: owner }
  /* 窗口值必须是有限非负数：NaN 会一路滚进 JSON（存成 null），之后所有比较都成假，
   * 判定靠"比较恰好不成立"侥幸拦住——那是空证书的另一种形态（CLI 第一跑就踩过）。 */
  const hold = Number.isFinite(minHoldMs) && minHoldMs >= 0 ? minHoldMs : MIN_HOLD_MS
  const deadline = Date.now() + Math.max(0, Number.isFinite(waitMs) ? waitMs : 0)
  for (;;) {
    const cur = readLockAt(root)
    if (!cur) {
      try {
        writeLockAt(root, { ...mine, acquiredAt: new Date().toISOString(), minHoldMs: hold })
        return { ok: true, owner: mine }
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
        continue
      }
    }
    const at = Date.parse(cur.acquiredAt ?? '')
    const ageMs = Number.isFinite(at) ? Date.now() - at : 0
    const curHold = Number.isFinite(cur.minHoldMs) && cur.minHoldMs >= 0 ? cur.minHoldMs : hold
    const coolingMs = Math.max(0, curHold - ageMs)
    if (force || (!pidAlive(cur.pid) && coolingMs === 0)) {
      const reclaimed = { ...cur, cooled: coolingMs }
      fs.rmSync(lockFileFor(root), { force: true })
      writeLockAt(root, { ...mine, acquiredAt: new Date().toISOString(), minHoldMs: hold, staleReclaimed: reclaimed })
      return { ok: true, owner: mine, reclaimed: cur, forced: force }
    }
    if (Date.now() >= deadline) return { ok: false, held: cur, coolingMs }
    const spin = Math.min(250, Math.max(5, deadline - Date.now()))
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, spin)
  }
}

export function lockRelease({ owner, root = REPO_ROOT } = {}) {
  const cur = readLockAt(root)
  if (!cur) return { ok: true, none: true }
  if (owner && cur.name !== owner && cur.pid !== process.pid) return { ok: false, held: cur }
  fs.rmSync(lockFileFor(root), { force: true })
  try {
    fs.rmdirSync(lockDirFor(root))
  } catch { /* 目录里还有别的东西就不硬删 */ }
  return { ok: true }
}

export const lockStatus = (root = REPO_ROOT) => {
  const cur = readLockAt(root)
  if (!cur) return null
  const at = Date.parse(cur.acquiredAt ?? '')
  const hold = Number.isFinite(cur.minHoldMs) && cur.minHoldMs >= 0 ? cur.minHoldMs : MIN_HOLD_MS
  return { ...cur, alive: pidAlive(cur.pid), coolingMs: Number.isFinite(at) ? Math.max(0, hold - (Date.now() - at)) : hold }
}

/* ------------------------------------------------------------------ selftest */

/** 合成一棵最小树：五个组都能取到数，改一处字节就能看指纹动不动哪一组。 */
function makeTree() {
  /* 合成树 = `base/DataInsight` + 兄弟 `base/agent/str-agent`（与真树同形：上游在仓外）。清理删的是 base。 */
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'di-fp-selftest-'))
  const root = path.join(base, 'DataInsight')
  const put = (rel, text) => {
    const p = path.join(root, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, text)
  }
  const up = upstreamDirFor(root)
  for (const [rel, text] of [
    ['settings.gradle.kts', 'include(":core", ":str-agent")'],
    ['build.gradle.kts', 'version = "1.1.0"'],
    ['gradle.properties', 'kotlin.code.style=official'],
    ['core/build.gradle.kts', 'plugins { }'],
    ['str-agent/build.gradle.kts', 'plugins { }'],
    ['core/src/main/kotlin/Core.kt', 'val core = 1'],
    ['str-agent/src/main/kotlin/Plugin.kt', 'val plugin = 1'],
  ]) {
    fs.mkdirSync(path.dirname(path.join(up, rel)), { recursive: true })
    fs.writeFileSync(path.join(up, rel), text)
  }
  put('android/app/src/main/AndroidManifest.xml', '<manifest/>')
  put('android/app/build.gradle', 'android { }')
  put('android/app/proguard-rules.pro', '# rules')
  put('android/build.gradle', 'buildscript { }')
  put('android/settings.gradle', "include ':app'")
  put('android/gradle.properties', 'x=1')
  put('android/gradle/libs.versions.toml', '[versions]')
  put('android/gradle/str-agent-out.init.gradle', '// out')
  put('android/config/detekt/detekt.yml', 'build: { maxIssues: 0 }')
  put('android/make-payload.mjs', '// pack')
  put('android/build-apk.ps1', 'Write-Host')
  put('android/emulator/build-emu.mjs', '// emu')
  put('android/app/src/main/java/zcx/datainsight/ui/Theme.kt', 'val t = 1')
  put('android/app/src/main/res/values/strings.xml', '<resources/>')
  put('android/app/src/test/java/zcx/datainsight/SmokeTest.kt', 'class SmokeTest')
  put('android/ci-probe.mjs', '// probe')
  put('android/ci-probe-union.mjs', '// union')
  put('android/judgment-registry.mjs', '// reg')
  put('android/ui-anchors.mjs', '// anchors')
  put('android/device-check.mjs', '// device')
  put('android/device-guard.mjs', '// guard')
  put('android/audit-apk.mjs', '// audit')
  put('android/crlf-probe.mjs', '// crlf')
  put('android/eol.mjs', '// eol')
  put('android/credential-leak-check.mjs', '// leak')
  put('android/build-fingerprint.mjs', '// fp')
  // 批 AU（T-PARSE-1 档甲）：装载解析闸门进 criteria 组 ⇒ 自证树也要有一份，否则整组对不上。
  put('android/parse-check.mjs', '// parse')
  put('stepx/test/gates.js', '// gates')
  /* stepx 的其余部分**故意不在合成树里**：批 CU 之后它不进任何进包组，
   * 下面有一格专门断言"改 stepx 指纹不动"——那格要能红，前提是它真的不被扫。 */
  put('stepx/prompts/report.md', '提示词 v1')
  put('DataInsight.capability.json', '{"capabilities":[]}')
  for (const group of GROUP_ORDER) {
    const spec = GROUPS[group]
    if (!spec) continue
    for (const dir of spec.dirs) fs.mkdirSync(path.join(root, dir), { recursive: true })
    for (const rel of spec.files) {
      if (!fs.existsSync(path.join(root, rel))) put(rel, `// selftest fixture: ${rel}`)
    }
  }
  return root
}

const put = (root, rel, text) => {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text)
}

/** 跑一遍自证，返回 `{ failures, total }`（条数一律现取，不手抄）。 */
export function selfTest(log = console.log) {
  const failures = []
  let total = 0
  const check = (label, ok, extra = '') => {
    total += 1
    if (ok) log(`  ✓ ${label}${extra ? ` ⇒ ${extra}` : ''}`)
    else {
      failures.push(label)
      log(`  ✗ ${label}${extra ? ` ⇒ ${extra}` : ''}`)
    }
  }
  const dirs = []
  const fresh = () => {
    const d = makeTree()
    dirs.push(path.dirname(d))
    return d
  }
  try {
    /* 同一批输入必须能互相认出来（卡片验收的后半句）。 */
    const a = fresh()
    const f1 = fingerprint({ root: a }).fp
    const f2 = fingerprint({ root: a }).fp
    check('同一棵树两次采集 ⇒ 聚合指纹逐字相同', f1.aggregate === f2.aggregate, `${f1.aggregate.slice(0, 12)}…`)

    const sourceReceipt = { strAgent: { sha: 'a'.repeat(40), dirty: true } }
    const pkgReceipt = buildInfoOf(f1, { upstream: sourceReceipt })
    const sideReceipt = buildInfoOf(f1, { apk: { sha256: 'b'.repeat(64), bytes: 1 }, upstream: pkgReceipt.upstream })
    check('随包到 sidecar：上游提交与 dirty 原样传递，不在中间丢成 null',
      JSON.stringify(sideReceipt.upstream) === JSON.stringify(sourceReceipt) && sideReceipt.upstream.strAgent.dirty === true)

    /* 三类"只改一处"各自只红自己那一组。 */
    const b = fresh()
    put(b, 'android/app/src/main/java/zcx/datainsight/ui/Theme.kt', 'val t = 2')
    const f3 = fingerprint({ root: b }).fp
    check('只改 Kotlin ⇒ shell 与聚合变、capability 不变（红①那条冒当前路被堵）',
      f3.groups.shell !== f1.groups.shell && f3.aggregate !== f1.aggregate && f3.groups.capability === f1.groups.capability)

    const c = fresh()
    put(c, 'DataInsight.capability.json', '{"capabilities":["x"]}')
    const f4 = fingerprint({ root: c }).fp
    check('只改根 capability ⇒ 只有 capability 变',
      f4.groups.capability !== f1.groups.capability && f4.groups.shell === f1.groups.shell
      && f4.groups.upstream === f1.groups.upstream)

    /* 批 CU 的取代格：payload 组退役后 stepx 是 PC 侧夹具，**改它不许动这枚包的指纹**。
     * 这一格两个方向都有牙——重新把 stepx 收进任何进包组，它当场红。 */
    const d = fresh()
    put(d, 'stepx/prompts/report.md', '提示词 v2')
    put(d, 'stepx/lib/model.js', '// 新写的引擎库')
    const f5 = fingerprint({ root: d }).fp
    check('只改 stepx（PC 侧夹具，批 CU 后不进包）⇒ 聚合与四组全不动',
      f5.aggregate === f1.aggregate && GROUP_ORDER.every((g) => f5.groups[g] === f1.groups[g]))

    /* upstream（T-AGENT-CORE-1 阶段 A）：对方改一行 ⇒ 只有 upstream 与聚合变，且全组口径判 stale 并点名它；
     * 对方目录不在 ⇒ 整树判不了（unverifiable），不许被读成"没变"。 */
    const up1 = fresh()
    fs.writeFileSync(path.join(upstreamDirFor(up1), 'core', 'src', 'main', 'kotlin', 'Core.kt'), 'val core = 2')
    const fu = fingerprint({ root: up1 }).fp
    const vu = verdictOf(buildInfoOf(f1, {}), fu)
    check('上游改一字 ⇒ 只有 upstream 与聚合变，判 stale 且只点名 upstream',
      fu.groups.upstream !== f1.groups.upstream && fu.groups.shell === f1.groups.shell && fu.aggregate !== f1.aggregate
      && vu.verdict === 'stale' && JSON.stringify(vu.changedGroups) === '["upstream"]', vu.detail)
    const up2 = fresh()
    fs.rmSync(upstreamDirFor(up2), { recursive: true, force: true })
    const fu2 = fingerprint({ root: up2 }).fp
    const vu2 = verdictOf(buildInfoOf(f1, {}), fu2)
    check('上游目录不在场 ⇒ 不许 current（unverifiable，并点名缺的是 upstream）',
      fu2.incomplete && vu2.verdict === 'unverifiable' && /upstream/.test(vu2.detail), vu2.detail)

    /* 新增/删除文件也动指纹：不是"只 hash 旧名单"。 */
    const e = fresh()
    put(e, 'android/app/src/main/java/zcx/datainsight/ui/Extra.kt', 'val extra = 1')
    const f6 = fingerprint({ root: e }).fp
    check('shell 新增一个文件 ⇒ 指纹变（不是"只 hash 旧名单"）', f6.groups.shell !== f1.groups.shell)
    const e2 = fresh()
    fs.rmSync(path.join(e2, 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml'))
    const f7 = fingerprint({ root: e2 }).fp
    check('shell 删一个文件 ⇒ 指纹变', f7.groups.shell !== f1.groups.shell)
    const soTree = fresh()
    const soBase = fingerprint({ root: soTree }).fp
    put(soTree, 'android/app/src/main/jniLibs/arm64-v8a/libdilocal.so', 'so-v1')
    const fso = fingerprint({ root: soTree }).fp
    check('改原生库 .so ⇒ shell 与聚合变（jniLibs 不能漏出构建来源）',
      fso.groups.shell !== soBase.groups.shell && fso.aggregate !== soBase.aggregate)
    put(soTree, 'android/prebuilt/mnn/jni/local_llm_jni.cpp', '// jni v2')
    const fjni = fingerprint({ root: soTree }).fp
    check('改 JNI 源码 ⇒ shell 与聚合变（prebuilt/mnn/jni 在 shell 组）',
      fjni.groups.shell !== fso.groups.shell && fjni.aggregate !== fso.aggregate)

    /* 时间戳不参与：抹新旧 mtime 判不出任何东西（红③）。 */
    const g = fresh()
    const themeRel = 'android/app/src/main/java/zcx/datainsight/ui/Theme.kt'
    const before = fingerprint({ root: g }).fp
    const day = 86400
    fs.utimesSync(path.join(g, themeRel), new Date(Date.now() - day * 1000), new Date(Date.now() - day * 1000))
    const after = fingerprint({ root: g }).fp
    check('只把 mtime 抹到昨天 ⇒ 指纹不变（所以 mtime 不能当身份）', before.aggregate === after.aggregate)

    /* 排除审计：生成物 / 用户数据 / 本机运行物一律不许进清单。 */
    /* 排除审计：探针一律落在**真的会被扫的目录里面**（shell 的 java/ 与 res/）。
     * 批 CU 前这几样摆在 assets/ 与 stepx/.data/ 下，而那两处本来就不在任何组的 dirs 里
     * ⇒ 那半条断言是恒真的。挪进扫描面之后，SKIP_DIRS 与 SECRET_RES 才真的被量到。 */
    const h = fresh()
    const javaDir = 'android/app/src/main/java/zcx/datainsight'
    put(h, `${javaDir}/assets/generated.json`, '生成的资产')
    put(h, `${javaDir}/build/tmp.txt`, '构建中间物')
    put(h, `${javaDir}/.data/secret-table.csv`, '用户数据')
    put(h, `${javaDir}/runs/old.log`, '日志')
    put(h, 'android/artifacts/DataInsight-9.9.9.apk', '产物')
    const listH = listInputs({ root: h })
    const allRels = Object.values(listH.groups).flat()
    const leaked = allRels.filter((r) => /assets\/|\/build\/|artifacts\/|\.data\/|\.log$|local\.properties/.test(r))
    check('生成物/用户数据/日志/本机配置不进指纹清单', listH.secrets.length === 0 && leaked.length === 0,
      leaked.length ? leaked.join('、') : `${allRels.length} 项清单干净`)

    /* 秘密形状命中清单 ⇒ 出声抛错，不静默少算。 */
    const i = fresh()
    put(i, 'android/app/src/main/java/debug.keystore', 'PKCS12')
    let threw = ''
    try {
      fingerprint({ root: i })
    } catch (err) {
      threw = err.message
    }
    check('清单里混进 keystore ⇒ 直接抛错（不许静默跳过）', /debug\.keystore/.test(threw), threw.slice(0, 46))

    /* 名字黑名单的正面一格：本机 SDK 配置命中形状 ⇒ 进 secrets 而不是进清单。
     * 只断言"清单里没有它"是反方向判据——名单整条被摘掉时它照样绿（C-023 那一族）。 */
    const lp = fresh()
    put(lp, 'android/app/src/main/res/values/local.properties', 'sdk.dir=..')
    const lpList = listInputs({ root: lp })
    check('local.properties 命中名字黑名单 ⇒ 记进 secrets 且不进清单（两侧各数一遍）',
      lpList.secrets.includes('android/app/src/main/res/values/local.properties')
      && !Object.values(lpList.groups).flat().includes('android/app/src/main/res/values/local.properties'))

    /* 公共证书必须在清单里：真树第一跑就撞过 `.pem` 一刀切把 CA 束算漏。
     * 运行时组退役后这一格改在扫描面内自造一份——口径本身没变，仍要有人量。 */
    const certTree = fresh()
    put(certTree, `${javaDir}/certs/cert.pem`, '-----BEGIN CERTIFICATE-----\n公共 CA 束\n-----END CERTIFICATE-----\n')
    check('公共证书 cert.pem 算输入、没被名字黑名单剔掉',
      listInputs({ root: certTree }).groups.shell.includes(`${javaDir}/certs/cert.pem`))

    /* 内容真是私钥 ⇒ 抛错（比名字更狠，与 audit-apk 的私钥块形状同源）。 */
    const pk = fresh()
    put(pk, `${javaDir}/etc/openssl.cnf`, '-----BEGIN RSA PRIVATE KEY-----\nMIIB\n')
    let pkThrew = ''
    try {
      fingerprint({ root: pk })
    } catch (err) {
      pkThrew = err.message
    }
    check('文件头是私钥块 ⇒ 直接抛错（私钥不进指纹）', /PRIVATE KEY|私钥块/.test(pkThrew), pkThrew.slice(0, 52))

    /* 无循环哈希：随包 build-info 落在 assets 里，写完再采一次指纹必须不动。 */
    const j = fresh()
    const jBefore = fingerprint({ root: j }).fp.aggregate
    put(j, 'android/app/src/main/assets/build-info.json', JSON.stringify(buildInfoOf(fingerprint({ root: j }).fp, {})))
    const jAfter = fingerprint({ root: j }).fp.aggregate
    check('写了随包 build-info 再采集 ⇒ 聚合指纹不动（无循环哈希）', jBefore === jAfter)

    /* 核验四态（批 CU 前是五态，wrong-abi 随 ABI 维度退役）。 */
    const k = fresh()
    const kfp = fingerprint({ root: k }).fp
    const kinfo = buildInfoOf(kfp, {})
    const vCur = verdictOf(kinfo, kfp)
    check('同批输入互相对账 ⇒ current', vCur.verdict === 'current', vCur.detail)
    put(k, themeRel, 'val t = 99')
    const vStale = verdictOf(kinfo, fingerprint({ root: k }).fp)
    check('源码改了再拿旧证据 ⇒ stale 且点名 shell', vStale.verdict === 'stale' && (vStale.changedGroups ?? []).includes('shell'))
    check('没有 build-info ⇒ unknown-source（不显示通过）', verdictOf(null, kfp).verdict === 'unknown-source')
    check('schema 不认 ⇒ unknown-source（不猜字段）', verdictOf({ schema: '别的' }, kfp).verdict === 'unknown-source')
    /* 批 CU 的升版负例：/1 的旧证据不许被新尺子读成"对得上"。 */
    check('旧 schema（/1）的证据 ⇒ unknown-source（升版后旧包只说来源未知）',
      verdictOf({ ...kinfo, schema: 'datainsight-build-info/1' }, kfp).verdict === 'unknown-source')
    const m = fresh()
    fs.rmSync(path.join(m, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'))
    const vUnver = verdictOf(kinfo, fingerprint({ root: m }).fp)
    check('点名必需文件不在场 ⇒ unverifiable（判不了就明说，不冒充 current）',
      vUnver.verdict === 'unverifiable', vUnver.detail.slice(0, 52))

    /* ---------------- 随包证据与包字节互认（卡片第 6–7 步：六类负例都不许冒 current） ----------------
     * 上面验的是"指纹动不动得了"，这里验的是 device-check 那条链：`evidenceForApk`（哪份证据配得上
     * 这枚包）→ `verdictOf`（证据与当前树对不对得上）。六类负例逐个喂，**只让它该红的红**。
     * 合成树里造"包 + sidecar"一对：APK 是任意字节，sidecar 记的就是这枚字节的 sha256。 */
    const packPair = (tree, { name = 'DataInsight-9.9.9.apk', bytes = 'APK-BYTES-v1', writeSidecar = true } = {}) => {
      put(tree, `android/artifacts/${name}`, bytes)
      const apkFull = path.join(tree, 'android', 'artifacts', name)
      const fp = fingerprint({ root: tree }).fp
      if (writeSidecar) {
        const info = buildInfoOf(fp, { apk: { sha256: sha256File(apkFull), bytes: fs.statSync(apkFull).size } })
        fs.mkdirSync(path.dirname(sidecarPathFor(apkFull, tree)), { recursive: true })
        fs.writeFileSync(sidecarPathFor(apkFull, tree), `${JSON.stringify(info, null, 2)}\n`)
      }
      return { apkFull, fp, name }
    }
    const fromApk = (tree, apkFull) => {
      const ev = evidenceForApk(apkFull, { root: tree })
      return ev.info ? verdictOf(ev.info, fingerprint({ root: tree }).fp) : { verdict: 'unknown-source', detail: ev.why }
    }
    const q = fresh()
    const q1 = packPair(q)
    check('包与 sidecar 字节互认 ⇒ current（来源核对的正路径）', fromApk(q, q1.apkFull).verdict === 'current')
    put(q, themeRel, 'val t = 2')
    check('负例① 只改 Kotlin ⇒ 旧证据判 stale 且点名 shell',
      fromApk(q, q1.apkFull).verdict === 'stale' && (fromApk(q, q1.apkFull).changedGroups ?? []).includes('shell'))
    const q2 = fresh()
    const q2pair = packPair(q2)
    put(q2, 'DataInsight.capability.json', '{"capabilities":["y"]}')
    check('负例② 只改根 capability ⇒ stale 且只点名 capability（旧口径的 mtime 判据看不见它）',
      fromApk(q2, q2pair.apkFull).verdict === 'stale'
      && (fromApk(q2, q2pair.apkFull).changedGroups ?? []).join() === 'capability')
    const q3 = fresh()
    const q3pair = packPair(q3)
    put(q3, 'stepx/prompts/report.md', '提示词 v2')
    check('负例③ 只改 stepx（PC 侧夹具）⇒ 包侧仍 current（批 CU 后它不是这枚包的输入）',
      fromApk(q3, q3pair.apkFull).verdict === 'current')
    const q4 = fresh()
    const q4pair = packPair(q4)
    const q4sc = sidecarPathFor(q4pair.apkFull, q4)
    fs.writeFileSync(q4sc, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(q4sc, 'utf8')), schema: 'datainsight-build-info/1' }, null, 2)}\n`)
    check('负例④ 旧 schema（/1）的 sidecar ⇒ unknown-source（不是 stale，也不是 current）',
      fromApk(q4, q4pair.apkFull).verdict === 'unknown-source')
    const q5 = fresh()
    const q5pair = packPair(q5)
    put(q5, themeRel, 'val t = 3')
    const q5Stale = fromApk(q5, q5pair.apkFull)
    fs.utimesSync(q5pair.apkFull, new Date(), new Date(Date.now() + 3600_000))
    check('负例⑤ 把旧包 mtime 抹到"未来" ⇒ 照样 stale（时间不是身份，D-003 只能当早期提示）',
      q5Stale.verdict === 'stale' && fromApk(q5, q5pair.apkFull).verdict === 'stale')
    const q6 = fresh()
    const q6pair = packPair(q6, { writeSidecar: false })
    check('负例⑥ 缺 sidecar ⇒ unknown-source 且不进通过（旧包只说"来源无法核对"）',
      fromApk(q6, q6pair.apkFull).verdict === 'unknown-source')
    /* 证据配不上包：三种"手上这枚包其实没有证据"的形态都得说 unknown-source。 */
    const r = fresh()
    const r1 = packPair(r, { name: 'A.apk', bytes: 'A 这枚包' })
    put(r, 'android/artifacts/B.apk', 'B 是另一枚包')
    const bApk = path.join(r, 'android', 'artifacts', 'B.apk')
    check('A 的证据配得上 A；同一棵树里的 B 没有配得上的证据 ⇒ 只有 B unknown（不是整棵树一起判不了）',
      fromApk(r, r1.apkFull).verdict === 'current' && fromApk(r, bApk).verdict === 'unknown-source',
      (fromApk(r, bApk).detail ?? '').slice(0, 40))
    const r2 = fresh()
    const r2apk = path.join(r2, 'android', 'artifacts', 'C.apk')
    put(r2, 'android/artifacts/C.apk', 'C 这枚包')
    const r2fp = fingerprint({ root: r2 }).fp
    fs.mkdirSync(path.dirname(sidecarPathFor(r2apk, r2)), { recursive: true })
    // 随包件形状：apk 字段为 null（包不能哈希自己）——它说不出"我描述的是哪一枚包"。
    fs.writeFileSync(sidecarPathFor(r2apk, r2), `${JSON.stringify(buildInfoOf(r2fp, { apk: null }), null, 2)}\n`)
    check('拿随包件（apk:null）当来源证据 ⇒ 不认：它配不上具体一枚包',
      evidenceForApk(r2apk, { root: r2 }).info === null && /身份/.test(evidenceForApk(r2apk, { root: r2 }).why))
    put(r2, 'android/artifacts/C.apk.build-info.json', '{ 不是 JSON')
    check('sidecar 读不出 JSON ⇒ unknown-source（坏证据不等于没证据，但同样判不了来源）',
      fromApk(r2, r2apk).verdict === 'unknown-source')
    /* 批 AH：**发现**也要按哈希。真机第九轮的实况形状——出包脚本把 gradle 原名那枚复制成
     * `DataInsight-<ver>.apk` 之后再落 sidecar，而回归装的是原名那枚；两枚字节相同，
     * 但按名字找不到证据 ⇒ D-119 报 unknown-source，明明手上有配得上的证据。 */
    const v = fresh()
    packPair(v, { name: 'DataInsight-9.9.9.apk', bytes: '改名之后的那一枚' })
    // 同一份字节，另一个名字（gradle 的原名 app-debug.apk，它自己没有 sidecar）
    put(v, 'android/app/build/outputs/apk/debug/app-debug.apk', '改名之后的那一枚')
    const vAlias = path.join(v, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
    const vEv = evidenceForApk(vAlias, { root: v })
    check('异名同字节 ⇒ 按包哈希也能认上那份证据，并说清是"按哈希配对"（批 AH 的正例）',
      vEv.info !== null && vEv.matchedBy === 'by-hash' && /按包字节 SHA-256/.test(vEv.why)
      && vEv.lookedAt.includes('DataInsight-9.9.9.apk.build-info.json')
      && fromApk(v, vAlias).verdict === 'current', String(vEv.why).slice(0, 46))
    const w = fresh()
    packPair(w, { name: 'DataInsight-9.9.9.apk', bytes: '配不上的旧字节' })
    put(w, 'android/app/build/outputs/apk/debug/app-debug.apk', '这一轮新打的字节')
    const wAlias = path.join(w, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
    const wEv = evidenceForApk(wAlias, { root: w })
    check('扫过别处也没有配得上的证据 ⇒ 仍 unknown-source，且话里带上"又扫了几份"（扫描不放宽判定）',
      wEv.info === null && /又扫了 artifacts 里 1 份/.test(wEv.why) && /没有一份记的包字节与手上这枚逐字相等/.test(wEv.why),
      String(wEv.why).slice(0, 60))
    const x = fresh()
    const xApk = path.join(x, 'android', 'artifacts', 'Y.apk')
    put(x, 'android/artifacts/Y.apk', 'Y 这枚包')
    const xSha = sha256File(xApk, xApk)
    const xFp = fingerprint({ root: x }).fp
    fs.mkdirSync(path.dirname(sidecarPathFor(xApk, x)), { recursive: true })
    // 两份证据都声称是同一枚包（Y 自己没有同名 sidecar），但聚合不同 ⇒ 无从确定，不许挑一份来凑绿
    for (const [n, agg] of [['X.apk.build-info.json', 'a'.repeat(64)], ['X-copy.apk.build-info.json', 'b'.repeat(64)]]) {
      fs.writeFileSync(path.join(x, 'android', 'artifacts', n), `${JSON.stringify({
        ...buildInfoOf(xFp, { apk: null }), aggregate: agg, apk: { sha256: xSha },
      }, null, 2)}\n`)
    }
    const xEv = evidenceForApk(xApk, { root: x })
    check('两份 sidecar 都声称是同一枚而聚合不同 ⇒ 判"无从确定"，不挑一份来凑绿',
      xEv.info === null && /聚合互不相同/.test(xEv.why) && /a{12}|b{12}|X\.apk|X-copy/.test(xEv.why),
      String(xEv.why).slice(0, 64))
    /* 相同输入要认得出彼此（卡片第 7 步后半句）：两棵内容逐字相同的树、两枚字节不同的包。 */
    const s = fresh()
    const sPair = packPair(s, { bytes: '打包顺序 A' })
    const t = fresh()
    const tPair = packPair(t, { bytes: '打包顺序 B' })
    check('相同输入的两棵树 ⇒ 聚合逐字相同（同一批输入互相认得出）', sPair.fp.aggregate === tPair.fp.aggregate)
    check('同源但字节不同的两枚包 ⇒ 各自的证据配各自的包，来源都判 current',
      fromApk(s, sPair.apkFull).verdict === 'current' && fromApk(t, tPair.apkFull).verdict === 'current'
      && evidenceForApk(sPair.apkFull, { root: s }).apkSha256 !== evidenceForApk(tPair.apkFull, { root: t }).apkSha256)

    /* 尺子不进包（本轮由真树取证发现的口径分界，见 PACKAGE_GROUPS 上面那段）：只改 criteria
     * 就把包判成"过期"，等于每改一行测试代码就要重打一次 42MB 的包，而那次的包字节一模一样；
     * 反过来把它当"什么都没变"又把本轮到底用的哪把尺子藏掉了。两个方向都要有牙。 */
    const u = fresh()
    const uPair = packPair(u)
    const uInfo = evidenceForApk(uPair.apkFull, { root: u }).info
    put(u, 'android/ci-probe.mjs', '// probe v2')
    const uFp = fingerprint({ root: u }).fp
    const uPkg = packageVerdictOf(uInfo, uFp)
    check('只改判据代码（criteria 不进 APK）⇒ 包侧仍 current，但 criteriaDrift 出声',
      uPkg.verdict === 'current' && uPkg.criteriaDrift === true, uPkg.detail.slice(0, 46))
    check('同一份证据换全四组口径去问 ⇒ 仍 stale（两个问题各有各的尺子，不许互相顶）',
      verdictOf(uInfo, uFp).verdict === 'stale')
    const u2 = fresh()
    const u2pair = packPair(u2)
    put(u2, themeRel, 'val t = 7')
    put(u2, 'android/ci-probe.mjs', '// probe v3')
    const u2v = packageVerdictOf(evidenceForApk(u2pair.apkFull, { root: u2 }).info, fingerprint({ root: u2 }).fp)
    check('进包组和尺子同时变 ⇒ 仍 stale，点名的只有进包那组（criteria 不混进来当证据）',
      u2v.verdict === 'stale' && (u2v.changedGroups ?? []).join() === 'shell' && u2v.criteriaDrift === true)

    /* 锁。三条都要测到：活持有者抢不动、死 pid 但没满最小窗口**照样抢不动**（命令行一次性
     * 调用踩的就是这条，见 ex12-fp-cli-1-lock-noop.txt）、满了窗口才出声回收。 */
    const lk = fresh()
    const first = lockAcquire({ owner: 'owner-a', root: lk })
    const second = lockAcquire({ owner: 'owner-b', root: lk })
    check('assets 锁：占用中第二次 acquire 必须失败（红④的并行互踩）', first.ok === true && second.ok === false,
      second.held ? `持有者 ${second.held.name}` : '')
    const lockPath = 'android/build/assets.lock/owner.json'
    const stamp = (msAgo) => new Date(Date.now() - msAgo).toISOString()
    put(lk, lockPath, JSON.stringify({ pid: 2_147_483_646, name: 'ghost', acquiredAt: stamp(0), minHoldMs: 30_000 }))
    const stillHeld = lockAcquire({ owner: 'owner-b', root: lk })
    check('assets 锁：持有者进程已退出但没满最小窗口 ⇒ 照样抢不动（一次性调用不再形同虚设）',
      stillHeld.ok === false && stillHeld.coolingMs > 0, `剩余 ${Math.ceil(stillHeld.coolingMs / 1000)}s`)
    put(lk, lockPath, JSON.stringify({ pid: 2_147_483_646, name: 'ghost', acquiredAt: stamp(60_000), minHoldMs: 30_000 }))
    const third = lockAcquire({ owner: 'owner-c', root: lk })
    check('assets 锁：持有者 pid 已死且过了窗口 ⇒ 出声回收并接管', third.ok === true && third.reclaimed?.name === 'ghost')
    put(lk, lockPath, JSON.stringify({ pid: 2_147_483_646, name: 'broken', acquiredAt: '不是时间' }))
    const junk = lockAcquire({ owner: 'owner-d', root: lk })
    check('assets 锁：记录读不出时间 ⇒ 不硬抢（要人显式 --force），不许当没锁', junk.ok === false)
    const forced = lockAcquire({ owner: 'owner-e', root: lk, force: true })
    check('assets 锁：--force 才接管坏记录，且把原持有者留在证据里',
      forced.ok === true && forced.forced === true && forced.reclaimed?.name === 'broken')
    const rel = lockRelease({ owner: 'owner-e', root: lk })
    check('assets 锁：release 后能再抢到', rel.ok === true && lockAcquire({ owner: 'owner-f', root: lk }).ok === true)
    lockRelease({ owner: 'owner-f', root: lk })
    /* 窗口参数被算成 NaN（CLI 第一跑就是这么进来的）：落盘的记录必须回到默认窗口，
     * 不能存成 null 让后面所有比较都成假。 */
    lockAcquire({ owner: 'nan-a', root: lk, minHoldMs: NaN })
    const nanRecord = JSON.parse(fs.readFileSync(path.join(lk, lockPath), 'utf8'))
    const nanTry = lockAcquire({ owner: 'nan-b', root: lk, minHoldMs: NaN })
    check('assets 锁：窗口参数是 NaN ⇒ 退回默认窗口并照样互斥（记录里不许存 null）',
      nanRecord.minHoldMs === MIN_HOLD_MS && nanTry.ok === false && nanTry.coolingMs > 0,
      `minHoldMs=${nanRecord.minHoldMs} 剩余 ${Math.ceil((nanTry.coolingMs ?? 0) / 1000)}s`)
    lockRelease({ owner: 'nan-a', root: lk })

    /* ---------------- 出包前的旧证据保全（卡片第 8 步「保存旧 XML/日志」） ----------------
     * clean 会删 app/build 的 XML、同名 APK/sidecar 会被这一轮覆盖，而且三处都在 gitignore 里。
     * 这条链要成立，得同时钉四件事：搬得走、认得出属于哪枚包、没得搬也不谎报、搬完不动指纹。 */
    const ar = fresh()
    put(ar, 'android/app/build/test-results/testDebugUnitTest/TEST-zcx.datainsight.SmokeTest.xml', '<testsuite tests="3" failures="0"/>')
    put(ar, 'android/app/build/reports/detekt/detekt.xml', '<checkstyle/>')
    put(ar, 'DataInsight-9.9.9.apk', 'APK-BYTES-OLD')
    const arFp = fingerprint({ root: ar }).fp
    const arSidecar = sidecarPathFor(path.join(ar, 'DataInsight-9.9.9.apk'), ar)
    fs.mkdirSync(path.dirname(arSidecar), { recursive: true })
    fs.writeFileSync(arSidecar, `${JSON.stringify(buildInfoOf(arFp, { apk: { sha256: sha256File(path.join(ar, 'DataInsight-9.9.9.apk')), bytes: 13 } }), null, 2)}\n`)
    const arch = archivePrevious({ root: ar, at: new Date('2026-10-29T08:00:00Z') })
    const archManifest = JSON.parse(fs.readFileSync(path.join(ar, arch.dir, 'manifest.json'), 'utf8'))
    check('保全把上一轮的 C2 XML 与 sidecar 一起搬走，且按相对路径落位（不写绝对路径）',
      arch.files.length === 3
      && arch.files.every((f) => !/^[A-Za-z]:|[\\]/.test(f.rel) && f.rel.startsWith('android/'))
      && arch.files.some((f) => f.rel.endsWith('TEST-zcx.datainsight.SmokeTest.xml'))
      && arch.files.some((f) => f.rel.endsWith('detekt.xml'))
      && arch.files.some((f) => f.rel.endsWith('.build-info.json'))
      && fs.existsSync(path.join(ar, arch.dir, 'app-build', 'test-results', 'testDebugUnitTest', 'TEST-zcx.datainsight.SmokeTest.xml')))
    check('保全文档认得出这批证据属于哪一枚包（APK 的 SHA-256 + 它当时的输入指纹，不是"某人的 xml 备份"）',
      arch.apk?.name === 'DataInsight-9.9.9.apk' && arch.apk.sha256 === sha256File(path.join(ar, 'DataInsight-9.9.9.apk'))
      && arch.prevEvidence?.sourceFingerprint === arFp.aggregate
      && arch.prevEvidence?.criteriaFingerprint === arFp.groups.criteria
      && archManifest.previousApk.sha256 === arch.apk.sha256)
    /* 旧包字节已被人换过 ⇒ 认不到来源。这时**照样要保**——证据没了更要留底，但不能装认得。 */
    put(ar, 'DataInsight-9.9.9.apk', 'APK-BYTES-TAMPERED')
    const arch2 = archivePrevious({ root: ar, at: new Date('2026-10-29T08:00:00Z') })
    check('旧包字节与 sidecar 对不上 ⇒ 仍保全，但 manifest 明说"认不到"（不许把无主证据写成有主）',
      arch2.files.length === 3 && arch2.prevEvidence === null && /不是同一份/.test(arch2.why)
      && arch2.dir !== arch.dir && JSON.parse(fs.readFileSync(path.join(ar, arch2.dir, 'manifest.json'), 'utf8')).previousEvidence === null)
    check('同一秒第二次保全不覆盖第一次（忽略目录里的取证不许静默覆盖，D5-T-089）',
      fs.existsSync(path.join(ar, arch.dir, 'manifest.json'))
      && JSON.parse(fs.readFileSync(path.join(ar, arch.dir, 'manifest.json'), 'utf8')).files.length === 3)
    const arEmpty = fresh()
    const arch3 = archivePrevious({ root: arEmpty, at: new Date('2026-10-29T09:00:00Z') })
    check('没有 app/build 也没有包 ⇒ 不抛错、files 为空、并如实记下"这次没有旧证据"（不造出空证据的样子）',
      arch3.files.length === 0 && arch3.apk === null && /没有 DataInsight-\*\.apk/.test(arch3.why)
      && fs.existsSync(path.join(arEmpty, arch3.dir, 'manifest.json')))
    const arFp2 = fingerprint({ root: ar }).fp
    check('保全动作本身不动输入指纹（落在 android/build/ 下：写证据不能把本轮构建判成无效）',
      arFp2.aggregate === arFp.aggregate && arFp2.groups.shell === arFp.groups.shell)
  } finally {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  }
  return { failures, total }
}

/* ------------------------------------------------------------------- 主流程 */

function argValue(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : undefined
}

/**
 * 数字参数一律现验：`Number(undefined)` 是 NaN，NaN 一路滚进 JSON 会存成 null，
 * 之后所有比较都成假——判据就靠"比较恰好不成立"拦着，是空证书的另一种形态。
 */
function numArg(name, { dflt = undefined, min = 0, int = false } = {}) {
  const raw = argValue(name)
  if (raw === undefined) return dflt
  const v = Number(raw)
  if (!Number.isFinite(v) || v < min || (int && !Number.isInteger(v))) {
    console.error(`[x] ${name} 要一个不小于 ${min} 的${int ? '整数' : '数字'}，给的是：${raw}`)
    process.exit(2)
  }
  return v
}

function fmt(fp) {
  const lines = [`聚合指纹：${fp.aggregate}`]
  for (const g of GROUP_ORDER) {
    const d = fp.details[g]
    lines.push(`  ${g.padEnd(10)} ${d.digest === 'ABSENT' ? '（整组缺席）' : `${d.digest.slice(0, 16)}…  ${d.files} 个文件`}`)
  }
  if (fp.absent.length) lines.push(`  缺席组：${fp.absent.join('、')}`)
  if (fp.missing.length) lines.push(`  缺件 ${fp.missing.length} 项：${fp.missing.slice(0, 6).join('、')}${fp.missing.length > 6 ? ' …' : ''}`)
  return lines.join('\n')
}

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/**
 * sidecar 的落位：**唯一的出处**。审计（audit-apk）和写侧（--write-build-info --sidecar）
 * 都调它——两边各拼一次路径的话，改名那天起证据就永远"没写"。
 * 只放产物名，不放绝对路径（审计/证据里不许出现绝对路径）。
 */
export const sidecarPathFor = (apkFile, root = REPO_ROOT) =>
  path.join(root, 'android', 'artifacts', `${path.basename(apkFile)}.build-info.json`)

/**
 * 从一枚 APK 出发，取回**描述它的那份**证据（EX-12 第 6 步；审计与 device-check 共用一把尺子）。
 *
 * 只认 sidecar，不认随包件：`assets/build-info.json` 的 `apk` 字段按设计是 null（包不能哈希自己），
 * 它说不出"我描述的是哪一枚包"——拿随包件当来源证据，等于任何一份旧 json 都配得上任何一枚包。
 * 身份只比**内容 SHA-256**：mtime 与包大小都不是身份（`touch` 一下旧包就"新鲜"，正是 D-003 那条
 * 时间戳判据单独撑不住、只能当早期提示的原因）。
 *
 * **批 AH 补的一段：发现也要按哈希，不能只按名字。** 上面那段说"身份只比内容 SHA-256"，可这个函数
 * 原来只去看 `<包名>.build-info.json` 那一个路径——于是"身份按哈希、发现按名字"两套口径并存，
 * 而真机第九轮当场把它照出来：`build-apk.ps1` 先把 `app-debug.apk` 复制成
 * `DataInsight-<versionName>.apk` 再落 sidecar（写侧的名字是**复制之后**那一枚），而 device-check 默认
 * 装的是 gradle 原名的 `app/build/outputs/apk/debug/app-debug.apk`；两枚文件逐字节同一枚（我按哈希
 * 核过，`db9bdcbc31b9…` 三处相同），D-119 却报 `unknown-source`——证据在场也配得上，只是名字找不到它。
 * 现在的顺序是：① 先按名（老行为，一字没改）；② 名字那份不在或读不出 ⇒ 扫 `android/artifacts/`
 * 里所有 `*.build-info.json`，按 `apk.sha256` 与手上这枚包的字节逐字相等来认。扫描**不放宽任何判定**：
 * 配不配得上仍然只比哈希，`apk` 字段为 null 的那些照样不认；多份都声称是同一枚而**聚合不同**时
 * 判"无从确定"，不挑一份来凑绿。
 *
 * @param {string} apkFile  APK 路径
 * @param {{sha256?:string|null, root?:string}} [opt]  sha256：已算好的包字节摘要（审计那边算过，别重复流式读 40MB）
 * @returns {{info:object|null, why:string, lookedAt:string, apkSha256:string|null, matchedBy?:string}}
 *   `info === null` ⇒ 这枚包的来源**无法核对**；`why` 写明查过哪里、为什么那份不算它的证据。
 *   这里只回答"证据配不配得上这枚包"，是不是当前源码由 `verdictOf(info, fp)` 接着判。
 */
export function evidenceForApk(apkFile, { sha256 = null, root = REPO_ROOT } = {}) {
  const sidecar = sidecarPathFor(apkFile, root)
  const lookedAt = path.relative(root, sidecar).replace(/\\/g, '/')
  let sha = sha256 ?? null
  if (!sha) {
    try {
      sha = sha256File(apkFile, apkFile)
    } catch (e) {
      return { info: null, why: `APK 字节读不出（${e.code ?? e.message}）：连手上这枚包长什么样都不知道，无从核对来源`, lookedAt, apkSha256: null }
    }
  }
  /* 按名那一路失败时的备选答案：先认歧义（两份都说是同一枚而聚合不同 ⇒ 不挑一份来凑绿），
   * 再认按哈希配到的那一份，都没有才回 null 让调用方拼原来的失败说法。 */
  const alt = (byHash) => {
    if (byHash.ambiguous) {
      return {
        info: null,
        why: `有两份证据都声称描述这枚包，但它们的聚合互不相同（${byHash.ambiguous.join(' / ')}）：无从确定哪一份是当场写下的，不挑一份来凑绿`,
        lookedAt, apkSha256: sha,
      }
    }
    return byHash.info ? { ...byHit(byHash, root), apkSha256: sha } : null
  }
  /* ① 按名：老行为，逐字保留（包括三种失败说法，历史日志才读得懂）。 */
  if (fs.existsSync(sidecar)) {
    const info = readJson(sidecar)
    if (!info) {
      const byHash = scanArtifactsForSha(root, sha, { skip: [sidecar] })
      return alt(byHash) ?? { info: null, why: `${lookedAt} 在场但读不出 JSON${byHash.scanned ? `；扫过另外 ${byHash.scanned} 份也没有配得上这枚字节的证据` : ''}`, lookedAt, apkSha256: sha }
    }
    if (!info.apk?.sha256) {
      const byHash = scanArtifactsForSha(root, sha, { skip: [sidecar] })
      return alt(byHash) ?? { info: null, why: `${lookedAt} 没记 APK 身份（那是随包件的形状，配不上具体一枚包）${byHash.scanned ? `；另扫 ${byHash.scanned} 份仍无` : ''}`, lookedAt, apkSha256: sha }
    }
    if (info.apk.sha256 !== sha) {
      /* ② 同名那份记的是**别的字节**：这在过去直接判无法核对，而真机第九轮的形状恰恰相反——
       *    配得上的那份存在，只是叫另一个名字。所以这里先按哈希再找一次，找到就如实说"按哈希配对"。 */
      const byHash = scanArtifactsForSha(root, sha, { skip: [sidecar] })
      return alt(byHash) ?? { info: null, why: `证据记的包与手上这枚不是同一份字节：证据 ${String(info.apk.sha256).slice(0, 16)}… / 实际 ${sha.slice(0, 16)}…${byHash.scanned ? `；再扫 ${byHash.scanned} 份也没有配得上的` : ''}`, lookedAt, apkSha256: sha }
    }
    return { info, why: '', lookedAt, apkSha256: sha, matchedBy: 'by-name' }
  }
  const byHash = scanArtifactsForSha(root, sha, { skip: [] })
  return alt(byHash) ?? {
    info: null,
    why: `${lookedAt} 不在场——没有随包证据，这枚包的来源无法核对（不许当作当前源码产物）` +
      (byHash.scanned ? `；按批 AH 又扫了 artifacts 里 ${byHash.scanned} 份 sidecar，没有一份记的包字节与手上这枚逐字相等` : ''),
    lookedAt, apkSha256: sha,
  }
}

/**
 * 扫 `android/artifacts/` 里所有 `*.build-info.json`，按**包字节哈希**认那一份配得上这枚包。
 * 只做"发现"，不改"判定"：`apk` 字段缺席或为 null 的一律跳过（随包件形状说不出是哪一枚包）。
 * 多份都声称是同一枚时：聚合逐字相同 ⇒ 认（同一份证据的副本）；聚合不同 ⇒ **无从确定**，返回 null
 * 并把两枚聚合都写进 `ambiguous`——挑一份来凑绿是这一族最坏的坏法。
 */
function scanArtifactsForSha(root, sha, { skip = [] } = {}) {
  const dir = path.join(root, 'android', 'artifacts')
  const out = { info: null, file: null, scanned: 0, ambiguous: null }
  let names = []
  try { names = fs.readdirSync(dir) } catch { return out }
  const skipSet = new Set(skip.map((p) => path.resolve(p)))
  const hits = []
  for (const n of names.filter((x) => x.endsWith('.build-info.json'))) {
    const full = path.join(dir, n)
    if (skipSet.has(path.resolve(full))) continue
    out.scanned += 1
    const info = readJson(full)
    if (!info || !info.apk?.sha256) continue
    if (info.apk.sha256 !== sha) continue
    hits.push({ full, info })
  }
  if (hits.length === 1) { out.info = hits[0].info; out.file = hits[0].full; return out }
  if (hits.length > 1) {
    const aggs = [...new Set(hits.map((h) => String(h.info.aggregate ?? '')))]
    if (aggs.length === 1) { out.info = hits[0].info; out.file = hits[0].full; out.multi = hits.map((h) => path.basename(h.full)); return out }
    out.ambiguous = hits.map((h) => `${path.basename(h.full)}→${String(h.info.aggregate ?? '(无)').slice(0, 12)}…`)
    return out
  }
  return out
}

/** 把"按哈希配对"这件事写成看得见的读数——**不许假装它是按名找到的**。 */
function byHit(byHash, root) {
  const rel = path.relative(root, byHash.file).replace(/\\/g, '/')
  return {
    info: byHash.info,
    why: `按名没找到配得上的证据，按包字节 SHA-256 在 ${rel} 里认上了同一枚（批 AH：身份与发现同一把尺子）` +
      (byHash.multi ? `；另有同款副本 ${byHash.multi.join('、')}，聚合逐字相同` : ''),
    lookedAt: rel,
    matchedBy: 'by-hash',
  }
}

/**
 * 上一轮证据的保全（EX-12 第 8 步：出包前先保存旧 XML/日志）。
 *
 * 为什么必须专门做这件事：`gradle clean` 连上一轮的 C2 XML 一起删，根目录同名 APK 被
 * `Copy-Item -Force` 覆盖，同名 sidecar 被重写——**三处全在 gitignore 里，没有任何一步会
 * 告诉你"刚才那轮的证据没了"**（D5-T-089：忽略目录里的取证不许静默覆盖）。等到想回答
 * "上一个包是哪批源码打的、当时 C2 过没过"，盘上只剩新一轮的字节。
 *
 * 保什么：`android/app/build/**` 下的 `.xml`（测试与 detekt 报告）+ 上一枚包的同名 sidecar
 * （它是旧包唯一的身份凭据，新一轮一定重写同名那份）。
 * 不保什么：**APK 字节**（产物不入库不入树，往忽略目录再复制一份 60MB 只会造出一个
 * 看起来可分发的包）；设备侧 `device-check-*.log/.png` 自带时间戳，本来就不覆盖。
 * 旧包靠 `sha256 + sidecar` 这两个字段重新指认，不靠文件还在。
 *
 * 落位固定在 `android/build/evidence/<stamp>/`——那个目录不参与输入指纹，所以保全动作
 * 不会把本轮构建判成无效（selfTest 里"保全动作本身不动输入指纹"就是钉这一条的）。
 * 没有可保的东西**不是错误**：如实写 `files: []` 与一句为什么，照常 exit 0。
 *
 * @param {{root?:string, at?:Date}} [opt]
 * @returns {{dir:string, files:Array<{rel:string,bytes:number,sha256:string}>, apk:object|null, prevEvidence:object|null, why:string, note:string}}
 */
export function archivePrevious({ root = REPO_ROOT, at = new Date() } = {}) {
  const walk = (dir, rel, out) => {
    if (!fs.existsSync(dir)) return out
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${f.name}` : f.name
      if (f.isDirectory()) walk(path.join(dir, f.name), r, out)
      else if (f.name.endsWith('.xml')) out.push({ rel: r, full: path.join(dir, f.name) })
    }
    return out
  }
  const appBuild = path.join(root, 'android', 'app', 'build')
  const found = []
  for (const scope of ['test-results', 'reports']) {
    for (const f of walk(path.join(appBuild, scope), scope, [])) {
      found.push({ ...f, shown: `android/app/build/${f.rel}` })
    }
  }
  /* 上一枚包：靠"根目录还在不在 + 同名 sidecar 配不配得上它"来认，不靠 mtime 猜身份
     （mtime 只用来在多个 APK 里挑"最近那一轮交付的"，身份仍然是 SHA-256）。 */
  const apks = fs.readdirSync(root).filter((f) => /^DataInsight-.*\.apk$/.test(f))
    .map((f) => ({ f, m: fs.statSync(path.join(root, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m)
  let apk = null
  let why = ''
  let prevEvidence = null
  let sidecarCopy = null
  if (!apks.length) {
    why = '根目录没有 DataInsight-*.apk：上一轮没有交付过包（或包已被手工移走），这批 XML 认不到主人'
  } else {
    const apkFull = path.join(root, apks[0].f)
    const ev = evidenceForApk(apkFull, { root })
    apk = { name: apks[0].f, sha256: ev.apkSha256, bytes: fs.statSync(apkFull).size }
    if (!ev.info) {
      why = `上一枚包认不到证据：${ev.why}`
    } else {
      prevEvidence = {
        sourceFingerprint: ev.info.aggregate ?? null,
        criteriaFingerprint: ev.info.groups?.criteria ?? null,
        groupFiles: ev.info.files ?? null,
      }
    }
    /* sidecar **认得到认不到都要保**：它是旧包唯一的身份凭据，而这一轮一定会重写同名那一份。
       对不上号的那份更是现场——"当时它和手上这枚包不是同一份字节"这句话，只有把旧 sidecar 留下来才说得出。 */
    const sc = sidecarPathFor(apkFull, root)
    if (fs.existsSync(sc)) sidecarCopy = path.relative(root, sc).replace(/\\/g, '/')
  }

  const base = path.join(root, 'android', 'build', 'evidence')
  const stamp = `${at.getFullYear()}${String(at.getMonth() + 1).padStart(2, '0')}${String(at.getDate()).padStart(2, '0')}-${String(at.getHours()).padStart(2, '0')}${String(at.getMinutes()).padStart(2, '0')}${String(at.getSeconds()).padStart(2, '0')}`
  let dest = path.join(base, stamp)
  for (let n = 2; fs.existsSync(dest); n += 1) dest = path.join(base, `${stamp}-${n}`)
  fs.mkdirSync(dest, { recursive: true })

  const files = []
  /* 逐个文件的 SHA-256 只是"这份副本没被动过"的加分项：算不出来（读不了、或命中私钥块守卫）
     就记 null 并把原因留在 sha256Error——保全已经复制完了，不该因为摘要算不出而整轮出包失败。 */
  const digest = (p, label) => {
    try {
      return { sha256: sha256File(p, label) }
    } catch (e) {
      return { sha256: null, sha256Error: String(e.code ?? e.message).slice(0, 80) }
    }
  }
  for (const f of found) {
    const to = path.join(dest, 'app-build', f.rel.split('/').join(path.sep))
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(f.full, to)
    files.push({ rel: f.shown, bytes: fs.statSync(f.full).size, ...digest(f.full, f.shown) })
  }
  if (sidecarCopy) {
    const to = path.join(dest, 'sidecar', path.basename(sidecarCopy))
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(path.join(root, sidecarCopy), to)
    files.push({ rel: sidecarCopy, bytes: fs.statSync(path.join(root, sidecarCopy)).size, ...digest(path.join(root, sidecarCopy), sidecarCopy) })
  }

  const manifest = {
    schema: 'datainsight-evidence-archive/1',
    takenAt: at.toISOString(),
    reason: 'gradle clean 会删上一轮的 C2 XML；同名 APK 与同名 sidecar 会被这一轮覆盖',
    previousApk: apk,
    previousEvidence: prevEvidence,
    whyNoPreviousEvidence: apk || prevEvidence ? (why || null) : why,
    files,
    note: 'APK 字节不复制（产物不入库不入树）；旧包靠 previousApk.sha256 + sidecar 副本重新指认',
  }
  writeReadOnlyJson(path.join(dest, 'manifest.json'), manifest)
  return {
    dir: path.relative(root, dest).replace(/\\/g, '/'),
    files,
    apk,
    prevEvidence,
    why: why || '',
    note: manifest.note,
  }
}

/** 写只读证据：Windows 上重跑前要先解掉只读位，否则第二次写直接 EPERM。 */
export function writeReadOnlyJson(dest, obj) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  if (fs.existsSync(dest)) {
    try {
      fs.chmodSync(dest, 0o644)
    } catch { /* 解不掉也继续，下面写失败自有报错 */ }
  }
  fs.writeFileSync(dest, `${JSON.stringify(obj, null, 2)}\n`)
  try {
    fs.chmodSync(dest, 0o444)
  } catch { /* 只读位只是加分，拿不到不影响证据成立 */ }
}

/**
 * 只把**守卫类**错误转成干净的 exit 2（读不出的 ABI、混进清单的禁止材料/私钥块）；
 * 其它异常照旧抛栈——把自己的 bug 伪装成"判据不通过"是最难查的一种失真。
 */
const GUARD_ERRORS = /^(禁止材料进了输入清单|私钥块进了输入清单)/

function main() {
  try {
    run()
  } catch (e) {
    if (!GUARD_ERRORS.test(e.message)) throw e
    console.error(`[x] ${e.message}`)
    process.exit(2)
  }
}

function run() {
  const argv = process.argv

  if (argv.includes('--selftest')) {
    console.log('== 输入指纹·判据自证（合成树，不碰本仓）==')
    const { failures, total } = selfTest()
    if (failures.length) {
      console.error(`\n[x] 自证未通过（${failures.length}/${total}）：${failures.join('；')}`)
      process.exit(1)
    }
    console.log(`== 自证通过：${total}/${total} ==`)
    process.exit(0)
  }

  if (argv.includes('--lock')) {
    const verb = argValue('--lock')
    const owner = argValue('--owner')
    const ownerPid = numArg('--owner-pid', { dflt: undefined, min: 1, int: true })
    const waitMs = numArg('--wait', { dflt: 0 })
    const minHoldMs = numArg('--min-hold', { dflt: MIN_HOLD_MS })
    const force = argv.includes('--force')
    if (verb === 'acquire') {
      const r = lockAcquire({ owner, ownerPid, waitMs, minHoldMs, force })
      if (r.ok) {
        if (r.reclaimed) {
          console.log(`[!] 陈旧锁回收：原持有者 pid=${r.reclaimed.pid}（${r.reclaimed.name} @ ${r.reclaimed.acquiredAt}）` +
            `${r.forced ? '——本轮 --force 强抢' : ' 已死且过了最小窗口'}`)
        }
        console.log(`[ok] assets 锁已占用：android/build/assets.lock/owner.json（owner=${r.owner.name}，pid=${r.owner.pid}）`)
        process.exit(0)
      }
      console.error(`[x] assets 锁被占：pid=${r.held.pid} ${r.held.name} 自 ${r.held.acquiredAt}` +
        `（${pidAlive(r.held.pid) ? '持有者活着' : '持有者已退'}）`)
      if (r.coolingMs > 0) {
        console.error(`    最小持有窗口还剩 ${Math.ceil(r.coolingMs / 1000)}s——一次性调用靠这段时间保住互斥`)
        console.error('    确信上一轮是崩了要立刻抢回来：加 --force（会把原持有者留在回收记录里）')
      }
      console.error('    两个出包入口共用 app/src/main/assets，不许并行出包（EX-12 第 3 步）；等它跑完，或给 --wait <ms>')
      process.exit(1)
    }
    if (verb === 'release') {
      const r = lockRelease({ owner })
      if (!r.ok) {
        console.error(`[x] 释放失败：锁不是我占的（pid=${r.held.pid} ${r.held.name}）`)
        process.exit(1)
      }
      console.log('[ok] assets 锁已释放')
      process.exit(0)
    }
    const cur = lockStatus()
    console.log(cur
      ? `锁在：pid=${cur.pid} ${cur.name} 自 ${cur.acquiredAt}` +
        `（${cur.alive ? '持有者活着' : `持有者已死${cur.coolingMs > 0 ? `，窗口还剩 ${Math.ceil(cur.coolingMs / 1000)}s` : '，下次 acquire 会出声回收'}`}）`
      : '锁不在场')
    process.exit(0)
  }

  if (argv.includes('--compare')) {
    const i = argv.indexOf('--compare')
    const [aPath, bPath] = [argv[i + 1], argv[i + 2]]
    if (!aPath || !bPath) {
      console.error('[x] --compare 要两份快照路径')
      process.exit(2)
    }
    const a = readJson(aPath)
    const b = readJson(bPath)
    if (!a || !b) {
      console.error(`[x] 快照读不出：${!a ? aPath : bPath}`)
      process.exit(2)
    }
    const same = a.aggregate === b.aggregate
    console.log(same
      ? `[ok] 构建前后输入指纹相同：${a.aggregate}`
      : `[x] 构建期间输入变了：${a.aggregate} → ${b.aggregate}`)
    for (const g of GROUP_ORDER) {
      if ((a.groups ?? {})[g] !== (b.groups ?? {})[g]) console.log(`  变的组：${g}`)
    }
    process.exit(same ? 0 : 1)
  }

  if (argv.includes('--archive-previous')) {
    const r = archivePrevious()
    console.log(`[ok] 上一轮证据已保全：${r.dir}（${r.files.length} 个文件）`)
    if (r.apk) {
      console.log(`  上一枚包：${r.apk.name}  身份 ${String(r.apk.sha256).slice(0, 16)}… ${(r.apk.bytes / 1048576).toFixed(1)}MB`)
      console.log(r.why
        ? `  [!] 证据认不到它：${r.why}`
        : `  证据认得到它：source=${String(r.prevEvidence.sourceFingerprint).slice(0, 16)}… criteria=${String(r.prevEvidence.criteriaFingerprint).slice(0, 16)}…`)
    } else {
      console.log(`  [!] ${r.why}`)
    }
    if (!r.files.length) console.log('  [!] 没有可保的 XML 证据（上一轮没跑过 C2，或已被上一轮 clean 删掉）：仍写了 manifest 记下"这次没有旧证据"')
    console.log(`  ${r.note}`)
    process.exit(0)
  }

  if (argv.includes('--snapshot')) {
    const raw = argValue('--snapshot')
    if (!raw) {
      console.error('[x] --snapshot 要一个落盘路径（放 android/build/ 下：那个目录不参与指纹）')
      process.exit(2)
    }
    const out = path.resolve(raw)
    const { fp } = fingerprint({})
    writeReadOnlyJson(out, fp)
    console.log(`[ok] 输入快照落盘：${out}\n${fmt(fp)}`)
    if (fp.incomplete) {
      console.error('[x] 输入不完整（有组缺席或缺件）：这份快照不可用于"本轮构建有效"判定')
      process.exit(2)
    }
    process.exit(0)
  }

  if (argv.includes('--write-build-info')) {
    const inPackage = argv.includes('--in-package')
    const sidecarSrc = argValue('--sidecar')
    if (inPackage === Boolean(sidecarSrc)) {
      console.error('[x] --write-build-info 要么 --in-package（写进 assets 随包走），要么 --sidecar <apk>，二选一')
      process.exit(2)
    }
    const { fp } = fingerprint({})
    const assetDir = path.join(REPO_ROOT, 'android', 'app', 'src', 'main', 'assets')
    const out = argValue('--out')
    if (inPackage) {
      const dest = path.resolve(out ?? path.join(assetDir, 'build-info.json'))
      writeReadOnlyJson(dest, buildInfoOf(fp, { apk: null, upstream: upstreamIdentity() }))
      console.log(`[ok] 随包 build-info 就位（只读；apk 字段留空防自哈希）：${path.relative(REPO_ROOT, dest)}`)
    } else {
      const apkFull = path.resolve(sidecarSrc)
      if (!fs.existsSync(apkFull)) {
        console.error(`[x] sidecar 要有真 APK 才记得出身份：${apkFull}`)
        process.exit(2)
      }
      const apk = { sha256: sha256File(apkFull), bytes: fs.statSync(apkFull).size }
      const dest = path.resolve(out ?? sidecarPathFor(apkFull))
      // 身份取随包写入时的那份，不取此刻的新 HEAD；两个写入口必须交付同一份来源回执。
      const packaged = readJson(path.join(assetDir, 'build-info.json'))
      if (!packaged || packaged.aggregate !== fp.aggregate || !packaged.upstream?.strAgent) {
        console.error('[x] 随包构建来源缺失或打包后输入已变：不许用当前树冒充这枚 APK 的来源')
        process.exit(2)
      }
      writeReadOnlyJson(dest, buildInfoOf(fp, { apk, upstream: packaged.upstream }))
      console.log(`[ok] sidecar 证据落盘：${path.relative(REPO_ROOT, dest)}`)
      console.log(`  APK 身份：${apk.sha256.slice(0, 16)}…  ${(apk.bytes / 1048576).toFixed(1)}MB（身份只看内容字节，不看包大小或 mtime）`)
    }
    if (fp.incomplete) {
      console.error('[!] 当前树输入不完整：写出的 build-info 带 absent/missing 字段，核验时判 unverifiable')
      process.exit(2)
    }
    process.exit(0)
  }

  if (argv.includes('--check-build-info')) {
    const raw = argValue('--check-build-info')
    if (!raw) {
      console.error('[x] --check-build-info 要一份 build-info（随包件或 sidecar 均可）')
      process.exit(2)
    }
    const p = path.resolve(raw)
    const info = readJson(p)
    /* 2026-12-29（升级方案小项）：未设 DI_STR_AGENT_DIR 时 upstream 组会落到兄弟活树
     * `<仓根>/../agent/str-agent`，与出包 pin 不同源时会得到误导性的 stale——先把这件事说清。 */
    if (!process.env.DI_STR_AGENT_DIR) {
      console.log('提示：未设置 DI_STR_AGENT_DIR，upstream 组按默认兄弟路径 <仓根>/../agent/str-agent 计算（出包 pin 在 android/build/upstream-pin-context-v4 时请带上该变量）')
    }
    const { fp } = fingerprint({})
    const v = verdictOf(info, fp)
    console.log(`核验证据：${p}\n${fmt(fp)}`)
    if (info?.schema === SCHEMA) {
      console.log(`包侧：聚合 ${String(info.aggregate).slice(0, 16)}…` +
        (info.apk?.sha256 ? ` APK ${info.apk.sha256.slice(0, 16)}…` : ' APK 未记（随包件）'))
    }
    console.log(`→ ${v.verdict}${v.detail ? `：${v.detail}` : ''}`)
    process.exit(v.verdict === 'current' ? 0 : 1)
  }

  const { fp } = fingerprint({})
  if (argv.includes('--json')) console.log(JSON.stringify(fp, null, 2))
  else {
    console.log('== DataInsight 构建输入指纹（EX-12）==')
    console.log(fmt(fp))
  }
  process.exit(fp.incomplete ? 2 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
