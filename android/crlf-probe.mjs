/* =============================================================================
 * android/crlf-probe.mjs —— 在"整树 CRLF 的工作树"里跑一遍离线门禁（T-128 家族的复验工具）
 *
 * 为什么需要：本仓 `core.autocrlf=true` 且没有 `.gitattributes`，仓库里的文本 blob 是
 * LF，而**新克隆出来的工作树是整树 CRLF**。凡是"读源码文本当锚点"的判据（各门禁的
 * 变异目标片段），在 LF 工作树上绿、在 CRLF 工作树上可能静默落空——"落空的变异等于
 * 没做变异"。本机永远是 LF，所以这条差异不能靠"等一台 CRLF 机器"来验，必须自己造。
 *
 * 这一步踩过三个装配坑，脚本里全部按实况处理（少一个就有一道门禁假红）：
 *   ① `stepx/.data` 不许复制——真实克隆里没有它（被 .gitignore 挡住），带着它跑会改变
 *      门禁的默认数据目录内容，红的是环境不是代码；
 *   ② 仓外夹具要跟着复制：`persist-check` 读仓根的 `.gitignore`，`auth-check` 读
 *      `android/app/src/test/resources/signing-samples.json`；
 *   ③ 探针树必须**自己是一个 git 仓**：`persist-check` 用 `git check-ignore` 判"运行产物
 *      被忽略 / 受版本管理的文件没被忽略"。探针放在本仓的 `android/build/` 下时，父仓
 *      把整棵树判为忽略 ⇒ 第二条判据假红（这不是代码问题，是探针装配问题）。
 *
 * 用法：
 *   node android/crlf-probe.mjs              # 建树 → 全树 CRLF → 跑 gates.js → 跑 ci-probe → 删树
 *   node android/crlf-probe.mjs --keep       # 保留探针树（android/build/crlf-probe*）便于复查
 *   node android/crlf-probe.mjs --only studio-check,loop-check
 * 退出码：与门禁结论一致（全绿 0；任一红 1；装配失败 2）。
 *
 * EX-11 加的第二棵树：`android/ci-probe.mjs` 是本仓唯一"读界面源码当锚点"的静态闸门，
 * 而且它自己就是 CI 要跑的那一道——CI 检出的正是整树 CRLF。只把 stepx 的 gates.js 换进
 * CRLF 树跑，等于承认"安卓侧的跨行正则没人管"。两棵树分开装：gates.js 只看 stepx，
 * ci-probe 看 android + **stepx**（`audit-honesty` / `chart-labels` 的分母来自生产处
 * `stepx/lib/agent-loop.js` 与 `agent-runtime.js`）+ 根 `.gitignore`；分成两棵树是为了
 * 不改变 gates.js 已经验过的环境口径，两条证据各归各的——但"分开装"不等于"少装"，
 * 判据读了什么就得把什么搬进来（下面第 5 步有装配自检点名这些文件）。
 * ========================================================================== */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const PROBE = path.join(ROOT, 'android', 'build', 'crlf-probe')
const PROBE_CI = path.join(ROOT, 'android', 'build', 'crlf-probe-ci')
const TEXT_EXT = /\.(js|json|md|mjs|cjs|kt|kts|gradle|prompty|txt|html|css|svg|xml|properties)$/

const argv = process.argv.slice(2)
const keep = argv.includes('--keep')
const onlyIndex = argv.indexOf('--only')
const only = onlyIndex >= 0 && argv[onlyIndex + 1] ? argv[onlyIndex + 1].split(',').map((s) => s.trim()) : null

function fail(why) {
  console.error(`✗ 探针装配失败：${why}`)
  process.exit(2)
}

/* 复制出来的树按"检出的形状"归一权限（EX-12 之后必须有这一步）。
 * 起因：EX-12 给构建证据加了只读保护（`writeReadOnlyJson` ⇒ `app/src/main/assets/build-info.json`
 * 是 0444），而 `copyFileSync` 把只读位一起带进探针树，于是"把整树换成 CRLF"那一步写它时
 * `EPERM` 崩在装配里——报出来的是一条 Node 栈，读起来像"代码在 CRLF 下坏了"，实际是**权限形状**
 * 冒充了行尾形状。仿真的对象是 CI 检出的工作树，而 `git checkout` 从不交出只读文件，
 * 所以归一权限才是保真，保留权限位才是失真。归一了几份要说出来，不许静默抹掉。 */
let readonlyNormalized = 0
let readonlyReported = 0
/** 每棵树各报各的：归一是装配动作，说清楚改了几份，别让人以为树里的权限和检出一样。 */
function readonlyNote() {
  const n = readonlyNormalized - readonlyReported
  readonlyReported = readonlyNormalized
  return n ? `，只读件按检出形状归一 ${n} 份` : ''
}
function copyAsCheckout(src, dst) {
  const st = fs.statSync(src)
  fs.copyFileSync(src, dst)
  if (!(st.mode & 0o200)) {
    try {
      fs.chmodSync(dst, 0o644)
      readonlyNormalized += 1
    } catch (e) {
      fail(`权限归一失败 ${dst}：${e.code ?? e.message}（装配问题，不是门禁结论）`)
    }
  }
  /* 新鲜度守卫读 mtime；复制时若一律写成"现在"，CRLF 仿真树会凭空比浏览器留档新。
   * 真实 checkout 的语义也不是"复制瞬间"，因此这里保留源件时间，避免装配噪声冒充判据红。 */
  try {
    fs.utimesSync(dst, st.atime, st.mtime)
  } catch (e) {
    fail(`mtime 保留失败 ${dst}：${e.code ?? e.message}（装配问题，不是门禁结论）`)
  }
}

/** 递归复制：跳过运行产物与被 gitignore 的数据目录（真实克隆里就没有它们）。 */
function copyInto(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const name of fs.readdirSync(src)) {
    if (name === '.data' || name === 'node_modules' || /^console-server\.(log|err\.log|out\.log|pid)$/.test(name)) continue
    const s = path.join(src, name)
    const d = path.join(dst, name)
    if (fs.statSync(s).isDirectory()) copyInto(s, d)
    else copyAsCheckout(s, d)
  }
}

function walk(dir, visit) {
  for (const name of fs.readdirSync(dir)) {
    const f = path.join(dir, name)
    const st = fs.statSync(f)
    if (st.isDirectory()) walk(f, visit)
    else if (TEXT_EXT.test(name)) visit(f)
  }
}

/* 1) 建树 */
fs.rmSync(PROBE, { recursive: true, force: true })
fs.mkdirSync(PROBE, { recursive: true })
copyInto(path.join(ROOT, 'stepx'), path.join(PROBE, 'stepx'))
fs.copyFileSync(path.join(ROOT, '.gitignore'), path.join(PROBE, '.gitignore'))
const SAMPLES = path.join('android', 'app', 'src', 'test', 'resources', 'signing-samples.json')
if (!fs.existsSync(path.join(ROOT, SAMPLES))) fail(`缺仓外夹具 ${SAMPLES}（auth-check 要读它）`)
fs.mkdirSync(path.join(PROBE, path.dirname(SAMPLES)), { recursive: true })
fs.copyFileSync(path.join(ROOT, SAMPLES), path.join(PROBE, SAMPLES))
/* 批 CT-1-f 第七片：这棵 stepx 树之前只装 `stepx/`，可 `persist-check.js` 的「描述当前状态的表面」
 * 按 `ROOT = stepx/..` 去读**仓根**的 README、`docs/` 与 `memory/`——那些在这棵树里根本不在场，
 * 于是它下面那句 `filter(fs.existsSync)` 把整批表面静默丢掉（11-14 新加的「六个表面必须在场」这条锁
 * 正好把它照出来：真仓绿、这棵树红，而红的是**装配缺件**不是判据）。
 * 与本文件上面那三段同一个教训（stepx / docs / .gitattributes 各撞过一次，每次都判"树要装齐"）：
 * 仿真树必须**不比真实克隆少东西**，而不是只装"此刻被读到的那几个文件"。 */
copyInto(path.join(ROOT, 'docs'), path.join(PROBE, 'docs'))
copyInto(path.join(ROOT, 'memory'), path.join(PROBE, 'memory'))
fs.copyFileSync(path.join(ROOT, 'README.md'), path.join(PROBE, 'README.md'))
if (!fs.existsSync(path.join(PROBE, 'stepx', 'test', 'gates.js'))) fail('探针树里没有 stepx/test/gates.js，复制没成功')
/* 装配自检（与第二棵树同一形状）：`persist-check` 那六个表面没装进来，跑绿也不说明任何事。 */
for (const must of [
  path.join('docs', 'ARCHITECTURE.md'),
  path.join('docs', 'OPERATIONS.md'),
  path.join('memory', 'INDEX.md'),
  path.join('memory', 'M3-conventions.md'),
  'README.md',
]) if (!fs.existsSync(path.join(PROBE, must))) fail(`stepx 探针树缺 ${must}：闸门要读的东西没装进来，绿了也不作数`)

/* 2) 整树换成 CRLF（先归一再换，保证幂等：本来就是 CRLF 的文件不会被换成 \r\r\n）。
 * 换完必须自查两件事：①「确实全是 CRLF」；②「确实换了东西」——空树也能满足 ①，
 * 那这条判据就只是在测自己。 */
function toCrlfTree(dir, label) {
  let converted = 0
  walk(dir, (f) => {
    const st = fs.statSync(f)
    const text = fs.readFileSync(f, 'utf8')
    const crlf = text.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
    if (crlf !== text) {
      /* 写不动 ⇒ 装配问题，说成 exit 2 并点名文件；不许让一条 Node 栈冒充"CRLF 下门禁红了"。 */
      try {
        fs.writeFileSync(f, crlf)
        /* 只换行尾，不改变"这份源码是什么时候的"；否则浏览器留档会被复制/转换动作误判为过期。 */
        fs.utimesSync(f, st.atime, st.mtime)
      } catch (e) {
        fail(`${label} 写不动 ${path.relative(ROOT, f)}：${e.code ?? e.message}（副本权限没归一？磁盘/占用？这是装配失败，不是门禁结论）`)
      }
      converted += 1
    }
  })
  let bareLf = 0
  walk(dir, (f) => {
    const text = fs.readFileSync(f, 'utf8')
    if (/([^\r]|^)\n/.test(text)) bareLf += 1
  })
  if (bareLf > 0) fail(`${label} 整树 CRLF 没做干净：仍有 ${bareLf} 个文件含非 CRLF 换行`)
  if (converted === 0) fail(`${label} 一个文件都没换：这棵树在测空气（复制没成功，还是源树本来就是 CRLF？）`)
  return { converted, bareLf }
}

const stepxTree = toCrlfTree(PROBE, 'stepx 树')
console.log(`· stepx 探针树已建：${stepxTree.converted} 个文本文件全为 CRLF，残留裸 LF ${stepxTree.bareLf} 个${readonlyNote()}`)

/* 3) 探针树自成一个 git 仓（理由见文件头第 ③ 条） */
const init = spawnSync('git', ['init', '-q', '.'], { cwd: PROBE, encoding: 'utf8' })
if (init.status !== 0) fail(`git init 失败：${init.stderr}`)
const ignored = spawnSync('git', ['check-ignore', '-q', 'stepx/console-server.log'], { cwd: PROBE, encoding: 'utf8' })
const tracked = spawnSync('git', ['check-ignore', '-q', 'stepx/test/persist-check.js'], { cwd: PROBE, encoding: 'utf8' })
if (ignored.status !== 0 || tracked.status === 0) {
  fail('探针树的 git 判定不对：运行产物应被忽略、受版本管理文件应"未被忽略"（.gitignore 复制到位了吗？）')
}
console.log('· git 判定就位：运行产物被忽略 ✓ / 受版本管理文件未被忽略 ✓')

/* 4) 跑门禁
 * 三态判读（C-040，本批与 D5-T-165 同批对齐）：0 全绿 / 1 判据真红 / 2 没采到证。
 * 2 照样让 allOk=false（整树 CRLF 下"没采到证"同样是这一轮不成立，不许放过去），
 * 但它进的是另一本账：末行不说"有失败"，说"不作数"，退出码也交 2。
 * 真红优先：只要有 1，最终就是 1，缺口不替它遮丑。 */
const scripts = only ? only.map((s) => (s.endsWith('.js') ? s : `${s}.js`)) : ['gates.js']
let allOk = true
const gapScripts = []
const redScripts = []
for (const script of scripts) {
  const target = path.join(PROBE, 'stepx', 'test', script)
  if (!fs.existsSync(target)) fail(`找不到 ${script}`)
  console.log(`\n──── 整树 CRLF 工作树：${script} ────`)
  const res = spawnSync(process.execPath, [target], { cwd: PROBE, stdio: 'inherit' })
  if (res.status === 2) {
    allOk = false
    gapScripts.push(`${script}（2）`)
    console.log(`  ⚠ ${script} 在整树 CRLF 工作树下没采到证（退出码 2＝不作数，不是通过，也不是判据红）`)
  } else if (res.status !== 0) {
    allOk = false
    redScripts.push(`${script}（${res.status === null ? 'signal' : res.status}）`)
    console.log(`  ✗ ${script} 在整树 CRLF 工作树下退出码 ${res.status}`)
  } else {
    console.log(`  ✓ ${script} 在整树 CRLF 工作树下全绿`)
  }
}

/* 5) 第二棵树：android/ 装进来 → 整树 CRLF → 跑 ci-probe.mjs
 * 排除的只有运行产物（新克隆里本来就没有它们），口径与 ci-probe 变异副本自己的排除一致。
 * `emulator/runs` 下的历史日志要留着：判据台账的历史轮按文件名引用它们。 */
const ANDROID_SKIP_DIRS = new Set(['build', '.gradle', '.kotlin', 'node_modules', 'runtime', 'artifacts', 'deb-cache', '.data'])
const ANDROID_SKIP_FILE = /\.(apk|aab|zip|gz|jar|dex|so|png|webp|jpg|jpeg|ico|webmanifest)$/
function copyAndroid(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const name of fs.readdirSync(src)) {
    if (ANDROID_SKIP_DIRS.has(name)) continue
    const s = path.join(src, name)
    const d = path.join(dst, name)
    const checkedJniLib = name.endsWith('.so') && s.includes(`${path.sep}jniLibs${path.sep}`)
    if (ANDROID_SKIP_FILE.test(name) && !checkedJniLib) continue
    if (fs.statSync(s).isDirectory()) copyAndroid(s, d)
    else copyAsCheckout(s, d)
  }
}
const PIN_SKIP_DIRS = new Set(['.git', '.gradle', '.kotlin', 'build'])
function copyPinSources(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const name of fs.readdirSync(src)) {
    if (PIN_SKIP_DIRS.has(name)) continue
    const s = path.join(src, name)
    const d = path.join(dst, name)
    if (fs.statSync(s).isDirectory()) copyPinSources(s, d)
    else if (TEXT_EXT.test(name)) copyAsCheckout(s, d)
  }
}
fs.rmSync(PROBE_CI, { recursive: true, force: true })
fs.mkdirSync(PROBE_CI, { recursive: true })
copyAndroid(path.join(ROOT, 'android'), path.join(PROBE_CI, 'android'))
/* 这棵树**也必须带 stepx/**：`audit-honesty` 与 `chart-labels` 两条判据的尺子取自**生产处**
 * `stepx/lib/agent-loop.js` / `agent-runtime.js`（M3-C-023：尺子必须在被验对象之外），
 * 而真实克隆里这两个目录本来就在一起——只装 android 就等于让仿真树**比真实克隆少东西**，
 * 报出来的红会被读成"代码在 CRLF 下坏了"，实际是装配缺件（**D5-T-133 同族，2026-10-29 首跑就是这样红的**：
 * 正向 26/28 + 变异 95/107，两条 ENOENT 全落在 stepx 那两个文件上，其余 12 支变异被"附带变红"拖累）。
 * 不采用"只复制 ci-probe 现在读的那两个文件"：下一个判据换一个生产处文件就会重复这个坑。 */
copyInto(path.join(ROOT, 'stepx'), path.join(PROBE_CI, 'stepx'))
/* 批 CO-1 补：**仓根 docs/ 也必须在树里**。`report-view-contract` 的键清单从
 * `records/archive-2026-12-03-doc-restructure/02-architecture/agent-contract-v1.md` §2 现读（覆盖面不由判据自己说了算），而本仓第一版探针树只装
 * android 与 stepx ⇒ 仿真树**比真实克隆少一个 docs/**，报出来的红看着像"CRLF 把判据弄坏了"，
 * 实际是装配缺件——与上面 stepx 那段（**D5-T-133**：正向 26/28、两条 ENOENT 全落在缺件上）同一个坑，
 * 这次是第二次撞上，而且撞的是**新目录**。同样不采用"只复制现在读的那一个文件"。 */
copyInto(path.join(ROOT, 'docs'), path.join(PROBE_CI, 'docs'))
/* report-view-contract 的逐键映射原文在 records/ 归档里；仿真树也必须带上，
 * 否则 ci-probe 会把"装配缺件"报成"CRLF 下判据失效"。 */
copyInto(path.join(ROOT, 'records'), path.join(PROBE_CI, 'records'))
fs.copyFileSync(path.join(ROOT, '.gitignore'), path.join(PROBE_CI, '.gitignore'))
fs.copyFileSync(path.join(ROOT, 'README.md'), path.join(PROBE_CI, 'README.md'))
/* ci-probe 的地址参数化与报告断点续传判据要读仓根 README 和上游 pin 源码。
 * 这两处在真实 CI 里都存在；镜像树漏装时会把「文件不在场」报成锚点红（命中 -2），
 * 必须按真实检出形状补装，而不是把判据跳过。 */
const pinSource = process.env.DI_STR_AGENT_DIR
  ? path.resolve(process.env.DI_STR_AGENT_DIR)
  : path.join(ROOT, 'android', 'build', 'upstream-pin-context-v4')
if (!fs.existsSync(pinSource)) fail(`ci-probe 探针树缺上游 pin 源码：${pinSource}（设置 DI_STR_AGENT_DIR 或先准备 pin）`)
copyPinSources(pinSource, path.join(PROBE_CI, 'android', 'build', 'upstream-pin-context-v4'))
/* 批 CT-0b 第三次撞同一族：仓根的 `.gitattributes` 之前不在这棵树里。
 * `local-file-import` 第 ⑪ 档要按这条规则判"金标夹具会不会被行尾过滤器改写"，
 * 树里没这个文件 ⇒ 变异锚点报"命中 -2 次"（负数=文件不在场，不是判据真红），
 * 正向那趟也只是被"跳过"糊过去——**仿真树比真实克隆少东西**这件事，stepx（D5-T-133）、
 * docs/（批 CO-1）各撞过一次，这是第三次，撞的是仓根配置文件。 */
fs.copyFileSync(path.join(ROOT, '.gitattributes'), path.join(PROBE_CI, '.gitattributes'))
/* 批 CI-shard 第四次撞同一族：`ci-shard-wiring` 要读仓根 `.gitea/workflows/gates.yml`
 * 判断「10 片并行 + 并集闸门」有没有真接线，镜像树不带 `.gitea/` ⇒ 正向 ENOENT、
 * 变异锚点报"命中 -2 次"。同 stepx（D5-T-133）、docs/（批 CO-1）、`.gitattributes`（批 CT-0b）。 */
copyInto(path.join(ROOT, '.gitea'), path.join(PROBE_CI, '.gitea'))
/* 装配自检：闸门要读的东西没装进来，跑绿也不说明任何事。 */
for (const must of [
  path.join('android', 'ci-probe.mjs'),
  path.join('android', 'ci-probe-union.mjs'),
  path.join('android', 'judgment-registry.mjs'),
  path.join('android', 'ui-anchors.mjs'),
  path.join('android', 'eol.mjs'),
  path.join('android', 'device-check.mjs'),
  path.join('android', 'app', 'src', 'main', 'java', 'zcx', 'datainsight', 'ui', 'screens', 'DatasetsScreen.kt'),
  path.join('android', 'emulator', 'dedicated-avds.json'),
  path.join('stepx', 'lib', 'agent-loop.js'),
  path.join('stepx', 'lib', 'agent-runtime.js'),
  path.join('records', 'archive-2026-12-03-doc-restructure', '02-architecture', 'agent-contract-v1.md'),
  path.join('android', 'build', 'upstream-pin-context-v4', 'core', 'src', 'main', 'kotlin', 'com', 'stragent', 'core', 'ai', 'TextSummarizer.kt'),
  path.join('android', 'build', 'upstream-pin-context-v4', 'str-agent', 'src', 'main', 'kotlin', 'com', 'stragent', 'agent', 'AgentIntegratedOrchestrator.kt'),
  path.join('android', 'app', 'src', 'main', 'jniLibs', 'arm64-v8a', 'libMNN.so'),
  path.join('android', 'app', 'src', 'main', 'jniLibs', 'arm64-v8a', 'libdilocal.so'),
  path.join('android', 'app', 'src', 'main', 'jniLibs', 'x86_64', 'libMNN.so'),
  path.join('android', 'app', 'src', 'main', 'jniLibs', 'x86_64', 'libdilocal.so'),
  'README.md',
  path.join('.gitea', 'workflows', 'gates.yml'),
  '.gitignore',
  '.gitattributes',
]) {
  if (!fs.existsSync(path.join(PROBE_CI, must))) fail(`ci-probe 探针树缺 ${must}，复制没成功`)
}
const ciTree = toCrlfTree(PROBE_CI, 'android 树')
console.log(`\n· android 探针树已建：${ciTree.converted} 个文本文件全为 CRLF，残留裸 LF ${ciTree.bareLf} 个${readonlyNote()}`)
const initCi = spawnSync('git', ['init', '-q', '.'], { cwd: PROBE_CI, encoding: 'utf8' })
if (initCi.status !== 0) fail(`ci-probe 探针树 git init 失败：${initCi.stderr}`)

console.log('\n──── 整树 CRLF 工作树：android/ci-probe.mjs ────')
const ciRes = spawnSync(process.execPath, [path.join(PROBE_CI, 'android', 'ci-probe.mjs')], { cwd: PROBE_CI, stdio: 'inherit' })
if (ciRes.status === 2) {
  allOk = false
  gapScripts.push('android/ci-probe.mjs（2）')
  console.log('  ⚠ ci-probe.mjs 在整树 CRLF 工作树下没采到证（退出码 2＝不作数）')
} else if (ciRes.status !== 0) {
  allOk = false
  redScripts.push(`android/ci-probe.mjs（${ciRes.status === null ? 'signal' : ciRes.status}）`)
  console.log(`  ✗ ci-probe.mjs 在整树 CRLF 工作树下退出码 ${ciRes.status}`)
} else {
  console.log('  ✓ ci-probe.mjs 在整树 CRLF 工作树下全绿')
}

/* 6) 收尾 */
if (keep) console.log(`\n· 探针树保留在 ${PROBE} 与 ${PROBE_CI}（--keep）`)
else {
  fs.rmSync(PROBE, { recursive: true, force: true })
  fs.rmSync(PROBE_CI, { recursive: true, force: true })
}

/* 三态收尾（C-040）：真红 ⇒ 1；没有真红但有"没采到证" ⇒ 2；两者都没有 ⇒ 0。
 * 2 一样是非零，下游"非 0 即拦"照旧拦得住；它多说的是一件必须分开的事。
 * 点名列表必须打出来——"漏跑"和"跑不过"以前长得一样，现在连"没采到证"也不许和"全绿"长得一样。 */
const crlfCode = redScripts.length ? 1 : gapScripts.length ? 2 : 0
const crlfVerdict = crlfCode === 0
  ? '✅ crlf-probe：整树 CRLF 工作树全绿 ✓'
  : crlfCode === 1
    ? `❌ crlf-probe：整树 CRLF 工作树有判据真红 ✗（${redScripts.join('、')}）`
    : `⚠ crlf-probe：整树 CRLF 工作树有 ${gapScripts.length} 处没采到证 ⇒ 本轮不作数 ⚠（${gapScripts.join('、')}；不是通过，也不是判据红）`
console.log(`\n${crlfVerdict}`)
process.exit(crlfCode)
