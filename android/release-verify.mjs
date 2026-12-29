#!/usr/bin/env node
/**
 * 发布物离线校验器（TT-33 离线部分，替代外部签名之前的独立复核入口）：
 *   node android/release-verify.mjs [--apk <path>] [--sbom <path>] [--json]
 *   node android/release-verify.mjs --selftest
 * 校验：APK ↔ sidecar 摘要/大小/四组指纹形状；APK ↔ provenance subject/提交祖先；
 *       APK 干净审计（调用 audit-apk.mjs）；SBOM CycloneDX 组件完整性。
 * 不联网、不读凭据；provenance signed=true 且提供公钥（默认 android/provenance-public.pem）时离线验签；
 * signed=false 如实告警而不伪造通过。
 */
import { createHash, createPublicKey, constants as cryptoConstants, verify as cryptoVerify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const HEX64 = /^[0-9a-f]{64}$/
const GROUPS = ['shell', 'capability', 'upstream', 'criteria']

function canonicalForSignature(prov) {
  const { signed, signature, note, ...rest } = prov
  return JSON.stringify(rest)
}

function verifyProvenanceSignature(prov, publicKeyPem) {
  try {
    const publicKey = createPublicKey(publicKeyPem)
    const fingerprint = sha256(publicKey.export({ type: 'spki', format: 'der' })).slice(0, 32)
    if (fingerprint !== prov.signature?.keyFingerprint) return '公钥指纹与签名不匹配'
    const data = Buffer.from(canonicalForSignature(prov), 'utf8')
    const signature = Buffer.from(String(prov.signature?.value || ''), 'base64')
    let ok = false
    if (prov.signature?.alg === 'ed25519') ok = cryptoVerify(null, data, publicKey, signature)
    else if (prov.signature?.alg === 'rsa-pss-sha256') {
      ok = cryptoVerify('sha256', data, {
        key: publicKey,
        padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
        saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
      }, signature)
    }
    return ok ? '' : '签名校验失败'
  } catch (error) {
    return `签名校验异常：${error.message}`
  }
}

function readJson(file, label, errors) {
  if (!fs.existsSync(file)) {
    errors.push(`${label} 缺失：${file}`)
    return null
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    errors.push(`${label} 不是合法 JSON：${error.message}`)
    return null
  }
}

export function verifyRelease(input) {
  const errors = []
  const warnings = []
  if (!fs.existsSync(input.apk)) return { ok: false, errors: [`APK 不存在：${input.apk}`], warnings, facts: {} }
  const apkBuf = fs.readFileSync(input.apk)
  const actualSha = sha256(apkBuf)
  const actualBytes = apkBuf.length
  const sidecar = readJson(input.sidecar, 'sidecar', errors)
  if (sidecar) {
    if (sidecar.schema !== 'datainsight-build-info/2') errors.push(`sidecar schema 不认：${sidecar.schema}`)
    if (sidecar.apk?.sha256 !== actualSha) errors.push(`sidecar APK 摘要不一致：sidecar=${sidecar.apk?.sha256} actual=${actualSha}`)
    if (sidecar.apk?.bytes != null && sidecar.apk.bytes !== actualBytes) errors.push(`sidecar APK 字节不一致：sidecar=${sidecar.apk.bytes} actual=${actualBytes}`)
    if (!HEX64.test(sidecar.aggregate || '')) errors.push('sidecar aggregate 不是 64 位 sha256')
    for (const g of GROUPS) {
      if (!HEX64.test(sidecar.groups?.[g] || '')) errors.push(`sidecar 组指纹缺失或形状不对：${g}`)
      if (!(sidecar.files?.[g] > 0)) errors.push(`sidecar 组文件数缺失：${g}`)
    }
    if ((sidecar.missingInputs ?? []).length > 0 || (sidecar.absentGroups ?? []).length > 0) errors.push('sidecar 记录输入不完整（missing/absent 非空）')
  }
  const prov = readJson(input.provenance, 'provenance', errors)
  let sourceCommit = ''
  if (prov) {
    const subject = Array.isArray(prov.subject) ? prov.subject[0] : null
    if (!subject) errors.push('provenance 缺 subject')
    else {
      if (subject.name !== path.basename(input.apk)) errors.push(`provenance subject 名称不一致：${subject.name}`)
      if (subject.digest?.sha256 !== actualSha) errors.push(`provenance subject 摘要不一致：${subject.digest?.sha256} actual=${actualSha}`)
    }
    if (prov.predicate?.buildDefinition?.externalParameters?.apkName !== path.basename(input.apk)) errors.push('provenance apkName 不一致')
    sourceCommit = prov.source?.commit || prov.predicate?.buildDefinition?.resolvedDependencies?.[0]?.digest?.sha256 || ''
    if (!/^[0-9a-f]{40}$/.test(prov.source?.commit || '')) errors.push('provenance source.commit 不是 40 位 sha1')
    else if (typeof input.isAncestor === 'function' && !input.isAncestor(prov.source.commit)) errors.push(`provenance 提交不在当前 HEAD 历史上：${prov.source.commit}`)
    if (prov.signed === true && !prov.signature?.value) errors.push('provenance 声明 signed=true 但缺签名')
    else if (prov.signed === true) {
      if (typeof input.publicKeyPem === 'string' && input.publicKeyPem.trim()) {
        const why = verifyProvenanceSignature(prov, input.publicKeyPem)
        if (why) errors.push(`provenance 签名无效：${why}`)
      } else {
        warnings.push('provenance signed=true 但未提供公钥：仅确认签名字段在场，未做离线验签')
      }
    }
    if (prov.signed !== true) warnings.push('provenance signed=false（未启用本地签名密钥；启用后出包链会签）')
  }
  const sbom = readJson(input.sbom, 'SBOM', errors)
  let components = 0
  if (sbom) {
    if (sbom.bomFormat !== 'CycloneDX') errors.push(`SBOM bomFormat 不认：${sbom.bomFormat}`)
    if (!Array.isArray(sbom.components) || sbom.components.length === 0) errors.push('SBOM components 为空')
    else {
      components = sbom.components.length
      const bad = sbom.components.filter((c) => !c?.name || !c?.version).length
      if (bad > 0) errors.push(`SBOM 有 ${bad} 个组件缺 name/version`)
    }
    if (!sbom.serialNumber) errors.push('SBOM 缺 serialNumber')
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    facts: { apk: path.basename(input.apk), bytes: actualBytes, sha256: actualSha, components, sourceCommit, signed: prov?.signed === true },
  }
}

function gitAncestor(commit) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd: REPO, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function selftest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-release-verify-'))
  try {
    const apk = path.join(dir, 'DataInsight-0.0.0.apk')
    const sidecar = path.join(dir, 'sidecar.json')
    const prov = path.join(dir, 'prov.json')
    const sbom = path.join(dir, 'sbom.json')
    fs.writeFileSync(apk, 'apk-bytes')
    const digest = sha256(fs.readFileSync(apk))
    const base = {
      sidecar: {
        schema: 'datainsight-build-info/2',
        aggregate: 'a'.repeat(64),
        groups: Object.fromEntries(GROUPS.map((g) => [g, 'b'.repeat(64)])),
        files: Object.fromEntries(GROUPS.map((g) => [g, 1])),
        absentGroups: [],
        missingInputs: [],
        apk: { sha256: digest, bytes: fs.statSync(apk).size },
      },
      provenance: {
        subject: [{ name: path.basename(apk), digest: { sha256: digest } }],
        predicate: { buildDefinition: { externalParameters: { apkName: path.basename(apk) } } },
        source: { commit: 'c'.repeat(40), branch: 'master', dirty: false },
        signed: false,
      },
      sbom: { bomFormat: 'CycloneDX', specVersion: '1.5', serialNumber: 'urn:uuid:x', components: [{ name: 'a', version: '1' }] },
    }
    const write = (s, p, b) => {
      fs.writeFileSync(sidecar, JSON.stringify(s))
      fs.writeFileSync(prov, JSON.stringify(p))
      fs.writeFileSync(sbom, JSON.stringify(b))
      return verifyRelease({ apk, sidecar, provenance: prov, sbom, isAncestor: () => true })
    }
    const ok = write(base.sidecar, base.provenance, base.sbom)
    const badSidecar = write({ ...base.sidecar, apk: { sha256: 'd'.repeat(64) } }, base.provenance, base.sbom)
    const badProv = write(base.sidecar, { ...base.provenance, subject: [{ name: path.basename(apk), digest: { sha256: 'e'.repeat(64) } }] }, base.sbom)
    const badSbom = write(base.sidecar, base.provenance, { ...base.sbom, components: [] })
    const badSigned = write(base.sidecar, { ...base.provenance, signed: true }, base.sbom)
    const good = ok.ok === true && ok.warnings.some((w) => w.includes('signed=false'))
    const red = badSidecar.ok === false && badProv.ok === false && badSbom.ok === false && badSigned.ok === false
    console.log(good && red ? 'release-verify selftest ok' : 'release-verify selftest failed')
    return good && red
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv.includes('--selftest')) {
  process.exit(selftest() ? 0 : 1)
}

const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const version = (/versionName\s+"([^"]+)"/.exec(fs.readFileSync(path.join(HERE, 'app', 'build.gradle'), 'utf8')) || [])[1] || '1.2.13'
const apk = path.resolve(arg('--apk', path.join(REPO, `DataInsight-${version}.apk`)))
const sidecar = path.join(HERE, 'artifacts', `${path.basename(apk)}.build-info.json`)
const provenance = path.join(HERE, 'artifacts', `${path.basename(apk)}.provenance.json`)
const sbom = path.resolve(arg('--sbom', path.join(HERE, 'build', 'sbom', 'cyclonedx.json')))
const publicKeyPath = path.resolve(arg('--public-key', path.join(HERE, 'provenance-public.pem')))
const publicKeyPem = fs.existsSync(publicKeyPath) ? fs.readFileSync(publicKeyPath, 'utf8') : undefined
const result = verifyRelease({ apk, sidecar, provenance, sbom, isAncestor: gitAncestor, publicKeyPem })
if (result.ok) {
  try {
    execFileSync(process.execPath, [path.join(HERE, 'audit-apk.mjs'), apk], { cwd: REPO, stdio: 'pipe', timeout: 120000 })
  } catch (error) {
    result.ok = false
    result.errors.push(`audit-apk 复核失败：${String(error?.stdout ?? error?.message ?? error).slice(0, 300)}`)
  }
}
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else {
  for (const w of result.warnings) console.log(`[warn] ${w}`)
  for (const e of result.errors) console.log(`[FAIL] ${e}`)
  if (result.ok) {
    console.log(`release-verify ok：${result.facts.apk} ${result.facts.bytes}B sha256=${result.facts.sha256.slice(0, 16)}… components=${result.facts.components} signed=${result.facts.signed}`)
  } else {
    console.log('== release-verify FAILED ==')
  }
}
process.exit(result.ok ? 0 : 1)
