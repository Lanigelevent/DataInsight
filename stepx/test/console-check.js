/* =============================================================================
 * stepx/test/console-check.js —— 宿主控制台的**契约检查**（静态 + 协议）
 *
 * 控制台的表单是**由能力声明驱动**的，所以它对协议形状有硬依赖——这类依赖必须有
 * 闸门守着，否则能力声明一变、界面就悄悄坏掉（首版就踩过：/search 的返回是
 * 顶层 results，而控制台按 {ok,result} 取值 → 整个目录空白）。
 *
 * 本脚本检查十七类：
 *   1) **协议形状**：/search 回 {ok, results}、/exec 回 {ok, result}——控制台按这两种形状取值；
 *      /health 还要带进程身份（pid / startedAt / dataDir），否则"探活成功"会被误当成"跑的是当前代码"；
 *      并且**验收只测自己起的进程**（harness-server 现取空闲端口 + pid 必须等于自己 spawn 的孩子），
 *      用冒名进程占住端口做对照：接受它就是这套断言的假绿形态（D5-T-013）；
 *   2) **声明可渲染**：每条能力的 inputSchema 满足控制台的渲染前提
 *      （properties 存在、每个参数有 type、required ⊆ properties）；
 *   3) **静态资源**：/console/ 与每个资源文件可取，且路径穿越被挡住；
 *   4) **无障碍骨架**：页面含 skip-link / aria-live / label 等关键节点（防止改版时丢）。
 *   4b) **颜色 token 形态**：token 必须存成可用颜色——裸 CSS 里 RGB 通道值是非法值，
 *       浏览器**静默丢弃整条声明**（版式照常、配色全无，且不报错）。见 D5-T-008。
 *   5) **动线连续性**：浏览器实测确认过的导入→下一步行为，锚在实现上防止改版丢。
 *   6) **证据行回查**：提示层声明的「按行号取原始行」能力必须**真的可用且形状对得上**，
 *      并守住 C-016——app.js 里不许出现具体能力名（这条自带"有牙"自证）。
 *   7) **图表层**：成图判据两头都验（真实返回该画的要画、没有可画形状的一张不画），
 *      并用换键名的合成对照证明它认形状而不是认键名；阈值必须来自声明而不是写死。
 *   8) **表格排序**：比较器是纯函数（不碰 DOM），空值恒排末尾、同值保持返回顺序，
 *      表头三态循环的最后一次点击必须**回到未排序**——不能停在"降序"让用户以为数据就这样。
 *   9) **文案强调**：服务端 description/caliber 里的 **强调** 必须渲染成真强调，且只换呈现、
 *      不丢字、不解析 HTML——并且要对着真实上线的文案成立（不是给空气做渲染层）。
 *   10) **采用列**：把结果里的一行「用它」成当前数据集的判据（adopt.js）必须对**真实盘点出来的行**
 *      成立（只对合成夹具绿灯没用），形状差一点就整列不出现；文案与开关都来自 hints.js 的声明。
 *   11) **状态条**：存储实况（仅内存 / 读不出 / 落盘失败 / 接近上限）必须不等人问就显示出来，
 *      判据在 status.js、文案与阈值在 hints.js 的 CONSOLE_STATUS；取不到实况不许沉默（C-014）。
 *   12) **布局的高度权威**：面板的高度只能由工作台的行高给定，样式里不许出现视口单位与 calc 凑高。
 *   13) **删除动作与隐藏守卫**：删除后陈旧编号必须被抹掉，全局 [hidden] 规则只允许一条且带 !important。
 *   14) **窄屏单栏切换**：宽度口径只活在样式层（JS 里零像素断点），切换条与面板显隐的接线锚点齐全。
 *   15) **浏览器验收器自身**：不启浏览器，拿外部尺子求值 browser-check 的纯判读函数，
 *      并钉住"浏览器写法只有一份权威"与"每张探针页都登记了自己的缺口锚点"（D3-D-027）。
 *   16) **文字对比度**：一把尺子（test/contrast-ruler.js）两处消费——静态盘 app.css 的每一处能定底的墨、
 *      实测层判读浏览器回传的墨色；产品代码里出现第二份算式即判红（D3-D-028）。
 *   17) **行类能力的表格形状**：数组单元格按列声明摊平成列（table.js），列的类型以能力声明为权威；
 *      前端那份"文本→数值"必须与服务端 parseNumber 同样本一致（D3-D-029 / C-017 同族）。
 *
 * 用法：node stepx/test/console-check.js
 * 退出码：全部通过 0；有不符 1。
 * ========================================================================== */
'use strict';

// 数据集存储自 D3-D-021 起默认写盘：测试必须先把目录隔离到临时目录，
// 否则门禁每跑一次就往仓库留几份明文表格，且下次跑会读到上次的残留（假绿灯）。
require('./tmp-store');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ensureServer: startOwnedServer, freePort } = require('./harness-server');

// 服务地址由 harness-server 现场分配（验收只测自己起的进程，D5-T-013），
// 因此这里是"稍后被填"的变量而不是写死的 7788。
let BASE = null;
const CONSOLE_DIR = path.join(__dirname, '..', 'console');

/* 读源码进判据之前**一律归一化行尾**。
 * 原因（CI task 1657 实证，D5-T-023）：runner 检出的是 CRLF、本机工作树可能是 LF，
 * 单行锚点两种行尾都命中，**跨行锚点只命中一边**——第 13 类那条"把 keyOf 换成硬编码键名"
 * 的变异锚点跨三行，在 CI 上落空、在本机命中。判据依赖的应当是代码本身，不是检出环境的
 * 行尾约定；否则同一份代码在两台机器上会得到两种结论（这正是 C-022 要避免的那种红）。
 * 归一化放在读取处而不是判据处：判据里出现的每一个 `from` 都自动受益，不依赖写的人记得。 */
const normalizeEol = (text) => text.replace(/\r\n/g, '\n');
const readSource = (file) => normalizeEol(fs.readFileSync(file, 'utf8'));

let failed = 0;
function check(ok, title, detail) {
  if (ok) {
    console.log(`  ✔ ${title}`);
  } else {
    failed += 1;
    console.log(`  ✘ ${title}${detail ? ` — ${detail}` : ''}`);
  }
}

async function ensureServer() {
  const srv = await startOwnedServer();
  BASE = srv.base;
  return srv;
}

// 冒名者：不是 server.js 的进程，在指定端口上把 /health 答成"我活着"，但报的是别人的 pid。
// 用它证明脚手架不会把"有人在听"当成"可以拿它验收"（D5-T-013）。
const IMPERSONATOR_SRC = [
  "const http=require('node:http');",
  'const p=Number(process.env.DECOY_PORT);',
  'http.createServer((q,s)=>{',
  "  const body=JSON.stringify({ok:true,result:{service:'体外冒名者',pid:process.pid+1000,startedAt:'1970-01-01T00:00:00Z',dataDir:'不是本测试的目录'}});",
  "  s.writeHead(200,{'content-type':'application/json'});",
  '  s.end(body);',
  "}).listen(p,'127.0.0.1');",
].join('');

async function post(endpoint, body) {
  const res = await fetch(BASE + endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, body: await res.json() };
}

async function main() {
  console.log('== 宿主控制台契约检查 ==');
  const srv = await ensureServer();
  const child = srv.child;
  try {
    /* 1) 协议形状 */
    const search = await post('/search', { query: '' });
    check(
      search.body && search.body.ok === true && Array.isArray(search.body.results),
      '/search 返回 {ok:true, results:[...]}（顶层 results，不是 result 包裹）',
      JSON.stringify(search.body).slice(0, 120),
    );
    const exec = await post('/exec', {
      method: 'insight_import_table',
      params: { csv: 'a,b\n1,2', name: '契约检查' },
    });
    check(
      exec.body && exec.body.ok === true && exec.body.result && exec.body.result.datasetId,
      '/exec 返回 {ok:true, result:{...}}',
      JSON.stringify(exec.body).slice(0, 120),
    );

    // 进程身份：探活成功 ≠ 跑的是当前代码（本轮就差点被本机一个跑旧代码的服务骗过验收）
    const health = await fetch(`${BASE}/health`).then((r) => r.json());
    const hres = (health && health.result) || {};
    check(
      Number.isInteger(hres.pid) && typeof hres.startedAt === 'string' && typeof hres.dataDir === 'string',
      '/health 带进程身份（pid + startedAt + dataDir），HTTP 验收可先排除旧进程',
      JSON.stringify(hres).slice(0, 160),
    );
    check(
      hres.dataDir === process.env.DATAINSIGHT_DATA_DIR,
      '/health 报出的数据集目录就是本测试隔离出来的临时目录（不写仓库）',
      `health=${hres.dataDir} env=${process.env.DATAINSIGHT_DATA_DIR}`,
    );

    /* 1b) 验收只测自己起的进程（借进程 = 测的不是当前代码，D5-T-013） */
    check(
      Number.isInteger(srv.pid) && srv.pid === hres.pid,
      '正向对照：本验收打到的服务，pid 就等于脚手架自己 spawn 的孩子',
      `srv.pid=${srv.pid} health.pid=${hres.pid}`,
    );
    {
      const decoyPort = await freePort();
      const decoy = spawn(process.execPath, ['-e', IMPERSONATOR_SRC], {
        stdio: 'ignore',
        env: { ...process.env, DECOY_PORT: String(decoyPort) },
      });
      // 先等冒名者真的在端口上应答，再去钉这个端口。不等就有竞态：真实例可能先抢下端口，
      // 于是这条"拒绝体外服务"的判据会在完全正确的代码上偶发红。
      // 偶发红的闸门比没有闸门更糟——它教会人无视红。（本轮 gates 里就偶发过一次。）
      const decoyHealth = `http://127.0.0.1:${decoyPort}/health`;
      let listening = false;
      for (let t = 0; t < 50 && !listening; t++) {
        listening = await fetch(decoyHealth)
          .then((r) => r.ok)
          .catch(() => false);
        if (!listening) await new Promise((r) => setTimeout(r, 100));
      }
      check(
        listening,
        '对照条件成立：冒名者确实在钉住的端口上应答 /health（否则"拒绝"无从谈起）',
        `port=${decoyPort} 未应答，可能端口分配后被人占走`,
      );
      let refusal = null;
      let accepted = null;
      try {
        // 钉住冒名者的端口：真实例起不来（端口被占），但有人应答 /health——
        // 脚手架必须认出"答话的不是我的孩子"，而不是欣欣然拿它跑完整套断言。
        accepted = await startOwnedServer({ port: decoyPort, quiet: true });
      } catch (e) {
        refusal = e.message;
      }
      if (accepted && accepted.child) accepted.child.kill(); // 万一判据失守，也不给门禁留孤儿进程
      decoy.kill();
      check(
        accepted === null,
        '钉住别人端口时不会带回一个"自己的服务"（判据失守的形态，同时防孤儿进程）',
        accepted ? `竟然返回了 ${accepted.base}` : '正确：没有返回服务',
      );
      check(
        refusal !== null && /不是本次起的子进程/.test(refusal),
        '判据有牙：端口上有人冒名应答时，验收当场拒绝（不复用体外服务）',
        refusal === null ? '❌ 竟然接受了冒名进程——这套断言会在旧代码上全绿' : refusal.slice(0, 130),
      );
      check(
        refusal !== null && /pid=\d+/.test(refusal) && /pid=\d+/.test(refusal.split('不是本次起的子进程')[1] || ''),
        '拒绝信息把两边 pid 都写出来（知道是谁在听、自己起的是谁，可诊断）',
        refusal ? refusal.slice(0, 170) : '没有拒绝信息',
      );
    }
    {
      // 结构性：HTTP 验收脚本一律走 harness-server，不留"先探活就复用"的第二份实现
      // 判据字符串运行时拼出来——写死在本文件里会让检测函数扫到自己（自指假红，见 M3-C-011）。
      const LEGACY_NEEDLE = ['if (r.ok)', 'return null'].join(' ');
      const hasLegacyReuse = (src) => src.replace(/\s+/g, ' ').includes(LEGACY_NEEDLE);
      const harnessUsers = ['checklist.js', 'capability-audit.js', 'console-check.js', 'simulate-app.js'];
      const sources = harnessUsers.map((f) => [f, readSource(path.join(__dirname, f))]);
      const noHarness = sources.filter(([, src]) => !/require\(['"]\.\/harness-server['"]\)/.test(src)).map(([f]) => f);
      const reusePattern = sources.filter(([, src]) => hasLegacyReuse(src)).map(([f]) => f);
      check(
        noHarness.length === 0,
        `四个 HTTP 验收脚本都从 harness-server 取服务（${harnessUsers.length} 个全覆盖）`,
        noHarness.length ? `漏了：${noHarness.join(', ')}` : '',
      );
      check(
        reusePattern.length === 0,
        '脚手架判据有对照：源码里不再残留"探活成功就复用外部进程"的老写法',
        reusePattern.length ? `还留着：${reusePattern.join(', ')}` : '',
      );
      check(
        hasLegacyReuse(`const r = await fetch(\`\${BASE}/health\`); ${LEGACY_NEEDLE};`),
        '上一条不是空证书：把老写法喂进同一个检测函数，确实会被抓到',
        '判据失效（空证书）',
      );
    }

    /* 2) 声明可渲染（控制台的渲染前提） */
    const abilities = search.body.results || [];
    const renderable = [];
    for (const cap of abilities) {
      const schema = cap.inputSchema || {};
      const props = schema.properties || {};
      const required = schema.required || [];
      const problems = [];
      if (!schema || typeof schema !== 'object') problems.push('inputSchema 不是对象');
      for (const [name, spec] of Object.entries(props)) {
        if (!spec || typeof spec !== 'object') problems.push(`参数 ${name} 声明不是对象`);
        else if (!spec.type) problems.push(`参数 ${name} 缺 type`);
      }
      for (const name of required) if (!(name in props)) problems.push(`required 里的 ${name} 不在 properties 中`);
      if (problems.length) renderable.push(`${cap.method}：${problems.join('；')}`);
    }
    check(renderable.length === 0, `全部 ${abilities.length} 条能力都能被控制台的 schema 驱动表单渲染`, renderable.join(' | '));

    /* 3) 静态资源与路径穿越防护 */
    for (const [url, marker] of [
      ['/console/', 'capList'],
      ['/console/app.css', '--primary'],
      ['/console/app.js', 'CONSOLE_HINTS'],
      ['/console/hints.js', 'CONSOLE_WORKFLOW'],
      ['/console/chart.js', 'InsightChart'],
      ['/console/sort.js', 'InsightSort'],
      ['/console/text.js', 'InsightText'],
      ['/console/adopt.js', 'InsightAdopt'],
      ['/console/table.js', 'InsightTable'],
      ['/console/table-page.js', 'InsightTablePage'],
      ['/console/status.js', 'InsightStatus'],
    ]) {
      const res = await fetch(BASE + url);
      const text = await res.text();
      check(res.status === 200 && text.includes(marker), `GET ${url} → 200 且含关键内容（${marker}）`, `status=${res.status}`);
    }
    const escape = await fetch(`${BASE}/console/%2e%2e%2fserver.js`);
    check(escape.status === 403 || escape.status === 404, '路径穿越被挡住（403/404）', `status=${escape.status}`);
    const badType = await fetch(`${BASE}/console/../server.js`);
    check(badType.status === 403 || badType.status === 404, '非白名单后缀/越界路径被挡住', `status=${badType.status}`);

    /* 4) 无障碍骨架 */
    const html = readSource(path.join(CONSOLE_DIR, 'index.html'));
    const js = readSource(path.join(CONSOLE_DIR, 'app.js'));
    for (const [title, needle, source] of [
      ['跳转链接（skip-link）', 'skip-link', html],
      ['结果区 aria-live', 'aria-live', html],
      ['表格 tab 语义', 'role="tablist"', html],
      ['标签页 lang', 'lang="zh-CN"', html],
      /* 参数标签与输入框的绑定是运行时生成的（id 与 for 都要对得上） */
      ['参数 label 与输入框绑定', 'for: `p-${name}`', js],
      ['必填字段带 required / aria-required', 'aria-required', js],
      ['表单保留自定义就地校验（不被浏览器原生提示截走）', 'novalidate', html],
      ['字段说明与错误句通过 aria-describedby 关联', 'aria-describedby', js],
      ['字段错误状态通过 aria-invalid 表达', 'aria-invalid', js],
      ['结果 tabs 支持方向键', 'ArrowRight', js],
      ['结果 tabs 支持 Home / End', "event.key === 'Home'", js],
      ['结果 tabs 使用 roving tabindex', 'tab.tabIndex = on ? 0 : -1', js],
    ]) {
      check(source.includes(needle), `无障碍骨架：${title}`, `缺少 ${needle}`);
    }
    const css = readSource(path.join(CONSOLE_DIR, 'app.css'));
    check(css.includes('prefers-reduced-motion'), '样式含 prefers-reduced-motion 降级');
    check(css.includes('@media (max-width'), '样式含窄屏断点');
    check(css.includes('--tap-min: 44px'), '触摸目标有 44px token');
    check(css.includes('@media (pointer: coarse)'), '触摸设备使用 44px 交互下限');

    /* 4b) 颜色 token 的**形态**契约（浏览器实测踩出来的：形态错了不会报错，只会「整条声明被丢掉」）
     *     web/ 那边 token 写成空格分隔的 RGB 通道，是因为由 Tailwind 消费成 rgb(var(--x)/α)；
     *     控制台是裸 CSS `color: var(--foreground)`，通道值 = 非法颜色 = 浏览器静默丢声明，
     *     表现是"版式对、字也在，但整个页面一点配色都没有"。这类错误只有形态检查能兜住。 */
    const bareTriplet = (source) => {
      const bad = new Set([...source.matchAll(/^\s*(--[a-z0-9-]+):\s*(\d+\s+\d+\s+\d+)\s*;/gm)].map((m) => m[1]));
      for (let i = 0; i < 12; i += 1) {
        for (const m of source.matchAll(/^\s*(--[a-z0-9-]+):\s*var\((--[a-z0-9-]+)\)\s*;/gm)) {
          if (bad.has(m[2])) bad.add(m[1]);
        }
      }
      return bad;
    };
    const COLOR_PROPS = /^(color|background|background-color|border-color|border|border-\w+|outline|outline-color|fill|stroke)$/;
    const colorOffenders = (source) => {
      const bad = bareTriplet(source);
      return source
        .split(/\r?\n/)
        .filter((line) => {
          const m = line.match(/^\s*([a-z-]+)\s*:\s*(.+);/);
          if (!m || !COLOR_PROPS.test(m[1])) return false;
          return [...m[2].matchAll(/var\((--[a-z0-9-]+)\)/g)].some((v) => bad.has(v[1]));
        });
    };
    check(
      bareTriplet(css).size === 0,
      '颜色 token 存的是可用颜色（不是 RGB 通道）——裸 CSS 里通道值会让整条声明被静默丢弃',
      `通道形态的 token：${[...bareTriplet(css)].slice(0, 6).join(', ')}`,
    );
    check(
      colorOffenders(css).length === 0,
      `没有「颜色类声明消费 RGB 通道」的写法（当前命中 ${colorOffenders(css).length} 行）`,
      colorOffenders(css).slice(0, 3).join(' | '),
    );
    check(
      colorOffenders(':root {\n  --fg: 32 33 36;\n}\n.a {\n  color: var(--fg);\n}\n').length === 1,
      '形态检查有牙——把 token 改回 RGB 通道就会被抓到',
      '判据失效（空证书）',
    );
    /* 字面量色值只允许出现在 :root（与文件头写的纪律一致） */
    const rootEnd = css.indexOf('\n}', css.indexOf(':root'));
    const outside = (css.slice(rootEnd).match(/rgba?\(|#[0-9a-fA-F]{3,8}\b/g) || []).filter((v) => v !== 'rgba(');
    check(outside.length === 0, ':root 之外不写死色值（色值只在 token 里）', `命中：${outside.slice(0, 4).join(', ')}`);

    /* 5) 动线连续性（浏览器实测踩过才写进闸门的四条，全部是"改版容易悄悄丢"的行为）
     *    这些不是文案字符串，是运行时行为的实现锚点：锚点没了，行为就没了。 */
    const hints = readSource(path.join(CONSOLE_DIR, 'hints.js'));
    const table = readSource(path.join(CONSOLE_DIR, 'table.js'));
    for (const [title, needle, source] of [
      ['执行导入后把数据集记进状态（下一步 datasetId 自动带入，不用手工复制编号）',
        'captureDataset(result, { keepForm: true })', js],
      ['记状态时不重建表单（重建会清空刚粘贴的 CSV 文本域）', 'keepForm', js],
      ['表格视图有通用兜底（新能力返回对象数组就有表格，不认就得改前端）',
        'tableFromList(value, names)', table],
      ['界面只调用表格层的判据（形状判据不住在渲染代码里）',
        'window.InsightTable.pickTable(result)', js],
      ['动线里有异常扫描一步', 'insight_scan_anomalies', hints],
      ['动线里的数据集盘点一步（找回已导入的数据）', 'insight_list_datasets', hints],
      /* 没数据集时的警告看**声明的必填参数**，不看步骤位置：盘点这一步正是"手里没编号"
       * 时要用的那一步，按位置拦它等于把唯一的出口堵住（浏览器实测撞上的）。 */
      ['动线警告由声明判定（required 含 datasetId 才提示，C-016 同一条纪律）',
        "((target.inputSchema || {}).required) || []).includes('datasetId')", js],
      ['内置月度样例（时序类能力要 ≥4 个月、每月 ≥20 行，小样例演示不了走势/异常）',
        'CONSOLE_SAMPLE_MONTHLY_CSV', hints],
    ]) {
      check(source.includes(needle), `动线连续性：${title}`, `缺少 ${needle}`);
    }
    /* 旧形态是"按位置拦"（index !== 0 就提示），它会把盘点这一步也拦下来——而那一步
     * 恰恰是没数据集时才需要的。留着这条反向判据，改版时退回旧写法会被立刻抓到。 */
    const positionalGate = /if \(!state\.cap && index !== 0\)/;
    check(!positionalGate.test(js), '动线连续性：警告不再按步骤位置拦人（按位置拦 = 没编号时连"找回编号"都不许点）', '命中旧的按位置判断');
    check(
      positionalGate.test('if (!state.cap && index !== 0) { toast(…) }'),
      '动线连续性：上述判据有牙——改回按位置拦就会被抓到',
      '判据失效（空证书）',
    );

    /* 6) 证据行回查 + C-016 的可执行化
     *    这里刻意**求值 hints.js 拿到真实声明对象**再打服务端，而不是只 grep 字符串：
     *    声明与实况对不上（方法名改名、字段改名）时，界面上的「回查」会静默拿不到行。 */
    const hintsWindow = {};
    new Function('window', hints)(hintsWindow);
    const lookup = hintsWindow.CONSOLE_ROW_LOOKUP;
    check(lookup && typeof lookup === 'object', '证据回查：提示层声明了 CONSOLE_ROW_LOOKUP', '缺失则界面不提供回查动作');
    if (lookup) {
      for (const field of ['method', 'recordsField', 'rowField', 'cellsField', 'offsetParam', 'limitParam', 'maxSpan']) {
        check(lookup[field] !== undefined, `证据回查：声明含 ${field}`, '字段缺失');
      }
      const declared = (search.body.results || []).find((cap) => cap.method === lookup.method);
      check(!!declared, `证据回查：声明的能力「${lookup.method}」在能力目录里真实存在`, '声明悬空——按钮点下去只会报错');
      if (declared) {
        const imp = await post('/exec', { method: 'insight_import_table', params: { csv: '列A,列B\n甲,1\n乙,2', name: '回查契约' } });
        const pulled = await post('/exec', {
          method: lookup.method,
          params: { datasetId: imp.body.result.datasetId, [lookup.offsetParam]: 0, [lookup.limitParam]: 5 },
        });
        const page = pulled.body.result || {};
        const records = Array.isArray(page[lookup.recordsField]) ? page[lookup.recordsField] : [];
        check(
          pulled.body.ok === true && records.length === 2 && Number.isInteger(records[0][lookup.rowField]) && records[0][lookup.rowField] === 1 && Array.isArray(records[0][lookup.cellsField]),
          `证据回查：按声明取回原始行（${lookup.recordsField}[].${lookup.rowField} 是从 1 起的整数、${lookup.cellsField} 是数组）`,
          JSON.stringify(pulled.body).slice(0, 160),
        );
        check(
          typeof page[lookup.noteField] === 'string' && page[lookup.noteField].length > 0,
          `证据回查：后端用 ${lookup.noteField} 自己说明行号口径（界面原样显示，不转述）`,
          '缺该字段则界面得自己编口径',
        );

        /* 判据的两面都要守住：形状规则既不能漏（异常扫描得真的出现回查按钮），
         * 也不能过度命中（别的能力的返回里若碰巧有整数数组，就会冒出一堆假"回查"）。
         * 这里用同一套形状规则（非空、全为 ≥1 整数）在**真实返回**上双向验证。 */
        const collect = (node, out = [], key = '') => {
          if (Array.isArray(node) && node.length && node.every((v) => Number.isInteger(v) && v >= 1)) out.push(key);
          for (const [k, v] of Object.entries(node || {})) {
            if (v && typeof v === 'object') collect(v, out, k);
          }
          return out;
        };
        const monthly = await post('/exec', {
          method: 'insight_import_table',
          params: { csv: hintsWindow.CONSOLE_SAMPLE_MONTHLY_CSV, name: '回查形状样本' },
        });
        const ds = monthly.body.result.datasetId;
        const scan = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: ds } });
        const positives = collect(scan.body.result || {}, [], '');
        check(
          positives.length > 0,
          '证据回查判据不漏：异常扫描的真实返回里确实存在行号指针组（按钮会真的出现）',
          JSON.stringify(scan.body).slice(0, 160),
        );
        const others = await Promise.all([
          post('/exec', { method: 'insight_summarize_dataset', params: { datasetId: ds } }),
          post('/exec', { method: 'insight_get_column_profile', params: { datasetId: ds } }),
          post('/exec', { method: 'insight_filter_rows', params: { datasetId: ds, filters: [] } }),
        ]);
        const falsePositives = others.flatMap((r) => collect(r.body.result || {}, [], '')).filter((k) => k !== lookup.rowField && k !== 'evidenceRows');
        check(
          falsePositives.length === 0,
          '证据回查判据不过度：概要/列画像/行筛选的返回里没有被误认成行号指针的整数数组',
          `误命中：${falsePositives.join(', ')}`,
        );
      }
    }
    for (const [title, needle, source] of [
      ['行号指针按形状识别（非空、全为 ≥1 整数），不按键名特判', 'isRowPointerArray', js],
      ['递归收集结果里的行号指针组', 'findRowPointers', js],
      ['分页步进按实际返回条数走（不猜服务端单页上限）', 'cursor += items.length', js],
      ['每次新结果先收起上一轮回查面板（旧行会显得属于新结论）', "panel.hidden = true", js],
      ['并发点击只有最后一次会画进面板（先返回的旧响应不能盖住新结果）', 'token !== evidenceToken', js],
      ['回查按钮带展开语义并指向面板（屏幕阅读器能知道点开的是什么）', "'aria-expanded'", js],
      ['回查面板在页面里且有区域语义', 'id="evidencePanel"', html],
      ['证据行与上下文行在样式上分得开', 'row--evidence', css],
    ]) {
      check(source.includes(needle), `证据回查：${title}`, `缺少 ${needle}`);
    }

    /* 7) 图表层（形状驱动，见 D3-D-018）
     *    和证据回查同一套纪律：**判据两头都验**——真实返回里该画的必须画出（不漏），
     *    没有可画形状的必须一张都不画（不过度）；再用**换键名**的合成对照证明它
     *    认的是形状、不是键名白名单（否则新增能力就没图，界面得跟着改）。 */
    const chartSrc = readSource(path.join(CONSOLE_DIR, 'chart.js'));
    const chartWindow = {};
    new Function('window', chartSrc)(chartWindow);
    const chartApi = chartWindow.InsightChart;
    check(!!chartApi && typeof chartApi.findCharts === 'function', '图表层：chart.js 暴露 InsightChart.findCharts 供闸门求值', '取不到判据函数');
    const chartCfg = hintsWindow.CONSOLE_CHART;
    check(!!chartCfg && typeof chartCfg === 'object', '图表层：提示层声明了 CONSOLE_CHART（没声明就不画）', '缺失则图形视图整体消失');
    if (chartApi && chartCfg) {
      for (const field of ['minRows', 'maxRows', 'maxSeries', 'maxColumns', 'maxXLabels', 'maxCharts', 'dateLike', 'dateLikeMinRatio']) {
        check(chartCfg[field] !== undefined, `图表层：声明含阈值 ${field}`, '字段缺失');
      }
      const kinds = (result) => chartApi.findCharts(result, chartCfg).map((s) => s.kind + ':' + s.categoryField + ':' + s.measureField);
      check(
        kinds({ rows: [{ 名称: '甲', 金额: 3 }, { 名称: '乙', 金额: 9 }] }).join() === 'bar:名称:金额',
        '图表层判据认形状不认键名：换成中文键名一样能成图（不是键名白名单）',
        kinds({ rows: [{ 名称: '甲', 金额: 3 }, { 名称: '乙', 金额: 9 }] }).join(),
      );
      check(
        kinds({ items: [{ 列: '门店', 行数: 192 }, { 列: '月份', 行数: 192 }] }).length === 0,
        '图表层不硬画：度量列行间完全相同（每列行数恒等）就没有比较可言——不画',
        kinds({ items: [{ 列: '门店', 行数: 192 }, { 列: '月份', 行数: 192 }] }).join(),
      );
      check(
        kinds({ items: [{ 类: '甲', v: 1 }, { 类: '甲', v: 2 }, { 类: '乙', v: 3 }] }).length === 0,
        '图表层不硬画：类别每行重复又没有第二轴（同一类两根柱子）不画',
        kinds({ items: [{ 类: '甲', v: 1 }, { 类: '甲', v: 2 }, { 类: '乙', v: 3 }] }).join(),
      );
      check(
        kinds({ items: [{ a: 'x', b: 'p', v: 1 }, { a: 'x', b: 'p', v: 2 }] }).length === 0,
        '图表层不硬画：透视的同一格出现两次（值要靠猜）不画',
        kinds({ items: [{ a: 'x', b: 'p', v: 1 }, { a: 'x', b: 'p', v: 2 }] }).join(),
      );
      check(
        chartApi.analyze([{ label: '甲', value: 3 }, { label: '乙', value: 9 }], { minRows: 6 }) === null && chartApi.analyze([{ label: '甲', value: 3 }, { label: '乙', value: 9 }], chartCfg) !== null,
        '图表层阈值真由声明控制：把 minRows 抬到 6 同一份数据就不画了（阈值不是写死在判据里）',
        '阈值不生效',
      );
      /* 真实返回两头验：该画的确实画了，不该画的确实没画 */
      const cimp = await post('/exec', { method: 'insight_import_table', params: { csv: hintsWindow.CONSOLE_SAMPLE_MONTHLY_CSV, name: '成图契约' } });
      const cds = cimp.body.result.datasetId;
      const agg = await post('/exec', { method: 'insight_get_group_aggregate', params: { datasetId: cds, dimension: '门店', metric: '销售额' } });
      const aggCharts = chartApi.findCharts(agg.body.result || {}, chartCfg);
      check(
        aggCharts.length === 1 && aggCharts[0].kind === 'bar' && aggCharts[0].categoryField === 'label' && aggCharts[0].measureField === 'value',
        '图表层不漏：聚合的真实返回成了条形图（类别取 label、度量取第一个有变化的数值列）',
        JSON.stringify(aggCharts.map((s) => s.kind + ':' + s.categoryField + ':' + s.measureField)),
      );
      const cross = await post('/exec', { method: 'insight_get_cross_tab', params: { datasetId: cds, dimension: '门店', metric: '销售额' } });
      const crossCharts = chartApi.findCharts(cross.body.result || {}, chartCfg);
      check(
        crossCharts.length === 1 && crossCharts[0].kind === 'line' && crossCharts[0].seriesField === 'secondDimensionValue',
        '图表层：透视的另一轴是月份（像日期）→ 折线；有秩序才谈趋势',
        JSON.stringify(crossCharts.map((s) => s.kind + ':' + s.seriesField)),
      );
      const scan = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: cds } });
      const scanCharts = chartApi.findCharts(scan.body.result || {}, chartCfg);
      check(
        scanCharts.length === 1 && scanCharts[0].path.indexOf('contributors') >= 0 && scanCharts[0].kind === 'bar',
        '图表层：异常扫描成的是**归因贡献**那张图——结论本身不是「类别 + 度量」，画它会误导',
        JSON.stringify(scanCharts.map((s) => s.path + ':' + s.kind)),
      );
      const flat = await Promise.all([
        post('/exec', { method: 'insight_summarize_dataset', params: { datasetId: cds } }),
        post('/exec', { method: 'insight_list_rows', params: { datasetId: cds, offset: 0, limit: 20 } }),
        post('/exec', { method: 'insight_export_table', params: { datasetId: cds } }),
        post('/exec', { method: 'insight_filter_rows', params: { datasetId: cds, filters: [{ column: '销售额', op: 'gte', value: '90' }] } }),
      ]);
      const flatCharts = flat.flatMap((r) => chartApi.findCharts(r.body.result || {}, chartCfg));
      check(
        flat.every((r) => r.body.ok === true) && flatCharts.length === 0,
        '图表层不过度：概要/行清单/导出/行筛选的真实返回都没有被硬画成图',
        JSON.stringify(flatCharts.map((s) => s.path + ':' + s.kind)),
      );
      check(
        aggCharts.length <= chartCfg.maxCharts && crossCharts.length <= chartCfg.maxCharts,
        `图表层受声明约束：一次结果最多 ${chartCfg.maxCharts} 张图（不把结果面板变成画廊）`,
        '张数不受声明控制',
      );
      for (const [title, needle, source] of [
        ['图形视图的面板在页面里（没图时连 tab 一起隐藏，不给空白 tab）', 'id="viewChart"', html],
        ['画不画由声明决定：app.js 读 window.CONSOLE_CHART', 'window.CONSOLE_CHART', js],
        ['图只是附加呈现：成图失败要降级说明，不能把结果面板弄没', "'chart__warn'", js],
        ['成图判据是独立纯函数模块（闸门才能不起浏览器直接求值）', 'InsightChart', chartSrc],
        ['每张图都有文本替身：role=img + aria-label 说清项数与区间', "role: 'img'", chartSrc],
        ['热力格深档换浅色字（深底压浅字读不出来）', "data-level='4'", css],
        ['图形视图的色源是 token（组件里没有写死色值）', '--chart-1', css],
      ]) {
        check(source.includes(needle), `图表层：${title}`, `缺少 ${needle}`);
      }
    }

    /* 8) 表格增强：排序的**比较规则**必须能脱离浏览器验（纯比较在 sort.js）
     *    重点是三条"读的人会被误导"的地方：数值不能按字典序（10 不能小于 2）、
     *    空值不能当 0 参与比较（缺失不是零）、第三态必须能退回能力返回的原始顺序
     *    （返回顺序本身是口径，末位常是「其他 N 项」折叠项）。
     *    归属口径：本类只验**比较器自己**的行为（无声明时的嗅探与稳定性）；
     *    「列类型以能力声明为权威、声明为 number 的文本列不按字典序」住在第 17 类，
     *    两处各管一半不等于各写一遍——改比较器看这里，改声明口径看 17。 */
    const sortSrc = readSource(path.join(CONSOLE_DIR, 'sort.js'));
    const sortWindow = {};
    new Function('window', sortSrc)(sortWindow);
    const sortApi = sortWindow.InsightSort;
    check(!!sortApi && typeof sortApi.sortRows === 'function', '表格排序：sort.js 暴露 InsightSort 供闸门求值', '取不到比较函数');
    if (sortApi) {
      check(sortApi.compareCells(2, 10) < 0, '表格排序：数值按大小比，不按字典序（否则 10 会排在 2 前）', String(sortApi.compareCells(2, 10)));
      check(
        sortApi.sortRows([{ a: 1 }, { a: null }, { a: 2 }], 'a', 'descending').map((r) => r.a).join() === '2,1,',
        '表格排序：空值恒沉底，降序时也不许顶到最前（缺失不是 0，更不是"最大"）',
        JSON.stringify(sortApi.sortRows([{ a: 1 }, { a: null }, { a: 2 }], 'a', 'descending').map((r) => r.a)),
      );
      check(
        sortApi.sortRows([{ a: 1 }, { a: '' }, { a: 2 }], 'a', 'ascending').map((r) => r.a).join() === '1,2,',
        '表格排序：升序时空值同样沉底（空值不参与方向翻转，两个方向都得对）',
        JSON.stringify(sortApi.sortRows([{ a: 1 }, { a: '' }, { a: 2 }], 'a', 'ascending').map((r) => r.a)),
      );
      check(
        sortApi.compareCells(null, 1) > 0 && sortApi.compareCells(null, 1) * -1 < 0,
        '表格排序：判据有牙——"compareCells 结果直接乘方向"这种写法就会把空值顶到最前，所以 sortRows 必须单独处理空值',
        '空值与方向的关系判不出（比较器变了形）',
      );
      check(
        sortApi.sortRows([{ a: 5, b: 'x' }, { a: 5, b: 'y' }, { a: 5, b: 'z' }], 'a', 'descending').map((r) => r.b).join() === 'x,y,z',
        '表格排序：同值保持返回顺序（稳定）——否则并列项每次点完换个先后，读的人以为换了名次',
        '同值不稳定',
      );
      check(
        sortApi.nextDir('ascending') === 'descending' && sortApi.nextDir('descending') === '' && sortApi.nextDir('') === 'ascending',
        '表格排序：方向循环有第三态（升→降→回到返回顺序）',
        '第三态缺失',
      );
      check(
        sortApi.sortRows([{ a: 10 }, { a: 2 }], null, '').map((r) => r.a).join() === '10,2',
        '表格排序：取消排序 = 原样退回能力返回的顺序（不是按首列重排）',
        '退回的不是原顺序',
      );
      check(
        sortApi.columnKind([{ a: 1 }, { a: 2 }], 'a') === 'number' && sortApi.columnKind([{ a: 1 }, { a: 'x' }], 'a') === 'mixed',
        '表格排序：列类型按整列判定（混合列不能右对齐装成数值列）',
        '列类型判定不符',
      );
      check(
        sortApi.cellKey({ b: 1 }) === '{"b":1}',
        '表格排序：对象/数组转成 JSON 参与比较与显示（String(obj) 会变成 [object Object]）',
        String(sortApi.cellKey({ b: 1 })),
      );
      /* 数值显示口径：收敛是为了读得动，不是为了改数——两条底线都要能测出来。 */
      check(
        sortApi.formatCell(0.16666666666666666) === '0.1667' && sortApi.formatCell(1200) === '1200',
        '表格数值显示：浮点收到 4 位小数，整数一位不多不少（0.16666666666666666 读不出信息，1200 不该被改成 1,200.0000）',
        [sortApi.formatCell(0.16666666666666666), sortApi.formatCell(1200)].join(' / '),
      );
      check(
        sortApi.formatCell(0.0000012) !== '0' && sortApi.formatCell(0.0000012).startsWith('1.200e'),
        '表格数值显示：小于 4 位小数精度的数走科学计数，**不许显示成 0**（把"有这个数"说成"没有"是同一种错）',
        sortApi.formatCell(0.0000012),
      );
      check(
        sortApi.formatCell('1,200') === '1,200' && sortApi.formatCell(null) === '' && sortApi.formatCell(NaN) === 'NaN',
        '表格数值显示：非数值一律原样（文本不转数、空不是 0、NaN 不装成数）',
        [sortApi.formatCell('1,200'), sortApi.formatCell(null), sortApi.formatCell(NaN)].join(' / '),
      );
      check(
        sortApi.formatCell(1e21) === '1.000e+21',
        '表格数值显示：超出整数安全区间的数也用科学计数（1e+21 后面挂一串 0 会被读成精确值）',
        sortApi.formatCell(1e21),
      );
      for (const [title, needle, source] of [
        ['表头是按钮并带 aria-sort（屏幕阅读器能报当前排序方向）', "'aria-sort'", js],
        ['排序调用的是纯比较模块（不是界面里自己写一套）', 'bridge.sortRows', js],
        ['数值单元格走显示口径（收敛只在渲染层，比较仍用原值）', 'bridge.formatCell', js],
        ['显示口径写在明面上（表格里的简写要说明原值去哪看）', '浮点显示到 4 位小数', js],
        ['原值挂进 title（显示的和原值不一样时不留隐藏信息）', 'attrs.title = exact', js],
        ['排序说明在滚动区外（表长于一屏时"按什么排的"一直看得见）', "'tableblock'", js],
        ['首列粘左（横向滚动时不丢失"这是谁"）', 'th:first-child', css],
        ['表头排序控件与说明文字有样式（不是裸按钮）', '.thsort', css],
        ['长内容截断有省略号（配合 title 的原文）', '.tablewrap table td .cell', css],
        ['单元格文本由块级内层承载（max-width 写在 td 上不生效，见 CSS 注释）', "el('span', { class: 'cell', text: shown })", js],
      ]) {
        check(source.includes(needle), `表格增强：${title}`, `缺少 ${needle}`);
      }
      /* 截断这条判据要"有牙"：把 max-width 写回 td 上，样式表看起来完全正确、
       * 浏览器却一像素都不裁——只有形态检查能拦住这种"写了等于没写"。 */
      const tdMaxWidth = /\.tablewrap table td\s*(?::\w+)?\s*\{[^}]*max-width/;
      check(!tdMaxWidth.test(css), '表格增强：max-width 没有写在 td 上（自动布局下不裁切，等于没做截断）', '命中 td 级 max-width');
      check(
        tdMaxWidth.test('.tablewrap table td {\n  max-width: 260px;\n}'),
        '表格增强：上述判据有牙——写回 td 就会被抓到',
        '判据失效（空证书）',
      );
    }

    /* 9) 服务端文案里的 **强调**：解析规则在 text.js（纯函数，闸门直接求值）。
     *    这条不是美化——同一份 description 既进 agent 的工具清单也进人的界面，
     *    星号对模型是有用的信号，所以只能改呈现；而改呈现最容易改出的是"把字改没了"。 */
    const textSrc = readSource(path.join(CONSOLE_DIR, 'text.js'));
    const textWindow = {};
    new Function('window', textSrc)(textWindow);
    const textApi = textWindow.InsightText;
    check(!!textApi && typeof textApi.emphasis === 'function', '文案强调：text.js 暴露 InsightText 供闸门求值', '取不到解析函数');
    if (textApi) {
      const shape = (t) => t.map((x) => (x.strong ? 'B' : '-') + x.text).join('|');
      check(
        shape(textApi.emphasis('合计为负**（占比失去意义）**时')) === '-合计为负|B（占比失去意义）|-时',
        '文案强调：成对的 **…** 切成强调段，前后文本各自独立（顺序不许变）',
        shape(textApi.emphasis('合计为负**（占比失去意义）**时')),
      );
      check(
        shape(textApi.emphasis('落单的 ** 不配对')) === '-落单的 ** 不配对',
        '文案强调：落单的 ** 原样保留——它是内容，不是没生效的标记',
        shape(textApi.emphasis('落单的 ** 不配对')),
      );
      check(
        shape(textApi.emphasis('**跨\n行**')) === '-**跨\n行**',
        '文案强调：不跨行、不嵌套（宁可漏渲染，也不许把一句话切错）',
        shape(textApi.emphasis('**跨\n行**')),
      );
      check(
        shape(textApi.emphasis('<img src=x onerror=alert(1)>**粗**')) === '-<img src=x onerror=alert(1)>|B粗',
        '文案强调：不解析 HTML——尖括号只是文本（渲染侧只用文本节点，没有 innerHTML 这条路）',
        shape(textApi.emphasis('<img src=x onerror=alert(1)>**粗**')),
      );
      const samples = [
        '按一个文本维度列对一个数值指标列做分组聚合；**只要有一组的合计为负**，share 为 null。',
        '没有标记的普通文案，含单个 * 号与 <b> 标签',
        '**开头**结尾**还有中间',
        '',
      ];
      const stars = (v) => (v.split('*').length - 1);
      const lostBody = samples.filter((s) => textApi.plain(textApi.emphasis(s)).replace(/\*/g, '') !== s.replace(/\*/g, ''));
      const oddStars = samples.filter((s) => (stars(s) - stars(textApi.plain(textApi.emphasis(s)))) % 2 !== 0);
      check(
        lostBody.length === 0 && oddStars.length === 0,
        `文案强调：只换呈现、正文一个字都不丢，且消失的星号必为偶数（半对星号=吞了内容）`,
        `丢正文：${lostBody.join(' / ')}｜奇数星号：${oddStars.join(' / ')}`,
      );
      /* 判据要对着**真实上线的文案**成立，否则整个渲染层可能是给空气做的。 */
      const withMarks = (search.body.results || []).filter((cap) => String(cap.description || '').includes('**'));
      const rendered = withMarks.filter((cap) => textApi.emphasis(cap.description).some((t) => t.strong));
      check(
        withMarks.length > 0 && rendered.length === withMarks.length,
        `文案强调不是空转：能力清单里 ${withMarks.length} 条描述带 **，全部真的被解析出强调段`,
        `带标记 ${withMarks.length} 条 / 解析出 ${rendered.length} 条`,
      );
      for (const [title, needle, source, min] of [
        ['界面读的是声明出来的解析器（模块不在就退回纯文本，C-014）', 'window.InsightText', js, 1],
        ['描述、口径、错误三处都走强调渲染', 'richInto(', js, 3],
        ['目录卡片与参数说明也走强调渲染', 'richNodes(', js, 3],
        ['强调有对应样式（不是裸 strong）', '.rich', css, 1],
      ]) {
        const hits = (source.match(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
        check(hits >= min, `文案强调：${title}`, `命中 ${hits} 处，要求 ≥${min}`);
      }
      const htmlSink = /\binnerHTML\s*[+]?=/;
      check(!htmlSink.test(js), '文案强调：app.js 不往 innerHTML 里写（服务端文案没有变成标记的通道）', '出现 innerHTML 赋值');
      check(
        htmlSink.test('node.innerHTML = cap.description'),
        '文案强调：上述判据有牙——改成 innerHTML 就会被抓到',
        '判据失效（空证书）',
      );
    }

    /* 10) 「用它」采用列：判据在 adopt.js（纯形状），开关与文案在 hints.js 的 CONSOLE_ADOPT。
     *     盘点出数据集只是"看见"，能一键把某一行变回当前数据集才是"用上"——这一层是
     *     数据集发现能力落到动线上的落点。两条底线：
     *       ① 判据必须对**服务真实返回的那批行**成立（合成夹具绿灯、界面画不出按钮是最骗人的验证）；
     *       ② 形状差一点就整列不出现——宁可没有这一列，也不画一排按下去只会报错的按钮。 */
    const adoptSrc = readSource(path.join(CONSOLE_DIR, 'adopt.js'));
    const adoptWindow = {};
    new Function('window', adoptSrc)(adoptWindow);
    const adoptApi = adoptWindow.InsightAdopt;
    const adoptDecl = hintsWindow.CONSOLE_ADOPT;
    check(
      !!adoptApi && typeof adoptApi.canAdopt === 'function' && typeof adoptApi.valueOf === 'function',
      '采用列：adopt.js 暴露 InsightAdopt 供闸门求值',
      '取不到判据函数（这一列的开关就只能靠浏览器验）',
    );
    check(
      !!adoptDecl && typeof adoptDecl.key === 'string' && !!adoptDecl.key && Array.isArray(adoptDecl.requireKeys) && !!adoptDecl.label && !!adoptDecl.headLabel,
      '采用列：提示层声明了 CONSOLE_ADOPT（没声明 = 界面不提供这个动作）',
      JSON.stringify(adoptDecl),
    );
    check(
      html.includes('<script src="./adopt.js"></script>') && html.indexOf('./adopt.js') < html.indexOf('./app.js'),
      '采用列：index.html 在 app.js 之前载入 adopt.js（顺序错了界面静默没有这一列）',
      '脚本缺失或排在 app.js 之后',
    );
    if (adoptApi && adoptDecl) {
      const good = [{ datasetId: 'ds_a1', columnList: [{ name: '地区', type: 'text' }] }];
      check(adoptApi.canAdopt(good, null) === false && adoptApi.canAdopt(good, {}) === false, '采用列：没声明/声明不完整 = 不启用（删掉声明就是真的关掉这个动作，不是注释掉）', '无声明也判成可采用');
      check(adoptApi.canAdopt([], adoptDecl) === false, '采用列：空清单不启用（没有行就没有这一列）', '空数组被判成可采用');
      check(
        adoptApi.canAdopt([{ datasetId: 'ds_a1', columnList: [] }, { name: '缺编号的行' }], adoptDecl) === false,
        '采用列：任意一行缺键就整列不出现（宁可没有这列，也不画一排按下去报错的按钮）',
        '只看了第一行',
      );
      check(adoptApi.canAdopt([{ datasetId: '   ', columnList: [] }], adoptDecl) === false, '采用列：空白串不算编号（按下去只会把空 datasetId 带给下一步）', '空编号被放行');
      check(adoptApi.canAdopt([{ datasetId: 123, columnList: [] }], adoptDecl) === false, '采用列：编号必须是文本（数字会被拼成"123"这种看着像的假编号）', '数字编号被放行');
      check(
        adoptApi.canAdopt([{ datasetId: 'ds_a1', columnList: null }], adoptDecl) === false,
        '采用列：采用后立刻要用的键给不出（columnList=null）就不启用——列名建议会认不出列',
        'requireKeys 没参与判定',
      );
      check(adoptApi.canAdopt([[1, 2]], adoptDecl) === false, '采用列：行不是对象就不启用（数组/标量都进不了这一列）', '非对象行被放行');
      check(
        adoptApi.valueOf(good[0], adoptDecl) === 'ds_a1' && adoptApi.valueOf({ datasetId: 'ds_a1' }, adoptDecl) === null,
        '采用列：单行取编号给得出、不合格给 null（调用方据此什么都不做，而不是带着坏值继续）',
        String(adoptApi.valueOf({ datasetId: 'ds_a1' }, adoptDecl)),
      );
      /* 真实形状优先：导入两份表 → 盘点能力列出它们 → 判据必须认这批**实际返回**。 */
      const discover = (hintsWindow.CONSOLE_WORKFLOW || []).find((s) => s && s.label === '找回数据');
      check(!!discover && discover.method === 'insight_list_datasets', '采用列：动线里的「找回数据」一步指向数据集盘点能力（换能力只改动线声明，前端一行不动）', JSON.stringify(discover));
      if (discover) {
        check((hintsWindow.CONSOLE_WORKFLOW || []).indexOf(discover) > 0, '采用列：盘点步不占动线首位（首位是「载入示例」取的数据入口）', '被挪到了第 1 步');
        check(!!(search.body.results || []).find((c) => c.method === discover.method), `采用列：动线声明的能力「${discover.method}」在能力目录里真实存在`, '声明悬空——点下去只会"能力清单里没有"');
        const impA = await post('/exec', { method: 'insight_import_table', params: { csv: '地区,销售额\n华东,10\n华南,20', name: '采用列甲' } });
        const impB = await post('/exec', { method: 'insight_import_table', params: { csv: '地区,销售额\n华北,30\n华西,40', name: '采用列乙' } });
        const listed = await post('/exec', { method: discover.method, params: { limit: 50 } });
        const items = (listed.body.result || {}).items || [];
        check(
          listed.body.ok === true && items.length >= 2 && adoptApi.canAdopt(items, adoptDecl),
          '采用列：真实盘点出的每一行都通过判据（按钮画得出来，不是只对合成夹具成立）',
          JSON.stringify(listed.body).slice(0, 160),
        );
        const ids = items.map((r) => adoptApi.valueOf(r, adoptDecl));
        check(
          ids.includes(impA.body.result.datasetId) && ids.includes(impB.body.result.datasetId),
          '采用列：判据取回的编号就是刚导入的那两个数据集（声明的 key 与能力给的键是同一个东西）',
          ids.join(' / '),
        );
        /* 判据有牙：往声明里加一个能力永远不会给的键，整列必须关掉——
         * 否则 requireKeys 只是装饰，"形状不合就不出现"这条承诺是空的。 */
        check(
          adoptApi.canAdopt(items, { ...adoptDecl, requireKeys: [...adoptDecl.requireKeys, ['zz', 'Not', 'Real'].join('')] }) === false,
          '采用列：判据有牙——声明里加一个能力不会给的键，整列就得关掉',
          'requireKeys 加了不存在的键仍然放行',
        );
        /* 浏览器验收踩到的真实缺陷（写进闸门而不是只改一次）：items 里带着 13 位毫秒
         * 时间戳时，图表层把它当度量，画出「按 datasetId 比较 17929.64 亿」——柱子长短
         * 不代表任何业务含义。口径修正后时间只给文本，这条断言守住"不会再回来"。 */
        const spec = chartApi && typeof chartApi.analyze === 'function' ? chartApi.analyze(items, chartCfg) : null;
        check(
          !!spec && spec.measureField === 'rows' && spec.measures.every((k) => !/At$/.test(k)),
          '采用列：盘点结果喂给图表层，度量落在「行数」而不是时间戳（数值时间戳会被画成没有含义的柱子）',
          spec ? `${spec.categoryField} / ${spec.measureField} / ${spec.measures.join(',')}` : '成图判据取不到 spec',
        );
      }
      for (const [title, needle, source] of [
        ['这一列的开关是纯判据，不是界面里自己认能力/认键名', 'adoptApi.canAdopt(table.rows, adoptDecl)', js],
        ['没有声明时退回 null（不启用，而不是报错，C-014）', 'window.CONSOLE_ADOPT || null', js],
        ['每行按钮走单行判据（取不到编号就什么都不做）', 'window.InsightAdopt.valueOf(row, decl)', js],
        ['采用复用导入那条状态通道（列结构/预填/胶囊一次到位，不另写一套）', "captureDataset(row, { source: 'adopt' })", js],
        ['列头文案来自声明（不写死"动作"两个字）', 'adoptDecl.headLabel', js],
        ['按钮文案来自声明', 'adoptDecl.label', js],
        ['提示区分「已选用」与「已导入」（找回和新建不是一回事）', "'已选用'", js],
        ['动作列不换行（按钮被压成一竖就没法点）', '.adopt', css],
      ]) {
        check(source.includes(needle), `采用列：${title}`, `缺少 ${needle}`);
      }
    }

    /* 11) 状态条：存储实况必须**不等人问**就显示（判据在 status.js，文案与阈值在 hints.js 的 CONSOLE_STATUS）。
     *     为什么单独成一类：C-014 要求"降级可见"，而可见的前提是有一条**不需要有人先想起来去盘点**的通道——
     *     探活端点交出实况，界面开页就说一遍。三条底线：
     *       ① 判据必须对服务**真实的 /health** 成立（合成夹具绿灯、界面一颗胶囊都不画是没用的验证）；
     *       ② 拿不到实况不许沉默，要画「状态未知」（沉默 = 把"可能正在丢数据"显示成"一切正常"）；
     *       ③ 每一句话都来自声明：删掉某条文案就是不显示那一条，而不是显示半句或 undefined；
     *       ④ 尺子必须站在判据之外（C-023）：期望表由本闸门按纪律手写，不从 status.js 的输出反推，
     *          并且要双向变异——故意改坏必须红、改成等效写法必须绿，两个方向都过才算证据。 */
    const statusSrc = readSource(path.join(CONSOLE_DIR, 'status.js'));
    const statusWindow = {};
    new Function('window', statusSrc)(statusWindow);
    const statusApi = statusWindow.InsightStatus;
    const statusDecl = hintsWindow.CONSOLE_STATUS;
    check(
      !!statusApi && typeof statusApi.storeChips === 'function' && typeof statusApi.datasetNote === 'function',
      '状态条：status.js 暴露 InsightStatus 供闸门求值（严重程度由判据给，不由界面猜）',
      '取不到判据函数（状态条就只能靠浏览器验）',
    );
    check(
      !!statusDecl && !!statusDecl.texts && typeof statusDecl.nearMaxGap === 'number' && !!statusDecl.levels && !!statusDecl.datasetUnit,
      '状态条：提示层声明了 CONSOLE_STATUS（文案、级别、阈值都在声明里，判据不自己编话）',
      statusDecl ? Object.keys(statusDecl).join(',') : '未声明',
    );
    check(
      html.includes('<script src="./status.js"></script>') && html.indexOf('./status.js') < html.indexOf('./app.js'),
      '状态条：index.html 在 app.js 之前载入 status.js（顺序错了状态条静默不出）',
      '脚本缺失或排在 app.js 之后',
    );
    if (statusApi && statusDecl) {
      const kinds = (healthResult, decl) => statusApi.storeChips(healthResult, decl || statusDecl).map((c) => c.kind);
      const storeOf = (over) => ({ persist: true, datasets: 3, max: 20, unreadable: 0, unreadableIds: [], lastWriteError: null, ...over });
      /* ① 真实 /health 优先：不造假形状 */
      const live = await fetch(`${BASE}/health`).then((r) => r.json());
      const liveHealth = (live && live.result) || null;
      check(
        liveHealth && liveHealth.store && typeof liveHealth.store.persist === 'boolean' && typeof liveHealth.store.datasets === 'number',
        '状态条：/health 真的交出 store 实况（persist / datasets / max / unreadable / lastWriteError 齐备）',
        JSON.stringify(liveHealth && Object.keys(liveHealth.store || {})),
      );
      check(
        liveHealth && liveHealth.dataDir === liveHealth.store.dir,
        '状态条：dataDir 与 store.dir 是同一个值（两处各算一次就会分叉，界面显示的目录必须是真实那个）',
        `${liveHealth && liveHealth.dataDir} vs ${liveHealth && liveHealth.store && liveHealth.store.dir}`,
      );
      const liveKinds = kinds(liveHealth);
      check(
        liveKinds.length >= 1,
        '状态条：真实探活返回至少说一句（开页就有一条实况，不靠有人主动盘点）',
        JSON.stringify(liveKinds),
      );
      check(
        !liveKinds.includes('unreadable') && !liveKinds.includes('writeError'),
        '状态条：健康的真实服务上不报错警（没坏文件却说"读不出"，比不说更糟）',
        JSON.stringify(liveKinds),
      );
      /* ② 降级必须可见（合成形状：这些状态在真实机上要造出来得改盘，不适合进闸门） */
      check(
        kinds({}).join() === 'unknown' && kinds(null).join() === 'unknown' && kinds({ pid: 1 }).join() === 'unknown',
        '状态条：没有 store 字段就说「状态未知」，不许沉默（C-014：拿不到不等于一切正常）',
        JSON.stringify(kinds({})),
      );
      check(
        !statusApi.storeChips({}, null).length && !statusApi.storeChips({}, {}).length,
        '状态条：没有声明就没有这句话（"没声明就没有这个功能"在这里同样成立）',
        JSON.stringify(statusApi.storeChips({}, {})),
      );
      check(
        kinds({ store: storeOf({ persist: false }) }).includes('persistOff'),
        '状态条：仅内存模式必须说（数据重启即丢，这是开页最该知道的事）',
        JSON.stringify(kinds({ store: storeOf({ persist: false }) })),
      );
      check(
        kinds({ store: storeOf({ unreadable: 2, unreadableIds: ['ds_x', 'ds_y'] }) }).includes('unreadable'),
        '状态条：有读不出的文件要点名份数（"存在但读不出"以前只有主动盘点才看得见）',
        JSON.stringify(kinds({ store: storeOf({ unreadable: 2 }) })),
      );
      check(
        kinds({ store: { persist: true, datasets: 3, max: 20, unreadableIds: ['ds_x'] } }).includes('unreadable'),
        '状态条：数值字段缺失但编号清单在，按清单长度照样报警（少给一个字段不许让降级重新变隐形）',
        JSON.stringify(kinds({ store: { persist: true, datasets: 3, max: 20, unreadableIds: ['ds_x'] } })),
      );
      check(
        kinds({ store: storeOf({ lastWriteError: 'EPERM: operation not permitted' }) }).join().includes('writeError'),
        '状态条：最近一次落盘失败要说出来（本进程仍可用、重启取不回——这句以前只存在于盘点能力的返回里）',
        JSON.stringify(kinds({ store: storeOf({ lastWriteError: 'x' }) })),
      );
      check(
        kinds({ store: storeOf() }).join() === 'ok',
        '状态条：一切正常时只说一句（每次都刷一长条会把人训练成无视状态条）',
        JSON.stringify(kinds({ store: storeOf() })),
      );
      check(
        kinds({ store: storeOf({ datasets: 19 }) }).includes('nearMax') && kinds({ store: storeOf({ datasets: 5 }) }).join() === 'ok',
        '状态条：接近上限才提示淘汰（阈值来自声明 nearMaxGap，不是界面里写死的数）',
        `${kinds({ store: storeOf({ datasets: 19 }) }).join()} / ${kinds({ store: storeOf({ datasets: 5 }) }).join()}`,
      );
      check(
        kinds({ store: storeOf({ datasets: 19, max: 0 }) }).join() === 'ok' && kinds({ store: { persist: true, max: 20 } }).join() === '',
        '状态条：上限给错（0）或份数缺失时不编造"快满了"，也不显示半成品（空不是 0，缺就是缺）',
        JSON.stringify(kinds({ store: { persist: true, max: 20 } })),
      );
      /* ③ 文案与数字都来自声明与实况，不拼 undefined。
       *     chipText 必须显式给 kind：漏参数时 find 永远不命中、返回空串，
       *     断言会假红（本轮踩过）；更坏的是反过来——空串配上 includes('') 就是假绿。
       *     判据自己不许是哑的，所以这里直接拦住（C-023）。 */
      const chipText = (healthResult, kind) => {
        if (!kind) throw new Error('chipText 漏了 kind：取不到不等于没有，别拿哑判据当尺子');
        return (statusApi.storeChips(healthResult, statusDecl).find((c) => c.kind === kind) || {}).text || '';
      };
      check(
        chipText({ store: storeOf({ unreadable: 7 }) }, 'unreadable').includes('7'),
        '状态条：实况数字真的进了句子（文案是模板，判据负责代入——数字丢了就等于没说）',
        chipText({ store: storeOf({ unreadable: 7 }) }, 'unreadable'),
      );
      check(
        kinds({ store: storeOf({ unreadable: 3 }) }, { ...statusDecl, texts: { ...statusDecl.texts, unreadable: '' } }).join() === 'ok',
        '状态条：删掉那条文案就是不显示那一条（证明文案确实来自声明，而不是判据里另写了一套话）',
        JSON.stringify(kinds({ store: storeOf({ unreadable: 3 }) }, { ...statusDecl, texts: { ...statusDecl.texts, unreadable: '' } })),
      );
      check(
        statusApi.datasetNote({ datasetId: 'ds_x' }, statusDecl) === '' &&
          statusApi.datasetNote({ datasetId: 'ds_x', rows: '九', columnCount: 4 }, statusDecl) === '— 行 × 4 列',
        '状态条：行列数取不到就不拼半句（不许出现 undefined 行；文本"九"也不许被当成数）',
        `[${statusApi.datasetNote({ datasetId: 'ds_x' }, statusDecl)}] / [${statusApi.datasetNote({ datasetId: 'ds_x', rows: '九', columnCount: 4 }, statusDecl)}]`,
      );
      check(
        statusApi.datasetNote({ datasetId: 'ds_x', rows: 9, columnCount: 4 }, { ...statusDecl, datasetUnit: '' }) === '',
        '状态条：数据集说明的口径文案也在声明里（清空 datasetUnit 就是不显示，而不是显示空壳）',
        statusApi.datasetNote({ datasetId: 'ds_x', rows: 9, columnCount: 4 }, { ...statusDecl, datasetUnit: '' }),
      );
      /* 11b) 知识包实况（批 M-5）：/health 从批 L 起就报"有几份、被拒几份"，但除了门禁
       *      没有任何消费者——**D5-T-210**「算了没人读」在界面侧的同形。
       *      用户往知识目录放一份形状不合的 .md，报告从此不带他那份口径，而界面一个字不说。
       *      这里要的不是"多一条提示"，是把三种实话分开：被拒收 / 没有可用包 / 用户目录有份数。 */
      const knKinds = (healthResult, decl) =>
        statusApi.knowledgeChips(healthResult, decl || statusDecl).map((c) => c.kind);
      const knOf = (over) => ({
        builtin: 6, extra: 0, total: 6, rejected: 0, maxChosen: 3, injectChars: 1500,
        dirs: { builtin: '/srv/knowledge', extra: '' }, ...over,
      });
      check(typeof statusApi.knowledgeChips === 'function',
        '状态条：status.js 交出知识包判据（份数由判据读实况，界面不自己数文件）',
        '没有 knowledgeChips——状态条没法在不猜的前提下说话');
      check(['knowledgeUnknown', 'knowledgeRejected', 'knowledgeMissing', 'knowledgeExtra']
        .every((k) => typeof statusDecl.texts[k] === 'string' && statusDecl.texts[k].trim() && statusDecl.levels[k]),
        '状态条：四条知识包文案与级别都在声明里（判据不自己编话，C-018）',
        Object.keys(statusDecl.texts).join(','));
      check(
        liveHealth && liveHealth.knowledge && ['builtin', 'extra', 'total', 'rejected']
          .every((k) => typeof liveHealth.knowledge[k] === 'number'),
        '状态条：/health 的 knowledge 块交出四个数（真实服务，不是合成夹具）',
        JSON.stringify(liveHealth && liveHealth.knowledge && Object.keys(liveHealth.knowledge)),
      );
      check(
        knKinds(liveHealth).length === 0,
          '状态条：健康的真实服务上知识包一句都不说（正常也刷一条会把人训练成无视状态条）',
          JSON.stringify(knKinds(liveHealth)));
      check(
        knKinds({ knowledge: knOf({ rejected: 2 }) }).join() === 'knowledgeRejected',
        '状态条：有包被拒收必须点名份数（"我的包为什么没生效"以前只能翻 /health 的原始返回）',
        JSON.stringify(knKinds({ knowledge: knOf({ rejected: 2 }) })));
      check(
        (statusApi.knowledgeChips({ knowledge: knOf({ rejected: 7 }) }, statusDecl)[0] || {}).text.includes('7'),
        '状态条：拒收份数真的进了句子（文案是模板，数字丢了等于没说）',
        JSON.stringify(statusApi.knowledgeChips({ knowledge: knOf({ rejected: 7 }) }, statusDecl)));
      check(
        knKinds({ knowledge: knOf({ rejected: 0 }) }).join() === '' &&
          knKinds({ knowledge: knOf({ rejected: '3' }) }).join() === '',
        '状态条：零拒收不报警、字符串数字也不当数（不猜、不静默转换，与存储那侧同一把尺子）',
        JSON.stringify(knKinds({ knowledge: knOf({ rejected: '3' }) })));
      check(
        knKinds({ knowledge: knOf({ total: 0, builtin: 0 }) }).join() === 'knowledgeMissing',
        '状态条：一份可用包都没有要说，且说的是"没带包"不是"包坏了"（两种处置不同，不许混成一句）',
        JSON.stringify(knKinds({ knowledge: knOf({ total: 0, builtin: 0 }) })));
      check(
        knKinds({ knowledge: knOf({ total: 0, builtin: 0, rejected: 3 }) }).join() === 'knowledgeRejected',
        '状态条：全被拒收时只说拒收那一句（同一个原因报两遍，第二条就会把人引去查错方向）',
        JSON.stringify(knKinds({ knowledge: knOf({ total: 0, builtin: 0, rejected: 3 }) })));
      check(
        knKinds({ knowledge: knOf({ extra: 2, total: 8 }) }).join() === 'knowledgeExtra',
        '状态条：用户目录有份数要说一句（同 id 顶替出厂口径，这是会改变结论来源的事）',
        JSON.stringify(knKinds({ knowledge: knOf({ extra: 2, total: 8 }) })));
      check(
        knKinds({}).join() === 'knowledgeUnknown' && knKinds({ knowledge: null }).join() === 'knowledgeUnknown',
        '状态条：没有 knowledge 块就说"未上报"，不猜份数（缺块不等于一切正常）',
        JSON.stringify(knKinds({})));
      check(
        knKinds(null).join() === '' && knKinds(undefined).join() === '' && knKinds([]).join() === '',
        '状态条：整段实况都没取到时这一族一句都不说（那次失败归存储侧的「状态未知」，同一个失败不许报两遍）',
        JSON.stringify(knKinds(null)));
      check(
        !knKinds({ knowledge: knOf() }).includes('knowledgeUnknown'),
        '状态条：块在场时不许再报"未上报"（两句话同屏就是自相矛盾）',
        JSON.stringify(knKinds({ knowledge: knOf() })));
      check(
        knKinds({ knowledge: knOf({ rejected: 4 }) }, { ...statusDecl, texts: { ...statusDecl.texts, knowledgeRejected: '' } }).join() === '',
        '状态条：删掉那条知识包文案就是不显示那一条（证明话确实来自声明）',
        JSON.stringify(knKinds({ knowledge: knOf({ rejected: 4 }) }, { ...statusDecl, texts: { ...statusDecl.texts, knowledgeRejected: '' } })));
      check(
        !statusApi.knowledgeChips({ knowledge: knOf({ rejected: 1 }) }, null).length,
        '状态条：没有声明就没有这句话（与存储那侧同一条纪律）',
        JSON.stringify(statusApi.knowledgeChips({ knowledge: knOf({ rejected: 1 }) }, null)));
      /* 11c) 模型角色与接入自证（批 M-6 第四段）：`/health.modelRoles` 与 `/health.modelVerify`
       *      从第一段算到今天**没有任何消费者**——「算了没人读」（**D5-T-210 / M3-C-080**）在
       *      本仓的第三个实例，而且这次是我自己上一批留下的。要分开的三句话：
       *      「候选没过」（一枚模型的结论）/ 「没能验」（这一轮没有试调用的通道）/
       *      「配了但那一档没有调用点」（用户能自己处置的事）。 */
      const maKinds = (healthResult, decl) =>
        statusApi.modelAccessChips(healthResult, decl || statusDecl).map((c) => c.kind);
      const mrRole = (role, over) => ({ role, hasConsumer: false, resolved: false, source: 'none', ...over });
      const mrOf = (over) => ({
        declared: 3, configured: 0,
        byRole: [mrRole('主', { hasConsumer: true }), mrRole('看图'), mrRole('轻量')], ...over,
      });
      const mvOf = (over) => ({
        at: 1, listed: 'live', tried: 1, passed: 1, failed: 0, unverified: 0, maxCandidates: 3, ...over,
      });
      check(typeof statusApi.modelAccessChips === 'function',
        '状态条：status.js 交出模型角色 / 自证判据（份数与三态由判据读实况，界面不自己攒）',
        '没有 modelAccessChips——那两块读数仍然没人读');
      check(['modelVerifyFailed', 'modelVerifyUnverified', 'modelRoleNoConsumer']
        .every((k) => typeof statusDecl.texts[k] === 'string' && statusDecl.texts[k].trim() && statusDecl.levels[k]),
        '状态条：三句话与级别都在声明里（判据不自己编话，C-018）',
        Object.keys(statusDecl.texts).join(','));
      check(
        liveHealth && liveHealth.modelRoles && Array.isArray(liveHealth.modelRoles.byRole)
          && liveHealth.modelRoles.byRole.every((r) => typeof r.hasConsumer === 'boolean' && typeof r.resolved === 'boolean'),
        '状态条：/health 的 modelRoles 交出逐档布尔（真实服务，不是合成夹具；没有模型名字，那块本来就不给）',
        JSON.stringify(liveHealth && liveHealth.modelRoles));
      check(
        maKinds(liveHealth).length === 0,
        '状态条：健康的真实服务上这一族一句都不说（没跑过自证是正常态，不是降级）',
        JSON.stringify(maKinds(liveHealth)));
      check(
        maKinds({ modelRoles: mrOf({}), modelVerify: mvOf({}) }).join() === '',
        '状态条：全过就全过——一句都不补（补一条"自证通过"就是把状态条当播报器）',
        JSON.stringify(maKinds({ modelRoles: mrOf({}), modelVerify: mvOf({}) })));
      check(
        maKinds({ modelVerify: mvOf({ tried: 2, passed: 0, failed: 2 }) }).join() === 'modelVerifyFailed',
        '状态条：有候选没过必须点名份数（这是"设置页那颗按钮按下去到底怎么样"的界面侧出口）',
        JSON.stringify(maKinds({ modelVerify: mvOf({ tried: 2, passed: 0, failed: 2 }) })));
      check(
        (statusApi.modelAccessChips({ modelVerify: mvOf({ tried: 3, passed: 0, failed: 3 }) }, statusDecl)[0] || {})
          .text.includes('3'),
        '状态条：份数真的进了句子（文案是模板，数字丢了等于没说）',
        JSON.stringify(statusApi.modelAccessChips({ modelVerify: mvOf({ tried: 3, passed: 0, failed: 3 }) }, statusDecl)));
      check(
        maKinds({ modelVerify: mvOf({ tried: 1, passed: 0, failed: 0, unverified: 1 }) }).join() === 'modelVerifyUnverified',
        '状态条：只有"没能验"时报的是它自己那句——绝不并进"没过"（两句的处置方向不同，C-040）',
        JSON.stringify(maKinds({ modelVerify: mvOf({ tried: 1, passed: 0, failed: 0, unverified: 1 }) })));
      check(
        maKinds({ modelVerify: mvOf({ tried: 3, passed: 0, failed: 1, unverified: 2 }) }).join() === 'modelVerifyFailed',
        '状态条：两种同时在场只报可处置的那一句（同一个回执报两遍会把人引去查错方向）',
        JSON.stringify(maKinds({ modelVerify: mvOf({ tried: 3, passed: 0, failed: 1, unverified: 2 }) })));
      check(
        maKinds({ modelRoles: mrOf({}), modelVerify: null }).join() === '' &&
          maKinds({ modelRoles: mrOf({}) }).join() === '',
        '状态条：没跑过自证（null / 缺块）不是降级——"还没问过"与"问过并且没过"是两句话',
        JSON.stringify(maKinds({ modelRoles: mrOf({}), modelVerify: null })));
      check(
        maKinds({ modelRoles: mrOf({ configured: 1, byRole: [mrRole('看图', { resolved: true }), mrRole('主', { hasConsumer: true }), mrRole('轻量')] }) }).join() === 'modelRoleNoConsumer',
        '状态条：配了但那一档没有调用点要说一句（配了没人用不算生效，这是用户能自己处置的事）',
        JSON.stringify(maKinds({ modelRoles: mrOf({ configured: 1, byRole: [mrRole('看图', { resolved: true }), mrRole('主', { hasConsumer: true }), mrRole('轻量')] }) })));
      check(
        maKinds({ modelRoles: mrOf({}) }).join() === '' &&
          maKinds({ modelRoles: mrOf({ configured: 3, byRole: [mrRole('主', { hasConsumer: true, resolved: true }), mrRole('看图', { resolved: true }), mrRole('轻量', { resolved: true })] }) }).join() === 'modelRoleNoConsumer',
        '状态条：三档都没配 ⇒ 不说（那是默认形状）；三档都配了 ⇒ 点出两档没人用（数由实况算，不写死）',
        JSON.stringify(maKinds({ modelRoles: mrOf({ configured: 3, byRole: [mrRole('主', { hasConsumer: true, resolved: true }), mrRole('看图', { resolved: true }), mrRole('轻量', { resolved: true })] }) })));
      check(
        maKinds({ modelVerify: mvOf({ failed: '2', unverified: '1' }) }).join() === '',
        '状态条：字符串数字不当数（不猜、不静默转换，与存储 / 知识包那两侧同一把尺子）',
        JSON.stringify(maKinds({ modelVerify: mvOf({ failed: '2', unverified: '1' }) })));
      check(
        maKinds(null).join() === '' && maKinds(undefined).join() === '' && maKinds([]).join() === '',
        '状态条：整段实况没取到时这一族一句都不说（那次失败归存储侧的「状态未知」，不许报两遍）',
        JSON.stringify(maKinds(null)));
      check(
        maKinds({ modelVerify: mvOf({ tried: 1, passed: 0, failed: 1 }) }, { ...statusDecl, texts: { ...statusDecl.texts, modelVerifyFailed: '' } }).join() === '',
        '状态条：删掉那句文案就是不显示那一条（证明话确实来自声明）',
        JSON.stringify(maKinds({ modelVerify: mvOf({ tried: 1, passed: 0, failed: 1 }) }, { ...statusDecl, texts: { ...statusDecl.texts, modelVerifyFailed: '' } })));
      check(
        !statusApi.modelAccessChips({ modelVerify: mvOf({ tried: 1, passed: 0, failed: 1 }) }, null).length,
        '状态条：没有声明就没有这句话（与存储那侧同一条纪律）',
        JSON.stringify(statusApi.modelAccessChips({ modelVerify: mvOf({ tried: 1, passed: 0, failed: 1 }) }, null)));
      /* 判据有牙的双向变异证明（C-023）：不改磁盘上的源码，而是把 status.js 的源码在内存里
       * 改坏 / 改成等效写法，再拿**同一把外部的尺子**去量。尺子是一张手写的期望表——
       * 期望值由闸门作者按纪律写死，不从 status.js 自己的输出反推（否则就是问法官判得对不对）。
       *   ① 故意做错 ⇒ 必须违反期望（证明这些断言不是空证书）；
       *   ② 写法抖动、语义等效 ⇒ 必须全部符合（证明判据没和实现细节焊死，不制造偶发红）。
       * 为什么要在闸门里做而不是"提交前手工跑一遍"：手工跑的证据不随代码复现，
       * 下一个改 status.js 的人不会有任何东西保证它仍被验过。 */
      const ruler = [
        ['拿不到 store 就得说「状态未知」', {}, statusDecl, ['unknown']],
        ['仅内存模式必须说', { store: storeOf({ persist: false }) }, statusDecl, ['persistOff']],
        ['有读不出的文件就点名份数', { store: storeOf({ unreadable: 2, unreadableIds: ['ds_a', 'ds_b'] }) }, statusDecl, ['unreadable']],
        ['最近一次落盘失败要说出来', { store: storeOf({ lastWriteError: 'EPERM: operation not permitted' }) }, statusDecl, ['writeError']],
        ['一切正常只说一句', { store: storeOf() }, statusDecl, ['ok']],
        ['坏文件是 0 就真是 0，不许写成「0 份读不出」', { store: storeOf({ unreadable: 0 }) }, statusDecl, ['ok']],
        ['18/20 且声明阈值 gap=2 ⇒ 提示接近上限', { store: storeOf({ datasets: 18 }) }, statusDecl, ['nearMax']],
        ['同一份实况把声明阈值改成 0 ⇒ 还不算接近', { store: storeOf({ datasets: 18 }) }, { ...statusDecl, nearMaxGap: 0 }, ['ok']],
        ['上限给成 0 ⇒ 不编造「快满了」', { store: storeOf({ datasets: 18, max: 0 }) }, statusDecl, ['ok']],
        ['份数缺失 ⇒ 一句都不说（缺就是缺，不是 0）', { store: { persist: true, max: 20 } }, statusDecl, []],
      ];
      const kindsOf = (lib, health, decl) => {
        const chips = lib.storeChips(health, decl);
        // 比"种类序列"而不是 join 整个对象：直接 join 会得到 [object Object]，
        // 而空数组的 join 恰好是 ''——写错映射时"什么都不说"这一条会白送一个绿灯。
        return { seq: chips.map((c) => c.kind).join(), len: chips.length };
      };
      /* 批 M-5：知识包那四条上同一把外部尺子。期望表仍由本闸门按纪律手写，
       * 不从 status.js 的输出反推——"判据自己给自己出证书"是 C-023 明令拦掉的形状。 */
      const knRuler = [
        ['正常安装一句都不说', { knowledge: knOf() }, statusDecl, []],
        ['拒收要报份数', { knowledge: knOf({ rejected: 2 }) }, statusDecl, ['knowledgeRejected']],
        ['零拒收就是零，不许报成"有包被拒"', { knowledge: knOf({ rejected: 0 }) }, statusDecl, []],
        ['没带包与包被拒是两句话', { knowledge: knOf({ total: 0, builtin: 0 }) }, statusDecl, ['knowledgeMissing']],
        ['全被拒时只说拒收那一句', { knowledge: knOf({ total: 0, builtin: 0, rejected: 3 }) }, statusDecl, ['knowledgeRejected']],
        ['用户目录有份数要说一句', { knowledge: knOf({ extra: 2, total: 8 }) }, statusDecl, ['knowledgeExtra']],
        ['块缺失只说"未上报"', {}, statusDecl, ['knowledgeUnknown']],
        ['整段实况没取到 ⇒ 这一族不重复占一格', null, statusDecl, []],
        ['清空那条文案就不显示半句', { knowledge: knOf({ rejected: 1 }) },
          { ...statusDecl, texts: { ...statusDecl.texts, knowledgeRejected: '' } }, []],
      ];
      /* 批 M-6 第四段：模型角色 / 自证那三句上同一把外部尺子（期望仍由闸门作者按纪律手写，
       * 不从 status.js 的输出反推）。 */
      const maRuler = [
        ['全过就一句都不说', { modelRoles: mrOf({}), modelVerify: mvOf({}) }, statusDecl, []],
        ['有候选没过 ⇒ 点名份数', { modelRoles: mrOf({}), modelVerify: mvOf({ tried: 2, passed: 0, failed: 2 }) }, statusDecl, ['modelVerifyFailed']],
        ['只有"没能验" ⇒ 单独一句，不并进"坏了"', { modelVerify: mvOf({ tried: 1, passed: 0, failed: 0, unverified: 1 }) }, statusDecl, ['modelVerifyUnverified']],
        ['两种同时在场 ⇒ 只报可处置的那句', { modelVerify: mvOf({ tried: 3, passed: 0, failed: 1, unverified: 2 }) }, statusDecl, ['modelVerifyFailed']],
        ['没跑过自证不是降级', { modelRoles: mrOf({}), modelVerify: null }, statusDecl, []],
        ['三档都没配 ⇒ 默认形状，不说', { modelRoles: mrOf({}), modelVerify: null }, statusDecl, []],
        ['配了但没消费者的档要点名', { modelRoles: mrOf({ configured: 1, byRole: [mrRole('看图', { resolved: true }), mrRole('主', { hasConsumer: true }), mrRole('轻量')] }), modelVerify: null }, statusDecl, ['modelRoleNoConsumer']],
        ['字符串数字不当数', { modelVerify: mvOf({ failed: '2' }) }, statusDecl, []],
        ['整段实况没取到 ⇒ 这一族不重复占一格', null, statusDecl, []],
        ['清空那条文案就不显示半句', { modelVerify: mvOf({ tried: 1, passed: 0, failed: 1 }) },
          { ...statusDecl, texts: { ...statusDecl.texts, modelVerifyFailed: '' } }, []],
      ];
      const violations = (lib) => {
        const out = [];
        for (const [label, health, decl, want] of ruler) {
          const got = kindsOf(lib, health, decl);
          if (got.seq !== want.join() || got.len !== want.length) out.push(label);
        }
        for (const [label, health, decl, want] of knRuler) {
          // 判据整体缺席时也要被判红：尺子不能因为"这一族还没实现"就白送绿灯。
          const chips = typeof lib.knowledgeChips === 'function'
            ? lib.knowledgeChips(health, decl) : [{ kind: 'no-api' }];
          if (chips.map((c) => c.kind).join() !== want.join() || chips.length !== want.length) {
            out.push(`知识包：${label}`);
          }
        }
        for (const [label, health, decl, want] of maRuler) {
          const chips = typeof lib.modelAccessChips === 'function'
            ? lib.modelAccessChips(health, decl) : [{ kind: 'no-api' }];
          if (chips.map((c) => c.kind).join() !== want.join() || chips.length !== want.length) {
            out.push(`模型接入：${label}`);
          }
        }
        return out;
      };
      const withMutation = (from, to) => {
        if (!statusSrc.includes(from)) {
          throw new Error(`变异落空：status.js 里找不到「${from}」——改不动的变异等于没做变异（C-023 空证书）`);
        }
        const win = {};
        new Function('window', statusSrc.replace(from, to))(win);
        return win.InsightStatus;
      };
      check(
        violations(statusApi).length === 0,
        `状态条：外部尺子（手写的 ${ruler.length + knRuler.length + maRuler.length} 条期望，含知识包 ${knRuler.length} 条、模型接入 ${maRuler.length} 条）在真实判据上全部成立`,
        violations(statusApi).join(' | '),
      );
      /* 尺子自检：两种"哑判据"都必须被判红——永远沉默、和永远报平安。
       * 少了这条自检，上面那句"全部成立"可能只是期望表本身抓不住东西（空证书）。 */
      check(
        violations({ storeChips: () => [] }).length > 0 && violations({ storeChips: () => [{ kind: 'ok' }] }).length > 0,
        '状态条：尺子自检——什么都不说的判据、和永远说「正常」的判据都得被判红',
        `沉默判据违反 ${violations({ storeChips: () => [] }).length} 条 / 报平安判据违反 ${violations({ storeChips: () => [{ kind: 'ok' }] }).length} 条`,
      );
      for (const [title, from, to] of [
        ['把「状态未知」那句话删掉——降级重新变隐形', 'if (unknown) out.push(unknown);', ''],
        ['把接近上限的阈值写死成 2——不再听声明的 gap', "typeof decl.nearMaxGap === 'number' ? decl.nearMaxGap : 0", '2'],
        ['把"有坏文件"放宽成"给了这字段就行"——0 也报警', 'if (bad !== null && bad > 0)', 'if (bad !== null)'],
        ['把"有包被拒"放宽成"给了这字段就行"——0 也报警', 'if (rejected !== null && rejected > 0) {', 'if (rejected !== null) {'],
        ['把「未上报」那句删掉——旧 payload 没带 knowledge 块时重新变隐形', 'return unknown ? [unknown] : [];', 'return [];'],
        ['把"没带包"那一格取消——total=0 时保持沉默', 'if (total !== null && total === 0 && !(rejected !== null && rejected > 0)) {', 'if (false) {'],
        ['实况守卫的判据反了（非数组就整族沉默）——"未上报"与拒收一起咽掉', "typeof health !== 'object' || Array.isArray(health)) return [];", "typeof health !== 'object' || !Array.isArray(health)) return [];"],
        ['把"没能验"并进"没过"那一格——三态又并档，用户按服务商故障去查', '} else if (unverified !== null && unverified > 0) {', '} if (false) {'],
        ['把"没过"的数换成"试了几个"——全过的轮次从此常驻一条警告', 'const failed = count(verify.failed);', 'const failed = count(verify.tried);'],
        ['把"配了没消费者"的判定反了（有消费者的那档被点名，真缺的那档沉默）', 'r.resolved === true && r.hasConsumer === false', 'r.resolved === true && r.hasConsumer === true'],
      ]) {
        check(
          violations(withMutation(from, to)).length > 0,
          `状态条：变异方向①（故意做错）会被抓住——${title}`,
          '改坏了却仍全绿：说明尺子是空的',
        );
      }
      for (const [title, from, to] of [
        ['取整写成 trunc（本判据已排除负数，语义相同）', 'Math.floor(value)', 'Math.trunc(value)'],
        ['判断写成 >= 1（整数上等价，只是写法不同）', 'if (bad !== null && bad > 0)', 'if (bad !== null && bad >= 1)'],
        ['把接近上限的算式挪项并交换条件顺序', 'const nearMax = n !== null && max !== null && max > 0 && n >= max - gap;', 'const nearMax = max !== null && n !== null && max > 0 && n + gap >= max;'],
        ['知识包份数的判断写成 >= 1（整数上等价）', 'if (extra !== null && extra > 0) {', 'if (extra !== null && extra >= 1) {'],
        ['rejected 换成"缺失先挡一下"的写法（undefined 本来也判 null）', 'const rejected = count(kn.rejected);', 'const rejected = kn.rejected === undefined ? null : count(kn.rejected);'],
        ['failed 判断写成 >= 1（整数上等价，只是写法不同）', 'if (failed !== null && failed > 0) {', 'if (failed !== null && failed >= 1) {'],
        ['没消费者的档数改成 reduce 累加（同一个集合，语义相同）', 'roles.byRole.filter((r) => r && r.resolved === true && r.hasConsumer === false).length', 'roles.byRole.reduce((n, r) => n + (r && r.resolved === true && r.hasConsumer === false ? 1 : 0), 0)'],
      ]) {
        check(
          violations(withMutation(from, to)).length === 0,
          `状态条：变异方向②（等效抖动）不误伤——${title}`,
          `等效写法却被判红：${violations(withMutation(from, to)).join(' | ')}`,
        );
      }
      check(
        statusApi.count(-1) === null && statusApi.count(NaN) === null && statusApi.count('9') === null && statusApi.count(9.7) === 9,
        '状态条：判据只收"像个数"的值（负数/NaN/字符串数字都判为不可得，不许静默转换）',
        [statusApi.count(-1), statusApi.count(NaN), statusApi.count('9'), statusApi.count(9.7)].join(' / '),
      );
      for (const [title, needle, source] of [
        ['胶囊由判据生成，界面不自己判严重程度', 'window.InsightStatus.storeChips', js],
        ['知识包读数也由判据生成（份数是引擎报的，界面不自己数文件）', 'window.InsightStatus.knowledgeChips', js],
        ['探活取回的结果进 state.health（失败就是 null，交给判据说话）', 'state.health = health', js],
        ['开页就取一次实况（不等有人主动盘点）', 'refreshStoreStatus();', js],
        ['导入/采用之后刷新（份数与落盘失败都是那时才变的）', '// 导入是唯一致使存储实况变化的动作', js],
        ['数据集胶囊补「行×列」（只报编号说不清用的是谁）', 'datasetNote(info, decl)', js],
        ['数据集前缀来自声明（没声明就不显示前缀）', 'decl.datasetPrefix', js],
        ['状态条容器在 index.html 里预留（判据有地方画）', 'id="stateStore"', html],
        ['三种级别各有配色', '.chip--danger', css],
        ['警示级别用既有 token（不自造色值，C-017）', '.chip--warn', css],
        ['胶囊组用 display:contents 参与父级排版（不多包一层盒）', '.chipgroup', css],
      ]) {
        check(source.includes(needle), `状态条：${title}`, `缺少 ${needle}`);
      }
    }

    /* 12) 布局的高度权威（窄屏面板重叠的根因；浏览器量测实证，见 D5-T-020）
     *     两条纪律都能在不启动浏览器的前提下判掉，所以进闸门而不是只写进文档：
     *       A. 工作区/面板不许按视口像素**猜**高度（calc(100vh - 固定值) 那一类）。
     *          猜的是顶栏 + 留白的总高，顶栏一换行猜值就失真：面板比自己所在行长出来，
     *          直接画到下一行的面板上（900×700 实测重叠 71px，且六道闸门全绿）。
     *       B. 凡改 .workbench 的列数，必须同时给出行（minmax(0, …)）。
     *          行定高，面板的百分比上限才有对象；只改列不改行 = 高度权威掉回内容，换档即复发。
     *     尺子来自 CSS 文本本身（不是界面运行结果），三条判据各配反向自证（C-023）。 */
    const cssBlocks = (source) => {
      const src = source.replace(/\/\*[\s\S]*?\*\//g, ''); // 注释里可以写反面写法，判据不许被文档骗
      const out = [];
      for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        out.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
      }
      return out;
    };
    const heightGuesses = (source) => cssBlocks(source)
      .filter((b) => /\.(workbench|panel)\b/.test(b.sel))
      .flatMap((b) => b.body
        .split(';')
        .map((d) => d.trim())
        .filter((d) => /^(max-height|min-height|height)\s*:/i.test(d) && /vh|calc\s*\(/i.test(d))
        .map((d) => `${b.sel} { ${d} }`));
    const columnBreaksWithoutRows = (source) => cssBlocks(source)
      .filter((b) => /\.workbench\b/.test(b.sel)
        && /grid-template-columns\s*:/i.test(b.body)
        && !/grid-template-rows\s*:[^;]*minmax\(\s*0/i.test(b.body))
      .map((b) => b.sel);
    const panelCappedToRow = (source) => cssBlocks(source).some((b) => b.sel === '.panel'
      && /max-height\s*:\s*100%/i.test(b.body));
    const bodyScrolls = (source) => cssBlocks(source).some((b) => /\.panel__body\b/.test(b.sel)
      && /overflow\s*:\s*auto/i.test(b.body) && /min-height\s*:\s*0/i.test(b.body));

    check(
      heightGuesses(css).length === 0,
      '高度权威：工作区/面板不按视口像素猜高度（顶栏换行时猜值必失真）',
      heightGuesses(css).slice(0, 3).join(' | '),
    );
    check(
      heightGuesses('.panel--catalog {\n  max-height: calc(100vh - 210px);\n}').length === 1,
      '高度权威自检：把历史上那行猜高度的写法放回去，判据必须抓到（否则是空证书）',
      '判据失效（空证书）',
    );
    check(
      columnBreaksWithoutRows(css).length === 0,
      '高度权威：每个改 .workbench 列数的规则都同时声明了行（minmax(0, …)）',
      `只改列没给行：${columnBreaksWithoutRows(css).join(' | ')}`,
    );
    check(
      columnBreaksWithoutRows('@media (max-width: 900px) { .workbench { grid-template-columns: 1fr; } }').length === 1,
      '高度权威自检：新增一个只改列数的断点必须被抓到（断点是最容易漏带行的地方）',
      '判据失效（空证书）',
    );
    check(
      columnBreaksWithoutRows('.workbench { grid-template-columns: 1fr; grid-template-rows: auto auto; }').length === 1,
      '高度权威自检：给了行但行里没有 minmax(0, …) 同样要被抓到（"写了行"不等于"行能顶住内容"）',
      '判据失效（空证书）',
    );
    /* 反向自证：`auto minmax(0, 1fr)`（切换条那一行是 auto）是完全合法的写法，早先的判据
     * 只认"以 minmax(0 开头"的值，把这条误伤过一次——纪律问的是"面板落进的行有没有下限 0"，
     * 不是"minmax 写在第几个位置"。 */
    check(
      columnBreaksWithoutRows('.workbench.panes-on { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }').length === 0,
      '高度权威自检反向也成立：行列表里位置靠后的 minmax(0, 1fr) 一样算数（判据不挑写法）',
      '等效写法却被判红（误伤：本轮就踩在单栏断点上）',
    );
    check(
      panelCappedToRow(css) && bodyScrolls(css),
      '高度权威：面板有百分比上限（顶到所在行）且面板体自己滚——两半都在，行高才真的传得下去',
      `cap=${panelCappedToRow(css)} scroll=${bodyScrolls(css)}`,
    );
    const cssWithoutCap = css.replace(/(\.panel \{[^}]*?)max-height: 100%;/, '$1');
    if (cssWithoutCap === css) {
      throw new Error('变异落空：改不动 app.css 里 .panel 的 max-height——改不动的变异等于没做变异（C-023 空证书）');
    }
    check(
      panelCappedToRow(css) && !panelCappedToRow(cssWithoutCap),
      '高度权威自检：删掉 .panel 的 max-height: 100% 后锚点必须判红（证明锚点不是恒真）',
      '变异落空或锚点恒真',
    );

    /* 13) 删除类动作的判据（判据在 remove.js，开关与文案在 hints.js 的 CONSOLE_REMOVE）。
     *     宿主第一条**不可逆**能力，界面跟着要做的三件事全都属于判断而不是排版：
     *       ① 这条结果算不算"删掉了一份数据"（决定要不要把记账失效掉）；
     *       ② 删掉的是不是当前正拿着的那份（决定顶栏胶囊清不清）；
     *       ③ 这条能力危不危险（决定表单顶部要不要先警告一句）。
     *     三条都在不启浏览器的前提下求值，并且都配反向自证与"没声明就不启用"。 */
    const removeSrc = readSource(path.join(CONSOLE_DIR, 'remove.js'));
    const removeWindow = {};
    new Function('window', removeSrc)(removeWindow);
    const removeApi = removeWindow.InsightRemove;
    const removeDecl = hintsWindow.CONSOLE_REMOVE;
    check(
      !!removeApi && typeof removeApi.isRemoval === 'function' && typeof removeApi.removesCurrent === 'function' && typeof removeApi.dangerNote === 'function',
      '删除动作：remove.js 暴露 InsightRemove 的三个判据供闸门求值',
      '取不到判据函数（失效动作就只能靠浏览器验）',
    );
    check(
      !!removeDecl && typeof removeDecl.flag === 'string' && !!removeDecl.flag && typeof removeDecl.idKey === 'string' && !!removeDecl.idKey && !!removeDecl.note && !!removeDecl.dangerNote,
      '删除动作：提示层声明了 CONSOLE_REMOVE 的键名与两句文案（没声明 = 界面不认删除）',
      JSON.stringify(removeDecl),
    );
    check(
      html.includes('<script src="./remove.js"></script>') && html.indexOf('./remove.js') < html.indexOf('./app.js'),
      '删除动作：index.html 在 app.js 之前载入 remove.js（顺序错了界面静默不失效）',
      '脚本缺失或排在 app.js 之后',
    );
    if (removeApi && removeDecl) {
      const removed = { deleted: true, datasetId: 'ds_a1', remaining: 0, fileRemoved: true };
      /* 外部尺子（M3-C-023）：期望由这里手写，不从被检模块反推。
       * 每行第三个字段是「拿某个判据去跑这一行」——输入固定在这行里，
       * 换判据（真实实现 / 哑判据 / 变异体）时**绝不能再从标签猜输入**：
       * 猜出来的尺子会把"负例行"跑成正例输入，于是等效抖动也被判红，
       * 而故意做错的变异也可能因为猜错输入而"被抓到"——两个方向同时失真。 */
      const DECL = removeDecl;
      const ruler = [
        ['真实删除回执 ⇒ 算删除', (lib) => lib.isRemoval(removed, DECL), true],
        ['deleted 是字符串 "true" ⇒ 不算（只认真布尔）', (lib) => lib.isRemoval({ deleted: 'true', datasetId: 'ds_a1' }, DECL), false],
        ['deleted 是 1 / truthy ⇒ 不算', (lib) => lib.isRemoval({ deleted: 1, datasetId: 'ds_a1' }, DECL), false],
        ['普通结果（没有 deleted 键）⇒ 不算', (lib) => lib.isRemoval({ datasetId: 'ds_a1', rows: 3 }, DECL), false],
        ['deleted=true 但编号是空串 ⇒ 不算（按下去只会把空编号带给下一步）', (lib) => lib.isRemoval({ deleted: true, datasetId: '   ' }, DECL), false],
        ['deleted=true 但编号是数字 ⇒ 不算', (lib) => lib.isRemoval({ deleted: true, datasetId: 123 }, DECL), false],
        ['结果是数组 / null ⇒ 不算', (lib) => (lib.isRemoval([removed], DECL) || lib.isRemoval(null, DECL)), false],
        ['没声明 ⇒ 一律不算（删掉 CONSOLE_REMOVE 就是真的关掉这个动作）', (lib) => (lib.isRemoval(removed, null) || lib.isRemoval(removed, {})), false],
        ['删的是当前这份 ⇒ removesCurrent 为真', (lib) => lib.removesCurrent(removed, DECL, 'ds_a1'), true],
        ['删的是别的编号 ⇒ 不动顶栏', (lib) => lib.removesCurrent(removed, DECL, 'ds_b2'), false],
        ['当前没有数据集 ⇒ 不报"已清除"', (lib) => lib.removesCurrent(removed, DECL, null), false],
        ['不是删除结果时 removesCurrent 必须为假（不因编号撞对就冒充删除）', (lib) => lib.removesCurrent({ datasetId: 'ds_a1' }, DECL, 'ds_a1'), false],
        ['声明了 confirmRequired ⇒ 给出一句危险提示', (lib) => lib.dangerNote({ confirmRequired: true }, DECL), 'string'],
        ['没声明危险的普通能力 ⇒ 不给提示（界面不替能力宣布危险）', (lib) => lib.dangerNote({ method: 'insight_summarize_dataset' }, DECL), null],
        ['confirmRequired 是字符串 "true" ⇒ 不当危险（声明只认真布尔）', (lib) => lib.dangerNote({ confirmRequired: 'true' }, DECL), null],
        ['声明里没有文案 ⇒ 宁可不显示也不挤半成品句子', (lib) => lib.dangerNote({ confirmRequired: true }, { flag: 'deleted', idKey: 'datasetId' }), null],
        ['能力整个缺失 ⇒ 不报错、给 null', (lib) => lib.dangerNote(null, DECL), null],
        /* D5-T-197 三级风险：riskLevel 优先于 confirmRequired */
        ['riskLevel=medium ⇒ 给危险提示（与 confirmRequired:true 同效果）', (lib) => lib.dangerNote({ riskLevel: 'medium' }, DECL), 'string'],
        ['riskLevel=high ⇒ 给危险提示（高危也触发）', (lib) => lib.dangerNote({ riskLevel: 'high' }, DECL), 'string'],
        ['riskLevel=low ⇒ 不给提示（低风险不触发）', (lib) => lib.dangerNote({ riskLevel: 'low' }, DECL), null],
        ['riskLevel 优先：riskLevel=low + confirmRequired=true ⇒ 不给提示（riskLevel 说了算）', (lib) => lib.dangerNote({ riskLevel: 'low', confirmRequired: true }, DECL), null],
      ];
      const mismatches = (lib) =>
        ruler
          .filter(([, run, want]) => {
            const v = run(lib);
            return !(v === want || (want === 'string' && typeof v === 'string' && v.trim().length > 0));
          })
          .map(([label]) => label);
      const broken = mismatches(removeApi);
      check(broken.length === 0, `删除动作：外部尺子（手写的 ${ruler.length} 条期望）在真实判据上全部成立`, broken.join(' | '));
      /* 尺子自检：一条"永远说这是删除、永远报危险"的哑判据必须被判红——
       * 否则上面那句"全部成立"是空证书（尺子对任何实现都给绿）。 */
      check(
        mismatches({ isRemoval: () => true, removesCurrent: () => true, dangerNote: () => '只要跑到我就报危险' }).length >= 3,
        '删除动作：尺子自检——把所有结果都判成删除的哑判据必须被判红',
        '期望表抓不住哑判据（空证书）',
      );
      /* 反向自检：一条"永远说不是删除"的哑判据也必须被判红——
       * 只在"全判成删除"这一个方向自检的尺子，漏掉的是另一半。 */
      check(
        mismatches({ isRemoval: () => false, removesCurrent: () => false, dangerNote: () => null }).length >= 2,
        '删除动作：尺子自检反向也成立——把所有结果都判成"不是删除"同样得红',
        '期望表抓不住永假判据（空证书）',
      );
      const withMutation = (from, to) => {
        if (!removeSrc.includes(from)) {
          throw new Error(`变异落空：remove.js 里找不到「${from}」——改不动的变异等于没做变异（C-023 空证书）`);
        }
        if (from === to) throw new Error(`变异没改动任何东西：「${from}」换成的是同一串`);
        const win = {};
        new Function('window', removeSrc.replace(from, to))(win);
        return win.InsightRemove;
      };
      for (const [title, from, to, expectLabel] of [
        ['把"必须真是 true"放宽成任意真值', 'if (result[flag] !== true) return false;', 'if (!result[flag]) return false;', 'deleted 是字符串 "true" ⇒ 不算（只认真布尔）'],
        ['编号只判存在、不判类型', "return typeof id === 'string' && !!id.trim();", 'return !!id;', 'deleted=true 但编号是数字 ⇒ 不算'],
        [
          '键名硬编码成删除回执的形状（删掉声明也照样判）',
          "    const flag = keyOf(decl, 'flag');\n    const idKey = keyOf(decl, 'idKey');\n    if (!flag || !idKey) return false;",
          "    const flag = 'deleted';\n    const idKey = 'datasetId';",
          '没声明 ⇒ 一律不算（删掉 CONSOLE_REMOVE 就是真的关掉这个动作）',
        ],
        ['危险提示不看能力声明（只看界面有没有文案）', "    const risk = cap.riskLevel || (cap.confirmRequired === true ? 'medium' : 'low');\n    if (risk !== 'medium' && risk !== 'high') return null;", '', '没声明危险的普通能力 ⇒ 不给提示（界面不替能力宣布危险）'],
      ]) {
        const red = mismatches(withMutation(from, to));
        check(
          red.length > 0,
          `删除动作：变异方向①（故意做错）会被抓住——${title}`,
          '改坏了却仍全绿：说明尺子是空的',
        );
        /* 还要红在**对的那一行**：只要求"变红"，可能靠的是猜出来的输入或误伤，
         * 尺子看着有牙其实咬的是别处。 */
        check(
          red.includes(expectLabel),
          `删除动作：变异「${title}」让该当的那条期望变红（不是碰巧红在别的行）`,
          `实际变红：${red.join(' | ') || '（无）'}`,
        );
      }
      for (const [title, from, to] of [
        ['空白判定写成显式长度比较（语义相同）', "return typeof id === 'string' && !!id.trim();", "return typeof id === 'string' && id.trim().length > 0;"],
        ['声明里的空串判断换成显式比较（语义相同）', "return typeof v === 'string' && v.trim() ? v : null;", "return typeof v === 'string' && v.trim().length > 0 ? v : null;"],
        ['把 decl 的存在性检查换成显式比较（等价写法）', 'if (!decl) return false;', 'if (decl === undefined || decl === null) return false;'],
      ]) {
        const red = mismatches(withMutation(from, to));
        check(
          red.length === 0,
          `删除动作：变异方向②（等效抖动）不误伤——${title}`,
          `等效写法却被判红：${red.join(' | ')}`,
        );
      }
      /* 界面确实把判据用起来了吗？取那段代码的**整块**来看，不看单行文本是否存在——
       * "文件里出现过 setDataset(null)" 不能证明它出现在删除分支里。 */
      const anchor = 'isRemoval(result, window.CONSOLE_REMOVE)) {';
      const at = js.indexOf(anchor);
      if (at < 0) throw new Error(`结构锚点找不到：app.js 里没有「${anchor}」——删除失效动作没接进执行流程`);
      const tail = js.slice(at + anchor.length);
      const cut = tail.indexOf('\n      }');
      if (cut < 0) throw new Error('结构锚点收不住：删除分支没有以 6 空格缩进的收尾大括号——判据无法定位这一块');
      const branch = tail.slice(0, cut);
      check(
        branch.includes('setDataset(null)') && branch.includes('renderForm()') && branch.includes('refreshStoreStatus()') && branch.includes('toast('),
        '删除动作：删除分支里同时做了清记账、重建表单（把 confirm 重新上膛）、刷新状态条、给用户一句话',
        `该分支内容：${branch.replace(/\s+/g, ' ').slice(0, 200)}`,
      );
      check(
        /if \(isCurrent\)/.test(branch),
        '删除动作：只有删掉当前那份才清顶栏（删别的编号不该把用户的当前数据集抹掉）',
        `该分支内容：${branch.replace(/\s+/g, ' ').slice(0, 200)}`,
      );
      const negativeBranch = branch.replace('setDataset(null)', '');
      check(
        branch.includes('setDataset(null)') && !negativeBranch.includes('setDataset(null)'),
        '删除动作：上述判据有牙——从分支里删掉清记账那一行就会判红（不是恒真锚点）',
        '判据失效（空证书）',
      );
      check(
        js.includes('params[name] = node.checked'),
        '删除动作：勾选框交出的是布尔值（不是字符串 "true"，后者会被确认闸门挡在门外）',
        'collectParams 里没有 checkbox → boolean 的取值路径',
      );
    }
    const dangerBlock = (css.match(/\.param__danger\s*\{([^}]*)\}/) || ['', ''])[1];
    check(
      !!dangerBlock && /var\(--danger\)/.test(dangerBlock) && !/#[0-9a-fA-F]{3,6}\b|rgba?\(|hsla?\(/.test(dangerBlock),
      '删除动作：危险提示的样式存在且色源只用 :root token（C-017：组件里不写字面量颜色）',
      `实际：${dangerBlock.replace(/\s+/g, ' ').trim().slice(0, 160) || '没有 .param__danger 规则'}`,
    );
    check(
      /\.param__danger\s*\{[^}]*color:\s*#[0-9a-fA-F]{6}/.test('.param__danger {\n  color: #ff0000;\n}'),
      '删除动作：上一条有牙——把字面量颜色写回去就会被抓到',
      '判据失效（空证书）',
    );
    check(
      js.includes('window.InsightRemove.dangerNote(cap, window.CONSOLE_REMOVE)'),
      '删除动作：表单顶部的危险提示由判据给句子（界面不自己编文案，也不自己判危险）',
      'app.js 未使用 dangerNote 判据',
    );

    /* 浏览器实测抓到的那一类缺陷（不只在删除这一处）：组件用 .hidden 收起，
     * 但作者样式里的 display 优先级高于浏览器默认的 [hidden]{display:none}，
     * 于是"属性生效、视觉上没生效"——删除当前数据集后，顶栏仍把已删编号摆在屏幕上。
     * 这条判据把整类问题关在**一条全局规则**里：逐个组件补 `.chip[hidden]` 的话，
     * 下一个带 display 的组件照样会漏（而且静态检查也数不清有多少个）。
     * 判据必须**扫全部规则**找守卫：早期版本锚定"文件开头那条"，结果把守卫挪到别处
     * 就判红——那是抖动写法被误伤，不是缺陷。 */
    const blocks = (source) => {
      const found = [];
      const re = /([^{}]+)\{([^{}]*)\}/g;
      let hit = null;
      while ((hit = re.exec(source))) found.push({ sel: hit[1].trim(), body: hit[2] });
      return found;
    };
    const hiddenGuards = blocks(css).filter((b) => /\[hidden\]/.test(b.sel) && /display:\s*none\s*!important/.test(b.body));
    check(
      hiddenGuards.length >= 1,
      '隐藏守卫：app.css 有一条全局 [hidden]{display:none !important}（作者样式的 display 不许让 hidden 失效）',
      `扫到 ${blocks(css).length} 条规则，其中带 [hidden] 且给 display:none !important 的：${hiddenGuards.length} 条`,
    );
    check(
      hiddenGuards.length === 1,
      '隐藏守卫：全局守卫只有一条（多条 = 有人在别处另起一套口径，迟早互相覆盖）',
      `实际 ${hiddenGuards.length} 条`,
    );
    /* 有牙①：去掉 !important（回到"作者样式能盖掉它"的现实）必须判红。 */
    const noImportant = css.replace(/(\[hidden\]\s*\{\s*display:\s*none)\s*!important/, '$1');
    check(
      noImportant !== css && !blocks(noImportant).some((b) => /\[hidden\]/.test(b.sel) && /display:\s*none\s*!important/.test(b.body)),
      '隐藏守卫自检：去掉 !important 后判据必须判红（浏览器里就是被 .chip 的 display 盖掉的）',
      '变异落空或判据恒真',
    );
    /* 有牙②：把守卫挪到文件末尾——锚点式判据会误伤，扫描式不会。这条同时自证判据不挑写法。 */
    const guardText = css.match(/\[hidden\]\s*\{[^}]*\}/)[0];
    const moved = css.replace(guardText, '/* 守卫挪走 */').trim() + '\n\n' + guardText + '\n';
    check(
      blocks(moved).some((b) => /\[hidden\]/.test(b.sel) && /display:\s*none\s*!important/.test(b.body)),
      '隐藏守卫自检：把守卫挪到文件末尾仍判绿（判据扫全部规则，不是锚定"第一条"）',
      '等效写法却被判红（判据挑写法）',
    );
    /* 第二道：清记账时把陈旧文本一起抹掉——即使哪天又冒出个能盖住守卫的写法，
     * 屏幕上也读不出那个已经不存在的编号（读屏同理）。 */
    const clearAnchor = 'chip.hidden = true;';
    const clearAt = js.indexOf(clearAnchor);
    if (clearAt < 0) throw new Error(`结构锚点找不到：app.js 的 setDataset 里没有「${clearAnchor}」——收起胶囊的动作不在这条路径上了`);
    const clearBlock = js.slice(clearAt + clearAnchor.length, js.indexOf('\n    }', clearAt));
    check(
      clearBlock.includes("$('#stateDatasetId').textContent = '';") && clearBlock.includes("$('#stateDatasetLabel').textContent = '';"),
      '删除动作：收起胶囊的同时清掉陈旧文本（不只设属性——属性可能被样式盖掉，文本没地方被盖）',
      `该分支内容：${clearBlock.replace(/\s+/g, ' ').trim().slice(0, 180)}`,
    );
    check(
      !clearBlock.replace("$('#stateDatasetId').textContent = '';", '').includes("$('#stateDatasetId').textContent = ''"),
      '删除动作：上一条有牙——把清编号那一行去掉就会判红（不是恒真锚点）',
      '判据失效（空证书）',
    );

    /* 14) 窄屏单栏切换（判据在 panes.js，清单与文案在 hints.js 的 CONSOLE_PANES）。
     *     几何量测把方向定死了：手机档（工作区渲染成一列）三块面板**没有重叠**，
     *     但各自只有 132~153px 高——排得下 ≠ 用得起来，改尺寸配比无解（总高除以三就是三分之一）。
     *     所以这一类守的是"换交互结构"之后最容易复发的四件事：
     *       A. 断点数字只许活在一处。判据问的是"工作区现在渲染成几列"（计算样式），
     *          不是"窗口有多宽"；JS 里出现 760 / innerWidth / matchMedia 就是把断点抄了两遍，
     *          改断点时漏掉一遍，切换条会在宽屏冒出来或在该出现时缺席（C-025）。
     *       B. 面板显隐走 `hidden` 属性 + 全局 [hidden] 守卫，不走 `.panes-on .panel{display:none}`。
     *          按类名藏会把"没声明成栏位的面板"一起藏掉——那种面板将来加进工作区会凭空消失，
     *          而界面上没有任何按钮能把它唤回。
     *       C. 降级路径 = 现状。声明缺失/不齐 ⇒ 按钮不画、hidden 不摘、panes-on 不挂，
     *          窄屏仍是那三块竖着堆叠的面板（量测过的版本），不是一片空白。
     *       D. 单栏那一档仍然"容器是唯一高度权威"：改列数必须同时给行（第 12 类那条纪律
     *          对新断点同样成立，这里只补"切换条自己那一行是 auto、面板行是 minmax(0,1fr)"。
     *     尺子（外部期望表）来自本文件手写，不从被检模块反推；双向变异各跑一遍（C-023）。 */
    const panesSrc = readSource(path.join(CONSOLE_DIR, 'panes.js'));
    const panesWindow = {};
    new Function('window', panesSrc)(panesWindow);
    const panesApi = panesWindow.InsightPanes;
    const panesDecl = hintsWindow.CONSOLE_PANES;
    check(
      !!panesApi && ['paneIds', 'labelFor', 'resolve', 'isNarrow', 'followPane', 'stepPane', 'idOfPanelClass']
        .every((name) => typeof panesApi[name] === 'function'),
      '单栏切换：panes.js 暴露七个判据供闸门求值（该不该单栏、切到哪、按钮叫什么都是判断）',
      '取不到判据函数（那这些规则就只能靠浏览器验）',
    );
    check(
      !!panesDecl && panesApi && panesApi.paneIds(panesDecl).length === 3,
      '单栏切换：提示层的 CONSOLE_PANES 是一份成立的声明（三个栏位、每个有文案、默认档在列、跟随是对象）',
      JSON.stringify(panesDecl),
    );
    /* DOM 契约：声明里的每个栏位都必须对得上一块真实面板，否则按钮按下去是空的。 */
    for (const id of panesApi ? panesApi.paneIds(panesDecl) : []) {
      check(
        html.includes(`panel panel--${id}`),
        `单栏切换：声明的栏位「${id}」在 index.html 里确有 class="panel panel--${id}" 的面板`,
        '声明与排版分叉：这个按钮按下去只会切出一片空白',
      );
    }
    check(
      html.includes('id="paneSwitch"') && html.includes('class="panes"') && html.includes('hidden'),
      '单栏切换：index.html 里有切换条容器，且默认带 hidden（可见性由判据摘，不是靠样式顺序抢）',
      '容器缺失或未初始化为隐藏',
    );
    check(
      html.includes('<script src="./panes.js"></script>') && html.indexOf('./panes.js') < html.indexOf('./app.js'),
      '单栏切换：index.html 在 app.js 之前载入 panes.js（顺序错了界面静默退回三行堆叠）',
      '脚本缺失或排在 app.js 之后',
    );
    /* A. 断点只活在一处：先把块注释摘掉（注释里可以讨论反面数字，判据不许被文档骗）。 */
    const codeOnly = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const pixelLeaks = (source) => codeOnly(source).match(/innerWidth|matchMedia|max-width|min-width|\b760\b/g) || [];
    check(
      pixelLeaks(panesSrc).length === 0 && pixelLeaks(js).length === 0,
      '单栏切换：panes.js 与 app.js 都不出现宽度口径（断点只在 app.css，判据问的是渲染成几列）',
      `漏了：${[...new Set([...pixelLeaks(panesSrc), ...pixelLeaks(js)])].join(' | ')}`,
    );
    check(
      pixelLeaks('const narrow = window.innerWidth < 760;').length === 2,
      '单栏切换：上一条有牙——把"自己比像素"那种写法放回去必须被抓到',
      '判据失效（空证书）',
    );
    /* B/C/D. CSS 侧：切换条只在手机档显示；显隐靠 hidden；单栏断点照样带行。 */
    const paneBlocks = cssBlocks(css);
    const panesDisplayed = paneBlocks.filter((b) => /^\.panes$/.test(b.sel) && /display:\s*flex/i.test(b.body));
    check(
      panesDisplayed.length === 1,
      '单栏切换：app.css 里给 .panes 摆出来的规则恰好一条（多条 = 有人在别处另起一套显示口径）',
      `扫到 ${panesDisplayed.length} 条`,
    );
    const mediaAt = (source) => {
      const out = [];
      const re = /@media\s*\(max-width:\s*(\d+)px\)\s*\{/g;
      let hit = null;
      while ((hit = re.exec(source))) {
        let depth = 1;
        let i = hit.index + hit[0].length;
        const start = i;
        while (i < source.length && depth > 0) {
          if (source[i] === '{') depth += 1;
          else if (source[i] === '}') depth -= 1;
          i += 1;
        }
        out.push({ px: Number(hit[1]), body: source.slice(start, i) });
      }
      return out;
    };
    /* 断点归属要按块作用域算，所以先把注释摘掉再数花括号：注释里可以写反面写法
     * （我自己在 CSS 注释里就写了一条 `.panes-on .panel { display: none }`），
     * 带着注释数深度，一旦那种括号不配对，整个断点就会截错位。 */
    const noComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '');
    const singleColumnMedia = (source) => mediaAt(noComments(source))
      .filter((m) => /\.workbench\s*\{[^}]*grid-template-columns:\s*1fr\b/.test(m.body));
    const barShownIn = (source) => singleColumnMedia(source)
      .some((m) => cssBlocks(m.body).some((b) => b.sel === '.panes' && /display:\s*flex/i.test(b.body)));
    check(
      barShownIn(css),
      '单栏切换：「工作区渲染成一列」与「切换条可见」写在同一个断点里（列数是"窄"的唯一依据，两者不能分家）',
      `单列断点有 ${singleColumnMedia(css).length} 处，但其中没有一处把 .panes 摆出来`,
    );
    check(
      singleColumnMedia(css).length === 1,
      '单栏切换：把 .workbench 变成单列的断点只有一个（两处单列 ⇒ 切换条会在其中一档缺席，而判据认不出区别）',
      `扫到 ${singleColumnMedia(css).map((m) => m.px).join(' / ')} 档`,
    );
    const cssWithBarOutside = css.replace(/(\.panes\s*\{[^}]*display:\s*flex[^}]*\})/, '/* 显示口径挪出断点 */');
    check(
      barShownIn(css) && !barShownIn(cssWithBarOutside),
      '单栏切换：前两条有牙——把 .panes 的显示规则挪出单列断点，配对判据与断点唯一判据都会点名',
      '变异落空或判据恒真（分家的写法抓不住）',
    );
    const displayNonePanelHiders = paneBlocks.filter((b) => /panes-on[\s> ,]*\.panel\b/i.test(b.sel) && /display:\s*none/i.test(b.body));
    check(
      displayNonePanelHiders.length === 0,
      '单栏切换：不用 display:none 规则藏面板（藏哪些由 app.js 按声明打 hidden，未按栏位认领的面板才不会一起消失）',
      displayNonePanelHiders.map((b) => b.sel).join(' | '),
    );
    check(
      cssBlocks('.workbench.panes-on .panel { display: none; }').some((b) => /panes-on/.test(b.sel) && /display:\s*none/i.test(b.body)),
      '单栏切换：上一条有牙——把按类名藏面板的写法放回去就会被抓到',
      '判据失效（空证书）',
    );
    const panesOnRow = paneBlocks.find((b) => /\.workbench\.panes-on\b/.test(b.sel) && /grid-template-rows/.test(b.body));
    check(
      !!panesOnRow && /auto\s+minmax\(\s*0,\s*1fr\s*\)/i.test(panesOnRow.body),
      '单栏切换：单栏断点给的是「切换条 auto + 面板 minmax(0, 1fr)」两行——高度权威仍在容器，面板才顶得满',
      panesOnRow ? `实际：${panesOnRow.body.replace(/\s+/g, ' ').trim().slice(0, 120)}` : '没有 .workbench.panes-on 的行声明',
    );
    check(
      columnBreaksWithoutRows('.workbench.panes-on { grid-template-columns: 1fr; }').length === 1,
      '单栏切换：第 12 类的行判据管得住这个新断点（只改列不给行就会被点名，自检样本按新断点的形状拼）',
      '行判据对这个断点失明了',
    );
    if (panesApi && panesDecl) {
      const DECL = panesDecl;
      const NO_LABEL = { ids: ['catalog', 'form', 'result'], default: 'catalog', labels: { catalog: '目录' }, follow: {} };
      const BLANK_LABEL = { ids: ['catalog', 'form', 'result'], default: 'catalog', labels: { catalog: '目录', form: '', result: '结果' }, follow: {} };
      const BAD_DEFAULT = { ids: ['catalog', 'form'], default: 'nope', labels: { catalog: '目录', form: '填参' }, follow: {} };
      const DUP = { ids: ['form', 'form', 'catalog'], default: 'catalog', labels: { catalog: '目录', form: '填参' }, follow: {} };
      const LOST_TARGET = { ...DECL, follow: { result: 'ghost' } };
      /* 外部尺子：期望全部手写在这张表里（M3-C-023）。每行第三个字段是"拿判据跑出什么才算对"，
       * 输入固定在该行内，绝不从标签反推——换实现（真判据 / 哑判据 / 变异体）时走的是同一份输入。 */
      const ruler = [
        ['声明齐全 ⇒ 三个栏位按声明的顺序（顺序就是按钮顺序）', (lib) => lib.paneIds(DECL), ['catalog', 'form', 'result']],
        ['少一句文案 ⇒ 整个功能不成立（不画"按了不知道会看到什么"的按钮）', (lib) => lib.paneIds(NO_LABEL), []],
        ['文案是空串 ⇒ 同样不成立（键在、话没写，画出来是个空胶囊）', (lib) => lib.paneIds(BLANK_LABEL), []],
        ['默认档不在清单里 ⇒ 不成立（首屏会切到一块不存在的面板）', (lib) => lib.paneIds(BAD_DEFAULT), []],
        ['栏位重复 ⇒ 不成立（同一块面板出现两个按钮，aria-pressed 互相打架）', (lib) => lib.paneIds(DUP), []],
        ['跟随表写成数组 ⇒ 不成立（结构不对就不猜它想表达什么）', (lib) => lib.paneIds({ ...DECL, follow: ['form'] }), []],
        ['声明整个缺失 ⇒ 不成立（"没声明就没有这个功能"的入口）', (lib) => (lib.paneIds(null) || lib.paneIds({})), []],
        ['栏位文案取自声明', (lib) => lib.labelFor(DECL, 'form'), '填参'],
        ['没有这个栏位 ⇒ 给不出文案（不编一个占位词）', (lib) => lib.labelFor(DECL, 'ghost'), null],
        ['请求合法 ⇒ 就用它', (lib) => lib.resolve(DECL, 'result'), 'result'],
        ['请求是个野值 ⇒ 退到声明的默认档，绝不返回野值', (lib) => lib.resolve(DECL, 'nope'), 'catalog'],
        ['没请求 ⇒ 默认档（首屏得有东西在屏上）', (lib) => lib.resolve(DECL, null), 'catalog'],
        ['声明不成立 ⇒ resolve 给 null（不切出空白）', (lib) => lib.resolve(NO_LABEL, 'catalog'), null],
        ['单列轨道表记 ⇒ 窄（列数是唯一依据）', (lib) => lib.isNarrow(DECL, '728px'), true],
        ['两列 ⇒ 不窄（平板档三块还够用，不该抢视线）', (lib) => lib.isNarrow(DECL, '260px 576px'), false],
        ['三列 ⇒ 不窄', (lib) => lib.isNarrow(DECL, '300px 493.016px 566.969px'), false],
        ['计算值取不到（none）⇒ 不窄：取不到不等于成立', (lib) => lib.isNarrow(DECL, 'none'), false],
        ['空字符串 ⇒ 不窄', (lib) => lib.isNarrow(DECL, ''), false],
        ['声明不成立时再窄也不算窄（降级路径是现状）', (lib) => lib.isNarrow(NO_LABEL, '728px'), false],
        ['选中能力 ⇒ 窄屏跳到填参', (lib) => lib.followPane(DECL, 'select', '728px'), 'form'],
        ['拿到结果 ⇒ 窄屏跳到结果', (lib) => lib.followPane(DECL, 'result', '728px'), 'result'],
        ['宽屏的选中动作 ⇒ 不跳（三块都在屏，跳过去只会打断正在填的人）', (lib) => lib.followPane(DECL, 'select', '260px 576px'), null],
        ['没声明的时机 ⇒ 不跳', (lib) => lib.followPane(DECL, 'whatever', '728px'), null],
        ['跟随指向一个不存在的面板 ⇒ 不跳（声明写错宁可什么都不做）', (lib) => lib.followPane(LOST_TARGET, 'result', '728px'), null],
        ['方向键向右 ⇒ 下一个栏位', (lib) => lib.stepPane(DECL, 'catalog', 1), 'form'],
        ['方向键向左到底 ⇒ 环形回到最后一个（不是停在原地也不是消失）', (lib) => lib.stepPane(DECL, 'catalog', -1), 'result'],
        ['向右越过末尾 ⇒ 环形回到第一个', (lib) => lib.stepPane(DECL, 'result', 1), 'catalog'],
        ['当前值不认识 ⇒ 从默认档起步，不返回 undefined', (lib) => lib.stepPane(DECL, 'ghost', 1), 'form'],
        ['步数是 NaN ⇒ 停在当前栏（不跳到未知位置）', (lib) => lib.stepPane(DECL, 'form', NaN), 'form'],
        ['声明不成立 ⇒ 方向键没有下一步', (lib) => lib.stepPane(NO_LABEL, 'catalog', 1), null],
        ['面板按 panel--<id> 认领栏位', (lib) => lib.idOfPanelClass(['panel', 'panel--result'], DECL), 'result'],
        ['认领不上的面板 ⇒ null（不参与切换，也就永远不会被藏）', (lib) => lib.idOfPanelClass(['panel', 'panel--ghost'], DECL), null],
        ['空类名 ⇒ null', (lib) => lib.idOfPanelClass([], DECL), null],
        ['没有类名也没有声明 ⇒ null 且不报错', (lib) => lib.idOfPanelClass(null, null), null],
      ];
      const eqJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const mismatches = (lib) =>
        ruler
          .filter(([label, run, want]) => {
            let value;
            try {
              value = run(lib);
            } catch (err) {
              return true; // 判据抛错也算不符：界面只会静默退回，规则却没人守
            }
            return !eqJson(value, want);
          })
          .map(([label]) => label);
      const broken = mismatches(panesApi);
      check(broken.length === 0, `单栏切换：外部尺子（手写的 ${ruler.length} 条期望）在真实判据上全部成立`, broken.join(' | '));
      /* 尺子自检①：一条"永远答有、永远往结果跳"的乐观哑判据必须被判红。 */
      check(
        mismatches({
          paneIds: () => ['catalog', 'form', 'result'],
          labelFor: () => '目录',
          resolve: (decl, req) => req,
          isNarrow: () => true,
          followPane: () => 'result',
          stepPane: () => 'catalog',
          idOfPanelClass: () => 'catalog',
        }).length >= 5,
        '单栏切换：尺子自检——把所有档都说成立、把所有面板都认成第一块的哑判据必须被判红',
        '期望表抓不住乐观哑判据（空证书）',
      );
      /* 尺子自检②：反向的悲观哑判据（永远答"没声明、不窄、不给下一步"）同样得红。 */
      check(
        mismatches({
          paneIds: () => [],
          labelFor: () => null,
          resolve: () => null,
          isNarrow: () => false,
          followPane: () => null,
          stepPane: () => null,
          idOfPanelClass: () => null,
        }).length >= 5,
        '单栏切换：尺子自检反向也成立——一律答"没有这个功能"同样得红',
        '期望表抓不住悲观哑判据（空证书）',
      );
      const withMutation = (from, to) => {
        if (!panesSrc.includes(from)) {
          throw new Error(`变异落空：panes.js 里找不到「${from}」——改不动的变异等于没做变异（C-023 空证书）`);
        }
        if (from === to) throw new Error(`变异没改动任何东西：「${from}」换成的是同一串`);
        const win = {};
        new Function('window', panesSrc.replace(from, to))(win);
        return win.InsightPanes;
      };
      for (const [title, from, to, expectLabel] of [
        ['去掉"栏位不许重复"这一条', 'if (!ids.length || new Set(ids).size !== ids.length) return [];', 'if (!ids.length) return [];', '栏位重复 ⇒ 不成立（同一块面板出现两个按钮，aria-pressed 互相打架）'],
        ['文案只查有没有这个键，不查是不是非空串', 'if (!ids.every((id) => NON_EMPTY(labels[id]))) return [];', 'if (!ids.every((id) => id in labels)) return [];', '文案是空串 ⇒ 同样不成立（键在、话没写，画出来是个空胶囊）'],
        ['默认档不再要求它真的存在', 'if (!NON_EMPTY(decl.default) || !ids.includes(decl.default.trim())) return [];', 'if (!NON_EMPTY(decl.default)) return [];', '默认档不在清单里 ⇒ 不成立（首屏会切到一块不存在的面板）'],
        ['跟随不看渲染结果，只看声明（宽屏也跟着跳）', 'if (!isNarrow(decl, tracks)) return null;', '', '宽屏的选中动作 ⇒ 不跳（三块都在屏，跳过去只会打断正在填的人）'],
        ['把"恰好一列"放宽成"至少一列"', "return list.length === 1 && list[0] !== 'none';", "return list.length >= 1;", '两列 ⇒ 不窄（平板档三块还够用，不该抢视线）'],
        ['计算值取不到也算数', "return list.length === 1 && list[0] !== 'none';", 'return list.length === 1;', '计算值取不到（none）⇒ 不窄：取不到不等于成立'],
        ['认领不上的面板当成第一块（于是会被藏掉）', 'return hit || null;', 'return ids[0] || null;', '认领不上的面板 ⇒ null（不参与切换，也就永远不会被藏）'],
        ['野值直接原样返回（切到不存在的面板）', "    if (ids.includes(key)) return key;\n    return decl.default.trim();", '    return key || decl.default.trim();', '请求是个野值 ⇒ 退到声明的默认档，绝不返回野值'],
      ]) {
        const red = mismatches(withMutation(from, to));
        check(red.length > 0, `单栏切换：变异方向①（故意做错）会被抓住——${title}`, '改坏了却仍全绿：说明尺子是空的');
        check(
          red.includes(expectLabel),
          `单栏切换：变异「${title}」让该当的那条期望变红（不是碰巧红在别的行）`,
          `实际变红：${red.join(' | ') || '（无）'}`,
        );
      }
      for (const [title, from, to] of [
        ['空白判定改成显式长度比较（语义相同）', 'const NON_EMPTY = (v) => typeof v === \'string\' && v.trim() !== \'\';', 'const NON_EMPTY = (v) => typeof v === \'string\' && v.trim().length > 0;'],
        ['对象存在性检查换成显式比较（等价写法）', 'if (!decl || typeof decl !== \'object\' || !Array.isArray(decl.ids)) return [];', 'if (decl === null || decl === undefined || typeof decl !== \'object\' || !Array.isArray(decl.ids)) return [];'],
        ['先去空格再过滤（顺序换一下，结果一致）', 'const ids = decl.ids.filter(NON_EMPTY).map((id) => id.trim());', 'const ids = decl.ids.map((id) => (typeof id === \'string\' ? id.trim() : id)).filter(NON_EMPTY);'],
        ['轨道表记的拆分换成显式循环（等价）', '      .filter((token) => token !== \'\');', '      .filter(Boolean);'],
      ]) {
        const red = mismatches(withMutation(from, to));
        check(red.length === 0, `单栏切换：变异方向②（等效抖动）不误伤——${title}`, `等效写法却被判红：${red.join(' | ')}`);
      }
      /* 接线：不看"文件里出现过某个词"，看整块。三处钩子各自的落点都要钉住。 */
      const paneAnchor = 'function applyPanes(requested) {';
      if (!js.includes(paneAnchor)) throw new Error(`结构锚点找不到：app.js 里没有「${paneAnchor}」——单栏切换没接上渲染`);
      const applyBody = js.slice(js.indexOf(paneAnchor), js.indexOf('\n  }', js.indexOf(paneAnchor)));
      check(
        applyBody.includes('bar.hidden = !narrow') && applyBody.includes("classList.toggle('panes-on', narrow)")
          && applyBody.includes('node.hidden = narrow && id !== active') && applyBody.includes("if (!id) continue;"),
        '单栏切换：applyPanes 一次做完"收条子、摘类、按栏位打 hidden"，并跳过没认领上的面板',
        `该函数体：${applyBody.replace(/\s+/g, ' ').slice(0, 220)}`,
      );
      check(
        !applyBody.replace('node.hidden = narrow && id !== active;', '').includes('node.hidden ='),
        '单栏切换：上一条有牙——把打 hidden 那行去掉就判红（不是恒真锚点）',
        '判据失效（空证书）',
      );
      check(
        /if \(!mod \|\| !decl \|\| !bar \|\| !workbench\) return;/.test(applyBody),
        '单栏切换：判据/声明/容器任缺其一就直接返回（缺件时不把界面改成半截）',
        'app.js 的 applyPanes 里没有这条前置守卫',
      );
      const selectAt = js.indexOf('function selectCapability(');
      const selectBody = js.slice(selectAt, js.indexOf('\n  }', selectAt));
      check(
        selectBody.includes("followPane('select')") && selectBody.indexOf("followPane('select')") < selectBody.indexOf('scrollIntoView'),
        '单栏切换：选中能力后先跳到填参、再滚动定位（顺序反了会滚进一块还没显示的面板里）',
        `实际顺序：followPane@${selectBody.indexOf("followPane('select')")} scroll@${selectBody.indexOf('scrollIntoView')}`,
      );
      const resultAt = js.indexOf('function renderResult(');
      const resultBody = js.slice(resultAt, js.indexOf('\n  }\n', resultAt));
      check(
        resultBody.includes("followPane('result')"),
        '单栏切换：拿到结果后跳到结果面板（窄屏里"按下执行却看不到结果"是最劝退的一种失败）',
        'renderResult 末尾没有跟随动作',
      );
      const initAt = js.indexOf('async function init()');
      const initBody = js.slice(initAt, js.indexOf('\n  }', initAt));
      check(
        initBody.includes('buildPanes();') && initBody.indexOf('buildPanes();') < initBody.indexOf('await loadCapabilities'),
        '单栏切换：init 先画切换条再加载能力（首屏 selectCapability 的跟随才有东西可切）',
        `实际：buildPanes@${initBody.indexOf('buildPanes();')} load@${initBody.indexOf('await loadCapabilities')}`,
      );
      const wireAt = js.indexOf('function wire() {');
      const wireBody = js.slice(wireAt, js.indexOf('\n  }', wireAt));
      check(
        wireBody.includes("addEventListener('resize'") && wireBody.includes('applyPanes()') && wireBody.includes('ArrowLeft'),
        '单栏切换：改窗口宽度会重算档、方向键能换栏（只认鼠标 = 键盘用户进不去那几个面板）',
        'wire() 里缺 resize 或键盘通路',
      );
      const keyAt = wireBody.indexOf("$('#paneSwitch').addEventListener('keydown'");
      const keyBlock = keyAt < 0 ? '' : wireBody.slice(keyAt, wireBody.indexOf('\n    });', keyAt));
      check(
        keyBlock.includes('mod.stepPane(decl, state.pane, step)') && keyBlock.includes('event.preventDefault()'),
        '单栏切换：键盘通路绑在切换条本身上（事件委托给按声明画出来的按钮，将来加一个栏位不用改 app.js）',
        '键盘通路缺失或不走 stepPane 判据',
      );
    }
    const paneBarBlock = (css.match(/\.panes\s*\{([^}]*)\}/) || ['', ''])[1];
    check(
      !!paneBarBlock && /display:\s*none/.test(paneBarBlock),
      '单栏切换：.panes 的基线是 display:none（宽屏不是"显示了但禁用"，是根本不存在这条控件）',
      paneBarBlock.replace(/\s+/g, ' ').trim().slice(0, 120) || '没有 .panes 基线规则',
    );
    const paneBtnBlock = (css.match(/\.pane\s*\{([^}]*)\}/) || ['', ''])[1];
    check(
      !!paneBtnBlock && !/#[0-9a-fA-F]{3,6}\b|rgba?\(|hsla?\(/.test(paneBtnBlock) && !/#[0-9a-fA-F]{3,6}\b|rgba?\(|hsla?\(/.test((css.match(/\.pane\[aria-pressed='true'\]\s*\{([^}]*)\}/) || ['', ''])[1]),
      '单栏切换：切换条与按钮的色源只用 :root token（C-017：组件里不写字面量颜色）',
      `按钮：${paneBtnBlock.replace(/\s+/g, ' ').trim().slice(0, 120)}`,
    );
    check(
      /\.pane\s*\{\s*color:\s*#ff0000/.test('.pane {\n  color: #ff0000;\n}'),
      '单栏切换：上一条有牙——把字面量颜色写回去就会被抓到',
      '判据失效（空证书）',
    );

    /* 15) 浏览器验收器自身（test/browser-check.js + test/browser-driver.js + 两份探针页）。
     *     为什么闸门要管一个"闸门不进"的工具（D7-T-OPT-9）：连续三轮的教训是同一条——
     *     六道闸门全绿之后，界面层的缺陷仍靠人开浏览器才撞见（D5-T-021 / D5-T-023 / D5-T-024）。
     *     现在有了可复跑的行为验收器，但它**进不了 CI**（runner 上不一定有浏览器），
     *     所以它一旦退化成哑工具没人会知道：场景被删空、回传读不到却当通过、判定写进页面里
     *     （界面说自己切好了就算切好了）——这三种都是"看起来在验，其实没验"。
     *     这一类守的就是那三件事的**写法**，与 C-024「闸门守写法、工具验结果」同一分工。
     *     尺子优先动态求值（把 browser-check.js 当模块装进来跑它的纯判读函数），
     *     文本锚点只用在"跨文件唯一性"这种无法求值的口径上。 */
    const CHECK_JS = path.join(__dirname, 'browser-check.js');
    const DRIVER_JS = path.join(__dirname, 'browser-driver.js');
    const GEO_JS = path.join(__dirname, 'geometry-probe.js');
    const FIXTURE_DIR = path.join(__dirname, 'fixtures');
    const checkSrc = readSource(CHECK_JS);
    const driverSrc = readSource(DRIVER_JS);
    const geoSrc = readSource(GEO_JS);
    /** 把工具源码当 CommonJS 模块装进来（不启动它）。require 用 createRequire 锚在该文件自己的
     *  路径上，它内部的 `require('./browser-driver')` 才会按原位解析；
     *  传一个假 module ⇒ `require.main === module` 不成立 ⇒ main() 不会跑（不会真开浏览器）。 */
    const loadTool = (source, filename) => {
      const mod = { exports: {} };
      const localRequire = require('node:module').createRequire(filename);
      new Function('require', 'module', 'exports', '__dirname', '__filename', source)(
        localRequire, mod, mod.exports, path.dirname(filename), filename,
      );
      return mod.exports;
    };
    const tool = loadTool(checkSrc, CHECK_JS);
    const CASES15 = tool.CASES || [];
    check(
      Array.isArray(CASES15) && CASES15.length >= 6 && typeof tool.lintCase === 'function' && typeof tool.checkFrame === 'function',
      '浏览器验收：browser-check.js 是一份可被闸门求值的声明（≥6 个场景 + lintCase / checkFrame 两个纯函数）',
      `场景 ${CASES15.length} 个，导出 ${Object.keys(tool).join('/')}`,
    );
    /* 三件齐：视口 / 步骤 / 断言。空场景 = 跑得出绿但什么都没验，比没跑更糟。 */
    const hollow = CASES15.filter((c) => (c.expect || []).length < 3);
    check(
      hollow.length === 0,
      '浏览器验收：每个场景至少三条断言（少于三条的场景拦不住"整个功能没接上"这一档）',
      `偏空：${hollow.map((c) => `${c.id}=${(c.expect || []).length}`).join(' | ')}`,
    );
    const badDecl = CASES15.map((c) => [c.id, tool.lintCase(c)]).filter(([, list]) => list.length);
    check(
      badDecl.length === 0,
      `浏览器验收：${CASES15.length} 个场景的声明都能通过 lintCase（视口写法 / 帧引用 / 算子与比较值齐备）`,
      badDecl.map(([id, list]) => `${id}: ${list.join('; ')}`).join(' | '),
    );
    /* 历史缺陷必须还钉着（按 id 认，不按标题措辞——文案可以改，用例不能消失）。 */
    const HISTORY = [
      ['delete-clears-chip', 'D5-T-021 已删编号仍挂顶栏'],
      ['narrow-switch', 'D5-T-024 点哪个栏就看到哪个栏'],
      ['narrow-follow', 'D5-T-024 界面替人跳面板的方向'],
      ['narrow-keyboard', 'D5-T-024 键盘换栏'],
      ['failure-visible', 'C-014 调用失败要看得见'],
      ['empty-results-visible', 'C-014 空态要看得见'],
      ['sort-by-header', 'D7-T-OPT-11 行类能力的表只有 row|cells 两列，点表头按字典序'],
      ['status-chips-visible', '批 M-6 第四段：状态条那三族胶囊"人在屏上真看得到"从未被采（"算了没人读"剩下的最后一寸）'],
    ];
    for (const [id, why] of HISTORY) {
      check(
        CASES15.some((c) => c.id === id),
        `浏览器验收：历史缺陷「${why}」的用例仍在（id=${id}）`,
        '场景被删掉了：这条缺陷将重新只能靠人肉开浏览器撞见',
      );
    }
    /* D5-T-021 的核心不是"胶囊收起了"，而是"陈旧文本一起抹掉"——断言里必须有这一条。 */
    const chipCase = CASES15.find((c) => c.id === 'delete-clears-chip');
    const chipRules = (chipCase && chipCase.expect) || [];
    const chipBlank = (list) => list.some((r) => r.field === 'chipId' && r.key === 'text' && r.op === 'empty');
    check(
      chipBlank(chipRules),
      '浏览器验收：删除场景断言的是"顶栏文本已空"，不只是"胶囊属性为 hidden"（属性可能被样式盖掉，文本没地方被盖）',
      `该场景对 chipId 的断言：${chipRules.filter((r) => r.field === 'chipId').map((r) => `${r.key || '整条'}/${r.op}`).join(' + ') || '（无）'}`,
    );
    check(
      !chipBlank(chipRules.filter((r) => !(r.field === 'chipId' && r.key === 'text' && r.op === 'empty'))),
      '浏览器验收：上一条有牙——把那条断言从场景里摘掉，判据就点名（不是恒真锚点）',
      '判据失效（空证书）',
    );
    /* ── 批 V：状态条那三族胶囊的取证场景（`status-chips-visible`）──
     * 这里守的**不是**"屏上有没有那句话"（那是场景自己的 expect，跑在真浏览器里），
     * 而是这台取证机器本身不许悄悄退化的三件事：
     *   ① 整列 seq== 必须在——那颗"没跑过自证"的胶囊是靠**缺席**取证的，只数颗数钉不住；
     *   ② 注入配方名必须真存在且被 lint 拦住写错的那个——配方名打错不会报错，
     *      只会**静默不注入**，于是金标全部在缺省态上跑，那是最干净的一种假绿；
     *   ③ 带注入的场景必须用自己那台服务，而且**自带数据目录**：`tmp-store` 把
     *      `DATAINSIGHT_DATA_DIR` 设成每进程一份，跟着它走就会读到前面场景累积的数据集
     *      （本轮全量跑到这一格时实测「本机 13 份数据集」，而金标那句是「本机 0 份」——
     *      这正是 D5-T-186 那一族"把我以为的夹具取值当期望"，只不过这次栽在环境上）。 */
    const famCase15 = CASES15.find((c) => c.id === 'status-chips-visible') || {};
    const famRules15 = famCase15.expect || [];
    const famShape = (list) => [
      list.some((r) => r.field === 'storeChips' && r.op === 'seq==' && Array.isArray(r.value) && r.value.length === 4),
      list.filter((r) => r.field === 'storeChips' && r.op === 'has').length >= 3,
      list.some((r) => r.field === 'storeBox' && r.key === 'vis'),
      list.some((r) => r.field === 'ink' && r.op === 'fail-zero'),
    ].filter(Boolean).length;
    const famDrop = (list, which) => list.filter((r) => !(
      (which === 'seq' && r.field === 'storeChips' && r.op === 'seq==')
      || (which === 'has' && r.field === 'storeChips' && r.op === 'has')
      || (which === 'box' && r.field === 'storeBox')
      || (which === 'ink' && r.field === 'ink')
    ))
    check(
      famShape(famRules15) === 4,
      '浏览器验收：状态条场景同时钉住「整列逐字 / 三族各有专句 / 容器真可见 / 墨色过 AA」四件事（缺一件就退化成"跑过了但没验"）',
      `只对上一部分：${famShape(famRules15)}/4（场景在不在都可能——见 HISTORY 那条）`,
    );
    check(
      ['seq', 'has', 'box', 'ink'].every((w) => famShape(famDrop(famRules15, w)) < famShape(famRules15)),
      '浏览器验收：上面四件事逐条有牙——各自摘掉都掉数，不是四条里混一条恒真',
      '有四条摘掉了还照样满格（空证书）',
    );
    /* ② 配方存在性与 lint 的牙齿（最小合法场景探针，只喂给 lintCase，不启浏览器）。 */
    const plants15 = tool.ENV_PLANTS || {};
    const injected15 = CASES15.filter((c) => c.env);
    check(
      injected15.length >= 1 && injected15.every((c) => typeof plants15[c.env] === 'function'),
      `浏览器验收：带 env 的场景其配方必须在 ENV_PLANTS 里是函数（现在 ${injected15.length} 个场景声明注入、配方 ${Object.keys(plants15).length} 份）`,
      `配方清单：${Object.keys(plants15).join(' / ') || '（空）'}；场景声明：${injected15.map((c) => `${c.id}→${c.env}`).join(' / ') || '（无）'}`,
    );
    const lintProbe15 = (t, name) => t.lintCase({
      id: 'gate-probe', title: '闸门自测用的最小场景', viewport: '1100x700', env: name,
      seqs: { col: '#x' }, steps: [{ do: 'snap', as: 'F' }], expect: [{ frame: 'F', field: 'col', op: 'has', value: 'x' }],
    });
    check(
      lintProbe15(tool, '这个配方名根本不存在').some((p) => /ENV_PLANTS/.test(p)),
      '浏览器验收：lintCase 拦得住写错的注入配方名（写错 = 静默不注入 = 金标在缺省态上跑）',
      `lint 交出来的问题里没有这一条：${lintProbe15(tool, '这个配方名根本不存在').join(' | ') || '（一条都没有）'}`,
    );
    check(
      !lintProbe15(tool, injected15[0] ? injected15[0].env : 'knowledgeAndVision').some((p) => /ENV_PLANTS/.test(p)),
      '浏览器验收：上一条不是恒真——合法配方名不该被误拦',
      '合法配方名也被拦（那把尺子在乱红）',
    );
    /* ③ 两处接线：独立服务 + 自带数据目录（都是静态锚，下面各配一支变异）。 */
    check(
      checkSrc.includes('driver.startServer({ env: plant.env })'),
      '浏览器验收：带注入的场景用自己那台服务（共享服务等于把注入泼给另外十个场景，它们的基线就不再是缺省态）',
      'browser-check.js 里找不到"按配方起独立服务"这一跳',
    );
    check(
      checkSrc.includes('DATAINSIGHT_DATA_DIR: dataDir'),
      '浏览器验收：注入场景自带数据目录（跟着每进程一份的 tmp-store 根走，会读到前面场景累积的数据集，金标那句「本机 0 份」就不成立）',
      '配方里没有覆盖 DATAINSIGHT_DATA_DIR',
    );
    /* 四支变异：结构锚点最怕"改不动的锚点"，所以当场把源码改坏再求值一遍（C-023 空证书那条纪律）。 */
    const guardReload15 = (from, to) => {
      if (!checkSrc.includes(from)) {
        throw new Error(`变异落空：browser-check.js 里找不到「${from.slice(0, 48)}」——改不动的变异等于没做变异`)
      }
      const src2 = checkSrc.replace(from, to)
      const t2 = loadTool(src2, CHECK_JS)
      const c2 = (t2.CASES || []).find((c) => c.id === 'status-chips-visible') || {}
      return {
        shape: famShape(c2.expect || []),
        linted: lintProbe15(t2, '这个配方名根本不存在').some((p) => /ENV_PLANTS/.test(p)),
        wired: src2.includes('driver.startServer({ env: plant.env })'),
        isolated: src2.includes('DATAINSIGHT_DATA_DIR: dataDir'),
      }
    }
    for (const [title, from, to, which] of [
      ['把整列 seq== 换成一条 has（那颗不该出现的胶囊从此没人钉）',
        "{ frame: '状态条首屏', field: 'storeChips', op: 'seq==', value: [",
        "{ frame: '状态条首屏', field: 'storeChips', op: 'has', value: [", 'shape'],
      ['摘掉 lintCase 的配方名校验（写错名字就静默不注入，还一片绿）',
        'if (c.env !== undefined && !ENV_PLANTS[c.env]) {',
        'if (false && !ENV_PLANTS[c.env]) {', 'linted'],
      ['带注入的场景退回共享服务（注入被泼给另外十个场景）',
        'target = await driver.startServer({ env: plant.env });',
        'target = srv;', 'wired'],
      ['注入场景不再自带数据目录（跟着每进程那份走）',
        '        DATAINSIGHT_DATA_DIR: dataDir,',
        '', 'isolated'],
    ]) {
      const after = guardReload15(from, to)
      const fell = which === 'shape' ? after.shape < 4
        : which === 'linted' ? !after.linted
          : which === 'wired' ? !after.wired : !after.isolated
      check(fell, `浏览器验收：变异方向①（故意做错）会被抓住——${title}`, '改坏了却仍全绿：说明这格守卫是空的')
    }
    /* 排序场景光"id 还在"不算数（上一段已钉）——得钉它**确实在判整列的顺序和表头方向**，
     * 那四件事才是 D7-T-OPT-11 的缺陷本体：少了 asc/desc 就退化成只看第一格，
     * 少了 aria-sort 那条就只剩"顺序对了但屏幕没说它在排序"，少了 has 就没人保证
     * 摊平没改写原返回（而 160 字窗口恰好够不着那个标记）。 */
    const sortCase15 = CASES15.find((c) => c.id === 'sort-by-header');
    const sortRules15 = (sortCase15 && sortCase15.expect) || [];
    const sortShape = (list) => [
      list.some((r) => r.op === 'asc'),
      list.some((r) => r.op === 'desc'),
      list.some((r) => r.op === 'seq==' && (r.value || []).includes('ascending')),
      list.some((r) => r.op === 'has'),
    ].filter(Boolean).length;
    check(
      sortShape(sortRules15) === 4,
      '浏览器验收：排序场景同时钉住「升序 / 降序 / aria-sort 只落在被点那列 / 原返回没被改写」四件事（缺一件就是没修完）',
      `只到 ${sortShape(sortRules15)}/4 件（该场景用到的算子：${[...new Set(sortRules15.map((r) => r.op))].join(' / ') || '（无）'}）`,
    );
    for (const drop of ['asc', 'desc', 'seq==', 'has']) {
      check(
        sortShape(sortRules15.filter((r) => r.op !== drop)) < 4,
        `浏览器验收：上一条有牙——摘掉「${drop}」那条断言就少一件（四件套不是恒真）`,
        '判据失效（空证书）',
      );
    }
    /* 判读函数是外部尺子的求值对象：期望表手写在这里，不从工具的行为反推。 */
    const rec15 = (over) => ({ sel: '#x', count: 1, r: [0, 10, 0, 20], disp: 'block', hid: false, vis: 'visible', text: '', ...over });
    const frame15 = (els, over) => ({ as: 'F', cols: '260px 576px', shownPanes: ['catalog', 'form', 'result'], els, ...over });
    const R = (over) => ({ frame: 'F', ...over });
    /* 墨色观察样本：形状与 ui-probe 的 inkOf() 回传一致（只给原始值），
     * 判读整个交给 browser-check 的 checkInk 加那把尺子——期望条数手写在这里。 */
    const inkGroup = (over) => ({ fg: 'rgb(102, 106, 112)', bg: 'rgb(255, 255, 255)', px: 13, wt: 400, n: 3, t: '销售额', ...over });
    const inkFrame = (groups, over) => frame15({}, { ink: { total: groups.reduce((n, g) => n + g.n, 0), capped: false, groups, ...over } });
    const INK = (op, extra) => R({ field: 'ink', op, ...extra });
    /* 整列顺序观察的回传形状（与 ui-probe 的 readSeq 一致：count / capped / limit / values） */
    const seqFrame15 = (values, over) => frame15({}, {
      seqs: { col: { sel: '#col', attr: null, count: values.length, capped: false, limit: 60, values, ...over } },
    });
    const SEQ15 = (op, extra) => R({ field: 'col', op, ...extra });
    const ruler15 = [
      ['属性相符 ⇒ 无问题', frame15({ chip: rec15({ hid: false }) }), R({ field: 'chip', key: 'hid', op: '==', value: false }), 0],
      ['属性不符 ⇒ 恰好一条问题', frame15({ chip: rec15({ hid: true }) }), R({ field: 'chip', key: 'hid', op: '==', value: false }), 1],
      ['元素根本没命中 ⇒ 判红（取不到 ≠ 成立）', frame15({ chip: { sel: '#x', missing: true, count: 0 } }), R({ field: 'chip', key: 'hid', op: '==', value: false }), 1],
      ['命中 0 个元素但断言的是"条数为 0" ⇒ 通过（实测的空，不是取不到）', frame15({ caps: { sel: '#x', missing: true, count: 0 } }), R({ field: 'caps', key: 'count', op: '==', value: 0 }), 0],
      ['命中 0 个元素却断言"条数 > 0" ⇒ 判红', frame15({ caps: { sel: '#x', missing: true, count: 0 } }), R({ field: 'caps', key: 'count', op: '>', value: 0 }), 1],
      ['空文本对 empty ⇒ 通过', frame15({ id: rec15({ text: '' }) }), R({ field: 'id', key: 'text', op: 'empty' }), 0],
      ['残留编号对 empty ⇒ 判红（D5-T-021 的形状）', frame15({ id: rec15({ text: 'ds_6dbe303a80cf' }) }), R({ field: 'id', key: 'text', op: 'empty' }), 1],
      ['空文本对 nonempty ⇒ 判红（吞字的错误框就是这种）', frame15({ msg: rec15({ text: '' }) }), R({ field: 'msg', key: 'text', op: 'nonempty' }), 1],
      ['文本包含 ⇒ 通过', frame15({ msg: rec15({ text: '数据集不存在：ds_0' }) }), R({ field: 'msg', key: 'text', op: 'contains', value: 'ds_0' }), 0],
      ['文本不包含 ⇒ 判红', frame15({ msg: rec15({ text: '成功' }) }), R({ field: 'msg', key: 'text', op: 'contains', value: '失败' }), 1],
      ['条数对得上 ⇒ 通过', frame15({ btns: rec15({ count: 3 }) }), R({ field: 'btns', key: 'count', op: '==', value: 3 }), 0],
      ['aria-pressed 期望 false 实际 true ⇒ 判红（pressed 不跟着走）', frame15({ b: rec15({ 'aria-pressed': 'true' }) }), R({ field: 'b', key: 'aria-pressed', op: '==', value: 'false' }), 1],
      ['整帧没回来 ⇒ 判红（不是跳过）', null, R({ field: 'chip', key: 'hid', op: '==', value: false }), 1],
      ['不认识的算子 ⇒ 判红（写错的期望不会被当成通过）', frame15({ chip: rec15({}) }), R({ field: 'chip', key: 'hid', op: '近似' }), 1],
      ['不带 key 却要比属性 ⇒ 判红（要求写明比哪个面）', frame15({ chip: rec15({ hid: false }) }), R({ field: 'chip', op: '==', value: false }), 1],
      ['不带 key 的 contains 走整条文本 ⇒ 通过', frame15({ json: rec15({ text: '{ "deleted": true }' }) }), R({ field: 'json', op: 'contains', value: '"deleted": true' }), 0],
      ['单列轨道表记 ⇒ 判为 1 列', frame15({}, { cols: '728px' }), R({ field: 'cols', op: '==', value: 1 }), 0],
      ['两列轨道却期望单列 ⇒ 判红（窄不窄只认渲染结果）', frame15({}, { cols: '260px 576px' }), R({ field: 'cols', op: '==', value: 1 }), 1],
      ['在屏面板逐块对上 ⇒ 通过', frame15({}, { shownPanes: ['form'] }), R({ field: 'shownPanes', op: 'deep==', value: ['form'] }), 0],
      ['在屏面板跳错方向 ⇒ 判红', frame15({}, { shownPanes: ['result'] }), R({ field: 'shownPanes', op: 'deep==', value: ['form'] }), 1],
      ['在屏面板期望一块却给了三块 ⇒ 判红（窄屏没真降级）', frame15({}, { shownPanes: ['catalog', 'form', 'result'] }), R({ field: 'shownPanes', op: 'len==', value: 1 }), 1],
      ['checkbox 实际未勾却期望已勾 ⇒ 判红（危险动作的膛没重新上）', frame15({ c: rec15({ checked: false }) }), R({ field: 'c', key: 'checked', op: '==', value: true }), 1],
      ['记录里根本没写过这个属性 ⇒ 判红（取不到 ≠ 成立）', frame15({ c: rec15({}) }), R({ field: 'c', key: 'checked', op: '==', value: true }), 1],
      ['大于号是严格大于（边界不算通过）', frame15({ n: rec15({ count: 3 }) }), R({ field: 'n', key: 'count', op: '>', value: 3 }), 1],
      ['布尔 false 与文本 false 不算相等？——是相等的（归一读值）', frame15({ h: rec15({ hid: false }) }), R({ field: 'h', key: 'hid', op: '==', value: 'false' }), 0],
      /* 下面两行专门盯"把取不到读成空值"：断言写的是**空就算通过**的形状，
       * 判读一旦把 miss 咽下去、或把缺失当成空值继续比，这两行就会从红掉成绿并被点名
       * （只数问题条数的尺子看不见"换了句话的红"，所以这里补的是红→绿方向的样本）。 */
      ['整帧没回来却断言"文本为空" ⇒ 判红（那是没取到，不是取到空）', null, R({ field: 'id', key: 'text', op: 'empty' }), 1],
      ['选择器没命中却期望"文本等于空串" ⇒ 判红（空值必须由实测记录证明）', frame15({ id: { sel: '#x', missing: true, count: 0, text: '' } }), R({ field: 'id', key: 'text', op: '==', value: '' }), 1],
      /* ── 文字对比度（实测层）：checkInk 同样是外部尺子的求值对象 ── */
      ['墨色全过线 ⇒ 无问题', inkFrame([inkGroup({})]), INK('fail-zero'), 0],
      ['上下文行那种墨（2.86:1）⇒ 恰好一条问题（D7-T-OPT-10 的形状）', inkFrame([inkGroup({ fg: 'rgb(149, 153, 159)' })]), INK('fail-zero'), 1],
      ['白字压在第 4 档那种底上（4.30:1）⇒ 判红', inkFrame([inkGroup({ fg: 'rgb(255, 255, 255)', bg: 'rgb(86, 120, 196)' })]), INK('fail-zero'), 1],
      ['同一对墨：13px 正文判红、24px 大字判绿（门槛跟着字号走，不是恒真）', inkFrame([inkGroup({ fg: 'rgb(130, 130, 130)', px: 24 })]), INK('fail-zero'), 0],
      ['同一对墨换小字号 ⇒ 判红（上一条的红绿是字号带来的，不是判据松了）', inkFrame([inkGroup({ fg: 'rgb(130, 130, 130)', px: 13 })]), INK('fail-zero'), 1],
      ['过了 4.5 但余量不足（4.60:1 薄冰）⇒ 只报不判红', inkFrame([inkGroup({ bg: 'rgb(234, 236, 240)' })]), INK('fail-zero'), 0],
      ['半透明墨没合成就会当深字混过：合成后 3.98:1 ⇒ 判红', inkFrame([inkGroup({ fg: 'rgba(0, 0, 0, 0.5)' })]), INK('fail-zero'), 1],
      ['底栈最外层还带透明度 ⇒ 判红（合成链断了，"看不见"不是"没缺陷"）', inkFrame([inkGroup({ bg: 'rgba(255, 255, 255, 0.5)' })]), INK('fail-zero'), 1],
      ['底栈是空的 ⇒ 判红（这块墨读不出落在哪个底上）', inkFrame([inkGroup({ bg: '' })]), INK('fail-zero'), 1],
      ['多层半透明底合成后再判 ⇒ 通过（压 6% 黑到白底 = 239.7 的实底）', inkFrame([inkGroup({ bg: 'rgba(0, 0, 0, 0.06) | rgb(255, 255, 255)' })]), INK('fail-zero'), 0],
      ['归组计数对不上实测条数 ⇒ 判红（有字没被归进任何组，判读漏了它）', inkFrame([inkGroup({})], { total: 9 }), INK('fail-zero'), 1],
      ['触到归组上限被裁 ⇒ 判红（只覆盖一部分等于没验）', inkFrame([inkGroup({})], { capped: true }), INK('fail-zero'), 1],
      ['这一帧没带回墨色观察 ⇒ 判红（探针字段丢了 ≠ 界面没问题）', frame15({}, {}), INK('fail-zero'), 1],
      ['一处文字都没量到却断言"至少 40 处" ⇒ 判红（零条 = 没走到那一屏）', inkFrame([]), INK('examined>=', { value: 40 }), 1],
      ['量到 45 处 ⇒ examined>=40 通过', inkFrame([inkGroup({ n: 45 })]), INK('examined>=', { value: 40 }), 0],
      ['量到 45 处但不足 60 ⇒ examined>=60 判红（"表没铺开"要能被区分出来）', inkFrame([inkGroup({ n: 45 })]), INK('examined>=', { value: 60 }), 1],
      ['墨色断言用了不认识的算子 ⇒ 判红', inkFrame([inkGroup({})]), INK('近似'), 1],
      ['整帧没回来时的墨色断言 ⇒ 判红（不是跳过）', null, INK('fail-zero'), 1],
      /* ── 整列顺序（D7-T-OPT-11 的判读）：数值序 / 空值末尾 / 不猜 / 不裁 ──
       * 样本值是**手写的顺序**，期望也手写在这里；工具的 checkSeq 只是被求值的对象。
       * 数值口径这里刻意用服务端口径（browser-check 里那份），所以"15 排在 1200 后"是红，
       * 而那正是本轮缺陷在浏览器里的形状——尺子必须能把它认出来。 */
      ['整列升序 ⇒ 无问题', seqFrame15(['-200', '15', '800', '800', '1200', '']), SEQ15('asc'), 0],
      ['按字典序排的"升序" ⇒ 判红（1200 排在 15 前，就是本轮未修前的样子）', seqFrame15(['-200', '1200', '15', '800', '800', '']), SEQ15('asc'), 1],
      /* 期望写的是**问题条数**而不是"红不红"：这一帧同时犯了两个错——数值序断了、空值没在末尾。
       * 只数"有没有红"的尺子，摘掉其中一条核对也不会被点名；写死条数，少报一条就露馅。 */
      ['根本没排序的原样拿去判 asc ⇒ 两条问题（序断了 1 处 + 空值没排末尾 1 个）', seqFrame15(['1200', '15', '', '-200', '800', '800']), SEQ15('asc'), 2],
      ['整列降序 ⇒ 无问题', seqFrame15(['1200', '800', '800', '15', '-200', '']), SEQ15('desc'), 0],
      ['降序时空值翻到最前 ⇒ 判红（空值不参与方向翻转，说了"排末尾"就要做到）', seqFrame15(['', '1200', '800', '800', '15', '-200']), SEQ15('desc'), 1],
      ['升序时空值夹在中间 ⇒ 判红（不是末尾就行，位置错了就是错）', seqFrame15(['-200', '', '15', '800', '1200', '']), SEQ15('asc'), 1],
      ['整列都是空格子 ⇒ 判红（有效数值不足 2 个，顺序无从判定）', seqFrame15(['', '', '']), SEQ15('asc'), 1],
      ['列里混着一个读不成数的格子 ⇒ 判红（不猜它是不是数）', seqFrame15(['-200', 'abc', '15']), SEQ15('asc'), 1],
      ['整列一条都没量到 ⇒ 判红（取不到 ≠ 有序）', seqFrame15([]), SEQ15('asc'), 1],
      ['探针把整列裁断 ⇒ 判红（只量到前半截就宣布"整列有序"是空证书）', seqFrame15(['-200', '15', '800'], { capped: true, count: 70, limit: 60 }), SEQ15('asc'), 1],
      ['seq== 整列逐格对上 ⇒ 通过', seqFrame15(['1200', '15', '']), R({ field: 'col', op: 'seq==', value: ['1200', '15', ''] }), 0],
      ['seq== 少了一行 ⇒ 判红（丢行看不见就等于没测到那行）', seqFrame15(['1200', '15']), R({ field: 'col', op: 'seq==', value: ['1200', '15', ''] }), 1],
      ['seq== 顺序换了 ⇒ 判红（同一些值换个先后也是不符）', seqFrame15(['15', '1200', '']), R({ field: 'col', op: 'seq==', value: ['1200', '15', ''] }), 1],
      ['has 在长文本里找得到片段 ⇒ 通过（不受 160 字窗口限制）', seqFrame15(['{ "total": 6, "items": [ { "row": 1, "cells": [ 1 ] } ]']), R({ field: 'col', op: 'has', value: '"cells": [' }), 0],
      ['has 找不到 ⇒ 判红', seqFrame15(['{ "total": 6 }']), R({ field: 'col', op: 'has', value: '"cells": [' }), 1],
      ['has 但整段没量回来 ⇒ 判红（取不到 ≠ 不含）', seqFrame15([]), R({ field: 'col', op: 'has', value: 'x' }), 1],
      ['序列观察名在这一帧里不存在 ⇒ 判红（场景声明与页面对不上）', frame15({}, { seqs: {} }), R({ field: 'col', op: 'asc' }), 1],
      /* ── 批 V：状态条胶囊那三族话术的两条专用样本 ──
       * 这两条不是重复 seq== 的一般行为，它们钉的是**这一族特有的两种假绿**：
       *   · "一切正常时一句都不说"是设计（M-5 第四条口径），所以**空整列必须合法**——
       *     但若判读把"空"和"取不到"混为一谈，正常态就会红得让人去改产品；
       *   · "没跑过自证"与"跑过了但全没过"是两件事（C-040），前者**不该出现**那颗胶囊；
       *     多出来一颗，就是把"还没问过"画成了结论。 */
      ['状态条整列是空的 ⇒ seq== [] 通过（"正常时一句都不说"是设计，不是取不到）', seqFrame15([]), R({ field: 'col', op: 'seq==', value: [] }), 0],
      ['状态条多出一颗"没能验"的自证胶囊 ⇒ 判红（把"还没问过"画成结论，是三态在屏上塌成一态）', seqFrame15(['本机 3 份数据集，落盘正常', '接入自证：3 个候选没能验']), R({ field: 'col', op: 'seq==', value: ['本机 3 份数据集，落盘正常'] }), 1],
    ];
    const frameProblems = (fn) => (snap, rule) => {
      try {
        return fn(snap, rule);
      } catch (err) {
        return [`判读抛错：${err.message}`];
      }
    };
    const mismatches15 = (fn) => ruler15
      .filter(([label, snap, rule, want]) => frameProblems(fn)(snap, rule).length !== want)
      .map(([label]) => label);
    const broke15 = mismatches15(tool.checkFrame);
    check(
      broke15.length === 0,
      `浏览器验收：外部尺子（手写的 ${ruler15.length} 条期望）在真实判读函数上全部成立`,
      broke15.join(' | '),
    );
    check(
      mismatches15(() => []).length >= 8,
      `浏览器验收：尺子自检——"永远答没问题"的哑判读会被 ${mismatches15(() => []).length} 条期望点名（空证书过不了这关）`,
      '期望表里没有足够的红样本',
    );
    const pessimistic = mismatches15(() => ['随手编一句']).length;
    check(
      pessimistic >= 8,
      `浏览器验收：尺子自检反向也成立——"永远报错"的判读会被 ${pessimistic} 条期望点名（绿样本同样够）`,
      '期望表里没有足够的绿样本',
    );
    const withCheckMutation = (from, to) => {
      if (!checkSrc.includes(from)) {
        throw new Error(`变异落空：browser-check.js 里找不到「${from.slice(0, 48)}」——改不动的变异等于没做变异（C-023 空证书）`);
      }
      return loadTool(checkSrc.replace(from, to), CHECK_JS).checkFrame;
    };
    for (const [title, from, to, expectLabel] of [
      ['"取不到"不再算问题（选择器写错也能绿）', "  const got = pick(snap, rule, miss);\n  if (miss.length) return miss;", '  const got = pick(snap, rule, miss);\n  if (miss.length && rule.op !== \'==\') return miss;', '选择器没命中却期望"文本等于空串" ⇒ 判红（空值必须由实测记录证明）'],
      ['整帧缺失时当成空值继续比', '  if (!snap) {\n    miss.push(`${rule.frame}：这一帧根本没回来（没验到 ≠ 通过）`);\n    return null;\n  }', "  if (!snap) return '';", '整帧没回来却断言"文本为空" ⇒ 判红（那是没取到，不是取到空）'],
      ['empty 变成永远通过（陈旧文本不再被点名）', "      return norm(got).length === 0 ? [] : [describe()];", '      return [];', '残留编号对 empty ⇒ 判红（D5-T-021 的形状）'],
      ['不认识的算子静默通过', "      return [`${where}：不认识的算子 ${rule.op}`];", '      return [];', '不认识的算子 ⇒ 判红（写错的期望不会被当成通过）'],
      ['列数断言永远成立', "    if (rule.op === '==') return n === Number(rule.value) ? [] : [bad()];", "    if (rule.op === '==') return [];", '两列轨道却期望单列 ⇒ 判红（窄不窄只认渲染结果）'],
      ['在屏面板不看内容只看数量', "      return got === want ? [] : [`${rule.frame}/在屏面板 期望 [${want}]，实际 [${got}]${why}`];", '      return (snap.shownPanes || []).length === (rule.value || []).length ? [] : [\'数量不符\'];', '在屏面板跳错方向 ⇒ 判红'],
      ['布尔比较退回 Boolean()（文本 "false" 会被当成真）', "function same(a, b) {\n  if (typeof a === 'number' && typeof b === 'number') return a === b;\n  return norm(a) === norm(b);", "function same(a, b) {\n  if (typeof a === 'number' && typeof b === 'number') return a === b;\n  if (typeof a === 'boolean' || typeof b === 'boolean') return Boolean(a) === Boolean(b);\n  return norm(a) === norm(b);", '布尔 false 与文本 false 不算相等？——是相等的（归一读值）'],
      ['墨色"读不出落在哪个底"不再算问题（看不见被当成没缺陷）', '      ...sum.unverifiable.map((it) => `${inkLabel(it.row)} 读不出：${it.row.stackWhy || it.why}`),', '', '底栈是空的 ⇒ 判红（这块墨读不出落在哪个底上）'],
      ['归组计数不再核对（有字漏进不了任何组也照样绿）', '  if (counted !== obs.total) {', '  if (false) {', '归组计数对不上实测条数 ⇒ 判红（有字没被归进任何组，判读漏了它）'],
      ['归组上限触顶后继续假装覆盖全帧（裁了也不说）', '  if (obs.capped) return [`${where}：归组数量触到上限', '  if (false) return [`${where}：归组数量触到上限', '触到归组上限被裁 ⇒ 判红（只覆盖一部分等于没验）'],
      ['空值末尾不再核对（"空值排末尾"这句说了不做）', '  if (strays.length) {', '  if (false) {', '降序时空值翻到最前 ⇒ 判红（空值不参与方向翻转，说了"排末尾"就要做到）'],
      ['升降序判反（比较方向被写反）', "    const bad = rule.op === 'asc' ? filled[i] < filled[i - 1] : filled[i] > filled[i - 1];", "    const bad = rule.op === 'asc' ? filled[i] > filled[i - 1] : filled[i] < filled[i - 1];", '整列升序 ⇒ 无问题'],
      ['读不成数的格子被当成"跳过"（半列文本混进数值序蒙混过关）', '  if (unreadable.length) {', '  if (false) {', '列里混着一个读不成数的格子 ⇒ 判红（不猜它是不是数）'],
      ['整列被探针裁断后继续判序（只量到前半截）', '  if (rec.capped) {', '  if (false) {', '探针把整列裁断 ⇒ 判红（只量到前半截就宣布"整列有序"是空证书）'],
      ['有效数值不足也照样宣布"没反例"（一列只有一个数就当通过）', '  if (filled.length < 2) {', '  if (false) {', '整列都是空格子 ⇒ 判红（有效数值不足 2 个，顺序无从判定）'],
      ['seq== 只比条数不比内容（换顺序看不出来）', '    return want.length === got.length && want.every((v, i) => v === got[i])', '    return want.length === got.length', 'seq== 顺序换了 ⇒ 判红（同一些值换个先后也是不符）'],
    ]) {
      const red = mismatches15(withCheckMutation(from, to));
      check(red.length > 0, `浏览器验收：变异方向①（故意做错）会被抓住——${title}`, '改坏了却仍全绿：说明尺子是空的');
      check(
        red.includes(expectLabel),
        `浏览器验收：变异「${title}」让该当的那条期望变红（不是碰巧红在别的行）`,
        `实际变红：${red.join(' | ') || '（无）'}`,
      );
    }
    for (const [title, from, to] of [
      ['空串判断换成长度比较（等价）', "      return norm(got).length === 0 ? [] : [describe()];", '      return norm(got) === \'\' ? [] : [describe()];'],
      ['比较改成先归一再取值（等价）', "function same(a, b) {\n  if (typeof a === 'number' && typeof b === 'number') return a === b;\n  return norm(a) === norm(b);", "function same(a, b) {\n  if (typeof a === 'number' && typeof b === 'number') return a === b;\n  const [x, y] = [a, b].map(norm);\n  return x === y;"],
      ['去重换成 filter（等价）', 'const dedupe = (list) => Array.from(new Set(list));', 'const dedupe = (list) => list.filter((x, i) => list.indexOf(x) === i);'],
      ['墨色"有没有读不清的组"换一种写法（等价）', '    return bad.length === 0', '    return !bad.length'],
      ['顺序比较反过来读（等价：a<b 与 b>a 是同一件事）', "    const bad = rule.op === 'asc' ? filled[i] < filled[i - 1] : filled[i] > filled[i - 1];", "    const bad = rule.op === 'asc' ? filled[i - 1] > filled[i] : filled[i - 1] < filled[i];"],
      ['挑出有效数值换成 reduce（等价：null 与 undefined 都不进）', '  const filled = cells.filter((c) => c.n !== null).map((c) => c.n);', "  const filled = cells.reduce((acc, c) => (typeof c.n === 'number' ? acc.concat(c.n) : acc), []);"],
    ]) {
      const red = mismatches15(withCheckMutation(from, to));
      check(red.length === 0, `浏览器验收：变异方向②（等效抖动）不误伤——${title}`, `等效写法却被判红：${red.join(' | ')}`);
    }
    /* 回传通道只有一个口径。两份探针页**不能**共享代码（页面各自被浏览器加载，同源但不同文件），
     * 所以这里不去消灭重复，而是钉住"重复的是同一件事"：三个 token 必须同时在场。 */
    const probeFixtures = fs.readdirSync(FIXTURE_DIR).filter((n) => /probe.*\.html$/i.test(n));
    const channelTokens = ["'/exec'", 'insight_import_table', "'probe:'"];
    const noHtmlComment = (src) => src.replace(/<!--[\s\S]*?-->/g, '');
    const offChannel = (src) => channelTokens.filter((tok) => !noHtmlComment(src).includes(tok));
    check(
      probeFixtures.length === 2,
      '浏览器验收：test/fixtures 下恰好两份探针页（几何量测 + 界面行为），没有第三套通道在长出来',
      `扫到：${probeFixtures.join(' | ') || '（无）'}`,
    );
    /* "如实记录落空"的出口形状两张页不一样：行为探针有 stepErrors / missing 两条出口，
     * 几何探针把找不到的元素记成 null 并把回传包在 try 里。拿一把尺子量两张页必然量错一张，
     * 所以按文件点名各自的锚点——缺哪个点名哪个。 */
    const GAP_ANCHORS = {
      'ui-probe.html': ['stepErrors', 'missing'],
      'geometry-probe.html': ['= null', 'catch'],
    };
    const offGap = (name, src) => (GAP_ANCHORS[name] || ['<这张页没登记锚点>'])
      .filter((a) => !noHtmlComment(src).includes(a));
    const probeSrc = {};
    for (const name of probeFixtures) {
      const src = readSource(path.join(FIXTURE_DIR, name));
      probeSrc[name] = src;
      check(
        offChannel(src).length === 0,
        `浏览器验收：探针页 ${name} 走的是同一条回传通道（/exec + insight_import_table + probe: 前缀）`,
        `缺：${offChannel(src).join(' | ')}`,
      );
      check(
        !!GAP_ANCHORS[name] && offGap(name, src).length === 0,
        `浏览器验收：探针页 ${name} 只回传原始观察值并如实记录落空（${(GAP_ANCHORS[name] || ['未登记']).join(' / ')}），不自己下结论`,
        offGap(name, src).join(' | ') || '页面里找不到"记录落空"的出口——那说明它在替界面宣布成功',
      );
    }
    check(
      probeFixtures.every((n) => !!GAP_ANCHORS[n]),
      '浏览器验收：每张探针页都登记了"记录落空"的锚点（新增探针页先登记，否则这条判据不会替它默认成立）',
      `未登记：${probeFixtures.filter((n) => !GAP_ANCHORS[n]).join(' | ') || '（无）'}`,
    );
    check(
      offGap('ui-probe.html', (probeSrc['ui-probe.html'] || '').replace(/stepErrors/g, 'recorded')).length === 1,
      '浏览器验收：落空锚点判据有牙——把 stepErrors 那条出口抹掉就会被点名（不是恒真锚点）',
      '判据失效（空证书）',
    );
    const firstProbe = probeFixtures.length ? readSource(path.join(FIXTURE_DIR, probeFixtures[0])) : '';
    check(
      offChannel(firstProbe.replace("'/exec'", "'/call'")).length === 1,
      '浏览器验收：上一条通道判据有牙——把通道改成 /call 就会被点名（判据不是恒真锚点）',
      '判据失效（空证书）',
    );
    /* 浏览器那一段只许有一份（四个坑的正确写法治一遍就够，两处就有分叉） */
    const spawns = (src) => codeOnly(src).match(/execFileSync\(|\bspawn\(/g) || [];
    check(
      spawns(driverSrc).length === 1 && spawns(checkSrc).length === 0 && spawns(geoSrc).length === 0,
      '浏览器验收：无头浏览器的启动只写在 browser-driver.js 一处（两个工具都不自己拼参数）',
      `driver ${spawns(driverSrc).length} 处 / check ${spawns(checkSrc).length} / geometry ${spawns(geoSrc).length}`,
    );
    const profileFlag = (src) => codeOnly(src).match(/--user-data-dir=/g) || [];
    check(
      profileFlag(driverSrc).length === 1 && profileFlag(checkSrc).length === 0 && profileFlag(geoSrc).length === 0,
      '浏览器验收：`--user-data-dir` 只出现在驱动里（"每档全新 profile"这条实测结论不会被抄两遍）',
      `driver ${profileFlag(driverSrc).length} 处，工具侧 ${profileFlag(checkSrc).length + profileFlag(geoSrc).length} 处`,
    );
    check(
      profileFlag('args.push(`--user-data-dir=${p}`)').length === 1,
      '浏览器验收：上一条有牙——工具里再拼一份 profile 参数就会被数出来',
      '判据失效（空证书）',
    );
    /* 没有浏览器 / 没有回传 ⇒ 判红，不静默跳过（"取不到 ≠ 正常"在验收器自己身上） */
    const findBody = driverSrc.slice(driverSrc.indexOf('function findBrowser'), driverSrc.indexOf('\n}', driverSrc.indexOf('function findBrowser')));
    check(
      findBody.includes('throw new Error') && !/return null/.test(findBody),
      '浏览器验收：findBrowser 找不到浏览器就抛错（不返回 null、不降级跳过）',
      `函数体：${findBody.replace(/\s+/g, ' ').slice(0, 140)}`,
    );
    check(
      !findBody.replace('throw new Error', 'return null').includes('throw new Error'),
      '浏览器验收：上一条有牙——改成"返回 null"就被抓到（那正是静默跳过的形状）',
      '判据失败（空证书）',
    );
    const noBrowser = (() => {
      try {
        const bare = loadTool(
          driverSrc.replace(/const BROWSER_CANDIDATES = \[[\s\S]*?\]\.filter\(Boolean\);/, 'const BROWSER_CANDIDATES = [];'),
          DRIVER_JS,
        );
        bare.findBrowser();
        return null; // 没抛错 = 静默跳过回来了
      } catch (err) {
        return String(err.message || err);
      }
    })();
    check(
      !!noBrowser && /浏览器/.test(noBrowser) && /DATAINSIGHT_BROWSER/.test(noBrowser),
      '浏览器验收：把候选路径清空后真的抛错，并说清"要设哪个变量"（判红时得告诉人下一步做什么）',
      `实际：${String(noBrowser).slice(0, 120) || '没抛错——静默跳过回来了'}`,
    );
    const stepsBody = checkSrc.slice(checkSrc.indexOf('function checkSteps'), checkSrc.indexOf('\n}', checkSrc.indexOf('function checkSteps')));
    check(
      stepsBody.includes('problems.push') && /没验|不等于/.test(stepsBody) && stepsBody.includes('stepErrors'),
      '浏览器验收：回传缺失与动作落空都被记成问题（"没报错"不等于"做成了"，D5-T-025 同族）',
      `函数体：${stepsBody.replace(/\s+/g, ' ').slice(0, 140)}`,
    );
    check(
      (() => {
        const from = "    problems.push('探针没有回传任何结果（浏览器没跑起来 / 通道断了 / 超时）——这一场景等于没验');";
        if (!checkSrc.includes(from)) throw new Error('变异落空：checkSteps 里找不到那句"没回传"的记录（工具改写后这条自证得跟着改）');
        const blind = loadTool(checkSrc.replace(from, '    /* 变异：回传缺失不再算问题 */'), CHECK_JS);
        const probeCase = CASES15[0];
        const honest = tool.checkSteps(null, probeCase).length > 0;
        const silent = blind.checkSteps(null, probeCase).length === 0;
        return honest && silent;
      })(),
      '浏览器验收：上一条有牙——真把"记成问题"摘掉，checkSteps 对同一份缺失回传就从红变绿（说明守的是行为不是措辞）',
      '判据失效（空证书）',
    );
    /* 收尾看现场，不看返回值（D5-T-025）：驱动里删除必须用 existsSync 复核 */
    const rmBody = driverSrc.slice(driverSrc.indexOf('async function removeProfiles'), driverSrc.indexOf('\n}', driverSrc.indexOf('async function removeProfiles')));
    check(
      /fs\.rmSync\([\s\S]*?fs\.existsSync\(/.test(rmBody) && rmBody.includes('leftovers.push'),
      '浏览器验收：profile 回收删到"确实不存在"为止，兜不住的路径如实报出（清理类验收只看现场，不看调用抛没抛错）',
      `函数体：${rmBody.replace(/\s+/g, ' ').slice(0, 140)}`,
    );
    check(
      !rmBody.replace('gone = !fs.existsSync(dir);', '').includes('fs.existsSync'),
      '浏览器验收：上一条有牙——去掉 existsSync 复核（只看 rmSync 没抛错）就会被抓到',
      '判据失效（空证书）',
    );
    /* 宽度口径不抄第二遍（C-025）：验收器与驱动都不许出现像素断点 */
    check(
      pixelLeaks(checkSrc).length === 0 && pixelLeaks(driverSrc).length === 0,
      '浏览器验收：browser-check / browser-driver 里不出现宽度口径（窄不窄只数渲染出来的网格轨道）',
      `漏了：${[...new Set([...pixelLeaks(checkSrc), ...pixelLeaks(driverSrc)])].join(' | ')}`,
    );
    check(
      pixelLeaks('const narrow = window.innerWidth < 760;').length === 2,
      '浏览器验收：上一条有牙——把"自己比像素"写回验收器就会被抓到',
      '判据失效（空证书）',
    );
    /* 页面不判定（C-018 / C-023）：探针页里不许出现期望与结论 */
    const verdictWords = (src) => noHtmlComment(codeOnly(src)).match(/期望|problems\.push|hits\.push|assert\(/g) || [];
    const uiFixture = path.join(FIXTURE_DIR, 'ui-probe.html');
    check(
      fs.existsSync(uiFixture) && verdictWords(readSource(uiFixture)).length === 0,
      '浏览器验收：界面探针页里没有判定用词（期望全在 Node 侧；页面说"我切好了"不算数）',
      `出现：${verdictWords(fs.existsSync(uiFixture) ? readSource(uiFixture) : '').join(' | ')}`,
    );
    /* ── 整列观察（D7-T-OPT-11）的写法锚点 ──────────────────────────────────
     * 这一轮换来的三条口径，光靠"这一次跑绿了"守不住，得钉在源码写法上：
     *   · 探针抄整列**必须有上限且触顶如实标 capped**——否则 200 行的表只回前 60 格，
     *     判读再严也是在半列上宣布"整列有序"（判据的 covered 口径必须由观察方交出来）；
     *   · 表头方向只认 aria-sort 属性（▲▼ 是给人看的装饰，读屏与验收读的是属性），
     *     且它必须进**逐条记录**——只看第一列等于没看"哪一列被标了方向"；
     *   · 数值口径拿服务端那份 parseNumber：尺子若抄界面里那份，界面把自己算错的方向
     *     也一起"验通过"（C-023 的同一条纪律，落到跨运行时上）。 */
    const uiSrc = probeSrc['ui-probe.html'] || '';
    check(
      /function readSeq\(/.test(uiSrc) && uiSrc.includes('capped: nodes.length > SEQ_MAX'),
      '浏览器验收：整列观察由探针读出并带**实测算出的**截断标记（capped 不是写死的 false）',
      `readSeq 定义 ${/function readSeq\(/.test(uiSrc)} / capped 写法 ${uiSrc.includes('capped: nodes.length > SEQ_MAX')}`,
    );
    check(
      (() => {
        const lie = uiSrc.replace('capped: nodes.length > SEQ_MAX', 'capped: false');
        return !lie.includes('capped: nodes.length > SEQ_MAX');
      })(),
      '浏览器验收：上一条有牙——把 capped 写死成 false（谎报"没裁过"）就落空（锚点不是恒真）',
      '判据失效（空证书）',
    );
    check(
      uiSrc.includes('els, seqs, paneGeo') && checkSrc.includes('seqs: { ...SQ, ...(c.seqs || {}) },'),
      '浏览器验收：整列观察进了每一帧的回传，且 Node 侧把共享清单与场景自己的 seqs 都传给了页面（声明与通道对得上）',
      `探针回传 ${uiSrc.includes('els, seqs, paneGeo')} / 计划带上 ${checkSrc.includes('seqs: { ...SQ, ...(c.seqs || {}) },')}`,
    );
    check(
      !checkSrc.replace('seqs: { ...SQ, ...(c.seqs || {}) },', 'seqs: {},').includes('seqs: { ...SQ, ...(c.seqs || {}) },'),
      '浏览器验收：上一条有牙——计划里不把场景的 seqs 传下去（页面就只会按共享清单抄列）立刻落空',
      '判据失效（空证书）',
    );
    check(
      (noHtmlComment(uiSrc).match(/'aria-sort'/g) || []).length === 2
        && !/sortIcon|sort__mark|▲|▼/.test(noHtmlComment(codeOnly(uiSrc))),
      '浏览器验收：排序方向只从 aria-sort 属性取（两处属性清单：逐条记录 + 单条记录），页面不自己认 ▲▼ 那种装饰字符',
      `'aria-sort' 出现 ${(noHtmlComment(uiSrc).match(/'aria-sort'/g) || []).length} 次`,
    );
    check(
      (noHtmlComment(uiSrc.replace(/'aria-sort', /g, '')).match(/'aria-sort'/g) || []).length === 0,
      '浏览器验收：上一条有牙——把 aria-sort 从属性清单里拿掉，逐条记录就读不到方向了（量到的是"屏幕说没说"，不是"数据对不对"）',
      '判据失效（空证书）',
    );
    check(
      checkSrc.includes("require('../lib/insight-lib.cjs').parseNumber") && !/function parseNumber/.test(checkSrc),
      '浏览器验收：整列顺序的数值口径来自服务端那份 parseNumber，验收器自己不写第二份（否则界面算错、验收器跟着算错）',
      `服务端那份 ${checkSrc.includes("require('../lib/insight-lib.cjs').parseNumber")} / 本地是否另写 ${/function parseNumber/.test(checkSrc)}`,
    );
    check(
      (() => {
        const fake = checkSrc.replace("require('../lib/insight-lib.cjs').parseNumber", 'require(\'./local-copy\').parseNumber');
        return !fake.includes("require('../lib/insight-lib.cjs').parseNumber");
      })(),
      '浏览器验收：上一条有牙——数值口径一旦换成本地副本，锚点立刻落空（守的是来源，不是措辞）',
      '判据失效（空证书）',
    );
    /* 点目录条目只许按名字开头（clickName），不许按包含（clickText）：
     * 本轮实测踩到的坑——点「insight_import_table」却选中了 insight_get_column_profile，
     * 因为它的描述里写着"需要先 insight_import_table 导入"。目录条目文本以方法名开头，
     * startsWith 恰好是唯一不出错的取法。 */
    const capStepWrong = (list) => list.filter((c) => (c.steps || [])
      .some((s) => s.do === 'clickText' && /capList/.test(String(s.list || ''))));
    check(
      capStepWrong(CASES15).length === 0
        && CASES15.some((c) => (c.steps || []).some((s) => s.do === 'clickName' && /capList/.test(String(s.list || ''))))
        && uiSrc.includes('.trim().startsWith(s.name)'),
      '浏览器验收：选能力一律用 clickName（按名开头）——目录里 includes 会命中别的条目描述里提到的方法名（本轮就是这么点错一次的）',
      `仍用 clickText 点目录：${capStepWrong(CASES15).map((c) => c.id).join(' | ') || '（无）'}；探针有 clickName：${/clickName: \(s\)/.test(uiSrc)}；按开头匹配：${uiSrc.includes('.trim().startsWith(s.name)')}`,
    );
    check(
      capStepWrong([{ id: 'x', steps: [{ do: 'clickText', list: '#capList .cap', text: 'insight_delete_dataset' }] }]).length === 1,
      '浏览器验收：上一条有牙——写回一次按包含点目录就会被点名（判据不是恒真）',
      '判据失效（空证书）',
    );

    /* 16) 文字对比度（一把尺子 test/contrast-ruler.js，两处消费：这一类守写法、browser-check 验结果）。
     *     为什么必须两条腿（C-024）：静态能确定"同一个规则块里配出来的那对颜色读不读得清"，
     *     但"这块墨最终落在哪块底上"由继承与运行时决定——只有浏览器知道；反过来，
     *     只靠浏览器量又守不住写法：一个没被任何场景走到的状态（比如热力格第 4 档）就永远没人看。
     *     本轮撞上的两处（D7-T-OPT-10 的起点，都是六道闸门全绿 + 浏览器实测才现形）：
     *       · 证据回查表的上下文行用 --gray-400，白底实测 2.86:1 —— 一次拖下 105/308 条文字；
     *       · 热力格第 4 档白字 4.30:1（11px 等宽数字），"改白字"那一步本身没读过线。
     *     尺子的算式必须对**外部手算样本**负责（C-023）：数字写在这几条断言之外的数据里，
     *     由尺子算，算错就红；样本还各带一个"红→绿方向"，防止门槛写死成恒真。 */
    const RULER = require('./contrast-ruler');
    const rulerSrc = readSource(path.join(__dirname, 'contrast-ruler.js'));
    check(
      typeof RULER.sweepCss === 'function' && typeof RULER.judgeInk === 'function'
        && typeof RULER.thresholdFor === 'function' && typeof RULER.parseColor === 'function',
      '对比度：尺子在测试侧且可被要求（parseColor / thresholdFor / judgeInk / sweepCss 四件套齐）',
      `导出：${Object.keys(RULER).join('/')}`,
    );
    const consoleInk = fs.readdirSync(CONSOLE_DIR).filter((n) => /\.(js|css)$/.test(n))
      .filter((n) => /0\.2126|contrastRatio|relative luminance/i.test(readSource(path.join(CONSOLE_DIR, n))));
    check(
      consoleInk.length === 0,
      '对比度：产品目录里没有第二份对比度算式（一处算式两个消费方，不许各抄一份）',
      `出现：${consoleInk.join(' | ')}`,
    );
    check(
      /0\.2126/.test(rulerSrc) && !/0\.2126/.test(readSource(path.join(CONSOLE_DIR, 'app.css'))),
      '对比度：上一条有牙——算式确实只在尺子里（把 0.2126 抄进 app.css 立刻被点名）',
      '判据失效（空证书）',
    );

    /* 外部尺子①：颜色值解析。空格形态（本仓 :root 的写法）与逗号形态都要认，
     * 认不出来必须返回 null 而不是"猜一个"——第一版盘点就是栽在把空格形态读成 NaN，
     * 于是矩阵静默变空、给出"全过"的假绿。 */
    const COLOR_SAMPLES = [
      ['rgb(255 255 255)', { r: 255, g: 255, b: 255, a: 1 }],
      ['rgb(32, 33, 36)', { r: 32, g: 33, b: 36, a: 1 }],
      ['rgba(0 0 0 0.5)', { r: 0, g: 0, b: 0, a: 0.5 }],
      ['#fff', { r: 255, g: 255, b: 255, a: 1 }],
      ['#808080', { r: 128, g: 128, b: 128, a: 1 }],
      ['  rgb(1 2 3)  ', { r: 1, g: 2, b: 3, a: 1 }],
      ['transparent', null],
      ['rgb(300 0 0)', null],
      ['rgba(0 0 0 1.5)', null],
      ['rgb(1 2)', null],
      ['hsl(0 0% 0%)', null],
      ['', null],
    ];
    const colorBad = COLOR_SAMPLES.filter(([text, want]) => {
      const got = RULER.parseColor(text);
      if (want === null) return got !== null;
      return !got || got.r !== want.r || got.g !== want.g || got.b !== want.b || got.a !== want.a;
    });
    check(
      colorBad.length === 0,
      `对比度：颜色值解析对外部样本负责（${COLOR_SAMPLES.length} 条，含空格形态与四种"认不出就说认不出"）`,
      colorBad.map(([t]) => JSON.stringify(t)).join(' | '),
    );

    /* 外部尺子②：门槛。大字线（≥24px，或 ≥18.66px 且 ≥700）走 3.0，其余 4.5；
     * 读不出的字号字重**保守按 4.5**，不许因为"不知道"就放行。
     * 23.9 那两个样本是刻意配的：同一像素、只有字重不同 ⇒ 结论必须不同，
     * 只按像素判实现的写法在这两条上就会分道（第一版我把它写成了"23.9/900 应 4.5"，
     * 那是样本错了不是尺子错了——WCAG 的加粗大字线本来就在 18.66px 那头）。 */
    const THRESHOLD_SAMPLES = [
      [[24, 400], 3], [[23.9, 400], 4.5], [[23.9, 900], 3], [[18.66, 700], 3],
      [[18.66, 699], 4.5], [[18.65, 700], 4.5], [[11, 400], 4.5], [[13, 600], 4.5],
      [[NaN, 400], 4.5], ['x', 4.5],
    ];
    const threshBad = THRESHOLD_SAMPLES.filter(([args, want]) => RULER.thresholdFor(args[0], args[1]) !== want);
    check(
      threshBad.length === 0,
      `对比度：AA 门槛对外部样本负责（${THRESHOLD_SAMPLES.length} 条，含大字线两侧与"读不出就保守"）`,
      threshBad.map(([a, want]) => `${a[0]}/${a[1]} 应 ${want} 实 ${RULER.thresholdFor(a[0], a[1])}`).join(' | '),
    );

    /* 外部尺子③：比值算式本身。21 / 4.5 边界 / 半透明合成 / 同色，都是手算好写死的。 */
    const RATIO_SAMPLES = [
      ['#000000', '#ffffff', 21.00],
      ['#ffffff', '#000000', 21.00],
      ['rgb(149 153 159)', 'rgb(255 255 255)', 2.86],
      ['rgb(102 106 112)', 'rgb(255 255 255)', 5.44],
      ['rgb(102 106 112)', 'rgb(234 236 240)', 4.60],
      ['rgb(74 108 180)', 'rgb(255 255 255)', 5.13],
      ['rgb(86 120 196)', 'rgb(255 255 255)', 4.30],
      ['rgb(32 33 36)', 'rgb(141 168 221)', 6.73],
      ['rgb(128 128 128)', 'rgb(128 128 128)', 1.00],
    ];
    const ratioBad = RATIO_SAMPLES.filter(([a, b, want]) => {
      const got = RULER.contrastRatio(RULER.parseColor(a), RULER.parseColor(b));
      return got === null || Math.round(got * 100) / 100 !== want;
    });
    check(
      ratioBad.length === 0,
      `对比度：对比率对外部手算样本负责（${RATIO_SAMPLES.length} 条，四舍五入到 2 位比）`,
      ratioBad.map(([a, b, want]) => `${a} on ${b} 应 ${want} 实 ${RULER.contrastRatio(RULER.parseColor(a), RULER.parseColor(b))}`).join(' | '),
    );
    check(
      RULER.contrastRatio(RULER.parseColor('rgb(0 0 0)'), null) === null
        && RULER.contrastRatio({ r: NaN, g: 0, b: 0, a: 1 }, RULER.parseColor('#fff')) === null,
      '对比度：算不出来时返回 null 而不是"1.00 通过"（坏输入不许装成同色）',
      '把 null 吞成了数',
    );
    const mixed = RULER.composite(RULER.parseColor('rgba(0 0 0 0.5)'), RULER.parseColor('#ffffff'));
    check(
      mixed && [mixed.r, mixed.g, mixed.b].every((n) => Math.abs(n - 127.5) < 0.01),
      '对比度：半透明前景先合成到不透明底再算（50% 黑压白 = 127.5，不是"直接当黑字"）',
      JSON.stringify(mixed),
    );

    /* 外部尺子③b：底色栈的合成。实测层拿到的不是一个颜色而是一摞层（越靠前越靠近那行字），
     * 顺序合成是**有方向**的算式——把两层反过来读会得到另一个实色，所以样本必须是不对称的一对。 */
    const STACK_SAMPLES = [
      ['rgb(255 255 255)', 255, 255, 255, null],
      ['rgba(0 0 0 0.25) | rgb(255 255 255)', 191.25, 191.25, 191.25, null],
      ['rgba(255 255 255 0.25) | rgb(0 0 0)', 63.75, 63.75, 63.75, null],
      ['rgba(0 0 0 / 0.06) | rgb(255 255 255)', 239.7, 239.7, 239.7, null],
      ['rgba(255 255 255 0.5) | rgba(0 0 0 0.5) | rgb(0 0 0)', 127.5, 127.5, 127.5, null],
      ['rgba(255 255 255 / 0.5)', null, null, null, '还带透明度'],
      ['', null, null, null, '底色栈是空的'],
      ['color(srgb 1 0 0)', null, null, null, '不是可解析的颜色'],
      ['rgb(255 255 255) | rgb(0 0 0)', 255, 255, 255, null],
    ];
    const stackBad = STACK_SAMPLES.filter(([text, r, g, b, whyNeed]) => {
      const got = RULER.stackToColor(text);
      if (r === null) return !(!got.color && String(got.why).includes(whyNeed));
      return !got.color || Math.abs(got.color.r - r) > 0.01 || Math.abs(got.color.g - g) > 0.01 || Math.abs(got.color.b - b) > 0.01;
    });
    check(
      stackBad.length === 0,
      `对比度：底色栈按"越靠前越靠近那行字"合成（${STACK_SAMPLES.length} 条，含两层不对称样本与四种读不出的如实说法）`,
      stackBad.map(([t]) => `${JSON.stringify(t)} → ${JSON.stringify(RULER.stackToColor(t))}`).join(' | '),
    );
    check(
      RULER.stackToColor('rgba(0 0 0 0.25) | rgb(255 255 255)').color.r === 191.25
        && RULER.stackToColor('rgba(255 255 255 0.25) | rgb(0 0 0)').color.r === 63.75,
      '对比度：上一条有牙——同两层换个先后就是另一个实色（191.25 对 63.75），说明合成方向真在被验而不是摆设',
      '栈序无关紧要 = 方向没被钉住',
    );

    /* 外部尺子④：一条观察值 → 结论。同一对颜色必须**两个方向都有样本**：
     * 小字判红、大字判绿——否则"门槛永远够不着"这种错法看不出来。 */
    const INK_SAMPLES = [
      { fg: 'rgb(149 153 159)', bg: 'rgb(255 255 255)', px: 11, wt: 400, kind: 'fail' },
      { fg: 'rgb(102 106 112)', bg: 'rgb(234 236 240)', px: 11, wt: 400, kind: 'thin' },
      { fg: 'rgb(102 106 112)', bg: 'rgb(255 255 255)', px: 13, wt: 400, kind: 'pass' },
      { fg: 'rgb(86 120 196)', bg: 'rgb(255 255 255)', px: 20, wt: 700, kind: 'pass' },
      { fg: 'rgb(0 0 0 / 0.5)', bg: 'rgb(255 255 255)', px: 12, wt: 400, kind: 'fail' },
      { fg: 'rgb(0 0 0)', bg: 'rgba(255 255 255 / 0.5)', px: 12, wt: 400, kind: 'unverifiable' },
      { fg: 'rgb(0 0 0)', bg: '不是颜色', px: 12, wt: 400, kind: 'unverifiable' },
    ];
    const inkBad = INK_SAMPLES.filter((s) => RULER.judgeInk({ fg: RULER.parseColor(s.fg), bg: RULER.parseColor(s.bg), px: s.px, wt: s.wt }).kind !== s.kind);
    check(
      inkBad.length === 0,
      `对比度：单条判读对外部样本负责（${INK_SAMPLES.length} 条 = 红/薄冰/绿/大字绿/半透明红/底不可合成/读不出）`,
      inkBad.map((s) => `${s.fg} on ${s.bg}@${s.px}/${s.wt} 应 ${s.kind} 实 ${RULER.judgeInk({ fg: RULER.parseColor(s.fg), bg: RULER.parseColor(s.bg), px: s.px, wt: s.wt }).kind}`).join(' | '),
    );
    const summ = RULER.summarizeInk([
      { fg: RULER.parseColor('rgb(149 153 159)'), bg: RULER.parseColor('rgb(255 255 255)'), px: 11, wt: 400, n: 105 },
      { fg: RULER.parseColor('rgb(32 33 36)'), bg: RULER.parseColor('rgb(255 255 255)'), px: 13, wt: 600, n: 3 },
    ]);
    check(
      summ.examined === 108 && summ.failed.length === 1 && summ.minRatio < 2.9 && RULER.summarizeInk([]).examined === 0,
      '对比度：汇总按 n 计数（覆盖 105+3=108 条），空样本集 examined=0 —— 实测层"零条=没量到"靠这条撑住',
      JSON.stringify({ e: summ.examined, f: summ.failed.length, min: summ.minRatio }),
    );

    /* 真 CSS 盘点：判红为零，但**覆盖面本身**也是判据——只数违例不数条数，
     * 就是把选择器解析弄坏了也能"全过"（第一版盘点把空格形态的 rgb() 读成 NaN，
     * 矩阵直接空掉，给出的正是"0 条不合格"）。 */
    const ink = RULER.sweepCss(css);
    check(
      ink.unbalanced === 0 && ink.errors.length === 0,
      '对比度：app.css 能整份解析（括号配平、每个 token 都算得出颜色；解析不出一律判红不静默跳过）',
      `停在深度 ${ink.unbalanced}；告警：${ink.errors.slice(0, 3).join(' | ')}`,
    );
    check(
      ink.colorDecls >= 40 && ink.blocks >= 120,
      `对比度：盘点确实覆盖了样式表（${ink.colorDecls} 条 color 声明 / ${ink.blocks} 个规则块，其中反白字 ${ink.inverseDecls} 条）`,
      '覆盖条数掉下来了——说明解析器没在真读，而不是"没有缺陷"',
    );
    check(
      ink.violations.length === 0,
      `对比度：每一条能静态定底的墨都过 AA（盘到 ${ink.audited.length + ink.thin.length} 对，最低 ${[...ink.audited, ...ink.thin].reduce((m, x) => Math.min(m, x.ratio), 99).toFixed(2)}:1；薄冰 ${ink.thin.length} 对只报不判红）`,
      ink.violations.map((v) => `[${v.rule}] ${v.sel.slice(0, 40)} ${v.fg}${v.bg ? ' on ' + v.bg + '=' + v.ratio.toFixed(2) : ''} ${v.why}`).join(' ｜ '),
    );
    /* 静态盘不到的那几条不是"没缺陷"，是"看不见"——必须逐条登记，多一条红、少一条也红。 */
    const SAMPLE_ROOT = ':root{--surface: rgb(255 255 255);--background: rgb(245 246 247);--ink: rgb(102 106 112);}';
    const INK_GAPS = [{ sel: '.thsort', value: 'inherit' }];
    const gapKey = (u) => `${u.sel.split(',')[0].trim()}|${u.value}`;
    const gapGot = ink.unpin.map(gapKey).sort();
    check(
      gapGot.join(' ') === INK_GAPS.map(gapKey).sort().join(' '),
      '对比度：静态配不出的声明逐条有登记（新增未登记 ⇒ 红；登记已过时 ⇒ 也红，由实测层兜的底要写清楚）',
      `实际：${gapGot.join(' ') || '（无）'}`,
    );
    /* 有牙要咬在"缺口清单会长"这件事上，而不是咬在清单内容上：
     * 三种"静态配不出"的写法（继承的墨色 / 组件里写字面量 / 底色是渐变）都必须落进 unpin，
     * 而唯一能静态定底的 token 写法必须**不**落进去——否则这条清单可以是恒空数组。 */
    const unpinOf = (body) => RULER.sweepCss(SAMPLE_ROOT + body).unpin.length;
    check(
      unpinOf('.y { color: inherit; }') === 1
        && unpinOf('.y { color: rgb(12 12 12); }') === 1
        && unpinOf('.y { color: var(--ink); background: linear-gradient(a,b); }') === 1
        && unpinOf('.y { color: var(--ink); }') === 0,
      '对比度：上一条有牙——"静态配不出"的三种写法都真的进清单，token 配 token 的那条不进（清单不是恒空）',
      `继承 ${unpinOf('.y { color: inherit; }')} / 字面量 ${unpinOf('.y { color: rgb(12 12 12); }')} / 渐变底 ${unpinOf('.y { color: var(--ink); background: linear-gradient(a,b); }')} / token ${unpinOf('.y { color: var(--ink); }')}`,
    );

    /* 双向变异：四条方向①（把缺陷写回去，红必须落在该当那一行）+ 一条方向②（等效改写必须绿）。 */
    const mutate = (from, to, where) => {
      if (!css.includes(from)) throw new Error(`变异落空：app.css 里没有「${where}」要找的那段（判据跟着改，别改样本）`);
      return css.replace(from, to);
    };
    const ctxAt = css.indexOf('tr.row--context');
    const ctxBlock = ctxAt < 0 ? '' : css.slice(ctxAt, css.indexOf('}', ctxAt));
    const m1 = mutate(ctxBlock, ctxBlock.replace('var(--muted-foreground)', 'var(--gray-400)'), '上下文行整块');
    const v1 = RULER.sweepCss(m1).violations;
    check(
      v1.length > 0 && v1.every((x) => x.sel.includes('row--context')) && v1[0].ratio < 3,
      '对比度：变异①有牙——把上下文行的墨色换回 --gray-400，判红必须落在这一行且低于 3:1（正是实测 2.86 那一处）',
      JSON.stringify(v1.map((x) => [x.sel.slice(0, 24), +x.ratio.toFixed(2)])),
    );
    const m2 = mutate('--heat-4: rgb(74 108 180)', '--heat-4: rgb(86 120 196)', '热力第 4 档底色');
    const v2 = RULER.sweepCss(m2).violations;
    check(
      v2.length === 1 && v2[0].sel.includes("data-level='4'") && Math.abs(v2[0].ratio - 4.3) < 0.02,
      '对比度：变异②有牙——把第 4 档亮回去，红点在那一档且比值复现 4.30（守的是算出来的数不是字面量）',
      JSON.stringify(v2.map((x) => [x.sel.slice(0, 28), x.ratio === null ? null : +x.ratio.toFixed(2)])),
    );
    const btnAt = css.indexOf('.btn--primary {');
    const btnBlock = css.slice(btnAt, css.indexOf('}', btnAt));
    const m3 = mutate(btnBlock, btnBlock.replace('  background: var(--primary);\n', ''), '.btn--primary 的底色声明');
    const v3 = RULER.sweepCss(m3).violations;
    check(
      v3.length === 1 && v3[0].rule === 'b' && v3[0].sel.includes('btn--primary'),
      '对比度：变异③有牙——反白字所在的块一摘掉底色就判红（这类"白字压到哪块底由继承说了算"最难看见）',
      JSON.stringify(v3.map((x) => [x.rule, x.sel.slice(0, 24)])),
    );
    const m4 = mutate('--green-600: rgb(38 122 82)', '--green-600: rgb(74 148 106)', 'success 的色值');
    const v4 = RULER.sweepCss(m4).violations;
    check(
      v4.length > 0 && v4.some((x) => x.fg === '--success'),
      '对比度：变异④有牙——只动 token 的色值（不改任何组件）判据就跟着红，说明量的是颜色不是名字',
      JSON.stringify(v4.map((x) => [x.fg, x.ratio === null ? null : +x.ratio.toFixed(2)])),
    );
    const redSample = RULER.sweepCss(`${SAMPLE_ROOT.replace('--ink: rgb(102 106 112)', '--ink: rgb(149 153 159)')}.a { color: var(--ink); }`).violations.length;
    const greenSample = RULER.sweepCss(`${SAMPLE_ROOT}.a { color: var(--ink); }`).violations.length;
    check(
      redSample > 0 && greenSample === 0,
      '对比度：判据有红→绿方向（同一处写法，浅一档的灰判红、深一档的灰判绿；门槛不是恒真）',
      `红 ${redSample} 条 / 绿 ${greenSample} 条`,
    );

    /* 热力六档是本轮改动直接碰到的有序标度：深浅是唯一的有序编码，
     * 档位乱序或某一档换了字色就读不出来了，所以两件事都要钉住。 */
    const heatTable = RULER.tokenTable(css);
    const heat = [];
    for (let i = 0; i <= 5; i += 1) {
      const got = RULER.resolveToken(`--heat-${i}`, heatTable);
      if (got.error) { heat.push(null); continue; }
      heat.push(got.color);
    }
    check(
      heat.every((c) => c) && heat.every((c, i) => i === 0 || RULER.luminance(heat[i - 1]) > RULER.luminance(c)),
      '对比度：热力六档由浅到深严格单调（同色系里深浅是唯一有序编码，乱序等于图例说谎）',
      heat.map((c, i) => (c ? RULER.luminance(c).toFixed(3) : `第 ${i} 档解析不出`)).join(' > '),
    );
    const cellLevels = [...css.matchAll(/\.chart__cell\[data-level='(-?\d)'\]\s*\{([^}]*)\}/g)]
      .map((m) => ({ level: Number(m[1]), body: m[2].replace(/\s+/g, ' ').trim() }));
    const inkOfCell = (item) => {
      const cm = /color:\s*var\((--[a-z0-9_-]+)\)/.exec(item.body);
      const bm = /background:\s*var\((--[a-z0-9_-]+)\)/.exec(item.body);
      const fg = RULER.resolveToken(cm ? cm[1] : '--foreground', heatTable);
      const bg = RULER.resolveToken(bm ? bm[1] : '--none', heatTable);
      if (fg.error || bg.error) return null;
      return RULER.judgeInk({ fg: fg.color, bg: bg.color, px: 11, wt: 400 });
    };
    /* 档位一共 7 块：0..5 是有值的六档，'-1' 是"这一格没有值"——chart.js 给它写的是空文本，
     * 没有墨要读，所以它不在过线的对象里，但**块数本身**要钉住（少一档=标度塌了，多一档=有人偷偷加档）。 */
    const cellInk = cellLevels.filter((x) => x.level >= 0).map((x) => ({ ...x, v: inkOfCell(x) }));
    const cellBad = cellInk.filter((x) => !x.v || x.v.kind === 'fail' || x.v.kind === 'unverifiable');
    const cellMin = cellInk.filter((x) => x.v && typeof x.v.ratio === 'number').reduce((m, x) => Math.min(m, x.v.ratio), 99);
    check(
      cellLevels.length === 7 && cellInk.length === 6 && cellBad.length === 0,
      `对比度：热力每一档按它真正用的那个字色过线（六档 0..5 全查，按 11px 等宽数字算，最低 ${cellMin.toFixed(2)}:1）`,
      `块数 ${cellLevels.length}（有值 ${cellInk.length}），不过的 ${JSON.stringify(cellBad.map((x) => x.level))}`,
    );
    const onHeat4 = RULER.judgeInk({ fg: RULER.parseColor('rgb(255 255 255)'), bg: RULER.parseColor('rgb(74 108 180)'), px: 11, wt: 400 });
    const onOldHeat4 = RULER.judgeInk({ fg: RULER.parseColor('rgb(255 255 255)'), bg: RULER.parseColor('rgb(86 120 196)'), px: 11, wt: 400 });
    check(
      onOldHeat4.kind === 'fail' && onHeat4.kind === 'pass',
      `对比度：上一条有牙——同一格白字换回原来那档底色就判红（${onOldHeat4.ratio.toFixed(2)}），换成现在这档才判绿（${onHeat4.ratio.toFixed(2)}）`,
      `亮档 ${onOldHeat4.kind} / 现档 ${onHeat4.kind}`,
    );
    const swapped = css.replace('--heat-4: rgb(74 108 180)', '--heat-4: rgb(150 175 225)');
    check(
      RULER.luminance(RULER.resolveToken('--heat-4', RULER.tokenTable(swapped)).color)
        > RULER.luminance(RULER.resolveToken('--heat-3', RULER.tokenTable(swapped)).color),
      '对比度：上一条有牙——把第 4 档调到比第 3 档还浅，单调性判据立刻红（不是恒真）',
      '判据失效（空证书）',
    );

    /* 17) 行类能力的表格形状：数组单元格按**能力声明**摊平成列（判据住在 table.js）。
     *     起因是实测：insight_list_rows / insight_filter_rows 的结果表只有两列
     *     「row | cells」，一行数据被压成一格 JSON 文本——这两条能力存在的意义就是"让人看行"，
     *     而界面上恰恰最看不清行。修它的方式不能是前端猜列名（猜出来的表头会被当成事实读），
     *     所以列名与类型由能力声明（columnList）给出，前端只按声明摊，摊不开就保留原样。
     *     三条口径各配正反两面：摊不开⇒不摊（不编表头）/ 摊平不改写原返回 /
     *     列类型以声明为权威，而前端那份"文本→数值"必须与服务端 parseNumber **同样本一致**
     *     ——两份实现住在两个运行时（浏览器拿不到 lib/insight-lib.cjs），分叉只能靠对照堵住（C-017 同族）。 */
    const tbWindow = {};
    new Function('window', table)(tbWindow);
    const TB = tbWindow.InsightTable;
    check(
      !!TB && ['pickTable', 'tableFromList', 'namesOf', 'expandCount', 'expandedNote'].every((k) => typeof TB[k] === 'function'),
      '表格形状：table.js 暴露 InsightTable 供闸门直接求值（判据不住在渲染代码里）',
      TB ? Object.keys(TB).join(',') : '取不到 InsightTable',
    );

    const TB_NAMES = [
      { name: '门店', type: 'text' }, { name: '月份', type: 'text' },
      { name: '销售额', type: 'number' }, { name: '订单量', type: 'number' },
    ];
    const tbResult = (names, cells) => ({
      total: 3,
      ...(names ? { columnList: names } : {}),
      items: [
        { row: 1, cells: cells || ['东店', '1月', '1200', '30'] },
        { row: 2, cells: ['东店', '3月', '', '15'] },
        { row: 3, cells: ['西店', '2月', '-200', '8'] },
      ],
    });

    /* 外部尺子①：什么形状该摊、什么形状不许摊。期望全部写在这里，不从 table.js 反推。 */
    const TB_SHAPE = [
      ['声明与单元格同名同数 ⇒ 摊成列', tbResult(TB_NAMES), ['row', '门店', '月份', '销售额', '订单量'], 1],
      ['没有 columnList ⇒ 不摊（一格 JSON 也比编出来的表头诚实）', tbResult(null), ['row', 'cells'], 0],
      ['声明的列数对不上 ⇒ 不摊', tbResult(TB_NAMES.slice(0, 3)), ['row', 'cells'], 0],
      ['单元格数组长度不一致 ⇒ 不摊', { columnList: TB_NAMES, items: [{ row: 1, cells: ['a', 'b', 'c', 'd'] }, { row: 2, cells: ['a', 'b'] }, { row: 3, cells: ['a', 'b', 'c', 'd'] }] }, ['row', 'cells'], 0],
      ['数组里混着对象 ⇒ 不摊（不是原始值）', { columnList: TB_NAMES, items: [{ row: 1, cells: ['a', {}, 'c', 'd'] }, { row: 2, cells: ['a', 'b', 'c', 'd'] }, { row: 3, cells: ['a', 'b', 'c', 'd'] }] }, ['row', 'cells'], 0],
      ['列名撞上行里已有的键 ⇒ 带父列前缀，谁也不丢', { columnList: [{ name: 'row', type: 'text' }, { name: '月份', type: 'text' }, { name: '销售额', type: 'number' }, { name: '订单量', type: 'number' }], items: [{ row: 1, cells: ['东店', '1月', '1200', '30'] }] }, ['row', 'cells·row', '月份', '销售额', '订单量'], 1],
    ];
    const shapeBad = TB_SHAPE.filter(([name, result, keys]) => {
      const t = TB.pickTable(result);
      return !t || t.keys.join('|') !== keys.join('|');
    });
    check(
      shapeBad.length === 0,
      `表格形状：摊不摊由外部样本说了算（${TB_SHAPE.length} 条：能摊 / 四种不能摊 / 撞名退一格）`,
      shapeBad.map(([n, r]) => `${n} → ${JSON.stringify(TB.pickTable(r) && TB.pickTable(r).keys)}`).join(' ｜ '),
    );
    check(
      TB_SHAPE.filter(([, , , want]) => want === 1).every(([n, r]) => (TB.pickTable(r).expanded || []).length === 1)
        && TB_SHAPE.filter(([, , , want]) => want === 0).every(([n, r]) => (TB.pickTable(r).expanded || []).length === 0),
      '表格形状：上一条有牙——"摊了没有"记在 expanded 里，五种不摊的形状一条也没偷偷摊开',
      TB_SHAPE.map(([n, r]) => `${n}=${(TB.pickTable(r).expanded || []).length}`).join(' ｜ '),
    );
    const tbTyped = TB.pickTable(tbResult(TB_NAMES));
    check(
      tbTyped.types['销售额'] === 'number' && tbTyped.types['门店'] === 'text' && !('row' in tbTyped.types),
      '表格形状：类型只跟着声明走，未摊的列没有声明就不给类型（不猜）',
      JSON.stringify(tbTyped.types),
    );
    /* 12 列预算：装不下就整列不摊，而不是"摊到第 11 列悄悄停住"——少列必须看得见。 */
    const wideNames = Array.from({ length: 12 }, (unused, i) => ({ name: `列${i + 1}`, type: 'text' }));
    const wide = TB.pickTable({ columnList: wideNames, items: [{ note: 'x', cells: wideNames.map((c) => c.name) }] });
    check(
      wide.keys.join('|') === 'note|cells' && wide.expanded.length === 0,
      `表格形状：宽表整列不摊（1 个已有列 + 12 个声明 = 装不下）⇒ 保留原样，绝不"摊一半"少几列没人说（当前 ${wide.keys.length} 列）`,
      JSON.stringify(wide.keys),
    );
    /* 摊平是新造行对象，原返回一个字节都不动——「JSON」视图仍要看到能力给的东西。 */
    const tbBefore = JSON.stringify(tbResult(TB_NAMES).items);
    const tbFresh = tbResult(TB_NAMES);
    const tbAfter = TB.pickTable(tbFresh);
    check(
      JSON.stringify(tbFresh.items) === tbBefore && tbAfter.rows[0] !== tbFresh.items[0],
      '表格形状：摊平不改写原返回（行对象是新造的，「JSON」视图看到的仍是能力原样的 cells）',
      `原返回=${JSON.stringify(tbFresh.items[0]).slice(0, 60)}`,
    );
    const noteOn = TB.expandedNote(tbAfter);
    check(
      noteOn.includes('列清单') && noteOn.includes('JSON') && TB.expandedNote(TB.pickTable(tbResult(null))) === '',
      '表格形状：摊了就要在表格说明里写清楚列从哪来、原返回在哪看；没摊就不吭声',
      JSON.stringify(noteOn),
    );

    /* 跨运行时对照：前端的 numericText 与服务端 parseNumber 必须给同一个结论。
     * 这一条不是"顺手比一下"——排序读不懂的数会被当文本比，界面给出的顺序就是假的。 */
    const serverLib = require('../lib/insight-lib.cjs');
    const NUM_TEXT = ['1200', '1,200', '45%', ' 12 ', '-200', '0', '', ' ', 'abc', '1.2.3', '1e3', '0x10', '12,00', '- 5', '∞', '1,200.50', '1,234,567', '.5', '+7', '1 2 3'];
    const parityBad = NUM_TEXT.filter((raw) => {
      const server = serverLib.parseNumber(raw);
      const client = sortApi.numericText(raw);
      return (server === undefined ? null : server) !== client;
    });
    check(
      parityBad.length === 0 && NUM_TEXT.length >= 15,
      `表格形状：前端的"文本→数值"与服务端 parseNumber 同样本一致（${NUM_TEXT.length} 条，含千分位/尾部%/裸空格/伪数）`,
      parityBad.map((raw) => `${JSON.stringify(raw)} 服务端=${serverLib.parseNumber(raw)} 前端=${sortApi.numericText(raw)}`).join(' ｜ '),
    );
    check(
      sortApi.numericText('abc') === null && sortApi.numericText('') === null && sortApi.numericText('1,200') === 1200,
      '表格形状：上一条有牙——认不出来就返回 null，不许把"这不是数"读成 0（读成 0 会把缺数那行排进小数里）',
      `abc=${sortApi.numericText('abc')} 空=${sortApi.numericText('')} 千分位=${sortApi.numericText('1,200')}`,
    );

    /* 声明真的改变了排序：同一批文本格子，带声明按数值、不带声明按字典序。
     * 只断言"数值序对"是不够的——那可能是数据集碰巧；两个方向都在才算声明在起作用。 */
    const TB_SORT = [{ a: '1200' }, { a: '15' }, { a: '' }];
    const tbSorted = (kind) => sortApi.sortRows(TB_SORT, 'a', 'ascending', kind).map((r) => r.a).join(',');
    check(
      tbSorted('number') === '15,1200,',
      '表格形状：声明为 number 的列即使格子里是原始文本也按数值比（空值仍沉底）',
      `带声明=${tbSorted('number')} / 不带=${tbSorted(undefined)}`,
    );
    check(
      tbSorted(undefined) === '1200,15,' && tbSorted('number') !== tbSorted(undefined),
      '表格形状：上一条有牙——不传声明就退回按文本比（1200 排在 15 前），说明差别来自声明而不是排序自己变了',
      `不带声明=${tbSorted(undefined)}`,
    );
    const declaredKind = (declared) => sortApi.columnKind(tbAfter.rows, '销售额', declared);
    check(
      declaredKind('number') === 'number' && declaredKind(undefined) === 'text' && declaredKind('text') === 'text',
      '表格形状：columnKind 由声明决定能不能按数值比；没声明时行为与从前一致（不顺手改嗅探）',
      `number→${declaredKind('number')} 无→${declaredKind(undefined)} text→${declaredKind('text')}`,
    );
    const dirtyRows = [{ a: '1200' }, { a: '不是数' }, { a: '' }];
    check(
      sortApi.columnKind(dirtyRows, 'a', 'number') === 'mixed',
      '表格形状：声明是 number 但列里混着读不成数的文本 ⇒ 判 mixed（宁可左对齐，也不把半列数装成整列数）',
      sortApi.columnKind(dirtyRows, 'a', 'number'),
    );

    /* 变异：判据要能咬住"摊平规则被写坏"的三种样子，且等效改写不误伤。 */
    const tbMutate = (from, to, where) => {
      if (!table.includes(from)) throw new Error(`变异落空：table.js 里没有「${where}」要找的那段（判据跟着改，别改样本）`);
      return table.replace(from, to);
    };
    const mismatch = tbResult(TB_NAMES.slice(0, 3));
    /* 摘掉守卫的两种坏法都要量到：单元格比声明少 ⇒ 悄悄少一列（看不出来）；
     * 单元格比声明多 ⇒ 直接崩（names[i] 越界）。两种都拿 try 接住，
     * 因为变异崩了不能把整道闸门带走——崩在哪儿本身就是结论（C-022）。 */
    const shortCells = {
      columnList: TB_NAMES,
      items: [{ row: 1, cells: ['东店', '1月', '1200'] }, { row: 2, cells: ['东店', '3月', ''] }, { row: 3, cells: ['西店', '2月', '-200'] }],
    };
    const noLenGuard = tbMutate('if (len < 1 || len !== names.length) return 0;', 'if (len < 1) return 0;', '长度与列数一致的守卫');
    const winW = {};
    new Function('window', noLenGuard)(winW);
    const tryKeys = (api, result) => {
      try { return api.pickTable(result).keys.join('|'); } catch (err) { return `抛错：${err.message}`; }
    };
    const guardlessShort = tryKeys(winW.InsightTable, shortCells);
    check(
      TB.pickTable(shortCells).keys.join('|') === 'row|cells' && guardlessShort === 'row|门店|月份|销售额',
      '表格形状：变异①有牙——摘掉"列数必须对上"那条守卫，声明 4 列、格子里只有 3 个值的样本就摊成了 3 列：最后一列悄悄没了，读的人以为自己看的是全表（带着守卫时它保留 row|cells）',
      `摘掉守卫=${guardlessShort} / 带着守卫=${TB.pickTable(shortCells).keys.join('|')}`,
    );
    const guardlessLong = tryKeys(winW.InsightTable, mismatch);
    check(
      guardlessLong.startsWith('抛错'),
      '表格形状：变异①另一半——格子比声明多时，摘掉守卫不是"多一列"而是当场崩：对不上这件事必须由守卫说清楚，不该留给运行时',
      `摘掉守卫=${guardlessLong} / 带着守卫=${TB.pickTable(mismatch).keys.join('|')}`,
    );
    const noBudget = tbMutate('if (count > 0 && budget + count <= MAX_KEYS)', 'if (count > 0)', '12 列预算');
    const winB = {};
    new Function('window', noBudget)(winB);
    const wideAfter = winB.InsightTable.pickTable({ columnList: wideNames, items: [{ note: 'x', cells: wideNames.map((c) => c.name) }] });
    check(
      wideAfter.keys.length > 12 || wideAfter.expanded.length > 0,
      '表格形状：变异②有牙——摘掉列数预算就"摊一半"，表头比数据少几列且不说（红在这条）',
      `列数 ${wideAfter.keys.length} / 摊了 ${wideAfter.expanded.length}`,
    );
    const rewritten = tbMutate('len !== names.length', 'names.length !== len', '同一条件的写法');
    const winR = {};
    new Function('window', rewritten)(winR);
    check(
      winR.InsightTable.pickTable(tbResult(TB_NAMES)).keys.join('|') === tbAfter.keys.join('|')
        && winR.InsightTable.pickTable(mismatch).keys.join('|') === 'row|cells',
      '表格形状：变异方向②（等效改写）不误伤——把比较反过来写，摊与不摊的结论一个都不变',
      JSON.stringify(winR.InsightTable.pickTable(mismatch).keys),
    );
    const sortSrcMutated = sortSrc.replace(
      "return kind === 'number' ? (numericText(value) ?? value) : value;",
      'return value;',
    );
    const winS = {};
    new Function('window', sortSrcMutated)(winS);
    check(
      sortSrc.includes("return kind === 'number' ? (numericText(value) ?? value) : value;")
        && winS.InsightSort.sortRows(TB_SORT, 'a', 'ascending', 'number').map((r) => r.a).join(',') === tbSorted(undefined),
      '表格形状：变异③有牙——把 cellKey 里那句"声明为数的列先转数"摘掉，同一列就退回字典序（1200 排在 15 前面）',
      winS.InsightSort.sortRows(TB_SORT, 'a', 'ascending', 'number').map((r) => r.a).join(','),
    );

    /* 真实返回（不是夹具）：两条行类能力上线后确实给得出与 cells 同长同序的列声明。
     * 这里查的是"声明与数据对不对得上"，闸门其余各条查的是"摊的规矩"——
     * 规矩可以全对，声明一旦和 cells 错位，摊出来的表就是把假列名盖在真数据上。 */
    const tbImp = await post('/exec', {
      method: 'insight_import_table',
      params: { csv: '门店,月份,销售额,订单量\n东店,1月,1200,30\n东店,3月,,15\n西店,2月,-200,8', name: '摊平契约' },
    });
    const tbDs = tbImp.body.result && tbImp.body.result.datasetId;
    const importNames = ((tbImp.body.result || {}).columnList || []).map((c) => c.name).join('|');
    const tbList = await post('/exec', { method: 'insight_list_rows', params: { datasetId: tbDs } });
    const tbFilter = await post('/exec', {
      method: 'insight_filter_rows',
      params: { datasetId: tbDs, filters: [{ column: '销售额', op: 'gte', value: 0 }] },
    });
    for (const [label, resp] of [['list_rows', tbList], ['filter_rows', tbFilter]]) {
      const res = (resp.body && resp.body.result) || {};
      const names = Array.isArray(res.columnList) ? res.columnList : [];
      const items = Array.isArray(res.items) ? res.items : [];
      const heads = names.map((c) => (c && c.name) || '');
      check(
        resp.body.ok === true && items.length > 0 && names.length > 0
          && names.every((c) => c && typeof c.name === 'string' && c.name !== '')
          && items.every((it) => Array.isArray(it.cells) && it.cells.length === names.length)
          && heads.join('|') === importNames,
        `表格形状：${label} 的真实返回里 ${items.length} 行的 cells 与 columnList 同长同序，且列名与导入时那份一致（声明的是同一张表）`,
        JSON.stringify({ names: heads, cells: items[0] && items[0].cells }).slice(0, 160),
      );
      const realTable = TB.pickTable(res);
      check(
        !!realTable && realTable.expanded.length === 1
          && realTable.keys.join('|') === ['row', ...heads].join('|')
          && realTable.rows.every((r, i) => r.row === items[i].row && heads.every((h, j) => r[h] === items[i].cells[j])),
        `表格形状：${label} 的真实结果喂给表格层就得到一行一列的表，且每格落在自己那一列（不是「row|cells」两列）`,
        realTable ? JSON.stringify(realTable.keys) : JSON.stringify({ keys: null, names: heads }),
      );
    }

    /* 写法（C-024）：候选清单与摊平规则只住在 table.js；渲染层不自己判形状。 */
    for (const [title, needle, source, want] of [
      ['候选清单只在表格层出现一次', 'columnSummaries', table, true],
      ['渲染层不再自己认候选（形状判据不留在 app.js）', 'result.columnSummaries', js, false],
      ['界面把声明类型交给比较层', 'bridge.columnKind(table.rows, key, declared[key])', js, true],
      ['排序时带着列类型走', 'sortRows(table.rows, sortState.key, sortState.dir, kinds[sortState.key])', js, true],
      ['表格说明带出摊平口径', 'window.InsightTable.expandedNote(table)', js, true],
      ['两条行类能力都承诺了 columnList', 'columnList', readSource(path.join(__dirname, '..', 'abilities', 'insight_list_rows.js')), true],
      ['筛选行也承诺了 columnList', 'columnList', readSource(path.join(__dirname, '..', 'abilities', 'insight_filter_rows.js')), true],
    ]) {
      check(String(source).includes(needle) === want, `表格形状·写法：${title}`, want ? `缺少 ${needle}` : `不该出现 ${needle}`);
    }
    check(
      html.indexOf('./table.js') > 0 && html.indexOf('./table.js') < html.indexOf('./app.js'),
      '表格形状·写法：index.html 里 table.js 在 app.js 之前载入（顺序错了界面就取不到判据）',
      `table.js 位置 ${html.indexOf('./table.js')} / app.js 位置 ${html.indexOf('./app.js')}`,
    );
    check(
      html.indexOf('./table-page.js') > 0 && html.indexOf('./table-page.js') < html.indexOf('./app.js'),
      '表格分页·写法：index.html 里 table-page.js 在 app.js 之前载入',
      `table-page.js 位置 ${html.indexOf('./table-page.js')} / app.js 位置 ${html.indexOf('./app.js')}`,
    );
    for (const [title, needle] of [
      ['渲染层消费纯分页判据', 'window.InsightTablePage'],
      ['排序后回到第一页', 'currentPage = 1'],
      ['分页控件有可访问名称', "'aria-label': '表格分页'"],
    ]) {
      check(js.includes(needle), `表格分页·写法：${title}`, `缺少 ${needle}`);
    }

    /* 18) 长表格分页：纯函数与渲染接线分开验；页边界/空表/原数组不改写都必须成立。 */
    const pageSrc = readSource(path.join(CONSOLE_DIR, 'table-page.js'));
    const pageWindow = {};
    new Function('window', pageSrc)(pageWindow);
    const pageApi = pageWindow.InsightTablePage;
    check(!!pageApi && typeof pageApi.pageInfo === 'function' && typeof pageApi.sliceRows === 'function', '表格分页：table-page.js 暴露 InsightTablePage 供闸门求值', '取不到分页判据');
    if (pageApi) {
      check(pageApi.DEFAULT_PAGE_SIZE === 50, '表格分页：默认每页 50 行', String(pageApi.DEFAULT_PAGE_SIZE));
      check(JSON.stringify(pageApi.pageInfo(0, 1, 50)) === JSON.stringify({ total: 0, page: 1, pageSize: 50, pageCount: 1, from: 0, to: 0 }), '表格分页：空表保留第 1 页且区间为 0–0', JSON.stringify(pageApi.pageInfo(0, 1, 50)));
      check(JSON.stringify(pageApi.pageInfo(120, 2, 50)) === JSON.stringify({ total: 120, page: 2, pageSize: 50, pageCount: 3, from: 51, to: 100 }), '表格分页：中间页区间正确', JSON.stringify(pageApi.pageInfo(120, 2, 50)));
      check(pageApi.pageInfo(120, 99, 50).page === 3 && pageApi.pageInfo(120, 99, 50).from === 101 && pageApi.pageInfo(120, 99, 50).to === 120, '表格分页：越界页夹到最后一页', JSON.stringify(pageApi.pageInfo(120, 99, 50)));
      check(pageApi.pageInfo(10, 1, 0).pageSize === 50, '表格分页：非法页大小回退 50，不除零', JSON.stringify(pageApi.pageInfo(10, 1, 0)));
      const sourceRows = Array.from({ length: 120 }, (_, i) => ({ n: i + 1 }));
      const pageTwo = pageApi.sliceRows(sourceRows, 2, 50);
      check(pageTwo.length === 50 && pageTwo[0].n === 51 && pageTwo[49].n === 100, '表格分页：只切当前页视图', `${pageTwo.length}/${pageTwo[0] && pageTwo[0].n}/${pageTwo[49] && pageTwo[49].n}`);
      check(sourceRows.length === 120 && sourceRows[0].n === 1 && sourceRows[119].n === 120 && pageTwo[0] === sourceRows[50], '表格分页：不改写原数组，行对象仍引用真实返回', '原数组或行引用被改写');
      check(pageApi.sliceRows(null, 1, 50).length === 0, '表格分页：非数组输入返回空表，不猜数据', '非数组没有返回空表');
    }

    /* 环境无关自检（第三道）：这几条不查界面，查**判据自己**。本轮 CI 红过一次——
     * runner 检出 CRLF、本机工作树 LF，单行锚点两边都命中，**跨行锚点只命中一边**，
     * 于是同一份代码在两台机器上得到两种结论（D5-T-023）。判据该依赖代码本身，
     * 不该依赖检出环境的行尾约定。样本一律运行时拼出来：判据文本里若照抄 helper 那行
     * 的调用形状，计数会把自己算进去（判据自指，C-023 踩过——这次由计数判据当场抓到）。 */
    const ownSrc = readSource(__filename);
    const rawReads = ownSrc.match(/fs\.readFileSync\([^)]*'utf8'\)/g) || [];
    const crlfOf = (text) => text.replace(/\n/g, '\r\n');
    const probe = 'line-one\nline-two\nline-three';
    check(
      normalizeEol(crlfOf(probe)) === probe && !crlfOf(probe).includes(probe),
      '环境无关：跨行锚点在 CRLF 检出下必然落空、归一化后才命中——归一化不是摆设（本轮 CI 就是这么红的）',
      `归一后还原 ${normalizeEol(crlfOf(probe)) === probe} / CRLF 原文不命中 ${!crlfOf(probe).includes(probe)}`,
    );
    check(
      rawReads.length === 1,
      '环境无关：源码读取只有一个入口（未走归一化的 utf8 读取应当只剩 helper 那一条）',
      `扫到 ${rawReads.length} 条：${rawReads.join(' | ')}`,
    );
    /* 有牙①：计数判据不许是"刚好只剩一条所以恒真"——拼一条出来，同一把尺子必须量到。 */
    const mkRawRead = (name) => 'fs' + '.readFileSync(' + name + ", 'utf8')";
    check(
      (mkRawRead('x').match(/fs\.readFileSync\([^)]*'utf8'\)/g) || []).length === 1,
      '环境无关自检：计数判据有牙（运行时拼出的未归一化读取同样被抓到）',
      '尺子量不到样本',
    );
    /* 有牙②：把 helper 里的归一化摘掉，认得它的判据必须失效（否则那条只是句好话）。 */
    const neutered = ownSrc.replace("text.replace(/\\r\\n/g, '\\n')", 'text');
    const knowsHelper = () => /const normalizeEol = [\s\S]{0,80}replace\(\/\\r\\n\/g/.test(ownSrc);
    check(
      neutered !== ownSrc && knowsHelper() && !/const normalizeEol = [\s\S]{0,80}replace\(\/\\r\\n\/g/.test(neutered),
      '环境无关自检：归一化确实写在 helper 里且判据认得它（摘掉 replace 后立刻不命中，不是空证书）',
      `变异非空 ${neutered !== ownSrc} / 原码命中 ${knowsHelper()}`,
    );

    /* C-016 的反向断言：界面逻辑里不许出现具体能力名。
     * 光写这条会是个"空证书"——所以同时自证它真的抓得住（体检第一版踩过这个坑）。 */
    const nameLiteral = /insight_[a-z]{3,}|stragent_[a-z]{3,}/;
    check(
      !nameLiteral.test(js),
      'C-016：app.js 里不出现具体能力名（能力名只属于提示层的声明）',
      `实际命中：${(js.match(new RegExp(nameLiteral, 'g')) || []).slice(0, 3).join(', ')}`,
    );
    check(
      !nameLiteral.test(chartSrc),
      'C-016：图表层同样不出现具体能力名（成图判据只认形状，换能力不用改前端）',
      `实际命中：${(chartSrc.match(new RegExp(nameLiteral, 'g')) || []).slice(0, 3).join(', ')}`,
    );
    check(
      !nameLiteral.test(sortSrc),
      'C-016：排序层同样不出现具体能力名（比较规则只认列的形状，换能力不用改前端）',
      `实际命中：${(sortSrc.match(new RegExp(nameLiteral, 'g')) || []).slice(0, 3).join(', ')}`,
    );
    check(
      !nameLiteral.test(textSrc),
      'C-016：文案解析层同样不出现具体能力名（它只认文案里的标记）',
      `实际命中：${(textSrc.match(new RegExp(nameLiteral, 'g')) || []).slice(0, 3).join(', ')}`,
    );
    check(
      !nameLiteral.test(adoptSrc),
      'C-016：采用判据同样不出现具体能力名（换一条给清单的能力，前端一行不动）',
      `实际命中：${(adoptSrc.match(new RegExp(nameLiteral, 'g')) || []).slice(0, 3).join(', ')}`,
    );
    check(
      !nameLiteral.test(statusSrc),
      'C-016：状态判据同样不出现具体能力名（实况今天来自探活、明天来自别处，换来源不用改前端）',
      `实际命中：${(statusSrc.match(new RegExp(nameLiteral, 'g')) || []).slice(0, 3).join(', ')}`,
    );
    check(
      !nameLiteral.test(panesSrc),
      'C-016：单栏切换判据同样不出现具体能力名（该切到哪一块由声明说，换动线不用改前端）',
      `实际命中：${(panesSrc.match(new RegExp(nameLiteral, 'g')) || []).slice(0, 3).join(', ')}`,
    );
    check(
      nameLiteral.test('state.cap = "insight_import_table"'),
      'C-016 自检：上述检查有牙——把方法名塞进界面代码就会被抓到',
      '判据失效（空证书）',
    );
  } finally {
    if (child) child.kill();
  }

  console.log(failed === 0 ? '\n== 结果：控制台契约检查全部通过 ✓ ==' : `\n== 结果：${failed} 项不符 ✗ ==`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`\n❌ 控制台契约检查中断：${e.message}`);
  process.exit(1);
});
