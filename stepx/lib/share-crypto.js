/**
 * E2E 加密分享（D5-T-201，从 dsh-go 的加密分享引进）。
 *
 * 为什么要有它：现有的分享（ExportShare / shareMarkdown）把报告原文交给系统分享面板——
 * 任何拿到这条消息的人都能读。E2E 加密分享解决的是「我想把分析结果给同事看，但不想
 * 让中间渠道（微信/邮件/网盘）读到内容」的场景。
 *
 * 设计：
 *   - 算法：AES-256-GCM（认证加密，篡改即解密失败）+ PBKDF2-SHA256 密钥派生
 *   - 口令：**不进入分享链接**，由发送者口头 / 另开私密通道告知接收者
 *   - 链接格式：`datainsight://share#v=2&d=<base64url 密文>&s=<base64url 盐>&i=<base64url IV>&t=<标题>`
 *   - v=2 起把标题（`t` 的 URL 编码原文）作为 GCM 附加认证数据（AAD）绑定进密文：
 *     中间人篡改链接里的标题会让认证标签校验失败；v=1 旧链接仍可解密（无 AAD，兼容旧版本）。
 *   - 盐 16 字节、IV 12 字节、PBKDF2 迭代 100_000 次（2026 年 OWASP 推荐值）
 *
 * 本模块是纯函数，零外部依赖，JVM 侧有同一套算法的 Kotlin 实现（ShareCrypto.kt）。
 * 两端独立实现、同一套输入必须产出可互操作的解密结果——这是跨平台互操作的基本纪律。
 */
'use strict'

const { randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv } = require('node:crypto')

const ALGO = 'aes-256-gcm'
const PBKDF2_ITERATIONS = 100_000
const KEY_LEN = 32 // AES-256
const SALT_LEN = 16
const IV_LEN = 12 // GCM 推荐 96 bit
const SHARE_VERSION = 2
const AAD_PREFIX = 'datainsight-share:v2|'

/**
 * 把报告内容用口令加密，产出可拼进 URL 的分享载荷。
 *
 * @param {string} plaintext 要加密的明文（通常是 Markdown 报告全文）
 * @param {string} passphrase 口令（不进入链接，由发送者另通道告知接收者）
 * @param {object} [opts] 可选：title（报告标题，明文放进链接方便接收方预览）
 * @returns {{ version: number, ciphertext: string, salt: string, iv: string, title: string }}
 *   三个字段均为 base64url 编码（无填充），title 为 URL 编码原文，可直接拼 URL。
 */
function encryptShare (plaintext, passphrase, opts = {}) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('encryptShare: plaintext 不能为空')
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('encryptShare: passphrase 不能为空')
  }
  const salt = randomBytes(SALT_LEN)
  const iv = randomBytes(IV_LEN)
  const key = pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, KEY_LEN, 'sha256')
  const cipher = createCipheriv(ALGO, key, iv)
  const title = encodeURIComponent(opts.title || '')
  cipher.setAAD(Buffer.from(AAD_PREFIX + title, 'utf8'))
  const enc = cipher.update(plaintext, 'utf8')
  const final = cipher.final()
  const tag = cipher.getAuthTag() // 16 字节认证标签
  // 密文 = 加密结果 + 认证标签（拼在一起，解密时拆开）
  const blob = Buffer.concat([enc, final, tag])
  return {
    version: SHARE_VERSION,
    ciphertext: toBase64Url(blob),
    salt: toBase64Url(salt),
    iv: toBase64Url(iv),
    title,
  }
}

/**
 * 用口令解密分享载荷，还原明文。
 *
 * @param {{ version?: number, ciphertext: string, salt: string, iv: string, title?: string, titleEncoded?: string }} payload
 *   encryptShare 的产出，或 parseShareUrl 的解析结果（v=1 旧载荷可无 version，按 v=1 无 AAD 处理）
 * @param {string} passphrase 口令
 * @param {{ title?: string }} [opts] 可选：title 为原始标题（覆盖 payload 中的编码标题）
 * @returns {string} 解密后的明文
 * @throws {Error} 口令错误 / 密文被篡改 / 格式不对，一律抛错（不返回空串冒充成功）
 */
function decryptShare (payload, passphrase, opts = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('decryptShare: payload 必须是对象')
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('decryptShare: passphrase 不能为空')
  }
  const { ciphertext, salt, iv } = payload
  if (!ciphertext || !salt || !iv) {
    throw new Error('decryptShare: 缺少 ciphertext / salt / iv')
  }
  const version = payload.version === undefined ? 1 : payload.version
  if (version !== 1 && version !== 2) {
    throw new Error(`decryptShare: 不支持的版本 ${version}`)
  }
  const blob = fromBase64Url(ciphertext)
  const saltBuf = fromBase64Url(salt)
  const ivBuf = fromBase64Url(iv)
  if (blob.length < 16) {
    throw new Error('decryptShare: 密文太短，不含认证标签')
  }
  // 拆开：最后 16 字节是 GCM 认证标签，前面是真正的密文
  const tag = blob.subarray(blob.length - 16)
  const enc = blob.subarray(0, blob.length - 16)
  const key = pbkdf2Sync(passphrase, saltBuf, PBKDF2_ITERATIONS, KEY_LEN, 'sha256')
  const decipher = createDecipheriv(ALGO, key, ivBuf)
  decipher.setAuthTag(tag)
  if (version === 2) {
    const encodedTitle = opts.title !== undefined
      ? encodeURIComponent(opts.title)
      : payload.titleEncoded !== undefined
        ? payload.titleEncoded
        : payload.title || ''
    decipher.setAAD(Buffer.from(AAD_PREFIX + encodedTitle, 'utf8'))
  }
  const dec = decipher.update(enc)
  const final = decipher.final()
  return Buffer.concat([dec, final]).toString('utf8')
}

/**
 * 把加密产出拼成分享链接。
 *
 * @param {{ ciphertext: string, salt: string, iv: string, title: string }} encrypted
 * @returns {string} `datainsight://share#v=2&d=...&s=...&i=...&t=...`
 */
function buildShareUrl (encrypted) {
  const version = encrypted.version === undefined ? 1 : encrypted.version
  const hash = [
    `v=${version}`,
    `d=${encrypted.ciphertext}`,
    `s=${encrypted.salt}`,
    `i=${encrypted.iv}`,
    `t=${encrypted.title}`,
  ].join('&')
  return `datainsight://share#${hash}`
}

/**
 * 从分享链接解析出加密载荷。
 *
 * @param {string} url `datainsight://share#...`
 * @returns {{ version: number, ciphertext: string, salt: string, iv: string, title: string, titleEncoded: string } | null}
 *   格式不对返回 null（不抛错——深链可能从剪贴板粘贴过来，格式不可信）。
 */
function parseShareUrl (url) {
  if (typeof url !== 'string') return null
  const hashIdx = url.indexOf('#')
  if (hashIdx < 0) return null
  const scheme = url.substring(0, hashIdx)
  if (scheme !== 'datainsight://share') return null
  const params = new URLSearchParams(url.substring(hashIdx + 1))
  const version = parseInt(params.get('v') || '0', 10)
  const ciphertext = params.get('d') || ''
  const salt = params.get('s') || ''
  const iv = params.get('i') || ''
  const title = params.get('t') || ''
  if ((version !== 1 && version !== 2) || !ciphertext || !salt || !iv) return null
  return { version, ciphertext, salt, iv, title, titleEncoded: encodeURIComponent(title) }
}

// -------------------------------------------------------------- 编码工具

function toBase64Url (buf) {
  return buf.toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function fromBase64Url (str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4))
  return Buffer.from((str + pad).replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

module.exports = {
  encryptShare,
  decryptShare,
  buildShareUrl,
  parseShareUrl,
  // 测试用：暴露常量，生产代码不该依赖这些值。
  _test: { ALGO, PBKDF2_ITERATIONS, KEY_LEN, SALT_LEN, IV_LEN, SHARE_VERSION, AAD_PREFIX },
}
