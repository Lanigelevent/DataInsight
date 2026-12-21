/* =============================================================================
 * stepx/console/table-page.js —— 长表格分页的纯判据（无 DOM，可被闸门直接求值）
 *
 * 为什么单独一份：表格一次渲染所有行时，结果越长大 DOM 越重；分页必须保持
 * 「原返回没被改写 / 排序仍按全量 / 采用动作仍拿真实行」三条口径。判据与渲染分开，
 * 闸门才能不启浏览器直接验页数、边界与空表。
 * ========================================================================== */
(function (global) {
  'use strict';

  const DEFAULT_PAGE_SIZE = 50;

  function positiveInt(value, fallback) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  }

  /** rowCount/page/pageSize → 归一化后的分页信息；page 从 1 起，空表也保留第 1 页。 */
  function pageInfo(rowCount, page, pageSize) {
    const total = Number.isFinite(Number(rowCount)) && Number(rowCount) >= 0 ? Math.floor(Number(rowCount)) : 0;
    const size = positiveInt(pageSize, DEFAULT_PAGE_SIZE);
    const pageCount = Math.max(1, Math.ceil(total / size));
    const current = Math.min(pageCount, positiveInt(page, 1));
    const from = total === 0 ? 0 : (current - 1) * size + 1;
    const to = Math.min(current * size, total);
    return { total, page: current, pageSize: size, pageCount, from, to };
  }

  /** 只切视图，不修改传入数组，也不修改其中的行对象。 */
  function sliceRows(rows, page, pageSize) {
    if (!Array.isArray(rows)) return [];
    const info = pageInfo(rows.length, page, pageSize);
    return rows.slice((info.page - 1) * info.pageSize, info.page * info.pageSize);
  }

  global.InsightTablePage = { DEFAULT_PAGE_SIZE, pageInfo, sliceRows };
})(typeof window !== 'undefined' ? window : globalThis);
