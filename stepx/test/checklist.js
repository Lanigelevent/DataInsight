/* =============================================================================
 * §8.4 测试清单 —— 可在本地 mock 上自动化的子集（不需要真机）
 * 用法：node test/checklist.js
 * 服务器没起时会自动拉起一个，跑完自动关掉（若原本就在跑则不动它）。
 * 覆盖：空参数 / 多余参数 / 错误类型 / 必填缺失 / 枚举越界 / 未知能力 /
 *       超时边界 / 并发调用 / 大结果截断 / 危险操作无确认拒绝 / 发现检索 /
 *       承诺↔实现（描述声明的返回键逐键核对真实 exec 返回，见 lib/desc-shape.js）
 * 不覆盖（留给 §8.2 模拟器 / §8.3 真机）：权限缺失文案、电脑离线降级。
 * =============================================================================
 */
// 数据集存储自 D3-D-021 起默认写盘：测试必须先把目录隔离到临时目录，
// 否则门禁每跑一次就往仓库留几份明文表格，且下次跑会读到上次的残留（假绿灯）。
require('./tmp-store');
const { ensureServer: startOwnedServer } = require('./harness-server');
const { declaredReturnKeys, missingDeclaredKeys } = require('../lib/desc-shape');
const { knownCodes, unknownCodes } = require('../lib/error-code');
const path = require('path');
// 删除类判据要看**盘上实况**（"文件真的没了"不能只信返回值），所以要直接问文件系统。
const fs = require('fs');

let BASE = null; // 服务地址由 harness-server 现场分配（验收只测自己起的进程，D5-T-013）

let spawned = null;

/* DataInsight专项样例：手工可验算的小表（销售额含一个空值，用来断言 count/missing 口径） */
const SAMPLE_CSV = [
  '门店,月份,销售额,订单量',
  '东店,1月,1200,30',
  '东店,2月,800,20',
  '西店,1月,500,15',
  '西店,2月,1500,25',
  '南店,1月,,10',
  '南店,2月,300,12',
].join('\n');
let dsId = '';

/* 分组月度走势样例（手算可验算）：
 * 甲：2024-01..07 = 100，2024-08..10 = 60（连续 3 期走弱）
 * 乙：2024-01..10 = 100（一直如此）
 * 手算（基线 = 最近 12 个**日历月**里有数据的月份的均值，至少覆盖 6 个月）：
 *   2024-08 基线 = 700/7 = 100        → 偏离 (60-100)/100 = -0.4
 *   2024-09 基线 = 760/8 = 95         → 偏离 (60-95)/95  = -0.368421…
 *   2024-10 基线 = 820/9 = 91.111…    → 偏离 (60-91.111…)/91.111… = -0.341463…（取两位 = -0.34）
 *   连续段 = 3 期 → run = {2024-08 … 2024-10}，段内平均偏离 = (0.4+0.368421…+0.341463…)/3 = 0.3699614890…
 */
const TREND_CSV = ['门店,月份,销售额'];
for (let m = 1; m <= 10; m++) {
  const mm = String(m).padStart(2, '0');
  TREND_CSV.push(`甲,2024-${mm},${m <= 7 ? 100 : 60}`);
  TREND_CSV.push(`乙,2024-${mm},100`);
}

/* 异常扫描样例（手算可验算）——每月 24 行（12 华东 + 12 华南），行数过 MONTHLY_CREDIBLE_MIN(20)
 * 月度合计 1000 / 980 / 1010 / 995 / 2000 / 1020，两组恒定 6:4（占比全程不变 → mix 不该报）
 * 环比 = −2% / +3.061% / −1.485% / +101.005% / −49%；阈值夹到下限 30%
 *   2024-05: 前 995 → 后 2000，change = 1005/995 = 1.010050… ≥ 2.5×30% → high
 *            归因 华东 1200−597 = 603、华南 800−398 = 402，|合计| 1005 → share 0.6 / 0.4
 *   2024-06: 前 2000 → 后 1020，change = −0.49，落在 [1.5×30%, 2.5×30%) → medium
 *   证据行：每月 24 行 ⇒ 2024-04 首行 = 3×24+1 = 73，2024-05 首行 = 4×24+1 = 97
 */
const ANOMALY_CSV = ['区域,月份,销售额'];
;[1000, 980, 1010, 995, 2000, 1020].forEach((value, index) => {
  const month = `2024-${String(index + 1).padStart(2, '0')}`;
  const east = index === 4 ? 1200 : Math.round(value * 0.6);
  const south = index === 4 ? 800 : value - east;
  for (let k = 0; k < 12; k += 1) {
    ANOMALY_CSV.push(`华东,${month},${east / 12}`);
    ANOMALY_CSV.push(`华南,${month},${south / 12}`);
  }
});

/* 平稳对照（反向断言：一条都不许报）：合计 1000..1040 波动 ±2%，占比恒定 6:4，
 * 月份连续、无重复标识列、无负值 → summary.total 必须为 0 */
const FLAT_CSV = ['区域,月份,销售额'];
;[1000, 1020, 1010, 1030, 1025, 1040].forEach((value, index) => {
  const month = `2024-${String(index + 1).padStart(2, '0')}`;
  const east = Math.round(value * 0.6);
  for (let k = 0; k < 10; k += 1) {
    FLAT_CSV.push(`华东,${month},${east}`);
    FLAT_CSV.push(`华南,${month},${value - east}`);
  }
});

/* 数据质量样例：订单号近似主键（22 行、21 个唯一值 = 0.954 ≥ 0.95 → 该报重复）
 * 商品ID 是实体 ID（22 行、6 个唯一值 → 该**不**报）；销售额含一个负值（第 22 行 −80）
 * 没有可解析的时间列 → 时序类检测必须整体跳过并说明原因 */
const QUALITY_CSV = ['订单号,商品ID,门店,销售额'];
for (let i = 1; i <= 20; i += 1) QUALITY_CSV.push(`O${i},P${(i % 6) + 1},东店,${100 * i}`);
QUALITY_CSV.push('O3,P9,西店,2050');
QUALITY_CSV.push('O21,P2,南店,-80');

/* 结构突变样例：月度合计恒为 1000（时序/塌陷/缺口都不该报），但 2024-04 起占比
 * 从 华东60%/华南40% 迁移到 20%/80% → 占比变化 40 个百分点 ≥ 阈值下限 5pp 的 2.5 倍 → 两条 high */
const MIX_CSV = ['区域,月份,销售额'];
;[[600, 400], [600, 400], [600, 400], [200, 800], [200, 800], [200, 800]].forEach(([east, south], index) => {
  const month = `2024-${String(index + 1).padStart(2, '0')}`;
  for (let k = 0; k < 10; k += 1) {
    MIX_CSV.push(`华东,${month},${east / 10}`);
    MIX_CSV.push(`华南,${month},${south / 10}`);
  }
});

/* 多维归因样例（D3-D-030）：两个维度列（门店×品类），月度合计与 ANOMALY_CSV 完全相同
 * （1000/980/1010/995/2000/1020 → 2024-05 high、2024-06 medium），每月 20 行（过 20 行门槛）
 *   门店基线 A 50% / B 30% / C 20%，每店 饮料 6 行 + 零食 4 行，每行 = 0.1 × 该店当月合计
 *   → 2024-05（合计 2000）：门店 Δ = +502.5/+301.5/+201（share 0.5/0.3/0.2，topShare 0.5）
 *   → 品类当月 A 1000/B 600/C 400：饮料 1200−597 = +603、零食 800−398 = +402（share 0.6/0.4，topShare 0.6）
 *     品类的 topShare 压过底座自动选的门店——「构成换了」这件事单维归因看不见，正是多维归因的价值
 *   → 2024-06（合计 1020）：品类 饮料 612−1200 = −588、零食 408−800 = −392（share 0.6/0.4）；
 *     门店 −490/−294/−196（share 0.5/0.3/0.2）
 * 对账口径：attribution 里 column = coverage.dimension（门店）那条的 contributors 必须与
 * 底座的 contributors 逐字一致（两份归因算术各自算，数字相同 = 钉住同一件事） */
const ATTR_CSV = ['门店,品类,月份,销售额'];
;[1000, 980, 1010, 995, 2000, 1020].forEach((value, index) => {
  const month = `2024-${String(index + 1).padStart(2, '0')}`;
  for (const [store, share] of [['A', 0.5], ['B', 0.3], ['C', 0.2]]) {
    const unit = value * share * 0.1;
    for (let k = 0; k < 6; k += 1) ATTR_CSV.push(`${store},饮料,${month},${unit}`);
    for (let k = 0; k < 4; k += 1) ATTR_CSV.push(`${store},零食,${month},${unit}`);
  }
});

function assert(cond, detail) {
  if (!cond) throw new Error(detail);
}

async function ensureServer() {
  const srv = await startOwnedServer();
  BASE = srv.base;
  spawned = srv.child;
}

async function post(ep, body) {
  const r = await fetch(BASE + ep, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return r.json();
}

const checks = [
  /* ---------------- 失败原因的机器可判 code（D3-D-043，协议级、不逐能力声明） ---- */
  ['失败：每条已知失败路径都给出登记过的 code', async () => {
    const cases = [
      ['未知能力', { method: 'nope_not_here', params: {} }, 'unknown_method'],
      ['缺必填参数', { method: 'insight_import_table', params: {} }, 'invalid_params'],
      ['危险操作没确认', { method: 'insight_delete_dataset', params: { datasetId: 'ds_000000000000' } }, 'invalid_params'],
      ['能力超时', { method: 'demo_slow_echo', params: { delay: 3, echo: 'x' } }, 'timeout'],
    ];
    for (const [name, payload, expected] of cases) {
      const r = await post('/exec', payload);
      assert(r.ok === false, `${name}：本应失败，实际 ${JSON.stringify(r).slice(0, 120)}`);
      assert(r.code === expected, `${name}：期望 code=${expected}、实际 ${JSON.stringify(r.code)}（error=${String(r.error).slice(0, 60)}）`);
      assert(typeof r.error === 'string' && r.error.length > 0, `${name}：error 必须仍是可读中文（code 是补充不是替换）`);
      assert(unknownCodes([r.code]).length === 0, `${name}：code ${r.code} 不在登记表内`);
    }
  }],
  ['失败：登记表是闭合的——表外的值必须被判出来（判据自证）', async () => {
    // 正向：现在所有已知值都在表里
    assert(unknownCodes(knownCodes()).length === 0, '登记表自相矛盾：自己的值被判成表外');
    assert(knownCodes().includes('needs_login') && knownCodes().includes('not_yet'), '表里必须有 needs_login 与 not_yet（模型后端与"本版不提供"要靠它们）');
    // 方向①：发明一个表外的值，判据必须报出来（不报 = 这条登记制是空证书）
    const invented = unknownCodes(['needs_login', 'probably_fine', '', undefined]);
    assert(invented.length === 1 && invented[0] === 'probably_fine', `表外的值没被抓出来，实际报 ${JSON.stringify(invented)}`);
    // 方向②：空与缺省不算违规（否则每条成功路径都会被误判）
    assert(unknownCodes([]).length === 0 && unknownCodes([undefined, null, '']).length === 0, '空值被误判成表外');
  }],
  ['失败：成功信封不掺 code（老调用方形状不变）', async () => {
    const r = await post('/exec', { method: 'insight_list_datasets', params: {} });
    assert(r.ok === true && r.result && 'total' in r.result, JSON.stringify(r).slice(0, 120));
    assert(r.code === undefined, `成功信封不该有 code，实际 ${JSON.stringify(r.code)}`);
    // 向后兼容的硬形状：契约 §3 第 2 条要求 error 恒在，老调用方只读 error 就够
    const bad = await post('/exec', { method: 'nope', params: {} });
    assert(/[\u4e00-\u9fa5]/.test(bad.error || ''), `失败必须有中文可读原因，实际 ${JSON.stringify(bad.error)}`);
  }],
  ['发现：/search 返回能力清单（含 method/description/inputSchema/timeout）', async () => {
    const r = await post('/search', {});
    assert(r.ok === true && Array.isArray(r.results) && r.results.length >= 4, JSON.stringify(r));
    for (const a of r.results) {
      for (const k of ['method', 'description', 'inputSchema', 'timeout']) {
        assert(a[k] !== undefined, `能力 ${a.method || '?'} 缺字段 ${k}`);
      }
    }
  }],
  ['发现：按关键词命中目标能力', async () => {
    const r = await post('/search', { query: '状态' });
    assert(r.results.some((a) => a.method === 'yourmodule_get_status'), '关键词「状态」未命中目标能力');
  }],
  ['空参数调用（无必填参数的能力）', async () => {
    const r = await post('/exec', { method: 'yourmodule_get_status', params: {} });
    assert(r.ok === true && r.result.status === 'running', JSON.stringify(r));
  }],
  ['多余参数调用（应忽略而非报错）', async () => {
    const r = await post('/exec', { method: 'yourmodule_get_status', params: { surprise: 1 } });
    assert(r.ok === true, JSON.stringify(r));
  }],
  ['错误类型参数（number 传成 string）', async () => {
    const r = await post('/exec', { method: 'demo_list_items', params: { limit: 'abc' } });
    assert(r.ok === false && /limit/.test(r.error), JSON.stringify(r));
  }],
  ['必填参数缺失', async () => {
    const r = await post('/exec', { method: 'demo_delete_file', params: {} });
    assert(r.ok === false && /必填/.test(r.error), JSON.stringify(r));
  }],
  ['枚举值越界', async () => {
    const r = await post('/exec', { method: 'demo_list_items', params: { sort: 'nope' } });
    assert(r.ok === false && /sort/.test(r.error), JSON.stringify(r));
  }],
  ['未知能力（臆造 method 名）', async () => {
    const r = await post('/exec', { method: 'no_such_module_do', params: {} });
    assert(r.ok === false && /未知能力/.test(r.error), JSON.stringify(r));
  }],
  ['超时边界（能力内部耗时超过声明 timeout）', async () => {
    const r = await post('/exec', { method: 'demo_slow_echo', params: { message: 'hi' } });
    assert(r.ok === false && /超时/.test(r.error), JSON.stringify(r));
  }],
  ['并发两次调用同一能力', async () => {
    const [a, b] = await Promise.all([
      post('/exec', { method: 'demo_list_items', params: { limit: 5 } }),
      post('/exec', { method: 'demo_list_items', params: { limit: 6 } }),
    ]);
    assert(a.ok && b.ok && a.result.returned === 5 && b.result.returned === 6, JSON.stringify([a, b]));
  }],
  ['大结果截断与总量字段', async () => {
    const r = await post('/exec', { method: 'demo_list_items', params: { limit: 50 } });
    assert(
      r.ok && r.result.total === 1200 && r.result.returned === 50 && r.result.items.length === 50,
      JSON.stringify(r.result),
    );
  }],
  ['危险操作无确认标记时被拒绝', async () => {
    const r = await post('/exec', { method: 'demo_delete_file', params: { path: 'downloads/tmp.txt' } });
    assert(r.ok === false && /确认/.test(r.error), JSON.stringify(r));
  }],

  /* ---------- DataInsight 能力（真实 DataInsight Web 参考统计代码） ----------
   * 样例数据手工可验算：
   *   销售额列 = [1200, 800, 500, 1500, (空), 300] → count=5, missing=1, sum=4300, mean=860
   *   门店分组求和：东店 2000、西店 2000、南店 300，合计 4300，共 3 组
   */
  ['DataInsight：导入样例表，行列数与全量口径正确', async () => {
    const r = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV, name: '门店销售' } });
    assert(r.ok === true, JSON.stringify(r));
    dsId = r.result.datasetId;
    assert(r.result.rows === 6 && r.result.columns === 4, JSON.stringify(r.result));
    assert(r.result.truncated === false && r.result.validRows === 6, JSON.stringify(r.result));
    const sales = r.result.columnList.find((c) => c.name === '销售额');
    assert(sales && sales.type === 'number', JSON.stringify(r.result.columnList));
  }],
  ['DataInsight：幂等——同一内容重复导入返回同一 datasetId', async () => {
    const a = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV } });
    const b = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV } });
    assert(a.ok && b.ok && a.result.datasetId === b.result.datasetId, JSON.stringify([a.result, b.result]));
  }],
  ['DataInsight：列画像——均值/样本量/缺失口径（count=5 不含空值，missing=1）', async () => {
    const r = await post('/exec', { method: 'insight_get_column_profile', params: { datasetId: dsId, column: '销售额' } });
    assert(r.ok === true, JSON.stringify(r));
    const s = r.result;
    assert(s.count === 5 && s.missing === 1, `口径错误: count=${s.count} missing=${s.missing}`);
    assert(s.min === 300 && s.max === 1500, JSON.stringify(s));
    assert(Math.abs(s.mean - 860) < 1e-9, `均值错误: ${s.mean}（期望 4300/5=860）`);
    assert(/样本数/.test(r.result.caliber), '结果未注明 count 口径');
  }],
  ['DataInsight：全列概要（4 列 total=4，文本列带 distinct）', async () => {
    const r = await post('/exec', { method: 'insight_get_column_profile', params: { datasetId: dsId } });
    assert(r.ok && r.result.total === 4 && r.result.returned === 4, JSON.stringify(r.result));
    const store = r.result.items.find((c) => c.name === '门店');
    assert(store && store.distinct === 3, JSON.stringify(r.result.items));
  }],
  ['DataInsight：分组聚合 sum——组值、占比分母（2000/4300）、组数', async () => {
    const r = await post('/exec', {
      method: 'insight_get_group_aggregate',
      params: { datasetId: dsId, dimension: '门店', metric: '销售额' },
    });
    assert(r.ok === true, JSON.stringify(r));
    assert(r.result.total === 3 && r.result.returned === 3, JSON.stringify(r.result));
    const east = r.result.items.find((it) => it.label === '东店');
    assert(east && east.value === 2000 && east.count === 2, JSON.stringify(r.result.items));
    assert(Math.abs(east.share - 2000 / 4300) < 1e-9, `占比错误: ${east.share}`);
    assert(/全体合计/.test(r.result.denominator), 'share 分母未写明出处');
  }],
  ['DataInsight：分组聚合 avg——share 必须为 null（均值不构成整体）', async () => {
    const r = await post('/exec', {
      method: 'insight_get_group_aggregate',
      params: { datasetId: dsId, dimension: '门店', metric: '销售额', mode: 'avg' },
    });
    assert(r.ok === true && r.result.items.every((it) => it.share === null), JSON.stringify(r.result));
  }],
  ['DataInsight：行级溯源——行号、分页与末页', async () => {
    const p1 = await post('/exec', { method: 'insight_list_rows', params: { datasetId: dsId, limit: 2 } });
    assert(
      p1.ok && p1.result.total === 6 && p1.result.returned === 2 &&
      p1.result.items[0].row === 1 && p1.result.items[0].cells[0] === '东店',
      JSON.stringify(p1.result),
    );
    const p2 = await post('/exec', { method: 'insight_list_rows', params: { datasetId: dsId, offset: 5 } });
    assert(p2.ok && p2.result.returned === 1 && p2.result.items[0].row === 6, JSON.stringify(p2.result));
  }],
  ['DataInsight：分页上限（100 行数据 limit=200 只回 50）', async () => {
    const big = `门店,销售额\n${Array.from({ length: 100 }, (_, i) => `店${i + 1},${i + 1}`).join('\n')}`;
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: big } });
    assert(imp.ok, JSON.stringify(imp));
    const r = await post('/exec', { method: 'insight_list_rows', params: { datasetId: imp.result.datasetId, limit: 200 } });
    assert(r.ok && r.result.total === 100 && r.result.returned === 50, JSON.stringify(r.result));
  }],
  ['DataInsight：未知 datasetId 返回结构化中文错误', async () => {
    const r = await post('/exec', { method: 'insight_list_rows', params: { datasetId: 'ds_nosuch' } });
    assert(r.ok === false && /数据集不存在/.test(r.error), JSON.stringify(r));
  }],
  ['DataInsight：错误类型与空表均被拒（csv 传数字 / 只有表头）', async () => {
    const t = await post('/exec', { method: 'insight_import_table', params: { csv: 123 } });
    assert(t.ok === false && /csv/.test(t.error), JSON.stringify(t));
    const e = await post('/exec', { method: 'insight_import_table', params: { csv: '门店,销售额\n' } });
    assert(e.ok === false && /没有数据行/.test(e.error), JSON.stringify(e));
  }],

  /* ---------- DataInsight 维度交叉（insight_get_cross_tab）----------
   * 样例表手工可验算（销售额列 = [1200, 800, 500, 1500, (空), 300]）：
   *   南店/1月 的销售额为空 → 该行不参与统计，故参与统计行数 rows=5（数据集总行 6）
   *   格子：东店/1月 1200×1、东店/2月 800×1、西店/1月 500×1、西店/2月 1500×1、南店/2月 300×1
   *   全体行均 baseline = 4300 ÷ 5 = 860
   *   所有格子行数均为 1 < 门槛 5 → bestYield 必须是 null（不拿 1 行格子的行均当洞察）
   */
  ['DataInsight：维度交叉——格子值/行数/全体行均（4300÷5=860）', async () => {
    const r = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: dsId, dimension: '门店', secondDimension: '月份', metric: '销售额' },
    });
    assert(r.ok === true, JSON.stringify(r));
    assert(r.result.total === 5 && r.result.returned === 5, JSON.stringify(r.result));
    assert(r.result.rows === 5 && r.result.datasetRows === 6, `行数口径错误: rows=${r.result.rows} datasetRows=${r.result.datasetRows}`);
    assert(Math.abs(r.result.baseline - 4300 / 5) < 1e-9, `全体行均错误: ${r.result.baseline}（期望 4300/5=860）`);
    const west = r.result.items.find((it) => it.dimensionValue === '西店' && it.secondDimensionValue === '2月');
    assert(west && west.value === 1500 && west.count === 1 && west.yield === 1500, JSON.stringify(r.result.items));
    assert(
      r.result.busiest && r.result.busiest.dimensionValue === '东店' && r.result.busiest.secondDimensionValue === '1月',
      JSON.stringify(r.result.busiest),
    );
    assert(/行数/.test(r.result.caliber), '结果未注明行均口径');
  }],
  ['DataInsight：维度交叉——行数不足门槛不评选行均最高（bestYield=null）', async () => {
    const r = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: dsId, dimension: '门店', secondDimension: '月份', metric: '销售额' },
    });
    assert(r.ok === true && r.result.bestYield === null, `行数均为 1（<门槛 5）时不应评选行均最高: ${JSON.stringify(r.result.bestYield)}`);
  }],
  ['DataInsight：维度交叉——未传 secondDimension 时自动挑一个文本维度列', async () => {
    const r = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: dsId, dimension: '门店', metric: '销售额' },
    });
    assert(r.ok === true, JSON.stringify(r));
    assert(r.result.secondDimension === '月份', `自动挑选的第二维度应为「月份」，实际 ${r.result.secondDimension}`);
    assert(r.result.total === 5, JSON.stringify(r.result));
  }],
  ['DataInsight：维度交叉——行均门槛生效（1 行格子行均更高也不评选）', async () => {
    const csv = [
      '门店,月份,销售额',
      '东店,1月,100',
      '东店,1月,100',
      '东店,1月,100',
      '东店,1月,100',
      '东店,1月,100',
      '西店,2月,300',
    ].join('\n');
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv } });
    assert(imp.ok === true, JSON.stringify(imp));
    const r = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: imp.result.datasetId, dimension: '门店', secondDimension: '月份', metric: '销售额' },
    });
    assert(r.ok === true, JSON.stringify(r));
    const east = r.result.items.find((it) => it.dimensionValue === '东店');
    assert(east && east.value === 500 && east.count === 5 && east.yield === 100, JSON.stringify(r.result.items));
    const west = r.result.items.find((it) => it.dimensionValue === '西店');
    assert(west && west.yield === 300, `西店格子行均应为 300: ${JSON.stringify(west)}`);
    assert(
      r.result.bestYield && r.result.bestYield.dimensionValue === '东店' && r.result.bestYield.yield === 100,
      `行均最高应为东店（行数 5 达标），实际 ${JSON.stringify(r.result.bestYield)}`,
    );
  }],
  ['DataInsight：维度交叉——limit 截断不改变真实格子数（total 仍是全量）', async () => {
    const r = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: dsId, dimension: '门店', secondDimension: '月份', metric: '销售额', limit: 2 },
    });
    assert(r.ok === true, JSON.stringify(r));
    assert(
      r.result.total === 5 && r.result.returned === 2 && r.result.items.length === 2,
      JSON.stringify(r.result),
    );
  }],
  ['DataInsight：维度交叉——维度/指标类型错与维度重复均被拒', async () => {
    const t1 = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: dsId, dimension: '销售额', metric: '销售额' },
    });
    assert(t1.ok === false && /数值列/.test(t1.error), JSON.stringify(t1));
    const t2 = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: dsId, dimension: '门店', metric: '门店' },
    });
    assert(t2.ok === false && /文本列/.test(t2.error), JSON.stringify(t2));
    const t3 = await post('/exec', {
      method: 'insight_get_cross_tab',
      params: { datasetId: dsId, dimension: '门店', secondDimension: '门店', metric: '销售额' },
    });
    assert(t3.ok === false && /不同/.test(t3.error), JSON.stringify(t3));
  }],
  ['DataInsight：分组聚合——负的组合计让 share 全部置 null（口径看的是组合计）', async () => {
    // 口径（web 参考实现）：share 看的是**各组的合计**，不是组内有没有负数行。
    // 这一条以前从未被断言过——模拟环境跑出来才发现口径文案比实现宽。
    const csv = ['门店,销售额', '东店,1000', '西店,-200', '西店,100'].join('\n');
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv } });
    assert(imp.ok === true, JSON.stringify(imp));
    const r = await post('/exec', {
      method: 'insight_get_group_aggregate',
      params: { datasetId: imp.result.datasetId, dimension: '门店', metric: '销售额' },
    });
    assert(r.ok === true, JSON.stringify(r));
    const west = r.result.items.find((it) => it.label === '西店');
    assert(west && west.value === -100, `西店合计应为 -100，实际 ${JSON.stringify(west)}`);
    assert(
      r.result.items.every((it) => it.share === null),
      `存在负组合计时 share 应全部为 null，实际 ${JSON.stringify(r.result.items)}`,
    );
    assert(/组合计/.test(r.result.denominator), `口径说明应写明看的是组合计，实际 ${r.result.denominator}`);
  }],
  ['DataInsight：能力可被自然语言检索命中（先发现后执行是协议的硬要求）', async () => {
    const a = await post('/search', { query: '溯源' });
    assert(
      a.results.some((x) => x.method === 'insight_list_rows'),
      `关键词「溯源」未命中 insight_list_rows，实际命中 ${a.results.map((x) => x.method).join(', ')}`,
    );
    const b = await post('/search', { query: '概要' });
    assert(
      b.results.some((x) => x.method === 'insight_summarize_dataset'),
      `关键词「概要」未命中 insight_summarize_dataset，实际命中 ${b.results.map((x) => x.method).join(', ')}`,
    );
    const c = await post('/search', { query: '有哪些数据' });
    assert(
      c.results.some((x) => x.method === 'insight_list_datasets'),
      `口语说法「有哪些数据」未命中 insight_list_datasets，实际命中 ${c.results.map((x) => x.method).join(', ')}`,
    );
  }],
  ['DataInsight：分组月度走势——基线/偏离/连续走弱段（手算值）', async () => {
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: TREND_CSV.join('\n'), name: '走势样例' } });
    assert(imp.ok === true, JSON.stringify(imp));
    const r = await post('/exec', {
      method: 'insight_get_group_trend',
      params: { datasetId: imp.result.datasetId, dimension: '门店', metric: '销售额' },
    });
    assert(r.ok === true, JSON.stringify(r));
    assert(r.result.total === 2 && r.result.returned === 2, JSON.stringify(r.result));
    assert(r.result.window === 12 && r.result.threshold === 0.3 && r.result.minRun === 3, JSON.stringify(r.result));

    // 按最近一期体量排序：乙(100) 在前，甲(60) 在后
    const stable = r.result.items[0];
    const weak = r.result.items[1];
    assert(stable.label === '乙' && stable.periods === 10 && stable.lastMonth === '2024-10', JSON.stringify(stable));
    assert(stable.lastValue === 100 && stable.deviation === 0 && stable.run === null, JSON.stringify(stable));

    assert(weak.label === '甲' && weak.periods === 10 && weak.lastMonth === '2024-10', JSON.stringify(weak));
    assert(weak.lastValue === 60, `甲最近一期应为 60，实际 ${weak.lastValue}`);
    assert(weak.deviation === -0.34, `甲最近一期偏离应为 -0.34（(60-820/9)/(820/9)），实际 ${weak.deviation}`);
    assert(weak.run && weak.run.start === '2024-08' && weak.run.end === '2024-10' && weak.run.months === 3, JSON.stringify(weak.run));
    assert(weak.run.direction === 'below', `走弱方向应为 below，实际 ${weak.run.direction}`);
    assert(
      Math.abs(weak.run.deviation - 0.3699614890885751) < 1e-9,
      `走弱段平均偏离应为 (0.4+0.368421…+0.341463…)/3 = 0.3699614890…，实际 ${weak.run.deviation}`,
    );
    assert(/基线/.test(r.result.caliber) && /连续/.test(r.result.caliber), `口径应写明基线与连续段：${r.result.caliber}`);
  }],
  ['DataInsight：分组月度走势——limit 截断不改 total；识别不到日期列时报可读错误', async () => {
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: TREND_CSV.join('\n') } });
    const lim = await post('/exec', {
      method: 'insight_get_group_trend',
      params: { datasetId: imp.result.datasetId, dimension: '门店', metric: '销售额', limit: 1 },
    });
    assert(lim.ok === true && lim.result.total === 2 && lim.result.returned === 1, JSON.stringify(lim.result));

    const noDate = await post('/exec', { method: 'insight_import_table', params: { csv: '门店,销售额\n东店,1200\n西店,1500' } });
    const bad = await post('/exec', {
      method: 'insight_get_group_trend',
      params: { datasetId: noDate.result.datasetId, dimension: '门店', metric: '销售额' },
    });
    assert(bad.ok === false && /日期列/.test(bad.error), JSON.stringify(bad));
  }],
  ['DataInsight：行筛选——多条件 AND、原始行号、空值语义（手算值）', async () => {
    // 样例表：东店1月1200 / 东店2月800 / 西店1月500 / 西店2月1500 / 南店1月(空) / 南店2月300
    const r = await post('/exec', {
      method: 'insight_filter_rows',
      params: { datasetId: dsId, filters: [{ column: '销售额', op: 'gte', value: 500 }] },
    });
    assert(r.ok === true, JSON.stringify(r));
    assert(r.result.total === 6 && r.result.matched === 4, `销售额>=500 应命中 4 行（1200/800/500/1500），实际 ${JSON.stringify(r.result)}`);
    assert(
      r.result.items.map((it) => it.row).join(',') === '1,2,3,4',
      `row 应是**原始行号** 1,2,3,4，实际 ${r.result.items.map((it) => it.row).join(',')}`,
    );

    const two = await post('/exec', {
      method: 'insight_filter_rows',
      params: {
        datasetId: dsId,
        filters: [
          { column: '销售额', op: 'gte', value: 500 },
          { column: '门店', op: 'ne', value: '东店' },
        ],
      },
    });
    assert(two.ok === true && two.result.matched === 2, `多条件 AND 应命中 2 行（西店1月/西店2月），实际 ${JSON.stringify(two.result)}`);
    assert(
      two.result.items.map((it) => it.row).join(',') === '3,4',
      `两条件命中的原始行号应为 3,4，实际 ${two.result.items.map((it) => it.row).join(',')}`,
    );

    const blank = await post('/exec', {
      method: 'insight_filter_rows',
      params: { datasetId: dsId, filters: [{ column: '销售额', op: 'empty' }] },
    });
    assert(blank.ok === true && blank.result.matched === 1, `空值条件应命中 1 行，实际 ${JSON.stringify(blank.result)}`);
    assert(blank.result.items[0].row === 5, `空值行应为原始第 5 行，实际 ${blank.result.items[0].row}`);

    // matched 是真实命中总数，不受 limit 影响
    const capped = await post('/exec', {
      method: 'insight_filter_rows',
      params: { datasetId: dsId, filters: [{ column: '销售额', op: 'gte', value: 500 }], limit: 1 },
    });
    assert(capped.ok === true && capped.result.matched === 4 && capped.result.returned === 1, JSON.stringify(capped.result));
  }],
  ['DataInsight：行筛选——条件写错要报可读错误（不静默返回空集）', async () => {
    const cases = [
      [{ column: '不存在', op: 'eq', value: 'x' }, /列不存在/],
      [{ column: '门店', op: 'xx', value: 'x' }, /运算符不合法/],
      [{ column: '销售额', op: 'gte', value: 'abc' }, /不是可比较的数字/],
      [{ column: '门店', op: 'eq' }, /缺少 value/],
    ];
    for (const [filter, pattern] of cases) {
      const r = await post('/exec', { method: 'insight_filter_rows', params: { datasetId: dsId, filters: [filter] } });
      assert(r.ok === false && pattern.test(r.error), `条件 ${JSON.stringify(filter)} 应报可读错误，实际 ${JSON.stringify(r)}`);
    }
  }],
  ['DataInsight：异常扫描——时序突变定位 + 贡献度归因 + 证据行（手算值）', async () => {
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: ANOMALY_CSV.join('\n'), name: '突变样例' } });
    assert(imp.ok === true, JSON.stringify(imp));
    const r = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: imp.result.datasetId } });
    assert(r.ok === true, JSON.stringify(r));

    // 覆盖情况必须说实话：6 个月度点、每月 24 行 ≥20 → 时序类检测确实跑了
    assert(
      r.result.coverage.monthly === true && r.result.coverage.months === 6 &&
        r.result.coverage.dimension === '区域' && r.result.coverage.metric === '销售额',
      `coverage 应为 monthly=true / months=6 / 区域 / 销售额，实际 ${JSON.stringify(r.result.coverage)}`,
    );

    const shifts = r.result.findings.filter((f) => f.kind === 'shift');
    assert(shifts.length === 2, `应报出 2024-05 与 2024-06 两条时序突变，实际 ${shifts.length} 条`);
    const up = shifts[0];
    assert(up.period === '2024-05' && up.before === 995 && up.after === 2000, JSON.stringify(up));
    assert(
      Math.abs(up.change - (2000 - 995) / 995) < 1e-12,
      `change 应为 (2000-995)/995 = 1.010050…，实际 ${up.change}`,
    );
    assert(up.severity === 'high', `1.010 超过阈值 0.3 的 2.5 倍（0.75），应为 high，实际 ${up.severity}`);
    assert(up.kindLabel === '时序突变', `kindLabel 应为中文「时序突变」，实际 ${up.kindLabel}`);

    // 归因：突变月华东 1200 − 前一期 597 = 603，华南 800 − 398 = 402，合计 |delta| 1005
    const contribs = up.contributors;
    assert(contribs.length === 2, `归因应有 2 个维度值，实际 ${JSON.stringify(contribs)}`);
    assert(contribs[0].label === '华东' && contribs[0].delta === 603, JSON.stringify(contribs[0]));
    assert(
      Math.abs(contribs[0].share - 603 / 1005) < 1e-9,
      `华东 share 应为 603/1005 = 0.6，实际 ${contribs[0].share}`,
    );
    assert(contribs[1].label === '华南' && contribs[1].delta === 402, JSON.stringify(contribs[1]));

    // 证据行：4 月首行是第 73 行（1–12 为 2024-01…每月 24 行），5 月首行第 97 行
    assert(
      up.evidenceRows.includes(73) && up.evidenceRows.includes(97),
      `evidenceRows 应含前一期首行 73 与当期首行 97，实际 ${JSON.stringify(up.evidenceRows)}`,
    );
    // 且必须真能回查——这是「每个数字都能回到原始行」的落点
    const back = await post('/exec', {
      method: 'insight_list_rows',
      params: { datasetId: imp.result.datasetId, offset: 96, limit: 1 },
    });
    assert(
      back.ok === true && back.result.items[0].row === 97 && back.result.items[0].cells[0] === '华东',
      `回查第 97 行应为华东，实际 ${JSON.stringify(back.result && back.result.items)}`,
    );
    assert(/确定性/.test(r.result.caliber) && /MAD/.test(r.result.caliber), 'caliber 应写明确定性与自适应阈值口径');
  }],
  ['DataInsight：异常扫描——反向断言（平稳不报错 / 实体 ID 不算主键重复 / 没覆盖的原因可读）', async () => {
    // ① 平稳数据：环比全在 ±2% 内 → 一条都不该报（固定阈值 30% 在这里恰好也对，
    //    但反过来「剧烈波动数据不满屏误报」由自适应阈值守住——见 caliber）
    const flat = await post('/exec', { method: 'insight_import_table', params: { csv: FLAT_CSV.join('\n') } });
    const scanFlat = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: flat.result.datasetId } });
    assert(scanFlat.ok === true, JSON.stringify(scanFlat));
    assert(
      scanFlat.result.summary.total === 0 && scanFlat.result.findings.length === 0,
      `平稳数据应零发现，实际 ${JSON.stringify(scanFlat.result.summary)} / ${JSON.stringify(scanFlat.result.findings)}`,
    );
    assert(scanFlat.result.coverage.monthly === true, '平稳样例的时序检测确实跑了（零发现不是因为没跑）');

    // ② 实体 ID 大量重复 ≠ 主键重复：商品ID 22 行只剩 6 个唯一值（比例 0.27 < 0.95）
    const q = await post('/exec', { method: 'insight_import_table', params: { csv: QUALITY_CSV.join('\n') } });
    const scanQ = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: q.result.datasetId } });
    assert(scanQ.ok === true, JSON.stringify(scanQ));
    const dups = scanQ.result.findings.filter((f) => f.kind === 'duplicate');
    assert(dups.length === 1 && dups[0].metric === '订单号', `重复只该算在近似主键「订单号」上，实际 ${JSON.stringify(dups)}`);
    assert(dups[0].before === 22 && dups[0].after === 21, `应为 22 个非空值去重剩 21，实际 ${JSON.stringify(dups[0])}`);
    assert(dups[0].evidenceRows.join(',') === '21', `重复行号应为 21（第二条 O3），实际 ${JSON.stringify(dups[0].evidenceRows)}`);
    const negs = scanQ.result.findings.filter((f) => f.kind === 'negative');
    assert(negs.length === 1 && negs[0].after === -80 && negs[0].evidenceRows.join(',') === '22', JSON.stringify(negs));

    // ③ 没有可解析的时间列 → 时序类不跑，且**必须说明为什么没报**（不能静默变少）
    assert(scanQ.result.coverage.monthly === false && scanQ.result.coverage.months === 0, JSON.stringify(scanQ.result.coverage));
    assert(
      scanQ.result.warnings.some((w) => /未做时序类检测/.test(w) && /时间列/.test(w)),
      `warnings 应写明没做时序检测的原因，实际 ${JSON.stringify(scanQ.result.warnings)}`,
    );
  }],
  ['DataInsight：异常扫描——结构突变（总量没变、构成换了）+ 维度指定与回退 + 错误路径', async () => {
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: MIX_CSV.join('\n') } });
    const r = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: imp.result.datasetId } });
    assert(r.ok === true, JSON.stringify(r));
    const mixs = r.result.findings.filter((f) => f.kind === 'mix');
    assert(mixs.length === 2, `2024-04 该报出华东/华南各一条占比迁移，实际 ${JSON.stringify(mixs)}`);
    const south = mixs.find((f) => f.dimension === '华南');
    assert(
      south.period === '2024-04' && Math.abs(south.before - 0.4) < 1e-9 && Math.abs(south.after - 0.8) < 1e-9,
      `华南占比应 40%→80%，实际 ${JSON.stringify(south)}`,
    );
    assert(Math.abs(south.change - 0.4) < 1e-9, `change 应为 40 个百分点，实际 ${south.change}`);
    // 合计恒为 1000 → 突变/缺口/塌陷都不该报，只有占比能看见这次变化
    assert(
      r.result.findings.every((f) => f.kind === 'mix'),
      `总量不变的构成迁移只该由结构突变报出，实际 ${JSON.stringify(r.result.findings.map((f) => f.kind))}`,
    );
    assert(r.result.summary.high === 2, `0.4 ≥ 阈值 0.05×2.5 → 两条 high，实际 ${JSON.stringify(r.result.summary)}`);

    // 指定维度 = 被识别为时间列的那一列 → 回退自动挑选，且必须说明（不静默丢归因）
    const fb = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: imp.result.datasetId, dimension: '月份' } });
    assert(fb.ok === true, JSON.stringify(fb));
    assert(
      fb.result.warnings.some((w) => /不可用/.test(w) && /已改用/.test(w)),
      `传月份当维度时应回退并在 warnings 说明，实际 ${JSON.stringify(fb.result.warnings)}`,
    );

    // 错误路径：列不存在 / 传了数值列
    for (const [dimension, pattern] of [['不存在列', /维度列不存在/], ['销售额', /请选文本列/]]) {
      const bad = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: imp.result.datasetId, dimension } });
      assert(bad.ok === false && pattern.test(bad.error), `dimension=${dimension} 应报可读错误，实际 ${JSON.stringify(bad)}`);
    }
    const missing = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: 'ds_不存在' } });
    assert(missing.ok === false && /数据集不存在/.test(missing.error), JSON.stringify(missing));

    // 发现性：调用方说「异常」「归因」「多维归因」必须搜得到这条能力
    for (const word of ['异常', '归因', '多维归因']) {
      const s = await post('/search', { query: word });
      assert(
        s.results.some((x) => x.method === 'insight_scan_anomalies'),
        `关键词「${word}」未命中 insight_scan_anomalies，实际命中 ${s.results.map((x) => x.method).join(', ')}`,
      );
    }
  }],
  ['DataInsight：异常扫描——多维归因（attribution 手算值 + 主维度对账 + 非 shift 为空）', async () => {
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: ATTR_CSV.join('\n'), name: '多维归因样例' } });
    assert(imp.ok === true, JSON.stringify(imp));
    const r = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: imp.result.datasetId } });
    assert(r.ok === true, JSON.stringify(r));

    // 形状：每条发现都带 attribution（承诺过的键不许少）；本样例只有 shift 两条
    assert(
      r.result.findings.length === 2 && r.result.findings.every((f) => Array.isArray(f.attribution)),
      `两条 shift 且每条带 attribution 数组，实际 ${JSON.stringify(r.result.findings).slice(0, 200)}`,
    );
    const [up, down] = r.result.findings;

    // 2024-05：两维都归因出来了，按 topShare 降序——品类(0.6)压过底座自动选的门店(0.5)
    assert(
      up.attribution.length === 2 && up.attribution[0].column === '品类' && up.attribution[1].column === '门店',
      `attribution 应按 topShare 降序为 [品类, 门店]，实际 ${JSON.stringify(up.attribution)}`,
    );
    assert(
      Math.abs(up.attribution[0].topShare - 0.6) < 1e-9 && Math.abs(up.attribution[1].topShare - 0.5) < 1e-9,
      `topShare 应为 品类 0.6 > 门店 0.5，实际 ${JSON.stringify(up.attribution.map((a) => a.topShare))}`,
    );
    // 品类手算：饮料 1200−597 = +603（share 0.6）、零食 800−398 = +402（share 0.4）
    const cat = up.attribution[0].contributors;
    assert(cat.length === 2 && cat[0].label === '饮料' && cat[0].delta === 603, JSON.stringify(cat));
    assert(Math.abs(cat[0].share - 0.6) < 1e-9 && cat[1].label === '零食' && cat[1].delta === 402, JSON.stringify(cat));
    // 门店手算：A 1000−497.5 = +502.5、B +301.5、C +201（每行 = 0.1×该店合计，20 行/月）
    const store = up.attribution[1].contributors;
    assert(
      store.length === 3 && store[0].label === 'A' && store[0].delta === 502.5 &&
        store[1].label === 'B' && store[1].delta === 301.5 && store[2].label === 'C' && store[2].delta === 201,
      `门店贡献者应为 A +502.5 / B +301.5 / C +201，实际 ${JSON.stringify(store)}`,
    );

    // 对账：主维度（coverage.dimension = 门店）那条的 contributors 与底座 contributors 逐字一致
    const main = up.attribution.find((a) => a.column === r.result.coverage.dimension);
    assert(
      main && JSON.stringify(main.contributors) === JSON.stringify(up.contributors),
      `主维度对账失败：${JSON.stringify(main)} vs ${JSON.stringify(up.contributors)}`,
    );

    // 2024-06（medium）：品类 −588/−392（share 0.6/0.4）——下行突变同样多维归因
    assert(down.period === '2024-06', `第二条应为 2024-06，实际 ${down.period}`);
    const catDown = down.attribution[0].contributors;
    assert(
      down.attribution[0].column === '品类' && catDown[0].delta === -588 && catDown[1].delta === -392 &&
        Math.abs(catDown[0].share - 0.6) < 1e-9,
      `2024-06 品类应 −588/−392（share 0.6/0.4），实际 ${JSON.stringify(catDown)}`,
    );
    const mainDown = down.attribution.find((a) => a.column === r.result.coverage.dimension);
    assert(
      mainDown && JSON.stringify(mainDown.contributors) === JSON.stringify(down.contributors),
      `2024-06 主维度对账失败：${JSON.stringify(mainDown)} vs ${JSON.stringify(down.contributors)}`,
    );

    // 非 shift（结构突变）attribution 必须为空数组——多维归因只补时序突变
    const mix = await post('/exec', { method: 'insight_import_table', params: { csv: MIX_CSV.join('\n') } });
    const scanMix = await post('/exec', { method: 'insight_scan_anomalies', params: { datasetId: mix.result.datasetId } });
    assert(scanMix.ok === true && scanMix.result.findings.length === 2, JSON.stringify(scanMix.result).slice(0, 160));
    assert(
      scanMix.result.findings.every((f) => f.kind === 'mix' && Array.isArray(f.attribution) && f.attribution.length === 0),
      `结构突变的 attribution 应为空数组，实际 ${JSON.stringify(scanMix.result.findings.map((f) => f.attribution))}`,
    );
  }],

  /* 数据集发现（第十一条能力）：闭环的价值在于"列出来的编号真的能接着用"，
   * 所以断言不止看返回形状，还要拿列出的 datasetId 去打另一条能力。 */
  ['DataInsight：数据集发现——导入后列得出、列出的编号可直接接着分析', async () => {
    const name = '发现闭环样例';
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV, name } });
    assert(imp.ok === true, JSON.stringify(imp));
    const r = await post('/exec', { method: 'insight_list_datasets', params: {} });
    assert(r.ok === true, JSON.stringify(r));
    assert(r.result.total >= 1 && r.result.returned === r.result.items.length, JSON.stringify(r.result).slice(0, 200));
    const hit = r.result.items.find((x) => x.datasetId === imp.result.datasetId);
    assert(hit, `列出 ${r.result.items.length} 条里没有刚导入的 ${imp.result.datasetId}`);
    assert(hit.name === name && hit.rows === 6 && hit.columns === 4, JSON.stringify(hit));
    assert(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(hit.importedAtText) && !('importedAt' in hit), `导入时间应只给文本、不给数值时间戳：${JSON.stringify(hit)}`);
    // 真拿列出的编号去打另一条能力（"能列"不等于"能用"）
    const next = await post('/exec', { method: 'insight_get_column_profile', params: { datasetId: hit.datasetId, column: '销售额' } });
    assert(next.ok === true, `列出的编号用不出去：${JSON.stringify(next).slice(0, 160)}`);
    assert(next.result.column === '销售额' && next.result.count === 5 && next.result.missing === 1, `销售额样本数应为 5、缺失 1（6 行含 1 空值），实际 ${JSON.stringify(next.result)}`);
  }],
  ['DataInsight：数据集发现——排序/分页/参数越界与夹取', async () => {
    const small = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV, name: '小的' } });
    const big = await post('/exec', { method: 'insight_import_table', params: { csv: ANOMALY_CSV.join('\n'), name: '大的' } });
    assert(small.ok && big.ok, JSON.stringify([small, big]).slice(0, 200));
    const all = await post('/exec', { method: 'insight_list_datasets', params: { limit: 50 } });
    const total = all.result.total;
    assert(all.result.items.some((x) => x.datasetId === big.result.datasetId), '大表没被列出');

    const byRows = await post('/exec', { method: 'insight_list_datasets', params: { sort: 'rows', limit: 1 } });
    assert(byRows.ok === true && byRows.result.returned === 1, JSON.stringify(byRows).slice(0, 160));
    assert(byRows.result.items[0].rows === Math.max(...all.result.items.map((x) => x.rows)), `sort=rows 首位应是体量最大的，实际 ${JSON.stringify(byRows.result.items[0])}`);
    assert(byRows.result.total === total, 'limit=1 不该改变 total（截断只发生在页上，不发生在数上）');

    /* 时间只给文本（D5「年份须文本」的同一口径）：定宽格式让字典序=时间序，
     * 核对不需要数值时间戳，界面与图表层也就不会被 13 位毫秒数骗去当测量。 */
    const byTime = await post('/exec', { method: 'insight_list_datasets', params: { sort: 'importedAt', limit: 3 } });
    const ts = byTime.result.items.map((x) => x.importedAtText);
    assert(ts.length >= 2 && ts.every((v, i) => i === 0 || ts[i - 1] >= v), `sort=importedAt 应「最近在前」，实际 ${JSON.stringify(ts)}`);
    const epochish = all.result.items
      .flatMap((x) => Object.entries(x).filter(([, v]) => typeof v === 'number' && v >= 1e11).map(([k]) => k));
    assert(epochish.length === 0, `items 里出现了像时间戳的数值列（图表会把它当度量）：${epochish.join(', ')}`);

    const tail = await post('/exec', { method: 'insight_list_datasets', params: { offset: total + 100 } });
    assert(tail.ok === true && tail.result.returned === 0 && tail.result.total === total, JSON.stringify(tail.result).slice(0, 160));

    const badSort = await post('/exec', { method: 'insight_list_datasets', params: { sort: 'nope' } });
    assert(badSort.ok === false && /sort/.test(badSort.error) && /importedAt/.test(badSort.error), JSON.stringify(badSort));
    const badType = await post('/exec', { method: 'insight_list_datasets', params: { limit: 'abc' } });
    assert(badType.ok === false && /limit/.test(badType.error), JSON.stringify(badType));
    const capped = await post('/exec', { method: 'insight_list_datasets', params: { limit: 500 } });
    assert(capped.ok === true && capped.result.items.length <= 50, `limit 未夹到 50：${capped.result.items.length}`);
  }],
  ['DataInsight：数据集发现——存储状态如实（目录/落盘开关/上限/读不出的编号）', async () => {
    const r = await post('/exec', { method: 'insight_list_datasets', params: {} });
    assert(r.ok === true, JSON.stringify(r));
    const st = r.result.store;
    assert(st && st.dir === process.env.DATAINSIGHT_DATA_DIR, `store.dir 应是本测试的隔离目录，实际 ${JSON.stringify(st)}`);
    assert(st.persist === true && st.max === 20, JSON.stringify(st));
    assert(st.datasets === r.result.total, `store.datasets(${st.datasets}) 应与 total(${r.result.total}) 一致（同一个库的两次读数）`);
    assert(Array.isArray(st.unreadableIds) && st.unreadableIds.length === st.unreadable, JSON.stringify(st));
    assert('lastWriteError' in st && st.lastWriteError === null, `本机落盘应当成功，实际 ${JSON.stringify(st.lastWriteError)}`);
    assert(/不影响淘汰顺序/.test(r.result.note), `note 应说明只读不改记账，实际 ${r.result.note}`);
  }],

  /* 数据集检索（D7-T-OPT-6 ①）：清单能筛才有用——本机攒到几十份时，"找出那份"才是需求。
   * 这里的三条硬口径都各有判据：total 是全库口径（筛选不许改它）、时间段的末尾补全
   * （「截止=今天」必须含今天全天）、缺字段不参与比较（不静默算进命中）。 */
  ['DataInsight：数据集检索——名称片段（含大小写）与时间范围，total 不受筛选影响', async () => {
    const a = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV, name: '检索样例·华东台账' } });
    const b = await post('/exec', { method: 'insight_import_table', params: { csv: MIX_CSV.join('\n'), name: '检索样例·East Ledger 2024' } });
    assert(a.ok === true && b.ok === true, JSON.stringify([a, b]).slice(0, 200));
    const base = await post('/exec', { method: 'insight_list_datasets', params: { limit: 50 } });
    const total = base.result.total;
    assert(base.result.matched === total, `无筛选时 matched(${base.result.matched}) 应等于 total(${total})`);

    const byName = await post('/exec', { method: 'insight_list_datasets', params: { nameContains: '华东台账' } });
    assert(byName.result.matched === 1 && byName.result.items[0].name === '检索样例·华东台账', JSON.stringify(byName.result).slice(0, 200));
    assert(byName.result.total === total, `名称筛选不许改变 total（全库口径），实际 ${byName.result.total}`);
    assert(byName.result.filter.nameContains === '华东台账' && byName.result.filter.importedFrom === null, JSON.stringify(byName.result.filter));

    /* 大小写不敏感：调用方手打的 "east" 与 "EAST" 必须找到同一份——
     * 名称是人写的，比较却常常是机器输入的，区分大小写等于让用户猜。 */
    for (const needle of ['east', 'EAST', 'East']) {
      const hit = await post('/exec', { method: 'insight_list_datasets', params: { nameContains: needle } });
      assert(hit.result.matched === 1 && hit.result.items[0].datasetId === b.result.datasetId, `"${needle}" 应命中 East Ledger 那份，实际 ${JSON.stringify(hit.result.items.map((x) => x.name))}`);
    }
    const blank = await post('/exec', { method: 'insight_list_datasets', params: { nameContains: '   ' } });
    assert(blank.result.matched === total && blank.result.filter.nameContains === null, `纯空白应按"没传"处理，实际 ${JSON.stringify(blank.result.filter)}`);
    const none = await post('/exec', { method: 'insight_list_datasets', params: { nameContains: '一定没有的名称片段' } });
    assert(none.result.matched === 0 && none.result.returned === 0 && none.result.total === total, `筛不中要如实给 0 而不是报错，实际 ${JSON.stringify(none.result).slice(0, 160)}`);

    /* 时间条件只给文本（对外一律文本），且**粒度补全**决定含不含当天 */
    const now = new Date();
    const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = day(now);
    const yesterday = day(new Date(Date.now() - 24 * 3600 * 1000));
    const thisYear = String(now.getFullYear());
    const fromYear = await post('/exec', { method: 'insight_list_datasets', params: { importedFrom: thisYear } });
    assert(fromYear.result.matched === total, `importedFrom=${thisYear}（取该年开头）应含全部本机数据，实际 ${fromYear.result.matched}/${total}`);
    const toToday = await post('/exec', { method: 'insight_list_datasets', params: { importedTo: today } });
    assert(toToday.result.matched === total, `importedTo=${today} 必须含当天全天（粒度补到 23:59:59.999），实际 ${toToday.result.matched}/${total}`);
    const toYesterday = await post('/exec', { method: 'insight_list_datasets', params: { importedTo: yesterday } });
    assert(toYesterday.result.matched < total, `截止只到昨天就不该含今天导入的，实际 ${toYesterday.result.matched}（等于全量说明末尾补全反了）`);
    const to2020 = await post('/exec', { method: 'insight_list_datasets', params: { importedTo: '2020' } });
    assert(to2020.result.matched === 0 && to2020.result.total === total, `时间筛选不许改变 total，实际 ${JSON.stringify(to2020.result).slice(0, 160)}`);
    const both = await post('/exec', { method: 'insight_list_datasets', params: { nameContains: '检索样例', importedFrom: `${thisYear}-01-01`, importedTo: today } });
    assert(both.result.matched === 2, `名称 + 时间同时生效应命中两份检索样例，实际 ${JSON.stringify(both.result.items.map((x) => x.name))}`);

    const paged = await post('/exec', { method: 'insight_list_datasets', params: { nameContains: '检索样例', limit: 1 } });
    assert(paged.result.matched === 2 && paged.result.returned === 1, `分页只切页、不改命中数（matched=${paged.result.matched}, returned=${paged.result.returned}）`);

    for (const bad of ['10/26/2026', '2026-10 14:30', 'abc', '2026-13-01', '1899']) {
      const r = await post('/exec', { method: 'insight_list_datasets', params: { importedFrom: bad } });
      assert(r.ok === false && /importedFrom|时间文本/.test(r.error), `"${bad}" 应报可读的时间文本错误，实际 ${JSON.stringify(r)}`);
    }
    const reversed = await post('/exec', { method: 'insight_list_datasets', params: { importedFrom: '2030', importedTo: '2020' } });
    assert(reversed.ok === false && /互斥/.test(reversed.error), `起止写反要点名互斥，实际 ${JSON.stringify(reversed)}`);

    // 发现性：调用方说「数据集名称」「什么时候导入的」必须搜得到这条能力
    for (const word of ['数据集名称', '按时间查找数据集', '什么时候导入的']) {
      const s = await post('/search', { query: word });
      assert(
        s.results.some((x) => x.method === 'insight_list_datasets'),
        `口语说法「${word}」未命中 insight_list_datasets，实际命中 ${s.results.map((x) => x.method).join(', ')}`,
      );
    }
  }],

  /* 显式删除（D7-T-OPT-6 ② / 第十二条能力）。判据的落点是**看得见的后果**：
   * 盘点不再出现、盘上文件真的没了、拿旧编号去打分析能力必须报错——
   * 只断言"返回 deleted:true"等于给一句自说自话盖章（M3-C-023）。 */
  ['DataInsight：显式删除数据集——未确认一律拒绝且什么都不动，确认后清单与盘上同时消失', async () => {
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV, name: '待删除的样例' } });
    assert(imp.ok === true, JSON.stringify(imp));
    const id = imp.result.datasetId;
    const file = path.join(process.env.DATAINSIGHT_DATA_DIR, `${id}.json`);
    assert(fs.existsSync(file), `前置条件不成立：导入后盘上应有 ${id}.json`);

    // 声明要能被调用方看见（/search 交出的就是契约面），否则界面无法提前告警
    const found = (await post('/search', { query: 'insight_delete_dataset' })).results.find((x) => x.method === 'insight_delete_dataset');
    assert(found && found.confirmRequired === true, `删除能力应在 /search 里声明 confirmRequired（向后兼容），实际 ${JSON.stringify(found && found.confirmRequired)}`);
    assert(found && found.riskLevel === 'high', `删除能力应在 /search 里声明 riskLevel=high，实际 ${JSON.stringify(found && found.riskLevel)}`);

    const noFlag = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: id } });
    assert(noFlag.ok === false && /缺少必填参数/.test(noFlag.error), `缺 confirm/confirmId 应报必填，实际 ${JSON.stringify(noFlag)}`);
    const strTrue = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: id, confirm: 'true', confirmId: id } });
    assert(strTrue.ok === false && /confirm/.test(strTrue.error) && /boolean/.test(strTrue.error), `字符串 "true" 不算确认，实际 ${JSON.stringify(strTrue)}`);
    const denied = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: id, confirm: false, confirmId: id } });
    assert(denied.ok === false && /危险操作|riskLevel/.test(denied.error) && /未做任何改动/.test(denied.error), `confirm=false 应由运行时确认闸门拒绝并说明没动，实际 ${JSON.stringify(denied)}`);
    /* D5-T-197：高危操作 confirmId 不匹配也要拦 */
    const wrongId = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: id, confirm: true, confirmId: 'ds_000000000000' } });
    assert(wrongId.ok === false && /confirmId/.test(wrongId.error), `confirmId 与 datasetId 不匹配应被拦，实际 ${JSON.stringify(wrongId)}`);
    assert(fs.existsSync(file), `被拒绝的删除不许顺手删文件（"拒绝执行"必须是真的什么都没做）`);
    const stillThere = await post('/exec', { method: 'insight_list_datasets', params: { nameContains: '待删除的样例' } });
    assert(stillThere.result.matched === 1, `拒绝后盘点仍应列出它，实际 ${JSON.stringify(stillThere.result.filter)}`);

    const before = await post('/exec', { method: 'insight_list_datasets', params: {} });
    const r = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: id, confirm: true, confirmId: id } });
    assert(r.ok === true, JSON.stringify(r));
    assert(r.result.deleted === true && r.result.datasetId === id, JSON.stringify(r.result).slice(0, 200));
    assert(r.result.name === '待删除的样例' && r.result.rows === 6 && r.result.columns === 4, `删除回执要交出被删数据集的实况，实际 ${JSON.stringify(r.result).slice(0, 220)}`);
    assert(r.result.removedKind === 'dataset' && r.result.fileRemoved === true && r.result.freedBytes > 0, `应删掉一份可读数据集的盘上文件并给出释放字节，实际 ${JSON.stringify({ k: r.result.removedKind, f: r.result.fileRemoved, b: r.result.freedBytes })}`);
    assert(r.result.remaining === before.result.total - 1, `remaining(${r.result.remaining}) 应是删除后的可读份数 ${before.result.total - 1}`);
    assert(!fs.existsSync(file), '删除是同步的：调用返回时盘上文件必须已经消失');

    const gone = await post('/exec', { method: 'insight_list_datasets', params: {} });
    assert(gone.result.total === before.result.total - 1 && !gone.result.items.some((x) => x.datasetId === id), `删除后盘点不该再出现它，实际 total=${gone.result.total}`);
    const dead = await post('/exec', { method: 'insight_get_column_profile', params: { datasetId: id, column: '销售额' } });
    assert(dead.ok === false && /数据集不存在/.test(dead.error), `拿已删编号打分析能力必须报错（"只是清单不列"不算删除），实际 ${JSON.stringify(dead)}`);

    const twice = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: id, confirm: true, confirmId: id } });
    assert(twice.ok === false && /数据集不存在/.test(twice.error), `重复删除要如实说找不到，而不是静默成功，实际 ${JSON.stringify(twice)}`);
    const unknown = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: 'ds_aaaaaaaaaaaa', confirm: true, confirmId: 'ds_aaaaaaaaaaaa' } });
    assert(unknown.ok === false && /数据集不存在/.test(unknown.error) && /insight_list_datasets/.test(unknown.error), `未知编号要给出找回途径，实际 ${JSON.stringify(unknown)}`);
    const badId = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: '待删除的样例', confirm: true, confirmId: '待删除的样例' } });
    assert(badId.ok === false && /格式不对/.test(badId.error), `按名称删除应被编号格式挡下，实际 ${JSON.stringify(badId)}`);

    // 重新导入同一份表格回到同一编号（可恢复的前提），删掉的份额可以再建回来
    const again = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV, name: '待删除的样例' } });
    assert(again.ok === true && again.result.datasetId === id, `同一内容重导应回到同一编号，实际 ${JSON.stringify(again.result).slice(0, 160)}`);
    const cleanup = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: id, confirm: true, confirmId: id } });
    assert(cleanup.ok === true, JSON.stringify(cleanup));

    for (const word of ['删除数据集', '清理数据', '腾出上限']) {
      const s = await post('/search', { query: word });
      assert(
        s.results.some((x) => x.method === 'insight_delete_dataset'),
        `口语说法「${word}」未命中 insight_delete_dataset，实际命中 ${s.results.map((x) => x.method).join(', ')}`,
      );
    }
  }],
  ['危险操作确认闸门自证：拦的是「声明了风险」而不是方法名里有没有 delete（D5-T-197 三级体系）', async () => {
    const { confirmGate, riskLevelOf } = require('../lib/runtime-shared');
    /* 向后兼容：confirmRequired:true 当作 medium */
    const danger = { method: 'demo_x', confirmRequired: true };
    assert(riskLevelOf(danger) === 'medium', `confirmRequired:true 应映射为 medium，实际 ${riskLevelOf(danger)}`);
    assert(typeof confirmGate(danger, {}) === 'string', '没交确认标记必须给出错误串');
    assert(/确认/.test(confirmGate(danger, { confirm: false })), '错误串要说明是确认问题');
    assert(confirmGate(danger, { confirm: true }) === null, '布尔 true 应放行');
    assert(confirmGate(danger, { confirm: 'true' }) !== null, '字符串 "true" 不算确认');
    // 反向：没声明就一律不拦——否则这条判据是在把所有调用方挡在门外（空转的红）
    assert(confirmGate({ method: 'insight_delete_dataset' }, {}) === null, '未声明 confirmRequired 的能力不该被拦');
    assert(confirmGate({ method: 'insight_delete_dataset', confirmRequired: false }, {}) === null, '声明 false 等于不声明');
    /* 三级风险：riskLevel 优先 */
    assert(riskLevelOf({ method: 'x', riskLevel: 'high' }) === 'high', 'riskLevel=high 应直接认');
    assert(riskLevelOf({ method: 'x', riskLevel: 'low', confirmRequired: true }) === 'low', 'riskLevel 优先于 confirmRequired');
    assert(confirmGate({ method: 'x', riskLevel: 'low' }, {}) === null, 'low 风险不拦');
    /* 高危操作：confirm + confirmId 两道 */
    const highAbility = { method: 'demo_delete', riskLevel: 'high', idKey: 'targetId', inputSchema: { properties: { targetId: { type: 'string' } } } };
    assert(typeof confirmGate(highAbility, { confirm: true }) === 'string', '高危：只给 confirm 不给 confirmId 必须拦');
    assert(typeof confirmGate(highAbility, { confirm: true, confirmId: 'wrong' }) === 'string', '高危：confirmId 不匹配必须拦');
    assert(confirmGate(highAbility, { confirm: true, targetId: 'ds_abc', confirmId: 'ds_abc' }) === null, '高危：confirmId 匹配资源编号应放行');
    // 真实能力两层都在：运行时闸门按声明拦 + 能力自己再拦一遍（换传输通道时仍成立）
    // D5-T-197：insight_delete_dataset 升级为 high，必须同时传 confirm 和 confirmId
    const own = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: 'ds_000000000000', confirm: false, confirmId: 'ds_000000000000' } });
    assert(own.ok === false && /危险操作|riskLevel/.test(own.error), `运行时闸门应先到（错误里点名风险等级），实际 ${JSON.stringify(own)}`);
    const ownHigh = await post('/exec', { method: 'insight_delete_dataset', params: { datasetId: 'ds_000000000000', confirm: true, confirmId: 'ds_000000000000' } });
    // confirmId 对了但数据集不存在——闸门应放行到 exec 内部，报"不存在"而不是"确认问题"
    assert(ownHigh.ok === false && /不存在/.test(ownHigh.error), `高危闸门放行后应走到 exec 内部检查（不存在），实际 ${JSON.stringify(ownHigh)}`);
  }],

  /* 描述里「返回 {…}」的顶层键是**对外承诺**（M3-C-015：能力描述就是产品表面）。
   * 调用方照描述取键，承诺了却没给的键等于运行期才炸的空指针 —— 所以每条产品能力
   * 都真调一次，把声明的顶层键逐个对到真实返回上（解析口径见 stepx/lib/desc-shape.js）。
   * 用的数据集是异常扫描那份月度样例：月份带年份、每月 24 行，能让走势/异常/交叉三条全跑通。
   */
  ['承诺↔实现：每条产品能力声明的返回顶层键，真实 exec 必须全部给到', async () => {
    const IMP_CSV = ANOMALY_CSV.join('\n');
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: IMP_CSV, name: '承诺核对样例' } });
    assert(imp.ok === true, JSON.stringify(imp));
    const ds = imp.result.datasetId;

    /* 删除类能力的承诺核对**不能拿 ds 去删**：这条循环里后面还有能力要用同一份数据集，
     * 删掉了就成了"核对被自己的副作用打断"。所以单独准备一份牺牲品，只给它删。 */
    const sacrifice = await post('/exec', { method: 'insight_import_table', params: { csv: SAMPLE_CSV, name: '承诺核对待删' } });
    assert(sacrifice.ok === true, JSON.stringify(sacrifice));
    const sacrificeId = sacrifice.result.datasetId;

    /* 每条能力一组能跑通的参数；只写必填项 + 必要的列名，其余走缺省 ——
     * 缺省路径同样是承诺的一部分（返回形状不该随参数变）。 */
    const PLAN = {
      insight_import_table: () => ({ csv: SAMPLE_CSV, name: '承诺核对小表' }),
      insight_get_column_profile: (id) => ({ datasetId: id }),
      insight_summarize_dataset: (id) => ({ datasetId: id }),
      insight_get_group_aggregate: (id) => ({ datasetId: id, dimension: '区域', metric: '销售额' }),
      insight_get_cross_tab: (id) => ({ datasetId: id, dimension: '区域', metric: '销售额', secondDimension: '月份' }),
      insight_get_group_trend: (id) => ({ datasetId: id, dimension: '区域', metric: '销售额', dateColumn: '月份' }),
      insight_scan_anomalies: (id) => ({ datasetId: id, dimension: '区域' }),
      insight_filter_rows: (id) => ({ datasetId: id, filters: [{ column: '区域', op: 'eq', value: '华东' }] }),
      insight_list_rows: (id) => ({ datasetId: id, limit: 2 }),
      insight_export_table: (id) => ({ datasetId: id }),
      // 多格式导入 / 导出（批 F）：文件走仓库内的小夹具，导出落进 tmp-store 隔离的 outbox。
      // I-4（2026-12-29）：import_file 只接受 cwd/inbox/ 下的文件；夹具在跑前拷进 inbox，收场清理。
      insight_import_file: () => ({ path: 'inbox/commit-check.csv' }),
      insight_export_file: () => ({ format: 'md', markdown: '# 承诺核对\n\n正文一行。', title: '承诺核对' }),
      insight_list_datasets: () => ({}),
      insight_delete_dataset: () => ({ datasetId: sacrificeId, confirm: true, confirmId: sacrificeId }),
    };

    const list = await post('/search', {});
    const products = list.results.filter((a) => /^insight_/.test(a.method));
    assert(products.length >= 12, `检索到的产品能力只有 ${products.length} 条（宿主能力面 12 条，少一条就是某条能力没被发现）`);

    // 覆盖性：产品能力集合必须与核对表一致 —— 新加一条能力却没进核对表，这里就红
    const unplanned = products.map((a) => a.method).filter((m) => !PLAN[m]);
    assert(unplanned.length === 0, `这些产品能力没被返回键核对覆盖：${unplanned.join('、')}`);

    const broken = [];
    const checked = [];
    for (const a of products) {
      const r = await post('/exec', { method: a.method, params: PLAN[a.method](ds) });
      assert(r.ok === true, `${a.method} 调用失败，无法核对承诺：${r.error}`);
      const declared = declaredReturnKeys(a.description);
      assert(
        declared && declared.required.length > 0,
        `${a.method}：描述里解析不出「返回 {…}」的顶层键承诺（缺承诺 = 判据空转）`,
      );
      const miss = declared.required.filter((k) => !(k in r.result));
      if (miss.length) {
        broken.push(
          `${a.method} 承诺 ${miss.join('、')} 但真实返回没有（实际键：${Object.keys(r.result).join(', ')}）`,
        );
      }
      checked.push(a.method);
    }
    assert(checked.length === products.length, '覆盖数与产品能力数不一致');
    assert(broken.length === 0, broken.join('；'));
  }],
  ['判据自证：实现少给一个键、或描述多承诺一个键，核对都必须变红', async () => {
    const imp = await post('/exec', { method: 'insight_import_table', params: { csv: MIX_CSV.join('\n'), name: '判据自证' } });
    assert(imp.ok === true, JSON.stringify(imp));
    const real = imp.result;
    const desc = (await post('/search', {})).results.find((a) => a.method === 'insight_import_table').description;

    // 基线：真实返回原样喂进去必须一个都不报（否则下一条的"红"可能是误报）
    assert(missingDeclaredKeys(desc, real).length === 0, `原样喂真实返回却报缺失：${JSON.stringify(missingDeclaredKeys(desc, real))}`);

    // 方向一 · 实现丢键：描述仍承诺 rows，返回里删掉它 → 必须报 rows
    const lean = {};
    for (const k of Object.keys(real)) if (k !== 'rows') lean[k] = real[k];
    assert(missingDeclaredKeys(desc, lean).includes('rows'), '实现少给 rows，判据没报出来');

    // 方向二 · 描述超卖：承诺一个真实返回里不存在的键 → 必须只报它
    const phantom = ['zz', 'Not', 'Real'].join('');
    const bloated = desc.replace('返回 {', `返回 {${phantom}, `);
    assert(bloated !== desc, '描述里没有「返回 {」锚点，无法构造超卖反证');
    const over = missingDeclaredKeys(bloated, real);
    assert(over.length === 1 && over[0] === phantom, JSON.stringify(over));
  }],
];

(async () => {
  const inboxDir = path.join(process.cwd(), 'inbox')
  const inboxFixture = path.join(inboxDir, 'commit-check.csv')
  const sourceFixture = path.join(__dirname, 'fixtures', 'commit-check.csv')
  fs.mkdirSync(inboxDir, { recursive: true })
  fs.copyFileSync(sourceFixture, inboxFixture)
  await ensureServer();
  let fail = 0;
  for (const [name, fn] of checks) {
    try {
      await fn();
      console.log(`  [通过] ${name}`);
    } catch (e) {
      fail++;
      console.log(`  [失败] ${name}`);
      console.log(`         ${e.message}`);
    }
  }
  if (spawned) spawned.kill();
  try { fs.unlinkSync(inboxFixture) } catch { /* 已清理 */ }
  try { if (fs.readdirSync(inboxDir).length === 0) fs.rmdirSync(inboxDir) } catch { /* 非空或已不存在 */ }
  console.log('');
  console.log(`结果：${checks.length - fail}/${checks.length} 通过`);
  if (!fail) {
    console.log('剩余条目属 §8.2 模拟器 / §8.3 真机阶段，需人工验证：');
    console.log('  - 权限缺失时的报错文案是否可读');
    console.log('  - 电脑离线时相关能力的降级返回');
  }
  process.exit(fail ? 1 : 0);
})();
