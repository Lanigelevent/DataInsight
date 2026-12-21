/* =============================================================================
 * stepx/console/remove.js —— 「删除类动作」的**纯判据**（无 DOM，可被闸门直接求值）
 *
 * 为什么要它：删除数据集是宿主第一条**不可逆**的能力，界面跟着它要做的三件事全都是判断，
 * 不是排版——
 *   ① 这条结果算不算"删掉了一份数据"（决定要不要失效记账）；
 *   ② 删掉的是不是用户当前正拿着的那份（决定顶栏胶囊清不清、toast 说哪句）；
 *   ③ 这条能力危不危险（决定表单顶部要不要先警告一句）。
 * 判据放这里，app.js 只负责"判据说要做什么就做什么"，与 chart.js / sort.js / text.js /
 * status.js 同一口径（M3：判断与渲染分开，闸门不启浏览器就能逐条求值）。
 *
 * 三条判据一律**只看形状、只看声明**，不认任何 method 名（C-016）：
 * 删除能力今天由宿主提供，明天换成插件提供的同类能力，只要交出同样的返回形状与
 * `confirmRequired` 声明，界面行为一行不用改；反过来——把 hints.js 的 CONSOLE_REMOVE
 * 声明删掉，这三个动作就都不该发生（"没声明就没有这个功能"）。
 * ========================================================================== */
(function (global) {
  'use strict';

  function keyOf(decl, field) {
    const v = decl && decl[field];
    return typeof v === 'string' && v.trim() ? v : null;
  }

  /** 这条结果是不是"删掉了一份数据"？flag 必须真是布尔 true（'true' / 1 都不算）。 */
  function isRemoval(result, decl) {
    if (!decl) return false;
    const flag = keyOf(decl, 'flag');
    const idKey = keyOf(decl, 'idKey');
    if (!flag || !idKey) return false;
    if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
    if (result[flag] !== true) return false;
    const id = result[idKey];
    return typeof id === 'string' && !!id.trim();
  }

  /** 删掉的是不是当前正在用的那份？（不是就不该动顶栏，只刷新存储实况） */
  function removesCurrent(result, decl, currentId) {
    if (!isRemoval(result, decl)) return false;
    if (typeof currentId !== 'string' || !currentId) return false;
    return result[keyOf(decl, 'idKey')] === currentId;
  }

  /**
   * 表单顶部的危险提示：只有**能力自己声明了风险**（riskLevel=medium/high 或 confirmRequired=true）
   * 且界面侧有文案时才给句子。两个条件缺一个就返回 null——提示是承诺，不能让界面替能力
   * 宣布"这条很危险"，也不能声明了危险却给不出一句人话（那时宁可什么都不显示，也不显示半成品）。
   * D5-T-197：riskLevel 优先于 confirmRequired。
   */
  function dangerNote(cap, decl) {
    if (!cap) return null;
    const risk = cap.riskLevel || (cap.confirmRequired === true ? 'medium' : 'low');
    if (risk !== 'medium' && risk !== 'high') return null;
    const text = decl && typeof decl.dangerNote === 'string' ? decl.dangerNote.trim() : '';
    return text || null;
  }

  global.InsightRemove = { isRemoval, removesCurrent, dangerNote };
})(typeof window !== 'undefined' ? window : globalThis);
