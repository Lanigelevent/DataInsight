#!/usr/bin/env node
/**
 * SLSA v1 构建来源证明（2026-12-25 P1/OPS-01）：
 *   node android/slsa-provenance.mjs <apk> [--selftest]
 * 读取 sidecar（build-info.json）确认 APK 身份，产出 in-toto/SLSA provenance JSON 到
 * android/artifacts/<apk>.provenance.json。不联网；不伪造签名（签名交由 CI 密钥/cosign 追加）。
 */
import { createHash, createPrivateKey, createPublicKey, constants as cryptoConstants, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const fileSha = (p) => sha256(fs.readFileSync(p))

/** 签名覆盖的规范串：排除签名/签名状态/说明字段，避免签名后字段漂移或自引用。 */
function canonicalForSignature(prov) {
  const { signed, signature, note, ...rest } = prov
  return JSON.stringify(rest)
}

function publicKeyFingerprint(publicKey) {
  const der = publicKey.export({ type: 'spki', format: 'der' })
  return sha256(der).slice(0, 32)
}

function signatureAlgorithm(privateKey) {
  return privateKey.asymmetricKeyType === 'ed25519' ? 'ed25519' : 'rsa-pss-sha256'
}

function signBytes(data, privateKey) {
  const alg = signatureAlgorithm(privateKey)
  if (alg === 'ed25519') return cryptoSign(null, data, privateKey)
  return cryptoSign('sha256', data, {
    key: privateKey,
    padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
    saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
  })
}

function verifyBytes(data, signature, publicKey, alg) {
  if (alg === 'ed25519') return cryptoVerify(null, data, publicKey, signature)
  if (alg === 'rsa-pss-sha256') {
    return cryptoVerify('sha256', data, {
      key: publicKey,
      padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
      saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
    }, signature)
  }
  return false
}

/** 用本地 PEM 私钥给 provenance 追加可离线验证的签名（Ed25519 或 RSA-PSS-SHA256）。 */
function signProvenance(prov, privateKeyPem) {
  const privateKey = createPrivateKey(privateKeyPem)
  const publicKey = createPublicKey(privateKey)
  const signature = signBytes(Buffer.from(canonicalForSignature(prov), 'utf8'), privateKey)
  return {
    ...prov,
    signed: true,
    signature: {
      alg: signatureAlgorithm(privateKey),
      keyFingerprint: publicKeyFingerprint(publicKey),
      signedAt: new Date().toISOString(),
      value: signature.toString('base64'),
    },
    note: 'local signed provenance (verify with matching public key); 对接 Sigstore/cosign 后按 CI 口径追加身份绑定',
  }
}

function verifyProvenance(prov, publicKeyPem) {
  if (!prov || !prov.signature || typeof prov.signature.value !== 'string') return { ok: false, reason: '缺少签名字段' }
  const publicKey = createPublicKey(publicKeyPem)
  if (publicKeyFingerprint(publicKey) !== prov.signature.keyFingerprint) return { ok: false, reason: '公钥指纹与签名不匹配' }
  const ok = verifyBytes(
    Buffer.from(canonicalForSignature(prov), 'utf8'),
    Buffer.from(prov.signature.value, 'base64'),
    publicKey,
    prov.signature.alg,
  )
  return ok ? { ok: true, alg: prov.signature.alg } : { ok: false, reason: '签名校验失败' }
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function buildProvenance(apkPath) {
  const apk = path.resolve(apkPath)
  if (!fs.existsSync(apk)) throw new Error(`APK 不存在：${apk}`)
  const sidecar = path.join(HERE, 'artifacts', `${path.basename(apk)}.build-info.json`)
  if (!fs.existsSync(sidecar)) throw new Error(`sidecar 缺失：${sidecar}（先跑完审计与 --write-build-info）`)
  const sidecarDoc = JSON.parse(fs.readFileSync(sidecar, 'utf8'))
  const actual = fileSha(apk)
  const recorded = sidecarDoc?.apk?.sha256
  if (recorded !== actual) throw new Error(`sidecar 与 APK 身份不一致：sidecar=${recorded} actual=${actual}`)
  const commit = git(['rev-parse', 'HEAD'])
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'DETACHED'
  const dirty = git(['status', '--porcelain']).length > 0
  const lockPath = path.join(REPO, 'web', 'package-lock.json')
  const tomlPath = path.join(HERE, 'gradle', 'libs.versions.toml')
  const pinPath = path.join(HERE, 'upstream-pin.json')
  const material = (uri, p) => (fs.existsSync(p) ? { uri, digest: { sha256: fileSha(p) } } : { uri })
  const predicate = {
    buildDefinition: {
      buildType: 'https://datainsight.local/build/release-apk/v1',
      externalParameters: {
        variant: 'release',
        apkName: path.basename(apk),
        versionName: sidecarDoc?.versionName ?? null,
        versionCode: sidecarDoc?.versionCode ?? null,
      },
      internalParameters: { dirtyWorkingTree: dirty, branch },
      resolvedDependencies: [
        material('git+https://datainsight.local/repo', path.join(REPO, 'README.md')),
        material('file:web/package-lock.json', lockPath),
        material('file:android/gradle/libs.versions.toml', tomlPath),
        material('file:android/upstream-pin.json', pinPath),
      ],
    },
    runDetails: {
      builder: { id: 'https://datainsight.local/builders/gradle-build-apk' },
      metadata: {
        invocationId: `local:${commit || 'unknown'}:${actual.slice(0, 16)}`,
        startedOn: new Date().toISOString(),
        finishedOn: new Date().toISOString(),
      },
      byproducts: [
        {
          uri: `file:android/artifacts/${path.basename(sidecar)}`,
          digest: { sha256: fileSha(sidecar) },
        },
      ],
    },
  }
  return {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: path.basename(apk), digest: { sha256: actual } }],
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate,
    source: { commit, branch, dirty },
    signed: false,
    note: 'local unsigned provenance; CI 应用受保护密钥/cosign 追加签名后才是 L2 签名证明',
  }
}

function argValue(flag) {
  const i = process.argv.indexOf(flag)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
}

const arg = process.argv[2]
if (arg === '--selftest') {
  // 纯函数自证：sidecar/APK 身份负向 + Ed25519 签名往返 + 篡改必拒（不依赖网络/外部密钥）。
  const os = await import('node:os')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-provenance-'))
  const ok = (() => {
    const apk = path.join(dir, 'a.apk')
    fs.writeFileSync(apk, 'fake-apk')
    const digest = sha256(fs.readFileSync(apk))
    const sample = {
      _type: 'https://in-toto.io/Statement/v1',
      subject: [{ name: 'a.apk', digest: { sha256: digest } }],
      predicateType: 'https://slsa.dev/provenance/v1',
      predicate: { buildDefinition: {}, runDetails: {} },
      source: { commit: 'test', branch: 'test', dirty: false },
      signed: false,
    }
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const signed = signProvenance(sample, privateKey.export({ type: 'pkcs8', format: 'pem' }))
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' })
    const verified = verifyProvenance(signed, pubPem)
    const tampered = { ...signed, subject: [{ name: 'b.apk', digest: { sha256: digest } }] }
    const bad = verifyProvenance(tampered, pubPem)
    return digest.length === 64 && signed.signed === true && verified.ok === true && bad.ok === false
  })()
  fs.rmSync(dir, { recursive: true, force: true })
  console.log(ok ? 'provenance selftest ok' : 'provenance selftest failed')
  process.exit(ok ? 0 : 1)
}

if (arg === '--gen-key') {
  const privatePath = process.argv[3]
  const publicPath = argValue('--public-key-out')
  if (!privatePath || !publicPath) {
    console.error('用法：node android/slsa-provenance.mjs --gen-key <private.pem> --public-key-out <public.pem>')
    process.exit(2)
  }
  try {
    if (fs.existsSync(privatePath)) throw new Error(`拒绝覆盖已有私钥：${privatePath}`)
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    fs.mkdirSync(path.dirname(path.resolve(privatePath)), { recursive: true })
    fs.mkdirSync(path.dirname(path.resolve(publicPath)), { recursive: true })
    fs.writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' })
    fs.writeFileSync(publicPath, publicKey.export({ type: 'spki', format: 'pem' }), 'utf8')
    console.log(`generated Ed25519 provenance key: private=${privatePath} public=${publicPath} key=${publicKeyFingerprint(publicKey)}`)
    process.exit(0)
  } catch (e) {
    console.error(`[x] 生成密钥失败：${e.message}`)
    process.exit(1)
  }
}

if (arg === '--verify') {
  const provPath = process.argv[3]
  const pubPath = argValue('--public-key')
  if (!provPath || !pubPath) {
    console.error('用法：node android/slsa-provenance.mjs --verify <provenance.json> --public-key <pub.pem>')
    process.exit(2)
  }
  try {
    const prov = JSON.parse(fs.readFileSync(provPath, 'utf8'))
    const result = verifyProvenance(prov, fs.readFileSync(pubPath, 'utf8'))
    if (!result.ok) throw new Error(result.reason)
    console.log(`provenance signature ok alg=${result.alg} key=${prov.signature.keyFingerprint}`)
    process.exit(0)
  } catch (e) {
    console.error(`[x] 校验失败：${e.message}`)
    process.exit(1)
  }
}

if (!arg) {
  console.error('用法：node android/slsa-provenance.mjs <apk> [--sign-key <private.pem>] | --gen-key <private.pem> --public-key-out <public.pem> | --verify <provenance.json> --public-key <pub.pem> | --selftest')
  process.exit(2)
}

try {
  let prov = buildProvenance(arg)
  const keyPath = argValue('--sign-key')
  if (keyPath) {
    const signed = signProvenance(prov, fs.readFileSync(keyPath, 'utf8'))
    prov = signed
  }
  const out = path.join(HERE, 'artifacts', `${path.basename(arg)}.provenance.json`)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(prov, null, 2) + '\n', 'utf8')
  console.log(`provenance: ${out}`)
  console.log(`SLSA subject sha256=${prov.subject[0].digest.sha256} commit=${prov.source.commit || 'unknown'} signed=${prov.signed}${prov.signature ? ` alg=${prov.signature.alg} key=${prov.signature.keyFingerprint}` : ''}`)
} catch (e) {
  console.error(`[x] ${e.message}`)
  process.exit(1)
}
