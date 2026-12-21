/* =============================================================================
 * stepx/lib/knowledge-search.js —— 知识包检索层（C8/D3 · 零依赖、纯 JS、不引模型）
 *
 * 为什么要有：知识包现在是"按行业/报告种类整包塞进提示词"；长包会挤掉真正相关的口径。
 * 这一层把包的行当作文档，用中文 bigram + BM25 排序，按 query 只取前几行；
 * 元数据（标题/关键词）作为轻量加权。没有命中就退回整包（[knowledge-pack] 的原路）。
 *
 * 三条口径：
 *  1. 零依赖：只用 Node 内置；不引分词库、不调模型、不联网。
 *  2. 确定性：同一批包 + 同一个 query 每次排序一致（同分按 id 稳定排序）。
 *  3. 只是排序：检索结果仍走 [knowledge-pack] 的 `escapeInline` 与注入上限，别处不再拼提示词。
 * ============================================================================= */
'use strict';

const { escapeInline } = require('./prompt-template');

const MAX_QUERY_CHARS = 500;
const K1 = 1.2;
const B = 0.75;

/** 中文 bigram + 英数词（≥2 字符）：够用于短问题，不引分词器。 */
function tokenize(text) {
  const source = String(text || '').toLowerCase().slice(0, MAX_QUERY_CHARS);
  const out = new Set();
  for (const match of source.matchAll(/[a-z0-9_]{2,}/g)) out.add(match[0]);
  const han = source.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i < han.length - 1; i += 1) out.add(han.slice(i, i + 2));
  return [...out];
}

/**
 * 在若干知识包里按 query 检索行。
 * @param {Array} packs loadPacks().packs（或其中一部分）
 * @param {string} query 用户问题/分析目标
 * @param {{topK?:number}} options
 * @returns {Array<{packId:string,title:string,line:string,lineIndex:number,score:number,sha256:string}>}
 */
function searchLines(packs, query, options = {}) {
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  const docs = [];
  for (const pack of packs || []) {
    const meta = `${pack.title || ''} ${(pack.keywords || []).join(' ')} ${pack.industry || ''} ${pack.reportType || ''}`;
    (pack.lines || []).forEach((line, lineIndex) => {
      docs.push({ pack, line, lineIndex, tokens: [...tokenize(meta), ...tokenize(line)] });
    });
  }
  if (!docs.length) return [];
  const df = new Map();
  for (const doc of docs) for (const token of new Set(doc.tokens)) df.set(token, (df.get(token) || 0) + 1);
  const avg = docs.reduce((n, doc) => n + doc.tokens.length, 0) / docs.length;
  const n = docs.length;
  const scored = docs.map((doc) => {
    const tf = new Map();
    for (const token of doc.tokens) tf.set(token, (tf.get(token) || 0) + 1);
    let score = 0;
    for (const token of tokens) {
      const f = tf.get(token) || 0;
      if (!f) continue;
      const idf = Math.log(1 + (n - (df.get(token) || 0) + 0.5) / ((df.get(token) || 0) + 0.5));
      score += idf * (f * (K1 + 1)) / (f + K1 * (1 - B + (B * doc.tokens.length) / avg));
    }
    const metaText = `${doc.pack.title || ''} ${(doc.pack.keywords || []).join(' ')}`.toLowerCase();
    for (const token of tokens) if (metaText.includes(token)) score += 0.6;
    return {
      packId: doc.pack.id,
      title: doc.pack.title,
      line: doc.line,
      lineIndex: doc.lineIndex,
      score,
      sha256: doc.pack.sha256,
    };
  }).filter((r) => r.score > 0);
  scored.sort((a, b) => (b.score - a.score) || String(a.packId).localeCompare(String(b.packId)) || a.lineIndex - b.lineIndex);
  return scored.slice(0, Math.max(1, Number(options.topK) || 6));
}

/** 检索结果 → 可贴进提示词的文本（与整包渲染同用 escapeInline；字数上限由调用方给）。 */
function renderRetrieved(results, maxChars = 1500) {
  if (!Array.isArray(results) || results.length === 0) return '';
  const grouped = new Map();
  for (const result of results) {
    if (!grouped.has(result.packId)) grouped.set(result.packId, { title: result.title, sha: result.sha256, lines: [] });
    grouped.get(result.packId).lines.push(result.line);
  }
  let out = '';
  let used = 0;
  for (const [id, pack] of grouped) {
    const head = `- 《${escapeInline(pack.title || id, 60)}》（${escapeInline(id, 40)}@${String(pack.sha || '').slice(0, 8)}）`;
    for (const line of pack.lines) {
      const row = `\n    · ${escapeInline(line, 200)}`;
      if (used + head.length + row.length > maxChars) continue;
      if (!out.includes(head)) {
        out += (out ? '\n' : '') + head;
        used += head.length;
      }
      out += row;
      used += row.length;
    }
  }
  return out;
}

module.exports = { tokenize, searchLines, renderRetrieved, K1, B, MAX_QUERY_CHARS };
