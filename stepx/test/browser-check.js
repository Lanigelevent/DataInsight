/* =============================================================================
 * 控制台**界面行为**验收（一条命令，真实浏览器，多个场景）
 *   node stepx/test/browser-check.js                    # 跑全部场景
 *   node stepx/test/browser-check.js narrow-switch      # 只跑 id 匹配的
 *   node stepx/test/browser-check.js --list             # 列场景不跑
 *   SHOT=1 node stepx/test/browser-check.js             # 顺带存截图到系统临时目录
 *
 * 它补的是哪一块空：闸门（console-check / simulate-app）把判据当纯函数求值，几何量测
 * （geometry-probe）只看矩形——两者都不碰"用户点了一下之后屏幕到底变成什么样"。
 * 本文件把真实浏览器里的**行为**钉下来，且场景全部来自**真实踩过的坑**（D5-T-021 等），
 * 不是凭空发明的用例。
 *
 * 三条纪律在这儿落地：
 *   · C-021 只测自己起的进程：ensureServer + pid 核对（在 browser-driver 里）；
 *   · C-020 只写临时目录：tmp-store 在驱动第一行就 require，探针回传也落在那份目录；
 *   · C-023 尺子在被测对象之外：**页面只做事、只回传原始观察值**，
 *     期望全部写在本文件里；"取不到"一律判红，不当成"没问题"；没有可用浏览器 ⇒ 红，不跳过。
 *
 * 为什么场景声明成数据（selectors / steps / expect）而不是写成一串 if：
 * 第 15 类闸门锚点要能静态认出"每个场景都有视口 + 步骤 + 断言"，
 * 数据形状是唯一能被样式层钉住的形状；而真正的**判读**留在下面的 check() 里（判据与渲染分开）。
 * =============================================================================
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const driver = require('./browser-driver');
const RULER = require('./contrast-ruler');

const PROBE_FIXTURE = path.join(__dirname, 'fixtures', 'ui-probe.html');
const PROBE_SERVED_NAME = '__ui-probe.html';

/* ── 共享选择器清单（观察的名字 → CSS 选择器）──────────────────────────────
 * 只声明"看哪里"，不声明"该看到什么"。个别场景再往里补自己的。 */
const S = {
  bar: '#paneSwitch',
  barButtons: '#paneSwitch .pane',
  btnCatalog: '#paneSwitch [data-pane="catalog"]',
  btnForm: '#paneSwitch [data-pane="form"]',
  btnResult: '#paneSwitch [data-pane="result"]',
  capList: '#capList',
  capItems: '#capList .cap',
  capEmpty: '#capEmpty',
  search: '#searchInput',
  execForm: '#execForm',
  csv: '#p-csv',
  csvError: '[data-param="csv"] .param__error',
  datasetId: '#p-datasetId',
  confirm: '#p-confirm',
  danger: '.param__danger',
  btnExec: '#btnExec',
  execStatus: '#execStatus',
  chip: '#stateDataset',
  chipId: '#stateDatasetId',
  /* 状态条那三族胶囊的**容器**（批 M-5 / M-6 第四段的话术都落在这里）。
   * 单元素观察取的是"容器自己在不在屏"，整列文本另走序列——两者缺一都不算"真看得到"：
   * 只有文本没有容器 = 可能被 display:none 藏着；只有容器没有文本 = 空盒子也算"在屏"。 */
  storeBox: '#stateStore',
  resultBox: '#resultBox',
  jsonView: '#jsonView',
  tableMeta: '#viewTable .tablemeta',
  tabTable: '#tabTable',
  tabJson: '#tabJson',
  tabChart: '#tabChart',
  viewTable: '#viewTable',
  viewJson: '#viewJson',
  tablePager: '#viewTable .tablepager',
  tablePageStatus: '#viewTable .tablepager__status',
  tablePrev: '#viewTable .tablepager button:first-child',
  tableNext: '#viewTable .tablepager button:last-child',
  formMethod: '#formMethod',
  errorBox: '#errorBox',
  errorMsg: '#errorMsg',
  workflow: '#workflowSteps',
  toast: '#toast',
};

/* ── 共享**序列**观察（名字 → 选择器 或 {sel, attr}）──────────────────────
 * 与 S 的分工：S 取"一个元素的面板"（矩形/属性/前 12 条摘要），序列取"整列按 DOM 顺序的全量"。
 * 排序这类判据只能拿整列来量——看第一条与看前十条都判不出"整列是不是按数值序"，
 * 而"空值在哪儿"更是只有整列才答得了。页面仍然只抄不判（C-023）。 */
const SQ = {
  tableHeads: '#viewTable thead th .thsort__name',
  tableSorts: { sel: '#viewTable thead th', attr: 'aria-sort' },
  tableFirstCells: '#viewTable tbody tr td:first-child .cell',
  tableRowCount: '#viewTable tbody tr',
};

/* ── 场景的**注入配方**（批 V）：场景数据里只写一个键，不写路径 ─────────────────
 * 为什么不把 env 直接写进 CASES：路径是设备相关的，而场景是**数据**——它要能被
 * console-check 用外部尺子就地求值（C-023），把 mkdtemp 的结果塞进声明里，同一份场景
 * 在两台机器上就长得不一样了。
 * 为什么非有不可：批 M-5 与批 M-6 第四段交出的那三句状态条话术，到本批为止只在纯函数层
 * 被验过（console-check 直接调 status.js），**屏上到底画没画出来没人采过**——这正是
 * "引擎交出一份没人读的读数，等于没交"（D5-T-210）剩下的最后一寸。
 *
 * 配方刻意做成"一次注入、三族各喂各的"，而且**留一路故意的沉默**：
 * · 用户知识目录放两份——一份合规则（`extra=1`）、一份带白名单外的键（`rejected=1`）；
 * · 看图档配上模型名 ⇒ `modelRoles` 交出 `resolved:true / hasConsumer:false`；
 * · 主档**不配** ⇒ `modelBackend.mode=off`，且**不跑自证** ⇒ `modelVerify` 仍是 `null`
 *   ⇒ 那颗「接入自证」胶囊必须不出现（"还没问过"与"问过并且全没过"要长得不一样，C-040）。 */
const ENV_PLANTS = {
  knowledgeAndVision: () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-bcheck-kn-'));
    /* 数据目录必须**自己另起一份**，不能跟着 tmp-store 那份走：`tmp-store` 第 16 行把
     * `DATAINSIGHT_DATA_DIR` 设成**每进程一份**，同一次 browser-check 里所有服务因此共用它，
     * 前面的场景导入的数据集会累积到我这一屏上（实测全量跑到这里时是「本机 13 份数据集」，
     * 而单独跑我的探针那份隔离进程里是 0 份）。金标里那句「本机 0 份数据集」如果按后者写，
     * 就是把"我以为的夹具取值"当成了期望常量——**D5-T-186 同一族**，只是这次栽在环境而不是常量上。
     * 合并顺序在 harness-server 那边已经保证 opts.env 覆盖 process.env，所以这里覆盖得动，
     * 而 `STEPX_PORT` 仍在它之后作权威（C-021 的"只测自己起的进程"不受影响）。 */
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-bcheck-ds-'));
    /* 合规则那份：id 必须等于文件名 stem，键只许白名单那五个（装载器逐条点名拒收，
     * 我造的样例要是自己被别的原因拒了，取证就证错了东西——所以逐条对着规则写）。 */
    fs.writeFileSync(path.join(dir, 'bcheck-valid.md'), [
      '---',
      'id: bcheck-valid',
      'title: 合规则的那一份（只为证明"收下了"这件事也可见）',
      'industry: retail',
      'keywords: [验收, 样例]',
      '---',
      '- 这份包的全部作用是被收进 extra 计数，让"用户目录有份数"那句话有真实根据。',
      '',
    ].join('\n'), 'utf8');
    /* 不合规则那份：`author` 不在白名单里 ⇒ rejected=1，原因由装载器自己说。 */
    fs.writeFileSync(path.join(dir, 'bcheck-bad.md'), [
      '---',
      'id: bcheck-bad',
      'title: 形状不合的那一份',
      'author: 这个键不在白名单里',
      '---',
      '- 正文写什么都不影响被拒的原因，拒收发生在头部。',
      '',
    ].join('\n'), 'utf8');
    return {
      env: {
        DATAINSIGHT_KNOWLEDGE_DIR: dir,
        /* 自带一份空数据目录：让"本机 0 份数据集"这句金标在套件里也成立（见上面那段）。 */
        DATAINSIGHT_DATA_DIR: dataDir,
        /* 看图档配上模型名 ⇒ modelRoles 交出 resolved:true / hasConsumer:false。
         * 这个值永远不会被调用（主档没配 ⇒ 没有模型通道，且本验收全程只打回环）；
         * 它存在的唯一目的，是让"配了但没人用"那一格有真实根据。 */
        STEPX_MODEL_VISION: 'bcheck-vision-probe',
      },
      dirs: [dir, dataDir],
    };
  },
};

/* ── 场景 ─────────────────────────────────────────────────────────────────
 * viewport 不写像素断点，只写"这一档要看的行为"；宽窄由页面里渲染出来的网格轨道数决定，
 * Node 侧用 tracks() 数它（C-025：宽度口径只活在样式层）。 */
const CASES = [
  {
    id: 'narrow-switch',
    title: '单栏档：点哪个按钮就看到哪一块',
    viewport: '760x700',
    selectors: {},
    steps: [
      { do: 'snap', as: '首屏' },
      { do: 'clickText', list: '#paneSwitch .pane', text: '填参' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: '点填参' },
      { do: 'clickText', list: '#paneSwitch .pane', text: '结果' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: '点结果' },
      { do: 'clickText', list: '#paneSwitch .pane', text: '目录' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: '点目录' },
    ],
    expect: [
      { frame: '首屏', field: 'cols', op: '==' , value: 1, why: '这一档应当渲染成单列（切换条成立的前提）' },
      /* 首屏落在「填参」而不是声明的 default：init() 会自动选中动线第一步（导入能力），
       * 而跟随表把 select 指到 form——这是设计好的落点（手机上一进来就是能粘贴数据的那一格），
       * 但它是**界面替人做的决定**，所以要钉住：变了方向就得红。 */
      { frame: '首屏', field: 'shownPanes', op: 'deep==', value: ['form'], why: '首屏有且只有一块在屏，且是自动选中导入能力后的那一块' },
      { frame: '首屏', field: 'bar', key: 'hid', op: '==', value: false, why: '单栏档切换条必须在屏' },
      { frame: '首屏', field: 'barButtons', key: 'count', op: '==', value: 3, why: '三个栏位三个按钮，一个不多一个不少' },
      { frame: '首屏', field: 'btnForm', key: 'aria-pressed', op: '==', value: 'true', why: '在屏那一块的按钮要报 pressed=true' },
      { frame: '点填参', field: 'shownPanes', op: 'deep==', value: ['form'], why: '点了「填参」就得看到填参' },
      { frame: '点填参', field: 'btnForm', key: 'aria-pressed', op: '==', value: 'true', why: '按下去的那个才是 pressed' },
      { frame: '点填参', field: 'btnCatalog', key: 'aria-pressed', op: '==', value: 'false', why: '没在屏的不能报 pressed=true' },
      { frame: '点结果', field: 'shownPanes', op: 'deep==', value: ['result'], why: '点了「结果」就得看到结果' },
      { frame: '点结果', field: 'btnResult', key: 'aria-pressed', op: '==', value: 'true', why: 'pressed 跟着走，不是停在第一个' },
      { frame: '点目录', field: 'shownPanes', op: 'deep==', value: ['catalog'], why: '回到目录' },
      { frame: '点目录', field: 'btnCatalog', key: 'aria-pressed', op: '==', value: 'true', why: '环形点回来，pressed 也回来' },
    ],
  },
  {
    id: 'narrow-follow',
    title: '单栏档：界面替人跳到该看的那一块（只跟不抢焦点）',
    viewport: '760x700',
    selectors: {},
    steps: [
      { do: 'snap', as: '首屏' },
      { do: 'click', sel: '#btnLoadSample' },
      { do: 'until', sel: '#stateDataset', state: 'shown', ms: 8000 },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '载入示例后' },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#resultBox', state: 'shown', ms: 8000 },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '按下执行后' },
    ],
    expect: [
      { frame: '载入示例后', field: 'shownPanes', op: 'deep==', value: ['form'], why: '刚选中的是导入能力 ⇒ 跟人回到填参，而不是把人带去结果' },
      { frame: '按下执行后', field: 'shownPanes', op: 'deep==', value: ['result'], why: '拿到结果就该看到结果' },
      { frame: '按下执行后', field: 'resultBox', key: 'hid', op: '==', value: false, why: '跟随不是空跳：结果框必须真的在屏上' },
      { frame: '按下执行后', field: 'chip', key: 'hid', op: '==', value: false, why: '导入成功后顶栏要认下这份数据' },
    ],
  },
  {
    id: 'narrow-keyboard',
    title: '单栏档：方向键换栏（键盘用户不必绕一圈回车）',
    viewport: '760x700',
    selectors: {},
    steps: [
      { do: 'clickText', list: '#paneSwitch .pane', text: '目录' },
      { do: 'wait', ms: 150 },
      { do: 'snap', as: '起点' },
      { do: 'press', sel: '#paneSwitch', key: 'ArrowRight' },
      { do: 'wait', ms: 150 },
      { do: 'snap', as: '右一' },
      { do: 'press', sel: '#paneSwitch', key: 'ArrowRight' },
      { do: 'wait', ms: 150 },
      { do: 'snap', as: '右二' },
      { do: 'press', sel: '#paneSwitch', key: 'ArrowLeft' },
      { do: 'wait', ms: 150 },
      { do: 'snap', as: '左回' },
      { do: 'press', sel: '#paneSwitch', key: 'ArrowRight' },
      { do: 'wait', ms: 150 },
      { do: 'snap', as: '环形' },
    ],
    expect: [
      { frame: '起点', field: 'shownPanes', op: 'deep==', value: ['catalog'], why: '起点钉死，否则后面四帧的期望没有参照' },
      { frame: '右一', field: 'shownPanes', op: 'deep==', value: ['form'], why: 'ArrowRight 前进一格' },
      { frame: '右二', field: 'shownPanes', op: 'deep==', value: ['result'], why: '再进一格' },
      { frame: '左回', field: 'shownPanes', op: 'deep==', value: ['form'], why: 'ArrowLeft 后退一格，不是直接回默认' },
      { frame: '环形', field: 'shownPanes', op: 'deep==', value: ['result'], why: '环形前进：最后一档之后仍是第一档' },
    ],
  },
  {
    id: 'wide-no-switcher',
    title: '宽屏：切换条不出现，三块同时在屏',
    viewport: '1100x700',
    selectors: {},
    steps: [{ do: 'snap', as: '宽屏首屏' }],
    expect: [
      { frame: '宽屏首屏', field: 'cols', op: '>', value: 1, why: '这一档是多列（单栏功能的前提不成立）' },
      { frame: '宽屏首屏', field: 'bar', key: 'hid', op: '==', value: true, why: '宽屏不该冒出切换条' },
      { frame: '宽屏首屏', field: 'shownPanes', op: 'deep==', value: ['catalog', 'form', 'result'], why: '三块都在屏，谁也没被藏起来' },
    ],
  },
  {
    id: 'delete-clears-chip',
    title: '删掉当前数据集后，顶栏不留已删编号（D5-T-021）',
    viewport: '1100x700',
    selectors: {},
    steps: [
      { do: 'click', sel: '#btnLoadSample' },
      { do: 'until', sel: '#stateDataset', state: 'shown', ms: 8000 },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '载入示例' },
      { do: 'clickName', list: '#capList .cap', name: 'insight_delete_dataset' },
      { do: 'wait', ms: 250 },
      { do: 'snap', as: '选中删除能力' },
      { do: 'fillFrom', sel: '#p-datasetId', src: '#stateDatasetId' },
      { do: 'check', sel: '#p-confirm' },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#resultBox', state: 'shown', ms: 8000 },
      { do: 'wait', ms: 500 },
      { do: 'snap', as: '删除之后' },
    ],
    expect: [
      { frame: '载入示例', field: 'chip', key: 'hid', op: '==', value: false, why: '前置状态：顶栏认下了这份数据' },
      { frame: '载入示例', field: 'chipId', op: 'nonempty', why: '前置状态：编号写进了顶栏' },
      { frame: '选中删除能力', field: 'danger', key: 'count', op: '>', value: 0, why: '危险操作要在按下执行之前就说清（声明驱动）' },
      { frame: '删除之后', field: 'resultBox', key: 'hid', op: '==', value: false, why: '删除确实执行完了（结果框在屏）' },
      { frame: '删除之后', field: 'chip', key: 'hid', op: '==', value: true, why: '胶囊必须收起' },
      { frame: '删除之后', field: 'chipId', key: 'text', op: 'empty', why: '收起还不够：陈旧文本要一起抹掉，读屏也念不到已删编号' },
      { frame: '删除之后', field: 'confirm', key: 'checked', op: '==', value: false, why: '确认框回到未勾——危险动作重新上膛' },
      { frame: '删除之后', field: 'danger', key: 'count', op: '>', value: 0, why: '重建表单后那句危险提示还得在（不能把话弄丢）' },
      { frame: '删除之后', field: 'jsonView', op: 'contains', value: '"deleted": true', why: '结果里要如实写着删了' },
    ],
  },
  {
    id: 'empty-results-visible',
    title: '搜不到能力时把话说出来，不留一片空白',
    viewport: '1100x700',
    selectors: {},
    steps: [
      { do: 'snap', as: '默认目录' },
      { do: 'fill', sel: '#searchInput', value: 'zzz不可能存在的检索词zzz' },
      { do: 'until', sel: '#capEmpty', state: 'shown', ms: 8000 },
      { do: 'wait', ms: 250 },
      { do: 'snap', as: '搜无结果' },
    ],
    expect: [
      { frame: '默认目录', field: 'capItems', key: 'count', op: '>', value: 0, why: '对照帧：条目本来就渲染得出来，"后来没有"才是真的空' },
      { frame: '默认目录', field: 'capEmpty', key: 'hid', op: '==', value: true, why: '有结果时不显示空态提示' },
      { frame: '搜无结果', field: 'capItems', key: 'count', op: '==', value: 0, why: '真的筛没了（对照帧已证明容器会画条目）' },
      { frame: '搜无结果', field: 'capEmpty', key: 'hid', op: '==', value: false, why: '空态必须可见（C-014：降级要看得见）' },
      { frame: '搜无结果', field: 'capEmpty', op: 'nonempty', why: '空态得有文字，不能只留一个空盒子' },
    ],
  },
  {
    id: 'missing-required-visible',
    title: '必填没填：就地指出是哪一项，不把用户晾在执行键上',
    viewport: '1100x700',
    selectors: {},
    steps: [
      { do: 'click', sel: '#btnForgetDataset' },
      { do: 'wait', ms: 200 },
      { do: 'click', sel: '#btnLoadSample' },
      { do: 'until', sel: '#stateDataset', state: 'shown', ms: 8000 },
      { do: 'wait', ms: 300 },
      { do: 'fill', sel: '#p-csv', value: '' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: '清空必填' },
      { do: 'click', sel: '#btnExec' },
      { do: 'wait', ms: 600 },
      { do: 'snap', as: '按下执行' },
    ],
    expect: [
      { frame: '按下执行', field: 'csvError', key: 'hid', op: '==', value: false, why: '必填提示必须显形，而不是只把执行键变灰' },
      { frame: '按下执行', field: 'csvError', op: 'nonempty', why: '提示要有内容' },
      { frame: '按下执行', field: 'execStatus', op: 'contains', value: '必填', why: '状态条同步说出为什么没跑' },
      { frame: '按下执行', field: 'errorBox', key: 'hid', op: '==', value: true, why: '这是界面拦下的，不该伪装成服务端调用失败' },
    ],
  },
  {
    id: 'failure-visible',
    title: '调用失败要看得见：错误框有非空原因，不吞字',
    viewport: '1100x700',
    selectors: {},
    steps: [
      { do: 'clickName', list: '#capList .cap', name: 'insight_delete_dataset' },
      { do: 'wait', ms: 250 },
      { do: 'fill', sel: '#p-datasetId', value: 'ds_000000000000' },
      { do: 'check', sel: '#p-confirm' },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#errorMsg', state: 'text', has: '数据集不存在', ms: 8000 },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '失败之后' },
    ],
    expect: [
      { frame: '失败之后', field: 'errorBox', key: 'hid', op: '==', value: false, why: '失败必须显形（C-014）' },
      { frame: '失败之后', field: 'errorMsg', op: 'nonempty', why: '要给出真实原因，不能只说"失败"' },
      { frame: '失败之后', field: 'errorMsg', op: 'contains', value: 'ds_000000000000', why: '原因里要带上是哪个编号出的错，用户才知道改哪' },
      { frame: '失败之后', field: 'resultBox', key: 'hid', op: '==', value: true, why: '没有结果就不许留着上一轮的结果框' },
      { frame: '失败之后', field: 'execStatus', op: 'contains', value: '失败', why: '状态条与错误框口径一致' },
    ],
  },
  {
    /* D7-T-OPT-10 的实测层：把"渲染出来的这行字压在哪个底上"钉住。
     * 这一场景值 4 帧 × 2 条断言 + 3 条对照，全是为了同一件事：
     * 上下文行用 --gray-400 压白底（实测 2.86:1）在六道闸门全绿的状态下活了整整一轮，
     * 因为静态盘点看不见"这块墨最终落在哪块底上"（那由继承决定），
     * 而继承下来的墨色只有在真浏览器里量出来的才是用户真正读到的那一份。
     *
     * 两层的分工是**负向对照跑出来的**，不是我设计的：把两处缺陷都写回 app.css 再跑这一场景，
     * 上下文行那条立刻红（点名两组、共 105 处字，2.86:1）；热力第 4 档那条**不红**——
     * 月度样例的销售额在 76 与 148 之间是空的，24 个格子填不出第 4 档，那一档只有静态层
     * （第 16 类按 11px 逐档判读 + 变异②复现 4.30）守得住。一把尺子不量两种形状（C-023）。 */
    id: 'text-contrast-aa',
    title: '真实渲染的每一处文字都过 AA（含静态定不了底的继承墨）',
    viewport: '1100x700',
    /* 这一场景走到热力格要 29 步、三次等服务端回来：默认 45s 的虚拟时间预算会在
     * 最后两帧之前把浏览器收掉，那时"帧没回来"会被读成缺陷而不是"没跑到"。 */
    budget: 120000,
    selectors: {
      ctxRows: '#evidencePanel tr.row--context',
      evdRows: '#evidencePanel tr.row--evidence',
      heatCells: '#viewChart .chart__cell',
    },
    steps: [
      { do: 'snap', as: '首屏' },
      { do: 'clickText', list: '.param__tools .btn', text: '插入月度样例' },
      { do: 'wait', ms: 200 },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#stateDataset', state: 'shown', ms: 12000 },
      { do: 'wait', ms: 300 },
      { do: 'clickName', list: '#capList .cap', name: 'insight_scan_anomalies' },
      { do: 'wait', ms: 250 },
      { do: 'fillFrom', sel: '#p-datasetId', src: '#stateDatasetId' },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#evidenceBox', state: 'shown', ms: 12000 },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '异常扫描结果' },
      { do: 'click', sel: '.evidence__btn' },
      { do: 'until', sel: '#evidencePanel', state: 'shown', ms: 12000 },
      { do: 'wait', ms: 500 },
      { do: 'snap', as: '证据回查表' },
      { do: 'clickName', list: '#capList .cap', name: 'insight_get_cross_tab' },
      { do: 'wait', ms: 250 },
      { do: 'fillFrom', sel: '#p-datasetId', src: '#stateDatasetId' },
      /* 谁是行、谁是列决定这张图是"热力格"还是"折线"：图表层看**列标签那一维**像不像日期。
       * 所以这里把日期维放进行（categoryField）、门店维放进列（seriesField），
       * 才拿得到本轮要验的那张格子图（反过来就成折线，白字压深底那一档根本不会出现）。 */
      { do: 'fill', sel: '#p-dimension', value: '月份' },
      { do: 'fill', sel: '#p-metric', value: '销售额' },
      { do: 'fill', sel: '#p-secondDimension', value: '门店' },
      { do: 'fill', sel: '#p-limit', value: '24' },
      { do: 'click', sel: '#btnExec' },
      /* 这里不能等 #resultBox：上一轮扫描已经把它点亮了，"已点亮"会被立刻读成"这一轮回来了"，
       * 于是后面点图形页时新结果还没渲染完（第一次实跑就是这么量到 0 个格子的）。
       * 等的是**这一轮独有的标记**：交叉表的 JSON 里会出现"行均"，异常扫描的结果里不会。 */
      { do: 'until', sel: '#jsonView', state: 'text', has: '行均', ms: 12000 },
      { do: 'wait', ms: 300 },
      { do: 'click', sel: '#tabChart' },
      { do: 'until', sel: '.chart__cell', state: 'shown', ms: 8000 },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '热力格' },
    ],
    expect: [
      { frame: '首屏', field: 'ink', op: 'examined>=', value: 40, why: '目录 + 填参 + 结果三块都在屏，一条没量到就是这一帧没走到' },
      { frame: '首屏', field: 'ink', op: 'fail-zero', why: '一进来看到的第一屏，不许有读不清的字' },
      { frame: '异常扫描结果', field: 'ink', op: 'examined>=', value: 40, why: '结论列表要真的渲染出字来（否则下一帧的"过线"是空话）' },
      { frame: '异常扫描结果', field: 'ink', op: 'fail-zero', why: '结论本身读不清，这份产品就没意义' },
      { frame: '证据回查表', field: 'ctxRows', key: 'count', op: '>', value: 0, why: '对照：本轮那个 2.86:1 的上下文行确实在屏上——不在屏就等于没验' },
      { frame: '证据回查表', field: 'evdRows', key: 'count', op: '>', value: 0, why: '对照：证据行也在（两类行同表不同底，只到一类不算走到那个状态）' },
      { frame: '证据回查表', field: 'ink', op: 'examined>=', value: 60, why: '一次回查铺的是整表几十行；少于 60 处说明表没铺开，判读只是走过场' },
      { frame: '证据回查表', field: 'ink', op: 'fail-zero', why: 'D7-T-OPT-10 起点：上下文行曾以 2.86:1 铺满这张表' },
      { frame: '热力格', field: 'heatCells', key: 'count', op: '>=', value: 6, why: '对照：格子确实画出来了——否则"这一帧墨色全过"可能只是因为压根没画格子（深档白字有没有被数据填到不作保证，那一档由静态侧守）' },
      { frame: '热力格', field: 'ink', op: 'examined>=', value: 15, why: '行列标签 + 格内数字至少十几处，一条没量到=图形视图没切过来' },
      { frame: '热力格', field: 'ink', op: 'fail-zero', why: '档位换白字那一步（4.30:1）就发生在这一帧' },
    ],
  },
  {
    /* D7-T-OPT-11 的实测层：这一场景整段是从"实测两列"那个缺陷长出来的。
     * 行类能力（insight_list_rows / insight_filter_rows）过去只回 `{row, cells:[…]}`，
     * 表格视图就画成两列——一行数据压成一格 JSON 文本，表头没有列名，点表头按字典序比。
     * 闸门第 17 类能验"摊平规则"与"比较器"，但**浏览器里真按一次表头看到什么顺序**
     * 只有真实渲染说了算：数值序 / 空值末尾 / 整行跟着走 / 第三态退回原样 / aria-sort 只落在
     * 被点那一列，五件事同时成立才算这条动线修好了。
     * 数据是这一场景自带的（不用月度样例）：三列六行、含一个空销售额与两个并列 800，
     * 就是为了同时量到"空值沉底"和"同值保持返回顺序"——少一个都有一条断言是空的。 */
    id: 'sort-by-header',
    title: '行类能力：摊成一行一列，点表头按数值序而不是字典序',
    viewport: '1100x700',
    budget: 90000,
    selectors: {},
    seqs: {
      heads: '#viewTable thead th .thsort__name',
      sales: '#viewTable tbody tr td:nth-child(4) .cell',
      store: '#viewTable tbody tr td:nth-child(2) .cell',
      sorts: { sel: '#viewTable thead th', attr: 'aria-sort' },
      /* JSON 视图整段取回（不截窗口）：判的是"原返回还在不在"，
       * 而 `"cells": [` 在 6 行结果的中间偏后，readOne 的 160 字窗口根本够不着。 */
      jsonRaw: '#jsonView',
    },
    steps: [
      { do: 'snap', as: '首屏' },
      /* 目录条目一律用 clickName（按名字开头）而不是 clickText（按包含）：
       * 条目文本是「方法名 + 描述」，而描述里会提到别的方法名（C-015 要求把前置条件说清），
       * find(includes) 取第一个命中——实测点「insight_import_table」选中了 insight_get_column_profile，
       * 因为后者按 rank→注册顺序排在前面，且它的描述里写着"需要先 insight_import_table 导入"（D5-T-030）。 */
      { do: 'clickName', list: '#capList .cap', name: 'insight_import_table' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: '选中导入' },
      { do: 'fill', sel: '#p-csv', value: '门店,月份,销售额\n甲店,1月,1200\n甲店,2月,15\n乙店,1月,\n乙店,2月,-200\n丙店,1月,800\n丙店,2月,800' },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#stateDataset', state: 'shown', ms: 12000 },
      { do: 'wait', ms: 300 },
      { do: 'clickName', list: '#capList .cap', name: 'insight_list_rows' },
      { do: 'wait', ms: 250 },
      { do: 'snap', as: '选中取行' },
      { do: 'fillFrom', sel: '#p-datasetId', src: '#stateDatasetId' },
      { do: 'click', sel: '#btnExec' },
      /* 不能等 #resultBox：导入那一步已经把它点亮了，"已点亮"会被读成"这一轮回来了"。
       * 等的是**这一轮独有的东西**：表格页签只在结果里真的有成表的对象数组时才点亮。 */
      { do: 'until', sel: '#tabTable', state: 'shown', ms: 12000 },
      { do: 'click', sel: '#tabTable' },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '摊平后的行表' },
      { do: 'clickText', list: '#viewTable thead .thsort', text: '销售额' },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '点一次（升序）' },
      { do: 'clickText', list: '#viewTable thead .thsort', text: '销售额' },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '点两次（降序）' },
      { do: 'clickText', list: '#viewTable thead .thsort', text: '销售额' },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '点三次（回到原样）' },
      { do: 'click', sel: '#tabJson' },
      { do: 'wait', ms: 250 },
      { do: 'snap', as: 'JSON 视图' },
    ],
    expect: [
      /* 先钉住"表单确实是我们要用的那条能力"——这一步错了，后面所有帧都在错误的页面上量。 */
      { frame: '选中导入', field: 'formMethod', key: 'text', op: '==', value: 'insight_import_table', why: '点目录条目选中的就是导入能力（按名字开头，不被别的描述里提到的名字抢走）' },
      { frame: '选中取行', field: 'formMethod', key: 'text', op: '==', value: 'insight_list_rows', why: '换成取行能力：表单跟着重建' },
      /* 摊平：列名来自能力声明，表头不再是 row|cells 两列 */
      { frame: '摊平后的行表', field: 'heads', op: 'seq==', value: ['row', '门店', '月份', '销售额'], why: 'cells 数组按 columnList 摊成真实列（缺陷现场就是这两列）' },
      { frame: '摊平后的行表', field: 'sales', key: 'count', op: '==', value: 6, why: '六行六格，一行不多一行不少（少于 6 就是没铺开）' },
      { frame: '摊平后的行表', field: 'sales', op: 'seq==', value: ['1200', '15', '', '-200', '800', '800'], why: '未排序时**沿用能力返回的顺序**，界面不偷偷重排' },
      { frame: '摊平后的行表', field: 'sorts', op: 'seq==', value: ['none', 'none', 'none', 'none'], why: '一列都没按时，四列表头都报 none' },
      { frame: '摊平后的行表', field: 'tableMeta', op: 'contains', value: '摊平', why: '列从哪来必须写在明面上（摊出来的列不许冒充能力给的列）' },
      { frame: '摊平后的行表', field: 'ink', op: 'examined>=', value: 30, why: '整张表 + 表头 + 目录都在屏，一条没量到就是这一帧没走到' },
      { frame: '摊平后的行表', field: 'ink', op: 'fail-zero', why: '新长出来的表头按钮与单元格也是用户要读的字' },
      /* 升序：数值序（文本序会把 1200 排在 15 前）、空值末尾、整行跟着走 */
      { frame: '点一次（升序）', field: 'sales', op: 'asc', why: '按数值比而不是按字典序——原始格子是文本，声明说它是数' },
      { frame: '点一次（升序）', field: 'sales', op: 'seq==', value: ['-200', '15', '800', '800', '1200', ''], why: '空值沉底 + 两个 800 保持返回顺序（稳定）' },
      { frame: '点一次（升序）', field: 'store', op: 'seq==', value: ['乙店', '甲店', '丙店', '丙店', '甲店', '乙店'], why: '整行跟着那一列走：空销售额那行（乙店1月）落到末尾，门店名仍写着乙店' },
      { frame: '点一次（升序）', field: 'sorts', op: 'seq==', value: ['none', 'none', 'none', 'ascending'], why: 'aria-sort 只落在被点那一列，其余三列仍是 none' },
      { frame: '点一次（升序）', field: 'tableMeta', op: 'contains', value: '升序', why: '说明行要说出当前按什么排（滚到一半也看得见）' },
      /* 降序 */
      { frame: '点两次（降序）', field: 'sales', op: 'desc', why: '反向同样是数值序' },
      { frame: '点两次（降序）', field: 'sales', op: 'seq==', value: ['1200', '800', '800', '15', '-200', ''], why: '降序时空值**仍然**在末尾（不是跟着翻到最前）' },
      { frame: '点两次（降序）', field: 'store', op: 'seq==', value: ['甲店', '丙店', '丙店', '甲店', '乙店', '乙店'], why: '降序下整行同样跟着走（空销售额那行仍在末尾，门店名不受它影响）' },
      { frame: '点两次（降序）', field: 'sorts', op: 'seq==', value: ['none', 'none', 'none', 'descending'], why: '方向换了，标记仍只在这一列' },
      /* 第三态：必须回到能力返回的顺序，而不是停在降序 */
      { frame: '点三次（回到原样）', field: 'sales', op: 'seq==', value: ['1200', '15', '', '-200', '800', '800'], why: '第三态回到返回顺序——停在降序会让人以为数据本来就这样' },
      { frame: '点三次（回到原样）', field: 'sorts', op: 'seq==', value: ['none', 'none', 'none', 'none'], why: '回到未排序时四列都报 none（属性与屏幕一致）' },
      { frame: '点三次（回到原样）', field: 'tableMeta', op: 'contains', value: '未排序', why: '说明行跟着回到"沿用返回顺序"的口径' },
      /* 摊平是读法，不是改写：JSON 视图仍要看到能力原样返回的 cells */
      { frame: 'JSON 视图', field: 'jsonRaw', op: 'has', value: '"cells": [', why: '表格摊平了，原返回一个字节都没动（cells 还在，键名还是能力给的那个）' },
      { frame: 'JSON 视图', field: 'jsonRaw', op: 'has', value: '"columnList"', why: '声明本身也在原返回里（读得到列名从哪来）' },
    ],
  },
  {
    id: 'tabs-keyboard',
    title: '结果页签：方向键 / Home / End 切换，焦点与 aria-selected 同步',
    viewport: '1100x700',
    budget: 60000,
    selectors: {},
    steps: [
      { do: 'snap', as: '首屏' },
      { do: 'click', sel: '#btnLoadSample' },
      { do: 'until', sel: '#stateDataset', state: 'shown', ms: 12000 },
      { do: 'wait', ms: 300 },
      { do: 'clickName', list: '#capList .cap', name: 'insight_list_rows' },
      { do: 'wait', ms: 250 },
      { do: 'fillFrom', sel: '#p-datasetId', src: '#stateDatasetId' },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#tabTable', state: 'shown', ms: 12000 },
      { do: 'click', sel: '#tabTable' },
      { do: 'wait', ms: 250 },
      { do: 'snap', as: '表格起点' },
      { do: 'press', sel: '#tabTable', key: 'ArrowRight' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: '右到 JSON' },
      { do: 'press', sel: '#tabJson', key: 'ArrowLeft' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: '左回表格' },
      { do: 'press', sel: '#tabTable', key: 'End' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: 'End 到 JSON' },
      { do: 'press', sel: '#tabJson', key: 'Home' },
      { do: 'wait', ms: 200 },
      { do: 'snap', as: 'Home 回表格' },
    ],
    expect: [
      { frame: '表格起点', field: 'tabTable', key: 'aria-selected', op: '==', value: 'true', why: '起点必须是表格页签' },
      { frame: '表格起点', field: 'tabTable', key: 'tabindex', op: '==', value: '0', why: '选中页签进入 Tab 顺序' },
      { frame: '表格起点', field: 'tabJson', key: 'tabindex', op: '==', value: '-1', why: '未选中页签退出 Tab 顺序' },
      { frame: '右到 JSON', field: 'tabJson', key: 'aria-selected', op: '==', value: 'true', why: 'ArrowRight 切到下一个可见页签' },
      { frame: '右到 JSON', field: 'viewJson', key: 'hid', op: '==', value: false, why: 'JSON 面板同步显示' },
      { frame: '右到 JSON', field: 'viewTable', key: 'hid', op: '==', value: true, why: '旧面板同步收起' },
      { frame: '左回表格', field: 'tabTable', key: 'aria-selected', op: '==', value: 'true', why: 'ArrowLeft 反向切换' },
      { frame: 'End 到 JSON', field: 'tabJson', key: 'aria-selected', op: '==', value: 'true', why: 'End 到最后一个可见页签' },
      { frame: 'Home 回表格', field: 'tabTable', key: 'aria-selected', op: '==', value: 'true', why: 'Home 回第一个可见页签' },
    ],
  },
  {
    id: 'table-pagination',
    title: '长表格：每页 50 行，翻页不丢原返回，排序回到第一页',
    viewport: '1100x700',
    budget: 90000,
    selectors: {},
    seqs: {
      pageRows: '#viewTable tbody tr',
      firstCells: '#viewTable tbody tr td:first-child .cell',
    },
    steps: [
      { do: 'snap', as: '首屏' },
      { do: 'clickName', list: '#capList .cap', name: 'insight_import_table' },
      { do: 'wait', ms: 200 },
      { do: 'fill', sel: '#p-csv', value: '序号,数值\n' + Array.from({ length: 60 }, (_, i) => `${i + 1},${i + 1}`).join('\n') },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#stateDataset', state: 'shown', ms: 12000 },
      { do: 'wait', ms: 300 },
      { do: 'clickName', list: '#capList .cap', name: 'insight_filter_rows' },
      { do: 'wait', ms: 250 },
      { do: 'fillFrom', sel: '#p-datasetId', src: '#stateDatasetId' },
      { do: 'fill', sel: '#p-limit', value: '200' },
      { do: 'click', sel: '#btnExec' },
      { do: 'until', sel: '#viewTable .tablemeta', state: 'text', has: '共 60 行', ms: 12000 },
      { do: 'click', sel: '#tabTable' },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '第一页' },
      { do: 'clickText', list: '#viewTable .tablepager button', text: '下一页' },
      { do: 'wait', ms: 250 },
      { do: 'snap', as: '第二页' },
      { do: 'clickText', list: '#viewTable thead .thsort', text: '数值' },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '排序后回第一页' },
    ],
    expect: [
      { frame: '第一页', field: 'pageRows', key: 'count', op: '==', value: 50, why: '第一页只渲染 50 行，不把 60 行全塞进 DOM' },
      { frame: '第一页', field: 'firstCells', op: 'asc', why: '第一页从原始第 1 行开始且保持顺序' },
      { frame: '第一页', field: 'tablePageStatus', op: 'contains', value: '第 1–50 行 / 共 60 行 · 第 1/2 页', why: '页码与区间来自真实行数' },
      { frame: '第一页', field: 'tablePrev', key: 'disabled', op: '==', value: true, why: '第一页不能向前' },
      { frame: '第一页', field: 'tableNext', key: 'disabled', op: '==', value: false, why: '第一页还能向后' },
      { frame: '第二页', field: 'pageRows', key: 'count', op: '==', value: 10, why: '第二页只渲染剩余 10 行' },
      { frame: '第二页', field: 'firstCells', op: 'asc', why: '第二页接续原始行号，不重排' },
      { frame: '第二页', field: 'tablePageStatus', op: 'contains', value: '第 51–60 行 / 共 60 行 · 第 2/2 页', why: '末页区间正确' },
      { frame: '第二页', field: 'tablePrev', key: 'disabled', op: '==', value: false, why: '第二页能向前' },
      { frame: '第二页', field: 'tableNext', key: 'disabled', op: '==', value: true, why: '末页不能继续向后' },
      { frame: '排序后回第一页', field: 'pageRows', key: 'count', op: '==', value: 50, why: '排序按全量执行后仍从第一页显示' },
      { frame: '排序后回第一页', field: 'firstCells', op: 'asc', why: '升序后第一页仍是 1–50' },
      { frame: '排序后回第一页', field: 'tablePageStatus', op: 'contains', value: '第 1/2 页', why: '排序不会停在第二页' },
    ],
  },
  {
    /* 批 V：把批 M-5 / M-6 第四段那三句状态条话术**在屏上**采一次。
     * 这三句话到本批为止只有纯函数层验过（console-check 直接调 status.js 的判定），
     * 而 M-6 第四段的提交正文自己写着"那三颗胶囊没上设备也没上浏览器，人在屏上真看得到仍未采"。
     * 判据与话术都在别处（status.js / hints.js），这里只做一件事：**证明渲染这一跳没断**。
     * 所以最重的一条是 seq==：它比的是整列，多一颗、少一颗、换个顺序都红——
     * 那颗"没跑过自证"的胶囊不在列里，也是被这一条钉住的（缺席与存在用同一种证法，不留"用文案反推"的口子）。 */
    id: 'status-chips-visible',
    title: '状态条把"被拒收的知识包 / 用户目录顶替 / 配了却没调用点的模型档"三句真画在屏上，而没跑过的自证一句都不说',
    viewport: '1100x700',
    env: 'knowledgeAndVision',
    selectors: {},
    seqs: { storeChips: '#stateStore .chip' },
    steps: [
      /* 等的是"第一颗胶囊落地"而不是"#stateStore 在屏"：那个容器是静态 HTML，页面一加载就在，
       * 等它等于没等（实况要等的是 /health 回来之后的**产物**）。 */
      { do: 'until', sel: '#stateStore .chip', state: 'shown', ms: 12000 },
      { do: 'wait', ms: 300 },
      { do: 'snap', as: '状态条首屏' },
    ],
    expect: [
      /* 容器本身必须在屏：四条文本再全，容器被 display:none 藏着就等于没看见。 */
      { frame: '状态条首屏', field: 'storeBox', key: 'hid', op: '==', value: false, why: '状态条容器没被 hidden（C-014：降级要看得见，看不见就没看见）' },
      { frame: '状态条首屏', field: 'storeBox', key: 'vis', op: '==', value: 'visible', why: '容器的 visibility 是真可见，不是"在 DOM 里但被藏起来"' },
      { frame: '状态条首屏', field: 'storeBox', key: 'disp', op: '!=', value: 'none', why: '样式层没把它整条撤掉（批 M-5 那句"一切正常时一句都不说"靠的是没内容，不是靠隐藏容器）' },
      { frame: '状态条首屏', field: 'storeChips', key: 'count', op: '==', value: 4, why: '恰好四颗：三族各一 + 健康那句（第五颗出现就是有人在正常状态上刷话）' },
      { frame: '状态条首屏', field: 'storeChips', op: 'seq==', value: [
        '本机 0 份数据集，落盘正常',
        '1 份领域知识包被拒收：形状不合的包进不了提示词，逐份原因在 /health 的 knowledge.rejected',
        '用户目录 1 份知识包在场：同 id 的那一份会顶替出厂口径',
        '1 档模型配好了但还没有调用点：接上消费者之前这一格不算生效（哪一档缺什么，看设置页「模型通道」的自证回执）',
      ], why: '整列逐字、按 store→knowledge→modelAccess 的顺序对上；「接入自证」那颗**不在列里**也由此钉住（modelVerify=null ⇒ 没跑过不是降级）' },
      /* 三条 has 不是重复劳动：seq== 红的时候打的是整列 diff，这三条把"哪一族断了"直接说出来。 */
      { frame: '状态条首屏', field: 'storeChips', op: 'has', value: '被拒收', why: '知识包那一族的拒收句在屏（用户放的那份为什么没生效，从此在界面上问得出来）' },
      { frame: '状态条首屏', field: 'storeChips', op: 'has', value: '顶替出厂口径', why: '"用户目录有份数"这句要说得出来——它会改变结论来源' },
      { frame: '状态条首屏', field: 'storeChips', op: 'has', value: '没有调用点', why: '配了没人用的那一档要如实说，而不是等它被当成"服务坏了"来查' },
      { frame: '状态条首屏', field: 'ink', op: 'examined>=', value: 20, why: '首屏确实量到了墨色（一条都没量到就是这一帧没走到）' },
      { frame: '状态条首屏', field: 'ink', op: 'fail-zero', why: '新长出来的这几颗胶囊是用户要读的字，对比度不许欠（T-OPT-10 那把尺子的第一次真消费点）' },
    ],
  },
];

/* ── 观察值的取法 ────────────────────────────────────────────────────────
 * "取不到"永远是红，不参与期望比对（C-023）。唯一例外是 count：
 * `querySelectorAll` 返回空表就是**实测的 0 条**，不是取不到——但"0 条"必须由
 * 同场景里的对照帧证明"容器本来就渲染得出来"（见 empty-results-visible），
 * 否则选择器写错也会读出一片假绿。 */
const norm = (v) => String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim();

function countTracks(cols) {
  return norm(cols).split(/\s+/).filter((t) => t !== '').length;
}

/** 一帧观察值里的一个字段：取不到 ⇒ 往 miss 里记一句并返回 null（调用方直接判红） */
function pick(snap, rule, miss) {
  if (!snap) {
    miss.push(`${rule.frame}：这一帧根本没回来（没验到 ≠ 通过）`);
    return null;
  }
  if (rule.field === 'cols') return norm(snap.cols);
  if (rule.field === 'shownPanes') return (snap.shownPanes || []).join(',');
  const els = snap.els || {};
  const seqs = snap.seqs || {};
  const rec = rule.field in els ? els[rule.field] : (rule.field in seqs ? seqs[rule.field] : undefined);
  if (!rec) {
    miss.push(`${rule.frame}/${rule.field}：这一帧里没有这个观察名（场景声明与页面选择器对不上）`);
    return null;
  }
  if (rec.missing === true && rule.key !== 'count') {
    miss.push(`${rule.frame}/${rule.field}：选择器没命中任何元素（取不到 ≠ 空 ≠ 正常）`);
    return null;
  }
  if (!rule.key) return rec;
  if (!(rule.key in rec)) {
    miss.push(`${rule.frame}/${rule.field}：${rule.key} 根本没写过（取不到 ≠ 成立）`);
    return null;
  }
  return rec[rule.key];
}

/* 数字之间严格相等，其余一律比**归一后的可读值**。
 * 布尔这里不能走 Boolean()：DOM 读回来的 `hid` / `checked` 是真布尔，场景声明里可能写成文本 `'false'`，
 * 而 `Boolean('false')` 是**真**——那样会把"没藏起来"读成"藏起来了"，一条断言正反两个方向都能蒙过去。
 * 归一后 `'false'` 与 `false` 都是 `false` 这个可读值，比较才有唯一口径。 */
function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  return norm(a) === norm(b);
}

/** 带 key 的断言：比的是某个属性（文本 / 布尔 / 计数 / aria-*） */
function checkKeyed(snap, rule) {
  const miss = [];
  const got = pick(snap, rule, miss);
  if (miss.length) return miss;
  const why = rule.why ? `——${rule.why}` : '';
  const where = `${rule.frame}/${rule.field}.${rule.key}`;
  const want = rule.op === 'nonempty' ? '非空文本'
    : rule.op === 'empty' ? '空文本' : `${rule.op} ${JSON.stringify(rule.value)}`;
  const describe = () => `${where} 期望 ${want}，实际 ${JSON.stringify(got)}${why}`;
  switch (rule.op) {
    case 'contains':
      return norm(got).includes(String(rule.value)) ? [] : [describe()];
    case 'nonempty':
      return norm(got).length > 0 ? [] : [describe()];
    case 'empty':
      return norm(got).length === 0 ? [] : [describe()];
    case '>':
      return Number(got) > Number(rule.value) ? [] : [describe()];
    case '>=':
      return Number(got) >= Number(rule.value) ? [] : [describe()];
    case '<':
      return Number(got) < Number(rule.value) ? [] : [describe()];
    case 'deep==':
      return Array.isArray(got) && Array.isArray(rule.value) && got.length === rule.value.length
        && got.every((x, i) => same(x, rule.value[i])) ? [] : [describe()];
    case '==':
      return same(got, rule.value) ? [] : [describe()];
    case '!=':
      return same(got, rule.value) ? [describe()] : [];
    default:
      return [`${where}：不认识的算子 ${rule.op}`];
  }
}

/** 不带 key 的断言：比的是整条记录的可读面（文本），三种算子够用 */
function checkWhole(snap, rule) {
  const miss = [];
  const rec = pick(snap, rule, miss);
  if (miss.length) return miss;
  const why = rule.why ? `——${rule.why}` : '';
  const text = norm(rec.text);
  const where = `${rule.frame}/${rule.field}`;
  const want = rule.op === 'nonempty' ? '非空文本'
    : rule.op === 'empty' ? '空文本' : `${rule.op} ${JSON.stringify(rule.value)}`;
  const describe = () => `${where} 期望 ${want}，实际 文本"${text.slice(0, 60)}"${why}`;
  switch (rule.op) {
    case 'contains':
      return text.includes(String(rule.value)) ? [] : [describe()];
    case 'nonempty':
      return text.length > 0 ? [] : [describe()];
    case 'empty':
      return text.length === 0 ? [] : [describe()];
    default:
      return [`${where}：不带 key 的断言只认 contains / nonempty / empty，收到 ${rule.op}（要比属性就写 key）`];
  }
}

/* ── 文字对比度（实测层）──────────────────────────────────────────────────
 * 探针把"这行字用什么墨、压在哪些底栈上、多大、多重"原始抄回来，判读全交给
 * test/contrast-ruler.js —— 与闸门第 16 类同一处算式。这里**不算颜色**：
 * 一旦在本文件再写一遍合成或门槛，同一处墨就会出现"静态判红、实测判绿"（C-023）。
 * 两个口径：
 *   · fail-zero ：判红的组必须为 0，且"读不出落在哪个底"的组也必须为 0——看不见不是通过；
 *   · examined>=：这一帧至少量到 N 处文字。一条都没量到 = 场景没走到那一屏，
 *     拿"没有缺陷"当"验收通过"是本轮之前最想要的东西，也正是最没有价值的东西。 */
const INK_OPS = ['fail-zero', 'examined>='];

/** 一帧的墨色观察 → 尺子的行样本（颜色在这里解析，判读仍由 summarizeInk 做） */
function inkRowsOf(obs) {
  return (obs.groups || []).map((g) => {
    const st = RULER.stackToColor(g.bg);
    return {
      fg: RULER.parseColor(g.fg), bg: st.color, px: g.px, wt: g.wt,
      n: Number(g.n) || 1, raw: g, stackWhy: st.why,
    };
  });
}

const inkLabel = (row) => `「${String(row.raw.t || '').slice(0, 14)}」×${row.n} ${row.raw.fg} 于 [${row.raw.bg || '（没读出底）'}] @${row.raw.px}px/${row.raw.wt}`;

function checkInk(snap, rule) {
  const why = rule.why ? `——${rule.why}` : '';
  const where = `${rule.frame}/文字对比度`;
  if (!snap) return [`${rule.frame}：这一帧根本没回来（没验到 ≠ 通过）`];
  const obs = snap.ink;
  if (!obs || !Array.isArray(obs.groups)) return [`${where}：这一帧没带回墨色观察（探针的 inkOf 没跑到，或字段名改了）${why}`];
  if (obs.capped) return [`${where}：归组数量触到上限，回传被裁掉了——判读只覆盖留下的那些，等于没验${why}`];
  const counted = (obs.groups || []).reduce((n, g) => n + (Number(g.n) || 1), 0);
  if (counted !== obs.total) {
    return [`${where}：归组计数 ${counted} 对不上实测条数 ${obs.total}（有字没归进任何组，判读漏了它）${why}`];
  }
  const rows = inkRowsOf(obs);
  const sum = RULER.summarizeInk(rows);
  const min = sum.minRatio === null ? '—' : sum.minRatio.toFixed(2);
  const cover = `覆盖 ${sum.examined} 处 / ${rows.length} 组，最低 ${min}:1`;
  if (rule.op === 'examined>=') {
    return sum.examined >= Number(rule.value)
      ? []
      : [`${where} 期望至少量到 ${rule.value} 处文字，实际 ${sum.examined} 处（${rows.length} 组）${why}`];
  }
  if (rule.op === 'fail-zero') {
    const bad = [
      ...sum.failed.map((it) => `${inkLabel(it.row)} = ${it.ratio.toFixed(2)}（需 ${it.need}）`),
      ...sum.unverifiable.map((it) => `${inkLabel(it.row)} 读不出：${it.row.stackWhy || it.why}`),
    ];
    return bad.length === 0
      ? []
      : [`${where} ${bad.length} 组读不清（${cover}，薄冰 ${sum.thin.length} 组只报不判红）：${bad.join(' ｜ ')}${why}`];
  }
  return [`${where}：不认识的算子 ${rule.op}`];
}

/* ── 整列顺序判读（排序类断言的判据）──────────────────────────────────────
 * 数值口径拿**服务端**那份 parseNumber（lib/insight-lib.cjs），不是界面里那份：
 * 尺子必须住在被测对象之外（C-023）。两份实现等价不是理所当然的——它由 console-check
 * 第 17 类的"同样本对照"钉着，所以这里用服务端口径量浏览器是有依据的。
 * 三条底线：
 *   · 读不成数的格子不猜：判"没法判"，而不是把它当文本混进数值序里蒙混过关；
 *   · 空值不参与方向比较，但必须整段排在最后——表格说明里界面自己写了"空值排末尾"，
 *     说了就要做到；说了没做，量出来就是红；
 *   · 有效数值少于 2 个 / 整列被裁断（capped）⇒ 判红。"一列都没量到"和"量到的都合格"
 *     在结论上是两件事，不许用后者冒充前者。 */
const SERVER_NUM = require('../lib/insight-lib.cjs').parseNumber;
const SEQ_OPS = ['asc', 'desc', 'seq==', 'has'];

const briefSeq = (list) => JSON.stringify(list.slice(0, 14)) + (list.length > 14 ? `…共 ${list.length} 条` : '');

function checkSeq(snap, rule) {
  const miss = [];
  const rec = pick(snap, rule, miss);
  if (miss.length) return miss;
  const why = rule.why ? `——${rule.why}` : '';
  const where = `${rule.frame}/${rule.field}（${rule.op === 'has' ? '整段文本' : '整列顺序'}）`;
  const values = Array.isArray(rec.values) ? rec.values : [];
  if (rule.op === 'seq==') {
    const want = (rule.value || []).map((v) => norm(v));
    const got = values.map((v) => norm(v));
    return want.length === got.length && want.every((v, i) => v === got[i])
      ? [] : [`${where} 期望 ${briefSeq(want)}，实际 ${briefSeq(got)}${why}`];
  }
  /* `has`：整段文本里找得到给定片段。存在的理由是**窗口**——readOne 的 text 只回前 160 字
   * （回传要塞进一个 CSV 单元格），而"原返回里还写着 cells"这类话只有在中后段才看得见。
   * 用截断窗口去判"包含"，等于用"没看见"证明"没有"（C-023）。 */
  if (rule.op === 'has') {
    const needle = String(rule.value);
    if (!values.length) return [`${where}：一条都没量到（选择器 ${rec.sel} 没命中任何元素；取不到 ≠ 不含）${why}`];
    const found = values.some((v) => norm(v).includes(needle));
    if (found) return [];
    const body = values.map((v) => norm(v)).join(' ⏎ ');
    return [`${where}：整段文本（${values.length} 条 / ${body.length} 字）里找不到 ${JSON.stringify(needle)}，开头是 ${JSON.stringify(body.slice(0, 90))}${rec.capped ? '（且已被探针裁到 ' + rec.limit + ' 条，后半截没回来）' : ''}${why}`];
  }
  if (rec.capped) {
    return [`${where}：整列被探针裁到 ${rec.limit} 条（实测 ${rec.count} 条）——只量到前半截就宣布"排好了"等于没验${why}`];
  }
  if (!values.length) {
    return [`${where}：一条都没量到（选择器 ${rec.sel} 没命中任何格子；取不到 ≠ 有序）${why}`];
  }
  /* 每个格子三分类：空格子 / 读得出数 / 读不出数。
   * parseNumber 对读不出的东西给的是 undefined（不是 NaN、不是 0），
   * 这里只认"真的是个有限的数"，其余一律算读不出——把 undefined 当成"跳过"是假绿的入口。 */
  const cells = values.map((v) => {
    if (norm(v) === '') return { empty: true, n: null };
    const raw = SERVER_NUM(v);
    return { empty: false, n: typeof raw === 'number' && Number.isFinite(raw) ? raw : null };
  });
  const unreadable = values.filter((v, i) => !cells[i].empty && cells[i].n === null);
  if (unreadable.length) {
    return [`${where}：${unreadable.length} 个格子按服务端口径读不成数（${briefSeq(unreadable).slice(0, 90)}）——读不出就不许判"这列排好了"${why}`];
  }
  const filled = cells.filter((c) => c.n !== null).map((c) => c.n);
  if (filled.length < 2) {
    return [`${where}：整列只读出 ${filled.length} 个有效数值，顺序无从判定（拿"没有反例"冒充"验证过了"是空证书）${why}`];
  }
  const problems = [];
  const breaks = [];
  for (let i = 1; i < filled.length; i += 1) {
    const bad = rule.op === 'asc' ? filled[i] < filled[i - 1] : filled[i] > filled[i - 1];
    if (bad) breaks.push(`${filled[i - 1]}→${filled[i]}`);
  }
  if (breaks.length) {
    problems.push(`${where} 期望数值${rule.op === 'asc' ? '升' : '降'}序，实际在 ${breaks.slice(0, 3).join('、')} 处断了（整列 ${briefSeq(values)}）${why}`);
  }
  const lastFilled = cells.map((c) => c.n !== null).lastIndexOf(true);
  const strays = values.filter((v, i) => norm(v) === '' && i < lastFilled);
  if (strays.length) {
    problems.push(`${where}：${strays.length} 个空值没排在末尾（表格说明里写的是"空值排末尾"，说了就要做到）${why}`);
  }
  return problems;
}

function checkFrame(snap, rule) {
  if (rule.field === 'ink') return checkInk(snap, rule);
  if (SEQ_OPS.includes(rule.op)) return checkSeq(snap, rule);
  if (rule.field === 'cols') {
    if (!snap) return [`${rule.frame}：这一帧根本没回来（没验到 ≠ 通过）`];
    const n = countTracks(snap.cols);
    const why = rule.why ? `——${rule.why}` : '';
    const bad = () => `${rule.frame}/列数 期望 ${rule.op} ${rule.value}，实际 ${n} 列（"${norm(snap.cols)}"）${why}`;
    if (rule.op === '==') return n === Number(rule.value) ? [] : [bad()];
    if (rule.op === '>') return n > Number(rule.value) ? [] : [bad()];
    if (rule.op === '>=') return n >= Number(rule.value) ? [] : [bad()];
    if (rule.op === '<') return n < Number(rule.value) ? [] : [bad()];
    return [`${rule.frame}/列数：不认识的算子 ${rule.op}`];
  }
  if (rule.field === 'shownPanes') {
    if (!snap) return [`${rule.frame}：这一帧根本没回来（没验到 ≠ 通过）`];
    const got = (snap.shownPanes || []).join(',');
    const why = rule.why ? `——${rule.why}` : '';
    if (rule.op === 'deep==' || rule.op === '==') {
      const want = (rule.value || []).join(',');
      return got === want ? [] : [`${rule.frame}/在屏面板 期望 [${want}]，实际 [${got}]${why}`];
    }
    if (rule.op === 'len==') {
      const n = (snap.shownPanes || []).length;
      return n === Number(rule.value) ? [] : [`${rule.frame}/在屏面板数 期望 ${rule.value}，实际 ${n}${why}`];
    }
    return [`${rule.frame}/在屏面板：不认识的算子 ${rule.op}`];
  }
  return rule.key ? checkKeyed(snap, rule) : checkWhole(snap, rule);
}

/* ── 场景完整性：声明缺东西就是工具自己坏了，如实报错而不是跑出假绿 ────── */
const KEYED_OPS = ['==', '!=', '>', '>=', '<', 'deep==', 'contains', 'nonempty', 'empty'];
const WHOLE_OPS = ['contains', 'nonempty', 'empty'];

function lintCase(c) {
  const problems = [];
  if (!c.id || !/^[a-z0-9-]+$/.test(String(c.id))) problems.push('id 不合法');
  if (!norm(c.title)) problems.push('缺 title');
  const vp = parseViewport(c.viewport);
  if (!vp) problems.push(`viewport "${c.viewport}" 不是 WxH`);
  /* 注入配方名必须真存在：写错一个字母的后果不是报错，而是**这一场景悄悄在缺省态上跑**——
   * 那十条金标就全成了"拿没注入的屏幕比对注入后的期望"，红会红得莫名其妙，
   * 而万一四条恰好还能对上（比如金标抄自另一次注入），就是彻底的假绿。 */
  if (c.env !== undefined && !ENV_PLANTS[c.env]) {
    problems.push(`env 配方名「${String(c.env)}」不在 ENV_PLANTS 里（可选：${Object.keys(ENV_PLANTS).join(' / ')}）`);
  }
  if (!Array.isArray(c.steps) || c.steps.length === 0) problems.push('缺 steps');
  if (c.budget !== undefined && !(Number(c.budget) > 0)) problems.push(`budget ${c.budget} 不是正毫秒数`);
  if (!Array.isArray(c.expect) || c.expect.length === 0) problems.push('缺 expect（没有断言的场景就是哑场景）');
  const labels = (c.steps || []).filter((s) => s.do === 'snap').map((s) => s.as);
  if (!labels.length) problems.push('一个 snap 都没有，回传的只有空帧');
  for (const f of new Set((c.expect || []).map((r) => r.frame))) {
    if (!labels.includes(f)) problems.push(`期望引用了没有 snap 的帧「${f}」`);
  }
  for (const r of c.expect || []) {
    if (r.field === 'ink') {
      if (!INK_OPS.includes(r.op)) problems.push(`ink：不认识的算子 ${r.op}（只有 ${INK_OPS.join('/')}）`);
      if (r.op === 'examined>=' && (r.value === undefined || r.value === null)) problems.push('ink/examined>=：没给最少条数');
      if (r.op === 'fail-zero' && r.value !== undefined) problems.push('ink/fail-zero：这个算子不比值，别写 value');
      continue;
    }
    if (r.field === 'cols' || r.field === 'shownPanes') continue;
    const seqSpec = r.field in SQ ? SQ[r.field] : (c.seqs || {})[r.field];
    if (seqSpec !== undefined && S[r.field] === undefined) {
      if (r.key && !KEYED_OPS.includes(r.op)) problems.push(`${r.field}.${r.key}（序列）：不认识的算子 ${r.op}`);
      if (!r.key && !SEQ_OPS.includes(r.op)) problems.push(`${r.field}（序列）：只能用 ${SEQ_OPS.join('/')} 或写 key 比属性，收到 ${r.op}`);
      if (r.op === 'seq==' && !Array.isArray(r.value)) problems.push(`${r.field}/seq==：没给期望的整列顺序（要数组）`);
      if (r.op === 'has' && (r.value === undefined || r.value === null || r.value === '')) problems.push(`${r.field}/has：没给要找的文本片段`);
      if ((r.op === 'asc' || r.op === 'desc') && r.value !== undefined) problems.push(`${r.field}/${r.op}：这个算子不比值，别写 value`);
      continue;
    }
    const sel = (c.selectors || {})[r.field] || S[r.field];
    if (!sel) problems.push(`期望引用了未声明的观察名 ${r.field}`);
    if (r.key && !KEYED_OPS.includes(r.op)) problems.push(`${r.field}.${r.key}：不认识的算子 ${r.op}`);
    if (!r.key && !WHOLE_OPS.includes(r.op)) problems.push(`${r.field}：不带 key 只能 ${WHOLE_OPS.join('/')}，收到 ${r.op}`);
    if (['==', '!=', '>', '>=', '<', 'deep==', 'contains'].includes(r.op) && (r.value === undefined || r.value === null)) {
      problems.push(`${r.field}${r.key ? '.' + r.key : ''}：算子 ${r.op} 没给比较值`);
    }
  }
  return problems;
}

function parseViewport(text) {
  const m = /^(\d+)x(\d+)$/.exec(String(text || '').trim());
  if (!m) return null;
  return { w: Number(m[1]), h: Number(m[2]), tag: String(text).trim() };
}

/* ── 跑一个场景 ────────────────────────────────────────────────────────── */
async function runCase(c, { browser, base, dataDir, shotDir }) {
  const vp = parseViewport(c.viewport);
  const plan = Buffer.from(JSON.stringify({
    selectors: { ...S, ...(c.selectors || {}) },
    seqs: { ...SQ, ...(c.seqs || {}) },
    steps: c.steps,
  }), 'utf8').toString('base64');
  const tag = `bcheck-${c.id}`;
  const url = `${base}/console/${PROBE_SERVED_NAME}?tag=${encodeURIComponent(tag)}`
    + `&w=${vp.w}&h=${vp.h}&plan=${encodeURIComponent(plan)}`;
  const profile = driver.profileDir(tag, 'datainsight-bcheck-prof');
  driver.openHeadless({ browser, url, viewport: vp, profile, shotDir, budget: Number(c.budget) || 45000 });
  const payload = await driver.waitForPayload(dataDir, tag, { attempts: 40, every: 300 });
  return { payload, profile };
}

/* 页面里每一步动作的落空都记在 stepErrors —— "没报错"不等于"做成了"，
 * 一条动作没执行成功，后面所有帧的观察值都不可信（D5-T-025 同一族）。 */
function checkSteps(payload, c) {
  const problems = [];
  if (!payload) {
    problems.push('探针没有回传任何结果（浏览器没跑起来 / 通道断了 / 超时）——这一场景等于没验');
    return problems;
  }
  const errs = payload.stepErrors || [];
  for (const e of errs) problems.push(`第 ${e.index + 1} 步 ${e.do} 没做成：${e.error}`);
  const labels = (c.steps || []).filter((s) => s.do === 'snap').map((s) => s.as);
  const got = (payload.snaps || []).map((s) => s.as);
  for (const need of labels) if (!got.includes(need)) problems.push(`帧「${need}」没回来（观察缺失 ≠ 通过）`);
  return problems;
}

/* "11 条断言全中"本身不说明量到了多少字——一条 examined>= 通过可以是 41 处，也可以是刚够数。
 * 所以把每帧的墨色覆盖随结果一起打出来：覆盖掉了，看日志的人当场就能发现，
 * 不用等到"缺陷重新出现却没人看见"的那一天。 */
function inkCoverage(payload, c) {
  const snaps = (payload && payload.snaps) || [];
  const lines = [];
  const seen = [];
  for (const rule of c.expect) {
    if (rule.field !== 'ink' || seen.includes(rule.frame)) continue;
    seen.push(rule.frame);
    const obs = (snaps.find((s) => s.as === rule.frame) || {}).ink;
    if (!obs || !Array.isArray(obs.groups)) continue;
    const sum = RULER.summarizeInk(inkRowsOf(obs));
    lines.push(`${rule.frame}：量到 ${sum.examined} 处 / ${sum.groups} 组，最低 ${sum.minRatio === null ? '—' : sum.minRatio.toFixed(2)}:1`
      + `（红 ${sum.failed.length} · 薄冰 ${sum.thin.length} · 读不出 ${sum.unverifiable.length}）`);
  }
  return lines;
}

/* 同一个根因会被多条断言各说一遍（例如错误框整个观察不到时，非空/包含两条都指它）——
 * 打印去重，但**不去掉任何一条不同的问题**。 */
const dedupe = (list) => Array.from(new Set(list));

/* ── 主流程 ────────────────────────────────────────────────────────────── */
async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--list')) {
    for (const c of CASES) console.log(`${c.id}  ${c.title}  [${c.viewport}] ${c.steps.length} 步 / ${c.expect.length} 条断言`);
    console.log(`共 ${CASES.length} 个场景`);
    return 0;
  }
  const filter = argv.filter((a) => !a.startsWith('--'));
  const cases = filter.length ? CASES.filter((c) => filter.some((f) => c.id.includes(f))) : CASES;

  const lint = [];
  for (const c of cases) for (const p of lintCase(c)) lint.push(`${c.id}: ${p}`);
  if (lint.length) {
    console.log('✖ 场景声明本身不成立（先修工具，再谈验收）：');
    for (const p of lint) console.log(`  · ${p}`);
    return 1;
  }
  if (!cases.length) {
    console.log(`✖ 没有场景匹配 ${filter.join(' / ')}（可用 --list 看清单；一个场景都没跑不算通过）`);
    return 1;
  }

  let browser;
  try {
    browser = driver.findBrowser();
  } catch (err) {
    console.log(`✖ ${err.message}`);
    return 1; // 判红，不跳过
  }
  const shotDir = process.env.SHOT ? fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-bcheck-shot-')) : null;

  const srv = await driver.startServer();
  driver.installProbe(PROBE_FIXTURE, PROBE_SERVED_NAME);
  const profDirs = [];
  const ownServers = [];
  const plantDirs = [];
  const results = [];
  let thrown = null;
  try {
    for (const c of cases) {
      /* 声明了 env 的场景**用自己那台服务**：注入过的环境绝不能泼给别的场景——那十个场景的
       * 基线就是缺省态，被污染之后它们验的就不再是"用户真会看到的那一屏"。
       * （C-021 在这里管的不只是"只测自己起的进程"，还包括"只让该看的环境影响该看的场景"。） */
      let target = srv;
      if (c.env) {
        const plant = ENV_PLANTS[c.env]();
        plantDirs.push(...plant.dirs);
        target = await driver.startServer({ env: plant.env });
        ownServers.push(target);
      }
      const { payload, profile } = await runCase(c, { browser, base: target.base, dataDir: target.dataDir, shotDir });
      profDirs.push(profile);
      let problems = checkSteps(payload, c);
      const snaps = payload && payload.snaps ? payload.snaps : [];
      if (!problems.length) {
        for (const rule of c.expect) for (const p of checkFrame(snaps.find((s) => s.as === rule.frame), rule)) problems.push(p);
      }
      problems = dedupe(problems);
      results.push({ c, problems, payload });
      const label = problems.length ? '✖' : '✔';
      console.log(`${label} ${c.id}（${c.viewport}）${problems.length ? ` ${problems.length} 处不符` : ` ${c.expect.length} 条断言全中`}${c.env ? `［注入 ${c.env}，服务端口 ${target.port}］` : ''}`);
      for (const line of inkCoverage(payload, c)) console.log(`    · ${line}`);
      for (const p of problems) console.log(`    · ${p}`);
    }
  } catch (err) {
    thrown = err;
  } finally {
    driver.uninstallProbe(PROBE_SERVED_NAME);
    for (const own of ownServers) own.child.kill();
    srv.child.kill();
    for (const dir of plantDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 临时根交系统回收 */ }
    }
    const leftovers = await driver.removeProfiles(profDirs);
    if (leftovers.length) console.log(`⚠ profile 没删净（浏览器子进程还在写，手动删这些目录）：${leftovers.join('  ')}`);
    if (shotDir) console.log(`截图目录：${shotDir}`);
  }
  if (thrown) {
    console.log(`✖ 验收中途抛错：${thrown && thrown.message}`);
    return 1;
  }
  const failed = results.filter((r) => r.problems.length);
  const total = results.reduce((n, r) => n + r.c.expect.length, 0);
  console.log(`—— ${results.length - failed.length}/${results.length} 场景通过，共 ${total} 条断言`);
  /* T-BCRED-1 ③（拍板 14，2026-11-23）：留一次档，给新鲜度守卫（ci-probe `browser-check-freshness`）
   * 比 `stepx/console/**` 的 mtime。只写系统临时目录（C-020），不落仓；写失败不改本轮结论——
   * 守卫那侧读不到留档就报"不作数"（未跑 ≠ 通过）。 */
  try {
    /* 路径必须固定（随机目录守卫找不到）：与 `stepx/test/browser-freshness.mjs` 的 receiptPath 同一式。 */
    const receiptDir = path.join(os.tmpdir(), 'datainsight-bcheck');
    fs.mkdirSync(receiptDir, { recursive: true });
    const receipt = path.join(receiptDir, 'receipt.json');
    fs.writeFileSync(receipt, JSON.stringify({
      runAt: Date.now(), scenarios: results.length, failed: failed.length, assertions: total,
    }) + '\n');
    console.log(`留档（新鲜度守卫读它）：${receipt}`);
  } catch { /* 临时目录写不进：守卫报"不作数"，不假装跑过 */ }
  if (shotDir && !failed.length) {
    try { fs.rmSync(shotDir, { recursive: true, force: true }); } catch { /* 交给系统回收 */ }
  }
  return failed.length ? 1 : 0;
}

/* 直接 `node browser-check.js` 才跑；被 require 时只把**纯判读**交出去
 * （闸门 console-check 第 15 类拿外部尺子求值它们，不启浏览器） */
module.exports = {
  CASES, SELECTORS: S, SEQ_SELECTORS: SQ, ENV_PLANTS, lintCase, checkFrame, checkInk, checkSeq, checkSteps,
  countTracks, parseViewport, INK_OPS, SEQ_OPS, briefSeq,
};

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((err) => {
    console.log(`✖ 跑不起来：${err && err.stack}`);
    process.exit(1);
  });
}

