/* =============================================================================
 * stepx/console/sort.js —— 表格视图的**纯逻辑**（无 DOM，可被闸门直接求值）
 *
 * 为什么单独一个文件：和 chart.js 同一个理由——判断逻辑与渲染分开，
 * 闸门（stepx/test/console-check.js）才能拿各种列形状直接验证规则，
 * 而不是"只能在浏览器里点一下才知道排错了"。
 *
 * 三条排序口径（都是"读的人会被误导语义"的地方，所以写明）：
 *  1) **空值一律沉底**，且不因为"空"被当成 0 参与比较——缺失不是零，是这个产品的底线口径。
 *  2) **数值列按数值比，文本列按中文 locale 比**；混合列（同一列既有数又有字）
 *     按类型分块（数值在前），保证**可预期**而不是字典序里 9 > 10 那种意外。
 *  3) **排序是稳定的且可退回**：同值保持返回顺序；"取消排序"回到能力给的原始顺序，
 *     因为返回顺序本身就是口径（多数能力按体量降序，末位可能是「其他 N 项」折叠项）。
 *
 * 另含**数值显示**口径 formatNumber：浮点原样显示是噪声（0.16666666666666666），
 * 但表格是读数的地方，改它必须同时说清"精确值在哪看"。
 * ========================================================================== */
(function (global) {
  'use strict';

  const isEmpty = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v));

  /* 文本→数值的判定，与服务端 parseNumber **同口径**（trim、容忍尾部 %、容忍千分位与空格）。
   * 为什么这里会再出现一份：服务端那份住在 web/ 冻结产物的构建文件里（lib/insight-lib.cjs），
   * 浏览器拿不到它；两份实现的存在是**跨运行时的既成事实**，所以由闸门第 17 类拿同一份样本
   * 要求两边结论一致（console-check 里逐条对照 parseNumber）——分叉会被判红，不是留着猜。
   * 认不出来就返回 null（**不返回 0**）：把"这不是数"读成 0，排序会把缺数的那行排到小数里。 */
  function numericText(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (typeof raw !== 'string') return null;
    const text = raw.trim().replace(/%$/, '').replace(/\s/g, '');
    if (text === '') return null;
    const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text;
    const value = Number(normalized);
    return Number.isFinite(value) ? value : null;
  }

  /** 单元格 → 可比较的键。对象/数组转成 JSON 文本，避免 String(obj) 变成 [object Object]。
   *  kind='number' 时文本先走数值口径：'1200' 与 '800' 必须按 1200 > 800 排，
   *  而不是字典序里 '1200' < '800'——那是把人带向错误的结论。 */
  function cellKey(value, kind) {
    if (isEmpty(value)) return null;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') return kind === 'number' ? (numericText(value) ?? value) : value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  /* 升序比较；空值恒沉底。方向翻转由 sortRows 处理——那里才知道"哪些是空值"，
     降序只能翻转**有值之间**的先后，不能把缺失顶到最前。 */
  function compareCells(a, b, kind) {
    const ka = cellKey(a, kind);
    const kb = cellKey(b, kind);
    if (ka === null && kb === null) return 0;
    if (ka === null) return 1;
    if (kb === null) return -1;
    const na = typeof ka === 'number';
    const nb = typeof kb === 'number';
    if (na && nb) return ka - kb;
    if (na !== nb) return na ? -1 : 1;
    return String(ka).localeCompare(String(kb), 'zh-CN');
  }

  /**
   * 按列排序。**稳定**：同值用原始下标兜底，所以二次点击同一列只是翻转方向，
   * 不会因抖动改变并列项的先后（读的人拿"并列第几"做判断时这点必须成立）。
   * dir 为 null/'' 时返回原顺序（= 能力返回的顺序）。
   *
   * 空值**不参与方向翻转**：直接 `compareCells() * sign` 会让降序把缺失顶到最前，
   * 那是把"没有这个数"显示成"这个数最大"——语义上最容易被读错的一种错。
   */
  function sortRows(rows, key, dir, kind) {
    const indexed = rows.map((row, index) => ({ row, index, empty: isEmpty(row ? row[key] : null) }));
    if (!key || !dir) return indexed.map((entry) => entry.row);
    const sign = dir === 'descending' ? -1 : 1;
    indexed.sort((x, y) => {
      if (x.empty && y.empty) return x.index - y.index;
      if (x.empty) return 1;
      if (y.empty) return -1;
      const primary = compareCells(x.row[key], y.row[key], kind);
      if (primary !== 0) return primary * sign;
      return x.index - y.index;
    });
    return indexed.map((entry) => entry.row);
  }

  /* 数值显示口径。浮点原样上屏是噪声（0.16666666666666666 读不出任何信息），
   * 但"显示成什么"必须守住两条：
   *  · **不把数显示成 0**：绝对值小于 4 位小数精度的数改走科学计数——
   *    四舍五入成 0 等于把"有这个数"说成"没有这个数"，和"缺失不是零"是同一条底线；
   *  · **不碰非数值**：文本列不许被顺手转成数（'1,200' 是文本，加千分位=改了内容）。
   * 精确值不丢：界面把原值放进单元格 title，并保留「JSON」视图。 */
  function formatCell(value) {
    /* 非有限的数（NaN / ±Infinity）**照原样显示**：空单元格是"这格没有值"，
     * 而 NaN 是"算出来一个不是数的东西"——两者语义不同，藏成空白就把数据问题说没了。 */
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    if (isEmpty(value)) return '';
    if (typeof value !== 'number') return String(value);
    if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
    const abs = Math.abs(value);
    if (abs >= 1e15 || abs < 1e-4) return value.toExponential(3);
    return String(Math.round(value * 1e4) / 1e4);
  }

  /** 点击表头方向循环：升 → 降 → 回到返回顺序（第三态是必要的，不是可有可无） */
  function nextDir(current) {
    if (current === 'ascending') return 'descending';
    if (current === 'descending') return '';
    return 'ascending';
  }

  /* 这一列整体是什么类型（决定表头的对齐与"能不能按数值比"的提示）。
   * 混合列一律按文本处理：数值右对齐却混着文本会让人以为右对齐那列都是数。 */
  function columnKind(rows, key, declared) {
    let numbers = 0;
    let texts = 0;
    let empties = 0;
    for (const row of rows) {
      const value = row ? row[key] : null;
      if (isEmpty(value)) empties += 1;
      else if (typeof value === 'number') numbers += 1;
      else texts += 1;
    }
    /* declared 是**能力声明的类型**（结果的 columnList，由 table.js 带过来）：
     *  · 'number' 且整列都真能读成数 ⇒ 'number'——此时格子里是原始文本也按数值比，
     *    因为"这一列是数"是能力说过的话，不是界面嗅探猜出来的；
     *  · 'number' 但列里混着读不成数的文本 ⇒ 'mixed'，宁可左对齐按文本走，
     *    也不把半列数装成整列数（装出来的右对齐会诱导人按数值读）；
     *  · 没有声明（绝大多数结果本来不带列清单）⇒ 沿按下方的实际值嗅探，行为与从前一致。 */
    if (declared === 'number') {
      const unreadable = rows.some((row2) => {
        const value = row2 ? row2[key] : null;
        return !isEmpty(value) && numericText(value) === null;
      });
      return unreadable ? 'mixed' : 'number';
    }
    if (numbers && texts) return 'mixed';
    if (numbers) return 'number';
    if (texts) return 'text';
    return 'empty';
  }

  global.InsightSort = { compareCells, sortRows, nextDir, columnKind, cellKey, formatCell, numericText };
})(typeof window !== 'undefined' ? window : globalThis);
