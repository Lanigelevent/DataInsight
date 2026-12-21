/* =============================================================================
 * stepx/console/text.js —— 服务端文案的**纯解析**（无 DOM，可被闸门直接求值）
 *
 * 为什么要它：能力的 description 与返回里的 caliber 同时是给两方读的——
 * agent 读工具清单，人读控制台。文案里用 `**强调**` 标出"读的人最该看的那句"
 * （例如「只要有一组的合计为负」），对 agent 是有用的信号，但界面原样上屏，
 * 用户看到的就是两个星号。浏览器实测截图里就是这个样子。
 *
 * 所以这里只做一件事：把**成对的** `**…**` 切成强调段，别的什么都不认。
 *   · 不解析 HTML：文案里出现 `<script>` 也只是一段文本（渲染侧用文本节点，
 *     不存在"服务端文案里藏标记"这条路）；
 *   · 不认单星号、不跨行、不嵌套：宁可漏渲染，也不许把一句话切错顺序；
 *   · 落单的 `**` 原样保留——它是内容，不是没生效的标记。
 *
 * 输出是 token 数组 `[{strong, text}]`，渲染由 app.js 负责：解析与渲染分开，
 * 闸门才能不启浏览器就把这三条规则逐条验掉。
 * ========================================================================== */
(function (global) {
  'use strict';

  /* 成对的 **…**：中间不许再出现 *，也不跨行（{1,400} 防极端长串回溯）。 */
  const PAIRED = /\*\*([^*\n]{1,400})\*\*/g;

  function emphasis(raw) {
    const text = raw === null || raw === undefined ? '' : String(raw);
    const tokens = [];
    let last = 0;
    let hit = null;
    PAIRED.lastIndex = 0;
    while ((hit = PAIRED.exec(text))) {
      if (hit.index > last) tokens.push({ strong: false, text: text.slice(last, hit.index) });
      tokens.push({ strong: true, text: hit[1] });
      last = hit.index + hit[0].length;
    }
    if (last === 0) return [{ strong: false, text }];
    if (last < text.length) tokens.push({ strong: false, text: text.slice(last) });
    return tokens;
  }

  /* 拼回纯文本（闸门用它自证"强调只是换呈现，一个字都没丢") */
  function plain(tokens) {
    return (tokens || []).map((t) => t.text).join('');
  }

  global.InsightText = { emphasis, plain };
})(typeof window !== 'undefined' ? window : globalThis);
