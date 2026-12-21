/* =============================================================================
 * 报告净化：把「程序判定为疑似编造的内容」在正文里打码。
 *
 * 为什么必须打码而不只是提示：提示管不住"顺手读一眼就信了"——用户看到的是
 * 完整通顺的报告，未验证的数字混在里面根本无法分辨。打码让它在视觉上
 * 不可能被忽略：「West 区销售额是 South 区的 █ 倍」读起来就是断的。
 *
 * 本模块只负责**怎么打**，不负责**打什么**（判定在 report-verify.ts）。
 * 关键约束是打码必须精准：误伤一个有依据的数字，比不打码更糟——
 * 用户会因此怀疑整段报告，而那段其实是对的。
 * ========================================================================== */

/** 数字边界：前后不能再是数字、小数点、千分位逗号 */
const NUMBER_EDGE = /[\d.,]/

/** 标识符边界：前后不能再是字母、数字、下划线（"Sales" 不打进 "SalesAmount"） */
const WORD_EDGE = /[A-Za-z0-9_]/

/**
 * 按「完整 token」打码：只替换独立出现的 needle，更长 token 里的子串保持原样。
 *
 * 为什么不能直接 `text.split(needle).join(mask)`：那样会把 '18' 换成 '██'，
 * 连带毁掉 '2018'、'3.18'、'1,180'——这些是**有依据**的数字。
 * 同理 'Sales' 会毁掉 'SalesAmount'。
 *
 * 不用正则 lookbehind：老 WebView（Android 5 内核、iOS 15 以下）不支持，
 * 而这是净化路径，不支持就等于把脏内容原样展示给用户。手写扫描没有兼容问题。
 */
function maskWhole(
  text: string,
  needle: string,
  isEdge: (char: string) => boolean,
): string {
  if (needle === '') return text
  const mask = '█'.repeat(needle.length)
  let out = ''
  let cursor = 0
  for (;;) {
    const found = text.indexOf(needle, cursor)
    if (found < 0) {
      out += text.slice(cursor)
      break
    }
    const before = found > 0 ? text[found - 1] : ''
    const after = text[found + needle.length] ?? ''
    // 空串不当边界字符（首尾位置天然是边界）
    const atBoundary = (before === '' || !isEdge(before)) && (after === '' || !isEdge(after))
    out += text.slice(cursor, found)
    out += atBoundary ? mask : needle
    cursor = found + needle.length
  }
  return out
}

/** 打码一个独立出现的数字（如 '18' 不会命中 '2018' 里的 18） */
export function maskNumber(text: string, value: string): string {
  return maskWhole(text, value, (char) => NUMBER_EDGE.test(char))
}

/** 打码一个独立出现的标识符（如 'Sales' 不会命中 'SalesAmount'） */
export function maskToken(text: string, token: string): string {
  return maskWhole(text, token, (char) => WORD_EDGE.test(char))
}
