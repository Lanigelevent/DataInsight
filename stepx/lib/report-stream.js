/* =============================================================================
 * stepx/lib/report-stream.js —— 从模型流里逐字解出 finish 轮的报告正文（T-FLOW-2）
 *
 * 为什么单独成文件：真模型的输出是**协议 JSON**（`{"tool":"finish","args":{"report":"…"}}`），
 * 不是人读的正文。要把"模型写到哪、界面就能看到哪"接起来，必须在**不完整**的 JSON 上
 * 增量解码那个字符串值——这层状态机放进 `real-model.js` 会把传输与协议搅在一起，
 * 放进能力里就只能靠真跑观察。拆成纯函数后，转义跨块、`\uXXXX` 被切成两半、
 * 非 finish 轮里出现 "report" 字样，都能在离线逐字节喂。
 *
 * 口径（与 D5-T-206 的帧契约对齐）：
 *   - 只在**同一轮回复里**工作；每轮开头调用 [reset]。跨轮残留会把上一轮的报告当成
 *     这一轮的正文（模型退回来做修复轮时尤其明显）；
 *   - 必须有 finish 标记（`"tool":"finish"` 或 `"name":"finish"`）才认 `"report"` 键；
 *     模型在思考里提一句 report 不等于交卷；
 *   - 解出来的是**转义后的 JSON 字符串值**，即报告正文本身；不 trim、不加工——
 *     `buildReportParts` 最后会 `trim()`，流式侧保留原样才能与"累计文本"对账；
 *   - 字符串没闭合前一直等（`\` 或 `\u` 被切在块尾是正常现象，不是错误）。
 * ========================================================================== */
'use strict';

const FINISH_MARKER = /"(?:tool|name)"\s*:\s*"finish"/;
const REPORT_KEY = /"report"\s*:\s*"/;

/** JSON 字符串转义 → 字符。`\uXXXX` 单独处理（要等满四位）。 */
const SIMPLE_ESCAPES = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

/**
 * @returns {{feed: (delta: string) => string, reset: () => void, text: () => string,
 *            started: () => boolean, complete: () => boolean}}
 *   feed 返回**本次新增**的正文片段（没有新增就是空串）；
 *   text 返回已经解出的全文（不是原 JSON 片段）。
 */
function createReportExtractor() {
  let raw = '';
  let started = false;
  let decodeAt = -1;
  let decoded = '';
  let closed = false;

  function reset() {
    raw = '';
    started = false;
    decodeAt = -1;
    decoded = '';
    closed = false;
  }

  function feed(delta) {
    if (closed) return '';
    raw += String(delta === null || delta === undefined ? '' : delta);
    if (!started) {
      /* finish 标记与 report 键可以不在同一帧里：先看到哪个就等哪个。 */
      const finish = FINISH_MARKER.exec(raw);
      if (!finish) return '';
      const key = REPORT_KEY.exec(raw.slice(finish.index));
      if (!key) return '';
      /* report 键的引号之后第一个字符 */
      started = true;
      decodeAt = finish.index + key.index + key[0].length;
    }

    let added = '';
    while (decodeAt < raw.length) {
      const ch = raw[decodeAt];
      if (ch === '\\') {
        /* 转义符在块尾：等下一块，不能先当成普通反斜杠吐出去。 */
        if (decodeAt + 1 >= raw.length) break;
        const esc = raw[decodeAt + 1];
        if (esc === 'u') {
          /* \uXXXX 至少还要 4 位；不足就等，不能解半个码点。 */
          if (decodeAt + 6 > raw.length) break;
          const hex = raw.slice(decodeAt + 2, decodeAt + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            /* 不是合法转义：按字面交出，避免整条流卡死。 */
            added += esc;
            decodeAt += 2;
            continue;
          }
          added += String.fromCharCode(Number.parseInt(hex, 16));
          decodeAt += 6;
          continue;
        }
        added += Object.prototype.hasOwnProperty.call(SIMPLE_ESCAPES, esc) ? SIMPLE_ESCAPES[esc] : esc;
        decodeAt += 2;
        continue;
      }
      if (ch === '"') {
        closed = true;
        decodeAt += 1;
        break;
      }
      added += ch;
      decodeAt += 1;
    }
    decoded += added;
    return added;
  }

  return {
    feed,
    reset,
    text: () => decoded,
    started: () => started,
    complete: () => closed,
  };
}

module.exports = { createReportExtractor };
