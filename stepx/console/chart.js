/* =============================================================================
 * stepx/console/chart.js —— 结果**形状驱动**的图表层（零依赖：纯 SVG + HTML）
 *
 * 为什么单独一个文件：「这份返回能不能画、画成什么」是**纯判断**，与 DOM 无关。
 * 分开之后闸门（stepx/test/console-check.js）可以同时拿**真实返回**和**合成返回**
 * 两头验判据（既不漏画、也不过度画），而不必起浏览器。
 *
 * 三条纪律：
 *  1) **只认形状**，不认能力名、不认键名白名单（C-016）：对象数组里有没有一个
 *     「每行都不重复的文本字段」当类别、一个「行间有变化的数值字段」当度量。
 *     任何能力（含以后新加的、插件提供的）返回这个形状就自动有图，前端不用改。
 *     反面同样重要：**没有可画形状时不硬画**。曲线一旦画错，读的人不会怀疑图，
 *     只会怀疑结论——所以判据宁严勿宽（四种「不画」见 analyze 的注释）。
 *  2) **阈值与偏好来自提示层声明** window.CONSOLE_CHART：没有声明就不画。
 *     颜色不在这里——CSS 的 :root token 是唯一色源（D5-T-008 / C-017）。
 *  3) 图只是**同一份结果的另一种呈现**：不改数、不重排（顺序沿用能力自己的口径排序）、
 *     不自创口径（口径以结果顶部 caliber 为准），精确数值永远留在「表格」视图。
 * ========================================================================== */
(function (global) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';

  /* 兜底默认：声明缺项时用它（为了「声明缺项也能跑」，而不是让界面没图）。
   * 真正生效的阈值以 window.CONSOLE_CHART 为准——闸门会求值声明后再跑判据。 */
  const DEFAULTS = {
    minRows: 2,
    maxRows: 40,
    maxSeries: 6,
    maxColumns: 10,
    maxXLabels: 8,
    maxCharts: 2,
    truncateLabel: 9,
    /* 日期样式判定写成**字符串**由声明覆盖：折线只用于「x 轴像日期」的透视，
     * 两维矩阵的另一轴若是品类/地区，连成折线就是把无序类别排成了有序序列。 */
    dateLike: '^(\\d{4}[-/年.]\\d{1,2}([-/月.]\\d{1,2}日?)?|\\d{1,2}/\\d{1,2}/\\d{4})\\s*$',
    dateLikeMinRatio: 0.8,
  };

  function withDefaults(cfg) {
    const out = {};
    for (const [key, value] of Object.entries(DEFAULTS)) {
      out[key] = cfg && cfg[key] !== undefined ? cfg[key] : value;
    }
    return out;
  }

  const distinctCount = (values) => new Set(values).size;
  const distinctValues = (values) => [...new Set(values)];

  /** x 轴取值像不像日期：像 → 折线；不像 → 热力格 */
  function isTemporal(values, cfg) {
    const c = withDefaults(cfg);
    if (!values.length) return false;
    const re = new RegExp(c.dateLike, 'i');
    const hit = values.filter((v) => re.test(String(v))).length;
    return hit / values.length >= c.dateLikeMinRatio;
  }
  /**
   * 一个对象数组能不能画、画成什么；返回 null 表示**不画**。四种不画各有真实来源：
   *  ① 没有整列都是文本的字段 → 没有类别轴（行记录「行号 + 单元格数组」就是这种）；
   *  ② 没有整列都是有限数值的字段，或数值列**行间完全相同** → 没有度量。
   *     例：列概要里「每列行数」恒等于总行数，画出来是一排等高柱——纯噪音，不画；
   *  ③ 类别每行重复、又没有第二个文本字段当另一轴 → 同一类别画两根柱子，无从判断；
   *  ④ 两轴透视但 (类别, 另一轴) 组合重复 → 同一格出现两次，画出来的值是猜的。
   */
  function analyze(rows, cfg) {
    const c = withDefaults(cfg);
    if (!Array.isArray(rows) || rows.length < c.minRows) return null;
    const objs = rows.filter((r) => r && typeof r === 'object' && !Array.isArray(r));
    if (objs.length !== rows.length) return null;

    const keys = [];
    for (const row of objs) {
      for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key);
    }
    /* 「整列都是文本 / 整列都是有限数值」是硬条件：一格里冒出 null 就放弃这一列，
     * 宁可不画也不替读的人决定 null 是 0 还是跳过（分母口径只有后端说得清）。 */
    const textFields = keys.filter((k) => objs.every((r) => typeof r[k] === 'string' && r[k].trim() !== ''));
    const numberFields = keys.filter((k) => objs.every((r) => typeof r[k] === 'number' && Number.isFinite(r[k])));
    const measures = numberFields.filter((k) => distinctCount(objs.map((r) => r[k])) > 1);
    if (!measures.length) return null;
    const categorical = textFields.filter((k) => distinctCount(objs.map((r) => r[k])) > 1);
    if (!categorical.length) return null;

    const categoryField = categorical[0];
    const spec = {
      kind: null,
      path: '',
      context: '',
      rows: objs,
      categoryField,
      seriesField: null,
      /* 度量默认取「第一个有变化的数值列」，其余候选交回界面（看得见、一键换）：
       * 默认的省事与选择的诚实两头都要。 */
      measures,
      measureField: measures[0],
    };
    if (distinctCount(objs.map((r) => r[categoryField])) === objs.length) {
      spec.kind = 'bar';
      return spec;
    }
    const seriesField = categorical.slice(1).find((k) => distinctCount(objs.map((r) => r[k])) > 1);
    if (!seriesField) return null;
    const seen = new Set();
    for (const row of objs) {
      const cell = JSON.stringify([String(row[categoryField]), String(row[seriesField])]);
      if (seen.has(cell)) return null;
      seen.add(cell);
    }
    spec.seriesField = seriesField;
    spec.kind = isTemporal(distinctValues(objs.map((r) => r[seriesField])), c) ? 'line' : 'heat';
    return spec;
  }

  /** 记录「它在说什么」：取最长的字符串字段当说明（不写死字段名，与证据回查同一口径） */
  function contextOf(record) {
    let best = '';
    for (const value of Object.values(record)) {
      if (typeof value === 'string' && value.length > best.length) best = value;
    }
    return best.length > 56 ? best.slice(0, 56) + '…' : best;
  }

  /**
   * 在整份返回里找「可画的形状」，最多 maxCharts 个。
   * 两条取舍：
   *   · 一层数组能画就**不再往里钻**——同一份数据不画两遍；
   *   · 不能画才钻进去看它的记录里嵌着什么（异常扫描的归因贡献就嵌在每条结论里，
   *     结论本身不是「类别 + 度量」，画它会误导）。
   */
  function findCharts(result, cfg) {
    const c = withDefaults(cfg);
    const found = [];
    const visit = (node, path, context, depth) => {
      if (!node || typeof node !== 'object' || depth > 4 || found.length >= c.maxCharts) return;
      if (Array.isArray(node)) {
        const spec = analyze(node, c);
        if (spec) {
          spec.path = path;
          spec.context = context;
          found.push(spec);
          return;
        }
        for (const item of node) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            visit(item, path, contextOf(item) || context, depth + 1);
          }
        }
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        visit(value, path ? path + ' · ' + key : key, context, depth + 1);
      }
    };
    visit(result, '', '', 0);
    return found.slice(0, Math.max(1, c.maxCharts));
  }

  /* ── 数字与文字怎么呈现 ─────────────────────────────────────────────── */
  const round2 = (n) => String(Math.round(n * 100) / 100);

  /** 中文读数口径：万/亿进位，其余最多两位小数——窄面板里 6612 与 6,612.5 都占得住，1.2e+08 不行 */
  function fmt(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    const abs = Math.abs(value);
    if (abs >= 1e8) return round2(value / 1e8) + '亿';
    if (abs >= 1e4) return round2(value / 1e4) + '万';
    return round2(value);
  }

  /* 精确值给 tooltip 与读数条：图上用简写，读的人要核对时仍能看到原值 */
  const raw = (value) => (typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value * 1e6) / 1e6) : String(value));

  function shorten(text, limit) {
    const s = String(text);
    return s.length > limit ? s.slice(0, limit) + '…' : s;
  }

  /* ── 画（只用原生 DOM/SVG；颜色一律走 class → CSS token，代码里不写色值） ── */
  function node(doc, tag, attrs, text) {
    const n = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      /* `text` 是**内容**不是属性：直接 setAttribute('text', …) 会造出一个没人认的伪属性，
       * 元素就成了空标签（浏览器不报错，界面上就是"图有、字全没了"）。 */
      if (k === 'text') {
        n.textContent = String(v);
        continue;
      }
      n.setAttribute(k, String(v));
    }
    if (Array.isArray(text)) {
      for (const child of text) {
        if (child !== null && child !== undefined) n.appendChild(child);
      }
    } else if (text !== undefined && text !== null) {
      n.textContent = String(text);
    }
    return n;
  }

  function snode(doc, tag, attrs, text) {
    const n = doc.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'text') {
        n.textContent = String(v);
        continue;
      }
      n.setAttribute(k, String(v));
    }
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  const W = 340;

  /** 图的文本替身：屏幕阅读器与「图说不清楚时」的兜底都靠这一句，不是靠猜像素 */
  function altOf(doc, spec, rows, kindText) {
    const values = rows.map((r) => r[spec.measureField]);
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    return kindText + '：按「' + spec.categoryField + '」比较「' + spec.measureField + '」，共 '
      + rows.length + ' 项，' + fmt(min) + ' 到 ' + fmt(max) + '。精确数值看表格视图（悬停单元格取原值）或 JSON 视图。';
  }

  function hoverable(doc, target, text, readout) {
    target.appendChild(node(doc, 'title', {}, text));
    target.addEventListener('pointerenter', () => {
      readout.textContent = text;
    });
    return target;
  }

  /* 横向条形图：类别唯一、一一对应。横向而不是纵向，是因为面板窄而中文标签长，
   * 纵轴的标签旋转后在 340px 里读不了；顺便条形对「谁大谁小」的比较也最直接。 */
  function drawBar(doc, spec, c, readout) {
    const rows = spec.rows.slice(0, c.maxRows);
    const field = spec.measureField;
    const values = rows.map((r) => r[field]);
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const d0 = Math.min(0, min);
    const d1 = Math.max(0, max);
    const span = d1 - d0 || Math.abs(d1) || 1;
    const rowH = 22;
    const labelW = 92;
    const rightPad = 44;
    const top = 6;
    const axisH = 20;
    const plotW = W - labelW - rightPad;
    const H = top + rows.length * rowH + axisH;
    const x = (v) => labelW + ((v - d0) / span) * plotW;
    const zero = x(0);
    const svg = snode(doc, 'svg', {
      class: 'chart__svg',
      viewBox: '0 0 ' + W + ' ' + H,
      role: 'img',
      'aria-label': altOf(doc, spec, rows, '条形图'),
      preserveAspectRatio: 'xMidYMid meet',
    });
    svg.appendChild(snode(doc, 'line', { class: 'chart__axis', x1: zero, y1: top - 2, x2: zero, y2: top + rows.length * rowH + 2 }));
    rows.forEach((row, i) => {
      const value = row[field];
      const y = top + i * rowH;
      const label = String(row[spec.categoryField]);
      svg.appendChild(snode(doc, 'text', { class: 'chart__tick', x: labelW - 6, y: y + rowH / 2 + 3.5, 'text-anchor': 'end' }, shorten(label, c.truncateLabel)));
      const bx = Math.min(x(value), zero);
      const bw = Math.max(1, Math.abs(x(value) - zero));
      const rect = snode(doc, 'rect', {
        class: value < 0 ? 'chart__bar chart__bar--neg' : 'chart__bar',
        x: bx,
        y: y + 4,
        width: bw,
        height: rowH - 8,
        rx: 2,
      });
      hoverable(doc, rect, label + ' · ' + field + ' = ' + raw(value), readout);
      svg.appendChild(rect);
      svg.appendChild(snode(doc, 'text', { class: 'chart__value', x: Math.min(W - rightPad + 4, Math.max(x(value), zero) + 5), y: y + rowH / 2 + 3.5 }, fmt(value)));
    });
    [d0, (d0 + d1) / 2, d1].forEach((tick) => {
      svg.appendChild(snode(doc, 'text', { class: 'chart__tick chart__tick--axis', x: x(tick), y: H - 6, 'text-anchor': 'middle' }, fmt(tick)));
    });
    return [svg];
  }

  /* 折线（透视 + x 轴像日期）：一个类别一条线，另一轴当横轴。
   * 横轴取值按**返回里第一次出现的顺序**排——不自作聪明重排，时间的先后由数据自己带着。 */
  function drawLine(doc, spec, c, readout) {
    const field = spec.measureField;
    const xValues = distinctValues(spec.rows.map((r) => String(r[spec.seriesField])));
    const allCats = distinctValues(spec.rows.map((r) => String(r[spec.categoryField])));
    const cats = allCats.slice(0, c.maxSeries);
    const byCat = new Map(cats.map((cat) => [cat, spec.rows.filter((r) => String(r[spec.categoryField]) === cat)]));
    const values = [...byCat.values()].reduce((acc, list) => acc.concat(list.map((r) => r[field])), []);
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const pad = (max - min) * 0.08 || Math.abs(max) * 0.1 || 1;
    const d0 = min - pad;
    const d1 = max + pad;
    const L = 46;
    const R = 10;
    const T = 10;
    const B = 42;
    const H = 190;
    const plotW = W - L - R;
    const plotH = H - T - B;
    const xi = (value) => {
      const i = xValues.indexOf(String(value));
      return xValues.length === 1 ? L + plotW / 2 : L + (i / (xValues.length - 1)) * plotW;
    };
    const y = (v) => T + ((d1 - v) / (d1 - d0)) * plotH;
    const svg = snode(doc, 'svg', {
      class: 'chart__svg',
      viewBox: '0 0 ' + W + ' ' + H,
      role: 'img',
      'aria-label': altOf(doc, spec, spec.rows, '折线图'),
      preserveAspectRatio: 'xMidYMid meet',
    });
    for (let t = 0; t <= 4; t += 1) {
      const v = d0 + ((d1 - d0) * t) / 4;
      svg.appendChild(snode(doc, 'line', { class: 'chart__grid', x1: L, y1: y(v), x2: W - R, y2: y(v) }));
      svg.appendChild(snode(doc, 'text', { class: 'chart__tick chart__tick--axis chart__tick--yleft', x: L - 6, y: y(v) + 3.5, 'text-anchor': 'end' }, fmt(v)));
    }
    if (d0 < 0 && d1 > 0) {
      svg.appendChild(snode(doc, 'line', { class: 'chart__axis', x1: L, y1: y(0), x2: W - R, y2: y(0) }));
    }
    const labelStep = Math.ceil(xValues.length / c.maxXLabels) || 1;
    xValues.forEach((label, i) => {
      if (i % labelStep !== 0 && i !== xValues.length - 1) return;
      svg.appendChild(snode(doc, 'text', { class: 'chart__tick chart__tick--axis', x: xi(label), y: H - B + 16, 'text-anchor': 'middle' }, shorten(label, 7)));
    });
    cats.forEach((cat, index) => {
      const list = byCat.get(cat).slice().sort((a, b) => xValues.indexOf(String(a[spec.seriesField])) - xValues.indexOf(String(b[spec.seriesField])));
      const points = list.map((r) => xi(r[spec.seriesField]) + ',' + y(r[field])).join(' ');
      const cls = 'chart__s' + (index % 6);
      svg.appendChild(snode(doc, 'polyline', { class: 'chart__line ' + cls, points }));
      for (const r of list) {
        const dot = snode(doc, 'circle', { class: 'chart__dot ' + cls, cx: xi(r[spec.seriesField]), cy: y(r[field]), r: 2.8 });
        hoverable(doc, dot, cat + ' · ' + r[spec.seriesField] + ' = ' + raw(r[field]), readout);
        svg.appendChild(dot);
      }
    });
    const legend = node(doc, 'div', { class: 'chart__legend' });
    cats.forEach((cat, index) => {
      legend.appendChild(node(doc, 'span', { class: 'chart__key' }, [
        node(doc, 'i', { class: 'chart__swatch chart__s' + (index % 6) }),
        node(doc, 'span', { text: shorten(cat, c.truncateLabel) }),
      ]));
    });
    const nodes = [svg, legend];
    if (allCats.length > cats.length) nodes.push(node(doc, 'p', { class: 'chart__warn', text: '类别共 ' + allCats.length + ' 组，只画前 ' + cats.length + ' 组（其余见表格视图）。' }));
    return nodes;
  }

  /* 热力格（透视 + 另一轴不是日期）：两维矩阵的本质是「哪个格子大」，
   * 颜色深浅比 48 根细柱子更容易读；格子里仍写数值，深浅只是辅助。 */
  function drawHeat(doc, spec, c, readout) {
    const field = spec.measureField;
    const allCats = distinctValues(spec.rows.map((r) => String(r[spec.categoryField])));
    const allCols = distinctValues(spec.rows.map((r) => String(r[spec.seriesField])));
    const cats = allCats.slice(0, c.maxRows);
    const cols = allCols.slice(0, c.maxColumns);
    const map = new Map();
    for (const r of spec.rows) {
      const key = String(r[spec.categoryField]) + ' | ' + String(r[spec.seriesField]);
      if (!map.has(key)) map.set(key, r[field]);
    }
    const values = [...map.values()].filter((v) => typeof v === 'number' && Number.isFinite(v));
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const level = (v) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return -1;
      if (max === min) return 2;
      return Math.min(5, Math.floor(((v - min) / (max - min)) * 6));
    };
    const grid = node(doc, 'div', { class: 'chart__heat' });
    grid.style.gridTemplateColumns = 'minmax(48px,auto) repeat(' + cols.length + ', minmax(34px,1fr))';
    grid.appendChild(node(doc, 'span', { class: 'chart__heat-corner', text: spec.categoryField }));
    for (const col of cols) {
      grid.appendChild(node(doc, 'span', { class: 'chart__heat-col', text: shorten(col, 6) }));
    }
    for (const cat of cats) {
      grid.appendChild(node(doc, 'span', { class: 'chart__heat-row', text: shorten(cat, c.truncateLabel) }));
      for (const col of cols) {
        const value = map.get(cat + ' | ' + col);
        const cell = node(doc, 'span', { class: 'chart__cell', 'data-level': String(level(value)), text: value === undefined ? '' : fmt(value) });
        if (value !== undefined) {
          cell.addEventListener('pointerenter', () => {
            readout.textContent = cat + ' · ' + col + ' = ' + raw(value);
          });
        }
        grid.appendChild(cell);
      }
    }
    const nodes = [grid, node(doc, 'p', { class: 'chart__scale' }, '深浅按本图区间：' + fmt(min) + ' → ' + fmt(max) + '（格子里的数字才是值本身）')];
    if (allCats.length > cats.length || allCols.length > cols.length) {
      nodes.push(node(doc, 'p', { class: 'chart__warn', text: '矩阵共 ' + allCats.length + ' × ' + allCols.length + '，只画前 ' + cats.length + ' 行 × ' + cols.length + ' 列（其余见表格视图）。' }));
    }
    return nodes;
  }

  const KIND_TEXT = { bar: '条形图', line: '折线图', heat: '热力格' };

  /** 一张图 = 标题 + 度量下拉 + 画布 + 读数条 + 说明；换度量只重画这张图 */
  function buildFigure(spec, c, doc) {
    const figure = node(doc, 'figure', { class: 'chart' });
    const head = node(doc, 'div', { class: 'chart__head' });
    const titleText = KIND_TEXT[spec.kind] + ' · ' + spec.path + (spec.context ? '（' + shorten(spec.context, 40) + '）' : '');
    head.appendChild(node(doc, 'h3', { class: 'chart__title', text: titleText }));
    if (spec.measures.length > 1) {
      const select = node(doc, 'select', { class: 'select chart__pick', 'aria-label': '画哪个数值列' });
      for (const key of spec.measures) {
        select.appendChild(node(doc, 'option', { value: key, text: '度量：' + key }));
      }
      select.value = spec.measureField;
      select.addEventListener('change', () => {
        spec.measureField = select.value;
        paint();
      });
      head.appendChild(select);
    }
    figure.appendChild(head);
    const body = node(doc, 'div', { class: 'chart__body' });
    const readout = node(doc, 'p', { class: 'chart__readout', 'aria-live': 'off', text: '把指针放到图上，这里读数；精确数值看「表格」。' });
    const note = node(doc, 'p', { class: 'chart__note' });
    figure.appendChild(body);
    figure.appendChild(readout);
    figure.appendChild(note);

    function paint() {
      body.textContent = '';
      const drawn = spec.kind === 'bar' ? drawBar(doc, spec, c, readout) : spec.kind === 'line' ? drawLine(doc, spec, c, readout) : drawHeat(doc, spec, c, readout);
      for (const part of drawn) body.appendChild(part);
      if (spec.kind === 'bar' && spec.rows.length > c.maxRows) {
        body.appendChild(node(doc, 'p', { class: 'chart__warn', text: '共 ' + spec.rows.length + ' 项，只画前 ' + c.maxRows + ' 项（其余见「表格」。截断只发生在图上，不发生在数上。）' }));
      }
      const roles = '类别取「' + spec.categoryField + '」' + (spec.seriesField ? '，另一轴取「' + spec.seriesField + '」' : '') + '，度量取「' + spec.measureField + '」';
      note.textContent = roles + '（都是按返回形状认出来的，不是按能力认的）· 顺序沿用返回的排序 · 精确数值看「表格」悬停或「JSON」';
    }
    paint();
    return figure;
  }

  /**
   * 入口：结果 → 若干 <figure>。没有声明（CONSOLE_CHART 缺席）就不画——
   * 与「没有行回查声明就不给回查按钮」是同一条降级纪律（C-014）。
   */
  function renderCharts(result, cfg, doc) {
    if (!cfg || typeof cfg !== 'object') return [];
    const c = withDefaults(cfg);
    const target = doc || global.document;
    if (!target) return [];
    return findCharts(result, c).map((spec) => buildFigure(spec, c, target));
  }

  global.InsightChart = { analyze, findCharts, isTemporal, fmt, renderCharts };
})(typeof window !== 'undefined' ? window : globalThis);
