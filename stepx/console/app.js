/* =============================================================================
 * stepx/console/app.js —— 宿主控制台主逻辑
 *
 * 三个设计原则（决定了这里为什么这么写）：
 *   1) **表单由能力声明驱动**：inputSchema 决定控件（string/number/boolean/array/enum），
 *      新增能力不需要改前端——这是"万物皆插件"在 UI 层的同构体现。
 *   2) **少让用户打字**：已导入数据集的列名会被用来预填/建议（datalist），
 *      datasetId 自动带入下一步，条件构建器用下拉选列。
 *   3) **口径优先于数字**：结果里的 caliber/denominator 提到最上面——
 *      「每个数字说清出处」是产品的核心价值，不能埋在 JSON 里。
 *
 * 零依赖：原生 DOM + fetch，不引框架、不引构建、不连外网。
 * ========================================================================== */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const state = {
    caps: [],
    cap: null,
    dataset: null, // { datasetId, columns: [{name,type}], rows, columns }
    health: null,  // /health 的 result（含 store 实况）；null = 还没取到或取失败
    result: null,
    lastPayload: null,
    pane: null,     // 窄屏单栏档里当前在屏的面板；宽屏不使用（三块都在屏）
  };

  /* ── API ────────────────────────────────────────────────────────────── */
  /* 注意返回形状有两类：/exec 回 {ok, result}；/search 回 {ok, results}（顶层数组）。
   * 这里统一成「有 result 就取 result，否则取整个 payload」。
   * I-4（2026-12-29）：宿主缺省鉴权改为 sign；令牌只存本页 sessionStorage，请求带
   * Bearer + X-Ts/X-Nonce/X-Sig（token/sign 两档都兼容）。未带令牌收到 401 时询问一次。 */
  const HOST_TOKEN_KEY = 'stepx.hostToken';
  let hostToken = (() => {
    try { return sessionStorage.getItem(HOST_TOKEN_KEY) || '' } catch { return '' }
  })();

  function setHostToken(value) {
    hostToken = String(value || '').trim();
    try {
      if (hostToken) sessionStorage.setItem(HOST_TOKEN_KEY, hostToken);
      else sessionStorage.removeItem(HOST_TOKEN_KEY);
    } catch { /* 会话存储不可用时不落盘，仅本次页面内存有效 */ }
  }

  async function hmacHex(key, message) {
    const enc = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message));
    return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function authHeaders(rawBody) {
    if (!hostToken) return {};
    const ts = String(Date.now());
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    const sig = await hmacHex(hostToken, `${ts}\n${nonce}\n${rawBody}`);
    return { authorization: `Bearer ${hostToken}`, 'x-ts': ts, 'x-nonce': nonce, 'x-sig': sig };
  }

  async function api(endpoint, body) {
    const raw = JSON.stringify(body || {});
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(await authHeaders(raw)) },
        body: raw,
      });
      if (res.status === 401 && !hostToken && attempt === 0) {
        let entered = '';
        try {
          entered = window.prompt('宿主已开启回环鉴权（sign）。请输入 STEPX_HOST_TOKEN_VALUE（只保存在本页会话）：') || '';
        } catch { entered = ''; }
        if (entered.trim()) {
          setHostToken(entered);
          continue;
        }
      }
      const data = await res.json();
      if (!data || data.ok !== true) {
        throw new Error((data && data.error) || '未知错误（宿主没有返回可读说明）');
      }
      return data.result !== undefined ? data.result : data;
    }
    throw new Error('宿主鉴权未通过（401）：请设置 STEPX_HOST_TOKEN_VALUE 并在控制台输入同一令牌');
  }

  /* ── 小工具 ─────────────────────────────────────────────────────────── */
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const child of [].concat(children)) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  /* 服务端文案里的 `**强调**` 渲染成真正的强调（解析规则在 text.js，闸门直接求值）。
   * 为什么不在源头上改：同一份 description 既进 agent 的工具清单也进这个界面，
   * 星号对模型是有用的信号，删了就两边都失去重点；要修的是**呈现**这一侧。
   * 只造文本节点与 <strong>，不碰 innerHTML——文案里的尖括号永远是文本。 */
  function richNodes(text) {
    const mod = window.InsightText;
    if (!mod) return [text === null || text === undefined ? '' : String(text)];
    return mod.emphasis(text).map((token) => (token.strong ? el('strong', { class: 'rich', text: token.text }) : token.text));
  }

  function richInto(node, text) {
    node.textContent = '';
    for (const child of richNodes(text)) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }

  let toastTimer = null;
  function toast(message) {
    const box = $('#toast');
    box.textContent = message;
    /* toast 是 fixed 定位的：直接贴底会盖住底部那条动线（它是一级导航，被盖住等于临时不可点）。
     * 按动线条的**实际高度**抬起来，窗口尺寸或字号变化时不用再改这里的数字。 */
    const bar = document.querySelector('.workflow');
    if (bar) {
      const h = bar.getBoundingClientRect().height;
      box.style.bottom = `${Math.round(h) + 24}px`;
    }
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      box.hidden = true;
    }, 2600);
  }

  const columnNames = (kind) => {
    if (!state.dataset) return [];
    const cols = state.dataset.columns || [];
    if (!kind || kind === 'any') return cols.map((c) => c.name);
    if (kind === 'text') return cols.filter((c) => c.type === 'text').map((c) => c.name);
    if (kind === 'number') return cols.filter((c) => c.type === 'number').map((c) => c.name);
    return cols.map((c) => c.name);
  };

  /* ── 能力目录 ────────────────────────────────────────────────────────── */
  async function loadCapabilities(query = '') {
    const result = await api('/search', { query });
    const list = result.results || [];
    /* 目录排序按「离用户意图的远近」：宿主产品能力 → 插件能力 → 协议自测夹具。
     * 否则首屏默认选中的是 demo_* 这类夹具（甚至是「危险操作示例」），很误导。 */
    const rank = (cap) => {
      const m = cap.method || '';
      if (m.startsWith('insight_')) return 0;
      if (m.startsWith('stragent_')) return 1;
      return 2;
    };
    state.caps = list
      .map((cap, index) => ({ cap, index }))
      .sort((a, b) => rank(a.cap) - rank(b.cap) || a.index - b.index)
      .map((entry) => entry.cap);
    renderCapabilities();
    $('#stateAbilities').textContent = `能力 ${state.caps.length} 条`;
  }

  function renderCapabilities() {
    const list = $('#capList');
    list.textContent = '';
    $('#capEmpty').hidden = state.caps.length > 0;

    for (const cap of state.caps) {
      const tags = el('span', { class: 'cap__tags' }, [
        ...(cap.keywords || []).slice(0, 3).map((k) => el('span', { class: 'tag', text: k })),
        el('span', { class: 'tag tag--timeout', text: `${cap.timeout}s` }),
      ]);
      const button = el(
        'button',
        {
          type: 'button',
          class: 'cap',
          'aria-current': state.cap && state.cap.method === cap.method ? 'true' : 'false',
          onclick: () => selectCapability(cap.method),
        },
        [
          el('span', { class: 'cap__name', text: cap.method }),
          el('span', { class: 'cap__desc' }, richNodes(cap.description || '')),
          tags,
        ],
      );
      list.appendChild(el('li', {}, [button]));
    }
  }

  function selectCapability(method) {
    const cap = state.caps.find((c) => c.method === method);
    if (!cap) return;
    state.cap = cap;
    renderCapabilities();
    renderForm();
    $('#formTitle').textContent = '参数与执行';
    $('#formMethod').textContent = cap.method;
    const desc = $('#abilityDesc');
    richInto(desc, cap.description || '');
    /* 说明块默认收起：它常常比表单本身还高，收起后执行条与第一个参数回到首屏。
     * 摘要行带一句首段预览，避免"收起来就等于藏起来"——契约信息仍然一眼可辨。 */
    const wrap = $('#abilityDescWrap');
    if (wrap) {
      const plain = (cap.description || '').replace(/\s+/g, ' ').trim();
      const summary = $('.ability-desc__summary', wrap);
      if (summary) {
        summary.textContent = plain
          ? `能力说明 · ${plain.slice(0, 40)}${plain.length > 40 ? '…' : ''}`
          : '能力说明';
      }
      wrap.open = false;
    }
    $('#execForm').hidden = false;
    $('#formPlaceholder').hidden = true;
    followPane('select');
    $('#formTitle').scrollIntoView({ block: 'nearest' });
  }

  /* ── 表单渲染（schema 驱动 + 提示层） ──────────────────────────────── */
  function renderForm() {
    const cap = state.cap;
    if (!cap) return;
    const schema = cap.inputSchema || { properties: {}, required: [] };
    const props = schema.properties || {};
    const required = new Set(schema.required || []);
    const hints = (window.CONSOLE_HINTS || {})[cap.method] || {};
    const box = $('#paramFields');
    box.textContent = '';

    /* 危险操作先把话说在前面：能力声明了风险（riskLevel=medium/high 或 confirmRequired=true，
     * 来自 /search，声明驱动），且界面侧有文案（CONSOLE_REMOVE.dangerNote）才画这句——
     * 两个条件缺一个都不画，界面不替能力宣布"我很危险"，也不在没文案时挤出一句半成品（C-016/C-018）。 */
    const danger = window.InsightRemove ? window.InsightRemove.dangerNote(cap, window.CONSOLE_REMOVE) : null;
    if (danger) box.appendChild(el('p', { class: 'param__danger', role: 'alert', text: danger }));

    for (const [name, spec] of Object.entries(props)) {
      box.appendChild(renderParam(name, spec, required.has(name), hints[name] || null));
    }
    /* 声明出来的参数镜像：例如高危确认编号跟着目标编号走，避免用户漏填第二份编号。
     * 这里只认声明，不认能力名；换一条同样需要的确认字段也能复用。 */
    for (const [target, source] of Object.entries(window.CONSOLE_PARAM_MIRRORS || {})) {
      const input = $(`#p-${target}`);
      const from = $(`#p-${source}`);
      if (!input || !from) continue;
      const sync = () => { input.value = from.value; };
      sync();
      from.addEventListener('input', sync);
      from.addEventListener('change', sync);
    }
    if (Object.keys(props).length === 0) {
      box.appendChild(el('p', { class: 'field__hint', text: '这条能力没有参数，直接执行即可。' }));
    }
    $('#execStatus').textContent = '';
    $('#btnExec').disabled = false;
  }

  function applyFieldA11y(field, name, isRequired, hasDescription) {
    if (!field) return;
    const describedBy = [];
    if (hasDescription) describedBy.push(`desc-${name}`);
    describedBy.push(`error-${name}`);
    field.setAttribute('aria-describedby', describedBy.join(' '));
    field.setAttribute('aria-invalid', 'false');
    if (isRequired) {
      field.setAttribute('aria-required', 'true');
      if (field.type !== 'checkbox') field.required = true;
    }
  }

  function renderParam(name, spec, isRequired, hint) {
    const wrap = el('div', { class: 'param', 'data-param': name });
    const head = el('div', { class: 'param__head' }, [
      el('label', { class: 'param__name', id: `label-${name}`, for: `p-${name}`, text: name }),
      isRequired ? el('span', { class: 'param__req', text: '必填' }) : null,
      el('span', { class: 'param__type', text: spec.type || 'string' }),
    ]);
    wrap.appendChild(head);
    if (spec.description) wrap.appendChild(el('p', { class: 'param__desc', id: `desc-${name}` }, richNodes(spec.description)));

    const role = (window.CONSOLE_COLUMN_ROLES || {})[name];
    const widget = hint && hint.widget ? hint.widget : null;

    if (widget === 'textarea') {
      const area = el('textarea', {
        class: 'textarea',
        id: `p-${name}`,
        name,
        rows: hint.rows || 8,
        placeholder: '粘贴 CSV/TSV 文本（第一行为表头）',
      });
      area.value = name === 'datasetId' ? '' : '';
      wrap.appendChild(area);
      // 示例按钮：一份 `sample`，或多份 `samples`（小样例 + 月度样例——
      // 月度类能力（走势/异常扫描）要 ≥4 个月、每月 ≥20 行才可信，小样例给不了）
      const samples = Array.isArray(hint.samples)
        ? hint.samples
        : hint.sample
          ? [{ label: hint.sampleLabel || '插入示例', csv: hint.sample }]
          : [];
      if (samples.length) {
        wrap.appendChild(
          el(
            'div',
            { class: 'param__tools' },
            samples.map((item) =>
              el('button', {
                type: 'button',
                class: 'btn btn--tiny',
                text: item.label,
                onclick: () => {
                  area.value = item.csv;
                  area.focus();
                },
              }),
            ),
          ),
        );
      }
    } else if (widget === 'conditions') {
      wrap.appendChild(renderConditions(name));
    } else if (spec.type === 'boolean') {
      const input = el('input', { type: 'checkbox', id: `p-${name}`, name });
      wrap.appendChild(el('label', { class: 'param__desc', for: `p-${name}` }, [input, ' 启用']));
    } else if (Array.isArray(spec.enum) && spec.enum.length) {
      const select = el('select', { class: 'select', id: `p-${name}`, name });
      select.appendChild(el('option', { value: '', text: '（不传）' }));
      for (const value of spec.enum) select.appendChild(el('option', { value, text: String(value) }));
      wrap.appendChild(select);
    } else if (spec.type === 'number') {
      const input = el('input', { type: 'number', class: 'input', id: `p-${name}`, name, step: 'any' });
      wrap.appendChild(input);
    } else if (spec.type === 'array') {
      const area = el('textarea', {
        class: 'textarea',
        id: `p-${name}`,
        name,
        rows: 4,
        placeholder: 'JSON 数组，如 [1, 2, 3]',
      });
      wrap.appendChild(area);
    } else {
      const input = el('input', { type: 'text', class: 'input', id: `p-${name}`, name });
      // 已导入的数据集编号自动带入——切到下一条能力不用再复制粘贴
      if (role === 'dataset' && state.dataset && state.dataset.datasetId) {
        input.value = state.dataset.datasetId;
      }
      // 列名类参数：给出来自已导入数据集的建议值（datalist，不强制，避免挡住自由输入）
      const options = role && role !== 'dataset' ? columnNames(role) : [];
      if (options.length) {
        const listId = `dl-${name}`;
        const dl = el('datalist', { id: listId });
        for (const opt of options) dl.appendChild(el('option', { value: opt }));
        wrap.appendChild(dl);
        input.setAttribute('list', listId);
        /* 必填的维度/指标列**预填**首个对应类型的列：用户看得见、可改，
         * 选错也会被能力的类型/ID 类校验挡下（给的是能读懂的错误，不是错数）。 */
        const requiredList = (state.cap.inputSchema && state.cap.inputSchema.required) || [];
        if (requiredList.includes(name) && (role === 'text' || role === 'number')) {
          input.value = options[0];
        }
      }
      wrap.appendChild(input);
    }

    applyFieldA11y(wrap.querySelector('input, select, textarea'), name, isRequired, !!spec.description);
    wrap.appendChild(el('p', { class: 'param__error', id: `error-${name}`, role: 'alert', hidden: true }));
    return wrap;
  }

  /* 条件构建器：增删行，每行「列 / 运算符 / 值」 */
  function renderConditions(name) {
    const holder = el('div', {
      class: 'param',
      id: `p-${name}`,
      'data-conditions': name,
      role: 'group',
      'aria-labelledby': `label-${name}`,
    });
    const rows = el('div', { class: 'param__rows' });
    const addRow = () => {
      const row = el('div', { class: 'cond__row' });
      const colInput = el('input', { type: 'text', class: 'input', 'aria-label': '列名' });
      const colOptions = columnNames('any');
      if (colOptions.length) {
        const dl = el('datalist', { id: `dl-cond-${rows.children.length}` });
        for (const opt of colOptions) dl.appendChild(el('option', { value: opt }));
        colInput.setAttribute('list', dl.id);
      }
      const opSelect = el('select', { class: 'select', 'aria-label': '运算符' });
      for (const op of ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'empty', 'notEmpty']) {
        opSelect.appendChild(el('option', { value: op, text: op }));
      }
      const valInput = el('input', { type: 'text', class: 'input', 'aria-label': '比较值' });
      const remove = el('button', {
        type: 'button',
        class: 'cond__remove',
        title: '删除这一条条件',
        'aria-label': '删除这一条条件',
        text: '×',
        onclick: () => {
          row.remove();
        },
      });
      opSelect.addEventListener('change', () => {
        const needsValue = !['empty', 'notEmpty'].includes(opSelect.value);
        valInput.disabled = !needsValue;
        if (!needsValue) valInput.value = '';
      });
      row.appendChild(colInput);
      row.appendChild(opSelect);
      row.appendChild(valInput);
      row.appendChild(remove);
      rows.appendChild(row);
    };
    addRow();
    holder.appendChild(rows);
    holder.appendChild(
      el('div', { class: 'param__tools' }, [
        el('button', { type: 'button', class: 'btn btn--tiny', text: '+ 增加条件', onclick: addRow }),
      ]),
    );
    return holder;
  }

  /* ── 收集参数 ────────────────────────────────────────────────────────── */
  function collectParams() {
    const cap = state.cap;
    const schema = cap.inputSchema || { properties: {}, required: [] };
    const required = new Set(schema.required || []);
    const params = {};

    for (const [name, spec] of Object.entries(schema.properties || {})) {
      const node = $(`#p-${name}`);
      if (!node) continue;
      if (node.type === 'checkbox') {
        params[name] = node.checked;
        continue;
      }
      if (spec.type === 'number') {
        if (node.value !== '') params[name] = Number(node.value);
        continue;
      }
      if (node.value !== '') params[name] = node.value;
    }

    // 条件数组
    const condHolder = $('[data-conditions="filters"]');
    if (condHolder) {
      const rows = $$('.cond__row', condHolder);
      const filters = [];
      for (const row of rows) {
        const [colInput, opSelect, valInput] = [0, 1, 2].map((i) => row.children[i]);
        const column = colInput.value.trim();
        if (!column) continue;
        const filter = { column, op: opSelect.value };
        if (!['empty', 'notEmpty'].includes(opSelect.value)) filter.value = valInput.value;
        filters.push(filter);
      }
      if (filters.length) params.filters = filters;
    }

    // 必填校验（就地提示，不弹窗）
    let ok = true;
    let firstInvalid = null;
    for (const name of required) {
      const param = $(`#p-${name}`);
      const wrap = $(`[data-param="${name}"]`);
      const missing = !param || (param.type !== 'checkbox' && String(param.value).trim() === '');
      if (wrap) {
        wrap.classList.toggle('param--invalid', missing);
        if (param && param.setAttribute) param.setAttribute('aria-invalid', String(missing));
        const err = $('.param__error', wrap);
        if (err) {
          err.textContent = missing ? '这一项是必填的' : '';
          err.hidden = !missing;
          if (missing && !firstInvalid) firstInvalid = err;
        }
      }
      if (missing && ok) {
        ok = false;
        if (param && param.focus) param.focus();
      }
    }
    /* 错误句挂在字段**下方**：字段本身在视口里时它常常掉到折叠线以下，用户只看到红框
     * 看不到原因。把第一条错误句滚进视口（而不是只 focus 字段）。 */
    if (firstInvalid && firstInvalid.scrollIntoView) {
      firstInvalid.scrollIntoView({ block: 'nearest' });
    }
    return ok ? params : null;
  }

  /* ── 执行 ────────────────────────────────────────────────────────────── */
  async function execute(event) {
    if (event) event.preventDefault();
    const params = collectParams();
    if (params === null) {
      $('#execStatus').textContent = '有必填参数还没填';
      return;
    }
    $('#btnExec').disabled = true;
    $('#execStatus').textContent = '执行中…';
    hideError();
    const started = Date.now();
    try {
      const result = await api('/exec', { method: state.cap.method, params });
      state.result = result;
      state.lastPayload = { method: state.cap.method, params };
      /* 执行成功后把"导入形状"的结果记成当前数据集——判据用结果形状而不是写死方法名，
       * 任何返回 {datasetId, columnList} 的导入类能力都自动接入（声明驱动）。
       * 不记的话动线第 1 步跑完，第 2 步的 datasetId 是空的，用户得从结果 JSON 里
       * 手工复制编号——正是本文件设计原则 ②"少让用户打字"要消灭的动作。 */
      if (result && result.datasetId && Array.isArray(result.columnList)) {
        captureDataset(result, { keepForm: true });
      }
      /* 删除成功之后必须把记账失效掉，三件事各自都有真实后果：
       *   ① 顶栏「当前数据集」胶囊若还留着刚删掉的编号，用户会拿着它继续走动线，
       *      每一步都撞「数据集不存在」，而界面看起来一切正常——这是界面在骗人（C-020）；
       *   ② 盘上少了一份文件（份数 / 上限占用都变了），状态条不刷新就还在说旧数；
       *   ③ 表单里那个 datasetId 是从"当前数据集"带进来的，删完就成了假值，
       *      而且 confirm 勾过一次就该回到未勾——重建表单把危险动作重新上膛。
       * 判据看**结果形状 + 声明**而不是认能力名（C-016）：任何交出 {deleted:true, datasetId}
       * 的删除类能力都自动接入，换成插件提供的删除能力时前端一行不用改。 */
      if (window.InsightRemove && window.InsightRemove.isRemoval(result, window.CONSOLE_REMOVE)) {
        const isCurrent = window.InsightRemove.removesCurrent(result, window.CONSOLE_REMOVE, state.dataset && state.dataset.datasetId);
        const decl = window.CONSOLE_REMOVE || {};
        if (isCurrent) {
          setDataset(null);
          renderForm();
        }
        toast(`已删除数据集 ${result.datasetId}${isCurrent ? '（就是当前这份，已清除）' : ''}${decl.note ? '：' + decl.note : ''}`);
        refreshStoreStatus();
      }
      renderResult(result, Date.now() - started);
      $('#execStatus').textContent = `完成（${Date.now() - started}ms）`;
    } catch (err) {
      state.result = null;
      showError(err.message);
      $('#execStatus').textContent = '失败';
    } finally {
      $('#btnExec').disabled = false;
    }
  }

  function showError(message) {
    const box = $('#errorBox');
    richInto($('#errorMsg'), message);
    box.hidden = false;
    $('#resultBox').hidden = true;
    $('#resultPlaceholder').hidden = true;
    $('#btnCopy').disabled = true;
    /* 高亮填错的输入框：
     * ① 错误里出现该参数的**中文别名**（如「指标列」→ metric）——最精确；
     * ② 退而求其次：错误里出现了该输入框的值，且**该值在表单里是唯一的**
     *    （唯一性检查很重要：dimension 与 metric 都填了「门店」时，按值猜会高亮错的那个，
     *     高亮错字段比不高亮更糟）。 */
    const aliases = window.CONSOLE_PARAM_ALIASES || {};
    const params = $$('.param');
    const valueOwners = new Map();
    for (const wrap of params) {
      const name = wrap.getAttribute('data-param');
      const field = $(`#p-${name}`);
      const value = field && field.value ? String(field.value).trim() : '';
      if (!value) continue;
      valueOwners.set(value, (valueOwners.get(value) || 0) + 1);
    }
    for (const wrap of params) {
      const name = wrap.getAttribute('data-param');
      const field = $(`#p-${name}`);
      const value = field && field.value ? String(field.value).trim() : '';
      const aliasHit = (aliases[name] || []).some((word) => message.includes(word));
      const uniqueValueHit = value.length >= 2 && valueOwners.get(value) === 1 && message.includes(value);
      if (aliasHit || uniqueValueHit) {
        wrap.classList.add('param--invalid');
        if (field && field.setAttribute) field.setAttribute('aria-invalid', 'true');
      }
    }
  }

  function hideError() {
    $('#errorBox').hidden = true;
    for (const wrap of $$('.param')) {
      wrap.classList.remove('param--invalid');
      const name = wrap.getAttribute('data-param');
      const field = name ? $(`#p-${name}`) : null;
      if (field && field.setAttribute) field.setAttribute('aria-invalid', 'false');
    }
  }

  /* ── 结果渲染 ────────────────────────────────────────────────────────── */
  function renderResult(result, elapsed) {
    $('#resultPlaceholder').hidden = true;
    $('#resultBox').hidden = false;
    $('#btnCopy').disabled = false;

    const caliber = result.caliber || result.denominator;
    const caliberBox = $('#caliberBox');
    if (caliber) {
      caliberBox.hidden = false;
      richInto($('#caliberText'), caliber);
    } else {
      caliberBox.hidden = true;
    }

    const meta = $('#resultMeta');
    meta.textContent = '';
    const chips = [];
    for (const key of ['dataset', 'dimension', 'secondDimension', 'metric', 'total', 'matched', 'returned', 'window', 'threshold', 'minRun', 'rows', 'columns']) {
      if (result[key] !== undefined && result[key] !== null && typeof result[key] !== 'object') {
        chips.push(`${key}=${result[key]}`);
      }
    }
    chips.push(`${elapsed}ms`);
    for (const chip of chips) meta.appendChild(el('span', { class: 'chip chip--muted', text: chip }));

    const table = window.InsightTable ? window.InsightTable.pickTable(result) : null;
    const tableView = $('#viewTable');
    tableView.textContent = '';
    if (table) {
      tableView.appendChild(renderTable(table));
      $('#tabTable').hidden = false;
    } else {
      $('#tabTable').hidden = true;
    }
    /* 图形视图同样是**形状驱动**的：能画就有这个 tab，不能画就整个消失
     * （没有「点进去一片空白」的 tab）。判据与画法都在 chart.js，这里只管挂上去。 */
    const hasChart = renderChartsView(result);
    $('#jsonView').textContent = JSON.stringify(result, null, 2);
    if (hasChart) switchView('chart');
    else switchView(table ? 'table' : 'json');
    /* 证据行动作：结果里只要有一组原始行号，就给一个「回到那几行」的入口。
     * 每次新结果都先收起上一轮的面板——留着上一轮的行会让人以为它们属于这次结论。 */
    const panel = $('#evidencePanel');
    panel.textContent = '';
    panel.hidden = true;
    renderEvidenceActions(result);
    followPane('result');
  }

  /* 「哪一段结果当表、数组单元格摊不摊得开」不在这里判——那是 table.js 的纯形状判据
     （候选顺序 / 摊平规则 / 12 列预算），闸门直接拿样本求值。这里只负责把表挂上屏。 */

  /* 表格视图：可点表头排序（纯比较在 sort.js，闸门直接求值）。
   * 三个细节都是为了"读的人不会误判"：
   *   · 对齐按**整列类型**决定，不按单元格——一列里混着文本时整列左对齐，
   *     否则右对齐的文本会让人以为那一列都是数；
   *   · 第三态（回到返回顺序）必须存在：返回顺序本身就是口径，末位常是「其他 N 项」；
   *   · 长内容截断后把原文放进 title，表格里看不到不等于没有。 */
  function renderTable(table) {
    const bridge = window.InsightSort;
    /* 「采用为当前数据集」：判据在 adopt.js（纯形状），声明在 hints.js 的 CONSOLE_ADOPT。
     * 三者任缺其一就整列不出现——不画"按了没反应"的按钮（C-014 的 UI 同构）。 */
    const adoptApi = window.InsightAdopt;
    const adoptDecl = window.CONSOLE_ADOPT || null;
    const adoptable = !!(adoptApi && adoptDecl && adoptApi.canAdopt(table.rows, adoptDecl));
    const wrap = el('div', { class: 'tablewrap' });
    const thead = el('thead');
    const tbody = el('tbody');
    const meta = el('p', { class: 'tablemeta', role: 'status', 'aria-live': 'polite' });
    const sortState = { key: null, dir: '' };
    const pager = window.InsightTablePage;
    const pageSize = pager ? pager.DEFAULT_PAGE_SIZE : 50;
    let currentPage = 1;
    const pagerBar = el('nav', { class: 'tablepager', 'aria-label': '表格分页', hidden: true });
    const prevPage = el('button', { type: 'button', class: 'btn btn--tiny btn--ghost', text: '上一页' });
    const nextPage = el('button', { type: 'button', class: 'btn btn--tiny btn--ghost', text: '下一页' });
    const pageStatus = el('span', { class: 'tablepager__status', role: 'status', 'aria-live': 'polite' });
    pagerBar.appendChild(prevPage);
    pagerBar.appendChild(pageStatus);
    pagerBar.appendChild(nextPage);
    prevPage.addEventListener('click', () => { currentPage -= 1; paint(); });
    nextPage.addEventListener('click', () => { currentPage += 1; paint(); });
    const kinds = {};
    /* 列类型以**能力的声明**为先（table.js 从 columnList 带过来的 types）：
     * 声明是 number 的列即使格子里是原始文本也按数值比——不声明才退回按值嗅探。 */
    const declared = table.types || {};
    for (const key of table.keys) kinds[key] = bridge ? bridge.columnKind(table.rows, key, declared[key]) : 'text';

    function headCell(key) {
      if (!bridge) return el('th', { scope: 'col', text: key });
      const dir = sortState.key === key ? sortState.dir : '';
      const mark = dir === 'ascending' ? '▲' : dir === 'descending' ? '▼' : '↕';
      const label = '按「' + key + '」排序' + (dir ? '（当前' + (dir === 'ascending' ? '升序' : '降序') + '，再点切换）' : '');
      const button = el('button', { type: 'button', class: 'thsort', 'aria-label': label }, [
        el('span', { class: 'thsort__name', text: key }),
        el('span', { class: 'thsort__mark', 'aria-hidden': 'true', text: mark }),
      ]);
      button.addEventListener('click', () => {
        const next = bridge.nextDir(sortState.key === key ? sortState.dir : '');
        sortState.key = next ? key : null;
        sortState.dir = next;
        currentPage = 1;
        paint();
      });
      return el('th', { scope: 'col', 'aria-sort': dir === 'ascending' ? 'ascending' : dir === 'descending' ? 'descending' : 'none' }, [button]);
    }

    function bodyRow(row) {
      const cells = table.keys.map((key) => {
        const value = row ? row[key] : null;
        const exact = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
        /* 数值走显示口径（浮点收到 4 位小数），其余一律原样——文本列不许被顺手改成数。
         * 只要显示的和原值不一样，就把原值挂进 title：截断/收敛都不等于藏起来。 */
        const shown = bridge && bridge.formatCell && typeof value === 'number' ? bridge.formatCell(value) : exact;
        const alignNumber = kinds[key] === 'number' && value !== '' && value !== null && value !== undefined;
        const attrs = { class: alignNumber ? 'num' : null };
        if (shown !== exact || exact.length > 18 || (value && typeof value === 'object')) attrs.title = exact;
        /* 截断靠**单元格里的块级 span**：`max-width` 直接写在 td 上不会生效
         *（自动表格布局里 nowrap 文本的最小宽度就是整串文本，浏览器按它撑开）。 */
        return el('td', attrs, [el('span', { class: 'cell', text: shown })]);
      });
      if (adoptable) {
        cells.push(
          el('td', {}, [
            el('button', {
              type: 'button',
              class: 'btn btn--tiny btn--ghost adopt',
              text: adoptDecl.label,
              'aria-label': adoptDecl.label + ' 数据集 ' + (row && row[adoptDecl.key] ? String(row[adoptDecl.key]) : ''),
              onclick: () => adoptRecord(row),
            }),
          ]),
        );
      }
      return el('tr', {}, cells);
    }

    function paint() {
      thead.textContent = '';
      thead.appendChild(
        el('tr', {}, table.keys.map(headCell).concat(adoptable ? [el('th', { scope: 'col', text: adoptDecl.headLabel })] : [])),
      );
      tbody.textContent = '';
      const rows = bridge ? bridge.sortRows(table.rows, sortState.key, sortState.dir, kinds[sortState.key]) : table.rows;
      const info = pager ? pager.pageInfo(rows.length, currentPage, pageSize) : {
        total: rows.length, page: 1, pageSize: rows.length || 1, pageCount: 1, from: rows.length ? 1 : 0, to: rows.length,
      };
      currentPage = info.page;
      const visibleRows = pager ? pager.sliceRows(rows, currentPage, pageSize) : rows;
      for (const row of visibleRows) tbody.appendChild(bodyRow(row));
      pagerBar.hidden = info.pageCount <= 1;
      prevPage.disabled = info.page <= 1;
      nextPage.disabled = info.page >= info.pageCount;
      pageStatus.textContent = info.total === 0
        ? '0 行'
        : `第 ${info.from}–${info.to} 行 / 共 ${info.total} 行 · 第 ${info.page}/${info.pageCount} 页`;
      /* 说明文字跟着两件事变：按什么排（含"没按"时沿用返回顺序）+ 数值是不是被收敛过显示。
       * 后者必须写在明面上：表格里的 0.1667 不是能力算出来的数，是同一个数的简写。 */
      const numeric = table.keys.some((key) => kinds[key] === 'number');
      const fmtNote = numeric ? ' · 浮点显示到 4 位小数，原值看单元格悬停或「JSON」' : '';
      /* 表里出现"能力没直接给出的列"时必须写在明面上：摊平出来的列名来自列清单，
       * 不是能力返回里的键名——读的人有权知道这一列是拼出来的。 */
      const flatNote = window.InsightTable && window.InsightTable.expandedNote ? window.InsightTable.expandedNote(table) : '';
      meta.textContent = (sortState.key
        ? '共 ' + table.rows.length + ' 行 · 按「' + sortState.key + '」' + (sortState.dir === 'ascending' ? '升序' : '降序') + '（空值排末尾，同值保持返回顺序）'
        : '共 ' + table.rows.length + ' 行 · 未排序：沿用能力返回的顺序（多数能力按体量降序，末位可能是折叠项）') + fmtNote + flatNote;
    }

    paint();
    wrap.appendChild(el('table', {}, [thead, tbody]));
    /* 顺序/排序说明放在**滚动区外面**：表格超过一屏时，说明文字不能跟着滚走
     *（"这表是按什么排的"正是滚动时最需要一直看见的那句话）。 */
    const block = el('div', { class: 'tableblock' });
    block.appendChild(wrap);
    block.appendChild(pagerBar);
    block.appendChild(meta);
    return block;
  }

  const VIEWS = [
    ['chart', '#tabChart', '#viewChart'],
    ['table', '#tabTable', '#viewTable'],
    ['json', '#tabJson', '#viewJson'],
  ];

  function switchView(which) {
    for (const [name, tabSel, panelSel] of VIEWS) {
      const tab = $(tabSel);
      const on = which === name && tab.hidden !== true;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      $(panelSel).hidden = !on;
    }
  }

  /** 把结果交给图表层，返回「这次有没有图画」——决定 tab 是否出现、默认落在哪个视图 */
  function renderChartsView(result) {
    const view = $('#viewChart');
    view.textContent = '';
    const bridge = window.InsightChart;
    const declared = window.CONSOLE_CHART;
    if (!bridge || !declared) {
      $('#tabChart').hidden = true;
      return false;
    }
    let figures = [];
    try {
      figures = bridge.renderCharts(result, declared, document) || [];
    } catch (err) {
      /* 图是**附加**呈现，画不出来不能把结果面板一起弄没（C-014 的降级纪律）：
       * 数与口径照常走表格视图，但**图形 tab 留着并写明为什么空**——
       * 「静默少了一个功能」和「功能在、原因看得见」的差别就是能不能自查。 */
      view.appendChild(el('p', { class: 'chart__warn', text: '这一份结果没能成图：' + err.message + '（数值与口径见「表格」。）' }));
      $('#tabChart').hidden = false;
      return false;
    }
    if (!figures.length) {
      $('#tabChart').hidden = true;
      return false;
    }
    for (const figure of figures) view.appendChild(figure);
    $('#tabChart').hidden = false;
    return true;
  }

  /* ── 证据行一键回查 ─────────────────────────────────────────────────────
   * 「每个数字回到原始行」是这个产品的口径底线，但把行号抄进另一个输入框去查
   * 这一步在界面上是断的——所以在这里把它接成动作。
   * 判据用**形状**（一组 ≥1 的整数）而不是键名/能力名（C-016）：实测宿主十条能力的
   * 全部返回面里，唯一的整数数组就是 findings[].evidenceRows，用形状认零误判，
   * 而且以后任何能力返回行号指针都自动可回查，不用再来改前端。 */
  function isRowPointerArray(value) {
    return Array.isArray(value) && value.length > 0 && value.every((v) => Number.isInteger(v) && v >= 1)
  }

  /** 递归收集结果里的行号指针组；每组带上「它在说什么」的一段说明 */
  function findRowPointers(node, out = [], context = '') {
    if (Array.isArray(node)) {
      if (isRowPointerArray(node)) {
        out.push({ rows: [...node].sort((a, b) => a - b), label: context })
        return out
      }
      for (const item of node) {
        findRowPointers(item, out, item && typeof item === 'object' && !Array.isArray(item) ? describeRecord(item) : context)
      }
      return out
    }
    if (node && typeof node === 'object') {
      for (const value of Object.values(node)) findRowPointers(value, out, context)
    }
    return out
  }

  /* 说明文字：取记录里信息量最大的那一段中文文本（最长的字符串字段）。
   * 不写死字段名——写死就等于「只有异常扫描有这功能」，而这是通用动作。 */
  function describeRecord(record) {
    let best = ''
    for (const value of Object.values(record)) {
      if (typeof value !== 'string' || value.length < 2) continue
      if (value.length > best.length) best = value
    }
    return best.length > 56 ? `${best.slice(0, 56)}…` : best
  }

  function renderEvidenceActions(result) {
    const box = $('#evidenceBox');
    box.textContent = '';
    box.hidden = true;
    const lookup = window.CONSOLE_ROW_LOOKUP;
    if (!lookup) return; // 没声明就没有动作：能力名属于提示层，不属于前端逻辑
    const pointers = findRowPointers(result).filter((p) => p.rows.length > 0);
    if (!pointers.length) return;
    box.hidden = false;
    box.appendChild(el('p', { class: 'evidence__hint', text: '每条结论都能回到原始行——点开就是那几行：' }));
    for (const pointer of pointers) {
      const span = pointer.rows[pointer.rows.length - 1] - pointer.rows[0] + 1;
      box.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: 'evidence__btn',
            'aria-expanded': 'false',
            'aria-controls': 'evidencePanel',
            onclick: (event) =>
              openEvidencePanel(pointer, event.currentTarget).catch((err) => toast(`回查失败：${err.message}`)),
          },
          [
            el('span', { class: 'evidence__count', text: `回查 ${pointer.rows.length} 行` }),
            el('span', { class: 'evidence__range', text: `行号 ${pointer.rows[0]}–${pointer.rows[pointer.rows.length - 1]}（跨度 ${span}）` }),
            el('span', { class: 'evidence__what', text: pointer.label || '' }),
          ],
        ),
      );
    }
  }

  /* 按行号取回原始行：从第一个证据行起，一页一页往前翻，
   * 步进量用**响应实际返回的条数**（服务端怎么夹单页上限由它决定，前端不猜）。 */
  async function fetchRowsForNumbers(datasetId, rows, maxSpan) {
    const lookup = window.CONSOLE_ROW_LOOKUP;
    const first = rows[0];
    const last = rows[rows.length - 1];
    const stopAt = Math.min(last, first + maxSpan - 1);
    const wanted = new Set(rows.filter((r) => r <= stopAt));
    const records = [];
    let cursor = first - 1;
    let note = '';
    for (let page = 0; page < 64 && cursor < stopAt; page += 1) {
      const res = await api('/exec', {
        method: lookup.method,
        params: { datasetId, [lookup.offsetParam]: cursor, [lookup.limitParam]: stopAt - cursor + 1 },
      });
      if (res && typeof res[lookup.noteField] === 'string') note = res[lookup.noteField];
      const items = Array.isArray(res && res[lookup.recordsField]) ? res[lookup.recordsField] : [];
      if (!items.length) break;
      for (const item of items) {
        const rowNo = item && item[lookup.rowField];
        if (Number.isInteger(rowNo) && rowNo > cursor && rowNo <= stopAt) records.push(item);
      }
      cursor += items.length;
    }
    const hits = records.filter((item) => wanted.has(item[lookup.rowField]));
    return { records, hits, missing: wanted.size - hits.length, truncated: last > stopAt, stopAt, note };
  }

  /* 同一时刻只让最后一次点击往面板里画：连续点两个回查按钮时，
   * 先返回的那次如果继续 append，就会和新结果叠在同一个表格里（看着像串数据）。 */
  let evidenceToken = 0;

  async function openEvidencePanel(pointer, sourceButton) {
    const lookup = window.CONSOLE_ROW_LOOKUP;
    const panel = $('#evidencePanel');
    const datasetId = state.dataset && state.dataset.datasetId;
    const token = ++evidenceToken;
    for (const btn of $$('#evidenceBox .evidence__btn')) btn.setAttribute('aria-expanded', 'false');
    if (sourceButton) sourceButton.setAttribute('aria-expanded', 'true');
    panel.textContent = '';
    panel.hidden = false;
    const title = el('h3', { class: 'evidence__panel-title', tabindex: '-1', id: 'evidenceTitle' });
    if (!datasetId) {
      title.textContent = '原始行回查';
      panel.appendChild(title);
      panel.appendChild(el('p', { class: 'evidence__warn', text: '当前没有记住数据集：先导入一份数据，再回查原始行。' }));
      title.focus();
      return;
    }
    title.textContent = `原始行回查 · ${pointer.rows.length} 行（行号 ${pointer.rows[0]}–${pointer.rows[pointer.rows.length - 1]}）`;
    panel.appendChild(title);
    if (pointer.label) panel.appendChild(el('p', { class: 'evidence__what', text: pointer.label }));

    const loading = el('p', { class: 'evidence__loading', text: '正在按行号取回原始行…' });
    panel.appendChild(loading);
    title.focus();

    const fetched = await fetchRowsForNumbers(datasetId, pointer.rows, lookup.maxSpan);
    if (token !== evidenceToken) return;
    panel.removeChild(loading);

    /* 行号口径直接用后端自己写的那句话（不转述、不自己编） */
    if (fetched.note) panel.appendChild(el('p', { class: 'evidence__note', text: fetched.note }));
    panel.appendChild(
      el('p', { class: 'evidence__legend' }, [
        el('span', { class: 'swatch swatch--evidence', text: '证据行' }),
        el('span', { class: 'swatch swatch--context', text: '同跨度的上下文行（只为看清前后，不是证据）' }),
      ]),
    );
    if (fetched.truncated) {
      panel.appendChild(
        el('p', {
          class: 'evidence__warn',
          text: `行号跨度太大，一次只回查到第 ${fetched.stopAt} 行（上限 ${lookup.maxSpan} 行跨度）；未取回的证据行 ${fetched.missing} 条。`,
        }),
      );
    } else if (fetched.missing > 0) {
      panel.appendChild(el('p', { class: 'evidence__warn', text: `有 ${fetched.missing} 个证据行号没有取回到（数据集行数可能已变化）。` }));
    }

    const columns = (state.dataset.columns || []).map((c) => c.name);
    const width = Math.max(...fetched.records.map((r) => (r[lookup.cellsField] || []).length), 0);
    const head = el('tr', {}, [el('th', { scope: 'col', text: lookup.rowField }), ...Array.from({ length: width }, (_, i) => el('th', { scope: 'col', text: columns[i] || `列${i + 1}` }))]);
    const hitSet = new Set(pointer.rows);
    const body = fetched.records.map((record) => {
      const rowNo = record[lookup.rowField];
      const cells = record[lookup.cellsField] || [];
      return el(
        'tr',
        { class: hitSet.has(rowNo) ? 'row--evidence' : 'row--context' },
        [el('th', { scope: 'row', class: 'rowno', text: String(rowNo) }), ...cells.map((cell) => el('td', { text: cell === null || cell === undefined ? '' : String(cell) }))],
      );
    });
    panel.appendChild(el('div', { class: 'tablewrap' }, [el('table', { class: 'evidence__table' }, [el('thead', {}, [head]), el('tbody', {}, body)])]));
    if (!fetched.records.length) panel.appendChild(el('p', { class: 'evidence__warn', text: '这个数据集里取不到任何行（可能已被清除或行号超出范围）。' }));
  }

  /** 把结果表里的一行采用为当前数据集：走与导入同一条 captureDataset 通道（列结构、
   *  表单预填、状态胶囊一次到位），差别只在提示文案与"这份数据本来就在本机"。 */
  function adoptRecord(row) {
    const decl = window.CONSOLE_ADOPT || {};
    const id = window.InsightAdopt ? window.InsightAdopt.valueOf(row, decl) : null;
    if (!id) {
      toast('这一行给不出可用的数据集编号（缺 ' + (decl.key || '编号') + '），已跳过');
      return;
    }
    captureDataset(row, { source: 'adopt' });
  }

  /* ── 动线 ────────────────────────────────────────────────────────────── */
  function renderWorkflow() {
    const steps = $('#workflowSteps');
    steps.textContent = '';
    const flow = window.CONSOLE_WORKFLOW || [];
    flow.forEach((step, index) => {
      const button = el(
        'button',
        {
          type: 'button',
          class: 'step',
          'aria-current': state.cap && state.cap.method === step.method ? 'true' : 'false',
          onclick: () => {
            /* 动线第一步就是数据入口（声明在 CONSOLE_WORKFLOW 里，不在这里写死方法名，C-016）。
             * "要不要先有数据集"看的是这条能力**声明的必填参数**里有没有 datasetId——
             * 而不是它在动线里排第几：盘点本机数据这一步正是「手里没编号」时要用的一步，
             * 按位置拦人等于把出口堵住（浏览器验收时看到的就是一句不相干的警告）。 */
            const target = state.caps.find((c) => c.method === step.method);
            const needDataset = !!target && (((target.inputSchema || {}).required) || []).includes('datasetId');
            if (!state.dataset && needDataset) {
              toast('这一步需要先有一个数据集——先导入一份，或用不需要数据集编号的能力盘点本机');
            }
            if (target) selectCapability(step.method);
            else toast('能力清单里没有 ' + step.method);
          },
        },
        [el('span', { class: 'step__idx', text: String(index + 1) }), step.label],
      );
      steps.appendChild(el('li', {}, [button]));
    });
  }

  /* ── 数据集状态 ──────────────────────────────────────────────────────── */
  function setDataset(info, opts = {}) {
    state.dataset = info;
    const chip = $('#stateDataset');
    const decl = window.CONSOLE_STATUS || {};
    if (!info) {
      chip.hidden = true;
      /* 光设 hidden 不够：浏览器实测里，作者样式（.chip 的 display）会盖掉默认的
       * [hidden] 规则，编号照样在屏幕上。把陈旧文本一起抹掉——两道都在，
       * 「已删除的编号还挂在顶栏」这类事才既不会显示、也不会被读屏念出来。 */
      $('#stateDatasetLabel').textContent = '';
      $('#stateDatasetId').textContent = '';
      $('#stateDatasetNote').textContent = '';
      return;
    }
    chip.hidden = false;
    // 前缀与「行×列」口径都来自声明（C-018）：删掉声明就是不显示，而不是显示半句
    $('#stateDatasetLabel').textContent = decl.datasetPrefix ? decl.datasetPrefix + ' ' : '';
    $('#stateDatasetId').textContent = info.datasetId;
    $('#stateDatasetNote').textContent =
      (window.InsightStatus && window.InsightStatus.datasetNote(info, decl)) || '';
    // 列数用 columnCount——info.columns 是列结构数组，直接插值会渲染成一串 [object Object]
    toast(`${opts.source === 'adopt' ? '已选用' : '已导入'}数据集 ${info.datasetId}（${info.rows} 行 × ${info.columnCount} 列）`);
    renderWorkflow();
    /* 已选能力若含 datasetId，重新渲染表单以带上新值。
     * keepForm：刚执行完导入时不重建——重建会清空用户刚粘贴进去的 CSV 文本域，
     * 想改一个数字再跑一次就得重新粘贴。datasetId 那一格由 captureDataset 直接回填。 */
    if (state.cap && !opts.keepForm) renderForm();
  }

  /** 从导入结果里记住列结构，供后续能力的列名建议使用 */
  function captureDataset(result, opts = {}) {
    const columns = (result.columnList || []).map((c) => ({ name: c.name, type: c.type }));
    setDataset({ datasetId: result.datasetId, columns, rows: result.rows, columnCount: result.columns }, opts);
    // 把 datasetId 填进所有已渲染的 datasetId 输入框
    for (const input of $$('input[name="datasetId"]')) input.value = result.datasetId;
    // 导入是唯一致使存储实况变化的动作（份数 +1 / 可能触发落盘失败）→ 顺手刷新状态条
    refreshStoreStatus();
  }

  /* ── 存储实况（状态条） ────────────────────────────────────────────────
   * 判据在 status.js、文案与阈值在 hints.js：这里只负责"判据给出胶囊就画胶囊"。
   * 取不到实况也要说一句「状态未知」——降级不许因为界面拿不到就变成沉默（C-014）。
   * 知识包实况走同一条例子（批 M-5）：装载器早就在 /health 上报了份数与拒收数，
   * 但除了门禁没有第二个人读它——"用户放的那份包为什么没生效"在界面上问不出来。 */
  function renderStoreChips() {
    const box = $('#stateStore');
    if (!box) return;
    box.textContent = '';
    const chips = window.InsightStatus
      ? window.InsightStatus.storeChips(state.health, window.CONSOLE_STATUS)
      : [];
    const knowledge = window.InsightStatus
      ? window.InsightStatus.knowledgeChips(state.health, window.CONSOLE_STATUS)
      : [];
    /* 模型角色 / 接入自证那一族（第四段）：判据在 status.js，话术与级别在 hints.js 的
     * CONSOLE_STATUS，这里只画不判——三处缺一处，那颗胶囊就不该出现（也出现不了）。 */
    const modelAccess = window.InsightStatus
      ? window.InsightStatus.modelAccessChips(state.health, window.CONSOLE_STATUS)
      : [];
    for (const chip of chips.concat(knowledge, modelAccess)) {
      box.appendChild(el('span', { class: 'chip chip--' + chip.level, text: chip.text }));
    }
  }

  async function refreshStoreStatus() {
    let health = null;
    try {
      const res = await fetch('/health');
      const data = await res.json();
      health = data && data.ok === true ? data.result : null;
    } catch {
      health = null;
    }
    state.health = health;
    renderStoreChips();
  }

  /* ── 窄屏单栏切换 ────────────────────────────────────────────────────────
   * 判据全在 panes.js（纯函数，闸门不启浏览器就能逐条求值）。这里只做三件事：
   * 把声明里的面板画成按钮、问一次"工作区现在渲染成几列"、把判据的结论写成
   * 类名与 hidden / aria-pressed。不判断该切哪、也不复制断点像素。
   * 降级路径 = 现状：CONSOLE_PANES 缺失或判据不成立时按钮一个都不画、hidden 不摘、
   * panes-on 不挂，窄屏仍是那三块竖着堆在一起的面板（量测过、没重叠的那个版本）。 */
  const paneButtons = new Map();

  /** 渲染层问句的取值器：计算样式里的轨道表记（"260px 576px" / "728px" / 未显示时 "none"） */
  function paneTracks() {
    const workbench = $('#workbench');
    return workbench ? getComputedStyle(workbench).gridTemplateColumns : '';
  }

  /** 按声明画切换条；声明不成立 ⇒ 一个按钮都不画（"没声明就没有这个功能"） */
  function buildPanes() {
    const mod = window.InsightPanes;
    const decl = window.CONSOLE_PANES;
    const bar = $('#paneSwitch');
    if (!mod || !decl || !bar) return;
    bar.textContent = '';
    paneButtons.clear();
    for (const id of mod.paneIds(decl)) {
      const button = el('button', {
        type: 'button',
        class: 'pane',
        'data-pane': id,
        'aria-pressed': 'false',
        text: mod.labelFor(decl, id),
        onclick: () => setPane(id, true),
      });
      bar.appendChild(button);
      paneButtons.set(id, button);
    }
  }

  /**
   * 一次算完"该不该单栏 / 哪块在屏 / 按钮按下去没有"。
   * 宽屏分支不是"什么都不做"，而是**把窄屏留下的痕迹擦干净**（hidden 收回、类摘掉）——
   * 手机转横屏、窗口拉宽时若只加不减，面板会留在被藏起来的那一半里出不来。
   */
  function applyPanes(requested) {
    const mod = window.InsightPanes;
    const decl = window.CONSOLE_PANES;
    const bar = $('#paneSwitch');
    const workbench = $('#workbench');
    if (!mod || !decl || !bar || !workbench) return;
    const narrow = paneButtons.size > 0 && mod.isNarrow(decl, paneTracks());
    const active = narrow ? mod.resolve(decl, requested || state.pane) : null;
    state.pane = active;
    bar.hidden = !narrow;
    workbench.classList.toggle('panes-on', narrow);
    for (const node of $$('.panel', workbench)) {
      const id = mod.idOfPanelClass(node.classList, decl);
      if (!id) continue; // 没声明成栏位的面板不参与显隐（不能被切成"永远看不见"）
      node.hidden = narrow && id !== active;
      node.classList.toggle('is-pane-active', narrow && id === active);
    }
    for (const [id, button] of paneButtons) button.setAttribute('aria-pressed', id === active ? 'true' : 'false');
  }

  /** 手动切栏：focusButton=true 才移动焦点（按按钮的人该留在按钮上，好继续按方向键）。
   *  焦点只往"看得见的那个按钮"上放：bar 此刻若被 hidden 收起，按钮不可聚焦，浏览器自己会忽略。 */
  function setPane(id, focusButton) {
    applyPanes(id);
    if (focusButton) {
      const button = paneButtons.get(id);
      if (button) button.focus();
    }
  }

  /**
   * 自动跟随：只在单栏档生效（判据在非窄屏一律给 null），而且**不抢焦点**——
   * 用户刚点完一条能力或按下执行，焦点该留在他手上的控件；
   * 被切出来的面板只负责出现在屏上，不宣布自己拿到了焦点。
   */
  function followPane(kind) {
    const mod = window.InsightPanes;
    const decl = window.CONSOLE_PANES;
    if (!mod || !decl) return;
    const target = mod.followPane(decl, kind, paneTracks());
    if (target) applyPanes(target);
  }

  /* ── 初始化 ──────────────────────────────────────────────────────────── */
  function wire() {
    let timer = null;
    $('#searchInput').addEventListener('input', (event) => {
      clearTimeout(timer);
      const value = event.target.value.trim();
      timer = setTimeout(() => {
        loadCapabilities(value).catch((err) => toast('能力加载失败：' + err.message));
      }, 180);
    });

    $('#execForm').addEventListener('submit', execute);
    $('#btnReset').addEventListener('click', () => {
      renderForm();
      toast('参数已重置');
    });

    $('#tabChart').addEventListener('click', () => switchView('chart'));
    $('#tabTable').addEventListener('click', () => switchView('table'));
    $('#tabJson').addEventListener('click', () => switchView('json'));
    $('.tabs').addEventListener('keydown', (event) => {
      const visible = VIEWS.filter(([, tabSel]) => !$(tabSel).hidden);
      if (!visible.length) return;
      const current = visible.findIndex(([, tabSel]) => $(tabSel).getAttribute('aria-selected') === 'true');
      let next = current;
      if (event.key === 'ArrowRight') next = (current + 1 + visible.length) % visible.length;
      else if (event.key === 'ArrowLeft') next = (current - 1 + visible.length) % visible.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = visible.length - 1;
      else return;
      event.preventDefault();
      const [name, tabSel] = visible[next < 0 ? 0 : next];
      switchView(name);
      $(tabSel).focus();
    });

    /* 切换条的键盘通路：方向键换栏（环形，判据在 panes.js 的 stepPane）。
     * 每个按钮本身仍是原生 button，Tab 一定能走到——方向键只是省去"绕一圈再按回车"，
     * 不是把键盘用户换成另一套只认鼠标的控件。 */
    $('#paneSwitch').addEventListener('keydown', (event) => {
      const mod = window.InsightPanes;
      const decl = window.CONSOLE_PANES;
      if (!mod || !decl) return;
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      const next = mod.stepPane(decl, state.pane, step);
      if (!next) return;
      event.preventDefault();
      setPane(next, true);
    });

    /* 宽度变了要重算一次"现在是不是单栏档"。问的仍是渲染结果（几列），不是自己比像素：
     * 转屏、拉窗口、字体缩放把布局推过断点时，这条判断跟着 CSS 走，不需要知道断点在哪。 */
    let paneTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(paneTimer);
      paneTimer = setTimeout(() => applyPanes(), 120);
    });

    $('#btnCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(state.result, null, 2));
        toast('已复制 JSON');
      } catch {
        toast('复制失败：浏览器拒绝了剪贴板权限');
      }
    });

    $('#btnForgetDataset').addEventListener('click', () => {
      setDataset(null);
      toast('已清除当前数据集');
    });

    $('#btnLoadSample').addEventListener('click', async () => {
      try {
        /* 「载入示例」= 走动线第一步，方法名取自 CONSOLE_WORKFLOW 的声明
         * （C-016：app.js 里不出现具体能力名——换入口能力只改提示层）。 */
        const entry = (window.CONSOLE_WORKFLOW || [])[0];
        if (!entry) {
          toast('动线没有声明入口步骤，无法载入示例');
          return;
        }
        const result = await api('/exec', {
          method: entry.method,
          params: { csv: window.CONSOLE_SAMPLE_CSV, name: '示例销售明细' },
        });
        captureDataset(result);
        // 选中入口能力并把示例灌进 csv 文本域
        const cap = state.caps.find((c) => c.method === entry.method);
        if (cap) {
          selectCapability(cap.method);
          const area = $('#p-csv');
          if (area) area.value = window.CONSOLE_SAMPLE_CSV;
        }
      } catch (err) {
        toast('示例导入失败：' + err.message);
      }
    });
  }

  async function init() {
    wire();
    renderWorkflow();
    buildPanes();
    applyPanes();
    refreshStoreStatus();
    try {
      await loadCapabilities('');
      /* 默认落在动线第一步（导入）——分析的入口，而不是目录里字母序靠前的某条能力 */
      const flow = window.CONSOLE_WORKFLOW || [];
      const first = flow.find((step) => state.caps.some((c) => c.method === step.method));
      if (first) selectCapability(first.method);
      else if (state.caps.length) selectCapability(state.caps[0].method);
    } catch (err) {
      $('#stateAbilities').textContent = '能力加载失败';
      toast('能力加载失败：' + err.message);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
