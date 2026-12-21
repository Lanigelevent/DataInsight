/* =============================================================================
 * stepx/console/status.js —— 顶栏**状态条**的**纯判据**
 *
 * 为什么单独成模块（同 adopt.js / chart.js / sort.js / text.js 的口径）：
 *   「现在该不该提醒人」是一个判断，不是 DOM 行为。判断放这里，闸门直接拿
 *   各种 /health 返回形状求值，不需要浏览器；app.js 只负责"判据给出胶囊就画胶囊"。
 *
 * 判据只看**形状**，不看这是哪条能力、哪个端点给的（C-016）：
 *   store 实况今天来自探活端点，明天来自别处——只要给出同样的键，状态条就成立。
 *
 * 三条纪律：
 *   1) **降级必须可见**（C-014）：仅内存、有读不出的文件、最近一次落盘失败，
 *      各出一颗胶囊；这三件事以前只有"有人主动去调盘点能力"才看得见，
 *      而 C-014 说的"可见"不能依赖有人想起来问。
 *   2) **宁可空着也不拼半句**：实况数字取不到就不显示那条胶囊（更不许显示
 *      `undefined 份数据集`）；文案模板缺失同样不渲染——"没声明就没有这个功能"。
 *   3) **空不是 0**：`unreadable` 缺失与"确实是 0 份"是两回事，前者不报警、
 *      后者也不报警，但都不许被写成"0 份坏了"这种听起来像结论的话。
 * ========================================================================== */
'use strict';

window.InsightStatus = (function statusLib() {
  /** 只接受"像个数"的值：非有限数、负数、字符串数字一律判为不可得（不猜、不转换） */
  function count(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    return Math.floor(value);
  }

  /** 代入模板：缺变量就留空串，缺模板就返回 null（调用方据此不画这颗胶囊） */
  function fill(decl, kind, vars) {
    const tpl = decl && decl.texts ? decl.texts[kind] : null;
    if (typeof tpl !== 'string' || !tpl.trim()) return null;
    return tpl.replace(/\{(\w+)\}/g, (all, name) => {
      const value = vars && Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : null;
      return value === null || value === undefined ? '' : String(value);
    });
  }

  function chip(decl, kind, text) {
    if (!text) return null;
    const level = (decl.levels && decl.levels[kind]) || 'muted';
    return { kind, level, text };
  }

  /** 读不出的份数：优先用数值字段；数值字段缺失但编号清单在，就按清单长度报
   *  （少给一个字段不该让警告消失——那正是"降级被藏起来"的形态）。 */
  function unreadableCount(store) {
    const direct = count(store.unreadable);
    if (direct !== null) return direct;
    return Array.isArray(store.unreadableIds) ? store.unreadableIds.length : null;
  }

  /**
   * 存储实况 → 胶囊列表。health 是 /health 的 result（不是整包 {ok,result}）。
   * 顺序即呈现顺序：越靠近"数据正在丢"的越先说。
   */
  function storeChips(health, decl) {
    if (!decl || !decl.texts) return [];
    const out = [];
    const store = health && typeof health === 'object' && !Array.isArray(health) ? health.store : null;
    if (!store || typeof store !== 'object' || Array.isArray(store)) {
      const unknown = chip(decl, 'unknown', fill(decl, 'unknown'));
      if (unknown) out.push(unknown);
      return out;
    }
    if (store.persist === false) {
      const warn = chip(decl, 'persistOff', fill(decl, 'persistOff'));
      if (warn) out.push(warn);
    }
    const bad = unreadableCount(store);
    if (bad !== null && bad > 0) {
      const warn = chip(decl, 'unreadable', fill(decl, 'unreadable', { n: bad }));
      if (warn) out.push(warn);
    }
    const failed = store.lastWriteError;
    const failedText = typeof failed === 'string' ? failed.trim() : (failed ? JSON.stringify(failed) : '');
    if (failedText) {
      const warn = chip(decl, 'writeError', fill(decl, 'writeError', { detail: failedText }));
      if (warn) out.push(warn);
    }
    const n = count(store.datasets);
    const max = count(store.max);
    const gap = typeof decl.nearMaxGap === 'number' ? decl.nearMaxGap : 0;
    const nearMax = n !== null && max !== null && max > 0 && n >= max - gap;
    if (nearMax) {
      const warn = chip(decl, 'nearMax', fill(decl, 'nearMax', { n, max }));
      if (warn) out.push(warn);
    } else if (!out.length && n !== null) {
      const ok = chip(decl, 'ok', fill(decl, 'ok', { n }));
      if (ok) out.push(ok);
    }
    return out;
  }

  /**
   * 当前数据集胶囊的补充说明（「9 行 × 4 列」）。
   * 两个数都拿不到就返回空串——只标编号也比拼出 `undefined 行` 诚实。
   */
  function datasetNote(info, decl) {
    const tpl = decl && typeof decl.datasetUnit === 'string' ? decl.datasetUnit : null;
    if (!tpl || !info || typeof info !== 'object' || Array.isArray(info)) return '';
    const rows = count(info.rows);
    const cols = count(info.columnCount);
    if (rows === null && cols === null) return '';
    return tpl.replace('{rows}', rows === null ? '—' : String(rows)).replace('{cols}', cols === null ? '—' : String(cols));
  }

  /**
   * 知识包实况 → 胶囊列表（批 M-5）。
   *
   * `health.knowledge` 是 /health 交出的那份**计数**（builtin / extra / total / rejected / dirs），
   * 里面没有正文——免鉴权的入口不是把行业口径倒给任何来客的地方，状态条也不该抄一份。
   *
   * 为什么要有这一条：装载器从批 L 起就在报"有几份、被拒几份"，除了门禁没有人读它
   * （与 **D5-T-210**「算了没人读」同形）。用户往知识目录里放一份形状不合的 .md，
   * 报告从此不带他那份口径，而界面上一个字都不说——这正是要可见的那类降级。
   *
   * 四条口径：
   *   1) **拒收必须点名份数**：形状不合的包不进提示词，且逐份带原因（这里只报数，原因在 /health）；
   *   2) **"没有可用包"与"包被拒收"是两句话**：前者多半是安装没带包（旧 payload / 打包范围漏），
   *      后者是内容形状问题——处置不同，不许混成一条"知识包异常"；
   *   3) **用户目录有份数要说一句**：同 id 时用户那份顶替出厂口径，这是会改变结论来源的事；
   *   4) 一切正常时**一句都不说**：状态条每刷一长条都在把人训练成无视它。
   * 缺 `knowledge` 块按"未上报"处理（muted，不猜份数）：这块是可选上报，缺它不等于坏了。
   * 但**整段实况都没取到**（health 不是对象）时这一族一句都不说：那一格由存储侧的
   * 「状态未知」负责（**C-014 要的是降级可见，不是同一个失败被报两遍**）。
   */
  function knowledgeChips(health, decl) {
    if (!decl || !decl.texts) return [];
    if (!health || typeof health !== 'object' || Array.isArray(health)) return [];
    const kn = health.knowledge;
    if (!kn || typeof kn !== 'object' || Array.isArray(kn)) {
      const unknown = chip(decl, 'knowledgeUnknown', fill(decl, 'knowledgeUnknown'));
      return unknown ? [unknown] : [];
    }
    const out = [];
    const rejected = count(kn.rejected);
    if (rejected !== null && rejected > 0) {
      const warn = chip(decl, 'knowledgeRejected', fill(decl, 'knowledgeRejected', { n: rejected }));
      if (warn) out.push(warn);
    }
    const total = count(kn.total);
    if (total !== null && total === 0 && !(rejected !== null && rejected > 0)) {
      const warn = chip(decl, 'knowledgeMissing', fill(decl, 'knowledgeMissing'));
      if (warn) out.push(warn);
    }
    const extra = count(kn.extra);
    if (extra !== null && extra > 0) {
      const info = chip(decl, 'knowledgeExtra', fill(decl, 'knowledgeExtra', { n: extra }));
      if (info) out.push(info);
    }
    return out;
  }

  /**
   * 模型角色与接入自证 → 胶囊列表（批 M-6 第四段）。
   *
   * 读的是 `/health` 里那两块同级实况：
   *   · `modelRoles` = `{declared, configured, byRole:[{role, hasConsumer, resolved, source}]}`
   *   · `modelVerify` = 上一次自证的摘要 `{at, listed, tried, passed, failed, unverified, maxCandidates}`，
   *     **没跑过是 `null`**（不是四个 0——第一段的口径，这里照收）。
   *
   * 为什么要有这一条：这两块从第一段起就在算，除了门禁**没有任何人读**（**D5-T-210 / M3-C-080**
   * 「算了没人读」的第三个实例）。用户配了一档模型而那一档没有调用点，或者自证跑出一堆"没能验"，
   * 界面上一个字都不说——下一次它们被当成"服务坏了"来查，浪费的就是人的时间。
   *
   * 四条口径：
   *   1) **`failed` 与 `unverified` 是两句不同的话**，而且**不合并成一条"模型异常"**：
   *      「没过」是一枚模型的结论，「没能验」是这一轮自证自己的状态（通道没开、没有试调用那一步）。
   *      同一轮里两者都有时只报 `failed` 那一句——更强的那条才是可处置的，
   *      逐候选的细节在设置页的回执里，状态条不重复摊（它每刷一长条都在把人训练成无视它）。
   *   2) **没跑过自证不是降级**：`modelVerify` 是 `null` ⇒ 一句都不说。"还没问过"与"问过并且没过"
   *      是两件事，把前者画成胶囊就是拿一个正常状态去占人的注意力。
   *   3) **配了但没消费者的档要说一句**：这一格改变的是"配了有没有用"，是用户能自己处置的。
   *   4) **这两块缺席也一句都不说**（与知识包那族不同，差别是有意的）：`modelRoles` / `modelVerify`
   *      缺块意味着引擎比这个功能旧，那是**版本差**，不是"这台机器在丢数据"；
   *      而整段 `/health` 都没取到时由存储侧的「状态未知」负责（**C-014 要的是降级可见，
   *      不是同一个失败被报两遍**）。
   */
  function modelAccessChips(health, decl) {
    if (!decl || !decl.texts) return [];
    if (!health || typeof health !== 'object' || Array.isArray(health)) return [];
    const out = [];
    const verify = health.modelVerify;
    if (verify && typeof verify === 'object' && !Array.isArray(verify)) {
      const failed = count(verify.failed);
      const unverified = count(verify.unverified);
      if (failed !== null && failed > 0) {
        const warn = chip(decl, 'modelVerifyFailed', fill(decl, 'modelVerifyFailed', { n: failed }));
        if (warn) out.push(warn);
      } else if (unverified !== null && unverified > 0) {
        const info = chip(decl, 'modelVerifyUnverified', fill(decl, 'modelVerifyUnverified', { n: unverified }));
        if (info) out.push(info);
      }
    }
    const roles = health.modelRoles;
    if (roles && typeof roles === 'object' && !Array.isArray(roles) && Array.isArray(roles.byRole)) {
      const idle = roles.byRole.filter((r) => r && r.resolved === true && r.hasConsumer === false).length;
      if (idle > 0) {
        const info = chip(decl, 'modelRoleNoConsumer', fill(decl, 'modelRoleNoConsumer', { n: idle }));
        if (info) out.push(info);
      }
    }
    return out;
  }

  return { storeChips, knowledgeChips, modelAccessChips, datasetNote, count };
})();
