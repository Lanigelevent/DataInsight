/* 控制台几何量测（按需跑，不进一键闸门）
 *   node stepx/test/geometry-probe.js               # 默认五个视口（含一档真手机宽度）
 *   node stepx/test/geometry-probe.js 900x700 760x700
 *   SHOT=1 node stepx/test/geometry-probe.js        # 顺带存截图到系统临时目录
 *
 * 它解决的是"改版后窄屏会不会又叠起来"这类**只有真实排版才知道**的问题：
 * 无头浏览器在本机 --dump-dom 拿不到字节（D5-T-020），所以几何由探针页经 /exec 回传，
 * Node 侧从**本次自起的隔离数据集目录**里读回来，再按"矩形是否相交"下判。
 *
 * 为什么不进 gates.js：它要一个真的浏览器，CI 上不一定有；而 console-check 第 12 类
 * 已经能把住根因（不许猜视口高度、改列数必须同时给行）。这里跑的是**结果**，闸门守的是**写法**。
 *
 * 三条纪律都在这儿落地：自起服务并核对进程身份（C-021）、隔离目录（C-020）、
 * 判据的尺子来自被测对象之外——重叠与否由本文件的矩形算术决定，不由界面说（C-023）。
 *
 * 浏览器那一段（找可执行文件 / profile / 启动参数 / 回传通道 / 现场回收）**不在这里**，
 * 在 test/browser-driver.js——界面行为验收（browser-check.js）用的是同一个驱动，
 * 四个坑的正确写法只有一份。本文件只留"量什么、怎么判"。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const driver = require('./browser-driver');

const PROBE_FIXTURE = path.join(__dirname, 'fixtures', 'geometry-probe.html');
const PROBE_SERVED_NAME = '__geometry-probe.html';

const DEFAULT_VIEWPORTS = ['900x700', '1100x700', '760x700', '1440x900', '390x780'];

/* 在不在屏：只看渲染结果（display 计算值 + hidden 属性），不看界面自己说"我切好了"。
 * 单栏档里被藏起来的两块面板矩形是 0，那是**应当如此**；而"该在屏却 0 高"才是缺陷。
 * 这两种 0 不分开，量测就会把正确的降级读成缺陷、或把消失的面板读成没消失。 */
const isShown = (g) => !!g && g.disp !== 'none' && g.hid !== true;
const PANE_KEYS = ['catalog', 'form', 'result'];
const barButtons = (geo) => Number(geo.barButtons || 0);
const tracks = (value) => String(value === null || value === undefined ? '' : value)
  .trim().split(/\s+/).filter((t) => t !== '').length;

/* 判据：同一列/同一行里两块**在屏的**矩形相交，或有面板长出工作区底边，就是叠了 */
function judge(geo) {
  const keys = PANE_KEYS.filter((k) => geo[k] && geo[k].r && isShown(geo[k]));
  const hits = [];
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const a = geo[keys[i]].r;
      const b = geo[keys[j]].r;
      const v = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
      const h = Math.min(a[3], b[3]) - Math.max(a[2], b[2]);
      if (v > 1 && h > 1) hits.push(`${keys[i]}×${keys[j]} 纵向重叠 ${v}px（横向 ${h}px）`);
    }
  }
  const wb = geo.workbench && geo.workbench.r;
  if (wb) {
    for (const k of keys) {
      const over = geo[k].r[1] - wb[1];
      if (over > 1) hits.push(`${k} 长出工作区底边 ${over}px`);
    }
  }
  for (const k of keys) {
    if (!geo[k].r[3] || geo[k].r[1] <= geo[k].r[0]) hits.push(`${k} 矩形不可得（在屏却 0 高/0 宽 = 没渲染，不是"没重叠"）`);
  }
  return hits;
}

/* 单栏档的第二把尺子：窄屏"没重叠"可以靠把面板藏掉来骗过去，所以要问三件实事——
 *   ① 切换条在不在屏、按钮画了几个；② 同一时刻是不是恰好一块面板在屏；
 *   ③ 逐帧点过去，在屏的那块是否就是刚点的那块，而且它真的顶满了这一档。
 * 判据全部来自矩形算术（C-023：尺子在被测对象之外）。 */
function judgePanes(payload) {
  const hits = [];
  const geo = payload.geo;
  const cols = tracks(geo.wbCols);
  const shown = PANE_KEYS.filter((k) => isShown(geo[k]));
  const bar = geo.bar;
  const barShown = isShown(bar);
  if (cols === 1) {
    if (!barShown) {
      hits.push(`单列档里切换条没显示（display=${bar ? bar.disp : '取不到'} hidden=${bar ? bar.hid : '?'}）——显示口径与单列断点分家了`);
    } else if (barButtons(geo) === 0) {
      hits.push('切换条在屏却一个按钮都没有（声明在、DOM 没画出来 = 按了个空条）');
    } else if (bar.r[1] - bar.r[0] <= 0) {
      hits.push(`切换条在屏但高度 ${bar.r[1] - bar.r[0]}px（看不见也按不到）`);
    }
    if (shown.length !== 1) hits.push(`单列档应恰好一块面板在屏，实际 ${shown.length} 块：${shown.join(',') || '（一块都没有）'}`);
    const active = shown[0];
    if (active && geo.workbench) {
      const wbH = geo.workbench.r[1] - geo.workbench.r[0];
      const ratio = wbH > 0 ? (geo[active].r[1] - geo[active].r[0]) / wbH : 0;
      if (ratio < 0.5) hits.push(`单栏时「${active}」只占工作区高 ${Math.round(ratio * 100)}%（顶不满这一档就还是挤）`);
    }
    const frames = payload.frames || [];
    if (barShown && barButtons(geo) > 0 && frames.length !== barButtons(geo)) {
      hits.push(`切换条有 ${barButtons(geo)} 个按钮，探针却只点到 ${frames.length} 帧（点不动 = 键盘/鼠标进不去）`);
    }
    for (const fr of frames) {
      if (fr.shown.length !== 1 || fr.shown[0] !== fr.pane) {
        hits.push(`点「${fr.pane}」之后在屏的是 ${fr.shown.join(',') || '（无）'}（应恰好是它自己）`);
      }
      const pressed = fr.pressed && fr.pressed[fr.pane];
      if (pressed !== 'true') hits.push(`点「${fr.pane}」后它的 aria-pressed 是 ${pressed}（读屏听不出当前在哪一栏）`);
      const wbH = fr.wbShown || 0;
      const me = fr.geo && fr.geo[fr.pane];
      if (me && wbH > 0 && (me.r[1] - me.r[0]) / wbH < 0.5) {
        hits.push(`第「${fr.pane}」栏只占工作区高 ${Math.round(((me.r[1] - me.r[0]) / wbH) * 100)}%（换栏没顶满）`);
      }
    }
    /* 自动跟随：探针在窄屏走了一遍动线头两步（载入示例 → 按下执行），期望由这里写死。 */
    const flowWant = { 载入示例: 'form', 按下执行: 'result' };
    const flow = payload.flow || [];
    for (const fr of flow) {
      const want = flowWant[fr.step];
      if (!want) continue;
      if (!Array.isArray(fr.shown) || fr.shown.length !== 1 || fr.shown[0] !== want) {
        hits.push(`窄屏「${fr.step}」之后应在屏的是「${want}」，实际：${(fr.shown || []).join(',') || '（无）'}`);
      }
      if (fr.step === '按下执行' && fr.hasResult !== true) {
        hits.push('按下执行后结果面板仍是 hidden（跟随跳到了一块还没内容的面板——跳错方向比不跳更糟）');
      }
    }
    if (barShown && flow.length < 2) {
      hits.push(`单列档只跑到动线的 ${flow.length} 步（应为载入示例 + 按下执行两步）——自动跟随没验到，取不到不等于成立`);
    }
    /* 方向键换栏：探针从第一栏起步，按 右 / 右 / 左，期望由这里写死（顺序来自声明）。 */
    const keyWant = ['form', 'result', 'form'];
    const keys = payload.keys || [];
    if (barButtons(geo) > 1 && keys.length !== keyWant.length) {
      hits.push(`方向键只跑到 ${keys.length} 步（应为 3 步）——键盘通路没验到，取不到不等于成立`);
    }
    keys.forEach((fr, i) => {
      if (!Array.isArray(fr.shown) || fr.shown.length !== 1 || fr.shown[0] !== keyWant[i]) {
        hits.push(`第 ${i + 1} 次按「${fr.key}」应在屏「${keyWant[i]}」，实际：${(fr.shown || []).join(',') || '（无）'}`);
      }
    });
  } else {
    if (barShown) hits.push(`宽屏（${cols} 列）里切换条还在显示——这条控件在该档根本不该存在`);
    if (shown.length !== PANE_KEYS.length) hits.push(`宽屏（${cols} 列）应三块面板都在屏，实际只有：${shown.join(',') || '（无）'}`);
  }
  return hits;
}

async function main() {
  const viewports = (process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_VIEWPORTS)
    .map((s) => {
      const m = /^(\d+)x(\d+)$/.exec(s);
      if (!m) throw new Error(`视口写法不对：${s}（应为 宽x高，如 900x700）`);
      return { tag: s, w: Number(m[1]), h: Number(m[2]) };
    });
  const browser = driver.findBrowser();
  const srv = await driver.startServer();
  driver.installProbe(PROBE_FIXTURE, PROBE_SERVED_NAME);
  const shotDir = process.env.SHOT ? fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-geo-')) : null;
  const profDirs = []; // 每档一个浏览器 profile 临时目录，收尾统一回收（SHOT 的截图目录留给看的人，不删）
  const problems = [];
  try {
    console.log(`服务：本次自起 pid=${srv.pid} 端口=${srv.port} 隔离目录=${srv.dataDir}`);
    for (const v of viewports) {
      const prof = driver.profileDir(v.tag, 'datainsight-geo-prof');
      profDirs.push(prof);
      driver.openHeadless({
        browser,
        url: `${srv.base}/console/${PROBE_SERVED_NAME}?w=${v.w}&h=${v.h}&tag=${v.tag}`,
        viewport: v, profile: prof, shotDir, budget: 15000,
      });
      const got = await driver.waitForPayload(srv.dataDir, v.tag, { attempts: 15, every: 200 });
      if (!got) {
        problems.push(`${v.tag}：探针没回传（浏览器没跑起来 / 页面没加载 / /exec 不通——取不到不等于没问题）`);
        console.log(`✘ ${v.tag.padEnd(9)} 无回传`);
        continue;
      }
      const hits = judge(got.geo).concat(judgePanes(got));
      problems.push(...hits.map((h) => `${v.tag}：${h}`));
      const line = (k) => {
        const g = got.geo[k];
        if (!g) return `${k} 缺失`;
        if (!isShown(g)) return `${k} 藏(hidden=${g.hid})`;
        return `${k} ${g.r.join(',')}`;
      };
      const shown = PANE_KEYS.filter((k) => isShown(got.geo[k])).join('/');
      console.log(`${hits.length ? '✘' : '✔'} ${v.tag.padEnd(9)} doc高=${got.geo.win[2]} 列=${got.geo.wbCols} 单栏行=${got.geo.wbRows} 在屏=${shown || '（无）'} 按钮=${barButtons(got.geo)}`);
      console.log(`           ${PANE_KEYS.map(line).join('  |  ')}`);
      const flowText = (got.flow || []).map((fr) => `${fr.step}→${fr.shown.join(',') || '无'}`).join('  ') || '（宽屏不验跟随）';
      console.log(`           点栏：${(got.frames || []).map((fr) => `${fr.pane}→${fr.shown.join(',') || '无'}`).join('  ') || '（切换条不在屏）'}   跟随：${flowText}   键盘：${(got.keys || []).map((fr) => `${fr.key}→${fr.shown.join(',') || '无'}`).join(' ') || '（不验）'}`);
      for (const h of hits) console.log(`           ! ${h}`);
    }
    if (shotDir) console.log(`截图：${shotDir}`);
  } finally {
    driver.uninstallProbe(PROBE_SERVED_NAME); // 探针页不进产品目录，跑完即删
    srv.child.kill();
    const leftovers = await driver.removeProfiles(profDirs);
    if (leftovers.length) console.log(`⚠ profile 没删净（浏览器子进程还在写，手动删这些目录）：${leftovers.join('  ')}`);
  }
  if (problems.length) {
    console.log(`\n== 结果：${problems.length} 处排版问题 ✗ ==`);
    process.exit(1);
  }
  console.log('\n== 结果：所测视口均无重叠、无越界 ✓ ==');
}

main().catch((e) => {
  console.error(`\n❌ 几何量测中断：${e.message}`);
  driver.uninstallProbe(PROBE_SERVED_NAME);
  process.exit(1);
});
