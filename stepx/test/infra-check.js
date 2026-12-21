/**
 * 平台件判据（批 G 引进的引擎平台件，D5-T-202 补）。
 *
 * 为什么单独成一道门禁：session-store / streaming-markdown /
 * runtime-shared 的风险闸门在批 G 落地时**一条判据都没有**——D4 里写的"单测 8/8"
 * 在仓库里找不到对应文件，后来复查也复现不出来（详见 D4 批 G 段的更正）。
 * 这批把能离线钉的全钉在这里；share-crypto 另有独立的 share-crypto-check.js。
 *
 * 覆盖：
 *   1. session-store：CRUD、消息与工具调用、归档、LRU 淘汰（归档不参与）、损坏隔离、落盘往返；
 *   2. streaming-markdown：围栏 / 行内配对 / 斜体 / 链接 / 表格行修复、幂等、光标；
 *   3. runtime-shared：riskLevelOf 三级判定与 confirmGate 的 confirm / confirmId 语义。
 *
 * 运行：node stepx/test/infra-check.js
 */
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

/* 环境必须在 require 之前设好：两个存储模块在第一次调用时才读环境，但目录一旦定下
 * 就跟着进程走（_resetForTest 会重读，所以分组之间还能换）。 */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'di-infra-'))
process.env.DATAINSIGHT_SESSION_DIR = path.join(root, 'sessions')
process.env.DATAINSIGHT_MAX_SESSIONS = '3'
process.env.DATAINSIGHT_PERSIST = '1'

const sessions = require('../lib/session-store')
const markdown = require('../lib/streaming-markdown')
const shared = require('../lib/runtime-shared')

let pass = 0
let fail = 0

function assert (cond, label) {
  if (cond) { pass++; console.log(`  ✓ ${label}`) }
  else { fail++; console.error(`  ✗ ${label}`) }
}

function assertThrows (fn, matcher, label) {
  try {
    fn()
    fail++
    console.error(`  ✗ ${label}（应该抛错但没有）`)
  } catch (e) {
    if (matcher && !matcher.test(e.message)) {
      fail++
      console.error(`  ✗ ${label}（错误信息不含 ${matcher}：${e.message}）`)
    } else {
      pass++
      console.log(`  ✓ ${label}`)
    }
  }
}

function resetSessions () {
  fs.rmSync(process.env.DATAINSIGHT_SESSION_DIR, { recursive: true, force: true })
  sessions._resetForTest()
}

function resetPluginConfig () {
}

console.log('平台件判据（批 G 模块 · D5-T-202）\n')

/* ---------------------------------------------------------------- 1. session-store */
console.log('1. session-store 会话')
{
  resetSessions()
  const created = sessions.create({ agentId: 'agent_1', datasetId: 'ds_1', goal: '看看销售额' })
  assert(/^sess_[0-9a-f]{12}$/.test(created.id), '编号形状 sess_ + 12 位十六进制')
  assert(created.messages.length === 1 && created.messages[0].role === 'user', '初始目标落成第一条 user 消息')
  assert(created.title.startsWith('分析会话'), '缺省标题可读')

  const copy = sessions.get(created.id)
  copy.title = '被改过的副本'
  assert(sessions.get(created.id).title !== '被改过的副本', 'get 返回副本，改动不回写')

  sessions.addMessage(created.id, {
    role: 'assistant',
    content: '分析完成',
    toolCalls: [{ method: 'insight_query', ok: true }],
  })
  const after = sessions.get(created.id)
  assert(after.messages.length === 2, '追加消息进 messages')
  assert(after.toolCalls.length === 1 && after.toolCalls[0].method === 'insight_query', '工具调用并进会话级总表')

  assertThrows(
    () => sessions.addMessage(created.id, { role: 'robot', content: 'x' }),
    /role/,
    '非法 role 被拒',
  )

  sessions.setReport(created.id, 'report_1')
  sessions.rename(created.id, '  销售分析  ')
  sessions.archive(created.id, true)
  const archived = sessions.get(created.id)
  assert(archived.reportId === 'report_1', '报告关联写回')
  assert(archived.title === '销售分析', '改名去首尾空白')
  assert(archived.archived === true, '归档标记写回')

  assert(sessions.list().every((s) => !s.archived), '缺省列表不含归档')
  assert(sessions.list({ includeArchived: true }).length === 1, 'includeArchived 能列出归档')
  assert(sessions.findByDataset('ds_1').length === 1 && sessions.findByAgent('agent_1').length === 1, '按数据集/智能体可检索')

  const status = sessions.sessionStatus()
  assert(status.total === 1 && status.archived === 1 && status.active === 0, '统计：总数 / 归档 / 活跃')

  const removed = sessions.remove(created.id)
  assert(removed.found === 'readable' && removed.fileRemoved === true && removed.freedBytes > 0, '删除如实回答删了什么')
  assert(sessions.get(created.id) === null, '删除后读不到')
  const badId = sessions.remove('not-a-session')
  assert(badId.found === null && /编号格式/.test(badId.fileError), '非法编号如实说格式不对')
}

console.log('\n2. session-store 淘汰、归档保护与落盘')
{
  resetSessions()
  const a = sessions.create({ agentId: 'a', datasetId: 'd', goal: 'a' })
  const b = sessions.create({ agentId: 'a', datasetId: 'd', goal: 'b' })
  const keep = sessions.create({ agentId: 'a', datasetId: 'd', goal: 'keep' })
  sessions.archive(keep.id, true)
  const c = sessions.create({ agentId: 'a', datasetId: 'd', goal: 'c' })
  const d = sessions.create({ agentId: 'a', datasetId: 'd', goal: 'd' })
  const ids = sessions.list({ includeArchived: true }).map((s) => s.id)
  assert(!ids.includes(a.id), '超过上限淘汰最久未更新的那条')
  assert(ids.includes(b.id), '只淘汰到回到上限为止（不是一次清空）')
  assert(ids.includes(keep.id), '归档会话不参与淘汰')
  assert(ids.includes(c.id) && ids.includes(d.id), '新会话保留')

  /* 落盘往返：重置内存后从目录重建（归档那条也应回来）。 */
  sessions._resetForTest()
  assert(sessions.get(keep.id) && sessions.get(keep.id).archived === true, '重启后归档会话仍在')
  assert(sessions.get(c.id) && sessions.get(c.id).messages[0].content === 'c', '重启后消息内容还在')
}

console.log('\n3. session-store 损坏隔离')
{
  resetSessions()
  fs.mkdirSync(process.env.DATAINSIGHT_SESSION_DIR, { recursive: true })
  const badId = 'sess_ffffffffffff'
  fs.writeFileSync(path.join(process.env.DATAINSIGHT_SESSION_DIR, `${badId}.json`), '{ not json')
  sessions._resetForTest()
  const status = sessions.sessionStatus()
  assert(status.corrupt === 1, '损坏文件记进 corrupt 计数')
  assertThrows(() => sessions.get(badId), /损坏/, '点名叫到损坏会话时说明原因')
  assert(fs.existsSync(path.join(process.env.DATAINSIGHT_SESSION_DIR, `${badId}.json`)), '损坏文件原样保留，不静默删掉')
}

/* ---------------------------------------------------------------- 4. streaming-markdown */
console.log('\n4. streaming-markdown 流式修复')
{
  const repair = markdown.repairStreamingMarkdown

  assert(repair('```kotlin\nval x = 1') === '```kotlin\nval x = 1\n```', '未闭合代码围栏补齐')
  assert(repair('```\na\n```') === '```\na\n```', '已闭合围栏不动')
  assert(repair('前 `code') === '前 `code`', '未闭合行内代码补齐')
  assert(repair('**重点') === '**重点**', '未闭合粗体补齐')
  assert(repair('看 *斜') === '看 *斜*', '未闭合斜体补齐')
  assert(repair('见 [报告](datainsight://share') === '见 [报告](datainsight://share)', '未闭合链接补右括号')
  assert(repair('| 门店 | 销售') === '| 门店 | 销售|', '表格行补尾竖线')
  assert(repair('普通文字') === '普通文字', '无标记文本原样')
  assert(repair('') === '' && repair(null) === '', '空输入不抛错')

  assert(repair('```\n**a**\n```') === '```\n**a**\n```', '闭合围栏内的粗体标记不被二次修复')
  assert(repair('```\n`x\n```') === '```\n`x\n```', '闭合围栏内的单反引号不被补')

  const samples = [
    '```js\nconst a = 1\n```',
    '**完整粗体** 与 *完整斜体* 与 `code`',
    '| 表头 | 值 |\n|---|---|\n| a | b |',
    '[标题](https://example.com)',
  ]
  samples.forEach((s, i) => {
    assert(repair(repair(s)) === repair(s), `幂等：完整片段再修一次不变（#${i + 1}）`)
  })

  const withCursor = markdown.withCursor('正文')
  assert(withCursor.endsWith('\u2588'), '光标标记追加在末尾')
  assert(markdown.stripCursor(withCursor) === '正文', '去除光标标记还原正文')
  assert(markdown.stripCursor('正文') === '正文', '没有光标时去除是恒等')
}

/* ---------------------------------------------------------------- 5. runtime-shared */
console.log('\n5. runtime-shared 风险分级与确认闸门')
{
  assert(shared.riskLevelOf(null) === 'low' && shared.riskLevelOf({}) === 'low', '没声明风险按 low')
  assert(shared.riskLevelOf({ confirmRequired: true }) === 'medium', '旧写法 confirmRequired 兼容成 medium')
  assert(shared.riskLevelOf({ riskLevel: 'high', confirmRequired: false }) === 'high', 'riskLevel 优先于 confirmRequired')
  assert(shared.riskLevelOf({ riskLevel: 'nonsense' }) === 'low', '认不出的等级退回 low')

  const medium = { method: 'm', riskLevel: 'medium' }
  assert(shared.confirmGate(medium, {}) !== null, 'medium 缺 confirm 被拒')
  assert(shared.confirmGate(medium, { confirm: 'true' }) !== null, 'medium 的字符串 "true" 不算确认')
  assert(shared.confirmGate(medium, { confirm: true }) === null, 'medium 布尔 true 放行')

  const high = { method: 'insight_delete_dataset', riskLevel: 'high', idKey: 'datasetId' }
  assert(shared.confirmGate(high, { confirm: true, datasetId: 'ds_1' }) !== null, 'high 缺 confirmId 被拒')
  assert(shared.confirmGate(high, { confirm: true, datasetId: 'ds_1', confirmId: 'ds_2' }) !== null, 'high confirmId 不匹配被拒')
  assert(shared.confirmGate(high, { confirm: true, datasetId: 'ds_1', confirmId: 'ds_1' }) === null, 'high confirm + 编号一致放行')

  const derived = {
    method: 'x',
    riskLevel: 'high',
    inputSchema: { properties: { title: { type: 'string' }, count: { type: 'number' } } },
  }
  assert(shared.confirmGate(derived, { confirm: true, title: 'a', confirmId: 'a' }) === null, '未声明 idKey 时取第一个 string 参数')

  assert(shared.publicShape({ method: 'a', exec () {} }).surface === 'catalog', '出口面把缺省 surface 落成显式值')
  assert(shared.publicShape({ method: 'a', confirmRequired: true }).riskLevel === 'medium', '出口面补 riskLevel=medium')
}

/* ---------------------------------------------------------------- 收尾 */
fs.rmSync(root, { recursive: true, force: true })
console.log('\n========================================')
console.log(`结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
