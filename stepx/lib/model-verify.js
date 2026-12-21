/* =============================================================================
 * stepx/lib/model-verify.js —— 模型接入自证：列目录 → 至多 3 个候选 → 逐个试调用 → 逐候选报因
 * （批 M-6 · D7-T-MIKA-4）
 *
 * 为什么要这一层：通道开没开、Key 齐不齐，`/health.modelBackend` 早就答得出；但**"这枚模型
 * 到底能不能用"答不出**。今天的形状是——用户把地址或模型名写错，要等到某次分析跑到那一步
 * 才失败，而那时报告已经等了四十秒，错误还被包成「已回落：真模型凭据缺失」。`real-model.js`
 * 的 `probe()`（`GET /models`）批 E-1 就写好了，可除了测试**没有任何调用点**：又一处
 * 「算了没人读」（**D5-T-210**）。这一层把 probe 接进一条有结论的动线，并补上它没有的那半件
 * 事——列完目录还要**真打一次**才知道能不能用。
 *
 * 四条口径，每条都被判据钉着：
 *   1) **三态，不许并档**。`passed` / `failed` / `unverified` 是三件事：
 *      「没通」是结论，「没能验」是这次自证自己的状态（通道没开、没给 transport、
 *      服务商压根不支持试调用），「通了」才是通过。把"没验"写进 `failed`，用户会去查
 *      一个不存在的服务商故障；把"没验"写进 `passed`，就是拿缺证据冒充绿（**C-040** 三态）。
 *   2) **「列不出目录」不等于「没有模型」**。服务商没有 `/models` 端点是它的**能力面**
 *      （`source:'none'`），不是我们的接线错；这时候候选只能来自三档配置，而这句话必须
 *      跟着结果交出去，否则下一屏的"只试了 1 个"会被读成"只有 1 个可用"。
 *   3) **上限 3 写死在代码里**（`MAX_CANDIDATES`），不是可调参数。自证是"开跑前问一句"，
 *      不是模型普查：真打十次既慢又花钱，还会让"试一下"这件事再也点不动。
 *      超出的候选如实进 `skipped`，不悄悄少试。
 *   4) **不携带用户数据，也不带凭据**。试调用正文是一个固定词；每条原因出模块前过
 *      `redactCredential()`（**唯一那份**，不自己再写一遍正则），Key 值、`Bearer …`、
 *      `sk-…` 形态都出不来。
 *
 * 零依赖、零 I/O、不碰网络：打谁的这两件事由注入的 `transport` 决定（`listModels` /
 * `callOnce`），模块本身不知道 URL、不知道 Key，因此能在门禁里用假服务商逐格跑真逻辑，
 * 也能在 JVM 侧被同一个场景问一遍。
 * ========================================================================== */
'use strict';

const { redactCredential } = require('./real-model');
const { roleStatuses } = require('./model-roles');

/** 一轮自证最多试几个候选——写死在这里，调用方与界面都改不动（与知识包上限同一条思路）。 */
const MAX_CANDIDATES = 3;
/** 最小试调用正文：一个词。不带任何用户数据、不带表头、不带正文片段。 */
const PING_PROMPT = 'ping';
/** 从目录补进来的候选没有"档"，用这个标签，界面上不许显示成某个角色。 */
const LIST_LABEL = '目录';
const OUTCOMES = ['passed', 'failed', 'unverified'];

function text(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

/** 原因出模块前唯一的洗法：复用 real-model 那份（那里已经管"我们自己的 Key + 两种 Key 形状"）。 */
function safeReason(value) {
  const raw = text(value).slice(0, 220);
  return raw ? redactCredential(raw, '') : '';
}

/**
 * 目录返回的归一：transport 可能给 `{source, models}`、只给 `{models}`、给 null、
 * 或者干脆抛。抛出来的是"没列成"，不是"没有模型"——这一格必须分得开。
 */
function normalizeList(listed, error) {
  if (error) {
    return { source: 'failed', models: [], reason: safeReason(error.message || error) || '列目录时抛错（原因未给出）' };
  }
  if (!listed || typeof listed !== 'object') {
    return { source: 'failed', models: [], reason: '列目录没有返回（transport 没给结果）' };
  }
  /* `models` 是不是数组先定下来：`[]` 是"列出来 0 个"（服务商真给了空目录），
   * 而不是数组才是"根本没给清单"——这两件事差一句话，混起来就把形状错读成空目录。 */
  const given = Array.isArray(listed.models) ? listed.models.map((m) => text(m)).filter(Boolean) : null;
  let source = ['live', 'none', 'failed'].includes(listed.source) ? listed.source : (given ? 'live' : 'failed');
  if (source === 'live' && !given) source = 'failed';
  const reason = source === 'none'
    ? (safeReason(listed.message) || '该服务商不提供模型清单端点（连通已证，目录不可列）')
    : (source === 'failed'
      ? (safeReason(listed.message) || (given ? '模型清单没列出来' : '服务商答了目录却没给出可数的清单（形状不合不叫"列出了 0 个模型"）'))
      : '');
  return { source, models: source === 'live' ? given : [], reason };
}

/**
 * 选候选：三档已解析出的模型优先（按 主 → 看图 → 轻量 的顺序），不足上限时按目录顺序补。
 * 纯函数，门禁直接拿形状问它。
 */
function pickCandidates(statuses, listedModels) {
  const out = [];
  const seen = new Set();
  for (const status of statuses || []) {
    const model = text(status && status.effective);
    if (!model || seen.has(model)) continue;
    seen.add(model);
    out.push({
      model,
      role: status.role,
      source: status.source,
      hasConsumer: status.hasConsumer === true,
      pending: status.pending || '',
    });
  }
  for (const model of listedModels || []) {
    if (out.length >= MAX_CANDIDATES) break;
    const name = text(model);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ model: name, role: LIST_LABEL, source: 'list', hasConsumer: false, pending: '' });
  }
  return out.slice(0, MAX_CANDIDATES);
}

/**
 * 没进候选的档要说清为什么（**不许静默少一档**）。
 * 两种"没进"是不同的处置：这一档压根没配／这一档配了但目录与档名撞在一起被去重。
 */
function skippedRoles(statuses, candidates) {
  const tried = new Set((candidates || []).map((c) => c.model));
  const out = [];
  for (const status of statuses || []) {
    if (status.effective && tried.has(status.effective)) continue;
    if (!status.effective) {
      const why = status.written
        ? `这一档没有配置模型名（写了但值是空白，按"没配"处理）`
        : '这一档没有配置模型名';
      out.push({
        role: status.role,
        reason: status.hasConsumer ? `${why}，也没有可回落的通道模型` : `${why}；而且这一档目前没有消费者（${status.pending}）`,
      });
      continue;
    }
    out.push({ role: status.role, reason: `与已试的候选同名，被去重（同一枚模型不试两次）` });
  }
  return out;
}

/**
 * 逐候选的判定：`passed` / `failed` / `unverified` 三态的唯一收口。
 * `unverified` 不是失败——它说的是"这一次自证没能力给结论"。
 */
function judgeCandidate(candidate, verdict) {
  const base = { ...candidate, ms: null, kind: '', reason: '' };
  if (!verdict || typeof verdict !== 'object') {
    return { ...base, outcome: 'unverified', reason: '试调用没有返回（transport 没给这一格的答案）' };
  }
  const ms = Number(verdict.ms);
  base.ms = Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  base.kind = text(verdict.kind);
  base.reason = safeReason(verdict.message);
  if (verdict.ok === true) return { ...base, outcome: 'passed' };
  if (verdict.ok === false) {
    /* 「没通」要有方向：没这个模型 / 鉴权没过 / 连不上 / 超时，四种处置完全不同。 */
    return { ...base, outcome: 'failed', reason: base.reason || `试调用没通（kind=${base.kind || '未归因'}）` };
  }
  return { ...base, outcome: 'unverified', reason: base.reason || '试调用的返回里没有可判定的结论（既不是通了也不是没通）' };
}

/**
 * 跑一轮自证。
 *
 * @param {object} options
 *   `env` 环境（决定三档解析）；`channelModel` 当前通道模型名（只有 主 会用它）；
 *   `transport` `{ listModels?: fn, callOnce?: fn(model, prompt) }`——**没有它就不打网络**，
 *   整轮如实报 `unverified`；`now` 计时函数（测试可注入）。
 * @returns {Promise<object>} `{at,listed,listedCount,candidates,skipped,summary,note}`
 */
async function verifyAccess(options = {}) {
  const now = typeof options.now === 'function' ? options.now : (() => Date.now());
  const transport = options.transport && typeof options.transport === 'object' ? options.transport : null;
  const statuses = roleStatuses(options.env, options.channelModel || '');

  let listed = {
    source: 'failed',
    models: [],
    reason: text(options.blockedNote) || '调用方没给 transport（引擎不自己决定用哪条通道打网络）',
  };
  if (transport && typeof transport.listModels === 'function') {
    try {
      listed = normalizeList(await transport.listModels(), null);
    } catch (e) {
      listed = normalizeList(null, e);
    }
  }

  const candidates = pickCandidates(statuses, listed.models);
  const results = [];
  for (const candidate of candidates) {
    if (!transport || typeof transport.callOnce !== 'function') {
      /* 这句话要说给"为什么这一档没结论"，不是留给实现者的：通道侧可以带一条更具体的
       * 解释（`callNote`），没有就用兜底那句。不许把"没试"混进"试了没过"。 */
      results.push({
        ...candidate,
        outcome: 'unverified',
        ms: null,
        kind: '',
        reason: (transport && text(transport.callNote))
          || '这一轮没有试调用的通道（transport 没给 callOnce）',
      });
      continue;
    }
    let verdict = null;
    let thrown = null;
    const startedAt = now();
    try {
      verdict = await transport.callOnce(candidate.model, PING_PROMPT);
    } catch (e) {
      thrown = e;
    }
    if (thrown) {
      results.push(judgeCandidate(candidate, {
        ok: false,
        kind: text(thrown && thrown.kind) || 'network',
        message: thrown && thrown.message ? thrown.message : String(thrown),
        ms: now() - startedAt,
      }));
      continue;
    }
    results.push(judgeCandidate(candidate, verdict));
  }

  const summary = {
    tried: results.length,
    passed: results.filter((r) => r.outcome === 'passed').length,
    failed: results.filter((r) => r.outcome === 'failed').length,
    unverified: results.filter((r) => r.outcome === 'unverified').length,
  };
  const note = buildNote(listed, summary, candidates.length);

  const run = {
    at: now(),
    listed: listed.source,
    listedReason: listed.reason,
    listedCount: listed.models.length,
    candidates: results,
    skipped: skippedRoles(statuses, candidates),
    maxCandidates: MAX_CANDIDATES,
    summary,
    note,
  };
  lastRun = verifySummaryOf(run);
  return run;
}

/** 一句话把"这一轮到底证明了什么"说清——界面上就念这句，不许界面自己推（C-016 同族）。 */
function buildNote(listed, summary, candidateCount) {
  if (summary.tried === 0) {
    return '没有可试的候选：三档都没配出模型名，目录也没列出来（"列不出目录"不等于"没有模型"）。这一轮什么也没证明。';
  }
  const head = `试了 ${summary.tried} 个候选：过 ${summary.passed} / 没过 ${summary.failed} / 没能验 ${summary.unverified}`;
  const tails = [];
  if (listed.source === 'none') tails.push('服务商不提供模型清单端点，候选只来自三档配置');
  if (listed.source === 'failed') tails.push('模型清单没列出来，这不等于服务商不可用');
  if (candidateCount >= MAX_CANDIDATES) tails.push(`候选按上限 ${MAX_CANDIDATES} 截断，没试完的不表示不可用`);
  if (summary.unverified > 0) tails.push('「没能验」是这一轮自证自己的状态，不是模型的错');
  return tails.length ? `${head}（${tails.join('；')}）` : head;
}

/**
 * `/health` 那一格：**只有计数与时刻，一个模型名与一条原因都不出**。
 * 没跑过就说 `null`——"没跑过自证"与"跑了但全没过"是两件事（**M3-C-079** 的 `null ≠ 0`）。
 */
function verifySummaryOf(run) {
  if (!run || !run.summary) return null;
  return {
    at: run.at,
    listed: run.listed,
    tried: run.summary.tried,
    passed: run.summary.passed,
    failed: run.summary.failed,
    unverified: run.summary.unverified,
    maxCandidates: run.maxCandidates,
  };
}

/* 内存里的一份"上次自证"：进程重启就回到"没跑过"。这是**刻意的**——自证是一个时刻的观测，
 * 落盘会变成"上周通了"今天还被念成"现在能用"。要留痕走审计行（host-audit），不在这里。 */
let lastRun = null;

function lastRunSummary() {
  return lastRun;
}

function resetLastRun() {
  lastRun = null;
}

module.exports = {
  MAX_CANDIDATES,
  PING_PROMPT,
  LIST_LABEL,
  OUTCOMES,
  verifyAccess,
  verifySummaryOf,
  lastRunSummary,
  resetLastRun,
  /* 纯件暴露给门禁：判据要能直接问"候选怎么选、原因怎么归三态"，不必经整轮。 */
  pickCandidates,
  skippedRoles,
  judgeCandidate,
  normalizeList,
};
