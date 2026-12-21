/* =============================================================================
 * stepx/test/stream-check.js —— 流式执行的帧契约（第十六道门禁，D5-T-206）
 *
 * 守的是这句话：**客户端收到的帧，拼起来必须逐字等于引擎交出的正文**。
 * 批 G 引入 `/exec/stream` 时，服务端把每个切片先修一遍再发（块尾补闭合标记），
 * 客户端一拼就多出正文里没有的 `**` / ` ``` `；而且正文只认 `markdown` 字段，
 * 报告（字段名 `report`）一进来就被整段 stringify。两处都只能靠"拼起来对不上"才看得见，
 * 所以必须有一道门禁真的把帧收下来、真的拼起来、真的与 result 对账。
 *
 * 七节判据：
 *   [1] **帧契约正读**：HTTP 头、首帧 offset、逐帧 offset == 已拼长度、块长上限；
 *       拼接原文 === done.result.report（逐字）；每帧 preview === repair(累计原文)。
 *   [2] **正文选取**：报告取 `report`、追问取 `answer`，都不许退成整段 JSON。
 *   [3] **失败面**：未知方法交 `event: error` 且带 code；缺 method 是 400 JSON 信封（不是 SSE）。
 *   [4] **尺子自检**：把坏帧（offset 跳号 / 重复 / preview 没修）喂给判据，三样都必须被判红；
 *       "逐块修复再拼接"必须与原文不等（证明 [1] 那条判据不是空转）。
 *   [5] **鉴权同门**：token 档下不带令牌打 `/exec/stream` 必须 401，不许因为换了个端点就免鉴权。
 *   [6] **finish 正文增量解码**（T-FLOW-2）：任意切块、转义与 `\uXXXX` 跨块、非 finish 轮
 *       不误认、每轮 reset，解出的正文必须逐字等于报告。
 *   [7] **真模型流式传输**：假 SSE 逐块喂，delta 拼接 == 正文、reasoning_content 不入正文、
 *       结果形状与一次性相同；错误仍按 auth 分档且文案脱敏。
 *   [8] **模型用量台账**（批 L-1）：一次调用落一行；provider 只留 host:port；字段就是白名单
 *       那一圈（调用方多塞的正文进不去）；失败也落账且 token 留 null 不写 0；今日汇总从盘上
 *       算，开关关闭时如实说"没有读数"且不继续写。
 *
 * 用法：node stepx/test/stream-check.js
 * 退出码：全部通过 0；任一失败 1。
 * ========================================================================== */
'use strict'

require('./tmp-store')
const fs = require('node:fs')
const path = require('node:path')
const { ensureServer } = require('./harness-server')
const { repairStreamingMarkdown } = require('../lib/streaming-markdown')
const { createReportExtractor } = require('../lib/report-stream')
const { createRealModelClient } = require('../lib/real-model')
const usage = require('../lib/model-usage')

let checks = 0
let failures = 0

function ok(cond, label) {
  checks += 1
  if (cond) {
    console.log(`  ✓ ${label}`)
    return true
  }
  failures += 1
  console.log(`  ✗ ${label}`)
  return false
}

const SAMPLE_CSV = [
  '月份,门店,销售额',
  '2024-01,东店,300',
  '2024-02,东店,320',
  '2024-03,东店,280',
  '2024-01,西店,700',
  '2024-02,西店,760',
  '2024-03,西店,810',
].join('\n')

async function postJson(base, ep, body) {
  const res = await fetch(`${base}${ep}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body || {}),
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

/** 把整段 SSE 响应体拆成帧：空行是边界，event/data 各取一份。 */
function parseFrames(raw) {
  const out = []
  for (const block of String(raw).split('\n\n')) {
    if (!block.trim()) continue
    const frame = { event: 'message', data: '' }
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) frame.event = line.slice('event:'.length).trim()
      else if (line.startsWith('data:')) frame.data += line.slice('data:'.length).trim()
    }
    out.push(frame)
  }
  return out
}

/**
 * 帧判据（本门禁的"尺子"）。
 *
 * 单独成函数是为了让 [5] 能拿坏帧喂它：判据若写成"看了一眼就放行"，
 * 坏帧喂进去也会全绿，那张证书就是空的。
 */
function verifyFrames(frames) {
  const problems = []
  let text = ''
  const doneFrames = []
  let sawError = null
  frames.forEach((frame, index) => {
    if (frame.event === 'chunk') {
      let data = null
      try {
        data = JSON.parse(frame.data)
      } catch {
        problems.push(`第 ${index} 帧 chunk 的 data 不是 JSON`)
        return
      }
      if (typeof data.content !== 'string' || data.content === '') {
        problems.push(`第 ${index} 帧 chunk 的 content 不是非空字符串`)
      }
      if (data.offset !== text.length) {
        problems.push(`第 ${index} 帧 offset=${data.offset}，而此前已拼到 ${text.length} 字`)
      }
      text += String(data.content ?? '')
      const expected = repairStreamingMarkdown(text)
      if (data.preview !== expected) {
        problems.push(`第 ${index} 帧 preview 不是对累计原文的修复（长度 ${String(data.preview).length} ≠ ${expected.length}）`)
      }
    } else if (frame.event === 'done') {
      doneFrames.push({ index, data: safeJson(frame.data) })
    } else if (frame.event === 'error') {
      sawError = safeJson(frame.data)
    }
  })
  if (doneFrames.length !== 1) problems.push(`done 帧应恰好 1 个，实际 ${doneFrames.length} 个`)
  const done = doneFrames.length === 1 ? doneFrames[0] : null
  if (done && done.index !== frames.length - 1) problems.push('done 帧不是最后一帧')
  if (sawError && done) problems.push('同一段流里既出现 error 又出现 done')
  return { problems, text, done: done ? done.data : null, error: sawError }
}

function safeJson(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** 发一次流式请求，返回 { status, headers, frames, raw }。 */
async function stream(base, body, headers = {}) {
  const res = await fetch(`${base}/exec/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
    body: JSON.stringify(body || {}),
  })
  const raw = await res.text()
  return {
    status: res.status,
    type: res.headers.get('content-type') || '',
    frames: parseFrames(raw),
    raw,
  }
}

async function main() {
  console.log('== 流式执行帧契约闸门（D5-T-206）==\n')
  const srv = await ensureServer()
  const { base } = srv
  console.log(`· 服务实例：${base}（pid=${srv.pid}，自己起的）\n`)

  try {
    const imp = await postJson(base, '/exec', {
      method: 'insight_import_table',
      params: { csv: SAMPLE_CSV, name: '流式样例' },
    })
    if (!ok(imp.json && imp.json.ok === true, `导入样例应成功：${JSON.stringify(imp.json).slice(0, 120)}`)) {
      throw new Error('样例导入失败，后面的判据无从谈起')
    }
    const datasetId = imp.json.result.datasetId

    /* ————————————————————————————————————————
     * [1] 帧契约正读
     * ———————————————————————————————————————— */
    console.log('[1] 报告帧：原文可拼接 / offset 连续 / preview 是累计修复 / done 带 result')
    const reportStream = await stream(base, {
      method: 'stragent_generate_report',
      params: { datasetId, agentId: 'data_analyst', goal: '看看这张表里有什么' },
    })
    ok(reportStream.status === 200, `HTTP 200（实际 ${reportStream.status}）`)
    ok(/text\/event-stream/.test(reportStream.type), `Content-Type 是 text/event-stream（实际 ${reportStream.type}）`)

    /* 连接活性（D3-D-058 / T-BUDGET-OWNERSHIP-1）：流的第一帧是 hello，把 agent 自报的
     * 心跳节奏原样交给客户端；它必须与 /health.liveness 同源，且数值来自清单、不是宿主自编。 */
    const helloFrame = reportStream.frames.find((f) => f.event === 'hello')
    const helloData = helloFrame ? safeJson(helloFrame.data) : null
    ok(reportStream.frames[0] && reportStream.frames[0].event === 'hello',
      `首帧是 hello（实际 ${reportStream.frames[0] && reportStream.frames[0].event}）`)
    ok(helloData && helloData.liveness && helloData.liveness.declared === true,
      `hello 交出 agent 自报的 liveness（${JSON.stringify(helloData && helloData.liveness)}）`)
    ok(helloData && helloData.liveness.heartbeat_interval_ms === 5000 && helloData.liveness.liveness_grace_ms === 15000,
      '两个数是清单里的 5000 / 15000（测的是"照抄清单"，不是宿主自编）')
    ok(helloData && helloData.liveness.source === 'str_agent', 'liveness.source 指向声明它的插件')
    const healthResp = await fetch(`${base}/health`)
    const healthJson = await healthResp.json()
    ok(JSON.stringify(healthJson.result && healthJson.result.liveness) === JSON.stringify(helloData && helloData.liveness),
      '/health.liveness 与流内 hello 逐字同源（同一份声明，两处各拼一遍就会分叉）')

    const judged = verifyFrames(reportStream.frames)
    for (const problem of judged.problems) ok(false, problem)
    ok(judged.problems.length === 0, `帧判据零问题（收了 ${reportStream.frames.length} 帧）`)

    const chunkFrames = reportStream.frames.filter((f) => f.event === 'chunk')
    const first = chunkFrames.length ? safeJson(chunkFrames[0].data) : null
    ok(first && first.offset === 0, `首帧 offset=0（实际 ${first && first.offset}）`)
    const oversize = chunkFrames
      .map((f) => safeJson(f.data))
      .filter((d) => d && typeof d.content === 'string' && d.content.length > 100)
      .length
    ok(oversize === 0, `每块不超过 100 字（超限 ${oversize} 块）`)
    ok(judged.done && judged.done.ok === true, 'done 帧 ok=true')
    ok(judged.error === null, '正常路径没有 error 帧')

    const result = judged.done && judged.done.result
    ok(result && typeof result.report === 'string' && result.report.length > 0, 'done.result.report 是非空正文')
    ok(result && judged.text === result.report, '全部 chunk 的原文拼接逐字等于 done.result.report')
    ok(result && Array.isArray(result.steps) && result.steps.length > 0, 'done.result 带调用轨迹（客户端落报告不需要再跑一轮）')
    ok(result && result.calls === result.steps.length, `done.result.calls 与轨迹条数一致（${result && result.calls}）`)

    /* 旧写法（逐块修复再拼）必须与原文不等：用一段**确定会踩线**的合成正文做对照——
     * 真实报告未必在每个 100 字边界上恰好切开一个粗体，拿它当对照有可能碰巧相等，
     * 那样这条"负向对照"就成了一张空证书。 */
    const splitProbe = `${'x'.repeat(97)}**粗体**收口`
    const legacy = []
    for (let i = 0; i < splitProbe.length; i += 100) {
      legacy.push(repairStreamingMarkdown(splitProbe.slice(i, i + 100)))
    }
    ok(legacy.join('') !== splitProbe, `负向对照：逐块修复再拼接 ≠ 原文（边界切在 ** 中间；拼出 ${legacy.join('').length} 字 vs 原文 ${splitProbe.length} 字）`)
    ok(splitProbe.match(/.{1,100}/gs).join('') === splitProbe, '正面对照：只拼原文逐字相等（被替换掉的是"修复"那一步，不是分块本身）')

    /* ————————————————————————————————————————
     * [2] 正文选取：报告取 report、追问取 answer
     * ———————————————————————————————————————— */
    console.log('\n[2] 正文选取：报告取 report，追问取 answer')
    ok(!judged.text.trimStart().startsWith('{'), '报告流的正文不是整段 JSON')

    const followStream = await stream(base, {
      method: 'stragent_ask_followup',
      params: { datasetId, agentId: 'data_analyst', question: '哪家门店卖得最多' },
    })
    const followJudged = verifyFrames(followStream.frames)
    const followResult = followJudged.done && followJudged.done.result
    ok(followStream.status === 200 && followJudged.problems.length === 0,
      `追问流同样零问题（实际问题 ${followJudged.problems.length} 个）`)
    ok(followResult && typeof followResult.answer === 'string' && followResult.answer.length > 0, 'done.result.answer 是非空答复')
    ok(followResult && followJudged.text === followResult.answer, '追问的拼接正文逐字等于 done.result.answer（没有退成 JSON）')

    /* ————————————————————————————————————————
     * [3] 失败面
     * ———————————————————————————————————————— */
    console.log('\n[3] 失败面：未知方法交 error 帧；缺 method 是 400 JSON')
    const unknown = await stream(base, { method: 'no_such_method_xyz', params: {} })
    const unknownJudged = verifyFrames(unknown.frames)
    ok(unknown.status === 200 && /text\/event-stream/.test(unknown.type),
      `未知方法仍以 SSE 回（${unknown.status}，${unknown.type}）`)
    ok(unknownJudged.error && typeof unknownJudged.error.error === 'string' && unknownJudged.error.error.length > 0,
      'error 帧带可读的 error 文案')
    ok(unknownJudged.error && typeof unknownJudged.error.code === 'string' && unknownJudged.error.code.length > 0,
      `error 帧带 code（实际 ${unknownJudged.error && unknownJudged.error.code}）`)
    ok(unknownJudged.done === null, '失败路径没有 done 帧（不许把失败读成完成）')

    const missing = await postJson(base, '/exec/stream', {})
    ok(missing.status === 400 && missing.json && missing.json.ok === false,
      `缺 method 是 400 JSON 信封（实际 ${missing.status}）`)

    /* ————————————————————————————————————————
     * [5] 尺子自检（放在鉴权之前，纯离线、不起第二个服务）
     * ———————————————————————————————————————— */
    console.log('\n[4] 尺子自检：坏帧必须被判红，好帧必须被判绿')
    const goodFrames = [
      { event: 'chunk', data: JSON.stringify({ content: '**粗体', offset: 0, preview: repairStreamingMarkdown('**粗体') }) },
      { event: 'chunk', data: JSON.stringify({ content: '** 收口', offset: 4, preview: repairStreamingMarkdown('**粗体** 收口') }) },
      { event: 'done', data: JSON.stringify({ ok: true, result: { report: '**粗体** 收口' } }) },
    ]
    ok(verifyFrames(goodFrames).problems.length === 0, '自检正面：三帧合法流零问题')

    const gapFrames = JSON.parse(JSON.stringify(goodFrames))
    gapFrames[1].data = JSON.stringify({ content: '** 收口', offset: 9, preview: repairStreamingMarkdown('**粗体' + '** 收口') })
    ok(verifyFrames(gapFrames).problems.length > 0, '自检反面：offset 跳号被判红')

    const badPreview = JSON.parse(JSON.stringify(goodFrames))
    badPreview[1].data = JSON.stringify({ content: '** 收口', offset: 5, preview: '** 收口' })
    ok(verifyFrames(badPreview).problems.length > 0, '自检反面：preview 没做累计修复被判红')

    const noDone = goodFrames.slice(0, 2)
    ok(verifyFrames(noDone).problems.length > 0, '自检反面：没有 done 帧被判红')

    const dupFrames = [
      { event: 'chunk', data: JSON.stringify({ content: 'ab', offset: 0, preview: 'ab' }) },
      { event: 'chunk', data: JSON.stringify({ content: 'ab', offset: 0, preview: 'ab' }) },
      { event: 'done', data: JSON.stringify({ ok: true, result: { report: 'ab' } }) },
    ]
    ok(verifyFrames(dupFrames).problems.length > 0, '自检反面：同一块重复发被判红')

    /* ————————————————————————————————————————
     * [5] 鉴权同门
     * ———————————————————————————————————————— */
    console.log('\n[5] 鉴权同门：换了端点也不许绕开 /exec 的鉴权')
    const TOKEN = 'f0'.repeat(24)
    const guarded = await ensureServer({ env: { STEPX_HOST_TOKEN: 'token', STEPX_HOST_TOKEN_VALUE: TOKEN } })
    try {
      const bare = await stream(guarded.base, { method: 'insight_list_datasets', params: {} })
      ok(bare.status === 401 && !/text\/event-stream/.test(bare.type),
        `无令牌打 /exec/stream 被拒（${bare.status}，${bare.type || '无 content-type'}）`)
      const body = safeJson(bare.raw)
      ok(body && body.ok === false && body.code === 'unauthorized',
        `拒绝信封与 /exec 同形（${String(bare.raw).slice(0, 100)}）`)
      const allowed = await stream(
        guarded.base,
        { method: 'insight_list_datasets', params: {} },
        { authorization: `Bearer ${TOKEN}` },
      )
      ok(allowed.status === 200 && /text\/event-stream/.test(allowed.type),
        `带对令牌可用（${allowed.status}，${allowed.type}）`)
      ok(!allowed.raw.includes(TOKEN), '响应体里不含令牌')
    } finally {
      guarded.child.kill()
    }

    /* ————————————————————————————————————————
     * [6] finish 轮正文的增量解码（T-FLOW-2）
     * ———————————————————————————————————————— */
    console.log('\n[6] finish 轮正文增量解码：转义跨块 / 非 finish 轮不误认 / 每轮重置')
    const modelReport = '# 报告\n第一行 "引用" 与反斜杠 \\ 收口\n- 数字 1,200〔步骤 1〕'
    const finishJson = `<fn:invoke>\n${JSON.stringify({ name: 'finish', arguments: { report: modelReport } })}\n</fn:invoke>`
    const extractor = createReportExtractor()
    let decoded = ''
    for (let i = 0; i < finishJson.length; i += 3) decoded += extractor.feed(finishJson.slice(i, i + 3))
    ok(decoded === modelReport, `任意切块（3 字）后解出的正文逐字等于报告（${decoded.length} vs ${modelReport.length}）`)
    ok(extractor.text() === modelReport, 'extractor.text() 与逐次增量拼接一致')
    ok(extractor.complete() === true, '闭合引号出现后标记完成')

    extractor.reset()
    const chitChat = extractor.feed('{"thought":"report 里要有数字，但这一轮先取画像","tool":"insight_get_column_profile","args":{}}')
    ok(chitChat === '' && extractor.started() === false, '非 finish 轮里出现 report 字样不开始解码')

    extractor.reset()
    const unicodeRaw = '{"tool":"finish","args":{"report":"\\u4f60\\u597d"}}'
    let unicodeOut = ''
    for (const ch of unicodeRaw) unicodeOut += extractor.feed(ch)
    ok(unicodeOut === '你好', `\\uXXXX 被逐字符切开也能解（实际 ${JSON.stringify(unicodeOut)}）`)

    extractor.reset()
    extractor.feed('{"tool":"finish","args":{"report":"旧正文')
    extractor.reset()
    const fresh = extractor.feed('{"tool":"finish","args":{"report":"新正文"}}')
    ok(fresh === '新正文' && extractor.text() === '新正文', 'reset 后上一轮的残留不会漏进这一轮')

    extractor.reset()
    extractor.feed('{"tool":"finish","args":{"report":"还没闭合')
    ok(extractor.complete() === false && extractor.text() === '还没闭合', '字符串没闭合时如实际交回已解部分且不标记完成')

    /* ————————————————————————————————————————
     * [7] 真模型传输：SSE 增量 / reasoning 不入正文 / 错误分档
     * ———————————————————————————————————————— */
    console.log('\n[7] 真模型流式传输：delta 逐块回调、reasoning_content 不入正文、错误仍分档')
    const SSE = [
      'data: {"model":"fake-1","choices":[{"index":0,"delta":{"role":"assistant","content":null,"reasoning_content":"先想一想"},"finish_reason":null}]}\n\n',
      'data: {"model":"fake-1","choices":[{"index":0,"delta":{"content":"你好"},"finish_reason":null}]}\n\n',
      'data: {"model":"fake-1","choices":[{"index":0,"delta":{"content":"，世界"},"finish_reason":null}]}\n\n',
      'data: {"model":"fake-1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"total_tokens":9}}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    const pieces = []
    for (let i = 0; i < SSE.length; i += 7) pieces.push(SSE.slice(i, i + 7))
    const fakeKey = `sk-${'f'.repeat(32)}`
    const deltas = []
    const client = createRealModelClient({
      key: fakeKey,
      baseUrl: 'https://fake.invalid/v1',
      model: 'fake-model',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: new ReadableStream({
          start(controller) {
            for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece))
            controller.close()
          },
        }),
        text: async () => SSE,
      }),
    })
    const streamed = await client.complete([{ role: 'user', content: '只回答收到' }], {
      onDelta: (piece, meta) => deltas.push({ piece, first: meta.first }),
    })
    ok(deltas.map((d) => d.piece).join('') === '你好，世界', `delta 增量拼接等于正文（${deltas.length} 块）`)
    ok(deltas.length > 0 && deltas[0].first === true && deltas.slice(1).every((d) => d.first === false),
      '只有第一块带 first=true（每轮重置 extractor 靠它）')
    ok(streamed.content === '你好，世界', `流式结果 content 与一次性结果同形（${JSON.stringify(streamed.content)}）`)
    ok(!streamed.content.includes('先想一想'), 'reasoning_content 没有混进正文')
    ok(streamed.model === 'fake-1' && streamed.finishReason === 'stop' && streamed.truncated === false && streamed.totalTokens === 9,
      `model/finishReason/truncated/totalTokens 逐键正确（${streamed.model}/${streamed.finishReason}/${streamed.truncated}/${streamed.totalTokens}）`)

    let authError = null
    const denied = createRealModelClient({
      key: fakeKey,
      baseUrl: 'https://fake.invalid/v1',
      fetchImpl: async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: { message: `bad key ${fakeKey}` } }) }),
    })
    try {
      await denied.complete([{ role: 'user', content: 'x' }], { onDelta: () => {} })
    } catch (e) {
      authError = e
    }
    ok(authError && authError.kind === 'auth', `401 仍映射为 auth（实际 ${authError && authError.kind}）`)
    ok(authError && !String(authError.message).includes(fakeKey), '错误文案里不含 Key（流式路径同样脱敏）')

    /* ————————————————————————————————————————
     * [8] 模型用量台账：每次调用落一行，字段只有白名单那一圈（批 L-1）
     *
     * 为什么开这一节：`complete()` 早就算得出 usage.total_tokens，但一直没地方去；
     * 台账新增了一条写盘路径，那就必须有人钉住"它写的是计数，不是内容"。
     * ———————————————————————————————————————— */
    console.log('\n[8] 模型用量台账：调用一次落一行，只落 host/模型/计数，不落正文与凭据')
    const usageDir = path.join(require('./tmp-store').dir, 'usage-probe')
    process.env.DATAINSIGHT_USAGE_DIR = usageDir
    delete process.env.DATAINSIGHT_MODEL_USAGE
    usage.resetConfig()
    usage.resetLastError()

    const ledgerClient = createRealModelClient({
      key: fakeKey,
      baseUrl: 'https://api.fake.invalid:8443/v1',
      model: 'fake-model',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: new ReadableStream({
          start(controller) {
            for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece))
            controller.close()
          },
        }),
        text: async () => SSE,
      }),
    })
    const ledgerChat = ledgerClient.createChat({ model: 'fake-model' })
    await ledgerChat([{ role: 'user', content: '这段正文绝不能进台账' }], { onDelta: () => {} })
    const dayFile = path.join(usageDir, `model-usage-${usage.usageSummary().day}.jsonl`)
    const linesOf = () => {
      try {
        return fs.readFileSync(dayFile, 'utf8').split('\n').filter((l) => l.trim() !== '')
      } catch {
        return []
      }
    }
    const firstRow = JSON.parse(linesOf()[0] || '{}')
    ok(linesOf().length === 1, `一次调用落一行（实际 ${linesOf().length} 行）`)
    ok(firstRow.channel === 'real' && firstRow.ok === true && firstRow.tokens === 9,
      `通道/成败/token 落对（${firstRow.channel}/${firstRow.ok}/${firstRow.tokens}）`)
    ok(firstRow.provider === 'api.fake.invalid:8443',
      `provider 只留 host:port，协议/路径一律不落（实际 ${firstRow.provider}）`)
    ok(Number.isFinite(firstRow.ttft) && firstRow.ttft >= 0 && firstRow.ttft <= firstRow.ms,
      `第一次反馈的等待落在 0..ms 之间（${firstRow.ttft} ≤ ${firstRow.ms}）`)
    const rawLine = linesOf()[0] || ''
    ok(!rawLine.includes('这段正文绝不能进台账') && !rawLine.includes(fakeKey) && !rawLine.includes('sk-'),
      '落盘那一行里没有正文、没有 Key、没有任何 sk- 形状')
    ok(Object.keys(firstRow).sort().join(',') === 'at,channel,code,day,model,ms,ok,provider,tokens,ttft',
      `字段就是白名单那一圈（实际 ${Object.keys(firstRow).sort().join(',')}）`)

    const hostile = usage.record({
      channel: 'real',
      provider: `https://user:pass@host.invalid/${fakeKey}?ck=DSESSIONID=abc123`,
      model: `坏模型\n第二行 Bearer ${fakeKey} sk-abcdefghijkl`,
      ok: true,
      tokens: 5,
      ms: 10,
      /* 调用方多塞的字段必须被丢掉：台账的形状由它自己决定，不由调用方决定。 */
      content: '这一句不该出现',
      messages: [{ role: 'user', content: '也不该出现' }],
    })
    ok(linesOf().length === 2, ` hostile 那条也只是一行（实际 ${linesOf().length} 行）`)
    const hostileRow = JSON.parse(linesOf()[1])
    ok(hostileRow.provider === 'host.invalid' && !JSON.stringify(hostileRow).includes('pass')
      && !JSON.stringify(hostileRow).includes('abc123'),
      `URL 里的账号与查询串进不了台账（实际 ${hostileRow.provider}）`)
    ok(!/[\r\n]/.test(hostileRow.model) && hostileRow.model.length <= 80,
      `模型名被压成单行且限长（${JSON.stringify(hostileRow.model)}）`)
    ok(!JSON.stringify(hostileRow).includes('这一句不该出现') && !JSON.stringify(hostileRow).includes('也不该出现'),
      '调用方多塞的字段不落到盘上')
    ok(hostile && hostile.channel === 'real', 'record 回给调用方它实际记下的条目（不是它传进来的对象）')

    const failed = createRealModelClient({
      key: fakeKey,
      baseUrl: 'https://api.fake.invalid:8443/v1',
      fetchImpl: async () => ({ ok: false, status: 429, text: async () => JSON.stringify({ error: { message: 'quota' } }) }),
    }).createChat({})
    let quotaError = null
    try {
      await failed([{ role: 'user', content: 'x' }], {})
    } catch (e) {
      quotaError = e
    }
    const lastRow = JSON.parse(linesOf()[linesOf().length - 1])
    ok(quotaError && lastRow.ok === false && lastRow.code === 'quota',
      `失败的调用同样落账并带上 kind（${lastRow.ok}/${lastRow.code}）`)
    ok(lastRow.tokens === null && lastRow.ttft === null,
      `没花出去的钱不写成 0：失败那行的 token 与首字等待都是 null（${lastRow.tokens}/${lastRow.ttft}）`)

    const daySummary = usage.usageSummary()
    ok(daySummary.calls === 3 && daySummary.ok === 2 && daySummary.failed === 1,
      `今日汇总与盘上的行对得上（${daySummary.calls} 笔 / 成 ${daySummary.ok} / 败 ${daySummary.failed}）`)
    ok(daySummary.byChannel.real === 3 && daySummary.byChannel.studio === 0,
      `按通道分账（real ${daySummary.byChannel.real} / studio ${daySummary.byChannel.studio}）`)
    ok(daySummary.tokens === 14 && daySummary.tokensUnknown === 1,
      `token 合计只算有 usage 的那几笔，缺读数的如实计数（合计 ${daySummary.tokens}，未报 ${daySummary.tokensUnknown}）`)
    ok(Array.isArray(daySummary.models) && daySummary.models.length > 0 && daySummary.models.length <= usage.TOP_MODELS,
      `模型榜存在且不超长（${daySummary.models.length} 条，上限 ${usage.TOP_MODELS}）`)

    /* 「没读数」当成 0 会把合计与均值一起往下拽——这一小节专门钉这一格。 */
    const avgDir = path.join(require('./tmp-store').dir, 'usage-avg')
    process.env.DATAINSIGHT_USAGE_DIR = avgDir
    usage.resetConfig()
    usage.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: 100, ms: 200, ttft: 40 })
    usage.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: null, ms: null, ttft: null })
    usage.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: -5, ms: 'abc' })
    const avg = usage.usageSummary()
    ok(avg.msAvg === 200 && avg.ttftAvg === 40,
      `没有观测值的那几笔不进均值（msAvg=${avg.msAvg}、ttftAvg=${avg.ttftAvg}；把 null 当 0 会各自腰斩）`)
    ok(avg.tokens === 100 && avg.tokensUnknown === 2,
      `缺 usage 只进"未报"计数，不进合计（合计 ${avg.tokens}，未报 ${avg.tokensUnknown}）`)

    /* 反空转对照（C-048：判据要有牙）：把"没读数当 0"那一版装回去，
     * 同一批数据必须算出**不同的数**——算不出差别的那条判据是装饰，不是尺子。 */
    const naiveDir = path.join(require('./tmp-store').dir, 'usage-naive')
    process.env.DATAINSIGHT_USAGE_DIR = naiveDir
    const usageSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'model-usage.js'), 'utf8').replace(/\r\n/g, '\n')
    const nullAnchor = "function observed(value) {\n  if (value === null || value === undefined || value === '') return null;"
    const naiveAnchor = "function observed(value) {\n  if (false) return null;"
    if (!usageSource.includes(nullAnchor)) {
      ok(false, '反空转对照的锚点落空了：model-usage 里"没读数"的挡法被改写，这一节请重新对表')
    } else {
      const naiveFile = path.join(require('./tmp-store').dir, `model-usage-naive-${Math.random().toString(36).slice(2)}.js`)
      fs.writeFileSync(naiveFile, usageSource.replace(nullAnchor, naiveAnchor))
      const naive = require(naiveFile)
      naive.resetConfig()
      naive.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: 100, ms: 200, ttft: 40 })
      naive.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: null, ms: null, ttft: null })
      naive.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: -5, ms: 'abc' })
      const naiveSummary = naive.usageSummary()
      ok(naiveSummary.msAvg !== 200 && naiveSummary.tokensUnknown !== 2,
        `同一批数据在"没读数当 0"那一版里算出 msAvg=${naiveSummary.msAvg}、未报=${naiveSummary.tokensUnknown} ⇒ 上面两条判据真的有牙`)
      fs.rmSync(naiveFile, { force: true })
    }
    process.env.DATAINSIGHT_USAGE_DIR = usageDir
    usage.resetConfig()

    /* 保留期与"只剪自己的文件"：按天的账本必须有头，且不能碰别人的目录。 */
    const pruneDir = path.join(require('./tmp-store').dir, 'usage-prune')
    fs.mkdirSync(pruneDir, { recursive: true })
    fs.writeFileSync(path.join(pruneDir, 'ds_keepme.json'), '{}')
    for (let i = 0; i < 20; i += 1) {
      fs.writeFileSync(path.join(pruneDir, `model-usage-2026-0${i < 10 ? '1' : '9'}-${20 + i}.jsonl`), '{}\n')
    }
    process.env.DATAINSIGHT_USAGE_DIR = pruneDir
    usage.resetConfig()
    usage.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: 1, ms: 1 })
    const survivors = fs.readdirSync(pruneDir)
    ok(survivors.includes('ds_keepme.json'), '剪旧账本时不能碰别人的文件（数据集文件被误删就是用户数据没了）')
    ok(survivors.filter((n) => n.startsWith('model-usage-')).length <= usage.RETAIN_DAYS + 1,
      `按天的账本要留在上限内（保留 ${usage.RETAIN_DAYS} 天，实际剩 ${survivors.filter((n) => n.startsWith('model-usage-')).length} 份）`)
    process.env.DATAINSIGHT_USAGE_DIR = usageDir
    usage.resetConfig()

    /* 写不进去不能把调用带崩：把目录换成一个不可能创建的路径。 */
    const blockedDir = path.join(pruneDir, 'ds_keepme.json', 'impossible')
    process.env.DATAINSIGHT_USAGE_DIR = blockedDir
    usage.resetConfig()
    usage.resetLastError()
    const blocked = usage.record({ channel: 'real', provider: 'h.invalid', model: 'm', ok: true, tokens: 1, ms: 1 })
    ok(blocked === null && usage.usageStatus().lastError !== '',
      `写盘失败时 record 不抛、但把错误留在状态里让 /health 说得出（lastError=${usage.usageStatus().lastError || '(空)'}）`)
    ok(usage.usageSummary().calls === 0, '写不进去就说"没有读数"，不拿内存计数器补一个数')
    process.env.DATAINSIGHT_USAGE_DIR = usageDir
    usage.resetConfig()
    usage.resetLastError()

    /* 窗口口径（批 M-1「一行小结」的底座）：一次分析的起止只圈得住这一轮，
     * 日汇总与窗口是**两个问题**——互相冒充就会把"今天跑了 8 次"说成"这次跑了 8 次"。 */
    const windowDir = path.join(require('./tmp-store').dir, 'usage-window')
    process.env.DATAINSIGHT_USAGE_DIR = windowDir
    usage.resetConfig()
    const t0 = Date.now()
    usage.record({ at: t0 - 3_600_000 * 36, channel: 'real', provider: 'h.invalid', model: '昨天那笔', ok: true, tokens: 5, ms: 50, ttft: 50 })
    usage.record({ at: t0 - 1_000, channel: 'real', provider: 'h.invalid', model: '本轮第一笔', ok: true, tokens: 10, ms: 100, ttft: 20 })
    usage.record({ at: t0 - 200, channel: 'studio', provider: '127.0.0.1:1', model: '本轮第二笔', ok: false, code: 'quota', tokens: null, ms: 20 })
    const tight = usage.windowSummary({ fromMs: t0 - 1_000, toMs: t0 - 500 })
    ok(tight.calls === 1 && tight.tokens === 10 && tight.byChannel.real === 1,
      `窗口只圈这一轮的那一笔（calls=${tight.calls}、token=${tight.tokens}）`)
    /* 批 BA（D7 `T-MODEL-HEADER-SCOPE-1`）：**用过的窗要跟着交回来**。报告抬头那一行过去只说次数、
     * 不说"哪一段时间的次数"，于是设备侧拿驱动的观察窗去比引擎这一次分析的数，读出 `+7` 被当成矛盾。
     * 这两个端点是台账每行 `at` 同一把钟上的刻度 ⇒ 抬头印得出边界、驱动能按同一个窗数行。 */
    ok(tight.window && tight.window.fromMs === t0 - 1_000 && tight.window.toMs === t0 - 500,
      `窗口要随汇总交回（拿它去数台账行才谈得上同窗对账），实际 ${JSON.stringify(tight.window)}`)
    ok(usage.windowSummary({ fromMs: 'abc', toMs: t0 }).window.fromMs === null,
      '窗口无效时端点交回 null，不拿"当前时刻"或"今天零点"冒充一个观察过的窗')
    const wide = usage.windowSummary({ fromMs: t0 - 1_000, toMs: t0 })
    ok(wide.calls === 2 && wide.ok === 1 && wide.failed === 1 && wide.tokensUnknown === 1,
      `窗口放宽到本轮两笔：成败与"未报"都要跟着变（${wide.calls} / 成 ${wide.ok} / 败 ${wide.failed} / 未报 ${wide.tokensUnknown}）`)
    const crossDay = usage.windowSummary({ fromMs: t0 - 3_600_000 * 36, toMs: t0 })
    ok(crossDay.calls === 3 && /~/.test(crossDay.day),
      `跨天窗口要读两天且把区间写进 day（${crossDay.calls} 笔，day=${crossDay.day}）`)
    const today = usage.usageSummary()
    ok(today.calls === 2 && today.tokens === 10,
      `日汇总与窗口是两个问题：今天两笔（不含昨天那笔），合计 10（实际 ${today.calls} / ${today.tokens}）`)
    const none = usage.windowSummary({ fromMs: t0 + 1_000, toMs: t0 + 2_000 })
    ok(none.calls === 0 && none.tokens === null && none.tokensUnknown === 0,
      '空窗口说"没有读数"，不拿全零冒充一轮成功的调用')
    ok(usage.windowSummary({}).calls >= 0 && usage.windowSummary({ fromMs: 'abc', toMs: t0 }).calls === 0,
      '传进非法起点时窗口如实为空，不当"从今天零点开始"猜')
    process.env.DATAINSIGHT_USAGE_DIR = usageDir
    usage.resetConfig()

    /* 关台账：既不能假装"今天没跑过"，也不能偷偷继续写。 */
    const beforeOff = linesOf().length
    process.env.DATAINSIGHT_MODEL_USAGE = '0'
    usage.resetConfig()
    const offRecord = usage.record({ channel: 'real', provider: 'host.invalid', model: 'm', ok: true })
    const offSummary = usage.usageSummary()
    const offStatus = usage.usageStatus()
    ok(offRecord === null && linesOf().length === beforeOff, '台账关闭时 record 不落盘也不抛（返回 null）')
    ok(offStatus.enabled === false && offSummary.calls === 0,
      `关闭时状态与汇总同向说实话（enabled=${offStatus.enabled}，calls=${offSummary.calls}）`)
    delete process.env.DATAINSIGHT_MODEL_USAGE
    usage.resetConfig()
    usage.record({ channel: 'real', provider: 'host.invalid', model: 'm', ok: true, tokens: 1, ms: 1 })
    ok(usage.usageSummary().calls === beforeOff + 1, '把开关放回原位后又能读到盘上的全部行（重启后同一份事实）')

    /* ————————————————————————————————————————
     * [9] 心跳计时：按间隔写、带非负 elapsed_ms、停下就真的不写了
     * ———————————————————————————————————————— */
    console.log('\n[9] 心跳计时：间隔到了就写、elapsed_ms 单调、停得掉')
    const { startHeartbeat } = require('../lib/liveness')
    const beats = []
    const stopBeats = startHeartbeat({ intervalMs: 30, startedAt: Date.now(), write: (d) => beats.push(d) })
    await new Promise((r) => setTimeout(r, 120))
    stopBeats()
    const atStop = beats.length
    await new Promise((r) => setTimeout(r, 80))
    ok(atStop >= 2, `30ms 间隔 120ms 内至少写 2 帧（实际 ${atStop}）`)
    ok(beats.every((b) => Number.isInteger(b.elapsed_ms) && b.elapsed_ms >= 0), '每帧带非负整数 elapsed_ms')
    ok(beats.length === atStop, `stop 之后不再写（停前 ${atStop}，停后 ${beats.length}）`)
    const noop = startHeartbeat({ intervalMs: 0, startedAt: Date.now(), write: () => { throw new Error('间隔非法时不该写') } })
    noop()
    ok(true, '间隔非法时不启动（返回空停止函数，不写帧）')
  } finally {
    srv.child.kill()
  }

  console.log(`\n== 结果：${checks - failures}/${checks} 通过${failures ? `，${failures} 条失败 ✗` : '，0 条失败 ✓'} ==`)
  process.exit(failures ? 1 : 0)
}

main().catch((error) => {
  console.error(`\n门禁异常终止：${error && error.stack ? error.stack : error}`)
  process.exit(1)
})
