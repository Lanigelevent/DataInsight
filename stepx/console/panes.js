/* =============================================================================
 * stepx/console/panes.js —— 窄屏「单栏切换」的**纯判据**（无 DOM，可被闸门直接求值）
 *
 * 为什么要它：手机档（≤760）今天把三块面板竖着排在同一个工作区里。几何量测（760×700 实测）
 * 给出的是「排得下、没重叠、但每块只有 132~153px 高」——三块都在，三块都不能用。
 * 这不是配比问题，改尺寸改不动：工作区总高是固定的，除以三是三分之一，除以二是二分之一。
 * 真要改善的是**同一时刻只给一块**，于是需要的是交互结构（一个切换条 + 面板显隐），
 * 而不是新的宽高数字。
 *
 * 判据放这里，app.js 只做"判据说切换就切换"，与 chart.js / sort.js / text.js /
 * status.js / adopt.js / remove.js 同一口径（M3：判断与渲染分开，闸门不启浏览器就能逐条求值）。
 *
 * 两条纪律在这儿特别要紧：
 *   · **「这一档窄不窄」不由 JS 报像素**（C-025）：`isNarrow` 收的是**渲染出来的工作区
 *     实际有几列**（`getComputedStyle(workbench).gridTemplateColumns` 的轨道表记数）。
 *     断点数字因此只活在 app.css 一处；界面逻辑里出现 760 就等于把断点抄了两遍——
 *     改断点时漏掉一遍，切换条会在宽屏冒出来、或在平板档该出现时缺席。
 *   · **「没声明就没有这个功能」**（C-014/C-016）：面板清单、文案、跟随关系全部来自
 *     hints.js 的 CONSOLE_PANES。这份声明缺任何一项成立条件，`paneIds` 就交回空表，
 *     界面退回今天的样子（三行堆叠）——降级路径是现状，不是空白页。
 * ========================================================================== */
(function (global) {
  'use strict';

  const NON_EMPTY = (v) => typeof v === 'string' && v.trim() !== '';

  /**
   * 面板清单。要成立得同时满足四件事，缺一条就当"这个功能没声明"（交回空表）：
   *   ① `ids` 是非空数组、全是不重复的非空字符串；
   *   ② 每个 id 都有一句非空标签——只有按钮没有文案，用户不知道按下去会看到什么；
   *   ③ `default` 落在 ids 里——首屏总得有一块在屏；
   *   ④ `follow` 是对象（可以为空对象）：自动跟随是这功能的另一半，
   *      但**具体跟到哪几档由声明决定**，所以只要求它是对象，不要求非空。
   * 注意这里不检查"面板在不在 DOM 里"：那是 app.js 读 DOM 时的事，纯判据不碰 DOM。
   */
  function paneIds(decl) {
    if (!decl || typeof decl !== 'object' || !Array.isArray(decl.ids)) return [];
    const ids = decl.ids.filter(NON_EMPTY).map((id) => id.trim());
    if (!ids.length || new Set(ids).size !== ids.length) return [];
    const labels = decl.labels && typeof decl.labels === 'object' ? decl.labels : null;
    if (!labels) return [];
    if (!ids.every((id) => NON_EMPTY(labels[id]))) return [];
    if (!NON_EMPTY(decl.default) || !ids.includes(decl.default.trim())) return [];
    if (!decl.follow || typeof decl.follow !== 'object' || Array.isArray(decl.follow)) return [];
    return ids;
  }

  /** 某个面板的按钮文案；清单不成立或该 id 没文案 ⇒ null（调用方因此不该画半个控件） */
  function labelFor(decl, id) {
    const ids = paneIds(decl);
    const key = NON_EMPTY(id) ? id.trim() : '';
    if (!key || !ids.includes(key)) return null;
    const text = decl.labels[key];
    return NON_EMPTY(text) ? text.trim() : null;
  }

  /** 想在屏的那块如果不是合法面板，就退到声明的默认档——绝不返回 null 之外的野值 */
  function resolve(decl, requested) {
    const ids = paneIds(decl);
    if (!ids.length) return null;
    const key = NON_EMPTY(requested) ? requested.trim() : '';
    if (ids.includes(key)) return key;
    return decl.default.trim();
  }

  /**
   * 窄不窄：**看渲染结果**，不看像素。
   * 收到的 `tracks` 是 `getComputedStyle(workbench).gridTemplateColumns` 的值
   * （浏览器会把它算成空格分隔的轨道宽度表记，例如 `260px 576px` 或 `728px`）。
   * 只有一列 ⇒ 走到了手机档那一档（app.css 里唯一给 `.workbench` 单列的断点）。
   * `none`（工作区根本没显示）与空表都判"不窄"——取不到不等于成立（C-023）。
   */
  function isNarrow(decl, tracks) {
    if (!paneIds(decl).length) return false;
    const list = String(tracks === null || tracks === undefined ? '' : tracks)
      .split(/\s+/)
      .filter((token) => token !== '');
    return list.length === 1 && list[0] !== 'none';
  }

  /**
   * 自动跟随：只在**确实处于单栏档**时才给目标面板。
   * 宽屏三块本来就在屏，"跳过去看它"只会把用户的视线从他在填的参数上拽走。
   * 跟随表里指向一个不存在的面板 ⇒ null（声明写错时宁可什么都不做，也不切出一片空白）。
   */
  function followPane(decl, kind, tracks) {
    if (!isNarrow(decl, tracks)) return null;
    const ids = paneIds(decl);
    const target = decl.follow && NON_EMPTY(decl.follow[kind]) ? decl.follow[kind].trim() : '';
    return target && ids.includes(target) ? target : null;
  }

  /** 键盘左右键换栏：环形前进/后退，delta 非整数 ⇒ 当作 0（停在当前，不跳未知位置） */
  function stepPane(decl, current, delta) {
    const ids = paneIds(decl);
    if (!ids.length) return null;
    const step = Math.trunc(Number(delta));
    if (!Number.isFinite(step)) return resolve(decl, current);
    const start = ids.indexOf(NON_EMPTY(current) ? current.trim() : '');
    const from = start >= 0 ? start : ids.indexOf(decl.default.trim());
    const len = ids.length;
    return ids[((from + step) % len + len) % len];
  }

  /**
   * 一块面板属于哪个栏：认它身上的 `panel--<id>` 类名（排版与清单的唯一连接点）。
   * 认不出就返回 null —— 那块面板**不参与切换**（一直显示），这样将来往工作区里
   * 加的第三种块不会被这条逻辑误藏；反过来也不为不存在的面板生成按钮。
   */
  function idOfPanelClass(tokens, decl) {
    const ids = paneIds(decl);
    const list = Array.from(tokens || []);
    const hit = ids.find((id) => list.includes(`panel--${id}`));
    return hit || null;
  }

  global.InsightPanes = { paneIds, labelFor, resolve, isNarrow, followPane, stepPane, idOfPanelClass };
})(typeof window !== 'undefined' ? window : globalThis);
