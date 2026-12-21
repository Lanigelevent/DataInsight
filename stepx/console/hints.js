/* =============================================================================
 * stepx/console/hints.js —— 控制台的**按能力提示层**
 *
 * 为什么要它：表单主体是**由能力声明（inputSchema）自动生成**的，所以新增能力
 * 零前端改动即可用。但有些参数用通用控件表达不顺：
 *   · csv 这类长文本 → 文本域 + 一键插入示例；
 *   · filters（条件数组）→ 条件构建器（增删行），而不是让用户手写 JSON。
 * 这些"不好通用化"的参数在这里声明；其余参数一律走通用渲染。
 *
 * 另含「分析动线」定义：把 10 条产品能力按一次真实分析的先后顺序排好，
 * 用户不用自己判断"下一步该调哪个"。
 * ========================================================================== */

/** 示例数据集：一份带空值与负值的小台账，能一次覆盖画像/聚合/交叉/筛选的口径 */
window.CONSOLE_SAMPLE_CSV = [
  '门店,月份,销售额,订单量',
  '东店,1月,1200,30',
  '东店,2月,800,20',
  '东店,3月,,15',
  '西店,1月,500,25',
  '西店,2月,1500,30',
  '西店,3月,-200,8',
  '南店,1月,900,18',
  '南店,2月,1100,22',
  '南店,3月,700,14',
].join('\n');

/**
 * 月度示例：走势与异常扫描这两条能力**在小样例上根本跑不起来**——
 *   · 月份写成「1月」不带年份，不是可解析的日期；
 *   · 每月 3 行远低于「每月 ≥20 行」的可信下限（横截面抽样当时间序列会产出伪结论）。
 * 所以另给一份：8 个月 × 3 门店 × 8 行 = 24 行/月，2024-06 整体翻倍（其余月份 ±4% 内波动）。
 * 造出来的结果是确定的：异常扫描报 1 条 high 时序突变（2024-06 +98.0%，阈值夹在 30%），
 * 归因东店 600 / 西店 400 / 南店 200；占比全程恒定 → 结构突变一条不报。
 */
window.CONSOLE_SAMPLE_MONTHLY_CSV = (function buildMonthlySample() {
  const rows = ['门店,月份,销售额,订单量'];
  const stores = [['东店', 75], ['西店', 50], ['南店', 25]];
  const factors = [1, 0.98, 1.02, 0.99, 1.01, 2, 2.04, 1.98];
  factors.forEach((factor, monthIndex) => {
    const month = `2024-${String(monthIndex + 1).padStart(2, '0')}`;
    for (const [store, base] of stores) {
      const value = Math.round(base * factor * 100) / 100;
      for (let k = 0; k < 8; k += 1) {
        rows.push(`${store},${month},${value},${Math.max(1, Math.round(value / 25))}`);
      }
    }
  });
  return rows.join('\n');
})();

/** 按能力的控件提示：window.CONSOLE_HINTS[method][paramName] = { widget, ... } */
window.CONSOLE_HINTS = {
  insight_import_table: {
    csv: {
      widget: 'textarea',
      rows: 10,
      samples: [
        { label: '插入小样例（画像/聚合/筛选）', csv: window.CONSOLE_SAMPLE_CSV },
        { label: '插入月度样例（走势/异常扫描）', csv: window.CONSOLE_SAMPLE_MONTHLY_CSV },
      ],
    },
  },
  insight_filter_rows: {
    filters: { widget: 'conditions' },
  },
};

/** 分析动线：从导入到产出的推荐顺序 */
window.CONSOLE_WORKFLOW = [
  { label: '导入', method: 'insight_import_table' },
  { label: '扫异常', method: 'insight_scan_anomalies' },
  { label: '画像', method: 'insight_get_column_profile' },
  { label: '聚合', method: 'insight_get_group_aggregate' },
  { label: '交叉', method: 'insight_get_cross_tab' },
  { label: '走势', method: 'insight_get_group_trend' },
  { label: '筛选', method: 'insight_filter_rows' },
  { label: '导出', method: 'insight_export_table' },
  { label: '概要', method: 'insight_summarize_dataset' },
  /* 末位是"重启之后回来"的入口：列本机已有数据集、直接采用一份接着分析。
   * 它放在最后而不是最前，是因为**下标 0 被当作数据入口**（「载入示例」走
   * CONSOLE_WORKFLOW[0] 并期望拿到导入形状的结果）；位置不改判据，
   * 动线渲染只按数组顺序画。 */
  { label: '找回数据', method: 'insight_list_datasets' },
];

/**
 * 「采用为当前数据集」的**声明**（消费方是 adopt.js 的判据 + app.js 的一列按钮）：
 *   · key：结果每行里作为数据集编号的键
 *   · requireKeys：采用后要立刻可用所必须一起给的键（列结构 → 条件构建器才认得出列名）
 *   · label / headLabel：行内按钮文案与列头文案
 * 为什么写成声明而不是在 app.js 里认能力名（C-016）：换一条给出同样形状的清单，
 * 前端一行不用改；不想启用这个动作，把这份声明删掉即可（"没声明就没有这个功能"）。
 */
window.CONSOLE_ADOPT = {
  key: 'datasetId',
  requireKeys: ['columnList'],
  label: '用它',
  headLabel: '动作',
};

/**
 * 行回查的**声明**：结果里出现「原始行号指针」（一组数据行号）时，用哪条能力把那些行取回来。
 *
 * 为什么写成声明而不是在 app.js 里写死方法名（C-016）：回查是**通用动作**——
 * 今天由宿主的一条能力提供，明天可以换成插件提供的行回查能力，换的只是这份声明，
 * 前端逻辑一行不动。字段含义：
 *   · method：提供「按偏移取原始行」的能力名
 *   · recordsField / rowField / cellsField：返回里「记录数组 / 原始行号 / 单元格数组」的字段名
 *   · noteField：后端自己对行号口径的说明文字字段（有就原样显示，不转述）
 *   · offsetParam / limitParam：请求参数名
 *   · maxSpan：一次回查最多覆盖多宽的行号跨度；超出只取前段并**在界面上说清楚**
 * 单页上限不在这里写：服务端会夹，前端按响应里实际返回的条数前进，才不会跳行或死循环。
 */
window.CONSOLE_ROW_LOOKUP = {
  method: 'insight_list_rows',
  recordsField: 'items',
  rowField: 'row',
  cellsField: 'cells',
  noteField: 'rowNumberNote',
  offsetParam: 'offset',
  limitParam: 'limit',
  maxSpan: 400,
};

/**
 * 「删除数据集」这一类动作的**声明**（消费方是 adopt.js 的判据 + app.js 的失效与告警）。
 *
 * 为什么写成声明（C-016/C-018）：删除成功的标志、被删编号在结果里的键名、界面上该说哪句
 * 话，都是**口径**而不是排版。app.js 只认形状，不写死任何 method 名——宿主今天提供的
 * `insight_delete_dataset` 可以换成插件提供的同类删除能力，只要它交出同样的形状。
 *   · flag / idKey：判据用的两个键名（结果里 flag 为布尔 true 且 idKey 是非空字符串，才算"删掉了某份"）
 *   · note：删除成功后 toast 里追那句口径（不可逆与恢复前提，与后端 note 同源但更短）
 *   · dangerNote：能力声明了 `confirmRequired` 时，表单顶部先说清"这条会不可逆改动、
 *     不勾确认就什么都不动"——危险操作不能等用户按下执行才知道自己面对的是什么
 * 「没声明就没有这个功能」在这里同样成立：删掉这份声明，删除后界面就不该有失效动作。
 */
window.CONSOLE_REMOVE = {
  flag: 'deleted',
  idKey: 'datasetId',
  note: '不可逆：重新导入同一份表格才会回到同一编号',
  dangerNote: '这是危险操作：必须勾上 confirm（布尔 true）才会执行，不勾就什么都不改动。',
};

/**
 * 图表层的**声明**（消费方是 chart.js）：能不能画、画成什么由**结果形状**判断，
 * 这里只交阈值与偏好——和行回查一样，「没声明就没有这个功能」（C-014 的降级纪律）。
 *   · minRows / maxRows：少于两行没有比较可言；多于 maxRows 只画前若干并**在图上说明**
 *     （截断只发生在图上，不发生在数上——数永远全量留在「表格」视图里）。
 *   · maxSeries / maxColumns / maxXLabels：折线最多几条、热力格最多几列、横轴最多几个刻度。
 *   · maxCharts：一份结果里最多画几张，避免把结果面板变成画廊。
 *   · truncateLabel：中文标签在窄面板里的截断长度（图上的字是提示，不是数据）。
 *   · dateLike / dateLikeMinRatio：透视时「另一轴像不像日期」——像就画折线（有时间秩序才谈趋势），
 *     不像就画热力格（把无序类别连成折线是编造趋势）。
 * 颜色不在这里：唯一色源是 app.css 的 :root token（D5-T-008 之后这条是硬规矩，C-017）。
 */
window.CONSOLE_CHART = {
  minRows: 2,
  maxRows: 40,
  maxSeries: 6,
  maxColumns: 10,
  maxXLabels: 8,
  maxCharts: 2,
  truncateLabel: 9,
  dateLike: '^(\\d{4}[-/年.]\\d{1,2}([-/月.]\\d{1,2}日?)?|\\d{1,2}/\\d{1,2}/\\d{4})\\s*$',
  dateLikeMinRatio: 0.8,
};

/** 参数名 → 列角色的映射（用于从已导入数据集里自动选列，别让用户手打列名） */
window.CONSOLE_COLUMN_ROLES = {
  datasetId: 'dataset',
  dimension: 'text',
  secondDimension: 'text',
  column: 'any',
  dateColumn: 'any',
  metric: 'number',
};

/** 参数镜像：高危确认字段自动带上目标字段的当前值，仍可由用户核对和修改。 */
window.CONSOLE_PARAM_MIRRORS = {
  confirmId: 'datasetId',
};

/**
 * 参数名 → 后端错误里可能出现的中文别名。
 * 后端错误说人话（「指标列 "门店" 被识别为文本列」），而界面参数名是英文（metric）——
 * 没有这张表就不知道该高亮哪个输入框；靠"错误里出现了输入框的值"来猜又会猜错
 * （dimension 与 metric 都填了"门店"时会高亮错的那个）。
 */
window.CONSOLE_PARAM_ALIASES = {
  datasetId: ['数据集', '数据集编号'],
  dimension: ['维度列', '维度'],
  secondDimension: ['第二维度列', '第二维度'],
  column: ['列名', '该列'],
  dateColumn: ['日期列', '日期'],
  metric: ['指标列', '指标', '度量列'],
};

/**
 * 顶栏**状态条**的声明（消费方是 status.js 的判据 + app.js 的胶囊渲染）。
 *
 * 为什么要把文案放这里（C-018）：状态条上每一句话都是一个口径——「仅内存模式」到底
 * 指什么、坏了几份文件算不算紧急、什么时候该提醒"快满了"，这些都是**规则**而不是
 * 排版，必须能在不起浏览器的闸门里被求值。判据留在 status.js，措辞与阈值留在这里。
 *   · texts：各判据的文案模板，`{n}` / `{max}` / `{detail}` 由判据代入实况数字
 *     （呈现层不许自己算数，也不许把 undefined 拼进句子）。
 *   · levels：判据种类 → 胶囊级别（级别决定配色，色源仍是 app.css 的 :root token，C-017）。
 *   · nearMaxGap：剩余名额 ≤ 这个数才提示满员——每次都唠叨会把人训练成无视状态条。
 *   · datasetPrefix / datasetUnit：当前数据集胶囊的前缀与「行×列」口径文案。
 *   · knowledge*（批 M-5）：知识包实况那四条——拒收 / 没有可用包 / 用户目录有份数 / 未上报。
 *     计数来自 /health 的 knowledge 块（只有份数，没有正文），判据不自己数文件。
 * 「没声明就没有这个功能」在这里同样成立：删掉某条 text，对应胶囊就不该出现
 * （闸门断言：文案缺失时不渲染半成品句子）。
 */
window.CONSOLE_STATUS = {
  nearMaxGap: 2,
  levels: {
    unknown: 'muted', persistOff: 'warn', unreadable: 'danger', writeError: 'danger', nearMax: 'warn', ok: 'info',
    knowledgeUnknown: 'muted', knowledgeRejected: 'warn', knowledgeMissing: 'warn', knowledgeExtra: 'info',
    modelVerifyFailed: 'warn', modelVerifyUnverified: 'info', modelRoleNoConsumer: 'info',
  },
  texts: {
    unknown: '存储状态未知：服务没有交出实况（界面按"可能有数据在丢"对待）',
    persistOff: '仅内存模式：数据集不落盘，重启即丢（DATAINSIGHT_PERSIST=0）',
    unreadable: '{n} 份数据集读不出：文件在但解析失败，重新导入同一份表格可回到同一编号',
    writeError: '最近一次落盘失败：本进程仍可用，但重启取不回（{detail}）',
    nearMax: '数据集已用 {n}/{max}：超出上限后最久未用的会被自动淘汰',
    ok: '本机 {n} 份数据集，落盘正常',
    knowledgeUnknown: '知识包实况未上报：这份服务没有交出 knowledge 块（界面不猜它有几份）',
    knowledgeRejected: '{n} 份领域知识包被拒收：形状不合的包进不了提示词，逐份原因在 /health 的 knowledge.rejected',
    knowledgeMissing: '本机没有可用的领域知识包：报告不会带任何行业口径（这份安装没带包，不是包坏了）',
    knowledgeExtra: '用户目录 {n} 份知识包在场：同 id 的那一份会顶替出厂口径',
    /* 模型角色与接入自证（批 M-6 第四段）。三句话各自只说一件事：
     * 「没过」是一枚模型的结论，「没能验」是这一轮自证自己的状态，两者不许并成一条"模型异常"
     * （C-040）；第三句说的是"配了有没有人用"——那是用户能自己处置的事。 */
    modelVerifyFailed: '接入自证：{n} 个候选没过——逐候选的落选原因看设置页「自证接入」的回执（这是这一枚模型的结论，不等于服务商坏了）',
    modelVerifyUnverified: '接入自证：{n} 个候选没能验（这一轮没有可试调用的通道）——"没能验"不是"没过"，别按服务商故障去查',
    modelRoleNoConsumer: '{n} 档模型配好了但还没有调用点：接上消费者之前这一格不算生效（哪一档缺什么，看设置页「模型通道」的自证回执）',
  },
  datasetPrefix: '数据集',
  datasetUnit: '{rows} 行 × {cols} 列',
};

/**
 * 窄屏「单栏切换」的**声明**（消费方是 panes.js 的判据 + app.js 的切换条与显隐）。
 *
 * 为什么写成声明而不是在 app.js 里写死三个面板名：手机档该给用户看哪几块、
 * 叫什么、选完能力/拿到结果后自动跳到哪一块，全是**口径**而不是排版。
 * 面板本体（`<aside class="panel panel--catalog">` 那一层）不动，这里只说
 * "窄屏同一时刻看哪一块"。字段含义：
 *   · ids：参与切换的面板，取值必须能在 DOM 里对上 `panel--<id>` 这个类名
 *     （排版与清单的唯一连接点；对不上的面板不参与切换，一直显示）
 *   · default：首屏在屏的那块
 *   · labels：每块按钮上的字（中文两字，窄屏里放不下第三个字）
 *   · follow：自动跟随——`select`（选中一条能力）跳到填参、`result`（拿到结果）跳到结果；
 *     想让某一档不跟随，把那个键删掉即可（判据给 null，界面就不动视线）
 * 「没声明就没有这个功能」在这里最实在：删掉这份声明，切换条整个不出现，
 * 界面回到"三块面板竖着堆在工作区里"的现状——降级路径是现状，不是空白页。
 * 断点像素不在这里（也不该在）：那一数字只有 app.css 说得准，判据问的是"现在渲染成几列"。
 */
window.CONSOLE_PANES = {
  ids: ['catalog', 'form', 'result'],
  default: 'catalog',
  labels: { catalog: '目录', form: '填参', result: '结果' },
  follow: { select: 'form', result: 'result' },
};
