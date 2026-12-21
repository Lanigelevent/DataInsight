/* =============================================================================
 * stepx/console/adopt.js —— 「把结果里的一行采用为当前数据集」的**纯判据**
 *
 * 为什么单独成模块（同 chart.js / sort.js / text.js 的口径）：
 *   能不能采用是个判断，不是 DOM 行为。判断放这里，闸门直接对形状求值，不需要浏览器；
 *   app.js 只负责"判据说可以时画一个按钮"。
 *
 * 判据只看**形状**，不看这是哪条能力给的（C-016）：
 *   今天这个清单由数据集发现能力给出，明天换任何能力——只要每行都带声明的那个键
 *   （以及采用后要用到的键），这一列动作就自动出现；形状不对就整列不出现，
 *   而不是画一排按了没反应的按钮。
 * ========================================================================== */
'use strict';

window.InsightAdopt = (function adoptLib() {
  /** 这批记录能不能整列采用？decl 来自 hints.js 的 CONSOLE_ADOPT（没声明就是不启用）。 */
  function canAdopt(records, decl) {
    if (!decl || typeof decl.key !== 'string' || !decl.key) return false;
    if (!Array.isArray(records) || records.length === 0) return false;
    const need = Array.isArray(decl.requireKeys) ? decl.requireKeys : [];
    return records.every(function fits(row) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
      const id = row[decl.key];
      if (typeof id !== 'string' || !id.trim()) return false;
      return need.every(function (k) {
        return row[k] !== undefined && row[k] !== null;
      });
    });
  }

  /** 单行取编号：不满足判据时返回 null（调用方据此什么都不画，而不是画个坏按钮）。 */
  function valueOf(record, decl) {
    return canAdopt([record], decl) ? record[decl.key] : null;
  }

  return { canAdopt, valueOf };
})();
