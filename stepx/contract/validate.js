/* =============================================================================
 * stepx/contract/validate.js
 *
 * 零依赖契约校验器（对应 README.md「宿主↔插件契约」）。
 *
 * 作用：
 *   1) 加载 abilities/*.js（不含 _ 前缀模板），逐项断言是否符合
 *      ability.schema.json 的关键规则 —— 证明「宿主侧能力声明」已满足预留接口；
 *   2) 校验 contract/ 下的 sample-plugin-manifest.*.json 是否符合
 *      plugin-manifest.schema.json —— 证明「插件注册接口」可被填充。
 *   3) 校验 host/manifests/*.json 的 ref 可解析性与 method 一致性；
 *   4) 录制件对账（D3-D-048）：用仓内的插件能力面快照把「样例清单 / 出厂真身清单」
 *      两份声明钉住 —— 这条不依赖插件仓路径，所以跨仓检查跳过时它仍然在跑。
 *
 * 设计约束：stepx 全栈「无第三方依赖」，因此这里手写最小断言，不引入 ajv。
 * 断言规则与同目录 *.schema.json 保持一一对应；若日后允许依赖，可换成 ajv 直接
 * 消费 schema 文件做完整校验。
 *
 * 用法：node contract/validate.js
 * 退出码：全部通过 0；存在契约违规 1。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ABILITIES_DIR = path.join(__dirname, '..', 'abilities');
const CONTRACT_DIR = __dirname;

/* agents 段的边界从 plugin-manifest.schema.json **现取**（D3-D-047），不在这里手抄数字。
 * 手抄等于同一事实两处权威：schema 把 maxSteps 上限从 40 收到 12，校验器还按旧窗口放行，
 * 就得到「契约说合法、注册时判非法」的分叉——本仓为这类分叉付过学费（M3-C-025 那一族）。
 * 校验器与宿主 registry.checkSchema 因此消费的是同一份边界，只是这里报错更早、更面向写清单的人。 */
const PLUGIN_SCHEMA = JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, 'plugin-manifest.schema.json'), 'utf8'));
const AGENT_ITEM_SCHEMA = ((PLUGIN_SCHEMA.properties || {}).agents || {}).items || {};
const AGENT_PROPS = (AGENT_ITEM_SCHEMA.properties || {});
function agentProp(key) {
  return AGENT_PROPS[key] || {};
}
function numBound(key, which, fallback) {
  const v = agentProp(key)[which];
  return typeof v === 'number' ? v : fallback;
}

const METHOD_RE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const EXEC_TYPES = ['LOCAL', 'REMOTE', 'CLOUD'];

let errors = 0;
function fail(where, msg) {
  errors += 1;
  console.log(`  ✗ [${where}] ${msg}`);
}
function ok(where, msg) {
  console.log(`  ✓ [${where}] ${msg}`);
}

/* ---- 能力声明校验（镜像 ability.schema.json）---- */
function validateAbility(a, file) {
  const tag = `${a && a.method ? a.method : '?'}(${file})`;
  if (!a || typeof a !== 'object' || Array.isArray(a)) {
    fail(tag, '能力必须是一个对象（非数组）');
    return;
  }
  if (typeof a.method !== 'string' || !a.method) fail(tag, 'method 缺失或非字符串');
  else if (!METHOD_RE.test(a.method)) fail(tag, `method "${a.method}" 不符合 <模块>_<动作>_<对象> 小写下划线规则`);

  if (typeof a.description !== 'string' || !a.description.trim()) fail(tag, 'description 缺失或非空字符串');

  if (!a.inputSchema || typeof a.inputSchema !== 'object') fail(tag, 'inputSchema 缺失或非对象');
  else {
    if (a.inputSchema.type !== 'object') fail(tag, 'inputSchema.type 必须为 "object"');
    if (!a.inputSchema.properties || typeof a.inputSchema.properties !== 'object') fail(tag, 'inputSchema.properties 必须存在且为对象');
    if (!Array.isArray(a.inputSchema.required)) fail(tag, 'inputSchema.required 必须为字符串数组');
  }

  if (typeof a.timeout !== 'number' || !(a.timeout > 0)) fail(tag, `timeout 必须为正数（秒），实际 ${a.timeout}`);

  if (a.execType !== undefined && (typeof a.execType !== 'string' || !EXEC_TYPES.includes(a.execType))) {
    fail(tag, `execType 若存在必须为 ${EXEC_TYPES.join(' / ')} 之一，实际 ${JSON.stringify(a.execType)}`);
  }

  if (a.confirmRequired !== undefined && typeof a.confirmRequired !== 'boolean') {
    fail(tag, 'confirmRequired 若存在必须为布尔');
  }

  /* 三级风险体系（D5-T-197）：riskLevel 优先于 confirmRequired */
  const RISK_LEVELS = ['low', 'medium', 'high'];
  if (a.riskLevel !== undefined) {
    if (typeof a.riskLevel !== 'string' || !RISK_LEVELS.includes(a.riskLevel)) {
      fail(tag, `riskLevel 若存在必须为 ${RISK_LEVELS.join(' / ')} 之一，实际 ${JSON.stringify(a.riskLevel)}`);
    }
  }
  if (a.idKey !== undefined && (typeof a.idKey !== 'string' || a.idKey.length === 0)) {
    fail(tag, 'idKey 若存在必须为非空字符串（指明 riskLevel=high 时哪个参数是资源标识）');
  }

  /* 有效风险等级：riskLevel 优先，否则 confirmRequired:true 当作 medium */
  const effectiveRisk = a.riskLevel || (a.confirmRequired === true ? 'medium' : 'low');

  if (effectiveRisk === 'medium' || effectiveRisk === 'high') {
    /* 声明"这是危险操作"却不交出确认入口 = 运行时闸门拦不住任何调用方（参数里没有 confirm，
     * 永远为假，能力变成永久不可用）。声明与入口必须同时存在，契约 §3 规则 5 才不是空话。 */
    const props = (a.inputSchema && a.inputSchema.properties) || {};
    if (!props.confirm) fail(tag, `${effectiveRisk === 'high' ? 'riskLevel=high' : 'confirmRequired:true'} 必须同时声明参数 confirm（调用方无从交出确认标记）`);
    else if (props.confirm.type !== 'boolean') fail(tag, `confirm 参数须为 boolean，实际 ${JSON.stringify(props.confirm.type)}`);
    const required = (a.inputSchema && a.inputSchema.required) || [];
    if (!required.includes('confirm')) fail(tag, 'confirm 应列为必填（缺省即拒绝，不该靠缺省放行）');
  }
  if (effectiveRisk === 'high') {
    const props = (a.inputSchema && a.inputSchema.properties) || {};
    if (!props.confirmId) fail(tag, 'riskLevel=high 必须同时声明参数 confirmId（调用方须写出资源编号才能执行）');
    else if (props.confirmId.type !== 'string') fail(tag, `confirmId 参数须为 string，实际 ${JSON.stringify(props.confirmId.type)}`);
    const required = (a.inputSchema && a.inputSchema.required) || [];
    if (!required.includes('confirmId')) fail(tag, 'riskLevel=high 的 confirmId 应列为必填（缺省即拒绝，高危操作不靠缺省放行）');
  }

  if (a.keywords !== undefined) {
    if (!Array.isArray(a.keywords) || a.keywords.length === 0) {
      fail(tag, 'keywords 若存在必须为非空字符串数组（发现词：调用方会用的自然语言词）');
    } else if (!a.keywords.every((k) => typeof k === 'string' && k.trim().length >= 2)) {
      fail(tag, `keywords 每项必须为长度 ≥2 的字符串，实际 ${JSON.stringify(a.keywords)}`);
    }
  }
}

/* ---- 插件清单校验（镜像 plugin-manifest.schema.json）---- */
function validateManifest(m, file) {
  const tag = `${m && m.pluginId ? m.pluginId : '?'}(${file})`;
  if (typeof m.pluginId !== 'string' || !METHOD_RE.test(m.pluginId)) fail(tag, 'pluginId 不符合 <模块>_<动作>_<对象> 规则');
  if (typeof m.name !== 'string' || !m.name.trim()) fail(tag, 'name 缺失或非空字符串');
  if (typeof m.version !== 'string' || !VERSION_RE.test(m.version)) fail(tag, `version 必须为 三段式（如 1.0.0），实际 ${JSON.stringify(m.version)}`);
  if (m.host !== 'DataInsight') fail(tag, `host 必须为 "DataInsight"，实际 ${JSON.stringify(m.host)}`);

  if (!m.transport || typeof m.transport !== 'object') fail(tag, 'transport 缺失或非对象');
  else {
    if (!['local', 'http', 'mcp'].includes(m.transport.type)) fail(tag, 'transport.type 必须为 local / http / mcp');
    if (m.transport.type === 'http' && typeof m.transport.baseUrl !== 'string') fail(tag, 'transport.type=http 时 baseUrl 必填');
    if (m.transport.type === 'mcp') {
      const mode = m.transport.mode === undefined ? 'http' : m.transport.mode;
      if (!['http', 'stdio'].includes(mode)) fail(tag, `transport.mode 必须为 http / stdio，实际 ${JSON.stringify(m.transport.mode)}`);
      if (mode === 'stdio') {
        const hasCommand = typeof m.transport.command === 'string' && m.transport.command.trim();
        const hasPluginManifest = typeof m.transport.pluginManifest === 'string' && m.transport.pluginManifest.trim();
        if (!hasCommand && !hasPluginManifest) fail(tag, 'transport.mode=stdio 时 command 或 pluginManifest 必填（二选一）：宿主拉起插件进程的方式');
        if (m.transport.args !== undefined && !(Array.isArray(m.transport.args) && m.transport.args.every((a) => typeof a === 'string'))) fail(tag, 'transport.args 若存在必须为字符串数组');
        if (m.transport.env !== undefined && !(m.transport.env && typeof m.transport.env === 'object' && !Array.isArray(m.transport.env))) fail(tag, 'transport.env 若存在必须为对象（键值均为字符串）');
      } else {
        if (typeof m.transport.baseUrl !== 'string') fail(tag, 'transport.type=mcp 且 mode=http 时 baseUrl 必填（MCP 端点基地址）');
        if (m.transport.tokenEnv !== undefined && typeof m.transport.tokenEnv !== 'string') fail(tag, 'transport.tokenEnv 若存在必须为字符串（环境变量名）');
      }
    }
  }

  if (!Array.isArray(m.abilities) || m.abilities.length < 1) fail(tag, 'abilities 必须为非空数组');
  else {
    for (const ab of m.abilities) {
      if (!ab || typeof ab.method !== 'string' || !METHOD_RE.test(ab.method)) {
        fail(tag, `abilities 项 method 不符合命名规则：${JSON.stringify(ab && ab.method)}`);
      }
      if (ab && ab.timeout !== undefined && !(typeof ab.timeout === 'number' && ab.timeout > 0)) {
        fail(tag, `abilities 项 timeout 若存在必须为正数（秒），实际 ${JSON.stringify(ab.timeout)}`);
      }
      if (ab && ab.requiresEnv !== undefined && !(Array.isArray(ab.requiresEnv) && ab.requiresEnv.every((n) => typeof n === 'string'))) {
        fail(tag, `abilities 项 requiresEnv 若存在必须为字符串数组，实际 ${JSON.stringify(ab.requiresEnv)}`);
      }
      /* 界面声明三件套（D3-D-036）：MCP 通道的 tools/list 带不出中文名/落位/发现词，
       * 只能由清单声明 ⇒ 声明了就得是合法值（写错一个枚举值，界面上这条能力就落错摊）。 */
      if (ab && ab.displayName !== undefined && !(typeof ab.displayName === 'string' && ab.displayName.trim())) {
        fail(tag, `abilities 项 displayName 若存在必须为非空字符串，实际 ${JSON.stringify(ab.displayName)}`);
      }
      if (ab && ab.surface !== undefined && !['catalog', 'builtin', 'agent'].includes(ab.surface)) {
        fail(tag, `abilities 项 surface 若存在必须为 catalog / builtin / agent，实际 ${JSON.stringify(ab.surface)}`);
      }
      if (ab && ab.keywords !== undefined && !(Array.isArray(ab.keywords) && ab.keywords.every((k) => typeof k === 'string' && k.trim()))) {
        fail(tag, `abilities 项 keywords 若存在必须为非空字符串数组，实际 ${JSON.stringify(ab.keywords)}`);
      }
      if (ab && ab.resultPolicy !== undefined) {
        const rp = ab.resultPolicy;
        const okShape = rp && typeof rp === 'object' && !Array.isArray(rp);
        if (!okShape) fail(tag, `abilities 项 resultPolicy 若存在必须为对象，实际 ${JSON.stringify(rp)}`);
        else {
          if (rp.maxChars !== undefined && !(typeof rp.maxChars === 'number' && rp.maxChars > 0)) fail(tag, `resultPolicy.maxChars 若存在必须为正数，实际 ${JSON.stringify(rp.maxChars)}`);
          if (rp.overflowHint !== undefined && typeof rp.overflowHint !== 'string') fail(tag, `resultPolicy.overflowHint 若存在必须为字符串，实际 ${JSON.stringify(rp.overflowHint)}`);
        }
      }
    }
  }

  /* 智能体档案的镜像校验（对照 plugin-manifest.schema.json 的 agents 段，D3-D-047）。
   * 这里是「对契约宽」的那一层：字段全部可选，但**写了就必须是对的**——外部插件的旧清单
   * 只写 id/name 也合法，而写错的 kind/枚举/边界值必须在闸门就红，不能等运行时以
   * 「未知智能体」的形式炸。本仓自己那四条档案的"必须显式声明 tools/systemPrompt"
   * 由 agent-check 判红，不在这里抬高对外门槛（那条不对称是 D-047 决策里的）。 */
  if (m.agents !== undefined) {
    if (!Array.isArray(m.agents)) fail(tag, 'agents 若非空必须为数组');
    else {
      for (let i = 0; i < m.agents.length; i++) {
        const ag = m.agents[i];
        const at = `agents[${i}]`;
        if (!ag || typeof ag !== 'object' || Array.isArray(ag)) {
          fail(tag, `${at} 必须是对象`);
          continue;
        }
        if (typeof ag.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(ag.id)) {
          fail(tag, `${at}.id 不符合 ^[a-z][a-z0-9_]*$，实际 ${JSON.stringify(ag.id)}`);
        }
        const KINDS = agentProp('kind').enum || [];
        if (ag.kind !== undefined && !KINDS.includes(ag.kind)) {
          fail(tag, `${at}.kind 必须为 ${KINDS.join(' / ')} 之一（枚举取自 schema），实际 ${JSON.stringify(ag.kind)}`);
        }
        if (ag.systemPrompt !== undefined && !(typeof ag.systemPrompt === 'string' && ag.systemPrompt.trim())) {
          fail(tag, `${at}.systemPrompt 若存在必须为非空字符串（角色与工作流不能是空话）`);
        }
        /* tools 与 focus 是同一条工具面的两种写法：写哪种都必须是"非空、不重复的字符串数组"。
         * 空的 tools 比不写更糟——它会被当成"这个智能体没有可调工具"的显式声明。
         * 下限与"不许重复"取自 schema（agentProp('tools')），不在这里另定一套。 */
        const LIST_MIN = numBound('tools', 'minItems', 1);
        const LIST_UNIQUE = agentProp('tools').uniqueItems === true;
        for (const key of ['tools', 'focus']) {
          if (ag[key] === undefined) continue;
          const list = ag[key];
          const okList =
            Array.isArray(list) &&
            list.length >= LIST_MIN &&
            list.every((x) => typeof x === 'string' && x.length > 0) &&
            (!LIST_UNIQUE || new Set(list).size === list.length);
          if (!okList) fail(tag, `${at}.${key} 若非空必须是${LIST_UNIQUE ? '不重复的' : ''}非空字符串数组且条目数 ≥ ${LIST_MIN}，实际 ${JSON.stringify(list)}`);
        }
        if (ag.model !== undefined && typeof ag.model !== 'string') {
          fail(tag, `${at}.model 若存在必须为字符串（模型偏好，不是实况），实际 ${JSON.stringify(ag.model)}`);
        }
        const TEMP_MIN = numBound('temperature', 'minimum', 0);
        const TEMP_MAX = numBound('temperature', 'maximum', 2);
        if (ag.temperature !== undefined && !(typeof ag.temperature === 'number' && ag.temperature >= TEMP_MIN && ag.temperature <= TEMP_MAX)) {
          fail(tag, `${at}.temperature 若在 ${TEMP_MIN}–${TEMP_MAX} 之外就不合法，实际 ${JSON.stringify(ag.temperature)}`);
        }
        const STEPS_MIN = numBound('maxSteps', 'minimum', 1);
        const STEPS_MAX = numBound('maxSteps', 'maximum', 1);
        if (ag.maxSteps !== undefined && !(Number.isInteger(ag.maxSteps) && ag.maxSteps >= STEPS_MIN && ag.maxSteps <= STEPS_MAX)) {
          fail(tag, `${at}.maxSteps 必须为 ${STEPS_MIN}–${STEPS_MAX} 的整数（上限=宿主硬上限，取自 schema），实际 ${JSON.stringify(ag.maxSteps)}`);
        }
      }
    }
  }
}

console.log('== STEPX Neo 宿主↔插件契约校验 ==');

/* 1) 能力声明（递归扫描 abilities/，含 examples/ 子目录；_ 前缀文件为模板/保留，跳过） */
console.log('\n[1] abilities/ 能力声明（对照 ability.schema.json）');
function collectAbilityFiles(dir, acc) {
  for (const f of fs.readdirSync(dir)) {
    if (f.startsWith('_')) continue;
    const full = path.join(dir, f);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      collectAbilityFiles(full, acc);
      continue;
    }
    if (f.endsWith('.js')) acc.push(full);
  }
}
const abilityFiles = [];
if (fs.existsSync(ABILITIES_DIR)) collectAbilityFiles(ABILITIES_DIR, abilityFiles);
const seenMethods = new Map();
for (const f of abilityFiles) {
  delete require.cache[require.resolve(f)];
  const mod = require(f);
  for (const a of Array.isArray(mod) ? mod : [mod]) {
    validateAbility(a, f);
    if (a && typeof a.method === 'string') {
      if (seenMethods.has(a.method)) fail(a.method, `能力名冲突：${f} 与 ${seenMethods.get(a.method)}`);
      else seenMethods.set(a.method, f);
    }
  }
}
ok('abilities', `共加载 ${abilityFiles.length} 个能力文件，唯一 method ${seenMethods.size} 个`);

/* 2) 插件清单样例 */
console.log('\n[2] contract/ 插件清单样例（对照 plugin-manifest.schema.json）');
const manifestFiles = fs.readdirSync(CONTRACT_DIR).filter((f) => f.startsWith('sample-plugin-manifest'));
if (manifestFiles.length === 0) fail('manifest', '未找到 sample-plugin-manifest.*.json 样例');
for (const f of manifestFiles) {
  const m = JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, f), 'utf-8'));
  validateManifest(m, f);
}

/* 3) 宿主侧插件注册清单（host/manifests/*.json）的 ref 可解析性 + method 一致性
 * 这是契约闸门的一部分：manifest 声明的每条 ability.ref 必须能在 abilities/ 找到真实实现文件，
 * 且其导出 method 须与 manifest 声明的 method 一致；否则生产态 / 开发期注册会在运行时失败
 * （registry.loadAbilityFile 会 require 抛错 / registerPlugin 会校验 method 对应）。在此提前拦截 ref 笔误。 */
console.log('\n[3] host/manifests/ 插件注册清单 ref 可解析性 + method 一致性');
const manifestsDir = path.join(__dirname, '..', 'host', 'manifests');
if (fs.existsSync(manifestsDir)) {
  let checked = 0;
  for (const mf of fs.readdirSync(manifestsDir).filter((f) => f.endsWith('.json'))) {
    const manifest = JSON.parse(fs.readFileSync(path.join(manifestsDir, mf), 'utf8'));
    if (!Array.isArray(manifest.abilities)) {
      fail(mf, 'abilities 必须为数组');
      continue;
    }
    for (const ab of manifest.abilities) {
      /* mcp 通道的能力实现在插件侧（由 tools/list 发现），清单里没有本地 ref；
       * local 通道必须有 ref —— 那才是「声明与实现一一对应」的落地形态。 */
      const isMcp = (manifest.transport || {}).type === 'mcp';
      if (!isMcp && (!ab || typeof ab.ref !== 'string')) {
        fail(mf, `abilities 项缺少 ref：${JSON.stringify(ab && ab.method)}`);
        continue;
      }
      if (!ab || typeof ab.ref !== 'string') continue;
      const refPath = path.join(ABILITIES_DIR, ab.ref);
      if (!fs.existsSync(refPath)) {
        fail(mf, `ability.ref 指向的文件不存在：${ab.ref}（manifest ${manifest.pluginId || '?'}）`);
        continue;
      }
      delete require.cache[require.resolve(refPath)];
      const mod = require(refPath);
      const exp = Array.isArray(mod) ? mod : [mod];
      if (!exp.some((a) => a && a.method === ab.method))
        fail(mf, `ability.ref 文件 ${ab.ref} 未导出声明的 method ${ab.method}（manifest ${manifest.pluginId || '?'}）`);
      checked++;
    }
  }
  ok('manifests', `已校验 host/manifests/*.json 共 ${checked} 条 ref 指向与 method 一致性`);
} else {
  ok('manifests', 'host/manifests/ 不存在，跳过');
}

/* 4) 录制件对账（仓内两条腿，D3-D-048）
 * 跨仓漂移检查（test/contract-drift.js）要插件仓路径才能跑，CI 里没有那个路径 ⇒ 那条腿
 * 常年跳过 —— 而"宿主声明的插件能力面 ↔ 宿主实际见过的插件能力面"就这么长期没人查。
 * 仓里躺着一份插件能力面的录制快照，拿它当基准就能把「样例清单 / 出厂真身清单」钉住，
 * 且不依赖任何外部路径，所以放进契约校验里常态执行。
 * 明标的限制：对照对象是**快照不是插件仓实况**——插件改了声明而快照未刷新时这里看不见，
 * 那一条仍归 contract-drift.js 的金标腿（需要 --plugin，CI 打印跳过）。 */
console.log('\n[4] 录制件对账（快照 ↔ 样例清单 ↔ 出厂真身清单）');
{
  const RD = require('./recorded-drift');
  const { drifts, notes, skipped } = RD.runRecordedDrift();
  for (const n of notes) console.log(`    · ${n}`);
  for (const d of drifts) fail('recorded-drift', d);
  if (skipped) {
    /* 设备 payload 不含 test/，快照不在场。这里**不打 ok**：打 ok 就是把"没跑"写成"跑过"。
     * 自证那 8 形状照跑（合成基准不依赖快照），所以"这条腿有没有牙"在任何环境都可验。 */
    const proof = RD.selfProof();
    const broken = proof.filter((c) => !c.pass);
    for (const b of broken) fail('recorded-drift', `判据自证失效：${b.name}（实际 ${b.detail}）`);
    console.log(`    · 本环境跳过对账（不计通过）；判据自证 ${proof.length} 种变异形状${broken.length === 0 ? '全部命中 ✓' : '有失效 ✗'}`);
  } else {
    const proof = RD.selfProof();
    const broken = proof.filter((c) => !c.pass);
    for (const b of broken) fail('recorded-drift', `判据自证失效：${b.name}（实际 ${b.detail}）`);
    if (drifts.length === 0 && broken.length === 0) {
      ok('recorded-drift', `仓内三份声明面自洽，${proof.length} 种变异形状全部命中（判据有牙，不是恒绿证书）`);
    }
  }
}

console.log(`\n== 结果：${errors === 0 ? '全部通过 ✓' : `${errors} 处契约违规 ✗`} ==`);
process.exit(errors === 0 ? 0 : 1);
