/* 描述里的「返回 {…}」是对外承诺（M3-C-015：能力描述就是产品表面），
 * 本模块把它解析成**承诺的返回键清单**，供门禁拿真实 exec 的返回逐键核对。
 *
 * 为什么要单独成模块（M3-C-018：呈现/口径规则必须可求值）：
 *   解析是纯函数，门禁不需要浏览器、不需要网络就能判对错；判据本身也能被反证
 *   （给一个不存在的键，必须被报出来）。
 *
 * 解析口径（与十条能力现行描述一致）：
 *   · 只认「返回 {…}」里的**第一层**键名，嵌套结构里的键（如 items:[{row, cells}] 的
 *     row/cells）不算顶层承诺——它们由数组元素的形状另说；
 *   · 键名后带 `?` 的算**可选**键，不要求一定出现（描述里用它表示"视情况给"）；
 *   · 描述里没有「返回 {」时返回 null，由调用方决定是"没承诺"还是"缺承诺"。
 */
'use strict';

function matchBrace(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return null; // 花括号不配对：描述本身写坏了
}

/** 从能力描述里取出顶层承诺：{ required:[键…], optional:[键…] }；没有「返回 {」则返回 null。 */
function declaredReturnKeys(description) {
  const desc = String(description || '');
  const at = desc.search(/返回\s*\{/);
  if (at < 0) return null;
  const open = desc.indexOf('{', at);
  const body = matchBrace(desc, open);
  if (body === null) return null;

  const required = [];
  const optional = [];
  // 只在第一层取键名：depth 由花括号与方括号共同推进，深度 >0 的片段一律跳过
  let depth = 0;
  let token = '';
  const flush = () => {
    const trimmed = token.trim();
    token = '';
    if (!trimmed) return;
    const m = /^([A-Za-z][A-Za-z0-9_]*)\s*(\?)?$/.exec(trimmed);
    if (!m) return;
    (m[2] ? optional : required).push(m[1]);
  };
  for (const ch of body) {
    if (ch === '{' || ch === '[') {
      if (depth === 0) flush();
      depth += 1;
      if (depth > 1) token = '';
      continue;
    }
    if (ch === '}' || ch === ']') {
      depth -= 1;
      token = '';
      continue;
    }
    if (ch === ',') {
      if (depth === 0) flush();
      continue;
    }
    if (ch === ':') {
      if (depth === 0) {
        const m = /^([A-Za-z][A-Za-z0-9_]*)\s*(\?)?$/.exec(token.trim());
        if (m) (m[2] ? optional : required).push(m[1]);
        token = '';
      } else {
        token = ''; // 嵌套层里的内容不参与顶层判断
      }
      continue;
    }
    if (depth >= 0) token += ch;
  }
  if (depth === 0) flush();
  return { required, optional };
}

/** 描述承诺了但真实返回里没有的键（可选键不算）。 */
function missingDeclaredKeys(description, result) {
  const declared = declaredReturnKeys(description);
  if (!declared) return [];
  const got = result && typeof result === 'object' ? Object.keys(result) : [];
  return declared.required.filter((k) => !got.includes(k));
}

module.exports = { declaredReturnKeys, missingDeclaredKeys };
