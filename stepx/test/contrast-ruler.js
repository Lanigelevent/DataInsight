/* =============================================================================
 * 文字对比度尺子（纯判据，零依赖，**在测试侧**）
 *
 * 为什么放在 test/ 而不是 console/：控制台自己不判对比度——没有任何界面会渲染"这条
 * 读得清读不清"的结论，把尺子写进产品目录就是一段死代码；而两把尺子（闸门第 16 类的
 * 静态盘点、browser-check 的实测判定）必须**同一个口径**，否则同一处颜色会出现
 * "静态判红、实测判绿"。一处算式，两个消费方（C-023：尺子在被验对象之外，且不许各写一份）。
 *
 * 口径（WCAG 2.1 相对亮度与对比率，逐条自己算，不引第三方）：
 *   · L = 0.2126R' + 0.7152G' + 0.0722B'，通道先 sRGB 线性化（≤0.03928 走 /12.92 段）；
 *   · 对比率 = (最亮 + 0.05) / (最暗 + 0.05)，与前后顺序无关；
 *   · 门槛：正文 4.5；大字 3.0（≥24px，或 ≥18.66px 且字重 ≥700）；
 *   · 薄冰带：过了门槛但不足 5.0 —— **只报不判红**（判红会让人去动不该动的东西，
 *     不报则下一次调 token 时静默越线，两头都要避开）。
 *
 * 三条纪律写死在算式里：
 *   1) 解析不出来的颜色是**判据失败**，不是跳过（"取不到 ≠ 正常"）；
 *   2) 半透明一律先合成到不透明底再算，合成不了（底也带 alpha）就报 unauditable；
 *   3) `color:` 引用的不是 token（inherit / currentColor / 字面量）时不猜——进 unpin 清单，
 *      由调用方按"登记的缺口"逐条核对（静态盘不到的一律由实测层兜）。
 * ========================================================================== */

const AA_NORMAL = 4.5;
const AA_LARGE = 3;
const THIN_BAND = 5.0;
const LARGE_PX = 24;
const LARGE_BOLD_PX = 18.66;
const LARGE_BOLD_WEIGHT = 700;
/* 亮度高于这条线的文字视为"反白字"：它只在深底上读得清，
 * 因此不参与"浅色底盘点"，改为要求它所在的规则块自带底色声明。 */
const LIGHT_INK_LUMINANCE = 0.45;
/* 组件规则块里没有 background 时，文字实际落在的两处面板底（:root 语义 token）。 */
const PANEL_SURFACES = ['--surface', '--background'];

/* ── 颜色值 ─────────────────────────────────────────────────────────────── */

/** 认 `rgb(R G B)` / `rgb(R, G, B)` / `rgba(...)` / `#hex3` / `#hex6`；
 *  其余（含 transparent / inherit）返回 null，由调用方决定怎么报。 */
function parseColor(text) {
  const s = String(text === undefined || text === null ? '' : text).trim();
  let m = /^rgba?\(([^)]*)\)$/i.exec(s);
  if (m) {
    const parts = m[1].trim().split(/[\s,/]+/).filter((x) => x !== '').map(Number);
    if (parts.length < 3 || parts.slice(0, 4).some((n) => !Number.isFinite(n))) return null;
    const a = parts.length > 3 ? parts[3] : 1;
    if (parts[0] < 0 || parts[0] > 255 || parts[1] < 0 || parts[1] > 255 || parts[2] < 0 || parts[2] > 255) return null;
    if (!(a >= 0 && a <= 1)) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a };
  }
  m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (m) {
    const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  return null;
}

function luminance(c) {
  const chan = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(c.r) + 0.7152 * chan(c.g) + 0.0722 * chan(c.b);
}

/** 对比率：与顺序无关，同色返回 1。任一通道非有限值 → null（不装成 1）。 */
function contrastRatio(a, b) {
  if (!a || !b) return null;
  if (![a.r, a.g, a.b, b.r, b.g, b.b].every((n) => Number.isFinite(n))) return null;
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** fg 叠在**不透明**的 bg 上得到的实色。fg 带 alpha 时必须先合成再算，
 *  否则"50% 灰字压白底"会被当成深字混过判据。 */
function composite(fg, bg) {
  if (!fg || !bg) return null;
  const a = Number.isFinite(fg.a) ? fg.a : 1;
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

function thresholdFor(px, weight) {
  const size = Number(px);
  const wt = Number(weight);
  const bold = Number.isFinite(wt) ? wt >= LARGE_BOLD_WEIGHT : false;
  if (Number.isFinite(size) && (size >= LARGE_PX || (size >= LARGE_BOLD_PX && bold))) return AA_LARGE;
  return AA_NORMAL;
}

/* ── 实测层用的判读：一条观察值 → 结论 ───────────────────────────────────── */

/** row = { fg, bg, px, wt, text?, n?, sel? }，颜色是**已经解析好的** {r,g,b,a}。
 *  半透明底（bg.a<1）静态与实测都算不准 → 进 unverifiable，不判通过也不判红。 */
function judgeInk(row) {
  if (!row || !row.fg || !row.bg) return { kind: 'unverifiable', why: '缺前景或背景读数' };
  if (!(row.bg.a >= 1)) return { kind: 'unverifiable', why: '底色带透明度，合成链断了' };
  const on = row.fg.a < 1 ? composite(row.fg, row.bg) : row.fg;
  if (!on) return { kind: 'unverifiable', why: '前景合成失败' };
  const ratio = contrastRatio(on, row.bg);
  if (ratio === null) return { kind: 'unverifiable', why: '亮度算不出来（通道值不合法）' };
  const need = thresholdFor(row.px, row.wt);
  if (ratio < need) return { kind: 'fail', ratio, need, why: `低于 AA 门槛 ${need}` };
  if (ratio < THIN_BAND && need === AA_NORMAL) return { kind: 'thin', ratio, need, why: '过了但余量不足 0.5' };
  return { kind: 'pass', ratio, need, why: '' };
}

/* 实测层的底色栈：页面只负责"从自己往上、把真的画了底的层按顺序抄下来"，
 * 合成留给这里（C-023：颜色算式只活在尺子一处，页面里再写一份就成了第二把尺子）。
 * 约定 ` | ` 分隔，**越靠前＝越靠近那行字**，最外一层必须不透明，否则这条合成链是断的。
 * 合成方向：先拿到最底的实色，再把上一层（半透明）压上去，逐层向上。 */
const LAYER_SEP = ' | ';

function stackToColor(stackText) {
  const layers = String(stackText === undefined || stackText === null ? '' : stackText)
    .split(LAYER_SEP).map((s) => s.trim()).filter((s) => s !== '');
  if (!layers.length) return { color: null, why: '底色栈是空的：这块墨读不出落在哪个底上' };
  const parsed = [];
  for (const l of layers) {
    const c = parseColor(l);
    if (!c) return { color: null, why: `底色层「${l}」不是可解析的颜色` };
    parsed.push(c);
  }
  const base = parsed[parsed.length - 1];
  if (!(base.a >= 1)) {
    return { color: null, why: `最外一层「${layers[layers.length - 1]}」还带透明度：往上没找到不透明的底` };
  }
  let out = base;
  for (let i = parsed.length - 2; i >= 0; i -= 1) {
    out = composite(parsed[i], out);
    if (!out) return { color: null, why: `第 ${i + 1} 层合成失败` };
  }
  return { color: out, why: null };
}

/** 一组观察值（实测回传或手工样本）→ 分箱结论。n 缺省按 1 计（覆盖条数）。 */
function summarizeInk(rows) {
  const out = { examined: 0, groups: (rows || []).length, failed: [], thin: [], unverifiable: [], minRatio: null };
  for (const row of rows || []) {
    const n = Number.isFinite(row && row.n) && row.n > 0 ? Math.floor(row.n) : 1;
    out.examined += n;
    const v = judgeInk(row);
    const item = { row, n, ...v };
    if (v.kind === 'fail') out.failed.push(item);
    else if (v.kind === 'thin') out.thin.push(item);
    else if (v.kind === 'unverifiable') out.unverifiable.push(item);
    if (typeof v.ratio === 'number' && (out.minRatio === null || v.ratio < out.minRatio)) out.minRatio = v.ratio;
  }
  const by = (a, b) => a.ratio - b.ratio;
  out.failed.sort(by);
  out.thin.sort(by);
  return out;
}

/* ── 静态层用的判读：CSS 文本 → 规则块 → token 配对 ─────────────────────── */

function stripComments(css) {
  return String(css || '').replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** 按花括号深度切规则块：@ 前缀（@media/@supports）本身不成块，但保留其内部规则。
 *  返回的每一块带 `isRoot` 标记（:root 里只有 token 定义，不是"某个组件的墨色"）。
 *  不剥注释就切会把注释里的 `{}` 当成块（D5-T-024 同一族坑）。 */
function ruleBlocks(css) {
  const text = stripComments(css).replace(/\r\n/g, '\n');
  const blocks = [];
  const frames = [];
  let buf = '';
  let unbalanced = 0;
  for (const ch of text) {
    if (ch === '{') {
      const sel = buf.trim().replace(/\s+/g, ' ');
      frames.push({ sel, body: '', isRoot: sel === ':root' });
      buf = '';
    } else if (ch === '}') {
      const f = frames.pop();
      if (f && f.sel && !f.sel.startsWith('@')) blocks.push({ sel: f.sel, body: f.body, isRoot: f.isRoot });
      buf = '';
    } else if (frames.length) {
      frames[frames.length - 1].body += ch;
    } else {
      buf += ch;
    }
  }
  if (frames.length) unbalanced = frames.length;
  return { blocks, unbalanced };
}

/** token 表：只从**声明体**里取 `--x: 值`（从全文取会被 `.btn--primary:hover` 这种
 *  选择器污染成"--primary 的值是 hover:not(:disabled)"，实测踩过）。
 *  同名取**最后一次**定义——注意这是张平表：组件块里的作用域 token（如图形层的
 *  `--series`）按后写覆盖处理，它从不被 `color:` 引用，故不影响文字盘点。 */
function tokenTable(css) {
  const { blocks } = ruleBlocks(css);
  const table = new Map();
  for (const b of blocks) {
    for (const m of stripComments(b.body).matchAll(/(--[a-z0-9_-]+)\s*:\s*([^;]+)/g)) {
      table.set(m[1], m[2].trim());
    }
  }
  return table;
}

/** 顺着 var() 链取到实际颜色值；断链/形态不认识都如实报错（不返回"猜一个"）。 */
function resolveToken(name, table, depth = 0) {
  if (depth > 8) return { error: `var 链超过 8 层：${name}` };
  const raw = table.get(name);
  if (raw === undefined) return { error: `token 表里没有 ${name}` };
  const m = /^var\((--[a-z0-9_-]+)(?:\s*,\s*[^)]*)?\)$/.exec(raw);
  if (m) return resolveToken(m[1], table, depth + 1);
  const c = parseColor(raw);
  if (!c) return { error: `${name} 的值不是可算的颜色：${raw}` };
  return { color: c, raw };
}

/** 取某个属性在本块里的**声明值原文**（一条值一个元素，不按逗号切——
 *  `rgb(1, 2, 3)` / `linear-gradient(a, b)` 里的逗号不是分隔符）。 */
function refsOf(body, prop) {
  const out = [];
  const re = new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`, 'g');
  for (const m of stripComments(body).matchAll(re)) out.push(m[1].trim());
  return out;
}

/** 声明值里的 token 引用名（`var(--x)`，允许带兜底值） */
const tokenRefs = (value) => [...String(value).matchAll(/var\((--[a-z0-9_-]+)/g)].map((m) => m[1]);
const isExactTokenRef = (value) => /^var\((--[a-z0-9_-]+)(?:\s*,\s*[^)]*)?\)$/.test(String(value).trim());

/** 静态盘点：把 app.css 里每一条 `color:` 引用与它**能确定落在哪个底**的那条 background 配对。
 *  能确定的三类判据（判据口径来自 D7-T-OPT-10 的实测与色值盘点）：
 *    a) 同一个规则块里既有 color 又有 background ⇒ 直接配，必须 ≥4.5；
 *    b) 块里只有 color 且是**反白字**（亮度 > 0.45）⇒ 必须自带底色声明，
 *       否则它落在谁身上由继承决定，浅底上就是白字压白底（这类缺陷最贵也最静）；
 *    c) 块里只有 color 且是深字 ⇒ 按两处面板底（--surface / --background）逐一过 4.5。
 *  剩下两类不猜：`color:` 引的不是 token（inherit / 字面量）⇒ unpin；token 解析不出来 ⇒ error。
 *  两者都由调用方按"已登记缺口"核对，清单对不上就是判红。
 *  静态一律用正文门槛 4.5：字号写在别处或来自继承，静态不装作知道。 */
function sweepCss(css, opts) {
  const panel = (opts && opts.panelSurfaces) || PANEL_SURFACES;
  const table = tokenTable(css);
  const { blocks, unbalanced } = ruleBlocks(css);
  /* :root 里全是 token 定义，不是"某个组件的墨色"——它由 tokenTable 负责，不参与配对盘点 */
  const component = blocks.filter((b) => !b.isRoot);
  const res = {
    blocks: component.length, unbalanced, colorDecls: 0, inverseDecls: 0,
    violations: [], thin: [], unpin: [], errors: [], audited: [],
  };
  if (unbalanced) res.errors.push(`括号没配平（停在深度 ${unbalanced}）——后面的块都不可信`);
  const pair = (fgColor, bgName, bgColor, sel, rule) => {
    if (!(bgColor.a >= 1)) {
      res.unpin.push({ sel, value: `${fgNameOf(fgColor)} on ${bgName}`, why: `底色 ${bgName} 带透明度，静态合成不出唯一实色` });
      return;
    }
    const on = fgColor.a < 1 ? composite(fgColor, bgColor) : fgColor;
    const ratio = contrastRatio(on, bgColor);
    if (ratio === null) { res.errors.push(`${sel}：${bgName} 的对比率算不出来`); return; }
    const item = { sel, rule, fg: fgNameOf(fgColor), bg: bgName, ratio };
    if (ratio < AA_NORMAL) res.violations.push({ ...item, why: rule === 'a' ? `同块配对低于 ${AA_NORMAL}` : `低于 ${AA_NORMAL}（本块没有底色声明，按面板底 ${bgName} 盘点）` });
    else if (ratio < THIN_BAND) res.thin.push(item);
    else res.audited.push(item);
  };
  const fgNameOf = (c) => (c && c.__name) || '（匿名色）';
  for (const b of component) {
    const colors = refsOf(b.body, 'color');
    const bgValues = [...refsOf(b.body, 'background'), ...refsOf(b.body, 'background-color')]
      .filter((v) => !/^(none|transparent)\b/.test(v));
    for (const value of colors) {
      if (!isExactTokenRef(value)) {
        res.unpin.push({ sel: b.sel, value, why: value === 'inherit' || value === 'currentColor' ? '继承来的墨色，静态不知落在哪个底' : '不是 token 引用（C-017 也不允许组件写字面量颜色）' });
        continue;
      }
      res.colorDecls += 1;
      const fgName = tokenRefs(value)[0];
      const fg = resolveToken(fgName, table);
      if (fg.error) { res.errors.push(`${b.sel} 的 ${fgName}：${fg.error}`); continue; }
      const ink = { ...fg.color, __name: fgName };
      const isLightInk = luminance(fg.color) > LIGHT_INK_LUMINANCE;
      if (isLightInk) res.inverseDecls += 1;
      if (bgValues.length) {
        for (const bgValue of bgValues) {
          if (/gradient\(|url\(/.test(bgValue) || !/\bvar\(/.test(bgValue)) {
            res.unpin.push({ sel: b.sel, value: `${fgName} ← ${bgValue.slice(0, 28)}`, why: '同块底色是渐变/图片/字面量，配不出唯一实色' });
            continue;
          }
          const names = tokenRefs(bgValue);
          if (names.length !== 1) {
            res.unpin.push({ sel: b.sel, value: `${fgName} ← ${bgValue.slice(0, 28)}`, why: `同块底色引用了 ${names.length} 个 token，静态认不出哪一层是承托面` });
            continue;
          }
          const bg = resolveToken(names[0], table);
          if (bg.error) { res.errors.push(`${b.sel} 的 ${names[0]}：${bg.error}`); continue; }
          pair(ink, names[0], bg.color, b.sel, 'a');
        }
        continue;
      }
      if (isLightInk) {
        res.violations.push({ sel: b.sel, rule: 'b', fg: fgName, bg: null, ratio: null, why: '反白字所在块没有 background 声明：它落在哪个底上由继承决定' });
        continue;
      }
      for (const surfaceName of panel) {
        const bg = resolveToken(surfaceName, table);
        if (bg.error) { res.errors.push(`面板底 ${surfaceName}：${bg.error}`); continue; }
        pair(ink, surfaceName, bg.color, b.sel, 'c');
      }
    }
  }
  return res;
}

module.exports = {
  AA_NORMAL, AA_LARGE, THIN_BAND, LARGE_PX, LARGE_BOLD_PX, LARGE_BOLD_WEIGHT,
  LIGHT_INK_LUMINANCE, PANEL_SURFACES,
  parseColor, luminance, contrastRatio, composite, thresholdFor,
  LAYER_SEP, stackToColor, judgeInk, summarizeInk,
  stripComments, ruleBlocks, tokenTable, resolveToken, sweepCss,
};
