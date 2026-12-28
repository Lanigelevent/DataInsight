#!/usr/bin/env node
/* oss-audit.mjs —— MA-5.1 依赖与许可审计（离线、零网络）
 *
 * 回答三件事：
 *   ① 当前依赖图里每个坐标能否落到《开源项目跟踪》已登记的上游项目；
 *   ② 许可证是否出现 GPL/AGPL/LGPL/CDDL+GPL 等意外引入（运行时红灯；测试栈只允许显式登记的 CPE 例外）；
 *   ③ 抄件署名：vendor/stragent 每份有来源 sha；仓内没有未登记的 Apache 复制件或 Maeve 代码。
 *
 * 输入（全部本机现取，不联网）：
 *   - 依赖图：`gradle :app:dependencies --configuration <cfg>` 的三份日志（默认 android/build/logs/ma51-deps-*.log）
 *   - 许可证：本机 Gradle 缓存里的 POM；Web 侧读 web/node_modules/<pkg>/package.json
 *   - 登记表：records/open-source-tracking.md（旧路径 docs/07-tasks/… 可用 --doc 指定）
 *
 * 用法：
 *   node android/oss-audit.mjs            # 全量审计（需要先跑出三份依赖图日志）
 *   node android/oss-audit.mjs --self-test # 纯函数正反例，不读仓、不读缓存
 *
 * 退出码：0 全过 / 1 有判据红（未登记、许可证禁入、署名缺失）/ 2 输入缺口（日志或缓存读不到，本轮不作数）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

/* ---------------------------------------------------------------- 登记映射 */

/** group → 上游项目（与 open-source-tracking.md 的行标题同名；顺序有意义，先具体后笼统）。 */
const PROJECT_RULES = [
  [/^androidx\./, 'AndroidX'],
  [/^android\.arch\./, 'AndroidX'],
  [/^com\.android(\.|$)/, 'Android Gradle Plugin'],
  [/^org\.jetbrains\.kotlinx\.kotlinx-coroutines/, 'Kotlin Coroutines'],
  [/^org\.jetbrains\.kotlinx\.kotlinx-serialization/, 'Kotlin Serialization'],
  [/^org\.jetbrains\.kotlinx\./, 'Kotlin Coroutines'],
  [/^org\.jetbrains(\.|$)/, 'Kotlin'],
  [/^io\.gitlab\.arturbosch\.detekt$/, 'detekt'],
  [/^com\.squareup\.okhttp3/, 'OkHttp'],
  [/^com\.squareup\.okio/, 'Okio'],
  [/^com\.squareup\.wire/, 'Wire'],
  [/^com\.squareup\.moshi/, 'Moshi'],
  [/^com\.squareup$/, 'javawriter'],
  [/^com\.tom-roush/, 'PDFBox Android'],
  [/^org\.apache\.poi/, 'Apache POI'],
  [/^io\.github\.takahirom\.roborazzi/, 'Roborazzi'],
  [/^com\.stragent/, 'str-agent'],
  [/^com\.google\.mlkit|^com\.google\.android\.gms|^com\.google\.android\.odml|^com\.google\.firebase|^com\.google\.android\.datatransport/, 'ML Kit / Google 专有 SDK'],
  [/^com\.google\.guava/, 'Guava'],
  [/^com\.google\.auto\.value/, 'AutoValue'],
  [/^com\.google\.errorprone|^com\.google\.j2objc|^com\.google\.code\.findbugs|^com\.google\.testparameterinjector|^org\.jspecify/, '测试传递闭包'],
  [/^org\.robolectric/, 'Robolectric'],
  [/^org\.ow2\.asm/, 'ASM'],
  [/^org\.hamcrest/, 'Hamcrest'],
  [/^junit/, 'JUnit 4'],
  [/^org\.json/, 'JSON-java'],
  [/^org\.yaml/, 'SnakeYAML'],
  [/^com\.ibm\.icu/, 'ICU4J'],
  [/^org\.bouncycastle/, 'Bouncy Castle'],
  [/^org\.conscrypt/, 'Conscrypt'],
  [/^com\.almworks\.sqlite4java/, 'sqlite4java'],
  [/^com\.google\.dagger/, 'Dagger'],
  [/^jakarta\.inject/, 'Jakarta Inject'],
  [/^org\.checkerframework/, 'Checker Framework'],
  [/^commons-codec|^commons-io|^org\.apache\.commons/, 'Apache Commons'],
  [/^com\.zaxxer/, 'SparseBitSet'],
  [/^org\.apache\.logging\.log4j/, 'Apache Log4j'],
  [/^com\.dropbox\.differ/, 'Dropbox Differ'],
  [/^javax\.annotation/, 'javax.annotation-api'],
  [/^javax\.inject/, 'javax.inject'],
]

/** 登记表里必须出现的锚点；数组＝全部要出现。 */
const DOC_ANCHORS = {
  'AndroidX': 'AndroidX',
  'Android Gradle Plugin': 'Android Gradle Plugin',
  'Kotlin': 'Kotlin',
  'Kotlin Coroutines': 'Kotlin Coroutines',
  'Kotlin Serialization': 'Kotlin Serialization',
  'detekt': 'detekt',
  'OkHttp': 'OkHttp',
  'Okio': 'Okio',
  'Guava': 'Guava',
  'AutoValue': 'AutoValue',
  'javax.inject': 'javax.inject',
  'javax.annotation-api': 'javax.annotation-api',
  'Robolectric': 'Robolectric',
  'JUnit 4': 'JUnit 4',
  'JSON-java': 'JSON-java',
  'ML Kit / Google 专有 SDK': ['ML Kit Text Recognition', 'Google Play Services'],
  'Wire': 'Wire',
  'Moshi': 'Moshi',
  'ASM': 'ASM',
  'Hamcrest': 'Hamcrest',
  'SnakeYAML': 'SnakeYAML',
  'ICU4J': 'ICU4J',
  'Bouncy Castle': 'Bouncy Castle',
  'Conscrypt': 'Conscrypt',
  'sqlite4java': 'sqlite4java',
  'javawriter': 'javawriter',
  '测试传递闭包': '测试传递闭包',
  'str-agent': 'str-agent',
  'Dagger': 'Dagger',
  'Jakarta Inject': 'Jakarta Inject',
  'Checker Framework': 'Checker Framework',
  'Apache Commons': 'Apache Commons',
  'SparseBitSet': 'SparseBitSet',
  'Apache Log4j': 'Apache Log4j',
  'Dropbox Differ': 'Dropbox Differ',
  'PDFBox Android': 'PDFBox Android',
  'Apache POI': 'Apache POI',
  'Roborazzi': 'Roborazzi',
}

/** POM 没有 license 标签时的回退（每一项都必须是上游公开事实，不是"看着像"）。 */
const NO_TAG_FALLBACK = {
  'com.google.guava:listenablefuture': { license: 'Apache-2.0', why: 'Guava 兼容 artifact，POM 无 license 标签' },
  'com.google.guava:guava': { license: 'Apache-2.0', why: 'Guava，POM 无 license 标签' },
  'com.google.guava:failureaccess': { license: 'Apache-2.0', why: 'Guava 子件，POM 无 license 标签' },
  'com.google.auto.value:auto-value-annotations': { license: 'Apache-2.0', why: 'AutoValue 注解，POM 无 license 标签' },
  'org.hamcrest:hamcrest-core': { license: 'BSD-3-Clause', why: 'Hamcrest 1.3，POM 无 license 标签' },
  'org.hamcrest:hamcrest-library': { license: 'BSD-3-Clause', why: 'Hamcrest 1.3，POM 无 license 标签' },
  'org.hamcrest:hamcrest-integration': { license: 'BSD-3-Clause', why: 'Hamcrest 1.3，POM 无 license 标签' },
  'androidx.tracing:tracing-perfetto': { license: 'Apache-2.0', why: 'AndroidX Tracing，POM 无 license 标签' },
  'androidx.tracing:tracing-perfetto-binary': { license: 'Apache-2.0', why: 'AndroidX Tracing 二进制，POM 无 license 标签' },
  'androidx.test.uiautomator:uiautomator-shell-android': { license: 'Apache-2.0', why: 'AndroidX Test UIAutomator，POM 无 license 标签' },
  'androidx.test.uiautomator:uiautomator': { license: 'Apache-2.0', why: 'AndroidX Test UIAutomator，POM 无 license 标签' },
  'androidx.test.uiautomator:uiautomator-shell': { license: 'Apache-2.0', why: 'AndroidX Test UIAutomator，POM 无 license 标签' },
  'androidx.tracing:tracing-perfetto-handshake': { license: 'Apache-2.0', why: 'AndroidX Tracing，POM 无 license 标签' },
  'androidx.benchmark:benchmark-macro': { license: 'Apache-2.0', why: 'AndroidX Benchmark，POM 无 license 标签' },
  'androidx.benchmark:benchmark-traceprocessor-android': { license: 'Apache-2.0', why: 'AndroidX Benchmark，POM 无 license 标签' },
  'androidx.benchmark:benchmark-traceprocessor': { license: 'Apache-2.0', why: 'AndroidX Benchmark，POM 无 license 标签' },
  'androidx.benchmark:benchmark-common': { license: 'Apache-2.0', why: 'AndroidX Benchmark，POM 无 license 标签' },
  'androidx.benchmark:benchmark-macro-junit4': { license: 'Apache-2.0', why: 'AndroidX Benchmark，POM 无 license 标签' },
  'commons-codec:commons-codec': { license: 'Apache-2.0', why: 'Apache Commons Codec，POM 无 license 标签' },
  'commons-io:commons-io': { license: 'Apache-2.0', why: 'Apache Commons IO，POM 无 license 标签' },
  'org.apache.commons:commons-collections4': { license: 'Apache-2.0', why: 'Apache Commons Collections 4，POM 无 license 标签' },
  'org.apache.commons:commons-math3': { license: 'Apache-2.0', why: 'Apache Commons Math 3，POM 无 license 标签' },
  'org.apache.logging.log4j:log4j-api': { license: 'Apache-2.0', why: 'Apache Log4j API，POM 无 license 标签' },
  'com.squareup.wire:wire-runtime': { license: 'Apache-2.0', why: 'Square Wire，POM 无 license 标签' },
  'com.squareup.wire:wire-runtime-jvm': { license: 'Apache-2.0', why: 'Square Wire，POM 无 license 标签' },
  'com.squareup.okio:okio': { license: 'Apache-2.0', why: 'Square Okio，POM 无 license 标签' },
  'com.squareup.okio:okio-jvm': { license: 'Apache-2.0', why: 'Square Okio，POM 无 license 标签' },
}

/** 测试/工具栈里允许出现的 GPL 家族；运行时一律不许。 */
const GPL_TEST_ONLY = {
  'javax.annotation:javax.annotation-api': 'Robolectric 仅测试栈带入；CDDL + GPLv2 with classpath exception；不进 APK',
}

/** Web 直接依赖 → 跟踪表行标题。 */
const WEB_PROJECTS = {
  'react': 'React / React DOM',
  'react-dom': 'React / React DOM',
  'react-router-dom': 'React Router',
  '@supabase/supabase-js': 'Supabase JS',
  'clsx': 'clsx',
  'lucide-react': 'Lucide React',
  'mammoth': 'Mammoth.js',
  'tailwind-merge': 'tailwind-merge',
  'xgplayer': 'xgplayer',
  'xlsx': 'SheetJS',
  'vite': 'Vite',
  '@vitejs/plugin-react': 'Vite React Plugin',
  'typescript': 'TypeScript',
  'tailwindcss': 'Tailwind CSS',
  'postcss': 'PostCSS',
  'autoprefixer': 'Autoprefixer',
  '@types/node': 'DefinitelyTyped',
  '@types/react': 'DefinitelyTyped',
  '@types/react-dom': 'DefinitelyTyped',
  'stepai-vite-config': 'stepai-vite-config',
  'esbuild': 'esbuild',
}

/** ---------------------------------------------------------------- 纯函数 */

const EDGE = /^[\s|]*(?:\+---|\\---)\s/
const COORD = /^([A-Za-z0-9_.\-]+):([A-Za-z0-9_.\-]+):([A-Za-z0-9_.\-+]+)$/

/** Gradle 依赖树文本 → 解析后的坐标集合（跳过 (c) 约束行，箭头取最终版本）。 */
export function parseTreeText(text) {
  const coords = new Set()
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (!EDGE.test(raw)) continue
    if (raw.includes('(c)')) continue
    const body = raw.replace(EDGE, '').trim()
    /* Gradle 的箭头只写目标版本（group:name:old -> new）；直接把箭头右侧当坐标会漏掉整条。
     * 这里保留左侧的 group:name，用右侧换版本。 */
    const parts = body.split('->')
    const left = parts[0].replace(/\(\*\)/g, '').trim()
    const right = parts.length > 1 ? parts[parts.length - 1].replace(/\(\*\)/g, '').trim() : ''
    const m = left.match(COORD)
    if (!m) continue
    const version = right || m[3]
    coords.add(`${m[1]}:${m[2]}:${version}`)
  }
  return coords
}

export function baseCoord(coord) {
  const [g, n] = String(coord).split(':')
  return `${g}:${n}`
}

/** 许可证文本 → 四档：gpl / proprietary / permissive / none。 */
export function classifyLicense(label) {
  const t = String(label ?? '').trim()
  if (!t) return 'none'
  if (/GNU General Public|AGPL|LGPL|\bGPL\b|CDDL\s*\+\s*GPL/i.test(t)) return 'gpl'
  if (/ML Kit Terms|Android Software Development Kit License|proprietary|Oracle/i.test(t)) return 'proprietary'
  if (/Apache|MIT|BSD|ISC|Public Domain|Unicode|Bouncy Castle|Eclipse Public|EPL/i.test(t)) return 'permissive'
  return 'other'
}

export function projectFor(group, name = '') {
  const g = String(group ?? '')
  for (const [re, project] of PROJECT_RULES) if (re.test(g)) return project
  return null
}

export function fallbackFor(coord) {
  return NO_TAG_FALLBACK[baseCoord(coord)] ?? null
}

export function gplTestOnlyReason(coord) {
  return GPL_TEST_ONLY[baseCoord(coord)] ?? null
}

/**
 * 单条坐标的许可证裁决。
 * @param scope runtime / unit / benchmark
 * @returns {{ok:boolean, license:string, family:string, reason:string}}
 */
export function judgeLicense(scope, coord, licenseLabel, project) {
  let license = String(licenseLabel ?? '').trim()
  let family = classifyLicense(license)
  if (family === 'none') {
    const fb = fallbackFor(coord)
    if (!fb) return { ok: false, license, family, reason: '没有许可证读数，且不在回退表里' }
    license = fb.license
    family = classifyLicense(license)
  }
  if (family === 'gpl') {
    const why = gplTestOnlyReason(coord)
    if (scope === 'runtime') return { ok: false, license, family, reason: 'APK 运行时出现 GPL 家族' }
    if (!why) return { ok: false, license, family, reason: '测试栈出现未登记的 GPL 家族' }
    return { ok: true, license, family, reason: why }
  }
  if (family === 'proprietary') {
    if (project === 'ML Kit / Google 专有 SDK' || project === 'stepai-vite-config') {
      return { ok: true, license, family, reason: '已登记专有依赖' }
    }
    return { ok: false, license, family, reason: '专有许可证但未登记为专有依赖' }
  }
  if (family === 'permissive') {
    if (scope === 'runtime' && /Eclipse Public|EPL/i.test(license)) {
      return { ok: false, license, family, reason: 'APK 运行时的 EPL 需要单独评审' }
    }
    return { ok: true, license, family, reason: '宽松许可证' }
  }
  return { ok: false, license, family, reason: `未识别的许可证：${license}` }
}

/** 抄件署名：每份必须有来源 sha；来源仓标识或 Apache Source 头二者其一。 */
export function judgeVendorText(text) {
  const t = String(text ?? '')
  const bad = []
  if (!/来源文件 sha256:\s*[0-9a-f]{64}/.test(t)) bad.push('缺 64 位来源文件 sha256 登记')
  if (!/暂抄自|Source:\s*\S+/.test(t)) bad.push('缺来源仓/来源文件标识')
  return { ok: bad.length === 0, problems: bad }
}

export function docHasAnchor(docText, anchor) {
  const text = String(docText ?? '')
  const wants = Array.isArray(anchor) ? anchor : [anchor]
  return wants.every((a) => text.includes(a))
}

/* ---------------------------------------------------------------- 取数 */

const readText = (file) => fs.readFileSync(file, 'utf8')

/** Gradle 缓存里的 POM（离线）。找不到就交回 null，由裁决层判"读不到"。 */
export function pomPath(cache, coord) {
  const [g, n, v] = String(coord).split(':')
  const dir = path.join(cache, g, n, v)
  if (!fs.existsSync(dir)) return null
  for (const hash of fs.readdirSync(dir)) {
    const sub = path.join(dir, hash)
    if (!fs.statSync(sub).isDirectory()) continue
    const wanted = `${n}-${v}.pom`
    if (fs.existsSync(path.join(sub, wanted))) return path.join(sub, wanted)
  }
  return null
}

export function licenseFromPom(pomText) {
  const names = []
  for (const m of String(pomText ?? '').matchAll(/<license>([\s\S]*?)<\/license>/g)) {
    const name = (m[1].match(/<name>([\s\S]*?)<\/name>/) || [])[1]
    const url = (m[1].match(/<url>([\s\S]*?)<\/url>/) || [])[1]
    const label = String(name || url || '').trim()
    if (label) names.push(label)
  }
  return names.join(' + ')
}

/** libs.versions.toml 的直接声明（libraries + plugins）。 */
export function declaredCoordinates(tomlText) {
  const list = []
  let section = ''
  for (const raw of String(tomlText ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    const head = line.match(/^\[(.+)]$/)
    if (head) { section = head[1]; continue }
    if (line.startsWith('#') || !line.includes('=')) continue
    if (section === 'libraries') {
      const g = line.match(/\bgroup\s*=\s*"([^"]+)"/)
      const n = line.match(/\bname\s*=\s*"([^"]+)"/)
      if (g && n) list.push(`${g[1]}:${n[1]}`)
    } else if (section === 'plugins') {
      const id = line.match(/\bid\s*=\s*"([^"]+)"/)
      if (id) list.push(id[1])
    }
  }
  return list
}

/** Web 直接依赖（dependencies + devDependencies）。 */
export function webDirectDeps(pkgText) {
  const json = JSON.parse(String(pkgText ?? '{}'))
  return Object.keys({ ...(json.dependencies || {}), ...(json.devDependencies || {}) })
}

export function installedLicense(nodeModules, name) {
  const file = path.join(nodeModules, name, 'package.json')
  if (!fs.existsSync(file)) return null
  const json = JSON.parse(readText(file))
  const lic = json.license
  if (typeof lic === 'string') return lic
  if (lic && typeof lic === 'object' && typeof lic.type === 'string') return lic.type
  return ''
}

/* ---------------------------------------------------------------- 审计主流程 */

function argValue(name, fallback) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

function auditScope(scope, file, cache, docText) {
  const out = { scope, coords: 0, failures: [], gpl: [], fallback: [], unregistered: [], distribution: new Map() }
  if (!fs.existsSync(file)) return { ...out, gap: `依赖图日志不在：${file}` }
  const coords = parseTreeText(readText(file))
  out.coords = coords.size
  for (const coord of coords) {
    const project = projectFor(coord.split(':')[0])
    if (!project) {
      out.failures.push(`${coord}：group 未登记`)
      out.unregistered.push(coord)
      continue
    }
    if (!docHasAnchor(docText, DOC_ANCHORS[project])) {
      out.failures.push(`${coord}：登记表里找不到「${project}」这一行`)
    }
    /* 组合构建里的内部项目没有 POM、也不该有开源许可证；登记为内部依赖后跳过许可解析。 */
    if (project === 'str-agent') {
      if (!out.distribution.has('内部项目（无 POM）')) out.distribution.set('内部项目（无 POM）', [])
      out.distribution.get('内部项目（无 POM）').push(coord)
      continue
    }
    const pom = pomPath(cache, coord)
    const raw = pom ? licenseFromPom(readText(pom)) : ''
    const label = raw || '(no license tag)'
    if (!out.distribution.has(label)) out.distribution.set(label, [])
    out.distribution.get(label).push(coord)
    const verdict = judgeLicense(scope, coord, raw, project)
    if (verdict.family === 'gpl') out.gpl.push({ coord, verdict })
    if (!raw && verdict.family !== 'none') out.fallback.push({ coord, ...verdict })
    if (!verdict.ok) out.failures.push(`${coord} [${project}]：${verdict.reason}（${label}）`)
  }
  return out
}

function vendorAudit(root) {
  const dir = path.join(root, 'android/app/src/main/java/zcx/datainsight/vendor/stragent')
  const out = { files: 0, failures: [], maeve: [], apache: [] }
  if (!fs.existsSync(dir)) { out.failures.push('vendor/stragent 目录不在'); return out }
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.kt'))) {
    out.files += 1
    const verdict = judgeVendorText(readText(path.join(dir, name)))
    if (!verdict.ok) out.failures.push(`${name}：${verdict.problems.join('；')}`)
  }
  const main = path.join(root, 'android/app/src/main/java')
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name)
    if (e.isDirectory()) return walk(p)
    if (!e.name.endsWith('.kt')) return []
    return [p]
  })
  for (const file of walk(main)) {
    const rel = path.relative(root, file).replace(/\\/g, '/')
    const text = readText(file)
    if (/Daiyimo\/Maeve/.test(text)) out.maeve.push(rel)
    if (/Licensed under the Apache License|Copyright .*The Apache Software Foundation/.test(text) && !rel.includes('/vendor/')) {
      out.apache.push(rel)
    }
  }
  return out
}

function webAudit(root, docText) {
  const pkg = path.join(root, 'web/package.json')
  const out = { deps: 0, failures: [], gaps: [], gpl: [] }
  if (!fs.existsSync(pkg)) { out.gaps.push('web/package.json 不在'); return out }
  const nodeModules = path.join(root, 'web/node_modules')
  for (const name of webDirectDeps(readText(pkg))) {
    out.deps += 1
    const project = WEB_PROJECTS[name]
    if (!project) { out.failures.push(`${name}：Web 直接依赖未登记映射`); continue }
    if (!docHasAnchor(docText, project)) { out.failures.push(`${name}：登记表里找不到「${project}」`); continue }
    const license = installedLicense(nodeModules, name)
    if (license === null) { out.gaps.push(`${name}：node_modules 未安装，许可读不到`); continue }
    if (!license) {
      if (project !== 'stepai-vite-config') out.failures.push(`${name}：未声明 license，且不是已登记专有依赖`)
      continue
    }
    const verdict = judgeLicense('runtime', `${name}:${name}:0`, license, project)
    if (verdict.family === 'gpl') out.gpl.push({ name, license })
    if (!verdict.ok) out.failures.push(`${name}：${verdict.reason}（${license}）`)
  }
  return out
}

function declaredAudit(root, docText) {
  const file = path.join(root, 'android/gradle/libs.versions.toml')
  if (!fs.existsSync(file)) return { failures: ['libs.versions.toml 不在'], count: 0 }
  const coords = declaredCoordinates(readText(file))
  const failures = []
  for (const c of coords) {
    const group = c.includes(':') ? c.split(':')[0] : c
    const project = projectFor(group, c)
    if (!project) { failures.push(`${c}：直接声明未登记 group`); continue }
    if (!docHasAnchor(docText, DOC_ANCHORS[project])) failures.push(`${c}：登记表缺「${project}」`)
  }
  return { failures, count: coords.length }
}

function summarize(scopeOut, scope) {
  const lines = []
  const dist = [...scopeOut.distribution.entries()].sort((a, b) => b[1].length - a[1].length)
  lines.push(`[${scope}] 坐标 ${scopeOut.coords} · 许可证 ${dist.length} 类`)
  for (const [label, items] of dist) lines.push(`    ${label}: ${items.length}`)
  lines.push(`    回退（POM 无标签，已按登记事实补）：${scopeOut.fallback.map((x) => x.coord).join('、') || '无'}`)
  lines.push(`    GPL 家族：${scopeOut.gpl.map((x) => `${x.coord}=${x.verdict.reason}`).join('；') || '无'}`)
  return lines
}

function selfTest() {
  let pass = 0
  let fail = 0
  let redSeen = 0
  let greenSeen = 0
  const expect = (name, got, want) => {
    if (got === want) { pass += 1; if (want === false) redSeen += 1; else greenSeen += 1 }
    else { fail += 1; console.log(`  [FAIL] ${name}：得到 ${got}，应为 ${want}`) }
  }
  const tree = String.raw`
+--- g:a:1.0
|    \--- g:b:2.0 -> 2.5
\--- g:c:3.0 (c)
\--- g:d:4.0
`
  const coords = parseTreeText(tree)
  expect('解析：根依赖 \\--- 不被漏掉', coords.has('g:d:4.0'), true)
  expect('解析：箭头取最终版本', coords.has('g:b:2.5'), true)
  expect('解析：约束行 (c) 不计成 artifact', coords.has('g:c:3.0'), false)
  expect('解析：坐标总数为 3', coords.size, 3)

  expect('许可：Apache 归宽松', classifyLicense('The Apache Software License, Version 2.0'), 'permissive')
  expect('许可：CDDL+GPL 归 GPL 家族', classifyLicense('CDDL + GPLv2 with classpath exception'), 'gpl')
  expect('许可：ML Kit 归专有', classifyLicense('ML Kit Terms of Service'), 'proprietary')
  expect('许可：空标签归 none', classifyLicense(''), 'none')
  expect('许可：未知文本不冒充宽松', classifyLicense('Some Custom Terms'), 'other')

  expect('登记：androidx 落 AndroidX', projectFor('androidx.compose.ui'), 'AndroidX')
  expect('登记：javax.annotation 落独立行', projectFor('javax.annotation'), 'javax.annotation-api')
  expect('登记：未知 group 不硬猜', projectFor('com.example.foo'), null)

  const j = (scope, coord, license, project) => judgeLicense(scope, coord, license, project).ok
  expect('裁决：运行时 GPL 判红', j('runtime', 'org.x:y:1', 'GNU General Public License v3', 'Kotlin'), false)
  expect('裁决：测试栈登记过的 CPE GPL 放过', j('unit', 'javax.annotation:javax.annotation-api:1.3.2', 'CDDL + GPLv2 with classpath exception', 'javax.annotation-api'), true)
  expect('裁决：运行时无标签走回退表', j('runtime', 'com.google.guava:listenablefuture:1.0', '', 'Guava'), true)
  expect('裁决：运行时无标签且无回退判红', j('runtime', 'com.example:none:1', '', 'Kotlin'), false)
  expect('裁决：运行时 EPL 要评审', j('runtime', 'x:y:1', 'Eclipse Public License 1.0', 'Kotlin'), false)
  expect('裁决：已登记专有不误杀', j('runtime', 'com.google.mlkit:text-recognition:16.0.0', 'ML Kit Terms of Service', 'ML Kit / Google 专有 SDK'), true)

  const goodVendor = '// 暂抄自上游\n// 来源文件 sha256: ' + 'a'.repeat(64)
  expect('抄件：来源 sha + 来源仓齐', judgeVendorText(goodVendor).ok, true)
  expect('抄件：缺来源 sha 判红', judgeVendorText('// 暂抄自上游\n').ok, false)

  expect('登记表：锚点数组必须全中', docHasAnchor('A B', ['A', 'B']), true)
  expect('登记表：缺一项即红', docHasAnchor('A B', ['A', 'C']), false)

  const toml = String.raw`
[libraries]
foo = { group = "androidx.core", name = "core-ktx", version = "1" }
bar = { group = "com.squareup.okhttp3", name = "okhttp" }
[plugins]
det = { id = "io.gitlab.arturbosch.detekt", version = "1.23.7" }
`
  const decl = declaredCoordinates(toml)
  expect('TOML：libraries 取 group/name', decl.includes('androidx.core:core-ktx'), true)
  expect('TOML：plugins 取 id', decl.includes('io.gitlab.arturbosch.detekt'), true)
  expect('TOML：无版本也能登记', decl.includes('com.squareup.okhttp3:okhttp'), true)

  const web = webDirectDeps(JSON.stringify({ dependencies: { react: '1' }, devDependencies: { vite: '1' } }))
  expect('Web：dependencies 与 devDependencies 都算直接依赖', web.length, 2)

  if (redSeen === 0 || greenSeen === 0) {
    console.log(`  [FAIL] 自证没有双向覆盖：红向 ${redSeen} / 绿向 ${greenSeen}`)
    fail += 1
  }
  console.log(`== 自证：${pass} 过 / ${fail} 红（红向 ${redSeen} · 绿向 ${greenSeen}）==`)
  return fail === 0 ? 0 : 1
}

function main() {
  const depsDir = path.resolve(ROOT, argValue('--deps-dir', 'android/build/logs'))
  const cache = argValue('--cache', path.join(os.homedir(), '.gradle', 'caches', 'modules-2', 'files-2.1'))
  const docFile = path.resolve(ROOT, argValue('--doc', 'records/open-source-tracking.md'))
  const reasons = []
  if (!fs.existsSync(cache)) reasons.push(`Gradle 缓存不在：${cache}`)
  if (!fs.existsSync(docFile)) reasons.push(`登记表不在：${docFile}`)
  if (reasons.length) {
    console.log('== MA-5.1 依赖与许可审计 ==')
    for (const r of reasons) console.log(`  [GAP] ${r} ⇒ 本轮不作数`)
    console.log('OSS_AUDIT_EXIT=2')
    process.exit(2)
  }
  const docText = readText(docFile)
  const scopes = ['runtime', 'unit', 'benchmark']
  const outs = scopes.map((scope) => auditScope(scope, path.join(depsDir, `ma51-deps-${scope}.log`), cache, docText))
  const vendor = vendorAudit(ROOT)
  const web = webAudit(ROOT, docText)
  const declared = declaredAudit(ROOT, docText)

  console.log('== MA-5.1 依赖与许可审计（离线）==')
  const gaps = []
  const failures = []
  for (const out of outs) {
    if (out.gap) { gaps.push(out.gap); continue }
    for (const line of summarize(out, out.scope)) console.log(line)
    failures.push(...out.failures)
  }
  console.log(`\n[直接声明] ${declared.count} 条坐标；失败 ${declared.failures.length}`)
  failures.push(...declared.failures)
  console.log(`[抄件] vendor/stragent ${vendor.files} 份；署名失败 ${vendor.failures.length}；Maeve 代码 ${vendor.maeve.length}；未登记 Apache 复制件 ${vendor.apache.length}`)
  failures.push(...vendor.failures.map((f) => `抄件：${f}`))
  for (const m of vendor.maeve) failures.push(`抄件：出现 Maeve 代码 ${m}`)
  for (const a of vendor.apache) failures.push(`抄件：Apache 头但未登记复制件 ${a}`)
  console.log(`[Web] 直接依赖 ${web.deps} 条；失败 ${web.failures.length}；读不到 ${web.gaps.length}`)
  failures.push(...web.failures.map((f) => `Web：${f}`))
  gaps.push(...web.gaps.map((g) => `Web：${g}`))

  if (failures.length) {
    console.log('\n-- 判红 --')
    for (const f of [...new Set(failures)]) console.log(`  [FAIL] ${f}`)
  }
  if (gaps.length) {
    console.log('\n-- 不作数 --')
    for (const g of gaps) console.log(`  [GAP] ${g}`)
  }
  if (failures.length) {
    console.log('\n== 结论：有判据红 ⇒ MA-5.1 未过 ==')
    console.log('OSS_AUDIT_EXIT=1')
    process.exit(1)
  }
  if (gaps.length) {
    console.log('\n== 结论：输入缺口 ⇒ 本轮不作数（不写成通过） ==')
    console.log('OSS_AUDIT_EXIT=2')
    process.exit(2)
  }
  console.log('\n== 结论：运行时 GPL 0 · 直接声明零未登记 · 抄件署名齐 · Web 直接依赖许可已读 ==')
  console.log('OSS_AUDIT_EXIT=0')
}

if (process.argv.includes('--self-test')) {
  process.exit(selfTest())
} else {
  main()
}