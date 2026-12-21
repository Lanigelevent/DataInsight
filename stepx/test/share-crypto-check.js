/**
 * share-crypto 单测（D5-T-201）。
 *
 * 验证：加密 → 解密往返一致；口令错误抛错；篡改密文抛错；URL 编解码往返一致。
 * 运行：node stepx/test/share-crypto-check.js
 */
'use strict'

const { encryptShare, decryptShare, buildShareUrl, parseShareUrl } = require('../lib/share-crypto')

let pass = 0
let fail = 0

function assert (cond, label) {
  if (cond) { pass++; console.log(`  ✓ ${label}`) }
  else { fail++; console.error(`  ✗ ${label}`) }
}

function assertThrows (fn, label) {
  try { fn(); fail++; console.error(`  ✗ ${label}（应该抛错但没有）`) }
  catch { pass++; console.log(`  ✓ ${label}`) }
}

console.log('share-crypto 单测\n')

// --- 1. 基本往返
console.log('1. 加密 → 解密往返')
{
  const plaintext = '## 月度销售分析\n\n总销售额 ¥1,234,567，同比增长 12.3%。\n\n| 门店 | 销售额 |\n|------|--------|\n| A | ¥500 |'
  const passphrase = '测试口令-中文&特殊字符=ok'
  const encrypted = encryptShare(plaintext, passphrase, { title: '月度报告' })
  assert(encrypted.ciphertext.length > 0, '密文非空')
  assert(encrypted.salt.length > 0, '盐非空')
  assert(encrypted.iv.length > 0, 'IV 非空')
  assert(encrypted.title === '%E6%9C%88%E5%BA%A6%E6%8A%A5%E5%91%8A', '标题 URL 编码正确')

  const decrypted = decryptShare(encrypted, passphrase)
  assert(decrypted === plaintext, '解密结果与原文一致')
}

// --- 2. 口令错误
console.log('\n2. 口令错误')
{
  const encrypted = encryptShare('secret data', 'correct-password')
  assertThrows(
    () => decryptShare(encrypted, 'wrong-password'),
    '错误口令解密应抛错',
  )
}

// --- 3. 密文篡改
console.log('\n3. 密文篡改')
{
  const encrypted = encryptShare('important data', 'my-password')
  /* 篡改必须**真的改到东西**。旧写法把第 6 位写成 'A'，而那一位本来就是 'A' 时（现测：2000 次加密里
   * 27 次 ≈ 1.35%），"篡改后的密文"与原密文逐字相同，解密当然成功 ⇒ 这条判据每隔几十次会**合法地红
   * 一次**，而红话（"篡改密文后解密应抛错"）会把人的注意力引向"加密有问题"——D5-T-229。
   * 现在按位翻成一个一定不同的字符，并把"确实改了"当成一条独立判据先问一遍：
   * **尺子空转时要红的是尺子，不是产品。** */
  const flipped = encrypted.ciphertext.charAt(5) === 'A' ? 'B' : 'A'
  const tampered = { ...encrypted, ciphertext: encrypted.ciphertext.substring(0, 5) + flipped + encrypted.ciphertext.substring(6) }
  assert(tampered.ciphertext !== encrypted.ciphertext, '篡改确实改变了密文（这条先成立，下面那句"解密应抛错"才不是在空转）')
  assertThrows(
    () => decryptShare(tampered, 'my-password'),
    '篡改密文后解密应抛错',
  )
}

// --- 4. URL 往返
console.log('\n4. 分享链接编解码往返')
{
  const plaintext = '这是一份需要加密分享的报告内容。'
  const passphrase = 'url-test-pass'
  const encrypted = encryptShare(plaintext, passphrase, { title: '测试报告' })
  const url = buildShareUrl(encrypted)

  assert(url.startsWith('datainsight://share#'), 'URL scheme 正确')
  assert(url.includes('v=1'), 'URL 含版本号')
  assert(url.includes('d='), 'URL 含密文')
  assert(url.includes('s='), 'URL 含盐')
  assert(url.includes('i='), 'URL 含 IV')
  assert(url.includes('t='), 'URL 含标题')

  const parsed = parseShareUrl(url)
  assert(parsed !== null, '解析成功')
  assert(parsed.version === 1, '版本号正确')
  assert(parsed.ciphertext === encrypted.ciphertext, '密文一致')
  assert(parsed.salt === encrypted.salt, '盐一致')
  assert(parsed.iv === encrypted.iv, 'IV 一致')
  assert(parsed.title === '测试报告', '标题一致')

  const decrypted = decryptShare(parsed, passphrase)
  assert(decrypted === plaintext, '从 URL 解析后解密结果与原文一致')
}

// --- 5. 非法 URL
console.log('\n5. 非法 URL 解析')
{
  assert(parseShareUrl('') === null, '空串返回 null')
  assert(parseShareUrl('https://example.com') === null, '非 datainsight scheme 返回 null')
  assert(parseShareUrl('datainsight://share') === null, '无 fragment 返回 null')
  assert(parseShareUrl('datainsight://share#v=2&d=abc&s=def&i=ghi') === null, '不支持的版本返回 null')
  assert(parseShareUrl('datainsight://share#v=1&d=&s=&i=') === null, '空字段返回 null')
}

// --- 6. 空输入
console.log('\n6. 空输入校验')
{
  assertThrows(() => encryptShare('', 'pass'), '空 plaintext 抛错')
  assertThrows(() => encryptShare('data', ''), '空 passphrase 抛错')
  assertThrows(() => decryptShare({ ciphertext: '', salt: 'a', iv: 'b' }, 'pass'), '空 ciphertext 抛错')
}

// --- 7. 每次加密产出不同（随机盐/IV）
console.log('\n7. 随机性')
{
  const a = encryptShare('same data', 'same pass')
  const b = encryptShare('same data', 'same pass')
  assert(a.ciphertext !== b.ciphertext, '同一输入两次加密密文不同（盐/IV 随机）')
  assert(a.salt !== b.salt, '盐不同')
  assert(a.iv !== b.iv, 'IV 不同')
  // 但都能用同一口令解密
  assert(decryptShare(a, 'same pass') === 'same data', '第一次可解密')
  assert(decryptShare(b, 'same pass') === 'same data', '第二次可解密')
}

// --- 汇总
console.log(`\n${'='.repeat(40)}`)
console.log(`结果：${pass} 通过，${fail} 失败`)
if (fail > 0) process.exit(1)
