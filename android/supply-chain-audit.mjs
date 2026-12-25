#!/usr/bin/env node
/**
 * 供应链基线（2026-12-25 P0）：
 *   1) 从 web/package-lock.json + android/gradle/libs.versions.toml 生成 CycloneDX 1.5 SBOM；
 *   2) 离线拒绝已知高危/不兼容版本（xlsx < 0.20.2：CVE-2023-30533 / CVE-2024-22363）；
 *   3) 可选 --out <dir> 指定输出目录（默认 android/build/sbom）。
 * 不联网、不改源码；退出码 0=通过 / 1=有判据红 / 2=输入缺失。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const argv = process.argv.slice(2)
const outAt = argv.indexOf('--out')
const OUT_DIR = outAt >= 0 && argv[outAt + 1] ? path.resolve(argv[outAt + 1]) : path.join(HERE, 'build', 'sbom')

const tomlPath = path.join(HERE, 'gradle', 'libs.versions.toml')
const lockPath = path.join(ROOT, 'web', 'package-lock.json')
if (!fs.existsSync(lockPath) || !fs.existsSync(tomlPath)) {
  console.error(`[x] 输入缺失：lock=${fs.existsSync(lockPath)} toml=${fs.existsSync(tomlPath)}`)
  process.exit(2)
}

function parseToml(text) {
  let section = ''
  const versions = {}
  const libs = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const sec = /^\[([^\]]+)\]$/.exec(line)
    if (sec) { section = sec[1]; continue }
    if (section === 'versions') {
      const m = /^([A-Za-z0-9_-]+)\s*=\s*"([^"]+)"/.exec(line)
      if (m) versions[m[1]] = m[2]
    } else if (section === 'libraries') {
      const m = /^([A-Za-z0-9_-]+)\s*=\s*\{\s*group\s*=\s*"([^"]+)"\s*,\s*name\s*=\s*"([^"]+)"\s*,\s*version(?:\.ref)?\s*=\s*(?:"([^"]+)"|"([^"]+)")/.exec(line)
      if (m) libs.push({ alias: m[1], group: m[2], name: m[3], version: m[4] ?? m[5] ?? '' })
    }
  }
  return { versions, libs }
}

function semverParts(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''))
  return m ? m.slice(1, 4).map(Number) : null
}
function semverLt(v, threshold) {
  const a = semverParts(v); const b = semverParts(threshold)
  if (!a || !b) return false
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i]
  }
  return false
}

const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
const packages = lock.packages && typeof lock.packages === 'object' ? lock.packages : {}
const components = []
const failures = []
const webComponents = []
let webMissingLicense = 0
for (const [key, info] of Object.entries(packages)) {
  if (!key || !key.startsWith('node_modules/')) continue
  if (!info || !info.version) continue
  let name = info.name
  if (!name) {
    const idx = key.lastIndexOf('node_modules/')
    name = idx >= 0 ? key.slice(idx + 'node_modules/'.length) : key
  }
  const license = info.license || ''
  if (!license) webMissingLicense += 1
  const comp = {
    type: 'library',
    'bom-ref': `npm:${name}@${info.version}`,
    name,
    version: info.version,
    purl: `pkg:npm/${encodeURIComponent(name)}@${info.version}`,
    ...(license ? { licenses: [{ license: { id: license } }] } : {}),
    properties: [
      { name: 'ecosystem', value: 'npm' },
      { name: 'lock-resolved', value: String(info.resolved || '') },
      ...(info.integrity ? [{ name: 'lock-integrity', value: String(info.integrity) }] : []),
    ],
  }
  components.push(comp)
  webComponents.push(name)
  if (name === 'xlsx' && semverLt(info.version, '0.20.2')) {
    failures.push(`web 依赖 xlsx@${info.version} 存在已知高危（CVE-2023-30533 / CVE-2024-22363），要求 >= 0.20.2`)
  }
}

const toml = parseToml(fs.readFileSync(tomlPath, 'utf8'))
for (const lib of toml.libs) {
  const version = toml.versions[lib.version] || lib.version
  components.push({
    type: 'library',
    'bom-ref': `maven:${lib.group}:${lib.name}@${version}`,
    name: `${lib.group}:${lib.name}`,
    version,
    purl: `pkg:maven/${lib.group}/${lib.name}@${version}`,
    properties: [{ name: 'ecosystem', value: 'maven' }, { name: 'alias', value: lib.alias }],
  })
}

const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  serialNumber: `urn:uuid:datainsight-sbom-${new Date().toISOString().slice(0, 10)}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [{ vendor: 'DataInsight', name: 'supply-chain-audit.mjs', version: '1.0.0' }],
    component: { type: 'application', name: 'DataInsight', version: 'working-tree' },
  },
  components: components.sort((a, b) => a['bom-ref'].localeCompare(b['bom-ref'])),
}

fs.mkdirSync(OUT_DIR, { recursive: true })
const sbomPath = path.join(OUT_DIR, 'cyclonedx.json')
fs.writeFileSync(sbomPath, JSON.stringify(bom, null, 2) + '\n', 'utf8')
console.log(`SBOM: ${sbomPath}`)
console.log(`组件：npm ${webComponents.length} + maven ${toml.libs.length} = ${components.length}；npm 无 license 字段 ${webMissingLicense}`)
if (failures.length) {
  for (const f of failures) console.error(`[x] ${f}`)
  process.exit(1)
}
console.log('[ok] 供应链基线通过：无已知被拒绝的依赖版本')
