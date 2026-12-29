/* =============================================================================
 * android/device-guard.mjs —— 设备回归的"能不能动手"判据（D12 EX-01 / D11 F01）
 *
 * 为什么单独一个文件：device-check.mjs 与 run-check.mjs 都要在动手（删数据集、装包、
 * 写 AVD config、点界面）之前问同一批问题——"这份清单我读全了吗""这台设备是我许可的
 * 那台吗""这些编号是我这一轮造出来的吗"。以前这些问题**写在动作的行文里**
 * （`const existingIds = ... : []`），于是"读不到"和"本来就是空的"共用一条 `[]`，
 * 清空动作会把读失败的清单当成空清单——判据看起来绿，实际什么都没验（C-023）。
 * 把它们抽成纯函数，副作用留在调用方，判据本身才能被离线闸门（android/ci-probe.mjs）
 * 拿外部尺子正反两面试——这是 D3-D-045 给门禁定的口径：尺子不能是正在被量的那把。
 *
 * 本文件**零副作用**：不 import child_process / fs / net，不碰 adb，不读环境。
 * 所有输入都是调用方已经拿到的数据（reply / 文本 / 数组），所有输出都是结论对象。
 * ============================================================================= */

import { createHash } from 'node:crypto'

/** 一句话把敏感嫌疑抹平：错误文案可能带回令牌/cookie 片段，留证只留形状。 */
export function brief(text, max = 90) {
  const raw = typeof text === 'string' ? text : text === undefined ? '' : String(text);
  const flat = raw.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const redacted = flat.replace(
    /(token|cookie|authorization|bearer|secret|password|session)\s*[:=]\s*\S+/gi,
    '$1=[已隐去]',
  );
  return redacted.length > max ? redacted.slice(0, max) + '…' : redacted;
}

/**
 * 数据集清单 reply → 可信结论。
 *
 * 失败锁死（C-023）：五种岔路各给各的 code，**一律不给 `state:'known-empty'`**——
 * 只有协议完整（ok:true、items 是数组、每条有字符串 datasetId、total/returned 自洽、
 * 而且没被分页截断）才允许说"本机就是 0 份"。
 * 旧写法 `listed.json?.ok === true && Array.isArray(...) ? ... : []` 把后四种全折成 `[]`，
 * 于是"引擎没答"与"空态"在判据里长成同一张脸。
 *
 * 分页必须显式判满：insight_list_datasets 的 limit 上限 50，`total` 是全库口径。
 * 拿 limit=50 请求而 total=58 时 items 只有 50 条——把它当全量去删，等于**以为清了场
 * 其实留了 8 份**，后面的"空态"判据就是在假空态上跑的。
 */
export function parseInventory(reply, { expectedLimit = 50 } = {}) {
  if (!reply || typeof reply !== 'object') {
    return { safe: false, code: 'transport', note: '没拿到任何应答（连对象都不是），不能说本机没有数据集' };
  }
  if (reply.status === 0) {
    return { safe: false, code: 'transport', note: `请求没发出去（${brief(reply.text) || '无错误文本'}）` };
  }
  if (typeof reply.status === 'number' && (reply.status < 200 || reply.status >= 300)) {
    return { safe: false, code: 'http', note: `HTTP ${reply.status}（${brief(reply.text)}）` };
  }
  if (reply.json === undefined || reply.json === null) {
    return { safe: false, code: 'bad-json', note: `应答不是 JSON（${brief(reply.text)}）` };
  }
  if (reply.json.ok !== true) {
    return {
      safe: false,
      code: 'refused',
      note: `引擎报业务失败：${brief(reply.json.error ?? reply.json.message ?? '没有 error 字段')}`,
    };
  }
  const result = reply.json.result;
  if (!result || typeof result !== 'object' || !Array.isArray(result.items)) {
    return { safe: false, code: 'shape', note: 'ok:true 但 result.items 不是数组，清单形状不对' };
  }
  const ids = [];
  for (const [i, item] of result.items.entries()) {
    const id = item && typeof item.datasetId === 'string' ? item.datasetId : '';
    if (!/^ds_[0-9a-f]{6,}$/i.test(id)) {
      return { safe: false, code: 'bad-item', note: `第 ${i + 1} 条没有可用的 datasetId（拿到 ${brief(String(item?.datasetId), 40) || '空'}）` };
    }
    if (ids.includes(id)) {
      return { safe: false, code: 'bad-item', note: `同一份清单里 datasetId 重复（${id}），无法确定是不是两条` };
    }
    ids.push(id);
  }
  const total = Number(result.total);
  const returned = Number(result.returned);
  if (!Number.isFinite(total) || !Number.isFinite(returned)) {
    return { safe: false, code: 'shape', note: `total/returned 不是数字（total=${result.total} returned=${result.returned}）` };
  }
  if (returned !== ids.length) {
    return { safe: false, code: 'shape', note: `returned=${returned} 与 items 实际 ${ids.length} 条不符` };
  }
  if (total < ids.length) {
    return { safe: false, code: 'shape', note: `total=${total} 比列出的 ${ids.length} 条还少，两处口径打架` };
  }
  if (ids.length < total) {
    return {
      safe: false,
      code: 'truncated',
      note: `只拿到 ${ids.length}/${total} 份（limit=${expectedLimit}）：清单不全，不能当全量去删或判空`,
    };
  }
  return {
    safe: true,
    state: ids.length === 0 ? 'known-empty' : 'populated',
    ids,
    total,
    returned,
    names: result.items.map((d) => (typeof d?.name === 'string' ? d.name : '')),
    note: ids.length === 0 ? '协议完整且 total=0：确实是空库' : `读全了 ${ids.length} 份`,
  };
}

/**
 * 沙箱目录清单（`run-as <pkg> ls files/datasets`）→ 与 `parseInventory` **同一套字段名**的结论。
 *
 * 为什么必须新一个而不是复用：批 CT-0a 之后数据权威住在 `files/datasets`，而 `insight_list_datasets`
 * 答的是引擎那一侧的**临时副本**（报告时才按需导入）。拿它当"本机有几份"是在读别人的库——
 * 清场会漏删权威、份数那一格会在副本上打勾而权威原封不动（D7 `T-CT-0a-D` 立案的就是这一格）。
 * 字段与三态风格照上面的 `parseInventory` ⇒ `planCleanup` / `verifyRemoval` / `judgeCleanupScope`
 * 一行都不用改，换的只是喂进去的那份读数。
 *
 * 输入是 adb 形状 `{ code|rc, out|text }`。档位：
 *  - `transport`：退出码非 0 或压根没应答 ⇒ **读不出绝不能当"本来就没有"**（与 `:43` 同一口径）；
 *  - `shape`：应答不是文本；
 *  - `bad-item`：出现 `ds_` 开头又不属于主记录三件或原件两件（例如 `ds_x.tmp`）⇒ 说不清就不删；
 *  - `orphan`：某枚 id 有 `.csv` / `.meta.json` 却没有 `.json` ⇒ 产品 `DatasetRecordStore.read()`
 *    会抛"旧记录缺 csv 或 meta，不能当空库"，而 `SandboxImport.commit()` 在淘汰之前无条件
 *    `require(listing.problems.isEmpty())` ⇒ 此后**每一次导入都堵住**；这枚又不进 `entries`，
 *    清单里看不见、界面也就没有删除入口（D7 `T-SANDBOX-ORPHAN-DEADEND-1`）。
 *    这一档必须不 SAFE：清场"看起来成功"而产品仍不可用，是本族最贵的形状。
 *
 * `.json` 单独在场**不是**孤儿：新格式只写事务 JSON，旧格式才 csv+meta 成对。
 * 真机现读（2026-11-11，PZ261A）机上九枚数据集全部只有 `.json` ⇒
 * 把"三件不齐"当孤儿会把每一份真数据集报成孤儿，那是判据自己造出来的现场。
 */
export function parseSandboxListing(reply, { dir = 'files/datasets', dirExists = null } = {}) {
  const empty = { safe: false, state: 'unreadable', ids: [], total: 0, returned: 0, names: [], problems: [] };
  if (!reply || typeof reply !== 'object') {
    return { ...empty, code: 'transport', note: `沙箱清单没拿到应答（${JSON.stringify(reply ?? null)}）：读不出 ≠ 本机没有数据集` };
  }
  const rc = reply.rc !== undefined ? reply.rc : reply.code;
  const text = reply.out !== undefined ? reply.out : reply.text;
  if (Number(rc) !== 0) {
    /* `files/datasets` 是**第一次写入时**才建的（DatasetSandbox.kt:143 `if (create) createDirectories`），
     * 所以一台从没导入过的机器上这个目录本来就不存在——那一格要说成空库，不能说成读不出来。
     * 只有 `dirExists === false` 这个正面读数才允许这样结：没探过就仍然报 transport。 */
    if (dirExists === false) {
      return {
        safe: true, state: 'known-empty', ids: [], total: 0, returned: 0, names: [], problems: [],
        code: 'dir-absent',
        note: `${dir} 还没被创建（父目录里认不到它）：本机一份数据集都没有，这是空库而不是读不出`,
      };
    }
    return { ...empty, code: 'transport', note: `run-as ls ${dir} 退出码 ${String(rc)}（${brief(String(text ?? ''), 60) || '无输出'}）：读不出 ≠ 空库${dirExists === null ? '；也没探过目录在不在' : ''}` };
  }
  if (typeof text !== 'string') return { ...empty, code: 'shape', note: `ls 的应答不是文本（${typeof text}）` };
  const parts = text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.endsWith('/'));
  const byId = new Map();
  for (const name of parts) {
    const m = /^(ds_[0-9a-f]{6,})\.(json|csv|meta\.json|source|source\.name)$/i.exec(name);
    if (m) {
      const [, id, suffix] = m;
      if (!byId.has(id)) byId.set(id, new Set());
      byId.get(id).add(suffix);
      continue;
    }
    if (name.startsWith('ds_')) {
      return { ...empty, code: 'bad-item', note: `认不出的沙箱件名「${brief(name, 48)}」：不在 .json / .csv / .meta.json / .source / .source.name 这五件里，说不清就不删` };
    }
  }
  const ids = [];
  const problems = [];
  for (const [id, set] of [...byId.entries()].sort()) {
    if (set.has('json')) { ids.push(id); continue }
    problems.push({ file: id, reason: `只有 ${[...set].sort().join(' / ')}，缺 .json ⇒ 产品 read() 必抛，而每一次导入都会被 require(problems.isEmpty()) 堵住` });
  }
  if (problems.length) {
    return {
      ...empty, state: 'orphan', ids, problems,
      code: 'orphan',
      note: `沙箱里有 ${problems.length} 枚孤儿件（${problems.map((p) => p.file).join('、')}）：编号读得出，但产品那一侧导入已被堵住`,
    };
  }
  return {
    safe: true,
    state: ids.length === 0 ? 'known-empty' : 'populated',
    ids,
    total: ids.length,
    returned: ids.length,
    names: [],
    problems,
    note: ids.length === 0 ? '目录读全了且没有任何 ds_ 件：确实是空库' : `读全了 ${ids.length} 份（沙箱目录，不含引擎临时副本）`,
  };
}

/** 集合差（不是两数相减）：after 有、before 没有的编号。 */
export function diffIds(before, after) {
  const b = new Set(Array.isArray(before) ? before : []);
  return (Array.isArray(after) ? after : []).filter((id) => id && !b.has(id));
}

/** 集合等（顺序无关、可多重集差异报告）。用相等判"删干净了没"，绝不用计数相等。 */
export function setDiff(expected, actual) {
  const e = Array.isArray(expected) ? [...new Set(expected)] : [];
  const a = new Set(Array.isArray(actual) ? actual : []);
  const missing = e.filter((x) => !a.has(x));
  const extra = [...a].filter((x) => !e.includes(x));
  return { equal: missing.length === 0 && extra.length === 0, missing, extra };
}

/**
 * 这一轮能不能删、能删哪些。
 *
 * 三条线（顺序即优先级）：
 *   ① 读不全（inventory.safe=false）→ refuse：**读不到 ≠ 空**，一条也不动。
 *   ② 只删"本轮自己造出来的"（owned）：datasetId 由内容 sha256 决定，重导同一份表格
 *      会落回同一个编号——所以"我这轮导入过"不等于"这枚编号是我这轮造出来的"，
 *      必须拿导入前的清单做集合差，只有差集里的才算本轮产出。
 *   ③ 全量清场（wipe）需要三重许可同时成立：显式 --allow-wipe、目标是注册过的专用
 *      模拟器、且该设备自证是模拟器（ro.kernel.qemu=1）。任一不成立就 refuse，
 *      并把"空态那组判据"记为**未覆盖**，而不是悄悄少跑。
 *
 * 用户手机上永远不 wipe（D3 铁律：破坏性设备动作禁止）。
 */
export function planCleanup({ inventory, beforeIds, target, allowWipe, externalAdmission } = {}) {
  if (!inventory || inventory.safe !== true) {
    return {
      mode: 'refused',
      ids: [],
      owned: [],
      beforeIds: null,
      notCovered: ['回归前清空数据集（空态是新用户起点）'],
      why: `清单不可信：${inventory?.note ?? '没有清单'}（读不到不等于本机没有，一条也不删）`,
    };
  }
  /* "本轮新建"只认**导入之前那次快照**做集合差。没给快照就说不出哪几份是本轮造的，
   * 于是本轮一份也没有——这不是保守，是唯一不撒谎的口径。 */
  const snapshot = Array.isArray(beforeIds) ? beforeIds : null;
  const owned = snapshot ? diffIds(snapshot, inventory.ids) : [];
  if (allowWipe === true) {
    const ok = target && target.qemu === '1' && target.dedicated === true && /^emulator-\d+$/.test(String(target.serial ?? ''));
    if (!ok) {
      /* 批 X（T-REALWIPE-1）：真机那条路有自己的五件闸（`realWipeAdmission`），它过完之后交回一份
       * **外部许可结论**。这里接的是那份结论，不是又一个开关——所以 bypass 的形状是
       * "调用方必须交一个 proceed===true 的对象"，而那个对象只能由 `realWipeAdmission` 产出
       * （`device-guard-wiring` 钉这条接线，摘掉接线或改成恒 true 都必须红）。
       * 三重许可那一条对模拟器仍然一字未动：两条许可不许互借。 */
      if (externalAdmission && externalAdmission.proceed === true) {
        return {
          mode: 'wipe',
          ids: inventory.ids,
          owned,
          beforeIds: snapshot,
          permissionSource: 'real-allowance',
          why: `按外部清场许可执行（不是专用模拟器那一支）：${externalAdmission.note ?? ''} · 本轮范围内 ${inventory.ids.length} 份`,
        };
      }
      return {
        mode: 'refused',
        ids: [],
        owned,
        beforeIds: snapshot,
        notCovered: ['回归前清空数据集（空态是新用户起点）', '空态一键「导入样例并立即分析」'],
        why:
          '请求了 --allow-wipe 但目标不满足全量清场的三重许可' +
          `（qemu=${target?.qemu ?? '未知'} 专用注册=${target?.dedicated ?? '未知'} 串号=${target?.serial ?? '未给'}）：` +
          '只允许在登记过的专用模拟器上清空',
      };
    }
    return {
      mode: 'wipe',
      ids: inventory.ids,
      owned,
      beforeIds: snapshot,
      permissionSource: 'dedicated-avd',
      why: `专用模拟器 ${target.serial} 上已许可清空：本轮范围内 ${inventory.ids.length} 份`,
    };
  }
  if (owned.length > 0) {
    return { mode: 'owned', ids: owned, owned, beforeIds: snapshot, why: `只清本轮新建的 ${owned.length} 份，历史数据一份不碰` };
  }
  if (inventory.ids.length === 0) {
    return { mode: 'noop', ids: [], owned, beforeIds: snapshot, why: '协议完整且 total=0：本来就是空库，无需清场' };
  }
  return {
    mode: 'refused',
    ids: [],
    owned,
    beforeIds: snapshot,
    notCovered: ['回归前清空数据集（空态是新用户起点）', '空态一键「导入样例并立即分析」'],
    why:
      (snapshot
        ? `本机 ${inventory.ids.length} 份都不是这一轮造出来的`
        : `本机有 ${inventory.ids.length} 份数据，而本轮没有"导入前的清单快照"，说不出哪几份是自己造的`) +
      '，且未许可全量清场：把别人的数据删了换一条判据绿，比判据红严重得多（空态那组判据按未覆盖记账）',
  };
}

/**
 * 删完之后核对。
 *
 * `cleared.length === existingIds.length` 是**计数相等**：删错了 A 又漏了 B 也能对上，
 * 而且它只看"删除调用成没成功"，从不回头看库里还剩什么。这里改成两件事：
 *   · 每一笔删除调用必须被引擎接受（未接受的列出来）；
 *   · 删后重新读一遍清单，用集合比对**期望余集**（不是"条数一样"）。
 * 期望余集的全集是**动手那一刻库里的实况**（`before.ids`），不是本轮开头的快照：快照里
 * 那份若在清场前就被本轮自己删掉了，本次动作既没删它、也不该为它负责（详见下面注释）。
 * 删后读不到 → ok:false 但原因写"无法确认"，绝不写成"没删干净"（那是另一种把
 * 工具的岔子当产品结论）。
 */
export function verifyRemoval({ plan, before, accepted, after } = {}) {
  const ids = plan?.mode === 'refused' || plan?.mode === 'noop' ? [] : plan?.ids ?? [];
  const okSet = new Set(Array.isArray(accepted) ? accepted : []);
  const notAccepted = ids.filter((id) => !okSet.has(id));
  if (!after || after.safe !== true) {
    return {
      verified: false,
      ok: false,
      code: 'unverified',
      residual: [],
      notAccepted,
      note: `删除后没能重读清单（${after?.note ?? '无应答'}）：这是"无法确认"，不等于"没删干净"`,
    };
  }
  /* 期望余集 = **动手删的那一刻库里有的** − 本轮删掉的。
   *
   * 这里原来取的是（删前快照 `beforeIds` ∪ 删前清单 `before.ids`），把两件不同的事混成一樘全集：
   * 快照之后、清场之前，本轮自己的收场也可能已经把某一份删掉了。真机第八轮（2026-11-02）就是这么红的：
   * 第七轮崩在半路，把「样例 · 门店月度销售」那份留在机上；第八轮开头的快照因此把它算成"该留的"，
   * 中途的『清理回归样本』又把它删了（样本按内容定号，本轮导入拿到同一枚 `ds_34b4d5917bf6`）。
   * 于是 D-106 / D-118 报成「说好该留的不见了（误删）」——一次**早已发生、而且是本轮自己做的**离开，
   * 被记在当前清场动作的罪状上。判据替被测对象编根因，比判据红更糟。
   *
   * 收窄不等于放过真误删：清场只要动到"动手那一刻还在库里、又不在删除集合里"的一枚，
   * `missing` 照样非空，`wrong-delete` 的触发条件一条没减（ci-probe 里那条"条数相同但删错了那份"
   * 就是这条的正面钉子）。快照里那些动手前就不见了的下落，另记成 `vanishedBeforeAction` 当证据，
   * 不参与判定——读得到就说，别装作没发生过。 */
  const universe = [...new Set(before?.ids ?? [])];
  const expectedResidual = universe.filter((id) => !ids.includes(id));
  const snapshotIds = [...new Set(Array.isArray(plan?.beforeIds) ? plan.beforeIds : [])];
  const vanishedBeforeAction = snapshotIds.filter((id) => !universe.includes(id));
  const vanishedNote = vanishedBeforeAction.length
    ? `另有 ${vanishedBeforeAction.length} 枚在快照里、动手前就不在库中（${vanishedBeforeAction.join('、')}）：本轮清场之前删的，不记在本次动作头上；`
    : '';
  const cmp = setDiff(expectedResidual, after.ids);
  if (!cmp.equal) {
    /* 三个方向分开报，别混成一句"没删干净"：
     *   leftBehind = 在删除集合里、重读却还在 = **说好删掉的还在**（漏删）；
     *   cmp.missing = 动手时还在、既不在删除集合也不在余集里 = **说好该留的也没了**（误删，最严重——
     *                 那意味着动到了本轮不拥有、也不同意删的数据）；
     *   unplanned  = 重读时冒出来的、动手前清单里没有的 = **库里多了计划外的东西**（本轮之外有人往里写）。
     * 第一版把前两个标签写反了（missing 当成"还剩着"），是新加的固定输入用例
     * "删除回了成功、重读却还在"当场抓出来的：它只要求 ok:false 时看不出来，
     * 一要求 code 就露馅。 */
    const leftBehind = cmp.extra.filter((id) => ids.includes(id));
    const unplanned = cmp.extra.filter((id) => !ids.includes(id));
    return {
      verified: true,
      ok: false,
      code: cmp.missing.length ? 'wrong-delete' : leftBehind.length ? 'not-removed' : 'unexpected-presence',
      residual: leftBehind,
      wrongDelete: cmp.missing,
      extra: cmp.extra,
      unplanned,
      notAccepted,
      expectedResidual,
      vanishedBeforeAction,
      note:
        (cmp.missing.length ? `说好该留的不见了（误删）：${cmp.missing.join('、')}；` : '') +
        (leftBehind.length ? `说好删掉的还在库里（漏删）：${leftBehind.join('、')}；` : '') +
        (unplanned.length ? `动手前的清单里没有、重读时却在库里（计划外新增）：${unplanned.join('、')}；` : '') +
        vanishedNote +
        (notAccepted.length ? `这 ${notAccepted.length} 笔删除引擎没接受：${notAccepted.join('、')}` : ''),
    };
  }
  if (notAccepted.length) {
    return {
      verified: true,
      ok: false,
      code: 'delete-refused',
      residual: [],
      notAccepted,
      expectedResidual,
      vanishedBeforeAction,
      note: `清单对得上，但 ${notAccepted.length} 笔删除调用没被引擎接受：${notAccepted.join('、')}`,
    };
  }
  return {
    verified: true,
    ok: true,
    code: 'clean',
    residual: [],
    notAccepted: [],
    expectedResidual,
    vanishedBeforeAction,
    note:
      (plan?.mode === 'wipe'
        ? `删后重读 total=0：确认清空（原 ${ids.length} 份）`
        : plan?.mode === 'noop'
          ? '无需清场：删前已是空库（协议完整）'
          : plan?.mode === 'refused'
            ? '本轮一条没删（按许可拒绝清场）：库保持原样即为通过'
            : `本轮新建的 ${ids.length} 份已不在库里，历史数据一条不少（余 ${after.ids.length} 份）`) + vanishedNote,
  };
}

/** `adb devices -l` 的 stdout → 在线串号清单。只认 `device` 状态，别的都是没准备好。 */
export function parseDevices(text) {
  const online = [];
  const other = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^(\S+)\s+(device|offline|unauthorized)\b(.*)$/);
    if (!m) continue;
    const props = Object.fromEntries(
      (m[3] ?? '')
        .split(/\s+/)
        .filter((kv) => kv.includes(':'))
        .map((kv) => {
          const [k, v] = kv.split(':');
          return [k, v];
        }),
    );
    const entry = { serial: m[1], state: m[2], model: props.model ?? '', product: props.product ?? '' };
    (m[2] === 'device' ? online : other).push(entry);
  }
  return { online, other };
}

/**
 * 目标设备身份裁决。
 *
 * 为什么要单独判：`run-check.mjs` 旧写法 `argValue('--serial','') || firstEmulator()`
 * 会在没给 --serial 时**取第一台在线模拟器**；而 `launch-emulator.mjs` 用
 * `emulator-<port>` 当 adb 串号写 config 与开机设置，两者对不上时就会出现
 * "改了 A 的配置、跑了 B 的机"（D11 F01）。这里不做兜底：显式串号是前置条件，
 * 端口/AVD/注册表任一说不清就 refuse。
 */
export function resolveTarget({ serialFlag, devicesText, port, expectedAvd, avdName, registeredDedicated, qemu } = {}) {
  const problems = [];
  const { online, other } = parseDevices(devicesText);
  const serial = typeof serialFlag === 'string' ? serialFlag.trim() : '';
  if (!serial) problems.push('没给 --serial：不再默认取第一台在线模拟器（改配置与跑设备可能对不上台）');
  const hit = online.find((d) => d.serial === serial);
  if (serial && !hit) {
    problems.push(
      `--serial ${serial} 不在在线设备里（在线：${online.map((d) => d.serial).join('、') || '无'}` +
        (other.length ? `；另有非在线：${other.map((d) => `${d.serial}(${d.state})`).join('、')}` : '') +
        '）',
    );
  }
  const isEmulator = /^emulator-\d+$/.test(serial);
  if (isEmulator && port !== undefined && port !== null && String(port) !== '') {
    const tail = serial.match(/(\d+)$/)?.[1];
    if (tail !== String(port)) problems.push(`串号端口 ${tail} 与启动端口 ${port} 不一致`);
  }
  if (expectedAvd) {
    if (!avdName) problems.push(`要求 AVD「${expectedAvd}」但设备没自证 AVD 名`);
    else if (avdName !== expectedAvd) problems.push(`设备自证 AVD 是「${avdName}」，不是要求的「${expectedAvd}」`);
  }
  const registered = Array.isArray(registeredDedicated) ? registeredDedicated : [];
  const dedicated = isEmulator && Boolean(avdName) && registered.includes(avdName);
  if (problems.length) return { ok: false, dedicated: false, serial, isEmulator, problems };
  return {
    ok: true,
    serial,
    isEmulator,
    dedicated,
    avdName: avdName ?? '',
    qemu: qemu === '1' ? '1' : String(qemu ?? ''),
    model: hit.model,
    problems: [],
    note:
      `${serial} 在线（model=${hit.model || '未知'}）` +
      (isEmulator ? ` · AVD=${avdName || '未报'}${dedicated ? ' · 已登记专用' : ' · 未登记专用'}` : ' · 真机'),
  };
}

/**
 * 动手之前的闸门：launcher 第一处写盘（AVD config.ini）与任何设备写动作之前必须过。
 *
 * 判据落在"写没写成"上是拿不到的——写坏了才发现就晚了，所以这里只回答一件事：
 * **现在允不允许开始写**。refuse 时调用方必须一条写动作都不发（零写入），
 * 而不是"先写着，失败再说"。
 */
export function preflight({ target, request } = {}) {
  const reasons = [];
  if (!target || target.ok !== true) {
    reasons.push(...(target?.problems?.length ? target.problems : ['没有目标设备结论（先做 resolveTarget）']));
  }
  const mode = request?.mode ?? 'regression';
  if (mode === 'wipe' && target && target.ok === true) {
    if (!target.isEmulator) reasons.push('全量清场只允许在模拟器上做（真机是台活设备）');
    if (!target.dedicated) reasons.push('目标 AVD 没登记为专用测试机：不允许在它上面清场');
    if (target.qemu !== '1') reasons.push('设备没自证是模拟器（ro.kernel.qemu 不是 1）');
  }
  return {
    proceed: reasons.length === 0,
    writesAllowed: reasons.length === 0,
    wipeAllowed: reasons.length === 0 && mode === 'wipe' && target?.dedicated === true,
    reasons,
    mustStopBefore: '第一处写盘：AVD config.ini / 设备侧 install / settings put',
    note: reasons.length ? `停在这里，零写入：${reasons.join('；')}` : `可以开始：${mode} 模式，目标 ${target?.serial}`,
  };
}

/**
 * 模型后端隔离：跑报告/追问之前问一句"这一次会不会真打到模型"。
 *
 * 三条硬规矩（批 CT-1-f 换源后**一字未改**）：
 *   · 状态读不到 ⇒ stop。**"没读到"不是"没开"**，按不开去跑就可能真的开了。
 *   · 本机已开（enabled）或已登录（ready）而本轮没拿到模型许可 ⇒ stop，
 *     并且**绝不为了变绿去翻用户的开关或注销用户的登录态**（那是改用户的数据）。
 *   · 拿到许可才放行，且必须在结论里写明这轮走了真模型。
 * 返回体不含任何凭据字段，只有 mode/enabled/ready/model 这四个实况键的形状。
 *
 * 🔴 批 CT-1-f 换源（2026-11-13）：`status` 的供给方从引擎 `/studio/status` 换成**本机权威**
 * （`files/studio/config.json` + `session.json`，生产者见 device-check 的 `readLocalStudioAuthority()`），
 * **信封同形** ⇒ 三档停/放语义一字未改。同时去掉「app 实跑路径」那一源：设备内 Node 运行面已整体退役、
 * prefs 键 `analysis.path` 与 Kotlin 两档枚举都已真删（`bed54ca`），只剩进程内这一条路 ⇒
 * 没有"app 走哪条"可问。旧的两档「许可但走进程内」/「路径读不出」claim 随之退役——
 * 它们的前提是"进程内那条不打模型"，而 CW-1/CW-2 之后它可以用用户自备 Key 打，那个前提已经不成立。
 * 那份两档 slug 词表与它的 prefs 解析器整个删除：镜像没有对象了，
 * 留一个恒返回 `absent` 的解析器就是恒真尺子（C-023 / C-129）。
 *
 * 🔴 2026-11-15（D5-T-419）：闸还必须知道"这一轮用户选了哪一枚"（prefs `access.selected`）。
 * 许可只买到"可以花额度"，**花不花看选中项**——默认档是规则替身，此时后端就绪与否都不发模型请求。
 * 闸只按能力记账的那一版在真机轮当场露馅：闸说真模型、归档执行体说规则替身，对账被迫停手。
 */
export function assertModelIsolation({ status, allowModel, selected } = {}) {
  if (!status || typeof status !== 'object') {
    return { safe: false, mode: 'stop', code: 'unknown', note: '读不到模型后端状态：不能假设它是关的' };
  }
  if (status.ok !== true || !status.result || typeof status.result !== 'object') {
    return {
      safe: false,
      mode: 'stop',
      code: 'unknown',
      note: `模型后端状态没答上来（${brief(status.error ?? 'ok 不是 true')}）：按未知处理，不开跑`,
    };
  }
  const live = status.result;
  const enabled = live.enabled === true;
  const ready = live.ready === true;
  /* 选中来源：许可只说明"可以花额度"，花不花看用户选了哪一枚（默认档 = 规则替身）。
   * `local` = 本机 Qwen3-1.7B（进程内推理）：不消耗外部额度，但**确实是模型**，
   * 不能按规则替身记成 deterministic（2026-12-04 真机发现：界面写 Qwen3-1.7B，闸却报"不会发模型请求"）。 */
  const sel = selected && typeof selected === 'object' ? selected : null;
  const selKnown = Boolean(sel && sel.known === true);
  const selId = selKnown ? (sel.id ?? null) : null;
  const selectedLocalModel = selKnown && selId === 'local';
  const selectedOpenAiModel = selKnown && typeof selId === 'string' && selId.startsWith('openai:');
  const selectedNoModel = selKnown && !selectedLocalModel && !(typeof selId === 'string' && (selId === 'amoo' || selId.startsWith('openai:') || selId.startsWith('studio:')));
  if (allowModel === true) {
    if (selectedLocalModel) {
      return {
        safe: true,
        mode: 'local-model',
        code: 'selected-local-model',
        claim: 'local-model',
        note: '给了模型许可，选中来源=local（本机 Qwen3-1.7B）：不消耗外部额度，但会本机推理（非确定性）',
      };
    }
    if (selectedOpenAiModel) {
      return {
        safe: true,
        mode: 'real',
        code: 'selected-openai',
        claim: 'real-model',
        note: `给了模型许可，选中来源=${selId}：由服务商配置决定端点与鉴权，本轮按真实模型路径取证`,
      };
    }
    if (selectedNoModel) {
      const label = selId === 'amoo' ? '手机系统助手 AMOO（屏幕通道，不走模型额度）' : `规则替身（选中来源=${selId ?? '默认档'}）`;
      return {
        safe: true,
        mode: 'rule-only',
        code: 'selected-no-model',
        claim: 'deterministic',
        note: `给了模型许可，但这一轮选中的是「${label}」：不会发模型请求，后端就绪与否都不消耗额度`,
      };
    }
    if (!enabled || !ready) {
      return {
        safe: false,
        mode: 'stop',
        code: 'not-capable',
        note: `给了模型许可但本机还不具备（enabled=${enabled} ready=${ready}）：要么补配置（需要单独许可），要么按规则路径取证`,
      };
    }
    return {
      safe: true,
      mode: 'real',
      code: 'granted',
      claim: 'real-model',
      note: '本轮走真模型（本机 mode=' + (live.mode ?? '未知') + ' model=' + (live.model ?? '未知') + '）',
    };
  }
  if (selectedLocalModel) {
    return {
      safe: false,
      mode: 'stop',
      code: 'on-without-permission',
      note:
        '选中来源=local（本机模型），本轮未获模型许可：停止报告/追问类判据。' +
        '不为了凑绿去翻开关或注销既有登录态（那是改用户的数据）',
    };
  }
  if (selectedOpenAiModel) {
    return {
      safe: false,
      mode: 'stop',
      code: 'on-without-permission',
      note:
        `选中来源=${selId}（服务商 API），本轮未获模型许可：停止报告/追问类判据。` +
        '不为了凑绿去清掉用户已配置的服务商或 Key（那是改用户的数据）',
    };
  }
  if (enabled || ready) {
    return {
      safe: false,
      mode: 'stop',
      code: 'on-without-permission',
      note:
        `本机模型后端 enabled=${enabled} ready=${ready}，本轮未获模型许可：停止报告/追问类判据。` +
        '不为了凑绿去翻开关或注销既有登录态（那是改用户的数据）',
    };
  }
  return {
    safe: true,
    mode: 'rule-only',
    code: 'isolated',
    claim: 'deterministic',
    note: '本机 enabled=false 且未登录：这一轮只会走规则替身',
  };
}

/**
 * 报告出来之后再核一次：闸当时说什么 vs 报告执行体自己说什么（A1 的第三源）。
 *
 * 只认**报告自带的执行体**——不认闸的推断、也不认 prefs 的写法（prefs 键已随运行面退役删除）。
 *
 * 两条边界，缺一条就会造出假红或假绿：
 *   · 只认驱动里那份**具名标签**解析结果（`device-check` 的 `auditBranch`：'model' / 'rule' / ''），
 *     不在这里再造词表——执行体那一行的措辞权威在 `platform/Models.kt`，且规则支那句本身就写着
 *     「本地规则替身（无模型推理）」，认单字"模型"会假命中。
 *   · 🔴 批 CT-1-f：**去掉了「进程内豁免对账」那一档**。旧豁免的理由是
 *     "闸量的是引擎侧，而进程内可以用用户自备 Key 出模型报告，拿引擎侧断言比它必然假红"。
 *     闸换源之后量的就是本机通道 ⇒ 豁免的理由消失，**对账必须生效**。这是收紧，不是放宽。
 *
 * 三态：`agree` / `disagree` / `unreadable`；读不出**不许折成"一致"**（C-040）。
 *
 * @param {{gate?: {claim?: string}, branch?: string|null}} opts
 */
export function reconcileModelObservation({ gate, branch } = {}) {
  const claim = gate && typeof gate.claim === 'string' ? gate.claim : '';
  const b = typeof branch === 'string' ? branch.trim() : '';
  if (!claim || (b !== 'model' && b !== 'rule')) {
    return {
      state: 'unreadable',
      ok: true,
      note: '对账缺料（claim=' + (claim || '（无）') + ' · 支=' + (b || '读不出') + '）：这一格算没测到，既不报一致也不报矛盾',
    };
  }
  if (claim === 'real-model' && b === 'rule') {
    return {
      state: 'disagree',
      ok: false,
      note: '闸说本轮走真模型、报告执行体却落在规则支：至少有一源在说谎，这一轮的真模型凭据不成立',
    };
  }
  if (claim === 'deterministic' && b === 'model') {
    return {
      state: 'disagree',
      ok: false,
      note: '闸说这一轮不该出模型（claim=' + claim + '），报告执行体却落在模型支：本机实况与闸的读数不符',
    };
  }
  return { state: 'agree', ok: true, note: '两源对上（claim=' + claim + ' · 支=' + b + '）' };
}

/**
 * 收场回灌：本轮**后来**出现过"屏在变、树不变"时，把取自界面帧的那些红改按未跑入账（批 CT-1-pre · A2）。
 *
 * 为什么必须有这一道（现读根因，不是猜测）：
 *   · `captureFailed()` 是**粘滞**的（`staleTreeFrames > 0 || captureFocusForeign`），
 *     而 `staleTreeFrames` 只在 `treeFrozen()` 真的做完一次"两帧比对"时才自增；
 *   · `recordSeen()` / `recordGone()` 在**当下**取这个开关 ⇒ 第 ⑫ 段那几格被记成产品红的时候，
 *     冻结还没被检测到；等同轮后面累计出 36 帧，开关才真——红已经写进台账了。
 *   · 11-11 那一轮的 D-146 抓到的是同一个现场的两种记账，但它只**宣布**矛盾、不改判。
 *
 * 纯函数在这里，驱动只负责按它的结果动手 ⇒ 有牙这件事可以离线用固定输入证明，
 * 不需要接设备（C-023：判据的尺子要来自被验对象之外）。
 *
 * 三条边界，每条都对应一种会真实发生的错：
 *   1) **只折名册上的标题**（`frameTitles`：取自界面帧的那些）。协议/引擎侧/adb 读数的红
 *      跟树冻不冻无关，折它们就是替产品开脱（`foldRedByFocus` 同一个取舍）。
 *   2) **没有冻结证据就一条都不折**（`staleFrames<=0`）：这一挡防的是"把回灌写成万能豁免"。
 *   3) 折叠**不是赦免**：note 里必须带着"要在无冻结的那一轮复跑才能定产品红"，
 *      且条数与格号都要交出去由驱动点名（D5-T-090 / D5-T-242 那一族：不许用重试或改判把红洗掉）。
 *
 * @param {{reds?: Array<{name: string, ok: boolean}>, staleFrames?: number|null, frameTitles?: Iterable<string>}} arg
 * @returns {{toFold: string[], kept: string[], ok: boolean, note: string}}
 */
export function foldRedsByLateFreeze({ reds = [], staleFrames = 0, frameTitles = [] } = {}) {
  const titles = new Set(frameTitles);
  const frames = typeof staleFrames === 'number' ? staleFrames : 0;
  const toFold = []
  const kept = []
  for (const r of reds) {
    if (!r || r.ok !== false || typeof r.name !== 'string') continue
    if (frames > 0 && titles.has(r.name)) toFold.push(r.name)
    else kept.push(r.name)
  }
  if (!toFold.length) {
    return {
      toFold,
      kept,
      ok: true,
      note: frames > 0
        ? `冻结帧在场（${frames} 帧），但没有一条红来自界面帧 ⇒ 不折任何一条`
        : '本轮没有冻结帧证据 ⇒ 红全部留在产品侧，不开豁免',
    }
  }
  return {
    toFold,
    kept,
    ok: true,
    note:
      `本轮后来累计 ${frames} 帧"屏在变、树不变" ⇒ ${toFold.length} 条取自界面帧的红按未跑入账（原因：那一帧无法自证是活的）。` +
      `**降级不是赦免**：这些格要在没有冻结的那一轮复跑才能定产品红。仍算产品红的还有 ${kept.length} 条`,
  }
}

/**
 * 界面卡片按夹具身份唯一定位。
 *
 * `tapNode(xml, '交给智能体分析')` 取的是**第一颗匹配**——数据集列表里有多份时，
 * 点到的那张卡属于谁全看渲染顺序（D11 F01 的第 2 条静态路径）。这里要求候选
 * 必须带着夹具身份（编号或名称）且唯一命中；零命中/多命中都 refuse，
 * 让调用方 skipGroup 记账，而不是"先点一颗再说"。
 */
export function selectFixtureCard(candidates, { datasetId, name } = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const byId = datasetId
    ? list.filter((n) => [n?.desc, n?.text, n?.datasetId].some((v) => String(v ?? '') === datasetId))
    : [];
  const byName = name ? list.filter((n) => n?.text === name || String(n?.desc ?? '') === name) : [];
  const picked = byId.length ? byId : byName;
  if (!datasetId && !name) {
    return { ok: false, code: 'no-identity', note: '没给夹具身份：不许"点第一颗"（点到的可能不是这份数据）' };
  }
  if (picked.length === 0) {
    return { ok: false, code: 'absent', note: `界面上找不到夹具 ${datasetId || name}：这一轮的夹具没出现在屏上` };
  }
  if (picked.length > 1) {
    return {
      ok: false,
      code: 'ambiguous',
      note: `夹具 ${datasetId || name} 命中 ${picked.length} 颗，无法确定点哪颗（多命中时不猜，等滚动或收紧定位）`,
    };
  }
  return { ok: true, node: picked[0], code: 'unique', note: `按夹具身份唯一定位到 ${datasetId || name}` };
}

/**
 * 应用内状态（报告历史 / 列角色记忆 / Studio 会话）的可隔离性。
 *
 * 落盘位置实测：报告历史与列角色记忆在 SharedPreferences `datainsight.ui`
 * （键 report.history / role.memory，AppViewModel.kt:155-157,980-982），Studio 配置与会话
 * 在 files/studio/{config,session}.json（EngineLauncher.kt:54-55），数据集在 files/data/。
 * 删数据集**不会**动前两处，所以"清了数据集"不等于"回到新用户状态"。
 *
 * 为什么要显式判：报告历史自 2026-11-29 起**不设硬上限**（`ReportArchive.WarningThreshold=20`
 * 只提醒、不淘汰），本轮存报告不会再挤掉用户的历史条目；条数只写进读数，不再当"能不能产出"的闸（D-067）。
 * 仍要判的是**列角色记忆**：它是整键覆盖，备份不了就必须老实记"这一组未覆盖"，
 * 而不是"跑过了但没红"。
 */
export function stateSafety({ willArchive, historyCount, canRestoreAppState, touchesRoleMemory, hasStudioSession } = {}) {
  const notes = [];
  const covered = [];
  const notCovered = [];
  const count = Number(historyCount);
  const known = historyCount !== null && historyCount !== undefined && Number.isFinite(count);
  if (willArchive === true) {
    covered.push('报告归档写入');
    notes.push(known
      ? `报告历史 ${count} 条：不设硬上限，达到 20 份只提醒、不自动删除`
      : '报告历史条数读不出：归档不设硬上限，不自动淘汰旧条目');
  }
  if (touchesRoleMemory === true && canRestoreAppState !== true) {
    notCovered.push('列角色记忆写入（role.memory 会被本轮覆盖）');
  } else if (touchesRoleMemory === true) {
    covered.push('列角色记忆写入');
  }
  if (hasStudioSession === true) {
    notes.push('存在用户 Studio 会话：本轮不得注销、不得改写 files/studio/session.json');
    covered.push('登录态未被破坏（保持原样）');
  }
  return {
    covered,
    notCovered,
    canRunArtifactProducingChecks: notCovered.length === 0,
    note: notes.join('；') || '无需隔离的状态在阈值内',
  };
}

/**
 * 把「交给智能体分析」按**卡片归属**绑到指定夹具上。
 *
 * 为什么不是 selectFixtureCard：那颗按钮本身不带数据集身份（DatasetsScreen.kt:353-356
 * 只有 Icon(contentDescription=null) + Text("交给智能体分析")），一屏几张卡就有几颗同名按钮。
 * `tapNode(xml, '交给智能体分析')` 取第一颗，点到的那张卡属于谁**取决于渲染顺序**——
 * 于是"我验的是我导入的那份数据"其实没被验过（D11 F01 第 2 条静态路径）。
 *
 * 这里用卡面上的**数据集名**节点切出纵向区间：名节点 y 到下一张名节点 y 之间的那颗按钮
 * 才算这张卡的。零命中/多命中都 refuse（宁可判据未跑，也不点一颗说不清归属的按钮）。
 */
export function bindCardButton({ titleNodes, buttonNodes, fixtureTitle } = {}) {
  const all = (Array.isArray(titleNodes) ? titleNodes : [])
    .map((n) => ({ label: n?.text || n?.desc || '', y: Number(n?.y) }))
    .filter((n) => n.label && Number.isFinite(n.y))
    .sort((a, b) => a.y - b.y);
  const mine = all.filter((n) => n.label === fixtureTitle);
  if (mine.length === 0) {
    return { ok: false, code: 'fixture-absent', note: `屏上没有标题为「${fixtureTitle}」的数据集卡：这份夹具不在视野里（滚动过界，或它没导入成功）` };
  }
  if (mine.length > 1) {
    return { ok: false, code: 'fixture-ambiguous', note: `标题「${fixtureTitle}」出现 ${mine.length} 次，切不出唯一的卡：不猜是哪一份` };
  }
  const buttons = (Array.isArray(buttonNodes) ? buttonNodes : []).filter((n) => Number.isFinite(Number(n?.y)));
  const top = mine[0].y;
  /* 上边界 = 下一张卡的标题（屏上所有卡标题里比它大的最小 y）。Compose 的 LazyColumn
   * 整项渲染，半张卡在屏上时它的标题节点也在，所以这个边界是可信的。 */
  const below = all.filter((n) => n.y > top).map((n) => n.y).sort((a, b) => a - b)[0];
  const inside = Number.isFinite(below)
    ? buttons.filter((n) => n.y > top && n.y < below)
    // 夹具是屏上最后一张卡（下面没有别的标题）：认**标题下方最近的那颗**按钮。
    // 不设像素上限——520dpi 下一张数据卡从标题到主按钮的距离随体量行数变，
    // 写死一个上限会把正常的一格判成"按钮不在这格里"（假红）。
    : buttons.filter((n) => n.y > top).sort((a, b) => a.y - b.y).slice(0, 1);
  if (inside.length === 0) {
    return { ok: false, code: 'button-absent', note: `夹具「${fixtureTitle}」的卡找到了（标题 y=${top}），但它那一格里没有「交给智能体分析」（按钮在屏外，或卡片被下一张顶出了区间）` };
  }
  if (inside.length > 1) {
    return { ok: false, code: 'button-ambiguous', note: `夹具「${fixtureTitle}」一格里有 ${inside.length} 颗主按钮（y=${inside.map((n) => n.y).join('、')}，下一张卡标题 y=${below ?? '无'}）：区间切错，不点` };
  }
  return { ok: true, node: inside[0], code: 'bound', note: `按卡归属绑定：标题 y=${top} → 按钮 y=${inside[0].y}（区间上界 ${below ?? '屏底，取最近一颗'}）` };
}

/**
 * SharedPreferences 原文 → 报告历史条数。
 *
 * 为什么要数这个数：条数要写进轮次读数，并且在 D-067（2026-11-29）之前它是产出闸
 * ——当时 `ReportArchive.remember` 是 `(新的 + 旧的).take(20)`，库里 20 份时本轮存一条
 * 会把用户的一份真实历史永久挤出去。现在历史不设硬上限（20 份只提醒），这一读只作读数；
 * 保留解析是因为"历史读不回"仍是诊断信息（坏形/没写过/键缺席三档要分开说）。
 *
 * 落盘形状（TextCodec + FastXmlSerializer）：记录之间用真实换行分隔，Android 写 XML 时
 * 把真实换行转义成 `&#10;`（不转义就会被 XML 解析器的换行归一化吃掉）；而**正文里的**换行
 * 早已被 TextCodec 转成两字的 `\n`，不会冒充记录分隔符。所以 `&#10;` 的个数就是"行数 − 1"，
 * 减去表头 DIH1 就是条数。两种转义写法（`&#10;` / `&#xA;`）都认；一个都认不出的形状
 * 一律报"数不出来"，不猜一个 0 糊上去。
 */
export function parseHistoryCount(prefsXml) {
  const text = typeof prefsXml === 'string' ? prefsXml : '';
  if (!text.trim()) return { known: false, count: null, note: '读不到 UI 状态文件（可能首启还没写过）：条数未知' };
  const m = /<string name="report\.history">([\s\S]*?)<\/string>/.exec(text);
  if (!m) return { known: true, count: 0, note: '没有 report.history 这个键：本机一份报告都没存过' };
  const raw = m[1];
  const breaks = (raw.match(/&#10;|&#xA;/gi) ?? []).length;
  const literalNewlines = (raw.match(/\n/g) ?? []).length;
  if (literalNewlines > 0 && breaks === 0) {
    return { known: false, count: null, note: `换行没走 \`&#10;\` 转义（出现 ${literalNewlines} 个裸换行）：落盘形状和预期不符，不猜条数` };
  }
  const lines = raw.split(/&#10;|&#xA;/gi).filter((l) => l.length > 0);
  const records = Math.max(0, lines.length - 1); // 首行是 DIH1 表头
  if (lines.length === 0 || lines[0] !== 'DIH1') {
    return { known: false, count: null, note: `首行不是 DIH1（拿到 ${brief(lines[0] ?? '', 20) || '空'}）：这份历史读不出口径，按未知处理` };
  }
  return { known: true, count: records, note: `报告历史 ${records} 条（不设上限；20 份起只提醒）` };
}

/** XML 元素文本里会出现的实体；先解数字实体，最后解 &amp;，避免二次解码。 */
function decodeXmlText(value) {
  return String(value ?? '')
    .replace(/&#(x?[0-9a-f]+);/gi, (_, code) => {
      const n = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** TextCodec 字段转义的逆变换；只解这四种，其他反斜杠原样留下。 */
function unescapeArchiveField(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\' && i + 1 < value.length) {
      const c = value[++i];
      out += c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c === '\\' ? '\\' : c;
    } else {
      out += value[i];
    }
  }
  return out;
}

/** SharedPreferences 原文 → 最新一份归档（DIH1/DIH2）。读不出/坏形一律 known:false，不拿旧条目顶替。 */
export function parseLatestArchivedReport(prefsXml) {
  const text = typeof prefsXml === 'string' ? prefsXml : '';
  if (!text.trim()) return { known: false, note: '读不到 UI 状态文件' };
  const m = /<string name="report\.history">([\s\S]*?)<\/string>/.exec(text);
  if (!m) return { known: false, note: '没有 report.history 这个键' };
  const lines = decodeXmlText(m[1]).split('\n').filter((line) => line.length > 0);
  if (lines.length < 2 || (lines[0] !== 'DIH1' && lines[0] !== 'DIH2')) {
    return { known: false, note: `归档形状读不出（行数 ${lines.length}，表头 ${brief(lines[0] ?? '', 20) || '空'}）` };
  }
  const fields = lines[1].split('\t').map(unescapeArchiveField);
  if (fields.length < 5 || !fields[0]) {
    return { known: false, note: `最新归档字段不足（${fields.length} 列）` };
  }
  return {
    known: true,
    id: fields[0],
    savedAt: fields[1],
    title: fields[2],
    subtitle: fields[3],
    markdown: fields[4],
    auxiliary: fields[5] ?? '',
    markdownChars: fields[4].length,
    auxiliaryChars: (fields[5] ?? '').length,
    note: `最新归档 ${fields[2] || fields[0]}（正文 ${fields[4].length} 字，辅助 ${(fields[5] ?? '').length} 字）`,
  };
}

/** 分文件归档（files/reports/<hash>.json，schema `dih-file/1`，S-1 起）→ 同一份归档形状。
 * 读不出/坏形一律 known:false，不拿旧条目顶替；正文纯净度判据直接吃这里的 markdown。 */
export function parseArchivedReportJson(jsonText) {
  const text = typeof jsonText === 'string' ? jsonText : '';
  if (!text.trim()) return { known: false, note: '归档文件读不出（空内容）' };
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return { known: false, note: `归档文件读不出：不是合法 JSON（${brief(String(e && e.message ? e.message : e), 40)}）` };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { known: false, note: '归档文件形状读不出（顶层不是对象）' };
  }
  const schema = typeof doc.schema === 'string' ? doc.schema : '';
  const id = typeof doc.id === 'string' ? doc.id : '';
  if (schema !== 'dih-file/1' || !id) {
    return { known: false, note: `归档形状读不出（schema=${shortField(schema)} id=${id ? '有' : '空'}）` };
  }
  const markdown = typeof doc.markdown === 'string' ? doc.markdown : '';
  const auxiliary = typeof doc.auxiliary === 'string' ? doc.auxiliary : '';
  const title = typeof doc.title === 'string' ? doc.title : '';
  return {
    known: true,
    id,
    savedAt: doc.savedAt ?? 0,
    title,
    subtitle: typeof doc.subtitle === 'string' ? doc.subtitle : '',
    markdown,
    auxiliary,
    markdownChars: markdown.length,
    auxiliaryChars: auxiliary.length,
    note: `最新归档 ${title || id}（正文 ${markdown.length} 字，辅助 ${auxiliary.length} 字）`,
  };
}

function shortField(value) {
  return brief(String(value ?? '') || '空', 20);
}

/** 最新归档的正文纯净度：强过程性续写标记在场就是产品红；读不出是未跑，不是通过。 */
export function judgeArchivedReportPurity(report) {
  if (!report || report.known !== true) {
    return { ok: false, state: 'invalid', cause: 'no-basis', note: report?.note || '最新归档没读到' };
  }
  const markdown = typeof report.markdown === 'string' ? report.markdown : '';
  if (!markdown.trim()) return { ok: false, state: 'failed', note: '最新归档正文为空' };
  const reasoning = /用户可能(?:在此处)?被截断|需要从.{0,80}(?:断点|之后继续)|根据(?:之前的对话|用户提供的原始数据)|用户(?:可能没有完全输入|给出的当前报告)|当前报告的最后一段|直接接着最后一个字后写|不需要重复已有的内容|不加.续|需要确保(?:新增内容|整个报告|所有数字)|需要检查是否有遗漏|用户希望保持专业严谨|looking at the sample data|need to check if|potential issues could be|another point is|all right\.|the current report has|i should focus|wait,? no/i;
  const hit = reasoning.exec(markdown);
  return hit
    ? { ok: false, state: 'failed', note: `正文仍含过程性续写标记「${brief(hit[0], 42)}」` }
    : { ok: true, state: 'passed', note: `正文 ${markdown.length} 字，未检出过程性续写标记；辅助信息 ${report.auxiliaryChars ?? 0} 字单独保留` };
}

/** 从原文帧取一段可回读的正文：标题、列表与普通段落都适用，不要求报告一定有 Markdown 标题。 */
export function markdownPreviewSnippet(rawTexts) {
  const texts = Array.isArray(rawTexts) ? rawTexts.map(String).filter(Boolean) : [];
  const body = texts.reduce((longest, text) => text.length > longest.length ? text : longest, '');
  const line = body.split(/\r?\n/)
    .map((text) => text.trim()
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/^>\s+/, '')
      .replace(/\*\*/g, '')
      .replace(/`/g, '')
      .trim())
    .find((text) => text.length >= 12) ?? '';
  return line;
}

/** 预览identity：原文开关真开过，且阅读版回到同一段正文；任何一侧读不到都不算通过。 */
export function judgeMarkdownPreview({ rawModeOpened = false, rawSnippet = '', readingTexts = [] } = {}) {
  if (!rawModeOpened) return { ok: false, state: 'no-basis', note: '原文开关没点到，没有可核对的原文帧' };
  if (!rawSnippet) return { ok: false, state: 'no-basis', note: '原文帧没取到可比正文' };
  const texts = Array.isArray(readingTexts) ? readingTexts.map(String).filter(Boolean) : [];
  if (!texts.length) return { ok: false, state: 'no-basis', note: '阅读版帧没读到正文' };
  const readingHasSnippet = texts.some((text) => text.includes(rawSnippet));
  const readingHasMarkdown = texts.some((text) => /(^|\n)#{1,6}\s+|(^|\n)[-*+]\s+|(^|\n)\d+\.\s+/.test(text));
  const ok = readingHasSnippet && !readingHasMarkdown;
  return {
    ok,
    state: ok ? 'agree' : 'disagree',
    note: ok
      ? `原文片段「${brief(rawSnippet, 60)}」在阅读版回到同一段正文，且阅读版不带 Markdown 标记`
      : `原文片段「${brief(rawSnippet, 60)}」在阅读版${readingHasSnippet ? '在场但仍带 Markdown 标记' : '没回到同一段正文'}`,
  };
}

/**
 * 解析"这一轮用哪一枚模型"的选中项（prefs `access.selected`）。
 *
 * 为什么模型闸要读它：应用按**用户选中的那一枚**跑，默认档是规则替身
 * （键缺席或空串都落回它）。后端就绪只说明"可以用"，不说明"这一轮会用它"——
 * 2026-11-15 真机轮就是这一形：Studio 就绪 + 给了模型许可，但选中项是默认档，
 * 报告执行体如实写「规则替身（无模型）」，而闸按能力记成了真模型 ⇒ 对账停手。
 *
 * 三态（不猜）：
 *   · known:true + id:null ⇒ 键缺席/空串 = 应用默认档（规则替身）
 *   · known:true + id:'…'  ⇒ 选中项原样返回，来源归类交给调用方
 *   · known:false          ⇒ prefs 读不到：调用方退回按能力判定，并在结论里说出来
 */
export function parseSelectedAccess(xml = '', fileSelected = null) {
  /* 2026-12-02 真机轮：应用把 access.selected 落在 FilePrefsStore（files/agent/prefs），
   * SharedPreferences 不再有该键；FilePrefsStore 有值就以它为准，读不出（null）才回退旧 XML。 */
  const fileId = typeof fileSelected === 'string' ? fileSelected.trim() : '';
  if (fileId) return { known: true, id: fileId, note: `选中来源=${fileId}（files/agent/prefs）` };
  const text = typeof xml === 'string' ? xml : '';
  if (!text) return { known: false, id: null, note: 'prefs 没读到：选中来源未知' };
  const m = /<string name="access\.selected">([^<]*)<\/string>/.exec(text);
  if (!m) return { known: true, id: null, note: '没有 access.selected 这个键：应用默认档 = 规则替身（不打模型）' };
  const id = m[1].trim();
  if (!id) return { known: true, id: null, note: 'access.selected 是空串：应用按默认档（规则替身）处理' };
  return { known: true, id, note: `选中来源=${id}` };
}

/**
 * 备份/还原 UI 状态的可行性判断（纯逻辑，路径拼装留给调用方）。
 *
 * 要求两侧都自证：备份文件字节数与原文件一致才算备份成功；只"命令返回 0"不算。
 */
export function verifyBackup({ originalBytes, backupBytes, restoredBytes } = {}) {
  const o = Number(originalBytes);
  const b = Number(backupBytes);
  if (!Number.isFinite(o) || o <= 0) return { ok: false, stage: 'none', note: '原文件读不到字节数（可能是还没有这份状态）：谈不上备份' };
  if (!Number.isFinite(b) || b !== o) return { ok: false, stage: 'backup', note: `备份字节 ${b} ≠ 原始 ${o}：备份不可信，别往下写` };
  if (restoredBytes !== undefined && Number(restoredBytes) !== o) {
    return { ok: false, stage: 'restore', note: `还原后字节 ${restoredBytes} ≠ 原始 ${o}：状态没回到原样` };
  }
  return { ok: true, stage: restoredBytes === undefined ? 'backup' : 'restored', note: `${o} 字节对得上` };
}

/**
 * 清场（删数据集）的三项证据（EX-11 第 4 步：协议 / 归属 / 复查各自成像）。
 *
 * 原来只有 `回归前清空数据集（空态是新用户起点）` 一条，它拿 `verifyRemoval` 的总结论
 * 说话——那条判据把三件不同的事捆在一起，于是三种错都能互相顶包：
 *   ① 协议：`confirm` 这个声明闸门到底拦不拦。不带确认标记的那一次**没做过**，
 *      就等于"删除是否受协议保护"从没被观察过；
 *   ② 归属：删掉的编号是否都属于本轮。全量清场（专用机 + 三重许可）与"只删本轮造的"
 *      是两个不同的许可来源，混在一条里就说不清这次绿靠的是哪一条；
 *   ③ 复查：删后重读并逐枚比对——`计数相等` 能同时掩盖误删与漏删（verifyRemoval 已拆）。
 * 这里把三项各给一个 state：passed / failed / invalid（**没观察到**不等于通过）。
 * invalid 有三个来路，都不许折成 failed 或 passed：对照调用没做过、做了但引擎没给出
 * 明确的接受/拒绝（连接层失败、返回体形状不对），以及拒完那份清单没重读成功。
 * 第三种尤其容易被顺手写成 failed——"拒是拒了，可它到底动没动手"这一刻就是不知道。
 *
 * 纯函数：`probe` 由调用方在设备上实测后交进来；本函数只按形状下结论。
 */
export function judgeCleanupScope({ plan, beforeIds, accepted, probe, verdict } = {}) {
  const items = [];
  const mode = plan?.mode ?? 'unknown';
  const ids = Array.isArray(plan?.ids) ? plan.ids : [];
  const took = Array.isArray(accepted) ? accepted : [];
  /* 没有许可 = 这一场什么都没清。三项证据一律 invalid：
   * 把"什么都没动"折成"归属成立"是 trivially true，不是被验的那件事——
   * 这一轮真实的情况是"清场没发生，所以协议/归属/复查都无处可取"。 */
  if (mode === 'refused') {
    const why = `没有清场许可（${brief(String(plan?.why ?? ''), 60) || '原因未点名'}）：这一场什么都没删，协议、归属、复查都无处可取`;
    return {
      items: ['protocol', 'ownership', 'recheck'].map((key) => ({ key, ok: false, state: 'invalid', cause: 'no-permission', note: why })),
      failed: [],
      invalid: ['protocol', 'ownership', 'recheck'],
      ok: false,
      code: 'unproven',
      note: why,
    };
  }
  /* ① 确认闸：不按下确认的那一次必须一份不少（批 CT-1-f 第六片：对象从引擎那条接口的 confirm 位换成本机界面确认闸，档位与三态一字未改）。 */
  if (ids.length === 0) {
    items.push({ key: 'protocol', ok: false, state: 'invalid', cause: 'not-run', note: '本轮没有可试删的编号（空库或无需清场）：确认闸这次没处在被观察的状态' });
  } else if (!probe || probe.attempted !== true) {
    items.push({ key: 'protocol', ok: false, state: 'invalid', cause: 'not-run', note: '没走"不按下确认"的那次对照：删除到底受不受确认闸约束，本轮没有证据' });
  } else if (probe.rejected !== true && probe.rejected !== false) {
    items.push({ key: 'protocol', ok: false, state: 'invalid', cause: 'no-basis', note: `对照调用既没明确接受也没明确拒绝（${brief(String(probe.reason ?? ''), 48) || '没有可读的应答'}）：确认闸受不受约束这一轮没观察到` });
  } else if (probe.rejected === false) {
    items.push({ key: 'protocol', ok: false, state: 'failed', note: `没按下确认却少了一份（${brief(String(probe.reason ?? ''), 48) || '没有可读的确认句'}）：那道点名代价的确认闸没拦住删除` });
  } else if (probe.inventoryUnchanged === undefined) {
    items.push({ key: 'protocol', ok: false, state: 'invalid', cause: 'no-basis', note: '拒是拒了，可拒完那份清单没重读成功：它到底动没动手没处确认' });
  } else if (probe.inventoryUnchanged !== true) {
    items.push({ key: 'protocol', ok: false, state: 'failed', note: '对照调用报的是拒绝，可重读清单却少了一份：拒绝与不动作没同时成立' });
  } else {
    items.push({ key: 'protocol', ok: true, state: 'passed', note: `不按下确认时一份没少（现场 ${brief(String(probe.reason ?? ''), 40) || '未点名'}）` });
  }
  /* ② 归属：删掉的每一枚都必须落在"本轮造的"那一侧；许可路径另说。 */
  if (mode === 'wipe') {
    const permission = plan?.permissionSource === 'real-allowance'
      ? '真机外部许可（在表 / 型号自证 / 未过期 / 范围 / 备份齐）'
      : '三重许可（专用登记 + qemu 自证 + --allow-wipe）';
    items.push({ key: 'ownership', ok: true, state: 'passed', note: `全量清场 ${took.length} 份：靠的是${permission}，不是集合差` });
  } else if (!Array.isArray(beforeIds)) {
    items.push({ key: 'ownership', ok: false, state: 'invalid', cause: 'no-basis', note: '没有导入前的清单快照：说不出哪几份是本轮造的，归属无从谈起' });
  } else {
    const crossed = took.filter((id) => beforeIds.includes(id));
    if (crossed.length) {
      items.push({ key: 'ownership', ok: false, state: 'failed', note: `删掉了导入前就存在的编号：${crossed.join('、')}（归属越界）` });
    } else if (mode === 'noop') {
      items.push({ key: 'ownership', ok: true, state: 'passed', note: '一份没删（本来就是空库）：归属自然成立' });
    } else {
      items.push({ key: 'ownership', ok: true, state: 'passed', note: `删掉的 ${took.length} 枚都在导入前快照之外（本轮造的才动）` });
    }
  }
  /* ③ 复查：删后必须重读到清单并逐枚对上；读不到 = 无法确认，不等于没删干净。 */
  if (!verdict || verdict.verified !== true) {
    items.push({ key: 'recheck', ok: false, state: 'invalid', cause: 'no-basis', note: `删后没能重读清单（${verdict?.note ?? '无应答'}）：这是"无法确认"` });
  } else if (verdict.ok !== true) {
    items.push({ key: 'recheck', ok: false, state: 'failed', note: `删后逐枚比对不通过：${summarizeRemovalVerdict(verdict)}` });
  } else {
    items.push({ key: 'recheck', ok: true, state: 'passed', note: `删后重读并逐枚比对：${summarizeRemovalVerdict(verdict)}` });
  }
  const failed = items.filter((i) => i.state === 'failed').map((i) => i.key);
  const invalid = items.filter((i) => i.state === 'invalid').map((i) => i.key);
  return {
    items,
    failed,
    invalid,
    ok: items.every((i) => i.ok),
    code: items.every((i) => i.ok) ? 'cleaned' : failed.length ? 'failed' : 'unproven',
    note: items.filter((i) => !i.ok).map((i) => i.note).join('；') || '协议拦住无确认的删除、只动本轮造的、删后逐枚复查都对上',
  };
}

/**
 * 界面节点「在不在屏上」的三态裁决（D12 · EX-11 第 6 步）。
 *
 * 这条口径此前只有两态：**没在树里找到 = 红**。但真机实测过另一种成因（D5-T-075）：
 * 页面还在滚，`uiautomator` 却连着交出逐字相同的一份旧树——那时"没采到"是**采集失效**，
 * 不是界面上没有。混成一盏红等于把工具的岔子写成产品缺陷；反过来把它放行又等于
 * 给真缺陷开门。所以分三态：
 *   · `passed` —— 节点在树里；
 *   · `failed` —— 采得到树（本轮没出现过冻结帧）而节点确实不在，这才是产品侧的红；
 *   · `invalid` —— 本轮采集失效 ⇒ 这一条没观察到，按未覆盖进汇总，两边都不算。
 *
 * 通过条件与改前**逐字相同**：`found` 就是原来那个判据表达式，这里只多分出了"没采到"那一支。
 */
export function judgePresence({ found = false, captureFailed = false, note = '', staleNote = '' } = {}) {
  if (found) return { fromFrame: true, ok: true, state: 'passed', note };
  if (captureFailed) {
    return { fromFrame: true,
      ok: false,
      state: 'invalid',
      note: staleNote || '这一帧没采到（本轮出现过"屏在变、树不变"），不等于界面上没有',
      // 来历标出来给汇总用（批 AL）：invalid 有两种——"这一轮采不到"与"根本没有可判的对象"，
      // 前者是采集的事、后者是本轮走没走到那一步的事。放在 `note` 之后加，不动既有文案。
      cause: 'capture',
    };
  }
  return { fromFrame: true, ok: false, state: 'failed', note };
}

/**
 * 长卡片的多帧覆盖（D12 · EX-11 第 6 步）：一帧装不下的清单，逐帧各看一眼，覆盖按**并集**算。
 *
 * 两条口径写死在这里，不给"顺手拼一下"留缝：
 *   ① 覆盖只看"这个词在哪一帧露过面"（文本包含），**不看坐标**——两帧的 y 拼起来不是
 *      同一个屏幕上的关系（D5-T-061：同一段代码真机要两帧才装得下、模拟器一帧就装得下，
 *      拿不同帧的几何下结论就是猜）；
 *   ② 缺项分两种成因：本轮采集失效 ⇒ `invalid`（没采到 ≠ 没写）；采得到 ⇒ `failed`
 *      （这张卡真的没说全）。
 */
export function coverList({ required = [], observed = [], captureFailed = false, frames = 0 } = {}) {
  const need = [...new Set(required)];
  const seen = new Set(observed);
  const missing = need.filter((t) => !seen.has(t));
  const cover = `${need.length - missing.length}/${need.length}`;
  if (missing.length === 0) {
    return { fromFrame: true, ok: true, state: 'passed', missing, note: `逐项在各帧里都露过面（覆盖 ${cover} · 共扫 ${frames} 帧）` };
  }
  if (captureFailed) {
    return { fromFrame: true,
      ok: false,
      state: 'invalid',
      missing,
      note: `覆盖 ${cover}，还缺 ${missing.join('、')}；但本轮出现过"屏在变、树不变"——采不到不等于没写（D5-T-075）`,
      cause: 'capture', // 批 AL：汇总要按来历分档，见 judgePresence 里那条注释
    };
  }
  return { fromFrame: true, ok: false, state: 'failed', missing, note: `覆盖 ${cover}，扫遍 ${frames} 帧仍缺 ${missing.join('、')}` };
}

/**
 * 同帧相对 y 的唯一合法入口（D12 · EX-11 第 6 步）。
 *
 * "A 在 B 上方"只有**两侧取自同一帧**时才是屏幕上真实的关系：帧与帧之间页面滚过，
 * 上一帧的 y=800 和下一帧的 y=200 说的是两个位置。节点身上的 `frame` 是采帧时打上的
 * 来源号（`0` = 来源不明，例如把两帧字符串拼起来再解析出来的节点）。来源不明、
 * 或两侧不同帧 ⇒ `comparable: false`——调用方必须退回"不按几何定位"，而不是猜一个。
 */
export function sameFramePair(a, b) {
  if (!a || !b) return { comparable: false, above: null, why: '缺一侧节点，无从比序' };
  if (!a.frame || !b.frame) {
    return { comparable: false, above: null, why: `节点没有帧来源标记（${a.frame ?? 0} / ${b.frame ?? 0}）：来源不明就不拼几何` };
  }
  if (a.frame !== b.frame) {
    return { comparable: false, above: null, why: `两侧来自不同帧（${a.frame} / ${b.frame}）：不同帧的坐标不拼几何` };
  }
  return { comparable: true, above: a.y < b.y, frame: a.frame, why: '同一帧，可比' };
}

/**
 * APK 构建来源的四态 → 本轮怎么处置（D12 EX-12 第 6 步）。
 *
 * 单独放这儿而不是写在 device-check 的 `if` 链里：处置表就是"哪一态算产品缺陷、哪一态算没验到、
 * 哪一态要把本轮作废"。写在脚本里，它只能上真机赌一次；写成纯函数，离线闸门能拿四态各喂一遍，
 * 证明**只有该红的那一态红**（D3-D-045：尺子站在被验对象之外）。
 *
 * 三个去向互斥且必须覆盖全部四态（`judged || skipped` 之外不许有第三态悄悄溜走）：
 *   `current`        判、绿、继续跑
 *   `stale`          判、红、**停**——有正面证据说明它不是当前产物，跑它得到的结论与当前代码无关
 *   `unknown-source` 不判、按**未跑**入账——旧包没有证据可配，但"我们手上没证据"不是产品缺陷；
 *                      关键在于它**不进通过**，也不许因为"跳过了 mtime 核对"被当成当前源码产物
 *   `unverifiable`   不判、按未跑入账——树侧缺件（必需文件不在场等）是我们判不了，不是包的问题
 *
 * **批 CU（2026-11-15）摘掉了 `wrong-abi` 那一行**：它原来挡的是"arm64 的包拿去跑模拟器轮"，
 * 而那个区分唯一的载体是 assets 里的 node.zip。node.zip 退役后一枚 APK 同时带两份原生库
 * （现读交付包 lib/arm64-v8a 与 lib/x86_64 各 3 件），"包的 ABI"不再有指称 ⇒ 留着这一态就是
 * 标签对标签的恒真尺子。取代者：`audit-apk.reconcileNativeAbis`（包内 lib/ 集合 == abiFilters 声明）。
 * 设备那一侧「这台机器跑不跑得动」仍由 device-check 的 abilist 前置守卫承担，那一格量的是设备。
 *
 * 认不出的态 ⇒ `unknown:true` 且既不判也不跳：宁可让调用方看见"这一态没人管"，
 * 也不要它被默认成"那就当没事发生"——默认放行正是这一批卡一直在堵的形状。
 */
export function sourceDisposition(state) {
  const judged = state === 'current' || state === 'stale';
  const skipped = state === 'unknown-source' || state === 'unverifiable';
  return {
    judged,
    skipped,
    ok: state === 'current',
    stop: state === 'stale',
    unknown: !judged && !skipped,
    why: judged || skipped ? '' : `没见过的来源态「${String(state)}」，处置表里没有它这一行`,
  };
}

/**
 * 具名真机名单的**解析**（批 BP 的通道配置面）：精确序列号优先，其次允许「地址前缀格」。
 *
 * 为什么要前缀这一档（2026-11-06，用户选定「手机自己上 tailnet」那条路之后）：无线调试给出的
 * 序列号是 `<地址>:<端口>`，而**端口每次重开无线调试都会换一个**——它是一次会话的产物，不是设备身份。
 * 地址（tailnet 节点 IP）才是身份，`realDeviceAdmission` 再按「设备自证型号」确认一次，
 * 所以放宽的只有端口，没有放宽任何一格身份判据。
 * 写法约束：前缀格必须**以 `:` 结尾**（如 `'100.120.205.126:'`）——key 自带的那个冒号就是边界，
 * 于是 `100.120.205.1266:1` 这种碰巧同前缀的地址不会被放进来。
 *
 * @param {{devices?: Record<string, unknown>, serial?: string}} [opt]
 * @returns {null | {key: string, listed: unknown, via: 'exact'|'prefix'}}
 */
export function resolveListedDevice({ devices = {}, serial = '' } = {}) {
  const s = String(serial ?? '')
  if (!s) return null
  if (Object.prototype.hasOwnProperty.call(devices, s)) return { key: s, listed: devices[s], via: 'exact' }
  for (const [key, listed] of Object.entries(devices)) {
    if (key.endsWith(':') && s.startsWith(key)) return { key, listed, via: 'prefix' }
  }
  return null
}

/**
 * 真机具名白名单的**准入**判定（EX-15 开工前的加固，2026-11-01）。
 *
 * 为什么只认序列号不够：名单里那格 `YOUR_DEVICE_HOST:5555` 是**网络地址，不是设备身份**——
 * 任何一台此刻占着这个 IP 的机器都能过这道闸，而"换机器先问过用户"这条规矩的落地凭据
 * 就是这张表。所以每一格必须同时写"期望型号"，并由**设备自己**（`ro.product.model`）自证对上；
 * 序列号换了通道（同一台物理机走 USB）也照样要一格具名条目 + 同一型号，才谈得上"同一台机器"。
 *
 * 四种不通过各有各的说法，**不许互相冒充**：
 *   `unlisted`        名单里没这一格 ⇒ 换机器，去问用户；
 *   `model-unpinned`  名单这一格没写期望型号 ⇒ 表自己漏了一格，只认序列号等于不认身份；
 *   `model-unreadable` 设备自证读不到 ⇒ **读不到就当不在场**，不猜它是那台（与 `parseInventory`
 *                     的"读不到 ≠ 空清单"同一条尺子）；
 *   `model-mismatch`  自证与期望不符 ⇒ 这是另一台机器，哪怕序列号在名单里。
 *
 * @param {{serial?: string, listed?: {note?: string, model?: string} | null, attestedModel?: string}} p
 * @returns {{proceed: boolean, code: string, note: string}}
 */
export function realDeviceAdmission({ serial = '', listed = null, attestedModel } = {}) {
  if (!listed || typeof listed !== 'object') {
    return { proceed: false, code: 'unlisted', note: `序列号「${serial || '（空）'}」不在具名真机名单里：换机器要先问过用户` };
  }
  const want = typeof listed.model === 'string' ? listed.model.trim() : '';
  if (!want) {
    return { proceed: false, code: 'model-unpinned', note: `名单里「${serial}」这一格没写期望型号：只认序列号等于不认身份` };
  }
  const got = typeof attestedModel === 'string' ? attestedModel.trim() : '';
  if (!got) {
    return { proceed: false, code: 'model-unreadable', note: `设备自证型号读不到（名单期望 ${want}）：读不到就当不在场，不猜` };
  }
  if (got !== want) {
    return { proceed: false, code: 'model-mismatch', note: `名单写 ${want}，设备自证 ${got} ⇒ 这是另一台机器，序列号在名单里也不算` };
  }
  return { proceed: true, code: 'granted', note: `${serial} 与名单型号一致（${want}）` };
}

/**
 * 「自证接入」那一屏回执的判定（批 M-6 第三段立，2026-11-01 真机第一轮之后重写）。
 *
 * 第一版把"不许出现结论词"写成了无条件的事，那是**对模拟器那一形状过拟合**：模拟器上两条
 * 通道都没开 ⇒ 引擎选规则替身 ⇒ 一个候选都不试 ⇒ 那时"通了 / 没过"确实是界面把"没试"改写成了
 * 结论。而真机第一轮（Studio 在位、逐候选真试了、三次调用全 `model_unavailable`）里，
 * 「没过：…」是**唯一诚实的说法**，无条件禁它就把一条正确的读数判成红。
 *
 * 所以禁结论词这件事**只在"没有模型通道在位"时成立**，而那个前提由通道那一格的实况句独立给出
 * （`ruleChannel`）——不许反过来用"有没有结论词"去推"有没有试"，那样这条判据就是循环的。
 *
 * 另一条无条件成立的是**三档齐全**：候选行 + 落选行必须凑够 `roles` 行。静默少一档
 * （某一档既没试、也没说为什么没试）正是这一层要防的东西。档数的权威在引擎 `MODEL_ROLES`，
 * 那里由第十七道门禁钉；这一格用参数默认值，改档数时红的是"两边不一致"。
 *
 * @param {{labels?: number, ruleChannel?: boolean,
 *          skippedRows?: number, verdictRows?: number, roles?: number}} seen
 * @returns {{ok: boolean, rows: number, why: string}}
 */
export function judgeVerifyReceipt({ labels = 0, ruleChannel = false,
  skippedRows = 0, verdictRows = 0, roles = 3 } = {}) {
  const rows = skippedRows + verdictRows;
  const bad = [];
  if (labels < 2) bad.push('回执两行没齐（通道 / 目录）');
  if (rows < roles) bad.push(`三档只摊开 ${rows} 行（候选 + 落选）：静默少一档就是这一层要防的`);
  if (ruleChannel && verdictRows > 0) {
    bad.push('没有模型通道在位却出现结论词：界面把"没试"改写成了结论');
  }
  return { ok: bad.length === 0, rows, why: bad.join('；') };
}

/* ============================================================================
 * 批 X · 真机上的全量清场（D7-T-REALWIPE-1）
 *
 * 起因：用户 2026-11-02 说「这一轮允许在真机上清库」，脚本按设计拒了——`--allow-wipe`
 * 绑在登记的专用 AVD 上，`preflight` 对真机那一支写死「真机是台活设备」。拒得对，
 * 但"对"不等于"有"：空态那组判据因此永远拿不到读数，而用户要的正是那一格。
 * 这一族把那条拒绝变成一个**有凭据的能力**——五件缺一件就不许动，且 refuse 时
 * 调用方必须一条删除都不发。
 *
 * 三把尺子必须住在这里（零副作用）：CI 上没有设备，更没有用户的手机。
 * 长在脚本行文里就等于"只有真机跑过 = 没有闸门"（与 device-guard 纯度那条同一口径）。
 * ========================================================================== */

/**
 * 往设备里"打字"的安全子集闸门（批 Y · D7-T-INPUTSAFE-1）。
 *
 * 为什么要它：adb 把参数数组**用空格拼成一条命令**交给设备侧 shell 再解析一次，本地这层
 * 引号在那一步全丢（同一件事在 prefs 还原上已经栽过一次，**D5-T-214**）。2026-11-01 在
 * 专用模拟器上按我们自己的调用姿势实测（**D5-T-244**）：
 *   · `'a b'` → 只剩 `a`（空格处**静默截断**，没有任何异常信号）；
 *   · `'x$(echo ECHOED)y'` → `xECHOEDy`（设备 shell 真把那条命令执行了，再把输出塞进输入框）。
 * 今天没出事**只是因为载荷是写死的字面量**，不是因为有守卫——而输入面（剪贴板 / 网页表格 /
 * 用户手打的问题）一旦扩起来，这条就是前置条件，不是事后补的加固。
 *
 * 分类**逐类都报**，不是找到一个就返回：一条同时含空格与 `$()` 的载荷如果只报"元字符"，
 * 下一轮有人把元字符去掉就会以为空格也没问题。
 *
 * @param {unknown} text
 * @returns {{safe: boolean, code: string, reasons: string[], note: string}}
 */
export function inputSafety(text) {
  const META = ['$', '`', '"', "'", '\\', '|', '&', ';', '<', '>', '(', ')', '{', '}', '[', ']', '*', '?', '~', '!', '#', '^', '&'];
  const reasons = [];
  if (typeof text !== 'string') {
    return { safe: false, code: 'not-string', reasons: [`载荷不是字符串（${typeof text}）：拼进设备命令行会先被 String() 一次，形状不由我们定`], note: '不发任何键' };
  }
  if (text.length === 0) {
    return { safe: false, code: 'empty', reasons: ['空载荷：input text 什么都不送'], note: '不发——"送了没答"与"压根没送"必须分得开（T-READBACK-1 那一格）' };
  }
  const chars = [...text];
  const spaces = chars.filter((c) => c === ' ' || c === '\t');
  if (spaces.length) reasons.push(`含空白 ${spaces.length} 处 ⇒ 设备 shell 在空格处截断，界面上只会看到前半截`);
  const meta = [...new Set(chars.filter((c) => META.includes(c)))];
  if (meta.length) reasons.push(`含会被设备 shell 解释的字符 ${meta.map((c) => `'${c}'`).join(' ')} ⇒ 载荷不再是你写的那串字`);
  const ctrl = chars.filter((c) => c.charCodeAt(0) < 0x20 && c !== ' ' && c !== '\t');
  if (ctrl.length) reasons.push(`含控制字符 ${ctrl.length} 处（如换行会直接等价于一次回车）`);
  const nonAscii = chars.filter((c) => c.charCodeAt(0) > 0x7f);
  if (nonAscii.length) reasons.push(`含非 ASCII ${nonAscii.length} 处 ⇒ ` + 'input text' + ' 送不过去（本仓真机注释里那句"传不了中文"就是这条）');
  if (text.length > 64) reasons.push(`载荷 ${text.length} 字，超过安全子集上限 64：长串在 IME 侧的截断行为我们没有读数`);
  return {
    safe: reasons.length === 0,
    code: reasons.length === 0 ? 'ok' : 'unsafe',
    reasons,
    note: reasons.length === 0 ? `安全子集内（${text.length} 字，纯 ASCII 无空白无元字符）` : '不发任何键：宁可这一格按未跑入账，也不送一条"看着像"的载荷',
  };
}

/**
 * 打字之后的**读回**核对（批 Z · D7-T-READBACK-1）。
 *
 * 为什么单独立一条：`D-133` 只证"闸门放行了这一串"，证不了"这一串进了那一格"。
 * 载荷没落地时，界面会拿**空问题**去答、判据「追问在界面上得到回答」照样绿——
 * 那条判据的证据链没覆盖它自己的前提（**D5-T-243**）。
 *
 * 四态而不是两态，且每一态点名一类原因：
 *   · `na`         —— 闸门没放行 ⇒ 根本没有"读回"这一问的对象（不能记成读回失败）；
 *   · `gap`        —— 送完之后那一格的 `text` 读不到 ⇒ **无法确认**，不等于没送进去；
 *   · `ok`         —— 逐字相等；
 *   · `invalid`    —— 三种产品/工具形状各给一个 code：
 *       `not-landed`（读回还是送字之前那一份；空框时屏上那句其实是 **hint 原文**——
 *         2026-11-01 复现过：框没内容时 uiautomator 的 `text` 交出的就是 hint，
 *         所以"读到了字"不等于"字落地了"）、
 *       `truncated`（只落地前半截，断点在空白处 ⇒ `input text` 的静默截断形状）、
 *       `rewritten`（差异从中间起，读回里出现了载荷没有的内容 ⇒ 被设备 shell 改写过的形状）。
 *
 * @param {{sent?: boolean, expected?: string, before?: string[]|null, matches?: string[], candidates?: string[]}} p
 * @returns {{state: string, ok: boolean, code: string, note: string}}
 */
export function judgeTypedReadback({ sent = false, expected, before = null, matches = [], candidates = [] } = {}) {
  if (sent !== true) {
    return { state: 'na', ok: false, code: 'not-sent', note: '闸门没放行 ⇒ 没有"读回"这一问的对象（这不叫读回失败）' };
  }
  if (typeof expected !== 'string' || expected.length === 0) {
    return { state: 'invalid', ok: false, code: 'no-expected', note: '没交期望载荷：逐字相等无从谈起' };
  }
  const pool = [...(Array.isArray(matches) ? matches : []), ...(Array.isArray(candidates) ? candidates : [])]
    .filter((t) => typeof t === 'string');
  if (pool.length === 0) {
    return { state: 'gap', ok: false, code: 'unreadable', note: `送完之后读不到任何 EditText 的 text：这是"无法确认"，不等于没送进去（载荷 ${expected}）` };
  }
  if (pool.includes(expected)) {
    return { state: 'ok', ok: true, code: 'exact', note: `读回逐字相等（「${expected}」，在场 ${pool.length} 格里有一格就是它）` };
  }
  const prefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i += 1; return i; };
  const best = pool.map((t) => ({ t, p: prefix(t, expected) })).sort((a, b) => b.p - a.p)[0];
  const prior = Array.isArray(before) ? before : [];
  if (prior.includes(best.t)) {
    return {
      state: 'invalid', ok: false, code: 'not-landed',
      note: `读回还是**送字之前**那一格的内容（${best.t === '' ? '框本来是空的——屏上那句是 hint 原文，不是载荷' : `「${best.t}」`}），载荷一个字没落地`,
    };
  }
  if (best.p > 0 && best.t.length < expected.length && /\s/.test(expected.slice(best.t.length))) {
    return { state: 'invalid', ok: false, code: 'truncated', note: `只落地前 ${best.p} 字（「${best.t}」），断点落在空白处 —— 这就是 input text 的静默截断形状` };
  }
  /* 首个不同位置的**双侧码点**（批 AO）：模拟器一轮读出「top＿store」——那是全角下划线
   * U+FF3F，而载荷里是 U+005F。光看引文 `{_}` 与 `＿` 在人眼里几乎同形，把码点打出来才知道
   * "改写"发生在哪一格、改成了什么。这一格只报观测，**不写根因**：同一条判据在真机第四/九轮
   * 是逐字相等，这台 AVD 上不是——差别在按键面还是 shell 面，本轮没复现到能定案（D5-T-237）。 */
  let diffAt = -1;
  for (let i = 0; i < Math.max(expected.length, best.t.length); i++) {
    if (expected[i] !== best.t[i]) { diffAt = i; break; }
  }
  const cp = (s, i) => (s[i] === undefined ? '（此处没有字）'
    : `U+${s.codePointAt(i).toString(16).toUpperCase().padStart(4, '0')}`);
  return {
    state: 'invalid', ok: false, code: 'rewritten',
    note: `读回与载荷逐字不符：期望「${expected}」，实得「${best.t}」（相同前缀 ${best.p} 字；第 ${diffAt + 1} 字起不同：载荷 ${cp(expected, diffAt)} ／ 读回 ${cp(best.t, diffAt)}）—— 送出去的字与落进框里的字不是同一串，读回里有载荷没有的内容`,
  };
}

/**
 * 打字点形状：裸发点必须只在闸门出口里，且出口的实参只能是字面量。

 *
 * 判"形状"而不是判"值"：值要等运行时才知道，而这一族要防的是**将来**有人把用户来源的字符串
 * 接进来。四个数各自的意义：
 *   · `rawSites`        —— 全仓裸的 `['shell','input','text', X]` 出现几处（应当只有出口里那一处）；
 *   · `inGateSites`     —— 其中 X 就是出口形参（`payload`）的处数 ⇒ 剩下的都是绕过闸门的后门；
 *   · `typeSites`       —— 出口 `typeText(...)` 被调用几处；
 *   · `literalTypeSites`—— 这些调用里实参是**字面量**的处数 ⇒ 差值就是"用户来源的字符串正在往
 *                          设备 shell 里走"的处数。
 * 只数前两处会漏掉"出口被喂了变量"这一形；只数后两处会漏掉"有人另起一处裸发"这一形。
 *
 * @param {{rawSites?: number, inGateSites?: number, typeSites?: number, literalTypeSites?: number,
 *          canonicalSites?: number, gateNormalizes?: boolean}} p
 */
export function judgeInputCallSites({ rawSites = 0, inGateSites = 0, typeSites = 0, literalTypeSites = 0, canonicalSites = 0, gateNormalizes = false } = {}) {
  const bad = [];
  if (rawSites === 0) bad.push('全仓一个 input text 裸发点都没数到：是采集方式变了，还是动线被删了？读不到不等于没有');
  if (inGateSites !== rawSites) bad.push(`${rawSites - inGateSites} 处裸发不在闸门出口里：闸门只在常走那处生效＝另一处免检`);
  if (typeSites === 0) bad.push('没有任何一处走闸门出口打字：这条通道等于没被验过');
  if (literalTypeSites !== typeSites) bad.push(`${typeSites - literalTypeSites} 处打字的实参不是字面量：用户来源的字符串正在往设备 shell 里走`);
  /* 批 AD：出口内部送的是**归一化之后的那一串**（`norm.canonical`），不再是我们收到的原话。
   * 这本身是允许的——前提是那个出口确实按 **归一化 → 裁决** 的顺序走过两层。少了这一问，
   * "出口里发的是 canonical"就变成一句谁都能写的漂亮注释：把 `normalizeForTyping` 摘掉、
   * 只留 `inputSafety(payload)` 再发 `norm.canonical`（那时它等于 `String(undefined)` 那一类东西），
   * 计数照样全绿。所以这里判的是**顺序在场与否**，不是发出去的那个名字。 */
  if (canonicalSites > 0 && gateNormalizes !== true) {
    bad.push(`${canonicalSites} 处出口发的是归一化变量，但那处出口里没有"先 normalize 再 inputSafety(canonical)"的顺序：闸门摘了也照样发`);
  }
  return { ok: bad.length === 0, rawSites, inGateSites, typeSites, literalTypeSites, canonicalSites, gateNormalizes, why: bad.join('；') };
}

/**
 * 从许可表里挑出**这一轮该用哪一格**（批 AA-2 · 真机第五轮实抓的缺陷形状）。
 *
 * 为什么要有这一问而不是 `entries.find(e => e.serial === serial)`：同一台机器**可以有多格**
 * ——上一轮的授权按规矩要留成一条已过期记录（批 X 的口径），这一轮的新授权又是一格。
 * `find()` 返回的是**第一条**，也就是那张过期的旧格子，于是本轮明明有有效授权却被拒
 * （真机第五轮实况：备份做完了、逐份哈希对上了、闸说"许可已于 01:45 过期"，而窗口是 13:40–15:30）。
 * 拒本身是对的——**用一条无效的凭据去放行才是事故**；但拒错了理由会把一整轮的设备窗口废掉。
 *
 * 口径：先按串号收，再按"型号自证对得上 + 当前时刻落在窗口里"筛；多格同时有效时取
 * **最新那一格**（`grantedAt` 最大）；一条都没挑上时，把每条被跳过的原因逐条交回去，
 * 让产物说得出"为什么这条不算"。
 *
 * @param {{entries?: object[], serial?: string, model?: string, now?: number}} p
 * @returns {{entry: object|null, code: string, skipped: string[], note: string}}
 */
export function pickWipeAllowance({ entries, serial, model, now } = {}) {
  if (!Array.isArray(entries)) return { entry: null, code: 'no-table', skipped: [], note: '许可表读不出（不是空表，是读不出）' };
  const mine = entries.filter((e) => String(e?.serial ?? '') === String(serial ?? ''));
  if (mine.length === 0) return { entry: null, code: 'unlisted', skipped: [], note: `许可表里没有 ${serial} 这一格（不是"任意串号都收"）` };
  const skipped = [];
  const valid = [];
  for (const e of mine) {
    const g = Date.parse(String(e?.grantedAt ?? ''));
    const x = Date.parse(String(e?.expiresAt ?? ''));
    if (!Number.isFinite(g) || !Number.isFinite(x)) { skipped.push(`${e?.grantedAt ?? '（无 grantedAt)'}~${e?.expiresAt ?? '（无 expiresAt)'}：窗口写不全，不算凭据`); continue; }
    if (e?.model && model && String(e.model) !== String(model)) { skipped.push(`${new Date(g).toISOString()} 那格：型号写 ${e.model}，设备自证 ${model}`); continue; }
    if (now < g) { skipped.push(`${new Date(g).toISOString()} 那格：本轮时刻早于生效时刻`); continue; }
    if (now > x) { skipped.push(`已于 ${new Date(x).toISOString()} 过期（本轮 ${new Date(now).toISOString()}，同为 UTC 表示）`); continue; }
    valid.push({ e, g });
  }
  if (valid.length === 0) {
    return { entry: null, code: 'no-valid-entry', skipped, note: `${mine.length} 格里没有一格当轮有效：${skipped.join('；')}` };
  }
  valid.sort((a, b) => b.g - a.g);
  const chosen = valid[0].e;
  return {
    entry: chosen,
    code: valid.length > 1 ? 'multiple-valid' : 'ok',
    skipped,
    note: valid.length > 1
      ? `${valid.length} 格同时有效，取 grantedAt 最新那格（${chosen.grantedAt}）；其余仍在表里作历史`
      : `取 ${chosen.grantedAt} 那格（窗口到 ${chosen.expiresAt}）`,
  };
}

/**
 * 留证截图是不是**一帧有效画面**（批 AB · 真机第六轮实抓）。
 *
 * 形状：设备在轮中掉线之前先黑了屏。截图判据原先只看字节数（`shoot(name) > 5000`），
 * 于是 1200×2670、IDAT 解压后 12.8MB 的**全黑图**照样打 ✓——一张没有任何内容的画面
 * 被当成"用户看得到这一屏"的证据。实测那一轮 `device-check-datasets.png` 亮像素占比 0.00%、
 * 平均亮度 0.0。
 *
 * 阈值不是拍脑袋：正常一屏界面里文字与卡片至少占百分之几的像素，`0.5%` 已经宽到不会
 * 误伤深色主题（深色底 + 亮字，亮像素仍远超 0.5%）；`meanLuma < 8` 是"整屏接近纯黑"的另一半，
 * 两个条件**同时**成立才判黑帧，避免把一张很暗但确有内容的截图误判。
 *
 * @param {{bytes?: number, brightRatio?: number, meanLuma?: number}} p
 * @returns {{ok: boolean, state: string, code: string, note: string}}
 */
export function judgeScreenshotProof({ bytes, brightRatio, meanLuma } = {}) {
  const b = Number(bytes);
  if (!Number.isFinite(b) || b <= 5000) {
    return { ok: false, state: 'invalid', code: 'no-file', note: `截图只有 ${Number.isFinite(b) ? b : 0} 字节：文件没落下来` };
  }
  const r = Number(brightRatio), l = Number(meanLuma);
  if (!Number.isFinite(r) || !Number.isFinite(l)) {
    return { ok: false, state: 'gap', code: 'unmeasured', note: `${b} 字节，但亮像素占比/平均亮度读不出：这一格没被核对过` };
  }
  if (r < 0.005 && l < 8) {
    return {
      ok: false, state: 'gap', code: 'blank-frame',
      note: `${b} 字节却是**全黑帧**（亮像素 ${(r * 100).toFixed(2)}%、平均亮度 ${l.toFixed(1)}）：屏上没有任何内容，这张图不能当"用户看得到"的证据`,
    };
  }
  return { ok: true, state: 'ok', code: 'has-content', note: `${b} 字节 · 亮像素 ${(r * 100).toFixed(2)}% · 平均亮度 ${l.toFixed(1)}` };
}

/**
 * 轮中屏幕还醒着吗（批 AB）。
 *
 * 开跑时查一次 `mWakefulness=Awake` 不够：一轮二十分钟，屏幕一黑，脚本继续点、继续 dump，
 * 于是把二十多条界面判据报成产品缺陷，直到 adb 彻底找不到设备才停（真机第六轮实况）。
 * 这里只回答"现在是不是醒着"，收不收场由调用方决定——**息屏是采集失败，不是产品坏了**。
 *
 * @param {{wakefulness?: string, attempt?: number}} p
 */
export function judgeWake({ wakefulness, attempt = 1 } = {}) {
  const w = String(wakefulness ?? '');
  if (!w) return { awake: false, code: 'unreadable', note: '读不到 mWakefulness（设备可能已经在掉线）：不能继续按产品缺陷记账' };
  if (/mWakefulness=Awake/.test(w)) return { awake: true, code: 'awake', note: `mWakefulness=Awake${attempt > 1 ? `（第 ${attempt} 次唤醒后）` : ''}` };
  const m = /mWakefulness=(\w+)/.exec(w);
  return { awake: false, code: 'asleep', note: `mWakefulness=${m ? m[1] : '未识别'}：屏上没有任何可点的界面，继续跑只会产出假红` };
}

/**
 * 真机清场许可的裁决。
 *
 * 用户给的从来不是"可以删数据"这个抽象许可，而是**这一台、这一轮、这些范围**。所以逐件问：
 *   ① 目标得是真机——模拟器那条路仍走 `preflight` + 专用登记簿，**两条许可不许互借**
 *      （拿真机的授权去清模拟器，或反过来，都是把一次授权当两次花）；
 *   ② 许可表里确有这一格，且那一格写死的型号与**设备自证的型号**同一枚：串号是命令行上
 *      自己声明的，型号是机器报的（`realDeviceAdmission` 立的口径）；
 *   ③ 在有效期内，而且**必须有** `expiresAt`：永不过期的许可等于常备许可，那不是"这一轮"；
 *   ④ 本轮要删的范围**全部**落在许可范围内——范围外只要有一份，整单拒掉。不许"先删覆盖
 *      得到的那部分"：那会把一次看得见的越界拆成若干次看不见的越界；
 *   ⑤ 备份齐了才放行（见 `judgeBackupReceipt`）——许可全对而没备份，仍然不许删。
 *
 * @param {{target?: object, entry?: object, now?: number, requestedScope?: string[], backup?: {complete?: boolean, note?: string}}} p
 * @returns {{proceed: boolean, code: string, reasons: string[], note: string}}
 */
export function realWipeAdmission({ target, entry, now, requestedScope, backup } = {}) {
  const reasons = [];
  if (!target || target.ok !== true) {
    return { proceed: false, code: 'no-target', reasons: ['没有目标设备结论（先做 resolveTarget）'], note: '停在这里，零删除' };
  }
  if (target.isEmulator === true) {
    reasons.push('这条闸只管**真机**：模拟器仍走 preflight + 专用登记簿，两份许可不许互借');
  }
  if (!entry || typeof entry !== 'object') {
    reasons.push(`许可表里没有这一格（${target.serial}）：不是"任意串号都收"`);
  } else {
    if (String(entry.serial ?? '') !== String(target.serial ?? '')) {
      reasons.push(`许可那格写的机器是「${entry.serial}」，本轮目标是「${target.serial}」`);
    }
    if (!entry.model || entry.model !== target.model) {
      reasons.push(`型号自证对不上许可表（设备报 ${target.model || '未知'} / 许可写 ${entry.model || '没写'}）`);
    }
    const grantedAt = Date.parse(String(entry.grantedAt ?? ''));
    const expiresAt = Date.parse(String(entry.expiresAt ?? ''));
    if (!Number.isFinite(grantedAt)) reasons.push('许可没有 grantedAt：说不出是谁什么时候给的，就不算给过');
    if (!Number.isFinite(expiresAt)) {
      reasons.push('许可没有**到期时刻**：永不过期的许可等于常备许可，而用户给的是"这一轮"');
    } else if (Number.isFinite(now)) {
      if (now > expiresAt) reasons.push(`许可已于 ${entry.expiresAt} 过期（本轮在 ${new Date(now).toISOString()}）`);
      if (Number.isFinite(grantedAt) && now < grantedAt) reasons.push('本轮时刻早于许可生效时刻');
    }
    if (!Array.isArray(entry.scope) || entry.scope.length === 0) reasons.push('许可没写范围（scope 为空）：说不出能删什么，就等于什么都不能删');
    else {
      const want = Array.isArray(requestedScope) ? requestedScope : [];
      if (want.length === 0) reasons.push('本轮说不出要删哪些范围：范围空着不能当成"什么都被覆盖了"');
      else {
        const outside = want.filter((s) => !entry.scope.includes(s));
        if (outside.length) reasons.push(`本轮要动的 ${outside.join(' / ')} 不在许可范围内 ⇒ 整单拒掉（不"只删覆盖得到的那部分"）`);
      }
    }
  }
  if (backup?.complete !== true) {
    reasons.push(`备份没齐 ⇒ 不许删（${backup?.note ?? '没有备份回执'}）`);
  }
  return {
    proceed: reasons.length === 0,
    code: reasons.length ? 'refused' : 'admitted',
    reasons,
    note: reasons.length ? `零删除：${reasons.join('；')}` : `真机 ${target.serial}（型号自证 ${target.model}）按许可表那一格清场：范围 ${(requestedScope ?? []).join(' / ')}`,
  };
}

/**
 * 备份回执：列出来的每一份都必须取到，且**宿主侧那份字节的哈希**与**设备侧报的哈希**同一枚。
 *
 * 为什么把"读不到清单"和"清单是空的"分开（这是本族最容易混的一格）：
 *   · `listed` 不是数组 ⇒ 说不出要备份谁 ⇒ 等于没备份 ⇒ 不许删；
 *   · `listed` 是空数组 ⇒ 本机本来就没份 ⇒ 备份这一格**没有对象**，
 *     这不能写成"成功备份 0 份"（那是把缺席印成成就），也不能反过来卡住清场。
 * 任何一份没取到或哈希不符 ⇒ `complete:false` ⇒ 调用方必须放弃清场，一份都不删。
 *
 * @param {{listed?: string[], fetched?: string[], deviceHashes?: [string, string][], hostHashes?: [string, string][]}} p
 * @returns {{complete: boolean, code: string, missing: string[], hashMismatch: string[], note: string}}
 */
export function judgeBackupReceipt({ listed, fetched, deviceHashes, hostHashes } = {}) {
  if (!Array.isArray(listed)) {
    return { complete: false, code: 'unlisted', missing: [], hashMismatch: [], note: '设备侧清单读不到 ⇒ 说不出要备份谁，等于没备份（读不到不等于本机没有）' };
  }
  if (listed.length === 0) {
    return { complete: true, code: 'empty', missing: [], hashMismatch: [], note: '本机本来就没有要备份的份：备份这一格没有对象（不是"成功备份 0 份"）' };
  }
  const got = new Set(Array.isArray(fetched) ? fetched : []);
  const missing = listed.filter((p) => !got.has(p));
  const dh = new Map(Array.isArray(deviceHashes) ? deviceHashes : []);
  const hh = new Map(Array.isArray(hostHashes) ? hostHashes : []);
  const hashMismatch = [];
  for (const p of listed) {
    if (!got.has(p)) continue;
    const a = dh.get(p);
    const b = hh.get(p);
    if (!a || !b) { hashMismatch.push(`${p}（哈希缺一边：设备侧 ${a ? '有' : '无'} / 宿主侧 ${b ? '有' : '无'}）`); continue; }
    if (a !== b) hashMismatch.push(`${p}（设备 ${String(a).slice(0, 12)}… ≠ 宿主 ${String(b).slice(0, 12)}…）`);
  }
  const complete = missing.length === 0 && hashMismatch.length === 0;
  return {
    complete,
    code: complete ? 'ok' : (missing.length ? 'missing' : 'hash'),
    missing,
    hashMismatch,
    note: complete
      ? `${listed.length} 份全部取到，且逐份哈希与设备侧同一枚`
      : `${missing.length} 份没取到、${hashMismatch.length} 份哈希对不上 ⇒ 放弃清场，一份都不删`,
  };
}

/**
 * 还原核对：**逐字节**（按 sha256），不是逐长度。
 *
 * 这一格有前科：`verifyBackup()` 至今是按字节数比的，而 D-121 立的正是"还原写回的
 * prefs 与备份同哈希（逐字节，不只看长度）"——长度相同而内容不同，恰恰是"改了一个字段、
 * 没改长度"那种还原的形状。所以这里把这种文件**单独点名列出**（`lengthOnly`），
 * 让"只比长度的那把尺子会在这里放行"这件事在产物里可见，而不是靠读者自己想。
 *
 * 三态：还原后读不回设备侧实况 ⇒ `gap`（无法确认），**不等于**"没还原"（那是把工具的
 * 岔子写成产品结论，D5-T-064 那一族）。
 *
 * @param {{backup?: {path: string, sha256?: string, bytes?: number}[], restored?: {path: string, sha256?: string, bytes?: number}[]}} p
 * @returns {{state: string, ok: boolean, missing: string[], byteDiff: string[], lengthOnly: string[], note: string}}
 */
export function judgeRestoreByteEqual({ backup, restored } = {}) {
  if (!Array.isArray(backup)) {
    return { state: 'gap', ok: false, missing: [], unreadable: [], byteDiff: [], lengthOnly: [], note: '备份台账读不到 ⇒ 说不出还原目标，这一格无法确认' };
  }
  if (backup.length === 0) {
    return { state: 'na', ok: true, missing: [], unreadable: [], byteDiff: [], lengthOnly: [], note: '本轮没有备份对象（本机本来就空）：还原这一格没有要核对的东西' };
  }
  if (!Array.isArray(restored)) {
    return { state: 'gap', ok: false, missing: [], unreadable: [], byteDiff: [], lengthOnly: [], note: `还原后读不回设备侧实况：这是"无法确认"，不等于"没还原"（${backup.length} 份待核对）` };
  }
  const map = new Map(restored.map((r) => [r?.path, r]));
  const missing = [];
  const unreadable = [];
  const byteDiff = [];
  const lengthOnly = [];
  for (const b of backup) {
    const r = map.get(b?.path);
    if (!r) { missing.push(String(b?.path)); continue; }
    if (r?.readable === false) { unreadable.push(String(b.path)); continue; }
    if (b?.sha256 && r?.sha256 && b.sha256 !== r.sha256) {
      byteDiff.push(String(b.path));
      if (Number(b.bytes) === Number(r.bytes)) lengthOnly.push(String(b.path));
    } else if (!b?.sha256 || !r?.sha256) {
      byteDiff.push(`${String(b?.path)}（哈希缺一边，逐字节这一格没被核对过）`);
    }
  }
  const ok = missing.length === 0 && unreadable.length === 0 && byteDiff.length === 0;
  return {
    state: unreadable.length ? 'gap' : ok ? 'ok' : 'invalid',
    ok,
    missing,
    unreadable,
    byteDiff,
    lengthOnly,
    note: unreadable.length
      ? `${unreadable.length} 份读不回（${unreadable.join('、')}）：无法确认，不等于"没还原"`
      : ok
        ? `${backup.length} 份逐字节与备份相同（按 sha256，不是按长度）`
        : `${missing.length} 份没回到位、${byteDiff.length} 份字节不同${lengthOnly.length ? `（其中 ${lengthOnly.length} 份**长度相同**——只比长度的尺子会放行）` : ''}`,
  };
}

/**
 * 长等待与长滑动的**息屏复查覆盖**（批 AD · 把批 AC 那句"扩到长轮询"升级成能被检查的东西）。
 *
 * 为什么不要"调用点计数 ≥ 8"那种写法：计数只钉住今天的形状，明天有人新加一个 45×2s 的轮询而
 * 忘了复查，计数照样 ≥8 ⇒ 绿。这条判据钉的是**意图**——凡是"预算够长、又在这一段里消费 UI 帧"
 * 的循环，循环体里必须自己复查过屏幕。
 *
 * 两类形状分别抓：
 *   ① 具名循环：`for (let i = 0; i < N; i++)` 的块体里按最大的 `setTimeout(r, ms)` 估预算，
 *      预算 ≥ `budgetMs`（默认 30s）且块体消费 UI 帧（`uiDump(` / `screencap`）⇒ 必须有 `wakeGuard(`；
 *   ② `reveal*` 那一族：它们的行程由调用方传参（`maxSwipes` 今天有 6 / 24 / 40 三种），**静态算不出预算**，
 *      所以规则改成"只要这一族的块体消费 UI 帧，就必须复查"——把"新加的滑动忘了复查"这种形状一次挡掉。
 *
 * 括号配对是按字符数的一层近似（不认识字符串里的花括号），够用且**可证伪**：漏判一条长循环，
 * 固定输入里那条合成源码就会红。真出事的是"整段黑屏继续点"，不是这条近似本身。
 *
 * @param {{source: string, budgetMs?: number}} p 已剥注释的 device-check 源码
 * @returns {{loops: number, required: number, checked: number,
 *            gaps: Array<{name: string, budgetMs: number, why: string}>,
 *            ok: boolean, note: string}}
 */
export function findLongUiWaitGaps({ source = '', budgetMs = 30000 } = {}) {
  const src = String(source)
  const consumesUi = (body) => /uiDump\s*\(|screencap/.test(body)
  const blockOf = (from) => {
    let depth = 0
    for (let j = from; j < src.length; j++) {
      if (src[j] === '{') depth++
      else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(from, j + 1) }
    }
    return src.slice(from)
  }
  const gaps = []
  let loops = 0
  let required = 0
  let checked = 0
  for (const m of src.matchAll(/for \(let i = 0; i < (\d+); i\+\+\)/g)) {
    const open = src.indexOf('{', m.index)
    if (open < 0) continue
    const body = blockOf(open)
    if (!consumesUi(body)) continue
    loops += 1
    const sleeps = [...body.matchAll(/setTimeout\(r,\s*(?:\d+\s*:\s*)?(\d+)\)/g)].map((x) => Number(x[1]))
    const per = sleeps.length ? Math.max(...sleeps) : 1000
    const budget = Number(m[1]) * per
    if (budget < budgetMs) continue
    required += 1
    if (/wakeGuard\s*\(/.test(body)) { checked += 1; continue }
    gaps.push({ name: `for(i<${m[1]})@${m.index}`, budgetMs: budget, why: `预算 ${(budget / 1000).toFixed(0)}s 的 UI 轮询里没有屏幕复查` })
  }
  /* ② reveal 一族：块体要从**箭头之后**的第一个花括号起算——参数表里就有 `{ exact = true, … }`
   * 这种解构默认值，从 `const reveal` 之后找第一个 `{` 会配到参数对象那一对，量到的是形参不是函数体
   * （首跑就是这么漏掉三处的：loops=12 / required=4 而实际应当是 7）。 */
  for (const m of src.matchAll(/const (reveal[A-Za-z]*) = async /g)) {
    const arrow = src.indexOf('=>', m.index)
    const open = arrow >= 0 ? src.indexOf('{', arrow) : -1
    if (open < 0) continue
    const body = blockOf(open)
    if (!consumesUi(body)) continue
    loops += 1
    required += 1
    if (/wakeGuard\s*\(/.test(body)) { checked += 1; continue }
    gaps.push({ name: m[1], budgetMs: 0, why: `${m[1]} 的行程由调用方传参（今天有 6 / 24 / 40 屏三种），静态算不出预算 ⇒ 只要它消费 UI 帧就必须复查` })
  }
  return {
    loops,
    required,
    checked,
    gaps,
    ok: gaps.length === 0,
    note: gaps.length
      ? `需要复查的 ${required} 处长等待／滑动段里有 ${gaps.length} 处没有屏幕复查：${gaps.map((g) => `${g.name}（${g.why}）`).join('；')}`
      : `需要复查的 ${required} 处长等待／滑动段全部自带屏幕复查（含 reveal 一族）；另有 ${loops - required} 处预算不足或消费不到 UI 帧的循环按设计不必查`,
  }
}

/**
 * 把 `verifyRemoval` 的结论折成**一句不会被截断吃掉本轮结论**的归因（批 AD）。
 *
 * 形状来自批 AC 的一处遗留：`judgeCleanupScope` 的 recheck 那一项走 `brief(note, 80)`，
 * 而 `note` 里串了误删 / 漏删 / 计划外 / 本轮自删 / 未接受五种清单——多枚同时在场时，80 字之后
 * 的东西就没了，读数看起来"结论是好的，尾巴只是难看"。真出事的是反过来：**尾巴里那句才是结论**
 * （"这 3 笔删除引擎没接受"落在最后 ⇒ 被截掉 ⇒ 一条误报的"逐枚比对不通过"顶在最前面）。
 *
 * 所以这里不再拿 prose 去截，而是**按结构化字段拼**，每类最多列 `cap` 枚、其余折成"另有 N 枚"：
 * 顺序按严重度排（误删 → 漏删 → 计划外 → 未接受 → 本轮自删），最后一句永远是本轮结论。
 */
export function summarizeRemovalVerdict(verdict, { cap = 2, max = 150 } = {}) {
  if (!verdict || verdict.verified !== true) return typeof verdict?.note === 'string' ? verdict.note : '删后没读到清单'
  const list = (arr) => {
    const a = Array.isArray(arr) ? arr : []
    if (!a.length) return null
    const shown = a.slice(0, cap).join('、')
    return a.length > cap ? `${shown}（另有 ${a.length - cap} 枚未列）` : shown
  }
  const parts = []
  const code = String(verdict.code ?? '未点名')
  if (verdict.ok === true) {
    const main = code === 'clean' ? '逐枚比对一致' : `逐枚比对一致（${code}）`
    const vanished = list(verdict.vanishedBeforeAction)
    return [main, vanished ? `本轮清场前自删 ${vanished}` : null].filter(Boolean).join(' · ').slice(0, max)
  }
  parts.push(code === 'wrong-delete' ? `误删 ${list(verdict.wrongDelete) ?? '（未点名）'}` : null)
  parts.push(code === 'not-removed' ? `漏删 ${list(verdict.residual) ?? '（未点名）'}` : null)
  parts.push(code === 'unexpected-presence' ? `计划外新增 ${list(verdict.unplanned) ?? '（未点名）'}` : null)
  parts.push(code === 'delete-refused' ? `引擎未接受 ${list(verdict.notAccepted) ?? '（未点名）'}` : null)
  /* 三个方向同时在场时（少见但真出得来），把没进 code 的那两个也补上，别让"只报最严重的一个"
   * 变成"另外两个没发生"。 */
  if (code === 'wrong-delete') parts.push(verdict.residual?.length ? `漏删 ${list(verdict.residual)}` : null)
  if (verdict.unplanned?.length && code !== 'unexpected-presence') parts.push(`计划外新增 ${list(verdict.unplanned)}`)
  if (verdict.notAccepted?.length && code !== 'delete-refused') parts.push(`引擎未接受 ${list(verdict.notAccepted)}`)
  const vanished = list(verdict.vanishedBeforeAction)
  if (vanished) parts.push(`本轮清场前自删 ${vanished}（不记在本次动作头上）`)
  return parts.filter(Boolean).join(' · ').slice(0, max)
}

/**
 * 输入面扩充时的**前置归一化**（批 AD · `judgeInputCallSites` 钉形状，这一条钉"来路"）。
 *
 * 今天的打字点只有一个、载荷是字面量，所以闸门只需要"拒 or 发"。将来载荷来自别处
 * （剪贴板 / 网页表格 / 用户手打的问题），只有两条诚实的路：把字符串**可映射的那部分**折进
 * 安全子集并说清被折过，或者由闸门拒发。静默截断是最坏的一种——它把"你问的是这句"换成
 * "设备收到的是前半截"，而读回那一格（`judgeTypedReadback`）会忠实读回前半截并说逐字相等，
 * 于是整条链都绿，问的却不是那句话（**D5-T-243** 的放大版）。
 *
 * **分工写死，别让两层互相顶包**：这一层只做**变形**，不做**裁决**——
 *   · 空白 → `_`（不折就会被设备 shell 在空格处截断，那是改语义；折了必须报 `rewritten`）；
 *   · 控制字符 → 删（换行等价于一次回车）；
 *   · shell 元字符 / 非 ASCII / 超长 → **原样留着并如实登记在 `unmapped` 里**，
 *     裁决权在 `inputSafety`：换成别的字母就是替用户改了问题，截断就是把问题截短。
 * 所以调用顺序是 `normalizeForTyping` → `inputSafety(canonical)` → 发或不发；判红仍然是闸门那一层判，
 * 把闸门摘掉（批 Y 那支变异钉的就是这个）依然会真的把元字符发出去。
 *
 * @param {string} payload 原始载荷（可以来自任何地方）
 * @returns {{canonical: string, rewritten: boolean, mapped: string[], unmapped: string[],
 *            notAString: boolean, empty: boolean}}
 */
export function normalizeForTyping(payload) {
  if (typeof payload !== 'string') {
    /* 不是字符串时不"顺手 String() 一下"：`undefined` 变成 'undefined' 会把"没传"发成一条真问题。 */
    return { canonical: '', rewritten: false, mapped: [], unmapped: [], notAString: true, empty: false }
  }
  const META = ['$', '`', '"', "'", '\\', '|', '&', ';', '<', '>', '(', ')', '{', '}', '[', ']', '*', '?', '~', '!', '#', '^']
  let out = ''
  const mapped = []
  const unmapped = []
  let spaces = 0
  let ctrl = 0
  let meta = 0
  let nonAscii = 0
  for (const ch of payload) {
    const code = ch.codePointAt(0)
    if (ch === ' ' || ch === '\t') { out += '_'; spaces += 1; continue }
    if (code < 0x20) { ctrl += 1; continue }
    if (META.includes(ch)) { out += ch; meta += 1; continue }
    if (code > 0x7f) { out += ch; nonAscii += 1; continue }
    out += ch
  }
  if (spaces) mapped.push(`空白 ${spaces} 处折成下划线`)
  if (ctrl) mapped.push(`控制字符 ${ctrl} 处已删除`)
  if (meta) unmapped.push(`shell 元字符 ${meta} 处原样保留（裁决归 inputSafety，映射成别的字母＝替用户改问题）`)
  if (nonAscii) unmapped.push(`非 ASCII ${nonAscii} 处原样保留（'input text' 送不过去，我们没有"该转成哪个罗马字"的读数）`)
  return {
    canonical: out,
    rewritten: spaces > 0 || ctrl > 0,
    mapped,
    unmapped,
    notAString: false,
    empty: payload.length === 0,
  }
}

/**
 * 驱动**别的 App 的界面**（SAF / DocumentsUI 那一类）时，这一步失败该算谁（批 AF · `T-PICKER-1` 的前置）。
 *
 * 为什么现在就写这一层：用户已选"脚本驱动系统选择器"，但那**必须上机**，而本轮明确"先不进行真机验证"。
 * 于是唯一能离线做完的、又不会白做的事，就是把**归因**先立成纯层——等接线那一天，脚本只需要交出读数，
 * 不必再决定"这一帧没找到算产品红还是算面板变了"。这一层现在不接线、不进台账，但**已经能被证伪**，
 * 所以它不是"提前写的注释"。
 *
 * 四种落点，互不合并（合并就是这一族最容易出的那种坏）：
 *   · `na` —— 这一步根本没做（面板没起来 / 我们主动停在授权前）：**没做过不许写成"点了没反应"**
 *     （D5-T-251 的教训：采证句替没做过的步骤编失败原因）；
 *   · `gap` —— 做过了但读不出：树采不到、屏幕黑、或者**面板的形状与我们见过的不是同一代**
 *     （DocumentsUI 属另一个 App，它升级不改我们的代码；把"它的界面变了"报成"产品坏了"是诬告）；
 *   · `unauthorized` —— 需要用户授权才能继续：**停在这里，不替用户点系统级授权按钮**（C-092 的边界——
 *     授权的主体是人；也是"不许为了凑绿翻别人的开关"那条在设备侧的镜像）；按缺口入账并说清停在哪；
 *   · `failed` —— 面板形状认得出来、动作做了、回执读到了，而**产品侧**该发生的事没发生：这才是产品红。
 *
 * 关键设计：`panelRecognized` 是"我们认得出这一块屏"的唯一凭据，它由调用方交出**实测的标志性文本**，
 * 不是由我们声明期望的文本。没有它，后面所有的"没找到"都只能是猜。
 *
 * @param {{attempted?: boolean, treeReadable?: boolean, panelMarkersSeen?: string[],
 *          panelMarkersExpected?: string[], actionDone?: boolean, grantNeeded?: boolean,
 *          productOutcome?: string|null, productExpected?: string}} p
 * @returns {{state:string, ok:boolean, code:string, note:string, missing:string[]}}
 */
export function judgeExternalPanelStep({
  attempted = false, treeReadable = true, panelMarkersExpected = [], panelMarkersSeen = [],
  actionDone = false, grantNeeded = false, productOutcome = null, productExpected = '',
} = {}) {
  const expected = Array.isArray(panelMarkersExpected) ? panelMarkersExpected : []
  const seen = new Set(Array.isArray(panelMarkersSeen) ? panelMarkersSeen : [])
  const missing = expected.filter((m) => !seen.has(m))
  /* ① 没做就是没做。放在最前面：这一支若被合并进"失败"，下一轮就会有人去改产品。 */
  if (attempted !== true) {
    return {
      state: 'na', ok: false, code: 'not-attempted', missing,
      note: '这一步根本没做（面板没起来，或我们主动停在授权之前）—— 不许写成"点了没反应"',
    }
  }
  /* ② 需要授权：停在授权之前是**设计要求**，不是失败。也别顺手把"要授权"折进"产品坏了"。 */
  if (grantNeeded === true) {
    return {
      state: 'gap', ok: false, code: 'unauthorized', missing,
      note: '要继续得由**用户**授权：我们不替用户点系统级的允许按钮（授权主体是人，C-092 的边界）—— 按缺口入账并写明停在哪',
    }
  }
  if (treeReadable !== true) {
    return {
      state: 'gap', ok: false, code: 'unreadable', missing,
      note: '树采不到（息屏 / 别的 App 的窗口不给 dump / dump 超时）：这是"没观察到"，不等于"面板上没有"',
    }
  }
  /* ③ 认不出这一块屏 ⇒ 无从判断"少了什么"。missing 只在这里报，且措辞不许指产品。 */
  if (expected.length > 0 && missing.length === expected.length) {
    return {
      state: 'gap', ok: false, code: 'panel-unrecognized', missing,
      note: `一个标志性文本都没读到（期望 ${expected.length} 个）：认不出这一屏是哪一个版本的 DocumentsUI ⇒ 说不出"面板上有没有"，更说不出"产品坏了"`,
    }
  }
  if (missing.length > 0) {
    return {
      state: 'gap', ok: false, code: 'panel-changed', missing,
      note: `面板认得出，但 ${missing.length}/${expected.length} 个标志性文本没露面（${missing.join('、')}）：那个 App 的界面变了或这一档的视图不同 —— 归因给界面，不归给产品`,
    }
  }
  if (actionDone !== true) {
    return {
      state: 'gap', ok: false, code: 'action-missing', missing,
      note: '面板认得出、标志齐全，但选文件/确认那一步没做成（按钮没找到或点了没回执）：先确认手势落在哪，再谈结果',
    }
  }
  /* ④ 到这里才有资格判产品红：面板认得出、动作做了、我们把产品侧的回执读回来了。 */
  if (typeof productOutcome !== 'string' || productOutcome === '') {
    return {
      state: 'gap', ok: false, code: 'no-outcome', missing,
      note: `动作做完但读不到产品侧结果（期望「${productExpected || '未点名'}」）：无法确认，不算通过也不算缺陷`,
    }
  }
  const productOk = productExpected ? productOutcome.includes(productExpected) : true
  if (!productOk) {
    return {
      state: 'failed', ok: false, code: 'product-red', missing,
      note: `面板认得出、动作做了，而产品侧该发生的事没发生：读到「${productOutcome.slice(0, 40)}」，期望含「${productExpected}」—— 这一条才是产品缺陷`,
    }
  }
  return {
    state: 'passed', ok: true, code: 'ok', missing,
    note: `外部面板动线走通（标志 ${expected.length} 个全读到、动作有回执、产品侧含「${productExpected || '（无额外期望）'}」）`,
  }
}

/**
 * 面板那一步的**落点 → 未跑来历**的映射表（批 AP · `T-PICKER-1` 接线那天用的就是这张表）。
 *
 * 为什么单列一张表而不是在脚本里就地 `if/else` 拼：`judgeCaptureAttribution` 的分档要求每个
 * 未跑组都带 `SKIP_CAUSES` 里的标签（批 AM），而"面板读不到"该算哪一档是**口径**，不是分支。
 * 口径一旦散在调用点的 if/else 里，下一处接线就会自己发明一套（同一件事两种说法 ⇒ 分档数不认）。
 * 表里的值必须全在 `SKIP_CAUSES` 里——这条由 `mapPanelStepCause` 自己检查并出声，不靠评审。
 *
 * 每档为什么这么分（写在键旁边，改的人要能看懂）：
 *   · `unauthorized`   → `no-permission`：要继续得由**人**授权，我们停在授权之前 ⇒ 这就是没许可；
 *   · `unreadable`     → `no-basis`：面板的树没读到 ⇒ 没有可比的那一侧（**不是** `capture`：
 *                        `capture` 与"无障碍树整轮冻结"那个计数绑死，面板 dump 失败是另一件事，
 *                        绑上去会让"一帧没冻却有格子标成采不到"那条红线在正常轮次里假响）；
 *   · `panel-unrecognized` / `panel-changed` → `not-run`：认不出这一屏 / 标志性文本换了 ⇒
 *                        走到"能选文件"那一步的前置没成立，这一格本轮没做成；
 *   · `action-missing` / `no-outcome` → `not-run`：按钮没落到 / 产品侧结果没读到，同上没做成；
 *   · `not-attempted`  → `not-run`：根本没做；
 *   · `ok` / `product-red` → 空串：**不进未跑清单**（一个是绿，一个是产品红，两者都不许折成未跑）。
 */
export const PANEL_STEP_CAUSES = {
  'not-attempted': 'not-run',
  unauthorized: 'no-permission',
  unreadable: 'no-basis',
  'panel-unrecognized': 'not-run',
  'panel-changed': 'not-run',
  'action-missing': 'not-run',
  'no-outcome': 'not-run',
  ok: '',
  'product-red': '',
}

/**
 * 查这张表。**表里没有的落点必须出声**，不许当成"没有来历"混进未跑——那正是批 AM 立"缺标签是一档红"
 * 要堵的那一格，只不过这次漏在映射那一层。
 *
 * @param {{code?:string, table?:Record<string,string>, causes?:Record<string,string>}} [opt]
 * @returns {{cause:string, known:boolean, inVocabulary:boolean, ok:boolean, note:string}}
 */
export function mapPanelStepCause({ code = '', table = PANEL_STEP_CAUSES, causes = SKIP_CAUSES } = {}) {
  const keys = Object.keys(causes)
  const known = Object.prototype.hasOwnProperty.call(table, code)
  const cause = known ? table[code] : ''
  const inVocabulary = cause === '' || keys.includes(cause)
  const bad = []
  if (!known) bad.push(`面板落点「${code || '（空）'}」不在映射表里：不许把它静默当成"没有来历"折进未跑（批 AM 那条缺标签红线就是给它准备的）`)
  if (known && !inVocabulary) bad.push(`映射表把「${code}」指到「${cause}」，而这个词表里没有（词表只有 ${keys.join(' / ')}）`)
  return {
    cause,
    known,
    inVocabulary,
    ok: bad.length === 0,
    note: bad.length ? bad.join('；') : `面板落点「${code}」→ ${cause === '' ? '不进未跑清单（绿或产品红都不许折成未跑）' : `来历「${causes[cause]}」`}`,
  }
}

/**
 * 在**别的 App 的面板树**里找那枚要选的条目（批 AP）。
 *
 * 三条从这轮侦察里量出来的规矩，每条都对应一次"看错就以为没有"：
 *   ① 文件条目的名字不住在 `text` 里，而在 `content-desc`（实测 `table-en.png, 14.94 kB, 07:54`）
 *      ——只按 `text` 找的那次探针就把它读成了"不在"（记忆里那条"按位置认元素要有按内容认的退路"，
 *      这里是它的镜像：**按内容认也要知道内容住在哪一个属性**）；
 *   ② 名字**开头**匹配才算条目：同一枚文件还会出现一条 `预览“table-en.png”文件`，那是预览入口，
 *      点它不会把 URI 交回我们 ⇒ 用 `startsWith` 而不是 `includes`；
 *   ③ 授权类节点绝不点：树里任何一处命中授权针（允许 / 全部允许 / 始终允许 / 仅限媒体 / ALLOW），
 *      都先回来告诉调用方"要授权"，由调用方按 `unauthorized` 收场（授权的主体是人，C-092）。
 *
 * **OEM 变体（2026-11-26 真机实测）**：`com.stepos.filemanager.picker.ExternalFilePickerActivity`
 * 把文件名放在 `text`（`content-desc` 为空），且没有 DocumentsUI 的 `打开文档 / 显示根目录`。
 * 因此 `allowText` 是**调用方按面板包名显式打开**的回退，默认关：默认仍只认 content-desc，
 * 不让一个泛泛的 text 命中把 DocumentsUI 的预览入口或标题点下去。回退同样用 `startsWith`。
 *
 * @param {{xml?:string, wantName?:string, allowText?:boolean, authNeedles?:string[]}} [opt]
 * @returns {{found:boolean, x:number, y:number, desc:string, via:string, authHit:string, nodes:number, candidates:number, note:string}}
 */
export function pickPanelTarget({ xml = '', wantName = '', allowText = false, authNeedles = ['允许', '全部允许', '始终允许', '仅限媒体', 'ALLOW'] } = {}) {
  const text = typeof xml === 'string' ? xml : ''
  const found = { found: false, x: -1, y: -1, desc: '', via: '', authHit: '', nodes: 0, candidates: 0, note: '' }
  if (!text.includes('<node') || !wantName) {
    return { ...found, note: '没有可解析的面板树或没交目标文件名：这一格读不出，不等于面板上没有' };
  }
  const chunks = text.split('<node').slice(1)
  const attr = (name, s) => {
    const m = new RegExp(`\\b${name}="([^"]*)"`).exec(s)
    return m ? m[1] : ''
  }
  const needles = Array.isArray(authNeedles) ? authNeedles : []
  let authHit = ''
  let candidates = 0
  let best = null
  for (const node of chunks) {
    const desc = attr('content-desc', node)
    const label = attr('text', node)
    const clickable = attr('clickable', node) === 'true'
    const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node)
    if (needles.some((n) => desc.includes(n) || (label && clickable && label.includes(n)))) {
      authHit = authHit || desc || label
    }
    /* DocumentsUI：文件名住在 content-desc（默认路径）。OEM 文件管理器：文件名住在 text，
     * 只在调用方按面板包名打开 allowText 时才认；两路都要求**开头**匹配，预览入口不命中。 */
    const descHit = desc.startsWith(wantName)
    const textHit = allowText && label.startsWith(wantName)
    if (descHit || textHit) {
      candidates++
      if (b && !best) best = { x: Math.round((+b[1] + +b[3]) / 2), y: Math.round((+b[2] + +b[4]) / 2), desc: descHit ? desc : label, via: descHit ? 'content-desc' : 'text' }
    }
  }
  const nodes = chunks.length
  if (authHit) {
    return { ...found, authHit, nodes, candidates, note: `面板上有需要授权的那一格（「${authHit.slice(0, 40)}」）：停在这里，不替用户点系统级允许按钮` };
  }
  if (!best) {
    return { ...found, nodes, candidates, note: `面板树里 ${nodes} 个节点、按 content-desc 前缀${allowText ? '（或 text 前缀）' : ''}「${wantName}」命中 ${candidates} 处：没找到可选条目（认不出≠没有，交给上一层分档）` };
  }
  return {
    found: true, x: best.x, y: best.y, desc: best.desc, via: best.via, authHit: '', nodes, candidates,
    note: `命中条目「${best.desc.slice(0, 46)}」→ 落点 ${best.x},${best.y}（按 ${best.via} 前缀认，不按 includes；同名候选 ${candidates} 处，取第一条）`,
  }
}

/**
 * 归因层的**接线状态**自己也要出声（批 AF）。
 *
 * 带开关的判据不许静默跳过（记忆里那条"带开关的判据要宣布跳过"）：这一层现在**故意**没有调用点
 * （真机暂缓），所以静态判据只能钉两件事——它被导出、且在台账里登记；而"接线与否"必须由它自己
 * 报成一个可读的数，等到真有人接线那一天，`wired` 从 0 变成 1 是**看得见的变化**，不是某天突然发现
 * "原来这条路一直没跑过"。
 */
export function judgePanelWiring({ exported = false, registered = false, callSites = 0, declared = false } = {}) {
  const bad = []
  if (!exported) bad.push('归因层不在 device-guard 里（要么被搬回脚本行文，要么被删了）')
  if (!registered) bad.push('judgeExternalPanelStep 没登记进 JUDGMENTS：数不到这把尺子，等于它不存在')
  if (callSites === 0 && declared !== true) bad.push('外部面板动线一个调用点都没有，而**没有任何地方宣布这件事**：未接线与"接了但坏"必须在产物里长得不一样')
  return {
    ok: bad.length === 0,
    wired: callSites > 0,
    callSites,
    why: bad.join('；') || (callSites > 0
      ? `外部面板动线接了 ${callSites} 处调用（归因由纯层给）`
      : '本层**尚未接线**（真机暂缓）：这是宣布过的未跑，不是通过'),
  }
}

/**
 * 「这条判据这一轮没跑」要说第二遍（批 AJ · 尺子①）。
 *
 * 为什么要有这把尺子：真机第十一轮（2026-11-02）的汇总里有一句
 * `[!] 有 4 条既没跑也没人宣布跳过` —— D-090 / D-110 / D-111 / D-121。它们不是判据红，
 * 是**记账缺口**：判据只写在 `if (上游给了东西) { record(...) }` 那一支里，上游没给就整块跳过，
 * 于是这一格既不进 `results`、也没进 `skippedGroups`。汇总的分母仍然数它（期望集），可产物里
 * 没有一行解释——读的人只能看到"N / 135"，看不到"这 4 格本轮压根没被尝试过"。
 * 这与**分母缩水**（D5-T-069）是同一件事的两面：跳过不宣布，等于把一次故障读轻一档。
 *
 * 判的是什么形状：某条期望集里的判据，它的**每一个**调用点（`record(` / `evidence(` /
 * `shotRecord(`）都落在一条顶层 `if` 的体内，而全文件没有任何 `skipGroup` 名单点过它的名。
 * 不判的：前置守卫（`gate`，不参与期望集，由调用方从名单里剔除）；只要有一个无条件调用点，
 * 这一格本轮一定进账，就不算缺口；两条互斥分支各自 record 同名判据也算无条件（不进欠账）。
 *
 * 为什么尺子住这里而不是脚本行文里：它要在离线 CI 上正反两试（固定输入 + 变异），
 * 连着设备就没法证"删掉一条宣布，它必须变红"（与 judgePresence 同族，EX-11 第 1 步）。
 *
 * @param {{source?:string, expectedTitles?:string[]}} [opt] source 必须是**已剥注释**的 device-check 源码
 * @returns {{ok:boolean, blocks:number, sites:number, announced:number, unannounced:string[], note:string}}
 */
/**
 * 把 JS **正则字面量**遮成同长度空格（字符串与模板串原样保留，索引一一对齐）。
 *
 * 为什么要这一步：下面那台括号机只认引号，而 `/['"]/`、`/text="([^"]*)"/` 这类正则里
 * 天生有落单的引号——不遮，它从那个引号起把后半截当字符串一路吞下去，`}` 也跟着被吞，
 * 于是同一条 `if (...) {` 的体内范围有两种坏法：①配上几百行之外，把后面的**顶层**判据
 * 错报成"只在分支里进账"；②压根配不上、整条 range 被丢弃，欠账就此隐身。
 * 批 BN 第三、四刀删掉设置页那两格取证时撞上的正是①：同一条 range 在改动前"扫到文件尾"、
 * 改动后"配上第 4054 行"，而它盖住的 D-086 / D-087 一直是顶层语句——**红的是尺子的取样形状，
 * 不是产品**。HEAD 那一版也不是"对"，只是恰好坏在隐身那一侧（②），所以这次一定要固定输入
 * 把两侧都钉住，而不是把红归给邻居。
 *
 * 边界照实说：同一台括号机在 `judgeCaptureGate` 里还有一份（它那一份连引号都不看，只数括号），
 * 本批没动它——它今天没产生误判，改它要另配固定输入，不能顺手把邻居的读数形状一起换掉。
 *
 * 判"这里是不是正则"沿用本仓取词那条同一约定（**M3-C-066**）：`/` 前面是 `( , = : [ ! & | ? { ;`
 * 或文件开头才算开；除法 `a / b` 前面是标识符，不会误判。已知局限：`(a) / (b)` 这种右括号紧跟
 * 除号会被当成正则开头——本仓的取证脚本里没有这种形状，出现时改写成变量。
 */
function maskRegexLiterals(text) {
  const s = String(text ?? '')
  const out = s.split('')
  let q = null
  let prev = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) {
      if (c === '\\') { i++; continue }
      if (c === q) q = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') { q = c; prev = c; continue }
    if (c === '/' && (prev === '' || /[=(,:[!&|?{;]/.test(prev))) {
      let j = i + 1
      let cls = false
      let closed = false
      while (j < s.length) {
        const x = s[j]
        if (x === '\\') { j += 2; continue }
        if (x === '\n') break
        if (cls) { if (x === ']') cls = false; j++; continue }
        if (x === '[') cls = true
        else if (x === '/') { closed = true; break }
        j++
      }
      if (closed) {
        for (let k = i; k <= j; k++) out[k] = ' '
        let m = j + 1
        while (m < s.length && /[a-z]/i.test(s[m])) { out[m] = ' '; m++ }
        i = m - 1
        prev = '/'
        continue
      }
    }
    if (!/\s/.test(c)) prev = c
  }
  return out.join('')
}

export function judgeConditionalAccounting({ source = '', expectedTitles = [] } = {}) {
  const src = String(source)
  const scan = maskRegexLiterals(src)
  const need = new Set(expectedTitles ?? [])
  const bad = []
  if (need.size === 0) return { ok: false, blocks: 0, sites: 0, announced: 0, unannounced: [], note: '期望集是空的：这条尺子在空转（读不到台账不等于没有判据）' }
  if (src.length < 120) return { ok: false, blocks: 0, sites: 0, announced: 0, unannounced: [], note: `源码只有 ${src.length} 字：拿半截样本比锚点，红绿都不作数` }

  /** 从 `{` 起做括号配对，跳过字符串里的括号；返回匹配的 `}` 下标（找不到 = -1）。 */
  const matchBrace = (open) => {
    let depth = 0
    let q = null
    for (let i = open; i < scan.length; i++) {
      const c = scan[i]
      if (q) {
        if (c === '\\') i++
        else if (c === q) q = null
        continue
      }
      if (c === "'" || c === '"' || c === '`') { q = c; continue }
      if (c === '{') depth++
      else if (c === '}') { depth--; if (depth === 0) return i }
    }
    return -1
  }
  /* 位置与标题一起要：下面按"每个调用点是否落在条件体内"算欠账。
   * `evidence('T', judgePresence/coverList(...), '…（本轮采集失效）')` 这一形**自带出口**：
   * item 是 invalid 时它内部就调 skipGroup（见 device-check 的 evidence 实现），所以它不会
   * 静默消失。认这个契约（与 ci-probe 的 frame-geometry 规则⑤同一口径："用了三态判定，组名就必须
   * 挂本轮采集失效"），否则今后每加一个三态 evidence 都得再手写一份字面名单，
   * 而"补了名单却没说为什么补"正是尺子逼人犯的第二个错。 */
  const sites = [...scan.matchAll(/(record|evidence|shotRecord|recordSeen|recordGone)\(\s*'([^']+)'/g)]
  if (sites.length === 0) return { ok: false, blocks: 0, sites: 0, announced: 0, unannounced: [], note: '一个判据调用点都没扫到：尺子在空转，先确认调用点的写法还在不在' }

  // ① 条件体的覆盖范围（列 0 的 `if (` / `} else {` / `} else if (`）。
  //     `else` 那一支同样是条件体：判据只写在 else 里，条件不成立时它同样一次都不进账——
  //     不认这一支的话，"把判据挪进 else"就成了绕过这条尺子的现成走法（第十一轮的 D-084 正是这个形状）。
  const ranges = []
  for (const m of scan.matchAll(/^(?:if \([^{]*\) \{|\} else(?: if [^{]*)? \{)/gm)) {
    const open = m.index + m[0].length - 1
    const close = matchBrace(open)
    if (close < 0) continue
    ranges.push([open + 1, close])
  }
  const inConditional = (index) => ranges.some(([a, b]) => index >= a && index <= b)
  // ② 全文件宣布过的判据（任一 skipGroup 的字面数组名单里出现即算；
  //    "另一条顶层语句里宣布" 与 "else 里宣布" 在这件事上等价）。
  const arrays = new Map()
  for (const m of scan.matchAll(/const ([A-Za-z_$][\w$]*) = \[([\s\S]*?)\];/g)) {
    arrays.set(m[1], [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]))
  }
  const announced = new Set()
  for (const m of scan.matchAll(/skipGroup\(\s*(?:'[^']*'|[A-Za-z_$][\w$]*)\s*,\s*(\[[^\]]*\]|[A-Za-z_$][\w$]*)\s*(?:\.slice\((\d+)\))?/g)) {
    let list = m[1].startsWith('[') ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : arrays.get(m[1])
    if (!list) continue // 认不出的名单不归这把尺子管（台账那把会红），这里不许把已宣布的格子误报成欠账
    for (const t of (m[2] ? list.slice(Number(m[2])) : list)) announced.add(t)
  }
  // ③ 欠账 = 期望集里、有调用点、**每个**调用点都被条件分支包着且都不自带出口、且没人宣布过。
  const byTitle = new Map()
  for (const m of sites) {
    const win = scan.slice(m.index, m.index + 900)
    /* `recordSeen` / `recordGone` 由构造保证有出口（体内就是 evidence + 三态判定），不需要在调用点
     * 附近找 judgePresence 字样；`evidence(...)` 那一形还得当场验一遍窗口里确实走了三态判定。 */
    const selfAnnouncing = (m[1] === 'recordSeen' || m[1] === 'recordGone') ||
      (m[1] === 'evidence' && /judgePresence\(|coverList\(/.test(win) && /（本轮采集失效）/.test(win))
    if (!byTitle.has(m[2])) byTitle.set(m[2], [])
    byTitle.get(m[2]).push(inConditional(m.index) && !selfAnnouncing)
  }
  const unannounced = [...byTitle.entries()]
    .filter(([t, conditional]) => need.has(t) && conditional.every(Boolean) && !announced.has(t))
    .map(([t]) => t)
  if (unannounced.length) {
    bad.push(`${unannounced.length} 条判据只在条件分支里进账、却没人宣布它们没跑：${unannounced.join(' ｜ ')}`)
  }
  return {
    ok: bad.length === 0,
    blocks: ranges.length,
    sites: sites.length,
    announced: announced.size,
    unannounced,
    note: bad.length ? bad.join('；')
      : `带判据的顶层条件分支 ${ranges.length} 处、调用点 ${sites.length} 个、宣布名单 ${announced.size} 条 ⇒ 没有"没跑却没人说"的格子`,
  }
}

/**
 * 采证失效的闸门不许引用它自己正在判的那个量（批 AJ · 尺子②）。
 *
 * 真机第十一轮的 D-089 写的是 `found: collapsed, captureFailed: collapsed && captureFailed()`。
 * `judgePresence` 在 `found` 为真时**先返回通过**，根本不看第二个字段；为假时那个字段必然也是假。
 * 于是这道闸门两种结局都不触发——它只在"已经判成绿"的时候才有权说"没采到"，
 * 而那一句永远轮不到。后果不是难看：采不到树被写成产品缺陷（第十一轮报的正是这一句）。
 * 这一形不是笔误能解释的：写的人想防的是"凭没采到凑出来的绿"，而它防住的其实是唯一一种**真**缺口。
 *
 * 判的是形状，不是文件名：`captureFailed:` 的值等于 `found:` 的那个标识符本身，或等于
 * `<同一个标识符> && captureFailed()` ⇒ 死闸门。`!X && captureFailed()`（只在没读到时才谈未跑）
 * 与 `A === '' || (!B && captureFailed())` 都是活的，不算。
 *
 * @param {{source?:string}} [opt]
 * @returns {{ok:boolean, presenceSites:number, dead:string[], note:string}}
 */
export function judgeCaptureGate({ source = '' } = {}) {
  const src = String(source)
  const dead = []
  /** 取一个对象字面量的**顶层**字段值（按深度 0 的逗号切分）。 */
  const topLevelField = (body, name) => {
    let depth = 0
    let q = null
    const parts = []
    let start = 0
    for (let i = 0; i < body.length; i++) {
      const c = body[i]
      if (q) {
        if (c === '\\') i++
        else if (c === q) q = null
        continue
      }
      if (c === "'" || c === '"' || c === '`') { q = c; continue }
      if (c === '{' || c === '[' || c === '(') depth++
      else if (c === '}' || c === ']' || c === ')') depth--
      else if (c === ',' && depth === 0) { parts.push(body.slice(start, i)); start = i + 1 }
    }
    parts.push(body.slice(start))
    for (const p of parts) {
      const m = new RegExp(`^\\s*${name}\\s*:`).exec(p)
      if (m) return p.slice(m[0].length).trim()
    }
    return null
  }
  let sites = 0
  for (const m of src.matchAll(/judgePresence\(\s*\{/g)) {
    const open = m.index + m[0].length - 1
    let depth = 0
    let close = -1
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++
      else if (src[i] === '}') { depth--; if (depth === 0) { close = i; break } }
    }
    if (close < 0) continue
    sites++
    const body = src.slice(open + 1, close)
    const found = topLevelField(body, 'found')
    const cap = topLevelField(body, 'captureFailed')
    if (!found || !cap) continue
    /* 把活闸门焊成常量也是同一种失效，只是方向相反：
     * `false` ⇒ 采不到永远成红（第十一轮 D-084/093 那一形）；`true` ⇒ 真缺陷永远按未跑放行。 */
    if (cap === 'false' || cap === 'true') {
      dead.push(`captureFailed: ${cap}（写死的常量）⇒ 这道闸门${cap === 'false' ? '恒不触发：采不到树一律记成产品缺陷' : '恒触发：真缺陷也能按"没采到"放行'}`)
      continue
    }
    const ident = /^([A-Za-z_$][\w$]*)$/.exec(found)
    if (!ident) continue
    const name = ident[1]
    if (cap === name || cap === `${name} && captureFailed()`) {
      dead.push(`found: ${name} 而闸门写成 captureFailed: ${cap} ⇒ 这一句只在判成绿时才"有效"，判不成绿时它恒为假（采不到被写成产品缺陷）`)
    }
  }
  if (sites === 0) return { ok: false, presenceSites: 0, dead, note: '一个 judgePresence 调用点都没扫到：这条尺子在空转' }
  return {
    ok: dead.length === 0,
    presenceSites: sites,
    dead,
    note: dead.length ? dead.join('；') : `${sites} 处 judgePresence 的采集失效闸门都是活的（没有"用自己的结论当自己的闸门"那种写法）`,
  }
}

/**
 * "该不见的真的不见了"那一面的三态判定（批 AK）。
 *
 * 为什么 `judgePresence` 顶替不了它：`judgePresence` 在 `found` 为真时**先返回通过、根本不看
 * `captureFailed`**——这对"读到了就算数"那一面是对的。但有一类判据的**绿**建立在"某段文本
 * **不在**树里"上（收起的卡内明细不该在场、折叠掉的内置能力不该露在目录里、"还差第 N 步"那句提示
 * 该消失）。这种绿拿冻结的一帧照样能给：那一帧本来就可能滚过了那一块 ⇒ **采不到被写成通过**，
 * 方向比假红更坏（假红至少有人来问，假绿没人来问）。
 *
 * 所以这里把信任规则写成镜像：**在场可信，缺席不可信**——
 *   · 没缺席（该不见的还见着）⇒ `failed`，这是产品缺陷，与采没采到无关；
 *   · 缺席 + 本轮采证失效 ⇒ `invalid`（"没采到"不能当成"已消失"）；
 *   · 缺席 + 树是活的 ⇒ `passed`。
 *
 * @param {{absent?:boolean, captureFailed?:boolean, note?:string, staleNote?:string}} [opt]
 * @returns {{ok:boolean, state:'passed'|'failed'|'invalid', note:string}}
 */
export function judgeAbsence({ absent = false, captureFailed = false, staleFrameRisk = false, note = '', staleNote = '' } = {}) {
  if (!absent) {
    /* 批 AY（**D5-T-289**）：镜像那一侧的漏网形。第十五轮 `D-056` 红在「提示还在，说明选中没生效」，
     * 可那一帧与**点选之前**那一帧逐字相同——树根本没更新，"还在"不能归因成"现在还在"。
     * 批 AK 立"在场可信，缺席不可信"时只修了一半：**测的是"我这个动作有没有改变界面"的判据，
     * 要求那一帧是动作之后**变过的**帧**，无论读到的是在场还是缺席。 */
    if (staleFrameRisk) {
      return { fromFrame: true,
        ok: false,
        state: 'invalid',
        note: staleNote || '这一帧与动手前那一帧逐字相同 ⇒ 树没更新，读到的是旧现场，不能当成"动作没生效"',
        cause: 'capture',
      }
    }
    return { fromFrame: true, ok: false, state: 'failed', note }
  }
  if (captureFailed) {
    return { fromFrame: true,
      ok: false,
      state: 'invalid',
      note: staleNote || '这一帧里它确实不在，但本轮出现过"屏在变、树不变"——采不到不能当成"已消失"',
      cause: 'capture', // 批 AL：与 judgePresence / coverList 同一档来历
    }
  }
  return { fromFrame: true, ok: true, state: 'passed', note }
}

/**
 * 步骤计数 ↔ 引擎台账行数**并列说破差额**（批 AY，立案 **D5-T-289** 同族 / D7 `T-LEDGER-WINDOW-1`）。
 *
 * 立案的现场（真机第十五轮）：同一轮里三句读数同时在场——
 *   · `[采证] 引擎台账：日档 4 份共 166 行（起读时 166 行） · 钟差 15s · 这一窗内 0 行`；
 *   · `[ok] D-023 智能体自动出报告 —— 报告 2013 字 · 调用 4 步 · 失败 0 步`；
 *   · `[ok] D-122 …「模型调用」读作「32 次（成 32 / 败 0）」`（累计）。
 * 三句都绿，合在一起像矛盾，而**没有任何一处产物把它们并排放在一起过**。
 *
 * 这一步**只并列、不判结论**（D7 那一行写明了第一步是什么）：范围口径还没由任何一侧声明——
 * 累计 32 与窗内 0 本来就该不同，"4 步"是引擎的执行步数而不是模型调用次数，也可能引擎重启后
 * 换了新的日档而读档名单还停在启动那一刻见过的那几份。这些都要**先有并列的读数**才谈得上分辨。
 * 状态词表：`aligned`（窗内行数与步骤计数相等）/ `gap`（不等，把差额与五个数一起交出）/
 * `unreadable`（关键数没读到 ⇒ 这一格没被观察过，不说一致也不说矛盾，**C-040**）。
 */
export function judgeLedgerWindow({ dailyFiles = null, rowsBefore = null, rowsAfter = null, inWindow = null, stepCount = null, clockJudged = true } = {}) {
  const n = (v) => (Number.isFinite(v) ? v : null)
  const files = n(dailyFiles)
  const before = n(rowsBefore)
  const after = n(rowsAfter)
  const win = n(inWindow)
  const steps = n(stepCount)
  const parts = [
    `日档 ${files === null ? '（读不出）' : files} 份`,
    `总行数 ${before === null || after === null ? '（读不出）' : `${before}→${after}（增量 ${after - before}）`}`,
    `窗口内 ${win === null ? (clockJudged ? '（读不出）' : '（钟差读不出 ⇒ 没算窗）') : `${win} 行`}`,
    `界面那一步报的"调用 ${steps === null ? '（没读到）' : `${steps} 步`}"`,
  ].join(' · ')
  if (clockJudged !== true || win === null || steps === null) {
    return { state: 'unreadable', note: `${parts}——这一格没被观察过（钟差、窗内行数或步骤计数缺一个），不说一致也不说矛盾` }
  }
  const delta = win - steps
  return delta === 0
    ? { state: 'aligned', note: `${parts}——两个数相等（但**相等不等于同义**：一个是引擎台账行数、一个是界面报的执行步数）` }
    : { state: 'gap', note: `${parts}——差额 ${delta > 0 ? `+${delta}` : delta}；本轮不判谁错：累计与窗内本就该不同，而"步"与"调用次数"是不是同一件事没有任何一侧声明过（要先有并列读数才谈得上分辨）` }
}

/**
 * 同一轮的记账一致性（批 AY，立案 **D5-T-289** / D7 `T-CAPTURE-BOOKING-1`）：
 * **同一现场只许有一种记账**。第十五轮那份产物里 `[采证分档]` 承认冻结 24 帧、21 格按"采不到"入账，
 * 而同一轮 `D-056`／`D-058`／`D-061`／`D-062`／`D-063` 把同一窗里的事报成了**产品红**——
 * 区别只在有没有走三态出口。被污染的不是那五条读数，是**下一轮对回归的判断力**。
 *
 * 四档互不合并：
 *   · `no-freeze` —— 本轮一次冻结帧都没有 ⇒ 界面判据的红都取自活帧，不存在两种记账并存；
 *   · `consistent` —— 有冻结，而取自界面帧的那些格全部按通过/未跑入账，没有一格在同一现场报成红；
 *   · `mixed` —— 有冻结且有格报红 ⇒ **点名是哪几格**（红不折进未跑，也不替它编成因）；
 *   · `unreadable` —— 冻结计数读不出：这一格没被观察过，不说一致也不说矛盾（**C-040**）。
 */
export function judgeCaptureBooking({ staleFrames = 0, frameTitles = [], failedTitles = [], foldedTitles = [] } = {}) {
  /* `null` / `undefined` / 空串是**没读到**，不是 0——`Number(null)` 恰好是 0，
   * 所以这一档必须显式判，否则"冻结计数读不出"会掉进"本轮没有冻结帧"那条结论里（固定输入抓到的一次）。 */
  const st = Number(staleFrames)
  if (staleFrames === null || staleFrames === undefined || staleFrames === '' || !Number.isFinite(st) || st < 0) {
    return { ok: false, state: 'unreadable', violators: [], frameCount: 0, note: `冻结帧数读不出（${String(staleFrames)}）：这一格没被观察过，不说一致也不说矛盾` }
  }
  const failed = new Set(Array.isArray(failedTitles) ? failedTitles : [])
  const frames = Array.isArray(frameTitles) ? frameTitles : []
  const violators = frames.filter((t) => failed.has(t))
  /* A2（批 CT-1-pre）：回灌上线后「帧判据的红」会被搬进未跑账 ⇒ 只看"还有没有红"的这一格
   * 会**永远为真**（只查反方向的判据在前提不成立时安静给绿）。这里补三档正向锁：
   * 折了什么、有没有越权折、没有冻结凭什么折。
   * 原有四档（unreadable / no-freeze / consistent / mixed）的语义与既有固定输入一字未改。 */
  const foldedSet = new Set(Array.isArray(foldedTitles) ? foldedTitles : [])
  const foldedInFrames = frames.filter((t) => foldedSet.has(t))
  const overFold = [...foldedSet].filter((t) => !frames.includes(t))
  if (overFold.length) {
    return {
      ok: false, state: 'over-fold', violators: overFold, frameCount: frames.length,
      note: `回灌折了名册之外的 ${overFold.length} 格（${overFold.slice(0, 3).join('、')}）：`
        + '只准折取自界面帧的红，折别的就是把非采集问题的红洗成未跑（万能豁免那一形）',
    }
  }
  if (foldedSet.size && st === 0) {
    return {
      ok: false, state: 'fold-without-freeze', violators: [...foldedSet], frameCount: frames.length,
      note: `本轮没有任何冻结帧证据，却折掉了 ${foldedSet.size} 格红 ⇒ 回灌退化成「每轮都有理由不红」`,
    }
  }
  if (st === 0) {
    return { ok: true, state: 'no-freeze', violators: [], frameCount: frames.length, note: `本轮没有冻结帧 · 取自界面帧的判据 ${frames.length} 格 ⇒ 这一格要防的"同一现场两种记账"没在场` }
  }
  if (foldedInFrames.length && !violators.length) {
    return {
      ok: true, state: 'folded', violators: [], frameCount: frames.length, folded: foldedInFrames.length,
      note: `冻结 ${st} 帧 · ${foldedInFrames.length} 格取自界面帧的红已按未跑入账（那一帧无法自证是活的）。`
        + '**降级不是赦免**：这些格要在没有冻结的那一轮复跑才能定产品红。',
    }
  }
  return violators.length === 0
    ? { ok: true, state: 'consistent', violators: [], frameCount: frames.length, note: `冻结 ${st} 帧 · 取自界面帧的 ${frames.length} 格全部按通过或未跑入账，没有一格在同一现场报成产品红` }
    : { ok: false, state: 'mixed', violators, frameCount: frames.length, note: `冻结 ${st} 帧，却有 ${violators.length} 格界面帧判据记成产品红：${violators.join(' / ')}——同一现场两种记账（D5-T-289）：要么补三态出口，要么证明那一帧是活的` }
}

/**
 * 红话写着"界面上没读到"，却没声明自己取自界面帧——采集失效在场时，这就是**第二种记账**（批 BC，立案 **D5-T-310**）。
 *
 * 为什么还要这一格：批 BB 把折叠接上了 `record` / `evidence` / `shotRecord` 三条道，但它只能折**名册上有的**标题。
 * 名册靠 `recordSeen` / `recordGone` / `shotRecord` 自动填，而一条新的两态 `record` 若走的是
 * "分支里被置位的旗标"那一形（第十七轮作废件里的 `D-051` 就是），静态解析看不见它，它就不在名册上——
 * 于是"零漏网"的绿灯与"红在别的时刻"可以同时成立（**D5-T-307** 的余集，D7 `T-FOCUS-FOLD-2`）。
 * 与其把静态解析器写得更聪明（那是无边界的活），不如加一条**运行时**的自证：
 * 本轮既然承认过采集失效，那所有"红话说的是屏幕上没看到"的格都必须**要么在名册上、要么写明来历**。
 *
 * 四档（词表唯一权威在这里）：
 *   · `no-capture` —— 本轮一个采集失效的因都没有 ⇒ 这一格要防的形状没在场（照样报分母，防"没在看"冒充"没问题"）；
 *   · `clean` —— 有因，而所有像界面观察的红都在名册上（它们会被折叠或按未跑入账，不会同时留在红里）；
 *   · `undeclared` —— 有 N 条红话像界面观察却不在名册上 ⇒ **红，逐条点名**；
 *   · `unreadable` —— 两个因都读不出（冻结帧数与外来前台次数都是"没读到"）：没观察过 ≠ 观察到了否（**C-040**）。
 *
 * 判定用的是**红话的形状**而不是标题名单，所以它天生是启发式：因此 ① 词表只住这一处、② note 里必须交出
 * "数了几条红 / 几条像界面观察 / 几条在册"三个数（**M3-C-123**），③ 只在"本轮确实有采集因"时才判红——
 * 协议类判据的红话（"应答不是一个对象""读不到那个键"）不吃这套词表，误报面积被这两条夹住。
 */
const FRAMEISH_NOTE_RE = /没把它采进树|没被采进树|没进树|没在这一?帧里读到|不在屏上|没滑进?屏|滑到页面?底也没|界面上(没有|没画|没写|找不到)|屏上没有|这一页没画出|没采进树/

export function judgeRedSourceDeclaration({ reds = [], declared = [], causes = {} } = {}) {
  const list = (Array.isArray(reds) ? reds : []).filter((r) => r && typeof r.title === 'string')
  const names = new Set(Array.isArray(declared) ? declared : [])
  /* `Number(null) === 0`：直接 isFinite 会把"没记到"当成"零次"，于是"这一轮根本没采过帧"会被读成
   * "本轮没有采集失效"——**M3-C-079 / D5-T-247** 那一族，`judgeCaptureBooking` 已经为此显式挡过一回，
   * 这条新判据第一版又踩了同一个坑（冒烟 E 组当场读到 `no-capture` 而不是 `unreadable`）。 */
  const numOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v))
  const st = numOrNull(causes?.staleFrames)
  const ff = numOrNull(causes?.focusForeign)
  const stKnown = st !== null
  const ffKnown = ff !== null
  if (!stKnown && !ffKnown) {
    return { ok: false, state: 'unreadable', suspects: [], redCount: list.length, frameishCount: 0, declaredCount: 0,
      note: `冻结帧数（${String(causes?.staleFrames)}）与外来前台次数（${String(causes?.focusForeign)}）都读不出：本轮有没有采集失效判不了，这一格不下结论` }
  }
  const capturePresent = (stKnown && st > 0) || (ffKnown && ff > 0)
  const frameish = list.filter((r) => FRAMEISH_NOTE_RE.test(String(r.note ?? '')))
  const suspects = frameish.filter((r) => !names.has(r.title))
  const parts = `红 ${list.length} 条 · 红话像界面观察 ${frameish.length} 条 · 其中在名册上 ${frameish.length - suspects.length} 条（名册共 ${names.size} 格）`
  /* 一个因读不出而另一个读得出时，**不许把读不出那个当 0**：说破是哪一半在撑这次判定。 */
  const half = (!stKnown || !ffKnown)
    ? `（其中${!stKnown ? '冻结帧数' : '外来前台次数'}读不出 ⇒ 本格的"有没有采集因"只由${!stKnown ? '外来前台' : '冻结帧'}那一半撑）`
    : ''
  if (!capturePresent) {
    /* 批 CF·2（**D7 `T-FOCUS-FOLD-2` 的余集**）：批 BC 的运行时自证只在"本轮承认过采集失效"时出声，
     * 正常轮里一条"红话写着屏幕上没看到、却不在界面帧名册上"的格子仍然静默。这里把它**取成读数**：
     * 没有采集因、却有嫌疑人 ⇒ 单独一档（`ok:true`，先出声不判红——正常轮的基线还没量过，
     * 直接判红会把协议类判据的措辞误伤成红）。攒够读数再决定要不要收紧；**不许**为了少几行而
     * 把判据硬塞进三态出口（批 AK 警告过的那一种失真）。 */
    if (suspects.length) {
      return { ok: true, state: 'no-capture-suspects', suspects: suspects.map((r) => r.title), redCount: list.length, frameishCount: frameish.length, declaredCount: names.size,
        note: `本轮没有读到采集失效的因（冻结 ${stKnown ? `${st} 帧` : '读不出'} · 外来前台 ${ffKnown ? `${ff} 次` : '读不出'}${half}），却有 ${suspects.length} 格的红话写着"屏幕上没看到"而它不在界面帧名册上：${suspects.map((r) => r.title).join(' / ')}——${parts}。这一档**先取读数**（正常轮的"未声明"不再静默）：要么让它走三态出口，要么把"这条的红为什么与界面无关"写进它的 note；基线攒够之前不判红` }
    }
    return { ok: true, state: 'no-capture', suspects: [], redCount: list.length, frameishCount: frameish.length, declaredCount: names.size,
      note: `本轮没有读到采集失效的因（冻结 ${stKnown ? `${st} 帧` : '读不出'} · 外来前台 ${ffKnown ? `${ff} 次` : '读不出'}${half}）⇒ 这一格要防的"红与采不到同时成立"没在场；${parts}` }
  }
  return suspects.length === 0
    ? { ok: true, state: 'clean', suspects: [], redCount: list.length, frameishCount: frameish.length, declaredCount: names.size,
      note: `有采集失效的因，而所有像界面观察的红都在名册上（要么已按未跑折走，要么焦点证明过前台是我们）；${parts}` }
    : { ok: false, state: 'undeclared', suspects: suspects.map((r) => r.title), redCount: list.length, frameishCount: frameish.length, declaredCount: names.size,
      note: `本轮承认过采集失效，却有 ${suspects.length} 格的红话写的是"屏幕上没看到"而它不在界面帧名册上：${suspects.map((r) => r.title).join(' / ')}——${parts}。`
        + '要么让它走三态出口（`recordSeen` / `recordGone` / `shotRecord` 会自动登记），要么把"这条的红为什么与前台无关"写进它的 note 并在这里点名（D5-T-310）' }
}

/**
 * 凡取值来自**界面帧**的判据，都不许用两态 `record`（批 AK 的通用尺子）。
 *
 * 为什么不能只靠"本轮修的那几条"：批 AJ 那四条红是第十一轮**先响**的那四条，不是全部——
 * 同一形状（红话里写的是"没看到 / 不在屏上"）在步 ⑪⑫⑮ 还有一片，只是那些轮次运气好没冻到那几帧。
 * 逐条钉文案守不住这一族（M3：判据钉意图不钉实现字符串），所以这里钉**取数来历**：
 * ① 先算出哪些变量的值是界面帧（`uiDump()` / `reveal*()` 的直接返回，以及 `await reveal(...)`）；
 * ② 每条 `record('T', COND, NOTE)` 的 COND（或它引用的那一层标识符的定义右侧）里，
 *    只要出现"对界面帧做观察"（`<帧>.includes(` / `<帧>.match(` / `findNodes(<帧>` / `findEditors(<帧>`），
 *    而这条语句本身没走 `judgePresence` / `coverList` / `judgeAbsence` ⇒ 记一名。
 * 读引擎侧值的（HTTP 应答、`/health`、pid、`run-as ls`、`dumpsys`）不在名单里——**这一条不是"全仓都得三态"**，
 * 只禁"拿一次采样的形状去指控产品"那种混用。
 *
 * @param {{source?:string}} [opt] 已剥注释的 device-check 源码
 * @returns {{ok:boolean, frameVars:number, records:number, offenders:string[], note:string}}
 */
export function judgeFrameEvidence({ source = '' } = {}) {
  const src = String(source)
  /* ① 界面帧变量：被 `uiDump()` 或 `reveal*()` 直接赋值过的名字。 */
  const frameVars = new Set()
  for (const m of src.matchAll(/(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(uiDump|reveal|revealTop|revealBottom|revealSweep|coverRevealFrames)\s*\(/g)) {
    frameVars.add(m[1])
  }
  for (const m of src.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(uiDump|reveal|revealTop|revealBottom|revealSweep)\s*\(/g)) {
    frameVars.add(m[1])
  }
  if (frameVars.size === 0) return { ok: false, frameVars: 0, records: 0, offenders: [], note: '一个界面帧变量都没认出来：这条尺子在空转（取帧入口改名了？）' }
  const alt = [...frameVars].map((v) => v.replace(/[$]/g, '\\$')).join('|')
  /** 两种"对界面帧做观察"：直接在帧上取文本，或把帧交给定位 helper。
   *  批 BB 把词表补上 `matchAll` / `split`：真机第十七轮（作废件 `wr17-1-run.txt`）现读到 `D-038` 的红
   *  发生在"前台不是本应用（com.wanderingwhale.app）"的时刻，而它的取数是
   *  `cardFrame.matchAll(/自带 (\d+) 个工具/g)` —— 词表里少这一个方法名，这一形就在这把尺子的**盲区里**
   *  报成了"漏网 0"（与批 BA 的 **D5-T-306** 同族：射程不足而报零，比不报更坏）。 */
  const dotRe = new RegExp(`\\b(?:${alt})\\b\\s*\\.\\s*(?:includes|match|matchAll|split|indexOf|search)\\s*\\(`)
  const callRe = new RegExp(`(?:findNodes|findEditors|findFollowupEditor|tapNode|anchorHit|shotRecord)\\(\\s*(?:\\b(?:${alt})\\b|await\\s+reveal)`)
  /** 一段表达式里是否存在"对界面帧做观察"。 */
  const observesFrame = (expr) => !!expr && (dotRe.test(expr) || callRe.test(expr))
  /** 取一条 `fn('标题', …)` 调用的完整语句文本（括号配平，跳过字符串）。 */
  const statementAt = (openParen) => {
    let depth = 0
    let q = null
    for (let i = openParen; i < src.length; i++) {
      const c = src[i]
      if (q) {
        if (c === '\\') i++
        else if (c === q) q = null
        continue
      }
      if (c === "'" || c === '"' || c === '`') { q = c; continue }
      if (c === '(') depth++
      else if (c === ')') { depth--; if (!depth) return src.slice(openParen + 1, i) }
    }
    return ''
  }
  /** 按深度 0 的逗号切参数。 */
  const splitArgs = (body) => {
    const parts = []
    let depth = 0
    let q = null
    let start = 0
    for (let i = 0; i < body.length; i++) {
      const c = body[i]
      if (q) {
        if (c === '\\') i++
        else if (c === q) q = null
        continue
      }
      if (c === "'" || c === '"' || c === '`') { q = c; continue }
      if (c === '(' || c === '{' || c === '[') depth++
      else if (c === ')' || c === '}' || c === ']') depth--
      else if (c === ',' && depth === 0) { parts.push(body.slice(start, i)); start = i + 1 }
    }
    parts.push(body.slice(start))
    return parts
  }
  /* token 过滤名单：条件表达式里这些词不是"某个判据变量的定义"，不必去找它的右侧。 */
  const SKIP_TOKENS = ['true', 'false', 'null', 'undefined', 'length', 'includes', 'match', 'indexOf',
    'some', 'every', 'filter', 'map', 'join', 'Boolean', 'String', 'Number', 'Array', 'Object', 'Math',
    'RegExp', 'slice', 'trim', 'replace', 'split', 'concat', 'toLowerCase', 'toUpperCase', 'padStart',
    'sort', 'flat', 'push', 'test', 'exec']
  const offenders = []
  /** 每条被判的判据留下定罪链（人复核误报时不必再手抄一份解析器）。 */
  const chains = new Map()
  let records = 0
  for (const m of src.matchAll(/\brecord\(\s*'([^']+)'/g)) {
    records++
    const open = src.indexOf('(', m.index)
    const body = statementAt(open)
    const args = splitArgs(body)
    const cond = (args[1] ?? '').trim()
    if (!cond || /judgePresence\(|coverList\(|judgeAbsence\(|recordSeen\(|recordGone\(/.test(body)) continue
    let hit = observesFrame(cond)
    /* 一层间接：条件里引用的标识符，看它**最近一次在前面**的定义右侧是什么。
     * 为什么强调"最近在前面"：`marker`、`n`、`frame` 这类名字在文件里被反复复用，
     * 把全文件同名赋值都算进来会让协议类判据（读 sidecar、读 HTTP）被误记成帧观察——
     * 那种误报会把"给不需要三态的判据硬套三态"变成必然，而这条尺子的前提是**只禁混用**。
     * 箭头参数（`.every((n) => …)` 里的 n）在条件里就地绑定，一律不参与解析。 */
    if (!hit) {
      /* 一层间接：条件里引用的标识符，看它**最近一次在前面**的定义右侧是什么。
       * 为什么强调"最近在前面"：`marker`、`n`、`frame` 这类名字在文件里被反复复用，
       * 把全文件同名赋值都算进来会让协议类判据（读 sidecar、读 HTTP）被误记成帧观察——
       * 那种误报会把"给不需要三态的判据硬套三态"变成必然，而这条尺子的前提是**只禁混用**。
       * 箭头参数（`.every((n) => …)` 里的 n）在条件里就地绑定，一律不参与解析。
       * 批 AS 把它扩到**两层**：`const seen = xml.includes(X)` → `const ok = seen && 别的` →
       * `record('…', ok, …)` 这一形过去从第二层起就看不见（"已知盲区"）。
       * 递归三件护栏：① 深度封顶（`MAX_HOPS`，多一跳的收益递减、误报面积翻倍）；
       * ② 每条路径自带 visited 集合（`a=b; b=a` 这种环不能把解析器转死）；
       * ③ 第二跳只在**那一行赋值之前**继续往前找（与"最近在前面"同一条规矩，
       *    不然同名变量被后面的定义冒充成前面的）。 */
      const MAX_HOPS = 2
      /** 取 `name` 在 `beforeIdx` 之前最近一次赋值的右侧文本（找不到返回 null）。
       *  **只认紧邻的定义**（`NEARBY` 之内）：再往前的同名赋值多半是另一个变量复用同一个名字
       *  （实测两条误报都是靠远处一条 `const n = findNodes(frame, …)` 定罪的）——
       *  宁可漏一层，也不要拿别人的定义给这条判据定罪（读不出 ≠ 有，C-104 同族）。 */
      const NEARBY = 1200
      const nearestAssignment = (name, beforeIdx, maxDist = Infinity) => {
        const esc = name.replace(/\$/g, '\\$')
        let best = null
        for (const d of src.matchAll(new RegExp(`(?:const|let)\\s+${esc}\\s*=\\s*[^;\\n]{0,300}|(?:^|[^.\\w$])${esc}\\s*=\\s*[^;\\n]{0,300}`, 'g'))) {
          if (d.index >= beforeIdx) break
          if (beforeIdx - d.index > maxDist) continue
          best = { text: d[0], index: d.index }
        }
        return best
      }
      /** 表达式里"像变量名"的词：跳过属性访问的词、就地箭头参数与 token 名单。
       *  先**把字面量挖掉**再取词（批 AS 补）：赋值右侧常带正则与字符串
       *  （`/mResumedActivity[^\n]*zcx/`、`['shell','run-as',…]`），照原样取词会把
       *  `mResumedActivity`、`shell`、`as` 这类"字面量里的碎片"当变量继续往下解析，
       *  然后在文件别处撞上同名赋值 ⇒ 协议类判据被误记成帧观察（第一版就是这么错的）。
       *  模板串只挖字面文本，**保留 `${…}` 里的表达式**（那本来就是代码）。 */
      const stripLiterals = (expr) => String(expr)
        .replace(/`(?:\\.|[^`\\])*/g, (t) => t.replace(/\$\{([^}]*)\}/g, ' \u0001$1\u0001 '))
        .replace(/`[^`]*`/g, ' ')
        .replace(/'(?:\\.|[^'\\])*'/g, ' ')
        .replace(/"(?:\\.|[^"\\])*"/g, ' ')
        .replace(/(^|[=(,:[!&|?{};]\s*)\/[^\n]*?\//g, '$1 ')
        .replace(/\u0001/g, '')
      const freeNames = (expr, params) => new Set((stripLiterals(expr).match(/(^|[^.\w$])([A-Za-z_$][\w$]*)/g) ?? [])
        .map((t) => t.replace(/^[^A-Za-z_$]/, ''))
        .filter((n) => !SKIP_TOKENS.includes(n) && !params.has(n) && !frameVars.has(n)))
      const arrowParams = (expr) => new Set((String(expr).match(/\(([^)]*)\)\s*=>/g) ?? [])
        .flatMap((p) => (p[1].match(/[A-Za-z_$][\w$]*/g) ?? [])))
      const resolvesToFrame = (name, beforeIdx, hops, visited, chain) => {
        if (hops <= 0 || visited.has(name)) return false
        const def = nearestAssignment(name, beforeIdx, hops === MAX_HOPS ? Infinity : NEARBY)
        if (!def) return false
        if (observesFrame(def.text)) { chain.push(`${name} ← ${def.text.slice(0, 72)}`); return true }
        const next = new Set(visited).add(name)
        const params = arrowParams(def.text)
        for (const n of freeNames(def.text.replace(/^[^=]*=/, ''), params)) {
          const sub = []
          if (resolvesToFrame(n, def.index, hops - 1, next, sub)) {
            chain.push(`${name} ← ${def.text.slice(0, 72)}`, ...sub)
            return true
          }
        }
        return false
      }
      for (const name of freeNames(cond, arrowParams(cond))) {
        const chain = []
        if (resolvesToFrame(name, m.index, MAX_HOPS, new Set(), chain)) {
          hit = true
          chains.set(m[1], [cond.slice(0, 60), ...chain])
          break
        }
      }
    }
    if (hit) {
      offenders.push(m[1])
      if (!chains.has(m[1])) chains.set(m[1], [cond.slice(0, 60), "（解析未留下链）"])
    }
  }
  if (records === 0) return { ok: false, frameVars: frameVars.size, records: 0, shotSites: 0, offenders: [], note: '一条 record 调用都没扫到：这条尺子在空转' }
  /* 批 BB（**M3-C-123**：报"0 处问题"必须同时报"看了几处"）：截图留证那一族走的是 `shotRecord('标题', …)`，
   * 它自己按快门取屏，不经过帧变量 ⇒ 上面那套解析**天生看不见它**。既然看不见，就在这里**数出来并宣布**，
   * 让"这一族由焦点复查那一层接管"这件事有分母可核，而不是混在"零漏网"那句话里。 */
  const shotSites = (src.match(/\bshotRecord\(\s*'/g) ?? []).length
  return {
    ok: offenders.length === 0,
    frameVars: frameVars.size,
    records,
    shotSites,
    offenders,
    chains: Object.fromEntries(chains),
    note: offenders.length
      ? `${offenders.length} 条判据的断言取值来自界面帧，却是两态 record（一次采样的形状能把"没采到"说成产品缺陷）：${offenders.join(' ｜ ')}`
      : `${frameVars.size} 个界面帧变量、${records} 条 record ⇒ 帧观察全部走三态判定（另数到 shotRecord 进账 ${shotSites} 处：截图那族不走这里，走红之前的焦点复查）`,
  }
}

/**
 * 顶层重名声明（批 AT）——它在这套脚本里的真实后果**量过**，不是推测：
 * `.mjs` 是 ES module，顶层 `function f(){}` 写两遍 ⇒ `node --check` 直接
 * `SyntaxError: Identifier 'f' has already been declared`（当场在一份合成样本上复现过）。
 * 也就是说驱动脚本从装载那一刻就死——而**离线这一层今天不解析 `device-check.mjs`**
 * （`ci-probe` 只按文本读它，`node --check` 只在变异自证里跑在**变异副本**上），
 * 所以这种红要等到真机那一轮才响，烧掉的是一次需要单独授权的窗口。
 *
 * 只扫**列 0** 的声明：缩进的 `function` 住在块作用域里，同名既合法也常见，
 * 把它算进去就是一条常年误报的尺子；跨文件同名同样合法（模块作用域一个文件一份），
 * 所以计数按 `文件::名字` 键。`const` / `let` 一起扫：它们重名同样是 SyntaxError，
 * 只是会在装载时报得更直白——这条尺子想在**读代码的那一刻**就点名，不等解析器。
 *
 * 传进来的 `src` 必须是**剥掉注释**的那份（调用方负责）：注释里的示例代码不算声明。
 *
 * `minFiles` 是**分母自己的闸**：只读到一份文件时"零重名"照样绿，而那是没在看。
 * 这条不放在调用方（`ci-probe`）而行——调用方的代码没法被自己的变异打到，
 * 判定住纯层才谈得上被打断言（D5-T-239 的口径）。
 */
export function judgeTopLevelNameCollisions({ sources = [], minFiles = 0 } = {}) {
  const seen = new Map()
  let declarations = 0
  for (const s of sources) {
    const file = String(s?.file ?? '（没有文件名）')
    const lines = String(s?.src ?? '').split(/\r?\n/)
    lines.forEach((line, i) => {
      const m = /^(?:export\s+)?(function|const|let)\s+([A-Za-z0-9_$]+)\b/.exec(line)
      if (!m) return
      declarations += 1
      const key = `${file}::${m[2]}`
      const hit = seen.get(key) ?? { file, name: m[2], kind: m[1], lines: [] }
      hit.lines.push(i + 1)
      seen.set(key, hit)
    })
  }
  const collisions = [...seen.values()].filter((h) => h.lines.length > 1)
  const files = new Set(sources.map((s) => String(s?.file ?? '（没有文件名）'))).size
  if (declarations === 0) {
    return { ok: false, files, declarations: 0, collisions: [], note: '一个顶层声明都没扫到：这条尺子在空转（名单空了？还是读文件那一步没接上）' }
  }
  if (files < minFiles) {
    return { ok: false, files, declarations, collisions, note: `名单只读到 ${files} 份文件，少于要求的 ${minFiles} 份：这时候报"无重名"只是没在看` }
  }
  return {
    ok: collisions.length === 0,
    files,
    declarations,
    collisions,
    note: collisions.length
      ? `${collisions.length} 个顶层名字在同一份文件里声明了两次（${collisions.map((c) => `${c.file}:${c.name}@第${c.lines.join('/')||'未记'}行`).join('、')}）：.mjs 里这是装载那一刻的 SyntaxError，整轮跑不起来——删一份或改名`
      : `${files} 份文件 · ${declarations} 个顶层声明，无重名`,
  }
}

/**
 * 装载解析名单（批 AU / **T-PARSE-1 档甲**）——"闸门该解析哪些脚本"的唯一权威。
 *
 * 为什么这是一张表而不是一串写在 `.cmd` 里的字面量：`node --check` 该跑在哪些文件上是**口径**，
 * 口径抄进 cmd、抄进探针、抄进脚本各自的循环里，就会有"某个文件只在某一支里被解析"的形状
 * （**C-036**：一处定义，别处只读）。`android/parse-check.mjs` 从这张表取数，`ci-probe` 也读这张表核它。
 *
 * 只列**顶层那 15 份 + emulator 那 3 份**：`android/build/**` 是一次性探针（gitignored、
 * 既不进闸门也不进指纹），把它们列进来会让这条闸门被无关脚本的语法拖住。
 */
export const PARSE_TARGETS = [
  'device-check.mjs',
  'device-guard.mjs',
  /* T-BCRED-1 ③（拍板 14）：browser-check 新鲜度算式单独成模块，facet 每次动态导入它——变异才咬得住。 */
  'browser-freshness.mjs',
  /* 批 CT-0a-D：设备动线驱动器从 gitignored 的会话脚本升成入库件，复跑路径才在仓库里。 */
  'import-device-probe.mjs',
  /* 批 CT-1-a：退役账的生成器同样入库——账里的 min / facets / jvmTests 是它现数冻结的，
   * 归宿落地时要靠它重生成，只活在 android/build 里就等于把复跑交给一次清目录。 */
  'engine-retirement-build.mjs',
  /* 批 CT-1-pre（A4）：退役账的状态机规则单独成模块——生成器与判据共用一处口径，
   * 它同属语法闸门的覆盖面（新增 .mjs 必须同批进这份名册，否则闸门看不见它）。 */
  'engine-retirement-rules.mjs',
  /* 批 CT-1-e：接入自证的金标取数器与冻结器（期望值是它跑出来的，语法坏了整格对账就没了）。 */
  'model-verify-probe-harness.mjs',
  'model-verify-baseline-build.mjs',
  /* 批 CT-1-e：诊断包的金标取数器与冻结器（脱敏与 zip 字节的期望值是它跑出来的）。 */
  'diagnostics-probe-harness.mjs',
  'diagnostics-baseline-build.mjs',
  /* 同批补上的既有缺口：CT-1-b / CT-1-c 那四件金标驱动此前**不在名册里**，
   * 名册自己写着「新增 .mjs 必须同批进这份名册」，那两批漏了 ⇒ 它们的语法闸门一直是空的。
   * 补进来不新增任何行为，只是让 parse-check 真去 node --check 它们（缺口登记见 D7 的 T-PARSE-ROSTER-GAP-1）。 */
  'studio-probe-harness.mjs',
  'studio-baseline-build.mjs',
  'session-probe-harness.mjs',
  'session-baseline-build.mjs',
  'ci-probe.mjs',
  'ci-probe-union.mjs',
  'judgment-registry.mjs',
  'ui-anchors.mjs',
  'build-fingerprint.mjs',
  'make-payload.mjs',
  'audit-apk.mjs',
  'supply-chain-audit.mjs',
  'slsa-provenance.mjs',
  'release-verify.mjs',
  /* PLAN-SUP-02 周期维护只读检查（SBOM/许可证/来源证明/镜像导出 dry-run）。 */
  'maintenance-check.mjs',
  'coverage-check.mjs',
  'web-cwv-probe.mjs',
  'crlf-probe.mjs',
  'eol.mjs',
  'audio-guard.mjs',
  /* 4.5（2026-11-22）：TalkBack 焦点序采集器——设置开关/还原与语义序都在它里面，
   * 语法坏了这一格就没有复跑路径。新 .mjs 同批进名册（本文件自己的规矩）。 */
  'a11y-order.mjs',
  'credential-leak-check.mjs',
  'parse-check.mjs',
  /* T-DOC-CRITERIA-1: handbook 7.1 ten doc criteria + 7.3 discrimination proof.
   * Tracked driver (the old one lived in gitignored android/build, so a clean checkout
   * lost the rerun path). New .mjs must enter this roster in the same batch. */
  'doc-criteria.mjs',
  'emulator/build-emu.mjs',
  'emulator/run-check.mjs',
  'emulator/launch-emulator.mjs',
  'emulator/first-run-check.mjs',
  /* 1.2.29 M1-3：真机/模型轮清理前留存脱敏 usage 摘要（只读 files/usage；自带 --selftest）。 */
  'usage-summary.mjs',
  /* 1.2.29 M3-3 本地遥测导出：只读 files/telemetry/queue，白名单校验，不联网（--selftest）。 */
  'telemetry-export.mjs',
  /* 批 CT-1-f：变异表的两支盘点量具（都只读、零副作用）。
   * expect-audit 数"还有多少支靶指着已退役的尺"，scope-audit 数"某把尺的靶里哪些真要动"——
   * 本轮就是靠后者把工作量从误估的 266 支纠正到 121 支（子串匹配把 -wiring 算进来了）。
   * 它们从 gitignored 的 android/build 升成入库件，复跑路径才在仓库里。 */
  'mutation-expect-audit.mjs',
  'mutation-scope-audit.mjs',
  /* MA-5.1（2026-11-28）：依赖与许可审计工具——语法坏了，发布前的许可复核就没有复跑路径。
   * 它读三份依赖图日志 + 本机 Gradle 缓存 + 登记表，并自带 --self-test（纯函数正反例）。 */
  'oss-audit.mjs',
  /* MA-2.1 str-agent v3：本地 pin 的离线重建器；语法坏了 clean checkout 复现不出同一 SHA。 */
  'prepare-context-pin.mjs',
]

/**
 * 装载解析闸门的判定（批 AU）——纯层，不 spawn。
 *
 * 立案的现场（**D5-T-277**）：我在同一个 `.mjs` 里写了第二份顶层 `function imeShown()`，
 * 而这一层的闸门**从不解析**驱动脚本（`ci-probe` 只按文本读，`node --check` 只跑在变异副本上）
 * ⇒ 这种错第一次出声的地点是真机那一轮，烧掉的是一次要单独授权的窗口。本批把它升成闸门第一步。
 *
 * 输入是**已经跑完的读数**：`checks = [{ file, exit, stderr, present }]`。三态各归各位：
 *   · `exit === 0` 且文件在场 ⇒ 过；
 *   · `exit !== 0` ⇒ 红，点名文件与解析器自己那句话的首行（**不许只说"没过"**——下一位要能看出是
 *     重名、少括号还是别的）；
 *   · `present === false` ⇒ 这一格是**缺口**（名单里写了这个文件而树里没有：部分检出 / 改名搬走），
 *     不算红也不算过，由 `ok`/`gaps` 分开交出去，调用方按 0/1/2 三档落退出码；
 *   · 名单空或一条读数都没有 ⇒ 判**空转**（与 `judgeFrameEvidence` / `judgeTopLevelNameCollisions` 同口径：
 *     扫到 0 条不等于都干净）。
 * `expected` 是名单本身（`PARSE_TARGETS`）：**读数少了哪一格要点名**——把循环写成
 * `for (const f of fs.readdirSync(...))` 之类"看盘上有什么就查什么"，恰好会在一枚文件被改名或漏提交时
 * 安静少一份，而那一枚才是最需要被解析的。
 */
export function judgeParseGate({ checks = [], expected = PARSE_TARGETS } = {}) {
  const rows = Array.isArray(checks) ? checks : []
  const want = Array.isArray(expected) ? expected : []
  const seen = new Set(rows.map((r) => String(r?.file ?? '')))
  const failed = rows.filter((r) => Number.isFinite(r?.exit) && r.exit !== 0 && r.present !== false)
  const gaps = rows.filter((r) => r?.present === false)
  const missing = want.filter((f) => !seen.has(f))
  const green = rows.length - failed.length - gaps.length
  if (want.length === 0) {
    return { ok: false, checked: rows.length, green: 0, failed: [], gaps: [], missing, note: '名单是空的：这条闸门谁都没解析，"全过"是假的' }
  }
  if (rows.length === 0) {
    return { ok: false, checked: 0, green: 0, failed: [], gaps: [], missing: [...want], note: `一条解析读数都没拿到（名单 ${want.length} 份全没跑）：这条闸月在空转` }
  }
  const nameOf = (r) => String(r?.file ?? '（没有文件名）')
  /* 解析器的原话长这样（当场量过）：
       <路径>:<行>
       function f(a = 1) {
     ^
     SyntaxError: Identifier 'f' has already been declared
         at checkSyntax (node:internal/main/check_syntax:74:5)
     取"第一行"会取到文件路径（等于没交出原因），取"第一个非空行"也一样 ⇒
     **先找那条 `Error:`**，找不到才退回第一个不是栈帧（`at `）的行。 */
  const firstLine = (r) => {
    const lines = String(r?.stderr ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    return lines.find((l) => /Error:/.test(l) && !l.startsWith('at '))
      ?? lines.find((l) => !l.startsWith('at ') && l !== '^')
      ?? '（解析器没交出原因行）'
  }
  const bad = failed.length + missing.length > 0
  return {
    ok: !bad,
    checked: rows.length,
    green,
    failed: failed.map((r) => ({ file: nameOf(r), exit: r.exit, reason: firstLine(r) })),
    gaps: gaps.map((r) => nameOf(r)),
    missing,
    note: bad
      ? `${failed.length ? `${failed.length} 份解析不过：${failed.map((r) => `${nameOf(r)}（退 ${r.exit}：${firstLine(r).slice(0, 90)}）`).join('、')}。` : ''}${missing.length ? `名单里 ${missing.length} 份没有解析读数（${missing.join('、')}）——看盘上有什么就查什么，恰好会漏掉被改名或没提交的那一枚。` : ''}（过 ${green} · 缺口 ${gaps.length}）`
      : `${green} 份驱动脚本逐个 node --check 通过（名单 ${want.length} 份，缺口 ${gaps.length} 份${gaps.length ? `：${gaps.map((r) => nameOf(r)).join('、')}` : ''}）`,
  }
}

/**
 * 取闸门某一步的**步体**（批 AU）——文本锁的作用域尺子。
 *
 * 立案的形状（本批被**变异**抓到的那次）：`di-gate.cmd` 里"必须按 0/1/2 三态分档"这句，
 * 两条判据都写成 `if (!/if not errorlevel 2 if errorlevel 1/.test(整个 cmd))`。批 AU 给
 * 装载解析那一步也加了同形的一句 ⇒ 打"标记核对那一步压成一档"的那支老变异**不再变红**：
 * 尺子在整文件里搜到了**另一段**里的那句。这类锁必须**按它所属的那一段**切，
 * 否则同族文案一多，锁就集体失去牙（与 **C-048**「带窗口的文本锁会滑到邻居身上」、
 * 「多处拼装的输出必须逐支覆盖」同族——这次是反向：多处拼装，锁按整体搜）。
 *
 * 只认**行首的 `echo === [`** 那几行算步号：正文里的引用（注释、echo 出来的话）不算，
 * 否则一句"see [2/6]"就能把作用域挪走。找不到标签返回 **null**，调用方必须据此报红——
 * 返回整文件等于把这条锁退化成"没切"。
 */
export function findGateStep({ gate = '', label = '' } = {}) {
  const text = String(gate)
  if (!label) return null
  const lines = text.split(/\r?\n/)
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*echo\s+===\s*\[/.test(lines[i]) && lines[i].includes(label)) { start = i; break }
  }
  if (start < 0) return null
  const body = []
  for (let i = start; i < lines.length; i++) {
    if (i > start && /^\s*echo\s+===\s*\[/.test(lines[i])) break
    body.push(lines[i])
  }
  return body.join('\n')
}

/**
 * 把一帧 uiautomator dump 解析成**带层级**的节点表（批 AX，立案 **D5-T-282** / D7 `T-TAPTARGET-1`）。
 *
 * 为什么需要它：`device-check.findNodes` 原来按扁平正则取 `text` / `content-desc` / `bounds`，
 * 于是真机第十四轮那句「两下都点在带内同一颗（`y=2473`＝屏高 93%）而页面停在能力页」**再也分不下去**——
 * Compose 的底部导航常见"父行可点、文字子节点不可点"，`input tap` 打在不可点的子节点上
 * 完全可以什么都不发生。要知道这一形成不成立，就得知道命中那颗**自己可不可点**、
 * 以及**往上几层才有可点的祖先**——那是结构问题，扁平正则给不了。
 *
 * 口径：
 *   · `clickable` —— 该节点自己的 `clickable="true"`，**只有这一个值算可点**（`enabled`、`focusable` 都不是）；
 *   · `clickableAncestor` —— 最近一个可点祖先**往上几层**（1＝父节点，2＝祖父……），
 *     链上一个都没有 ⇒ `null`。**这里给层数而不是布尔**：
 *     "父行就是可点的那颗"与"要往上三层才可点"是两种修法（前者改点击目标是父的中心，后者多半意味着
 *     这一帧的形状和我们想的不一样），把它们折成一个布尔就又造了一次"计数不是证据"。
 *   · 记号假设沿用旧 `findNodes`：只认 `<node …>` / `<node …/>` / `</node>`，属性值里的裸 `>` 会截断
 *     （dump 里从未遇到过，但这不是"永远不会"——与它替代的那条正则同形，没有变坏）。
 *   · `depth` 是根为 0 的层级；`x` / `y` 是 `bounds` 的中心，`bounds` 解析不出时为 `null`
 *     （**不许**折成 0——按 0 去点就是点左上角）。
 */
/**
 * 界面帧属性取法的**唯一一处**（批 BF / `T-ATTR-QUOTING-1` 的口径搬出来住）。
 *
 * 为什么导出：`device-check.mjs` 里另有一份只认双引号的 `attr()`，它读 EditText 的 text——
 * 输入框里只要出现一个双引号，那份读法就把整段读成空串，于是「字有没有落地」那一格会假红
 * （2026-11-12 会话内驱动器真踩了一次：含双引号的正文被读成 text=""）。同一件事两处各写一遍
 * 就是 C-036，所以那边改成委托这里，两种引号包裹形式只在这一处定义。
 */
export function readFrameAttr(tag, name) {
  const k = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  if (k) return k[1]
  const q = new RegExp(`\\s${name}='([^']*)'`).exec(tag)
  return q ? q[1] : ''
}

export function parseFrameNodes(xml = '') {
  const text = String(xml)
  const out = []
  const stack = []
  const re = /<node\b[^>]*?(\/?)>|<\/node>/g
  let m
  /* 批 BF（**D5-T-321** / D7 `T-ATTR-QUOTING-1`）：属性值里**含双引号**时，uiautomator 把这枚属性改用
   * **单引号包裹**（真帧实测：`docs/evidence/ui-audit-2026-11-05/13-report-expanded.xml` 里那一整块报告正文
   * 是 `text='# 数据分析师 …'`；缺口不是人看出来的，是 `android/build/bf-evidence-recheck-2.txt` 里
   * "按 `<node` 切 52 块 vs 简单正则只取到 51 个 text" 这两个数并列暴露的）。
   * 只认双引号 ⇒ 那一块被静默读成空文本 ⇒ 界面判据把"我取不到"报成"屏上没有那句话"（**假红**），
   * 上一批的走查草稿也正是这样把两条结论写错的。
   * 顺序仍是先双后单：同一属性在同一节点里只会出现一种包裹形式，写序只是保留既有主形的读法，
   * 两条各配一支变异（摘掉单引号那一支 / 摘掉双引号那一支），所以两支都真有牙。 */
  const readAttr = readFrameAttr
  while ((m = re.exec(text)) !== null) {
    if (m[0] === '</node>') { stack.pop(); continue }
    const tag = m[0]
    const selfClosing = m[1] === '/'
    const bounds = readAttr(tag, 'bounds')
    const nums = bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/)
    const clickable = readAttr(tag, 'clickable') === 'true'
    /* 批 BI（**D7 `T-NAV-TAP-NOOP-1`** 候选①那条读数）：`enabled` 以前没取——所以"那颗被禁用了"
     * 这一支解释**从来没有过读数**，而它和"外层收事件不转发"在产物里长得一样（都只写出 `可点=否`）。
     * 三态取法与 `clickable` 刻意不同：`clickable` 缺属性＝`false`（那种节点的默认形状），
     * 而 `enabled` 缺属性＝**`null`＝没读到**，不许折成 `false`——把"没读到"折成"被禁用"
     * 会凭空造出一条从没观察过的产品缺陷（**C-040** / 批 BE 那一族的反面）。 */
    const enabledRaw = readAttr(tag, 'enabled')
    const enabled = enabledRaw === '' ? null : enabledRaw === 'true'
    /* T-DEVICE-INPROCESS-1 需要的第二个三态位：界面开关（CheckBox/Switch）的 `checked`。
     * 与 `enabled` 同一条取法纪律——**缺属性 = `null` = 没读到**，不许折成 `false`：
     * 「本机有没有开这一个开关」与「这一帧没采到那一颗」是两种真相，折成一件事就会
     * 把采集失效读成产品状态（C-040；批 BI 给 `enabled` 立的同一条）。 */
    const checkedRaw = readAttr(tag, 'checked')
    const checked = checkedRaw === '' ? null : checkedRaw === 'true'
    let clickableAncestor = null
    let ancestorXY = null
    let ancestorIdentity = null
    let ancestorIdx = null
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (out[stack[i]].clickable) {
        clickableAncestor = stack.length - i
        /* 改点目标要用祖先自己的中心（批 AY `T-TAP-ANCESTOR-1`）：第十五轮读出"点在自身不可点、
         * 往上 1 层才可点的那颗"，修法就是把这一层挪上去——**层数从读数来，不写死 1**。 */
        ancestorXY = { x: out[stack[i]].x ?? null, y: out[stack[i]].y ?? null }
        /* 批 BD（**D5-T-311** / D7 `T-NAV-TARGET-IDENT-1`）：**改点之后，真正接收点击的那一颗是祖先，
         * 而"落点在带内"说不出它是导航项还是报告卡的动作行**——几何是一种证据，身份是另一种。
         * 所以祖先除了中心还要把自己的 `text` / `content-desc` / `resource-id` / `class` 一起交出来，
         * 让落点读数能报"点的是谁"，而不是让人回头去比对顶栏文本。 */
        ancestorIdentity = {
          text: out[stack[i]].text,
          desc: out[stack[i]].desc,
          rid: out[stack[i]].rid,
          class: out[stack[i]].class,
          sub: [],
        }
        ancestorIdx = stack[i]
        break
      }
    }
    out.push({
      text: readAttr(tag, 'text'),
      desc: readAttr(tag, 'content-desc'),
      rid: readAttr(tag, 'resource-id'),
      class: readAttr(tag, 'class'),
      bounds,
      clickable,
      enabled,
      checked,
      clickableAncestor,
      clickableAncestorXY: ancestorXY,
      clickableAncestorIdentity: ancestorIdentity,
      x: nums ? Math.round((Number(nums[1]) + Number(nums[3])) / 2) : null,
      y: nums ? Math.round((Number(nums[2]) + Number(nums[4])) / 2) : null,
      depth: stack.length,
      /* 批 BE（第十八轮 `wr18-1` 的首读数暴露）：下面两个下标是给收口那一趟"子树标签集"用的——
       * 祖先的 `sub` 要等它的后代全读完才填得出来，所以这里只能先记下**下标**，不能当场算。 */
      parent: stack.length ? stack[stack.length - 1] : null,
      clickableAncestorIdx: ancestorIdx,
    })
    if (!selfClosing) stack.push(out.length - 1)
  }
  /* 批 BE（第十八轮 `wr18-1` 首读数暴露的那一形）：Compose 的底部导航项常是
   * 「外层可点的**无名容器** + 内层带标签的文本节点」。批 BD 只取祖先**自己**的
   * `text` / `content-desc` / `resource-id`，真机上两下都读成"这颗没交出身份"；
   * 而如果把"容器没有标签"判成"点的不是导航"，那是**假红**——它其实就包着那颗导航项。
   * 所以身份要连**子树里的标签**一起交出去：
   *   · `matches-nav` ＝点着的那颗**自己或它身体里**写着「数据集」；
   *   · `not-nav`    ＝点着的那颗和它身体里**都没有**那个名字（这才是"落的不是导航项"）；
   * 两者由 `identityVia`（`own` / `subtree`）说清名字是从哪一层来的。
   * 标签集去重、按出现顺序、上限 8 条——落点读数要进产物给人看，不该拖一整棵树。 */
  const kids = out.map(() => [])
  out.forEach((n, i) => {
    const p = Number.isFinite(n.parent) ? n.parent : null
    if (p !== null) kids[p].push(i)
  })
  const collectLabels = (i, acc) => {
    for (const v of [out[i].text, out[i].desc]) {
      const s = String(v ?? '').trim()
      if (s !== '' && !acc.includes(s)) acc.push(s)
      if (acc.length >= 8) return acc
    }
    for (const k of kids[i]) {
      collectLabels(k, acc)
      if (acc.length >= 8) break
    }
    return acc
  }
  out.forEach((n, i) => {
    n.subtreeLabels = collectLabels(i, [])
    const ai = Number.isFinite(n.clickableAncestorIdx) ? n.clickableAncestorIdx : null
    if (ai !== null && out[ai] && n.clickableAncestorIdentity) {
      n.clickableAncestorIdentity.sub = out[ai].subtreeLabels
    }
  })
  return out
}

const frameText = (v) => String(v ?? '')
const frameBool = (v) => v === true ? true : v === false ? false : null

function frameNodeIdentity(node) {
  return {
    rid: frameText(node?.rid),
    class: frameText(node?.class),
    text: frameText(node?.text),
    desc: frameText(node?.desc),
    clickable: frameBool(node?.clickable),
    enabled: frameBool(node?.enabled),
    checked: frameBool(node?.checked),
    subtreeLabels: Array.isArray(node?.subtreeLabels) ? node.subtreeLabels.map(frameText) : [],
  }
}

function frameNodeCanonical(node, geometry) {
  const id = frameNodeIdentity(node)
  return JSON.stringify(geometry ? { ...id, bounds: frameText(node?.bounds) } : id)
}

/** 树哈希含几何、内容哈希不含几何：屏在动与内容在变必须能分开（MA-3.3）。 */
export function frameHashes(nodes) {
  const list = Array.isArray(nodes) ? nodes : []
  const tree = list.map((n) => frameNodeCanonical(n, true)).join('\n')
  const content = list.map((n) => frameNodeCanonical(n, false)).join('\n')
  return {
    treeHash: createHash('sha256').update(tree).digest('hex'),
    contentHash: createHash('sha256').update(content).digest('hex'),
    count: list.length,
  }
}

/** 连续帧稳定器：黑帧只给有限宽限，未测量/坏截图不冒充“看得见”（MA-3.3）。 */
export class FrameStabilityTracker {
  constructor({ stableFrames = 2, blackFrameGrace = 2 } = {}) {
    this.stableFrames = Math.max(2, Math.floor(Number(stableFrames) || 2))
    this.blackFrameGrace = Math.max(1, Math.floor(Number(blackFrameGrace) || 2))
    this.frames = []
  }

  push({ nodes, pixels } = {}) {
    const readable = Array.isArray(nodes)
    const hashes = readable ? frameHashes(nodes) : null
    const proof = pixels === undefined || pixels === null ? null : judgeScreenshotProof(pixels)
    const black = proof?.state === 'gap' && proof.code === 'blank-frame'
    const unmeasured = proof?.state === 'gap' && proof.code === 'unmeasured'
    const invalid = proof?.state === 'invalid'
    this.frames.push({ hashes, black, proof })
    if (this.frames.length > this.stableFrames + this.blackFrameGrace + 2) this.frames.shift()
    const recent = this.frames.slice(-this.stableFrames)
    const treeStable = readable && !black && recent.length === this.stableFrames
      && recent.every((f) => !f.black && f.hashes?.treeHash === hashes.treeHash)
    const contentStable = readable && !black && recent.length === this.stableFrames
      && recent.every((f) => !f.black && f.hashes?.contentHash === hashes.contentHash)
    let blackRun = 0
    for (let i = this.frames.length - 1; i >= 0 && this.frames[i].black; i--) blackRun++
    const state = !readable || unmeasured || invalid ? 'unreadable'
      : blackRun > this.blackFrameGrace ? 'black'
        : black ? 'black-grace'
          : treeStable ? 'stable'
            : contentStable ? 'content-stable'
              : 'moving'
    return {
      state, treeStable, contentStable, blackRun,
      treeHash: hashes?.treeHash ?? null,
      contentHash: hashes?.contentHash ?? null,
      count: hashes?.count ?? 0,
      note: state === 'stable' ? `连续 ${this.stableFrames} 帧树哈希相同且非黑帧`
        : state === 'content-stable' ? '内容相同但几何在动：只能证明内容稳定，不能证明屏已停'
          : state === 'black-grace' ? `黑帧宽限中（${blackRun}/${this.blackFrameGrace}）`
            : state === 'black' ? `连续 ${blackRun} 帧黑屏：超过宽限，不能当可见证据`
              : state === 'unreadable' ? '树或截图读数不可用：不下稳定/可见结论'
                : '帧仍在变化：等待稳定后再取证',
    }
  }
}

function stableRefIdentity(node) {
  return {
    rid: frameText(node?.rid),
    text: frameText(node?.text),
    desc: frameText(node?.desc),
    class: frameText(node?.class),
    clickable: frameBool(node?.clickable),
    enabled: frameBool(node?.enabled),
    checked: frameBool(node?.checked),
  }
}

/** 捕获稳定引用：同身份节点里的序号只作消歧，绝不把 bounds/树下标当身份。 */
export function captureStableRef(node, nodes) {
  if (!node || !Array.isArray(nodes)) return null
  const id = stableRefIdentity(node)
  const key = JSON.stringify(id)
  const same = nodes.filter((n) => JSON.stringify(stableRefIdentity(n)) === key)
  let occurrence = same.indexOf(node)
  /* findNodes 交的是投影副本，不是 parseFrameNodes 数组里的同一个对象。
   * 唯一身份可直接定位；同身份多项时，bounds 只用于选“捕获时是哪一颗”，
   * 不进入 ref 身份，后续重定位仍只认 rid/文本/类/可点性 + 序号。 */
  if (occurrence < 0 && same.length === 1) occurrence = 0
  if (occurrence < 0 && node.bounds) {
    const matches = same.map((n, i) => ({ n, i }))
      .filter(({ n }) => frameText(n?.bounds) === frameText(node.bounds))
    if (matches.length === 1) occurrence = matches[0].i
  }
  return occurrence >= 0 ? { ...id, occurrence } : null
}

/** stale-ref 重定位：优先 resource-id，再回退文本/描述+类+可点性；歧义与缺失分开。 */
export function relocateStaleRef(ref, nodes) {
  if (!ref || !Array.isArray(nodes)) return { state: 'unreadable', node: null, candidateCount: 0, note: '引用或帧不可读' }
  const sameId = (n) => {
    const id = stableRefIdentity(n)
    if (ref.rid) return id.rid === ref.rid && (!ref.text || id.text === ref.text) && (!ref.desc || id.desc === ref.desc)
    return id.text === ref.text && id.desc === ref.desc && id.class === ref.class && id.clickable === ref.clickable
  }
  let candidates = nodes.filter(sameId)
  if (ref.rid && candidates.length === 0) {
    candidates = nodes.filter((n) => {
      const id = stableRefIdentity(n)
      return id.text === ref.text && id.desc === ref.desc && id.class === ref.class && id.clickable === ref.clickable
    })
  }
  if (candidates.length === 0) return { state: 'missing', node: null, candidateCount: 0, note: '稳定身份在本帧不存在；不按坐标或下标猜' }
  if (candidates.length === 1) return { state: 'relocated', node: candidates[0], candidateCount: 1, note: '稳定身份唯一命中' }
  const occurrence = Number(ref.occurrence)
  if (Number.isInteger(occurrence) && occurrence >= 0 && occurrence < candidates.length) {
    return { state: 'relocated', node: candidates[occurrence], candidateCount: candidates.length, note: `同身份 ${candidates.length} 颗，按捕获时序号 ${occurrence} 消歧` }
  }
  return { state: 'ambiguous', node: null, candidateCount: candidates.length, note: `同身份 ${candidates.length} 颗且序号无法消歧：不点` }
}

/**
 * 设备设置这一类**外部状态**的备份/还原判定（批 AX，立案 **D5-T-284** / D7 `T-STAYON-1`）。
 *
 * 为什么这一族当初漏掉了它：批 X / 批 AA 那套"备份 → 许可 → 每条退出路径还原 → 逐字节核对"
 * 是**围绕数据对象**建的（数据集文件、prefs 文件）。而 `svc power stayon true` 写的是
 * `global/stay_on_while_plugged_in` 这一个键——它不动应用数据、不进 prefs 文件、也不触发许可表，
 * 于是从那套守卫旁边走过去了，跑完留在 15 上、历轮产物里连原值都没读过。
 * **守卫要按"我发出的每一条写"清点，不按"对象像不像数据"分类**——这就是这条尺子要钉的那句话。
 *
 * 两个判定各自只查自己那一半，谁也不许替谁说话：
 *   · `judgeDeviceWriteBackup` —— 动笔**之前**有没有读到原值并落盘（`original: null` 是合法读数，
 *     意思是"这台机器上这一键本来没写过"；`read: false` 才是没读到，没读到不许写成备份成功）；
 *   · `judgeDeviceWriteRestore` —— 每格三件齐才算还原：发过写回命令、读回来过、读回与原值**逐字**相等。
 *     只写回不读回＝"我改了"，不是"我改回去了"；读回不到＝**没观察过**，不许折成"已还原"（C-040）。
 */
export function judgeDeviceWriteBackup({ entries, minEntries = 1 } = {}) {
  const list = Array.isArray(entries) ? entries : []
  if (list.length === 0) {
    return { ok: false, bad: ['一张写清单都没有：这一轮要么根本没清点自己写过什么，要么清点器空转（空清单不是"没写过"的证明）'], read: 0, total: 0 }
  }
  if (list.length < minEntries) {
    return { ok: false, bad: [`清单只有 ${list.length} 格，少于声明的 ${minEntries} 格：名单被删短了而判据还在绿（这条锁要盯的是**每一条写**，不是某一条）`], read: 0, total: list.length }
  }
  const bad = []
  let readCount = 0
  for (const e of list) {
    const name = `${e?.table ?? '(缺 table)'}/${e?.key ?? '(缺 key)'}`
    if (e?.read !== true) { bad.push(`${name} 没读到原值就进了备份（读不到 ≠ 没写过，更 ≠ 已备份）`); continue }
    readCount += 1
    if (!('original' in (e ?? {}))) bad.push(`${name} 声明读到了却没有 original 字段（undefined 与 null 是两件事）`)
    if (!Array.isArray(e?.restoreArgv) || e.restoreArgv.length === 0) bad.push(`${name} 没有还原命令：这一格从此只能靠猜回去`)
    if (!e?.backupFile) bad.push(`${name} 没写备份落在哪个文件：现场查不到＝承诺`)
  }
  return { ok: bad.length === 0, bad, read: readCount, total: list.length }
}

export function judgeDeviceWriteRestore({ entries, restoredOnPaths } = {}) {
  const list = Array.isArray(entries) ? entries : []
  const paths = Array.isArray(restoredOnPaths) ? restoredOnPaths : []
  if (list.length === 0) return { ok: false, note: '没有格子可核对：这一格没被观察过（不许记成"无需还原所以过"）' }
  const problems = []
  for (const e of list) {
    const name = `${e?.table ?? '?'}/${e?.key ?? '?'}`
    if (e?.restoreAttempted !== true) { problems.push(`${name} 没发过写回命令`); continue }
    if (e?.readback === undefined || e?.readbackMissing === true) { problems.push(`${name} 写回后没读回：那是"我改了"，不是"我改回去了"`); continue }
    const want = e?.original === undefined ? String(e?.readback) : (e.original === null ? 'null' : String(e.original))
    const got = e.readback === null || e.readback === undefined ? 'null' : String(e.readback)
    if (want !== got) problems.push(`${name} 读回 ${got} 与动笔前的 ${want} 不逐字相等`)
  }
  /* 走过哪条退出路径**只报不判**：一轮只会走一条（正常或提前收场），把"另一条没走"判成红就是假红。
   * "两条路都得有调用点"是**结构**要求，由 ci-probe 的静态锁按处数核（变异删掉一处就红），不在这里靠文案判。 */
  return {
    ok: problems.length === 0,
    problems,
    paths,
    checked: list.length,
    note: problems.length === 0
      ? `逐格核对过 ${list.length} 格且原值读回逐字相等（本轮走过：${paths.join(' / ') || '（没记录）'}）`
      : problems.join('；'),
  }
}

/**
 * 抬头那一行里「本轮口径」的**唯一解析处**（批 BA / D7 `T-MODEL-HEADER-SCOPE-1`，立案 **D5-T-283**）。
 *
 * 为什么解析要住在这里而不是驱动里再写一遍：驱动拿这两个端点去数台账行，判据拿同一个结果说"是不是同窗"——
 * 两处各 `parse` 一遍就是"同一事物两处权威"，而本仓抓过的正是这一形（C-104 / D5-T-283：两个绿可以互相矛盾而门不响）。
 *
 * 三档（词表唯一权威在这里）：
 *   · `declared`   —— 读到两个 ISO 端点且不倒挂：这一行的"本轮"有可数的范围；
 *   · `undeclared` —— 那一行读到了，可它没写窗口边界 / 写了但解析不出时刻 / 起晚于止：**范围不明的这一格就是产品侧欠的那格**；
 *   · `unreadable` —— 连「本轮模型」那一行都没读到：没观察过 ≠ 观察到了没声明（**C-040**），这一档不许折进上一档。
 *
 * 端点是**设备进程内的 `Date.now()`**，与台账每行的 `at` 同一把钟 ⇒ 按这一窗数台账行不需要宿主钟差换算
 * （这正是批 BA 把 D-145 从"钟差读不出就没法对账"里救出来的地方）。
 */
const DECLARED_WINDOW_RE = /本轮口径=这一次分析\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)\s*→\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)/

export function judgeModelHeaderScope({ headerLine = '' } = {}) {
  const line = String(headerLine ?? '')
  if (!line.trim()) {
    return { state: 'unreadable', fromMs: null, toMs: null, fromIso: '', toIso: '', spanMs: null,
      note: '抬头里「本轮模型」那一行本轮没读到 ⇒ 谈不上声明：这一格没被观察过，不说它没写' }
  }
  const m = DECLARED_WINDOW_RE.exec(line)
  if (!m) {
    const clause = (line.match(/本轮口径=[^·]{0,90}/) ?? [''])[0].trim()
    return { state: 'undeclared', fromMs: null, toMs: null, fromIso: '', toIso: '', spanMs: null,
      note: clause
        ? `抬头写了「${clause}」但那两个端点解析不出 ISO 时刻 ⇒ 范围仍然对不上任何台账窗`
        : `抬头那一行没写窗口边界（读到「${line.slice(0, 44)}」）⇒ 这一行的"本轮"范围不明，与台账窗对不对得上无从判` }
  }
  const from = Date.parse(m[1])
  const to = Date.parse(m[2])
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return { state: 'undeclared', fromMs: null, toMs: null, fromIso: m[1], toIso: m[2], spanMs: null,
      note: `写了 ISO 形状但换算不出时刻（${m[1]} → ${m[2]}）⇒ 拿它去数台账行会数出一个猜的窗` }
  }
  if (!(to >= from)) {
    return { state: 'undeclared', fromMs: from, toMs: to, fromIso: m[1], toIso: m[2], spanMs: to - from,
      note: `声明的窗倒挂（起 ${m[1]} 晚于止 ${m[2]}）⇒ 这个窗里数不出任何台账行` }
  }
  return { state: 'declared', fromMs: from, toMs: to, fromIso: m[1], toIso: m[2], spanMs: to - from,
    note: `抬头自己交出窗：${m[1]} → ${m[2]}（跨度 ${Math.round((to - from) / 1000)}s，与台账每行的 at 同一把钟）` }
}

/**
 * 抬头那一行与引擎台账对"这一轮用了几次模型"的计数**在同一个窗口里**对账（批 AX 立案 **D5-T-283**，批 BA 补上窗口口径）。
 *
 * 立案的现场（真机第十四轮）：`D-123` 绿，note 引回的抬头是「本轮模型：这一轮没有模型调用（走的是规则替身
 * 路径，或分析未经模型）」，而**同一轮**台账写着「这一窗内 8 行；最后一行 studio/auto ok=true」——
 * 两句都在产物里、都绿，而没有任何一条锁把它们放在一起看过。对照第十三轮那对是 6 ↔ 6 同数，
 * 所以问题不是"某条通道坏了"，是**两个"这一轮"可能不是同一个范围**。
 *
 * 第十六轮把那对差额读成了 `+7`，当时记成"没有环境可怪，是产品侧一格"；批 BA 读代码时发现了更前面的事：
 * 抬头的次数来自**引擎这一次分析**的窗（`runStartedAt → 交报告那一刻`），而驱动数的是**自己那一段观察窗**
 * （整段走查，含别次分析的账）。两个窗本来不同 ⇒ 那 `+7` 可能是纯口径差，不是矛盾。
 * 于是这一批改的不是"把差额豁免掉"，是**让抬头把自己数的是哪个窗说出来**，驱动再按那个窗数台账。
 *
 * 状态词表（唯一权威在这里，别处只念）：
 *   · `consistent` —— **同窗**且两个数相等（含"两边都说没有"）；
 *   · `gap` —— **同窗**而不等：同一把钟、同一对边界还数出两个数，这才是真红；
 *   · `cross-window` —— 两侧取的窗不是同一个（抬头没声明 / 声明了但驱动数的是别的窗）：**也是红**，
 *      但红话里点名是哪一种，不拿它冒充"两处计数不等"；
 *   · `unreadable` —— 任一侧缺读数（抬头没读到次数、含"台账整块关着"那一支；台账那侧不是数；驱动没交出它按哪个窗数）：
 *      没观察过 ≠ 观察到了否（**C-040**）。
 * 旧的 `windowJudged`（宿主钟差能不能读出来）在这一版退役成**不再需要**：抬头的窗与台账的 `at` 同一把钟，
 * 钟差只在换算别的窗时才用得上——把"宿主钟读不出"当成这一档，等于让环境替产品宣布这一格没跑。
 */
export function judgeModelCountReconciliation({ headerLine = '', ledgerRows = null, countedWindow = null } = {}) {
  const line = String(headerLine ?? '')
  const headerZero = /没有模型调用/.test(line)
  const headerMatch = /本轮模型：\s*(\d+)\s*次/.exec(line)
  const header = headerZero ? 0 : (headerMatch ? Number(headerMatch[1]) : null)
  const ledger = Number.isFinite(ledgerRows) ? ledgerRows : null
  const scope = judgeModelHeaderScope({ headerLine: line })
  const cw = countedWindow && Number.isFinite(Number(countedWindow.fromMs)) && Number.isFinite(Number(countedWindow.toMs))
    ? { fromMs: Number(countedWindow.fromMs), toMs: Number(countedWindow.toMs) }
    : null
  const windowText = (w) => (w ? `${new Date(w.fromMs).toISOString()} → ${new Date(w.toMs).toISOString()}` : '（没交出）')
  if (header === null || ledger === null || scope.state === 'unreadable') {
    const missing = [
      header === null ? '抬头那行没读到次数（既不是"几次"也不是"没有模型调用"——台账整块关着时就是这样）' : '',
      ledger === null ? '台账窗内行数不是数（目录读不到 / 窗算不出）' : '',
      scope.state === 'unreadable' ? '抬头那一行本轮没读到' : '',
    ].filter(Boolean).join(' · ')
    return { state: 'unreadable', header, ledger, gap: null, basis: null, countedWindow: cw, declaredWindow: null,
      note: `这一格没被观察过（${missing}）：不说一致，也不说矛盾` }
  }
  /* 三个数都在场之后，先看**两侧是不是同一个窗**——这是本批新加的那一层，也是差额能不能定性的前提。 */
  const basis = (() => {
    if (scope.state !== 'declared') return 'scope-undeclared'
    if (!cw) return 'window-not-given'
    if (cw.fromMs === scope.fromMs && cw.toMs === scope.toMs) return 'same-window'
    return 'window-mismatch'
  })()
  if (basis !== 'same-window') {
    const shape = basis === 'scope-undeclared'
      ? '抬头那一行没交出可数的窗口边界 ⇒ 台账数的是谁的窗，与抬头的"本轮"无从对齐'
      : basis === 'window-not-given'
        ? '抬头交了窗，可驱动没交出它按哪个窗数的行 ⇒ 对账没做成'
        : `抬头交了窗 ${windowText(scope)}，驱动数的却是另一个窗 ${windowText(cw)} ⇒ 这两个数比的不是同一段时间`
    return { state: 'cross-window', header, ledger, gap: ledger - header, basis,
      declaredWindow: scope.state === 'declared' ? { fromMs: scope.fromMs, toMs: scope.toMs } : null,
      countedWindow: cw,
      note: `同窗对账不成立（${shape}）。抬头 ${header} ↔ 台账 ${ledger} 行（差 ${ledger - header > 0 ? `+${ledger - header}` : ledger - header}）` +
        '——本格不拿这个差额定性：它可能是纯口径差，也可能真是两处不等，而"是不是同一个窗"这一步就没过。' +
        '产品侧欠的那一格由「报告抬头把本轮窗口边界写进文本」那条判据点名（批 BA / D7 T-MODEL-HEADER-SCOPE-1）',
    }
  }
  const gap = ledger - header
  if (gap === 0) {
    return { state: 'consistent', header, ledger, gap: 0, basis, declaredWindow: { fromMs: scope.fromMs, toMs: scope.toMs }, countedWindow: cw,
      note: `同一窗（${scope.fromIso} → ${scope.toIso}）里抬头 ${header} ↔ 台账 ${ledger} 行，两处一致${headerZero ? '（两边都说这一轮没有模型调用）' : ''}` }
  }
  const shape = headerZero && ledger > 0
    ? '抬头明写"没有模型调用"，可台账在**抬头自己声明的那个窗**里读到行'
    : `抬头说 ${header} 次、台账在同一个窗里读到 ${ledger} 行`
  return {
    state: 'gap',
    header,
    ledger,
    gap,
    basis,
    declaredWindow: { fromMs: scope.fromMs, toMs: scope.toMs },
    countedWindow: cw,
    note: `${shape}——同窗差额 ${gap > 0 ? `+${gap}` : gap}：同一把钟、同一对边界还数出两个数，**没有窗口口径可怪**` +
      '（两侧各自的取数时刻与窗边界都在下面，下一轮才分得开"台账还在写"与"抬头数错了"）',
  }
}

/**
 * 导航点击的**落点**读数（批 AV）——"点过几次"不是证据，"点中了哪一颗"才是。
 *
 * 立案的现场（**D5-T-280**，真机第十三轮 `w40`）：第 ⑮ 段那句 `导航点过 2 次` 与
 * `底部那条带读到「复制 Markdown / 分享 / 加密分享」（里面没有「数据集」）` 同时成立，
 * 而 `tapNode(..., { bottom: true })` 取的是**全帧同名命中里 y 最大的那一颗**——
 * `bottom` 是偏好、不是带内约束。于是"点了底部导航"与"点了同名的别的东西"在产物里
 * 长成同一个样：两者都写 `导航点过 2 次`。这一格把那句话换成**每一下自己的落点**。
 *
 * 三态，别折两态：
 *   · `landed-in-band` —— 至少一下落在底部带里（屏高 ≥ `bandStart`）：这时"导航不在这屏"不成立；
 *   · `landed-out-of-band` —— 有点击，但全部落在带外：这才是"点到的不是底部导航那一颗"的形状；
 *   · `no-tap` —— 一下都没成（不是"没点"，是 `tapNode` 自己报没命中）；
 *   · `unreadable` —— 缺屏高或没给落点列表：**没观察到 ≠ 观察到了否**（C-040），此时不许说带内带外。
 *
 * `count` 是调用方自己记的那个数（`safNav.taps`），它跟落点列表**必须对账**——
 * 只留计数、删掉落点，正是本批要拦住的那次退化，所以差额本身就是红（与 **C-104** 同一口径：
 * 同一分母的多个计数必须互相说破差额）。
 */
export function judgeNavTapLanding({ landings = [], count = null, screenH = 0, bandStart = 0.82, wantLabel = '' } = {}) {
  const list = Array.isArray(landings) ? landings : []
  const h = Number(screenH)
  /* `want` 要定义在**早退之前**：那两档也要交出身份维（否则调用方读到 `undefined`，
   * 而"没交出"与"没匹配上"在产物里就分不开了）。 */
  const want = String(wantLabel ?? '')
  if (!Number.isFinite(h) || h <= 0) {
    return { state: 'unreadable', identityState: want === '' ? 'no-want' : 'unreadable', identityKnownCount: 0, identityMismatch: [], wantLabel: want, inBand: 0, outOfBand: 0, count, listed: list.length, note: `屏高读不出（${String(screenH)}）：落点在带内带外这一格没被观察过，不说结论` }
  }
  if (list.length === 0) {
    return { state: 'no-tap', identityState: want === '' ? 'no-want' : 'unreadable', identityKnownCount: 0, identityMismatch: [], wantLabel: want, inBand: 0, outOfBand: 0, count, listed: 0, note: count ? `计数写着 ${count} 下、落点列表是空的：这两个数对不上（落点读数被删了？）` : '这一下导航没命中任何节点' }
  }
  const marks = list.map((l, i) => {
    const y = Number(l?.y)
    const frac = Number.isFinite(y) ? y / h : null
    const inBand = frac !== null && frac >= bandStart
    /* 批 AX（**D5-T-282**）：命中那颗**自己可不可点**、往上几层才有可点的祖先。
     * 三态分开：`undefined`＝这一格没读到（调用方没接 `parseFrameNodes`，或那是旧读数），
     * `false`＝读到了、它不可点。把前者折成后者就是"没观察到 ≠ 观察到了否"（**C-040**）复发。 */
    const clickable = l?.clickable === true || l?.clickable === false ? l.clickable : undefined
    const anc = Number.isFinite(l?.clickableAncestor) ? l.clickableAncestor : (l?.clickableAncestor === null ? null : undefined)
    return { i: i + 1, y: Number.isFinite(y) ? y : null, pct: frac === null ? null : Math.round(frac * 100), inBand, clickable, clickableAncestor: anc, redirected: Number.isFinite(l?.redirected) ? l.redirected : 0, intendedY: Number.isFinite(l?.intendedY) ? l.intendedY : null,
      /* 批 BD（**D5-T-311**）：被点那颗**自己报的身份**。批 BE（第十八轮首读数）把它补全：
       * Compose 的导航项常把标签放在**子节点**上，祖先自己是个无名容器 ⇒ 身份要连子树标签一起看。
       * `known` 现在要求"有一个**名字**"（`text` / `content-desc` / `resource-id` / 子树标签之一）；
       * 只交出 `class` 不算知道它叫什么——把它读成"点错了那颗"是假红，读成"点着导航"是无据。 */
      identity: (() => {
        const sub = Array.isArray(l?.tappedSub) ? l.tappedSub.map((s) => String(s)) : []
        const parts = { text: l?.tappedText, desc: l?.tappedDesc, rid: l?.tappedRid, class: l?.tappedClass, sub }
        const named = [l?.tappedText, l?.tappedDesc, l?.tappedRid].some((v) => typeof v === 'string' && v !== '') || sub.length > 0
        const bits = []
        for (const k of ['text', 'desc', 'rid']) {
          const v = parts[k]
          if (typeof v === 'string' && v !== '') bits.push(`${k}=${v}`)
        }
        if (sub.length > 0) bits.push(`身体里=${sub.join('、')}`)
        if (typeof parts.class === 'string' && parts.class !== '') bits.push(`class=${parts.class}`)
        const ownHit = (w) => w !== '' && ['text', 'desc', 'rid'].some((k) => String(parts[k] ?? '').includes(w))
        const subHit = (w) => w !== '' && sub.some((s) => s.includes(w))
        return {
          known: named,
          parts,
          label: bits.join(' · '),
          via: named ? (ownHit(want) ? 'own' : (subHit(want) ? 'subtree' : 'own')) : 'none',
        }
      })(),
    }
  })
  const inBand = marks.filter((m) => m.inBand).length
  /* **身份是一维，不是 state 的第四档**（任务写的是"与旧档并列不合并"）：几何说"落在哪一带"，
   * 身份说"点的是谁"；把后者并进 `state` 就会让"带内且身份不符"与"带外"共用一个词，
   * 而这两种事实的修法完全不同。三档：
   *   · `matches-nav` —— 可读的身份里含我们要点的那颗的名字；
   *   · `not-nav`     —— 身份可读而**不含**那个名字（这就是"落点在带内，落的却不是导航项"）；
   *   · `unreadable`  —— 一下都没交出身份 ⇒ 这一格没被观察过，**不许**读成"点的就是导航"（C-040）。 */
  const identityKnown = marks.filter((m) => m.identity.known)
  /* 名字可以在被点那颗**自己身上**，也可以在它**身体里的那个文本节点上**（批 BE）——
   * 两种都算"点着了写着这个名字的东西"，但要在 note 里说清是哪种：前者是导航项本身，
   * 后者是"可点的容器包着带标签的子节点"，这决定下一批去找哪一层。 */
  const hitWant = (m) => want !== '' && (['text', 'desc', 'rid'].some((k) => String(m.identity.parts[k] ?? '').includes(want))
    || (m.identity.parts.sub ?? []).some((s) => String(s).includes(want)))
  const identityMismatch = identityKnown.filter((m) => want !== '' && !hitWant(m))
  /* "一下都没交出名字"与"只有 class"是两件事，都要单独报出来：前者是原料没接上（批 BE 在
   * 第十八轮抓到的那一形），后者是那颗本来就是无名容器——都不许折成"点的就是导航"或"点的不是导航"。 */
  const classOnly = marks.filter((m) => !m.identity.known && String(m.identity.parts.class ?? '') !== '').length
  const identityUnknown = marks.length - identityKnown.length
  const identityState = want === '' ? 'no-want'
    : identityKnown.length === 0 ? 'unreadable'
      : identityMismatch.length === 0 ? 'matches-nav' : 'not-nav'
  const detail = marks.map((m) => `第${m.i}下 y=${m.y ?? '读不出'}${m.pct === null ? '' : `（屏高 ${m.pct}%·${m.inBand ? '带内' : '带外'}）`}` +
    (m.redirected > 0 ? `←自 y=${m.intendedY} 那颗上移 ${m.redirected} 层改点` : '') +
    `·可点=${m.clickable === undefined ? '读不到' : (m.clickable ? '是' : '否')}` +
    `·可点祖先=${m.clickable === undefined ? '读不到' : (m.clickable ? '自身' : (m.clickableAncestor === null ? '链上无' : `上 ${m.clickableAncestor} 层`))}` +
    `·点的是=${m.identity.known ? m.identity.label : (String(m.identity.parts.class ?? '') !== '' ? `（这颗只交出 class=${m.identity.parts.class}，没有任何名字）` : '（这颗没交出身份）')}`).join(' / ')
  /* 带内、自身不可点、链上也没有可点祖先——这一形就是"点在导航那个位置上，可那颗不是接收点击的东西"。
   * 读数只负责把它与"点着了可点的那颗"分开写；**根因不由这一句宣布**（**D5-T-237**）。 */
  const deadInBand = marks.filter((m) => m.inBand && m.clickable === false && m.clickableAncestor === null).length
  const unreadClickable = marks.filter((m) => m.clickable === undefined).length
  const mismatch = Number.isFinite(count) && count !== list.length
  return {
    state: inBand > 0 ? 'landed-in-band' : 'landed-out-of-band',
    inBand,
    outOfBand: marks.length - inBand,
    deadInBand,
    clickableUnread: unreadClickable,
    identityState,
    identityKnownCount: identityKnown.length,
    identityMismatch: identityMismatch.map((m) => m.i),
    wantLabel: want,
    count,
    listed: list.length,
    mismatch,
    marks,
    note: `${detail}${inBand > 0 ? '' : '——底部那条带里没有被点着的一颗'}` +
      (deadInBand > 0 ? `——带内有 ${deadInBand} 下点的是**自身不可点、往上也没有可点祖先**的那颗（这与"点着了可点的导航"从此是两句话；根因仍待复现，不在这里宣布）` : '') +
      (unreadClickable > 0 ? `（另有 ${unreadClickable} 下没交出可点读数：这一格**没被观察过**，不许读成可点或不可点）` : '') +
      /* 身份那一维单独说一句：几何与身份不合并，读数也不互相冒充。 */
      (identityState === 'not-nav'
        ? `——身份那一维读到了不符：${identityMismatch.length}/${identityKnown.length} 下点的那颗自报的身份里**没有**「${want}」，这就是"落点在带内、落的却不是导航项"那一形（只说形状，根因仍待复现）`
        : identityState === 'matches-nav'
          ? `（身份相符：${identityKnown.length} 下点的那颗自报身份里都含「${want}」${marks.filter((m) => m.identity.via === 'subtree').length > 0 ? `，其中 ${marks.filter((m) => m.identity.via === 'subtree').length} 下的名字在**子节点**上（被点的是包着它的那层容器）` : ''}）`
          : identityState === 'unreadable'
            ? `（身份这一维没被观察过：一下都没交出名字——\`text\` / \`content-desc\` / \`resource-id\` 与子树标签全空${classOnly > 0 ? `，其中 ${classOnly} 下只交出了 \`class\`（无名容器，既不能说点着导航、也不能说点的不是它）` : ''} ⇒ 不许读成"点的就是导航项"）`
            : '（没交出要点的那颗名字 `wantLabel` ⇒ 身份维无从比）') +
      (want !== '' && identityState !== 'unreadable' && identityState !== 'no-want' && identityUnknown > 0
        ? `（另有 ${identityUnknown}/${marks.length} 下没交出名字：那几下的身份维**没被观察过**，上面那个结论只由认出名字的 ${identityKnown.length} 下撑）`
        : '') +
      `${mismatch ? `（计数 ${count} ≠ 落点 ${list.length}：这两个数得说破差额）` : ''}`,
  }
}

/**
 * 未跑的来历有哪**几种**——词表的唯一权威（批 AM）。
 *
 * 为什么只许住在一处：分档要说清"这一格是哪一种没跑"，而"一共有哪几种"本身就是口径。
 * 口径抄进 device-check 的组名里、抄进汇总的文案里、再抄进尺子里，三处就会各自漂移
 * （**C-036**：一处定义，别处只读）。这个对象同时是**合法标签集**与**给人看的标签**：
 *   · `Object.keys(SKIP_CAUSES)` 是合法标签集 ⇒ `judgeCaptureAttribution` 据此把
 *     "折进未跑却没标来历""标的词表外"判红，`judgeSkipCauseLabels` 据此检查每个宣布点；
 *   · 值就是打印的那半句中文 ⇒ 汇总只念它，不在就地又描一遍（**C-045**）。
 *
 * 四档的界线（改标签的人要能看懂为什么这么分）：
 *   · `capture`       —— 本轮采不到：屏在变、树不变 / 息屏 / 前台被别的应用抢走。
 *                        这一档与 `staleFrames` **绑定**：一帧都没冻却有这一档就是自相矛盾，
 *                        所以只有它进那条一致性红线，另外三档不背这个约束。
 *   · `not-run`       —— 那一步没做成：按钮没滑进屏、上游没跑到 ⇒ 这一格没有可继续的对象。
 *   · `no-permission` —— 没有这一格的许可：本轮没请求开关，或许可表那一格被拒 / 已过期。
 *   · `no-basis`      —— 没有可比基准：该读的另一侧本轮没读到（run-as 没拉回字节、引擎没给
 *                        实况、pid 读不到），或本来就没有期望值可比对。
 */
export const SKIP_CAUSES = {
  capture: '采不到',
  'not-run': '那一步没做成',
  'no-permission': '没许可',
  'no-basis': '没基准',
};

/**
 * 从 `open`（指向调用括号的那个 `(`）起把实参按顶层逗号切开。
 *
 * 只认**顶层**逗号：字符串里的逗号、嵌套括号 / 方括号 / 花括号里的逗号都不算分隔符；
 * 模板串里的 `${…}` 会压一层深度，并在配对的那个 `}` 处把模板模式恢复回来——不然
 * `skipGroup('甲', L, \`x（${a.join('；')}）\` , 'not-run')` 这种形状会在第一个 `)` 就截断。
 * 调用方交进来的源码必须**先剥注释**（ci-probe 侧的 `stripComments` 干这件事）：
 * 注释里写的例子会被当成调用点，那把尺子就在数不存在的人了。
 *
 * 两条限度写在明处（**M3-C-103**：尺子要说清自己管到哪）：
 *   ① `${…}` 里的表达式整段按模板文本走，所以里面**再写对象字面量**（`${f({a:1})}`）或字符串里
 *      出现 `}` 会提前收尾——那种调用点不会静默通过，它会以"没有第 4 参数 / 括号没配对"报红，
 *      红得难看但一定看得见；
 *   ② 正则字面量（`/…/`）里的括号不认。本仓的宣布点实参里没有那种形状（有也该改写成变量）。
 *
 * @returns {{args:string[]|null, end:number}} 括号不配对时 `args=null`（读不出来的东西不许当"没标签"混过去）
 */
function callArgs(text, open) {
  const args = [];
  let cur = '';
  let depth = 0;
  let quote = null;
  const tplBraces = [];
  // 从 `open` 的**下一个字符**起扫：那个 `(` 本身不算深度，否则顶层右括号到来时深度还是 1，
  // 每一处调用都会被当成"括号没配对"（首跑就是这么全红的，尺子自己的错）。
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { cur += ch + (text[i + 1] ?? ''); i++; continue; }
      if (quote !== '`') { cur += ch; if (ch === quote) quote = null; continue; }
      if (ch === '`') { quote = null; cur += ch; continue; }
      if (ch === '$' && text[i + 1] === '{') { tplBraces.push(depth + 1); depth++; cur += '${'; i++; continue; }
      // `${…}` 的收尾必须在**模板模式里**判：`${` 之后 quote 仍是反引号（里面的表达式整段按模板文本
      // 走，不另开代码模式），所以那个 `}` 若在非引号分支里处理就永远轮不到——首跑时每一处带插值的
      // 宣布点都被读成"括号没配对"，20 处好端端的调用点全报成来历不明。
      if (ch === '}' && tplBraces.length && depth === tplBraces[tplBraces.length - 1]) { tplBraces.pop(); depth--; cur += ch; continue; }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; cur += ch; continue; }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) { args.push(cur); return { args, end: i + 1 }; }
      depth--; cur += ch; continue;
    }
    if (ch === ',' && depth === 0) { args.push(cur); cur = ''; continue; }
    cur += ch;
  }
  return { args: null, end: -1 };
}

/**
 * 允许"来历不是字面量、而是**由判定/查表透上来**"的那几种形状（批 AM 只有一条，批 AP 加了第二条）。
 *
 * 为什么要点名而不是放开：第 4 参数一旦允许任意变量，静态那一层就再也数不到标签了——
 * "谁都能说自己的来历是算出来的"。所以每一种透传形态都要在这里登记一次（键=给人看的说法，
 * 值=匹配第 4 参数的正则），并由 ci-probe 逐条钉住"这种形态出现了几次"。
 */
export const SKIP_CAUSE_FORWARDS = {
  '判定透传': 'item\\?\\.cause',
  '面板落点查表': 'mapPanelStepCause\\(\\s*\\{[^}]*\\}\\s*\\)\\.cause',
}

/**
 * 每个"宣布这一组没跑"的调用点都得说清是哪一种没跑（批 AM）。
 *
 * 批 AL 立的是**分档的读数**：来历由三态判定自带（`cause: 'capture'`），汇总按来历数格子。
 * 但它只管到了"采集"那一侧——其余宣布点当时一律落进"另一种没跑"，而"另一种"其实是三种
 * 完全不同的事（没做成 / 没许可 / 没基准）。更要紧的是：**没写第四参数**与**写了但不算数**
 * 在产物里同形，于是"分档分完了"这句话没人能核对。这一把尺子把话变成可证的：
 *   · 每个 `skipGroup(…)` 调用点必须有第 4 参数；
 *   · 第 4 参数只能是词表里的字面量、或词表字面量组成的三元表达式（只有一支会跑，两支都合法）；
 *   · 唯一的例外是 `evidence` 里那句 `item?.cause` —— 来历由判定给，不手写（这条也数出来，
 *     免得谁把 `item?.cause` 抄到别的调用点上冒充"判定给的"）。
 *
 * 它是**静态**的：上不上设备都能跑，所以真机轮之前就能数出漏了几处；运行时那条红线
 * （`judgeCaptureAttribution` 的"缺标签 / 词表外"）兜的是同一件事的另一半——
 * 判定自己没带 cause 的格子。两把都要，缺一把就还有地方可以不说。
 *
 * @param {{source?:string, fnName?:string, causes?:Record<string,string>, forward?:string}} [opt]
 * @returns {{ok:boolean, sites:number, labelled:number, forwarded:number, counts:Object<string,number>, unlabelled:Array<{name:string, reason:string}>, unknown:Array<{name:string, label:string}>, conflicts:string[], unreadable:string[], note:string}}
 */
export function judgeSkipCauseLabels({
  source = '',
  fnName = 'skipGroup',
  causes = SKIP_CAUSES,
  forwards = SKIP_CAUSE_FORWARDS,
} = {}) {
  const keys = Object.keys(causes);
  const fwdNames = Object.keys(forwards ?? {});
  const byForward = Object.fromEntries(fwdNames.map((k) => [k, 0]));
  const text = typeof source === 'string' ? source : '';
  const esc = fnName.replace(/\$/g, '\\$');
  const counts = Object.fromEntries(keys.map((k) => [k, 0]));
  const unlabelled = [];
  const unknown = [];
  const anonNames = [];
  const unreadable = [];
  let sites = 0;
  let labelled = 0;
  let forwarded = 0;
  const re = new RegExp(`(^|[^.\\w$])${esc}\\s*\\(`, 'g');
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const open = m.index + m[0].length - 1;
    // 定义体本身（`function skipGroup(name, …)`）不是调用点：它没有来历可标，标了也没人读。
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    if (/\bfunction\s*$/.test(before)) continue;
    sites++;
    const { args } = callArgs(text, open);
    // 括号没配对时 args=null：这时组名仍从调用括号后面直接抠，报出来才知道是**哪一处**读不出来。
    const nameOf = args ? ((args[0] || '').trim()) : text.slice(open + 1, open + 120);
    const q = /^'([^']*)'/.exec(nameOf) || /^"([^"]*)"/.exec(nameOf);
    const name = q ? q[1] : '(组名不是字面量)';
    if (!args) { unreadable.push(name); continue; }
    const fourth = (args[3] ?? '').trim();
    /* 先算透传形态，再判组名：**顺序错了就等于给所有透传形态都免检**——第一版正是这样，
     * 变异"面板那处的组名写成模板"报了"没有变红"，才把这一处照出来（尺子自己漏在自家 continue 之后）。 */
    const fwdKey = fourth === '' ? null : fwdNames.find((k) => {
      try { return new RegExp(`^(?:${forwards[k]})$`).test(fourth) } catch { return false }
    });
    /* 组名写成模板/表达式时，台账与"跳过要宣布"那把尺子都抠不出名单 ⇒ 已宣布的格子被报成欠账
     * （D5-T-261，过去只在文档里警告过，今天由这里判红）。**唯一的例外**是 evidence 那一处漏斗：
     * 它的组名天生来自调用方（各调用点自己写"某某（本轮采集失效）"），名单也不靠这里解析
     * （台账直接认 `evidence('字面标题', …)` 那一形）——例外只给这一支，不给所有透传形态：
     * 面板那一处虽然也走查表透传，它的组名仍然必须是字面量（上面那条变异就是钉这一点的）。 */
    if (!q && fwdKey !== '判定透传') anonNames.push(nameOf.replace(/\s+/g, ' ').slice(0, 40) || '（没有第一个参数）');
    if (fourth === '') { unlabelled.push({ name, reason: '没有第 4 参数' }); continue; }
    /* 没登记的第 4 参数一律算"来历不明"——放开成"任意变量都行"就等于把这把尺子拆了。 */
    if (fwdKey) { byForward[fwdKey]++; forwarded++; continue; }
    const lits = [...fourth.matchAll(/'([^']*)'/g)].map((lit) => lit[1]);
    if (lits.length === 0) { unlabelled.push({ name, reason: `第 4 参数不是词表字面量（${fourth.slice(0, 24)}）` }); continue; }
    const off = lits.filter((v) => !keys.includes(v));
    if (off.length) { unknown.push({ name, label: off.join('/') }); continue; }
    const uniq = [...new Set(lits)];
    uniq.forEach((k) => { counts[k] += 1; });
    labelled++;
  }
  const conflicts = []; // 保留字段：静态层看分支会误报，冲突只在运行时判（见 judgeCaptureAttribution）
  const bad = [];
  if (sites === 0 && text.length > 0) bad.push('一个宣布点都没扫到：这条尺子在空转（源码没剥注释、或函数名改了没跟上）');
  if (unreadable.length) bad.push(`${unreadable.length} 处宣布点的括号没配对，实参数读不出来（${unreadable.join('、')}）：读不出不等于有，得让人去看那一处`);
  if (unlabelled.length) bad.push(`${unlabelled.length} 处宣布点没带来历标签：${unlabelled.map((u) => `${u.name}（${u.reason}）`).join('、')} ⇒ 分档只能把它们算成"来历不明"`);
  if (unknown.length) bad.push(`${unknown.length} 处宣布点标的来历不在词表里：${unknown.map((u) => `${u.name}→${u.label}`).join('、')}（词表只有 ${keys.join(' / ')}）`);
  if (anonNames.length) bad.push(`${anonNames.length} 处宣布点的**组名不是字面量**（${anonNames.join('、')}）：台账与"跳过要宣布"那把尺子都抠不出名单，已宣布的格子会被报成欠账（D5-T-261）`);
  const perKey = keys.filter((k) => counts[k] > 0).map((k) => `${causes[k]} ${counts[k]} 处`);
  return {
    ok: bad.length === 0 && sites > 0,
    sites,
    labelled,
    forwarded,
    counts,
    unlabelled,
    unknown,
    anonNames,
    conflicts,
    unreadable,
    byForward,
    note: bad.length
      ? bad.join('；')
      : `${sites} 处未跑宣布点全部标了来历：字面量 ${labelled} 处（${perKey.join(' · ')}）+ 透传 ${forwarded} 处（${fwdNames.filter((k) => byForward[k]).map((k) => `${k} ${byForward[k]} 处`).join(' · ') || '无'}）`,
  };
}

/**
 * 自己会交出 `invalid` 的判定，必须同时给出来历（批 AM 的第二把静态尺子）。
 *
 * 为什么单独立一条：`evidence()` 把 `item.cause` 原样透给 `skipGroup`，所以**判定不给标签，
 * 宣布点就没地方可给**——那一格会以"来历不明"进汇总，运行时被 `judgeCaptureAttribution` 判红。
 * 那条红线要上一次设备轮才响；这一条不上设备就能数出来，所以两条都要（缺一把就还有一处可以不说）。
 *
 * 数的是"配没配够"，不是"配在哪一格"：某函数有 7 处 invalid 而只配了 3 个 `cause:` 一定红，
 * 但"7 个 cause 里有 1 个贴到了 passed 上"这一形它看不出来——那一格真折进未跑时由运行时那条兜。
 * 这条限度写在这里而不是藏在实现里（**M3-C-103**：尺子要说清自己管到哪）。
 *
 * @param {{source?:string, fnNames?:string[], causes?:Record<string,string>}} [opt]
 * @returns {{ok:boolean, producers:number, tagged:number, gaps:string[], offVocab:string[], note:string}}
 */
export function judgeInvalidCauseCoverage({
  source = '',
  fnNames = ['judgeCleanupScope'],
  causes = SKIP_CAUSES,
} = {}) {
  const keys = Object.keys(causes);
  const text = typeof source === 'string' ? source : '';
  const gaps = [];
  const offVocab = [];
  let producers = 0;
  let tagged = 0;
  for (const name of Array.isArray(fnNames) ? fnNames : []) {
    const from = text.indexOf(`function ${name}(`);
    if (from < 0) { gaps.push(`${name}：在这份源码里读不到定义（改名或搬走了，这条覆盖检查等于没做）`); continue; }
    // 定义域切到下一个 `export` 为止：注释已被调用方剥掉，这一段里只剩这一个函数的代码。
    const rest = text.slice(from + 1);
    const nxt = rest.search(/\nexport\s/);
    const body = nxt < 0 ? text.slice(from) : text.slice(from, from + 1 + nxt);
    const invs = [...body.matchAll(/'invalid'/g)]
      .filter((m) => !/(?:===|!==)\s*$/.test(body.slice(Math.max(0, m.index - 6), m.index)));
    const cs = [...body.matchAll(/cause:\s*'([^']*)'/g)].map((c) => c[1]);
    producers += invs.length;
    tagged += cs.length;
    if (invs.length === 0) { gaps.push(`${name}：一处 invalid 都没有了——要么它改回两态（那"没采到"又能冒充产品缺陷），要么这把尺子在空转`); continue; }
    if (cs.length < invs.length) {
      gaps.push(`${name}：${invs.length} 处 invalid 只配了 ${cs.length} 个 cause ⇒ 少的那些折进未跑时带着"来历不明"，分档数不可信`);
    }
    const off = [...new Set(cs.filter((c) => !keys.includes(c)))];
    if (off.length) offVocab.push(`${name}→${off.join('/')}`);
  }
  const bad = [...gaps];
  if (offVocab.length) bad.push(`${offVocab.length} 个函数用了词表外的来历：${offVocab.join('；')}（词表只有 ${keys.join(' / ')}）`);
  return {
    ok: bad.length === 0,
    producers,
    tagged,
    gaps,
    offVocab,
    note: bad.length
      ? bad.join('；')
      : `${(Array.isArray(fnNames) ? fnNames : []).join(' / ')} 合计 ${producers} 处 invalid、${tagged} 个 cause ⇒ 每条 invalid 都自带来历，标签全在词表里`,
  };
}

/**
 * 未跑要说清是**哪一种**没跑（批 AL 立读数 · 批 AM 把分档分到底）。
 *
 * 为什么要这一格读数：`captureFailed()` 的粒度是"整轮一次性"——一轮里出现过一帧
 * "屏在变、树不变"，此后所有靠"不在树里"下结论的判据都折成未跑。第十一轮实测就是
 * **1 帧冻结带出 8 格未跑**。这方向没错（宁可整轮保守），代价是归因分辨率：读汇总的人
 * 只知道"未跑 23"，不知道哪几格是被那一帧带走的、哪几格是"没许可 / 上游没跑 / 没有基线"。
 * 分母的账要按来历分档，不然下一次又会拿"未跑 23"去猜"坏了 23"（**D5-T-069** 同一族）。
 *
 * 本函数**不动**那个保守开关，只把已经发生的分档按 `SKIP_CAUSES` 逐档说出来：
 * 采集那一档由 `judgePresence` / `coverList` / `judgeAbsence` 的 invalid 分支自动带上，
 * 其余三档由每个宣布点自己标（静态那把尺子 `judgeSkipCauseLabels` 数的就是它标没标）。
 *
 * 会判红的四形（都是"读数与来历对不上"，不是措辞问题）：
 *   ① 有格子标成"采不到"而本轮一帧都没冻、也没有一次"前台不是我们" ⇒ 有人手写了 cause，或两种采集失效的读数在某条路上丢了；
 *   ② 有格子折进未跑却**没有标签** ⇒ 它落进哪一档全靠猜，分档数不可信；
 *   ③ 标签**不在词表里**（写错、或词表删了没同步）⇒ 它会被算成"另一类"，读数骗人；
 *   ④ 同一格被两种来历各宣布一次 ⇒ 两笔账互相顶包，到底哪一种没跑没人说得清。
 *
 * `focusForeign`（批 BZ）：`capture` 这一档有**两种折因**——树冻结（`staleFrames`）与前台被换走
 * （`focusForeign`，`foldRedByFocus` 那一支也写 `cause: 'capture'`）。只拿冻帧数当凭证，
 * 真机第七轮那格「更多动作」菜单（系统窗口、无包名形状）就会被冤枉成"谁手写了 cause"。
 *
 * @param {{staleFrames?:number, focusForeign?:number|null, groups?:Array<{judgments?:string[], cause?:string}>, causes?:Record<string,string>, skippedTotal?:number|null}} [opt]
 * @returns {{ok:boolean, staleFrames:number, capture:string[], other:string[], untagged:string[], reasons:string[], unknownLabels:Array<{cause:string, titles:string[]}>, conflicts:Array<{title:string, causes:string[]}>, buckets:Array<{key:string, label:string, titles:string[]}>, tallyMismatch:number|null, note:string}}
 */
export function judgeCaptureAttribution({ staleFrames = 0, focusForeign = 0, groups = [], causes = SKIP_CAUSES, skippedTotal = null, earlyExit = null } = {}) {
  const keys = Object.keys(causes);
  const byCause = new Map(keys.map((k) => [k, new Set()]));
  const untagged = new Set();
  const unknownMap = new Map();
  const titleCauses = new Map();
  const all = new Set();
  for (const g of Array.isArray(groups) ? groups : []) {
    const list = Array.isArray(g?.judgments) ? g.judgments : [];
    const cause = typeof g?.cause === 'string' ? g.cause.trim() : '';
    for (const t of list) {
      all.add(t);
      if (!cause) { untagged.add(t); continue; }
      if (!keys.includes(cause)) {
        if (!unknownMap.has(cause)) unknownMap.set(cause, new Set());
        unknownMap.get(cause).add(t);
        continue;
      }
      byCause.get(cause).add(t);
      if (!titleCauses.has(t)) titleCauses.set(t, new Set());
      titleCauses.get(t).add(cause);
    }
  }
  const cap = [...byCause.get('capture')];
  const oth = [...new Set(keys.filter((k) => k !== 'capture').flatMap((k) => [...byCause.get(k)]))];
  const conflicts = [...titleCauses.entries()]
    .filter(([, s]) => s.size > 1)
    .map(([title, s]) => ({ title, causes: [...s].map((k) => causes[k]) }));
  const bad = [];
  if (cap.length > 0 && staleFrames === 0 && focusForeign === 0) {
    bad.push(`有 ${cap.length} 格被标成"因采不到折成未跑"，而本轮一帧都没冻、焦点读数里也没有一次"前台不是我们"：来历标签与实测对不上，先查是谁手写了 cause、或两种采集失效的读数在哪条路上丢了`);
  }
  if (untagged.size) {
    const ids = [...untagged];
    bad.push(`${ids.length} 格折进未跑却没标来历（${ids.slice(0, 12).join('、')}${ids.length > 12 ? ` 等 ${ids.length} 格` : ''}）：这些格子落进哪一档全靠猜，词表在 device-guard 的 SKIP_CAUSES`);
  }
  if (unknownMap.size) {
    bad.push([...unknownMap.entries()]
      .map(([c, s]) => `"${c}"不在词表里，${s.size} 格因此掉进"另一类"（${[...s].slice(0, 8).join('、')}）`)
      .join('；'));
  }
  if (conflicts.length) {
    bad.push(`${conflicts.length} 格被两种来历各宣布一次（${conflicts.slice(0, 6).map((c) => `${c.title}＝${c.causes.join(' / ')}`).join('；')}）：两笔账互相顶包，这一档的数不可信`);
  }
  // 同一标题可能出现在两个组里（互斥分支各宣布一次）："未跑共 N 格"只能按**并集**数，
  // 按各档相加会把一格数成两格，而这个数正是要拿去和台账对账的。
  const total = all.size;
  /* 批 CF（**D5-T-317** 修法① / D7 `T-EARLY-CAUSE-BULK-1`）：提前收场时"后面整段没走到"是
   * **一条回合级事实**——那些格的标题只能运行时由对账算出来，逐格伪造宣布既过不了台账的静态名单，
   * 也会把"没走到"混进各档来历里。这里把它归成一格、报条数，并计入同一个分母：分档与末行从此同数。
   * `earlyExit.count` 由**调用点**从 `reconcile` 的 `undeclaredNotRun` 现算，本函数不猜。 */
  const earlyCount = earlyExit && Number.isInteger(earlyExit.count) && earlyExit.count > 0 ? earlyExit.count : 0;
  const totalWithEarly = total + earlyCount;
  const otherLabels = keys.filter((k) => k !== 'capture').map((k) => causes[k]).join(' / ');
  const perKey = keys.filter((k) => byCause.get(k).size)
    .map((k) => `${causes[k]} ${byCause.get(k).size} 格`)
    .join(' · ');
  const tail = total === 0 && staleFrames === 0
    // 烟测第二轮才抓到的措辞错：零帧 + 零格时旧写法仍念"未跑都是…那一类来历"，
    // 那句暗示存在未跑的格子，而这一轮一格都没有（**M3-C-103** 第⑥点：烟测要打印完整句子）。
    ? '本轮既没出现"屏在变、树不变"，也没有任何格子进未跑清单'
    : staleFrames > 0
      ? (cap.length
        ? `其中 ${cap.length} 格是被"本轮采不到"这道闸门折进未跑的；另 ${total - cap.length} 格是被宣布成"${otherLabels}"那一类（各自的为什么写在未跑清单里逐条说着，本行不替它们猜）`
        : '但没有一格被"采不到"这道闸门折进未跑——要么这一轮没走到会用界面的那几步，要么那几步缺了退路（这句只报形状，不猜根因）')
      : (cap.length
        ? `其中 ${cap.length} 格是被采集闸门折进未跑的，折因不是冻帧、是前台被换走（焦点读数里 ${focusForeign} 次"前台不是我们"）` +
          (total > cap.length ? `；另 ${total - cap.length} 格是别类来历` : '')
        : `没有格子被采集闸门折过：${total} 格都是"${otherLabels}"那一类来历`);
  const head = `冻结 ${staleFrames} 帧 · 未跑共 ${totalWithEarly} 格${perKey ? ` · ${perKey}` : ''}${earlyCount ? ` · 提前收场后整段未走 ${earlyCount} 格（归属由对账读数补）` : ''}`;
  /* 与末行那句"未跑 N"对账（批 AO · 模拟器第一轮 w28 教的）：分档数的是**有人宣布过**的格子，
   * 末行数的是**期望集里没跑到**的格子——同一个分母的两种说法。两个数不等时不许各说各的：
   * w28 那轮 `未跑共 3 格` 与末行 `未跑 4` 差的那一条（`D-135`）恰恰就是没人宣布的欠账，
   * 而它过去只能靠读的人把两行数字对一眼才发现。差额写进这一行，就不用人记着去比。 */
  const tally = Number.isFinite(skippedTotal) ? skippedTotal : null;
  const tallyMismatch = tally === null ? null : tally - totalWithEarly;
  const tallyClause = tally === null || tally === totalWithEarly ? ''
    : tally > totalWithEarly
      ? `｜末行未跑共 ${tally} 条，比这里多 ${tally - totalWithEarly} 条：多出来的那些**没人宣布过**，分档数不到它们（见下面 [!] 行）`
      : `｜末行未跑只有 ${tally} 条，比这里少 ${totalWithEarly - tally} 格：宣布过的格子有几条其实跑了、或标题不在期望集里（那按台账那条对账）`;
  return {
    ok: bad.length === 0,
    staleFrames,
    capture: cap,
    other: oth,
    untagged: [...untagged],
    /** 提前收场后整段没走到的格数（回合级事实，按 0 计时要与"没有提前收场"同形）。 */
    early: earlyCount,
    // 红线单独留一份，好让汇总把"那一句"印在 `[!]` 行里而不是把整条读数重印一遍；
    // 分母仍然在 `note` 里——读数被判红顶掉是批 AL 之前那种"只剩一句红线"的形状。
    reasons: bad,
    unknownLabels: [...unknownMap.entries()].map(([cause, s]) => ({ cause, titles: [...s] })),
    conflicts,
    buckets: keys.map((k) => ({ key: k, label: causes[k], titles: [...byCause.get(k)] })),
    tallyMismatch,
    // 判红也要把分母念出来：否则整句读数被红线顶掉，下一轮又只剩"未跑 23"那种没人能核对的形状。
    note: `${head}${tallyClause} · ${bad.length ? bad.join('；') : tail}`,
  };
}

/**
 * 焦点归属（批 AZ · `T-FOCUS-READ-1` · **D5-T-293**）：把 `dumpsys window` 里那行
 * `mCurrentFocus=Window{<hash> u<user> <包名/Activity>}` 判成三档之一。
 *
 * 为什么要这一把：真机第十六轮 `D-098`/`D-104`/`D-105` 三条红报的是"入口没滑进屏"，
 * 而同一轮面板段末了那行焦点明写着 `NotificationShade`——**系统下拉面板占着前台时，
 * 滑动打在 shade 上、dump 读的也是 shade 的树**，那三条红既不能确认是产品缺陷、也不能归给环境。
 * 缺的不是文字，是"每个现场都带着谁在前台"。
 *
 * 三条口径写死在判定里：
 * ① **读不到那一行 ⇒ `unreadable`，绝不折成 `ours`**——"没看到别的应用"不等于"在我们这一侧"
 *    （这正是 `screenSize()` 那把兜底值废掉 `unreadable` 的同族错，M3 里那条）。
 * ② 系统窗口（`NotificationShade` 这类没有 `包名/Activity` 形状的）算 `foreign`：它确实不在我们这一侧。
 * ③ 包名比对用**集合**，不用前缀：`zcx.datainsight` 与 `zcx.datainsight.debug` 是两回事，
 *    而"以我们的包名开头"会把别人家的 `zcx.datainsight.other` 也认成自己。
 *
 * @param {{ focusLine?: string, ourPackages?: string[] }} input
 */
export function judgeFocusOwnership({ focusLine, ourPackages } = {}) {
  const ours = Array.isArray(ourPackages) && ourPackages.length > 0 ? ourPackages : ['zcx.datainsight']
  const raw = typeof focusLine === 'string' ? focusLine.trim() : ''
  if (raw === '') {
    return { state: 'unreadable', pkg: null, window: '', foreign: false, note: '焦点那一行读不到（没有 mCurrentFocus 或 dumpsys 失败）——按"没观察过"处理，不当成在我们这一侧' }
  }
  const brace = /\{([^}]*)\}/.exec(raw)
  if (!brace) {
    return { state: 'unreadable', pkg: null, window: raw.slice(0, 60), foreign: false, note: `焦点那行里没有 Window{…} 的形状（读到「${raw.slice(0, 40)}」）——按"没观察过"处理` }
  }
  const inner = brace[1].trim()
  const tokens = inner.split(/\s+/)
  const last = tokens[tokens.length - 1] ?? ''
  const hasPkg = last.includes('/')
  const pkg = hasPkg ? last.split('/')[0] : null
  const isOurs = hasPkg && ours.includes(pkg)
  return {
    state: isOurs ? 'ours' : 'foreign',
    pkg,
    window: last,
    foreign: !isOurs,
    note: isOurs
      ? `前台是我们自己（${last}）`
      : `前台不是本应用（${hasPkg ? `包名 ${pkg}` : '系统窗口，没有包名形状'}）——这一段里"没读到"要说成采集失效，不能说成界面上没有`,
  }
}

/**
 * 界面段的焦点覆盖（批 AZ · `T-FOCUS-READ-1` 的第①条完成判据）。
 *
 * 「每段界面判据收场都交出焦点」这件事如果不数一遍，就会退化成"只在两处读"——
 * 而第十六轮那三条红缺的正是第三处。所以这里把**声明的段名单**与**实际读数**取差集：
 * 名单里少一段没有读数 ⇒ `gap` 并点名是哪几段（这一条判红）；
 * 读数里出现名单外的段 ⇒ **只宣布不判红**——那些是滑动循环里的中途复查（`reveal 往回扫的那一段`
 * 这类），它们本来就不该在段名单里，把它们算成缺陷等于把"读得多了一处"当成错。
 * 名单或读数取不到 ⇒ `unreadable`，**不许把"没登记"读成"齐"**。
 *
 * `foreign` 只是**说破**哪几段收场时前台不是我们（那些段的"没读到"由驱动侧按采集失效走），
 * 这一把尺子自己不宣布产品结论。
 *
 * @param {{ segments?: string[], readings?: Array<{ segment?: string, state?: string, expected?: boolean }> }} input
 */
export function judgeFocusCoverage({ segments, readings } = {}) {
  const list = Array.isArray(segments) ? segments.filter((s) => typeof s === 'string' && s !== '') : []
  const got = Array.isArray(readings) ? readings : null
  if (list.length === 0 || got === null) {
    return { ok: false, state: 'unreadable', missing: [], extra: [], foreign: [], unexpectedForeign: [], note: '段名单或焦点读数取不到——不能当成"每段都读了"' }
  }
  const declared = new Set(list)
  const readSet = new Set(got.map((r) => (r && typeof r.segment === 'string' ? r.segment : '')).filter((s) => s !== ''))
  const missing = list.filter((s) => !readSet.has(s))
  const extra = [...readSet].filter((s) => !declared.has(s))
  const foreign = got.filter((r) => r && r.state === 'foreign').map((r) => r.segment)
  // 「预期内」的离席（第 ⑮ 段本来就在系统文件选择器那个 App 里）**不算**采集失效的因；
  // 把预期内的离席也计成外来前台，等于让这一段自己把整段的判据折成未跑。
  const unexpectedForeign = got.filter((r) => r && r.state === 'foreign' && r.expected !== true).map((r) => r.segment)
  const unread = got.filter((r) => r && r.state === 'unreadable').map((r) => r.segment)
  const parts = [`声明 ${list.length} 段 · 读到 ${readSet.size} 段`]
  if (unexpectedForeign.length) parts.push(`前台不是我们（要按采集失效走）：${unexpectedForeign.join('、')}`)
  if (foreign.length > unexpectedForeign.length) parts.push(`其中属预期内离席（跨 App 那一段本来在别人家）：${foreign.length - unexpectedForeign.length} 次`)
  if (unread.length) parts.push(`焦点读不到（按没观察过，不折成我们这一侧）：${unread.join('、')}`)
  if (extra.length) parts.push(`中途复查（名单外，只宣布）：${extra.length} 处`)
  if (missing.length) parts.push(`没交焦点读数的段：${missing.join('、')}`)
  const ok = missing.length === 0
  return { ok, state: ok ? 'complete' : 'gap', missing, extra, foreign, unexpectedForeign, unread, note: parts.join(' · ') }
}

/**
 * 批 BF（真机 UI 走查 **P0-① / 清单 B-3**，D7 `T-UI-HITZONE-1`）：**动作按钮的可点框，不许被别的可点框整框包住**。
 *
 * 为什么要有这一格：走查在设置页实测到——引擎卡那一行的可点框 `[104,458][1096,614]`
 * 把「重启引擎」`[424,458][672,614]` 与「刷新」`[685,458][1018,614]` **整框包含**（同一 y 带），
 * 于是按"想展开"的落点 (600,536) 打下去，实际挨那一下的是**重启引擎**（pid `13320 → 29414`）。
 * 这不是美观问题：一行文案写着"展开"而它的可点区里藏着"重启"，**点的人无法从屏幕上知道这一点**，
 * 读屏与自动化也同样无法（两者都只能按可点框定位）。所以产品侧把行的 `clickable` 摘掉之后，
 * 必须由**真帧**证它真的不叠了——只看代码就是两处权威（批 BA 记过那一形）。
 *
 * 判法（只看可点框之间的**整框包含**，不看像素重叠——两个按钮挨着放本来就会共享边界）：
 *   · `clean`     —— 名单里的每颗动作都读到了可点框，且没有任何**可点祖先**整框包住它；
 *   · `nested`    —— 有可点祖先整框包住它 ⇒ 红，点名是哪一个动作被哪一个框盖住；
 *   · `no-actions`—— 名单里一个动作都没在这一帧读到可点框 ⇒ **这一屏没被观察到**，不下结论
 *                    （可能没切到设置页、可能文案改了；把它读成"不重叠"就是无据的绿）；
 *   · `unreadable`—— 没给节点 / 节点里没有可点框 ⇒ 同上，按没观察过处理；
 *   · `no-labels` —— 调用点没交出动作名单 ⇒ 无从比（不是"没问题"）。
 * `note` 带分母（**C-123**：报结论要说清它看了几处）：查了几颗、读到几颗、包住的有几对。
 *
 * @param {{nodes?:Array<{clickable:boolean,bounds:string,parent:number|null,text?:string,desc?:string,subtreeLabels?:string[]}>, actionLabels?:string[]}} opt
 */
export function judgeClickableNesting({ nodes = [], actionLabels = [] } = {}) {
  const list = Array.isArray(nodes) ? nodes : []
  const want = (Array.isArray(actionLabels) ? actionLabels : []).map((s) => String(s ?? '').trim()).filter((s) => s !== '')
  const rectOf = (b) => {
    const m = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(String(b ?? ''))
    return m ? { l: Number(m[1]), t: Number(m[2]), r: Number(m[3]), b: Number(m[4]) } : null
  }
  const area = (q) => Math.max(0, q.r - q.l) * Math.max(0, q.b - q.t)
  // 整框包含：外框四条边都不在内框之外，且面积更大（同框重合由 `>` 挡掉——那是同一个节点）。
  const contains = (outer, inner) => outer.l <= inner.l && outer.t <= inner.t && outer.r >= inner.r && outer.b >= inner.b
    && area(outer) > area(inner)
  const named = (n, w) => {
    const own = [n?.text, n?.desc].map((v) => String(v ?? '').trim()).filter((s) => s !== '')
    const sub = Array.isArray(n?.subtreeLabels) ? n.subtreeLabels.map((s) => String(s)) : []
    return own.includes(w) || sub.includes(w)
  }
  const labelOf = (n) => {
    const own = String(n?.text ?? '').trim() || String(n?.desc ?? '').trim()
    const sub = (Array.isArray(n?.subtreeLabels) ? n.subtreeLabels : []).filter((s) => String(s).trim() !== '')
    return own !== '' ? own : (sub.length > 0 ? `${sub.join('、')}` : String(n?.class ?? '').trim() || '（无名框）')
  }
  // 形状写成 `!Array.isArray(...) || want.length === 0` 而不是裸 `if (want.length === 0) {`：
  // 后者在本文件里已有一处**变异锚点**按逐字形状取（`bf-narrow-1.txt` 报"命中 2 次，要求恰好 1 次"），
  // 同形两处＝那条变异从此咬不准（**D5-T-313** 的近邻形：锚点带的是排版形状，不是语义）。
  if (!Array.isArray(actionLabels) || want.length === 0) {
    return { ok: false, state: 'no-labels', checked: 0, found: 0, foundLabels: [], nested: [], pairs: [],
      note: '调用点没交出动作名单 `actionLabels` ⇒ 这一格无从比，不许读成"可点区不重叠"' }
  }
  if (list.length === 0 || !list.some((n) => n?.clickable === true)) {
    return { ok: false, state: 'unreadable', checked: want.length, found: 0, foundLabels: [], nested: [], pairs: [],
      note: `这一帧没读到任何可点框（节点 ${list.length} 条）⇒ 可点区这一维**没被观察过**，不许读成"不重叠"（C-040）` }
  }
  /* 首版这里写的是"每个名字取**第一个**命中的可点节点"——结果在真帧上把该咬的那一形放走了
   * （`android/build/bf-smoke-1.txt` 的 ① 读成 `clean`）：外层那一行的 `subtreeLabels` 里**也写着**
   * 「重启引擎」（子节点的标签会上浮，批 BE 刚把这一维补全），按索引第一颗命中的就是**那一行**，
   * 而它没有可点祖先 ⇒ 于是尺子去比了"盖人的那一颗"，没比"被盖的那一颗"（**D5-T-320**：
   * 与"按名字匹配会撞上含该名的更大容器"同族，批 AV 的 `bottom: true` 学过一次）。
   * 现在**每个名字的所有可点命中都进来**，逐个问"你有没有可点祖先整框包住你"；
   * 外层那一颗自己也会进候选（它没有可点祖先 ⇒ 不贡献 pair），但它的存在要在 note 里报出来：
   * "同一个名字在这一帧有两块可点框、其中一块套着另一块"——**这一句本身就是那一形**。 */
  const hits = []
  const seenIdx = new Set()
  for (const w of want) {
    for (let i = 0; i < list.length; i += 1) {
      const n = list[i]
      if (n?.clickable !== true || seenIdx.has(i)) continue
      const r = rectOf(n.bounds)
      if (!r) continue
      if (named(n, w)) { seenIdx.add(i); hits.push({ w, i, n, r }) }
    }
  }
  if (hits.length === 0) {
    return { ok: false, state: 'no-actions', checked: want.length, found: 0, foundLabels: [], nested: [], pairs: [],
      note: `这一帧里${want.map((w) => `「${w}」`).join(' / ')}都没读到可点框（可点节点 ${list.filter((n) => n?.clickable === true).length} 个）`
        + '⇒ 这一屏没被观察到（没走到那一页 / 文案换了都可能），不许读成"可点区不重叠"' }
  }
  const foundLabels = [...new Set(hits.map((h) => h.w))]
  const pairs = []
  for (const h of hits) {
    let p = Number.isFinite(h.n.parent) ? h.n.parent : null
    const seen = new Set([h.i])
    while (p !== null && !seen.has(p)) {
      seen.add(p)
      const a = list[p]
      if (a?.clickable === true) {
        const ar = rectOf(a.bounds)
        if (ar && contains(ar, h.r)) pairs.push({ action: h.w, actionBounds: h.n.bounds, container: labelOf(a), containerBounds: a.bounds })
      }
      p = Number.isFinite(a?.parent) ? a.parent : null
    }
  }
  const base = `动作名单 ${want.length} 颗 · 这一帧读到可点框 ${hits.length} 颗 · 被可点祖先整框包住 ${pairs.length} 处`
  return pairs.length === 0
    ? { ok: true, state: 'clean', checked: want.length, found: hits.length, foundLabels, nested: [], pairs: [],
        note: `读到的每颗动作按钮都没有可点祖先整框包住它（${base}）⇒ "看着像展开、实际按到重启"那一形不在场` }
    : { ok: false, state: 'nested', checked: want.length, found: hits.length, foundLabels,
        nested: pairs.map((p) => p.action), pairs,
        note: `${base}：${pairs.map((p) => `「${p.action}」${p.actionBounds} 被可点框 ${p.containerBounds}（${p.container}）整框包住`).join('；')}`
          + '——同一块屏幕上"展开"与"重启"共用一片可点区，落点挨谁由 z 序决定，不由人看到的文案决定（走查 B-3 的实测形状）' }
}

/**
 * 被点那一颗的**可点性画像**（批 BI / D7 `T-NAV-TAP-NOOP-1` 的候选①读数）。
 *
 * 为什么要有它：第二十轮把"点了导航却不换页"剩下三条候选，而**这三条都没有专属读数**——
 *   (a) 命中的外层容器收了事件却不往转发（那一下其实没人接）；
 *   (b) Compose 的手势时序（点了，但要等下一帧才生效）；
 *   (c) 页面早就换了，是**顶栏副标题迟到**才让判据读成"没换页"。
 * `judgeNavTapLanding` 那格交的是几何（落在哪一带）与身份（那颗叫什么），
 * 而"它接不接这一下"是第三种事实：`可点=否` 一句话同时罩着 (a) 与"它压根是被禁用的"，
 * 修法完全不同（前者要改点目标，后者是产品态）。这一格把那一句拆开。
 *
 * 四档 + 一档不下结论（**别折三态**，C-040）：
 *   · `self-clickable` —— 那颗自己 `clickable=true` ⇒ (a) 在**这一颗上**不成立，它自己就是接点击的那层；
 *   · `ancestor-clickable` —— 自身不可点、祖先链里第 `clickableAncestor` 层可点（配合 `redirected`
 *     说清"我们把点挪上去了没有"）；
 *   · `no-clickable-in-chain` —— 自身不可点且整条祖先链**没有**可点的 ⇒ "这一下没有接收者"这一支的形状；
 *   · `disabled` —— 读到 `enabled=false`：那颗当时就不接受操作（这一支**以前从来没有过读数**）；
 *   · `unreadable` —— 没给目标、或关键字段是 `undefined`（调用方没接 `parseFrameNodes`／投影又折掉了）
 *     ⇒ 这一格没被观察过，**不许**读成"它可点"或"它被禁用"。
 *
 * 优先级：`disabled` 在 `self-clickable` 之前判——`enabled=false` 而 `clickable=true` 的形状
 * 按"禁用"报更有动作可做，但 note 里两个值都要交出，不由状态吞掉另一个事实。
 *
 * `ok` 的口径与批 BF 那把尺子逐字一致（**只有绿档才 `ok:true`**）：`self-clickable` /
 * `ancestor-clickable` 为真，`disabled` / `no-clickable-in-chain` / `unreadable` 为假。
 * 这一条本批首跑就是靠固定输入抓出来的——我先写成"只要有读数就 `ok:true`"，
 * 与台账里 `record` 传的绿条件（那两个状态的或）成了两处权威，`device-guard` 那把尺子当场报红。
 */
export function judgeTapTargetProfile({ target = null, redirected = 0, hits = null, label = '' } = {}) {
  const t = target && typeof target === 'object' ? target : null
  const want = String(label ?? '')
  const asTri = (v) => (v === true || v === false ? v : null)
  const clickable = t ? (t.clickable === true || t.clickable === false ? t.clickable : undefined) : undefined
  const enabled = t ? asTri(t.enabled ?? null) : null
  const anc = t && Number.isFinite(t.clickableAncestor) ? t.clickableAncestor
    : (t && t.clickableAncestor === null ? null : undefined)
  const cls = t ? String(t.class ?? '') : ''
  const bounds = t ? String(t.bounds ?? '') : ''
  const redir = Number.isFinite(redirected) ? redirected : 0
  const base = `${want === '' ? '被点那颗' : `「${want}」那颗`}：clickable=${clickable === undefined ? '(没读到)' : clickable} · enabled=${enabled === null ? '(没读到)' : enabled} · 可点祖先=${anc === undefined ? '(没读到)' : (anc === null ? '无' : `上 ${anc} 层`)} · 改点=${redir > 0 ? `上移 ${redir} 层` : '未改'}${cls ? ` · class=${cls}` : ''}${bounds ? ` · ${bounds}` : ''}${Number.isFinite(hits) ? ` · 同名命中 ${hits} 颗` : ''}`
  if (!t || clickable === undefined || anc === undefined) {
    return { ok: false, state: 'unreadable', clickable: clickable ?? null, enabled, ancestor: anc === undefined ? null : anc, redirected: redir, note: `可点性画像没读到（${base}）⇒ 这一格本轮没被观察过：既不能说"它接了这一下"，也不能说"没人接"（没观察到 ≠ 观察到了否）` }
  }
  if (enabled === false) {
    return { ok: false, state: 'disabled', clickable, enabled, ancestor: anc, redirected: redir, note: `那颗当时是**禁用态**（${base}）⇒ "点了没反应"在这一点上有了自己的读数：不是事件没转发，是它此刻不接受操作` }
  }
  if (clickable === true) {
    return { ok: true, state: 'self-clickable', clickable, enabled, ancestor: anc, redirected: redir, note: `那颗自己就是可点的那一层（${base}）⇒ 候选(a)"外层收事件不转发"在这一颗上不成立` }
  }
  if (Number.isFinite(anc)) {
    return { ok: true, state: 'ancestor-clickable', clickable, enabled, ancestor: anc, redirected: redir, note: `自身不可点、往上 ${anc} 层才可点（${base}）${redir > 0 ? '，且本次已把点挪到那一层' : '，本次**没挪**（祖先坐标读不到或开关未开）——挪没挪要写清，否则下一轮无法归因'}` }
  }
  return { ok: false, state: 'no-clickable-in-chain', clickable, enabled, ancestor: anc, redirected: redir, note: `自身不可点且整条祖先链里没有可点的（${base}）⇒ "这一下没有接收者"那一支有了形状（**仍不点根因**：链上没有可点节点可能是树不全，也可能真是无人接）` }
}

/**
 * 点了导航之后，用**连采两帧**分辨"迟到"与"没换页"（批 BI / `T-NAV-TAP-NOOP-1` 的候选(b)(c) 读数）。
 *
 * 旧形状只有一帧：等 1400ms 采一次，读不到副标题就写"没到这一页"。于是不换页（b 之外的真失败）
 * 与**页早就换了、副标题还在路上**（c）在产物里是同一句话——这一格把那一秒拆成两笔采样：
 *   · `arrived-near` —— 短帧（约 400ms）里锚点文本已在 ⇒ 换页即时，(b)(c) 两支都不成立；
 *   · `arrived-late` —— 短帧没有、长帧（约 1600ms）有 ⇒ **候选(c) 成立**：页面换了，是我们采早了；
 *   · `not-arrived` —— 两帧都真采到内容而都没有锚点 ⇒ "点了而页面没换"这一支第一次有自己的读数
 *     （**仍只写形状不点根因**，(a) 要靠 `judgeTapTargetProfile` 那一格）；
 *   · `unreadable` —— 任一帧采集失效／空帧 ⇒ 不许说"没换页"（C-040 / EX-11 第 6 步同口径）。
 *
 * `sameFramePair` 由调用方给（它才知道本轮有没有"屏在变而树不变"的冻结履历）；两帧逐字相同
 * 时把它写进 note——**它是"没换页"与"树冻结"共同的形状**，不写出来就会被读成前者。
 */
export function judgeNavFrameEffect({ near = null, late = null, anchor = '', nearCaptured = true, lateCaptured = true, framesIdentical = null } = {}) {
  const a = String(anchor ?? '')
  const nearOk = nearCaptured && typeof near === 'string' && near.length > 400
  const lateOk = lateCaptured && typeof late === 'string' && late.length > 400
  const seenIn = (frame) => (a !== '' && typeof frame === 'string' ? frame.includes(a) : null)
  const nearHit = nearOk ? seenIn(near) : null
  const lateHit = lateOk ? seenIn(late) : null
  const shape = `短帧=${nearOk ? (nearHit === null ? '(没采到)' : nearHit ? '有锚点' : '无锚点') : '(没采到)'} · 长帧=${lateOk ? (lateHit === null ? '(没采到)' : lateHit ? '有锚点' : '无锚点') : '(没采到)'} · 锚点文本="${a === '' ? '(调用方没给)' : a}"${framesIdentical === true ? ' · 两帧逐字相同' : framesIdentical === false ? ' · 两帧不同' : ''}`
  if (a === '') {
    return { ok: false, state: 'unreadable', nearHit, lateHit, note: `没给锚点文本，这一格无从分辨迟到与没换页（${shape}）⇒ 不下结论` }
  }
  if (!nearOk || !lateOk) {
    return { ok: false, state: 'unreadable', nearHit, lateHit, note: `两帧里至少一帧没真采到（${shape}）⇒ "点了而页面没换"这句今天没有读数，既不算成立也不算被排除（没采到 ≠ 观察到了否）` }
  }
  if (nearHit) return { ok: true, state: 'arrived-near', nearHit, lateHit, note: `约 400ms 那一帧就读到锚点（${shape}）⇒ 换页即时，"时序慢"与"副标题迟到"两支在本轮都不成立` }
  if (lateHit) return { ok: true, state: 'arrived-late', nearHit, lateHit, note: `短帧没有、长帧读到（${shape}）⇒ **候选(c)"副标题迟到"成立**：页面在换，只是第一帧采早了——这一格从此不许把"短帧没读到"写成"没换页"` }
  return { ok: false, state: 'not-arrived', nearHit, lateHit, note: `两帧都真采到而都没有锚点（${shape}）⇒ "点了那颗而页面没换"第一次有了自己的读数${framesIdentical === true ? '；注意两帧逐字相同——这与"无障碍树冻结"是同一个形状，本轮不分辨' : ''}。**仍不点根因**：接不接这一下由可点性画像那一格说` }
}

/**
 * T-TAP-EFFECT-COMMON-1（D7 立案）：**同节拍的前后对帧**——点前 frame → tap → 约 400ms 后 frame，
 * 交出"这一下有没有改变界面树"。它只交形状（changed / unchanged / unreadable）与可读差摘要，
 * **不归因**：unchanged 可能是点空、没接、或树冻结三支，分不清就照实说分不清。
 * 对照读数（同屏另一颗已知能生效的控件）用来把"这一颗单独坏"与"整屏点击链坏了"分开——
 * 那一步由调用方把两格读数并排来谈，不在本函数里下共性结论。
 */
export function judgeTapEffectPair({ before = null, after = null, beforeCaptured = true, afterCaptured = true } = {}) {
  const okB = beforeCaptured && typeof before === 'string' && before.length > 400
  const okA = afterCaptured && typeof after === 'string' && after.length > 400
  if (!okB || !okA) {
    return {
      state: 'unreadable',
      note: `两帧里至少一帧没真采到（前=${okB ? '采到' : '没采到'} / 后=${okA ? '采到' : '没采到'}）⇒ "状态有没有变"这一格没有读数（没采到 ≠ 没变）`,
    }
  }
  if (before === after) {
    return { state: 'unchanged', note: '两帧逐字相同 ⇒ 这一下没有改变界面树（点空 / 没接 / 树冻结三支不在这里分）' }
  }
  const texts = (x) => new Set([...String(x).matchAll(/text="([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean))
  const checked = (x) => new Set([...String(x).matchAll(/checked="true"[^>]*?(?:text|content-desc)="([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean))
  const tb = texts(before)
  const ta = texts(after)
  const gained = [...ta].filter((t) => !tb.has(t)).slice(0, 3)
  const lost = [...tb].filter((t) => !ta.has(t)).slice(0, 3)
  const sb = checked(before)
  const sa = checked(after)
  const stateChanged = [...sa].some((x) => !sb.has(x)) || [...sb].some((x) => !sa.has(x))
  const note = `两帧不同 · 新增文本${gained.length ? `「${gained.join('、')}」` : '0 条'} · 消失文本${lost.length ? `「${lost.join('、')}」` : '0 条'}${stateChanged ? ' · 勾选/焦点态有变' : ''}`
  return { state: 'changed', gained, lost, note }
}

/**
 * APK 新鲜度那把粗筛的**输入面**（批 BI 第二格 / 立案 D5-T-330）。
 *
 * 现场：第二十一轮在开跑第 ② 步就收场——`apkFreshness` 把 `app/src/test/**` 也算成"界面源码"，
 * 而批 BG 新加的那支 JVM 测试比 APK 新 ⇒ 它报"跑的是错版产物"。可**打包权威表说的是另一回事**：
 * `build-fingerprint.mjs` 的 `GROUPS` 里 `app/src/test/**` 属 **criteria**（不进包），
 * 只有 `app/src/main/java|res` 与 gradle 配置属 `shell`（进包）。两处权威各执一词，
 * 代价由真机付：一整轮带模型的回归被一条 mtime 粗筛挡在门外，而那条粗筛的理由是假的。
 *
 * 这一支把"什么算界面输入"从驱动里拿出来做成纯函数，因为它是**判据**而不是流程：
 *   · `assets`（make-payload 的产物：插件声明 + 构建证据）不算——出包链每轮重写它；
 *   · `app/src/test` 与 `app/src/androidTest` 不算——它们不进包（与 `GROUPS` 同源）；
 *   · 其余 `app/src/**`（`main/java` / `main/res`）与四个 gradle 文件算。
 * 交回 `dropped` 逐条带理由：新鲜度那句红话要说清它**看了哪些、按什么规则排掉了哪些**（C-123）。
 */
export function filterApkFreshnessInputs({
  paths = [],
  skipUnderSrc = ['test', 'androidTest'],
  assetsRel = 'app/src/main/assets',
} = {}) {
  const list = Array.isArray(paths) ? paths : []
  const norm = (p) => String(p ?? '').replaceAll('\\', '/')
  const kept = []
  const dropped = []
  for (const raw of list) {
    const p = norm(raw)
    if (p.includes(assetsRel)) { dropped.push({ p, id: 'assets', why: '随包资产（make-payload 每轮重写，不代表界面）' }); continue }
    /* 只认 `/src/<档名>/` 这一段：**按路径片段判，不按子串判**。
     * 写成 `p.includes('test/')` 会把 `app/src/main/java/.../test/Foo.kt`（一个真进包的类）也排掉，
     * 那是"排除面大于判定域"那一族（规则：计数域必须等于判定域）。 */
    const hit = skipUnderSrc.find((d) => p.includes(`/src/${d}/`))
    if (hit) { dropped.push({ p, id: 'src-test', why: `测试源码不进包（GROUPS 里属 criteria：${hit}）` }); continue }
    kept.push(raw)
  }
  return { kept, dropped, counts: { total: list.length, kept: kept.length, dropped: dropped.length } }
}

/**
 * 被新鲜度粗筛**摘出去**的那几类输入，各自由谁兜住（批 CP / D7 `T-EMUBUILD-1` 的验收那一半）。
 *
 * 为什么必须有这张表：D5-T-330 把 `assets` 与 `src/test` 从 `D-003` 的比较集里摘出去是**对的**
 * （它们不代表界面），但"摘出去"这句话本身不给任何保证——一道闸挪到另一道闸的盲区里，
 * 比留着误报更糟。所以每一类摘掉的都必须点名一个**真在读它的闸**，
 * 由 ci-probe 的 `freshness-deferral-coverage` 双向对账：函数排除了而这里没声明 ⇒ 红；
 * 这里声明了而函数不再那样排 ⇒ 也红；点名的兜底闸文件或符号不在场 ⇒ 红。
 */
export const FRESHNESS_DEFERRALS = [
  {
    id: 'assets',
    coveredBy: 'android/audit-apk.mjs',
    symbol: 'reconcileEvidence',
    note: '批 CU 重指（原兜底 payload-marker-check 整件退役）：assets 现在只有插件声明与构建证据，'
      + '前者与仓库根逐字比字节、后者的 schema/摘要形状/组名单逐项对账——改了声明而没重出包由它拦，不由 mtime 拦',
  },
  {
    id: 'src-test',
    coveredBy: 'android/build-fingerprint.mjs',
    symbol: 'packageVerdictOf',
    note: '测试源码属 criteria 组（GROUPS 同源）：它变了只该让尺子出声，包侧由包字节哈希 + sidecar 判身份',
  },
]

/**
 * 破坏性动作的"代价预告"（批 CC，D7 `T-UI-DESTRUCTIVE-1`，走查报告 B-2 / P0-②）。
 *
 * 判的是**同一时刻、同一弹窗**里四处读数互相咬合：标题「报告历史（N 份）」、
 * 按钮「清空历史（N 份）」、确认句「清空全部 N 份…最近一份是…不可恢复」，
 * 以及点「取消」之后标题那份数**没变**——最后这一处是本格唯一的安全证明：
 * 真机清库无常备许可，本轮永远不许走到「确认清空」，所以"取消真的没删东西"必须由份数说出来，
 * 不能由脚本注释宣称（同族：**C-105** 外部状态的还原要读过实况才算还原）。
 *
 * prefs 侧那个数（`parseHistoryCount`）只**并列**、不参与判红：它读于本轮自动归档**之前**，
 * 与屏上差的那一份正是本轮自己存进去的那一份。两处口径不同要在同一行说破差额，
 * 既不折成红也不折成绿（**C-104**，与 `D-145` 那一对同形）。
 */
export function judgeDestructivePreview({
  titleCount = null,
  buttonCount = null,
  confirmCount = null,
  confirmHasLatest = false,
  latestNote = '',
  confirmSaysIrreversible = false,
  afterCancelCount = null,
  prefsCount = null,
  prefsScope = '',
} = {}) {
  const shown = (v) => (Number.isInteger(v) ? String(v) : '没读到');
  const prefsPart = Number.isInteger(prefsCount)
    ? ` · prefs 侧（${prefsScope || '口径没写明'}）读到 ${prefsCount} 份，与屏上差 ${titleCount - prefsCount} 份——差额由两处口径给，不判谁错`
    : ' · prefs 侧那份数没读到（不猜一个数补上去）';
  if (!Number.isInteger(titleCount)) {
    return {
      state: 'unreadable',
      note: `弹窗标题那一格没交出份数（按钮 ${shown(buttonCount)} / 确认句 ${shown(confirmCount)}）——没有可比的那一侧，不下结论`,
    };
  }
  if (Number.isInteger(afterCancelCount) && afterCancelCount !== titleCount) {
    return {
      state: 'cancelled-but-deleted',
      note: `点「取消」之后份数从 ${titleCount} 变成 ${afterCancelCount}——取消没取消，这是本格最坏的一形（其余读数不再当证据）`,
    };
  }
  const missing = [];
  if (!Number.isInteger(buttonCount)) missing.push('按钮没带份数（"按下去之前看得见代价"又退回只有确认框里才有）');
  if (!Number.isInteger(confirmCount)) missing.push('确认句没带份数');
  if (!confirmHasLatest) missing.push('确认句没带最近一份的时刻');
  if (!confirmSaysIrreversible) missing.push('确认句没写不可恢复');
  if (missing.length) return { state: 'no-cost-preview', note: `代价预告缺件：${missing.join(' / ')}` };
  if (new Set([titleCount, buttonCount, confirmCount]).size !== 1) {
    return {
      state: 'count-mismatch',
      note: `同一弹窗同一时刻三处份数不同（标题 ${titleCount} / 按钮 ${buttonCount} / 确认句 ${confirmCount}）——同一件事三处权威就会互相漂移`,
    };
  }
  return {
    state: 'agree',
    note: `份数三处一致（${titleCount} 份）· 确认句带"不可恢复"${latestNote ? ` · ${latestNote}` : ''} · 点「取消」之后仍是 ${shown(afterCancelCount)} 份（本轮没走到「确认清空」）${prefsPart}`,
  };
}

/**
 * 报告历史里**逐行**删除的代价预告（批 CE，D7 `T-UI-ROW-DELETE-1`，台账 `D-157`）。
 *
 * 立案的是一条读数，不是一条猜测：同一张列表里，删一条只要一下、删全部却要两下——
 * 不可逆动作的确认形状在同一屏内不一致，比"两处都轻"更糟（轻的那处恰恰是最常按的）。
 * 与 `judgeDestructivePreview` 的分工：那一支管**整批**清空（份数三处咬合），这一支只管**单条**，
 * 只问两句——按下去之前点没点名（标题 + 保存时刻）、取消之后少没少。
 * 三档各有各的成因，不许并档：
 *  · `unreadable`：确认句没读到，或按下之前那一帧没交出这一行的身份 ⇒ 没有可比的那一侧，不下结论
 *    （没观察到 ≠ 观察到了否，**C-040**）；
 *  · `cancelled-but-deleted`：点了「取消」而份数变了——最坏一形，其余读数不再当证据；
 *  · `no-cost-preview`：句子读到了但缺件（没点名 / 没写不可恢复）。
 * 两侧不同源是这一格的前提：行身份取自**按下之前**那一帧（几何邻居读出的标题与时刻），
 * 确认句取自**按下之后**那一帧（内容），拿确认句自己去核对确认句就是自己给自己作证（**C-105**）。
 */
export function judgeRowDeleteConfirm({
  titleCount = null,
  rowTitle = '',
  rowTime = '',
  confirmText = '',
  afterCancelCount = null,
} = {}) {
  const cut = (s) => String(s ?? '').slice(0, 60);
  const shown = (v) => (Number.isInteger(v) ? String(v) : '没读到');
  const text = String(confirmText ?? '').trim();
  const named = String(rowTitle ?? '').trim();
  const clock = String(rowTime ?? '').trim();
  if (!text) {
    return {
      state: 'unreadable',
      note: `那一行的确认句没读到（武装前标题份数 ${shown(titleCount)}）⇒ 界面到底点名没有，本轮没有读数，不下结论`,
    };
  }
  if (!named) {
    /* 标题那一侧没读到 ⇒ **点名这句核不了**，不许放行成 agree（真机第十轮 D-157 的弱绿就是这么来的：
     * 确认句里明明写着「数据分析师 · 真机回归样本」，而这一格读到空标题、把核对静默跳过）。
     * 只读到时刻也不够——"点的是不是这一份"靠的是标题。 */
    return {
      state: 'unreadable',
      note: `按下之前那一帧没交出这一行的标题${clock ? `（只读到时刻 ${clock}）` : ''}（确认句「${cut(text)}」在场）⇒ 点名核不了，不下结论`,
    };
  }
  if (Number.isInteger(afterCancelCount) && Number.isInteger(titleCount) && afterCancelCount !== titleCount) {
    return {
      state: 'cancelled-but-deleted',
      note: `点「取消」之后份数从 ${titleCount} 变成 ${afterCancelCount}——取消没取消，一按就删那一形仍在（其余读数不再当证据）`,
    };
  }
  const missing = [];
  if (named && !text.includes(named)) missing.push(`确认句没点名（按下之前那一行的标题「${cut(named)}」不在句子里）`);
  if (!/不可恢复|不会删除任何东西/.test(text)) missing.push('确认句没写不可恢复');
  if (missing.length) return { state: 'no-cost-preview', note: `代价预告缺件：${missing.join(' / ')}` };
  const clockPart = clock
    ? (text.includes(clock) ? `带保存时刻 ${clock}` : `时刻那一侧这句里不是 ${clock}（本轮不判缺件：句子可能只带标题，读数留给下一轮）`)
    : '那一行的时刻本轮没读到（不判它缺件，也不给这一侧记绿）';
  return {
    state: 'agree',
    note: `第一下只把这一行武装起来：确认句点名「${cut(named)}」· ${clockPart} · 写明不可恢复 · 点「取消」之后标题仍是 ${shown(afterCancelCount)} 份（本轮没走到「确认删除」）`,
  };
}

/** D-080：进程内确定性追问与报告同源的证据来自答复自身，不再找已退役引擎的“沿用设定”文案。 */
export function judgeFollowupSameSource({ answerTag = '', frame = '', previousCount = 0, currentCount = 0, arrived = false } = {}) {
  if (!answerTag) return { ok: false, state: 'unreadable', note: '没有可核对的追问答复帧' }
  if (!arrived && currentCount <= previousCount) return { ok: false, state: 'stale-answer', note: '没有新增助手答复标记，可能读到旧回答' }
  const sameAlgorithm = frame.split('\n').some((line) => line.includes('答案取自本仓事实账本') && line.includes('与那份报告同一套算法'))
  return {
    ok: sameAlgorithm,
    state: sameAlgorithm ? 'same-source' : 'different-source',
    note: sameAlgorithm ? '本次新答复自述取自本仓事实账本且与那份报告同一套算法' : '本次新答复帧没有同源声明',
  }
}

/** D-066：图表标题排在段标题下方一两帧内；并帧取标，避免"段标题压折叠线那一帧"的假红。 */
export function chartCaptionOf(frames = '') {
  const hit = /结构分布 · ([^\s"]+)/.exec(String(frames))
  return hit ? hit[0] : null
}

/** D-079：追问到达只认"新答复帧"，不绑文案——模型答复不携带事实账本同源声明。 */
export function countFollowupEvidenceMarks(frame = '') {
  return (String(frame).match(/数字证据：/g) ?? []).length
}

export function judgeFollowupArrival({ before = 0, after = 0, deterministicTag = '', allowModel = false, evidenceBelowQuestion = false } = {}) {
  const grown = after > before
  if (!grown && !evidenceBelowQuestion) {
    return { ok: false, arrived: false, state: 'absent', note: `数字证据行没有新增（${before}→${after}）` }
  }
  const basis = evidenceBelowQuestion && !grown
    ? `数字证据行 ${before}→${after}（报告卡那行滚出视口，答复行在问题气泡下方）`
    : `数字证据行 ${before}→${after}`
  if (deterministicTag) {
    return { ok: true, arrived: true, state: 'deterministic', note: `标了「${deterministicTag}」· ${basis}` }
  }
  if (evidenceBelowQuestion) {
    return { ok: true, arrived: true, state: 'below-question', note: `新答复行在问题气泡下方 · ${basis}` }
  }
  if (allowModel) {
    return { ok: true, arrived: true, state: 'model', note: `模型答复帧 · ${basis}` }
  }
  return { ok: false, arrived: true, state: 'unclaimed', note: `${basis}，但没读到确定性同源声明` }
}

/** 追问到达的结构判据：问题气泡下方是否出现「数字证据」行（报告卡那行在其上方）。 */
export function evidenceBelowQuestionOf(frame = '', question = '') {
  if (!question) return false
  const nodes = parseFrameNodes(String(frame))
  const asked = nodes.filter((n) => String(n.text ?? '') === question).sort((a, b) => a.y - b.y)[0]
  if (!asked) return false
  return nodes.some((n) => String(n.text ?? '').includes('数字证据') && n.y > asked.y)
}

/** D-175：追问回答只在这条问题气泡下方取证，不把上方报告诊断混进来。 */
export function judgeFollowupPurity({ frame = '', question = '', arrived = false } = {}) {
  if (!arrived) return { ok: false, state: 'invalid', cause: 'not-run', note: '没有新回答帧，追问纯净度没测到' }
  if (!question) return { ok: false, state: 'invalid', cause: 'no-basis', note: '问题气泡身份读不出，无法圈定回答范围' }
  const nodes = parseFrameNodes(String(frame))
  const asked = nodes.filter((n) => String(n.text ?? '') === question).sort((a, b) => a.y - b.y)[0]
  if (!asked) return { ok: false, state: 'invalid', cause: 'no-basis', note: '问题气泡不在当前帧，无法圈定回答范围' }
  const answerText = nodes.filter((n) => n.y > asked.y).map((n) => String(n.text ?? '')).join('\n')
  const hit = /好的[，,]?用户(?:现在)?(?:提到|让我|希望|需要)|首先[，,]?我需要|用户提供了(?:数据)?摘要|需要根据之前(?:的对话|回复|报告)|回顾之前(?:的对话|回复)|确保理解正确|我需要(?:回顾|核对|检查|分析|整理|继续)|let me review|i need to review|the user provided a summary/i.exec(answerText)
  return hit
    ? { ok: false, state: 'failed', note: `追问回答仍含过程性续写标记「${brief(hit[0], 42)}」` }
    : { ok: true, state: 'passed', note: '问题气泡下方的回答未检出过程性续写标记' }
}

/** 进度气泡（T-STRAGENT-HOST-PORTS-1）：按钮「智能体正在分析…」不算，只认气泡自身的阶段词。 */
export function stageProgressOf(frame = '') {
  const text = String(frame)
  const phase = /(?:智能体执行|工具调用)(?: · [^"<]*)?/.exec(text)
  if (phase) return phase[0]
  return /text="正在分析"/.test(text) ? '正在分析' : ''
}

/** D-159：进聊天、展开设置、定位并送入目标、点开始分析，四步齐了才让报告段起跑。 */
export function judgeInProcessRunReady({ chatEntered = false, settingsOpen = false, goalLocated = false, goalSent = false, startTapped = false } = {}) {
  const missing = [
    !chatEntered && '没进聊天',
    !settingsOpen && '设置气泡没展开',
    !goalLocated && '分析目标格没定位到',
    !goalSent && '分析目标没送入',
    !startTapped && '开始分析没点到',
  ].filter(Boolean)
  return {
    ok: missing.length === 0,
    state: missing.length === 0 ? 'ready' : 'not-ready',
    note: missing.length === 0 ? '聊天/设置/目标/开始分析四步就绪' : missing.join('；'),
  }
}

/** D-165：第二次进设置页时，页、模型通道卡、自证入口三段各自可诊断，缺哪段就重哪段。 */
export function judgeModelVerifyReentry({ settingsEntered = false, modelChannelOpen = false, entryFound = false } = {}) {
  const missing = [
    !settingsEntered && '没进设置页',
    !modelChannelOpen && '模型通道卡没展开',
    !entryFound && '自证入口没采到',
  ].filter(Boolean)
  return {
    ok: missing.length === 0,
    state: missing.length === 0 ? 'ready' : 'not-ready',
    note: missing.length === 0 ? '设置页/模型通道/自证入口就绪' : missing.join('；'),
  }
}

export const JUDGMENTS = [
  'parseInventory',
  'diffIds',
  'setDiff',
  'planCleanup',
  'verifyRemoval',
  'parseDevices',
  'resolveTarget',
  'preflight',
  'assertModelIsolation',
  'realDeviceAdmission',
  'judgeVerifyReceipt',
  'realWipeAdmission',
  'pickWipeAllowance',
  'judgeScreenshotProof',
  'judgeWake',
  // T-TAP-EFFECT-COMMON-1：同节拍前后对帧的"状态有没有变"（对照读数由调用方并排谈，不在这里归因）。
  'judgeTapEffectPair',
  // 批 AD 三件：息屏复查覆盖的尺子、清场结论的折句、输入面扩充的前置归一化。
  'findLongUiWaitGaps',
  'summarizeRemovalVerdict',
  'normalizeForTyping',
  // 批 AF：跨 App 自动化（SAF / DocumentsUI）的失败归因层与它自己的接线状态宣告。
  'judgeExternalPanelStep',
  'judgePanelWiring',
  // 批 AP：接线那天的两块纯层——落点→来历的映射表，与按 content-desc 认条目的取标器。
  'mapPanelStepCause',
  'pickPanelTarget',
  // 批 AJ：第十一轮那两条"假红 + 没人宣布的欠账"各自的尺子（跳过要说第二遍 / 闸门不许自锁）。
  'judgeConditionalAccounting',
  'judgeCaptureGate',
  // 批 AK：缺席那一面的三态判定，与"帧观察必须走三态"那把通用尺子。
  'judgeAbsence',
  'judgeFrameEvidence',
  // 批 AL：未跑按来历分档（冻结 N 帧到底折走了哪几格）。
  'judgeCaptureAttribution',
  // 批 AM：来历词表的唯一权威 + 两把静态尺子（宣布点标没标 / 判定给的 invalid 带没带cause）。
  'judgeSkipCauseLabels',
  'judgeInvalidCauseCoverage',
  // 批 AT：顶层重名声明——.mjs 里它是装载即死的 SyntaxError，而这层今天不解析驱动脚本。
  'judgeTopLevelNameCollisions',
  // 批 AU（T-PARSE-1 档甲）：装载解析闸门的判定（名单是 PARSE_TARGETS，判定不 spawn）。
  'judgeParseGate',
  // 批 AU：文本锁的作用域尺子——同形文案一多，按整文件搜的锁会集体失去牙。
  'findGateStep',
  // 批 AV（D5-T-280）：导航点击的落点读数——计数不是证据，点中的是谁才是。
  'judgeNavTapLanding',
  // 批 BF（UI 走查 P0-① / 清单 B-3）：动作按钮的可点框不许被别的可点框整框包住。
  'judgeClickableNesting',
  // 批 BI（D7 T-NAV-TAP-NOOP-1）：被点那颗的可点性画像（四档 + 不下结论）与点后连采两帧分辨迟到/没换页。
  'judgeTapTargetProfile',
  'judgeNavFrameEffect',
  // 批 BI（D5-T-330）：APK 新鲜度粗筛的输入面（测试源码不进包，与 GROUPS 同源）。
  'filterApkFreshnessInputs',
  'parseFrameNodes',
  'frameHashes',
  'FrameStabilityTracker',
  'captureStableRef',
  'relocateStaleRef',
  'judgeDeviceWriteBackup',
  'judgeDeviceWriteRestore',
  'judgeModelCountReconciliation',
  'judgeModelHeaderScope',
  // 批 BP（2026-11-06 的通道配置面）：真机名单的地址前缀格——端口是会话产物，地址才是身份。
  'resolveListedDevice',
  // 批 CC（走查 P0-② / P0-④）：破坏性确认的代价预告四处咬合 + "最近一次执行"的空态必须自带来历。
  'judgeDestructivePreview',
  'judgeRowDeleteConfirm',
  'judgeCaptureBooking',
  'judgeRedSourceDeclaration',
  'judgeLedgerWindow',
  'judgeFocusOwnership',
  'judgeFocusCoverage',
  'judgeFollowupSameSource',
  'judgeFollowupPurity',
  'judgeInProcessRunReady',
  'judgeModelVerifyReentry',
  'inputSafety',
  'judgeInputCallSites',
  'judgeTypedReadback',
  'judgeBackupReceipt',
  'judgeRestoreByteEqual',
  'selectFixtureCard',
  'bindCardButton',
  'parseHistoryCount',
  'parseLatestArchivedReport',
  'parseArchivedReportJson',
  'judgeArchivedReportPurity',
  'markdownPreviewSnippet',
  'judgeMarkdownPreview',
  'parseSelectedAccess',
  'stateSafety',
  'verifyBackup',
  'judgeCleanupScope',
  'judgePresence',
  'coverList',
  'sameFramePair',
  'sourceDisposition',
];
