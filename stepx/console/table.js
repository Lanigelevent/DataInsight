/* =============================================================================
 * stepx/console/table.js —— 「结果 → 表格」的**纯形状**判据（无 DOM，可被闸门直接求值）
 *
 * 为什么单独一个文件：和 chart.js / sort.js 同一个理由——判据与渲染分开，
 * 闸门（stepx/test/console-check.js）才能拿各种结果形状直接验证规则，
 * 而不是"只能在浏览器里点一下才知道表长错了"。这一段原先长在 app.js 里（tableize），
 * 搬出来是因为它要加摊平规则，而摊平规则必须能被样本直接求值。
 *
 * 三条口径（都写在判据里，不靠人记）：
 *  1) **哪一段结果当表**：显式候选优先（items/results/rows/points/columnSummaries/cells），
 *     再按结果自身的键序兜底找第一个对象数组。兜底是必要的——新增能力不该改前端。
 *  2) **整列都是等长的原始值数组，且结果里的 columnList 给得出同名同数的列名 ⇒ 摊平成子列**。
 *     摊不开就保留原样（宁可看到一格 JSON，也不要前端编出六个看不懂的表头）：
 *     列名与类型只能来自**能力声明**，界面不猜（D3-D-029）。
 *  3) **摊平不改写结果**：这里造的是新行对象，原返回一个字节都不动——「JSON」视图
 *     仍要能看到能力原样返回的东西。摊平是这张表的读法，不是数据被改了。
 *
 * 列数上限 MAX_KEYS=12：装不下就整列不摊，而不是"摊到第 11 列悄悄停住"——
 * 少几列必须看得见，否则读的人以为自己看的是全表。
 * ========================================================================== */
(function (global) {
  'use strict';

  const CANDIDATES = ['items', 'results', 'rows', 'points', 'columnSummaries', 'cells'];
  const MAX_KEYS = 12;

  const isPrimitive = (v) => v === null || v === undefined
    || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

  /** 结果里的列声明（columnList）。任一条给不出非空字符串 name 就整体视为"没声明"——
   *  半份声明比没有更危险：名字对不上位置，摊出来的列头就是假的。 */
  function namesOf(result) {
    const raw = result && result.columnList;
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const out = [];
    for (const col of raw) {
      if (!col || typeof col !== 'object' || typeof col.name !== 'string' || col.name === '') return null;
      out.push({ name: col.name, type: typeof col.type === 'string' && col.type !== '' ? col.type : null });
    }
    return out;
  }

  /** 这一列能不能摊：每行都是**等长**（≥1）的原始值数组，且声明的列名数正好等于那个长度。
   *  返回摊出的列数，摊不开返回 0。 */
  function expandCount(rows, key, names) {
    if (!names) return 0;
    let len = -1;
    for (const row of rows) {
      const value = row ? row[key] : undefined;
      if (!Array.isArray(value)) return 0;
      if (len === -1) len = value.length;
      else if (len !== value.length) return 0;
      for (const cell of value) if (!isPrimitive(cell)) return 0;
    }
    if (len < 1 || len !== names.length) return 0;
    return len;
  }

  /** 一个对象数组 → 一张表（列清单 + 摊平后的行 + 每列声明类型 + 摊了哪几列） */
  function tableFromList(list, names) {
    if (!Array.isArray(list) || list.length === 0) return null;
    const objects = list.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
    if (!objects.length) return null;

    const baseKeys = [];
    for (const row of objects) {
      for (const key of Object.keys(row)) {
        if (!baseKeys.includes(key) && baseKeys.length < MAX_KEYS) baseKeys.push(key);
      }
    }

    /* 先定哪些列摊、摊几列，预算就是同一个 12 列上限：
     * 装不下就整列不摊（保留原样），不做"摊一半"那种看起来像缺列的事。 */
    const plan = [];
    let budget = 0;
    for (const key of baseKeys) {
      const count = expandCount(objects, key, names);
      if (count > 0 && budget + count <= MAX_KEYS) { plan.push({ key, count }); budget += count; }
      else { plan.push({ key, count: 0 }); budget += 1; }
    }

    const kept = plan.filter((p) => !p.count).map((p) => p.key);
    const heads = [];
    const taken = [];
    for (const p of plan) {
      if (!p.count) { heads.push({ head: p.key, from: p.key, index: null, type: null }); taken.push(p.key); continue; }
      for (let i = 0; i < p.count; i += 1) {
        const name = names[i].name;
        let head = name;
        /* 撞名就往父列上退一格，还撞就带上下标——顺序唯一、可复现，不丢列。
         * 撞名本身是数据问题（同一份表头出现两次），但表界面不能因此少一列。 */
        if (kept.includes(head) || taken.includes(head)) head = `${p.key}·${name}`;
        if (kept.includes(head) || taken.includes(head)) head = `${p.key}·${name}·${i + 1}`;
        taken.push(head);
        heads.push({ head, from: p.key, index: i, type: names[i].type });
      }
    }

    const types = {};
    for (const h of heads) if (h.type) types[h.head] = h.type;

    const rows = objects.map((row) => {
      const out = {};
      for (const h of heads) {
        const source = row ? row[h.from] : undefined;
        out[h.head] = h.index === null ? source : (Array.isArray(source) ? source[h.index] : undefined);
      }
      return out;
    });

    const expanded = plan.filter((p) => p.count).map((p) => ({ from: p.key, count: p.count }));
    return { keys: heads.map((h) => h.head), rows, types, expanded, sourceCount: list.length, objectCount: objects.length };
  }

  /** 从一次能力返回里找出「对象数组」并转成表；找不到就返回 null（界面退回 JSON 视图） */
  function pickTable(result) {
    if (!result || typeof result !== 'object') return null;
    const names = namesOf(result);
    for (const key of CANDIDATES) {
      const table = tableFromList(result[key], names);
      if (table) return Object.assign({ via: '候选 ' + key }, table);
    }
    /* 兜底：按结果自身的键序找第一个对象数组。
     * 前面那份名单是历史遗留的显式优先级（保证已有能力的表格视图行为不变），
     * 但新能力只要返回 `{..., 某列表: [{...}]}` 就该有表格——不认就得改前端。
     * 纯文本数组（如 warnings）不算候选：没有列结构，交给口径区/JSON 视图呈现。 */
    for (const value of Object.values(result)) {
      const table = tableFromList(value, names);
      if (table) return Object.assign({ via: '兜底键' }, table);
    }
    return null;
  }

  /** 摊平说明（进表格说明行）：列从哪来必须写在明面上，不能让"摊出来的列"冒充"能力给的列" */
  function expandedNote(table) {
    if (!table || !table.expanded || !table.expanded.length) return '';
    const parts = table.expanded.map((e) => `「${e.from}」→ ${e.count} 列`);
    return ' · 数组单元格已按能力声明的列清单摊平（' + parts.join('、') + '），原返回见「JSON」';
  }

  global.InsightTable = { pickTable, tableFromList, tableize: pickTable, namesOf, expandCount, expandedNote, CANDIDATES, MAX_KEYS };
})(typeof window !== 'undefined' ? window : globalThis);
