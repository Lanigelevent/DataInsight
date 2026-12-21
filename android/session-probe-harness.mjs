/* 会话行为取数器（批 CT-1-c 第一刀：先冻引擎行为，再把六件搬进本机）。
 *
 * 被测对象是引擎 `stepx/lib/session-store.js` 的真实现（不是 mock）：审计它写下的完整会话、
 * 列表顺序、淘汰与损坏隔离，把读数冻成金标。Kotlin 侧 SessionParityTest 拿同一份金标逐条比。
 *
 * 归一（canon）只处理本质易变的值，其余逐字保留：
 *   id → sess_<id>；createdAt/updatedAt/timestamp → <ts>；freedBytes → <bytes>；
 *   status.dir → <dir>；默认标题里的时刻 → <time>；损坏原因的前缀（JS 的 JSON 错误措辞不可移植）→ <reason>。
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms))

function createHarness(repo) {
  const req = createRequire(join(repo, 'stepx', 'lib', 'session-store.js'))
  const store = req('./session-store.js')
  let dir = ''

  function reset(env = {}) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-session-baseline-'))
    process.env.DATAINSIGHT_SESSION_DIR = dir
    process.env.DATAINSIGHT_PERSIST = '1'
    if (env.max !== undefined) process.env.DATAINSIGHT_MAX_SESSIONS = String(env.max)
    else delete process.env.DATAINSIGHT_MAX_SESSIONS
    store._resetForTest()
    return dir
  }

  const sessionShape = (s) => (s ? JSON.parse(JSON.stringify(s)) : null)
  const listShape = () => store.list({}).map(sessionShape)
  const listAll = () => store.list({ includeArchived: true }).map(sessionShape)
  const statusShape = () => JSON.parse(JSON.stringify(store.sessionStatus()))

  function canon(value) {
    const walk = (v, key, parentKey) => {
      if (typeof v === 'number') {
        if (key === 'createdAt' || key === 'updatedAt' || key === 'timestamp') return '<ts>'
        if (key === 'freedBytes') return '<bytes>'
        return v
      }
      if (typeof v === 'string') {
        let out = v
        if (dir && out.includes(dir)) out = out.split(dir).join('<dir>')
        out = out.replace(/sess_[0-9a-f]{12}/g, 'sess_<id>')
        out = out.replace(/^分析会话 \d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}:\d{2}$/, '分析会话 <time>')
        if (out.includes('（文件 ')) out = out.replace(/^.*（文件 /, '<reason>（文件 ')
        return out
      }
      if (Array.isArray(v)) return v.map((x) => walk(x, '', ''))
      if (v && typeof v === 'object') {
        const out = {}
        for (const k of Object.keys(v)) out[k] = walk(v[k], k, parentKey)
        return out
      }
      return v
    }
    return walk(value ?? null, '', '')
  }

  const call = (fn) => {
    try {
      return { ok: true, value: fn() }
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) }
    }
  }

  async function runCases(only = null) {
    const saved = {
      dir: process.env.DATAINSIGHT_SESSION_DIR,
      persist: process.env.DATAINSIGHT_PERSIST,
      max: process.env.DATAINSIGHT_MAX_SESSIONS,
    }
    const restore = () => {
      for (const [key, value] of [
        ['DATAINSIGHT_SESSION_DIR', saved.dir],
        ['DATAINSIGHT_PERSIST', saved.persist],
        ['DATAINSIGHT_MAX_SESSIONS', saved.max],
      ]) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
    const out = []
    try {
      await collect(out, only)
    } finally {
      restore()
    }
    return out
  }

  async function collect(out, only) {
    async function run(id, fn, { env = {}, prepare = null } = {}) {
      if (only && !only.includes(id)) return
      reset(env)
      if (prepare) prepare(dir, store)
      let reading
      try {
        reading = canon(await fn(store))
      } catch (err) {
        reading = { threw: String((err && err.message) || err) }
      }
      out.push({ id, reading })
      fs.rmSync(dir, { recursive: true, force: true })
    }

    await run('create-default', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      return { created: sessionShape(created), status: statusShape() }
    })
    await run('create-goal', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1', goal: '看看销售趋势' })
      return { created: sessionShape(created) }
    })
    await run('create-blank-title', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1', title: '  ' })
      return { title: created.title }
    })
    await run('create-missing-agent', async (s) => call(() => s.create({ datasetId: 'd1' })))
    await run('create-missing-dataset', async (s) => call(() => s.create({ agentId: 'a1' })))
    await run('add-user-message', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      await SLEEP(2)
      const msg = s.addMessage(created.id, { role: 'user', content: '再加一句' })
      return { message: sessionShape(msg), session: sessionShape(s.get(created.id)) }
    })
    await run('add-tool-calls', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      const msg = s.addMessage(created.id, { role: 'assistant', content: '算完了', toolCalls: [{ method: 'm1', ok: true }] })
      return { message: sessionShape(msg), toolCalls: sessionShape(s.get(created.id).toolCalls) }
    })
    await run('add-empty-tool-calls', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      const msg = s.addMessage(created.id, { role: 'assistant', content: '空表', toolCalls: [] })
      return { message: sessionShape(msg), toolCalls: s.get(created.id).toolCalls }
    })
    await run('add-bad-role', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      return call(() => s.addMessage(created.id, { role: 'robot', content: 'x' }))
    })
    await run('add-missing-session', async (s) => call(() => s.addMessage('sess_aaaaaaaaaaaa', { role: 'user', content: 'x' })))
    await run('set-report', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      await SLEEP(2)
      s.setReport(created.id, 'rep_1')
      return { session: sessionShape(s.get(created.id)) }
    })
    await run('set-report-missing', async (s) => call(() => s.setReport('sess_aaaaaaaaaaaa', 'rep_1')))
    await run('rename-trim', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      await SLEEP(2)
      s.rename(created.id, '  新标题  ')
      return { session: sessionShape(s.get(created.id)) }
    })
    await run('rename-empty', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      return call(() => s.rename(created.id, '   '))
    })
    await run('rename-missing', async (s) => call(() => s.rename('sess_aaaaaaaaaaaa', '新')))
    await run('archive-and-list', async (s) => {
      const a = s.create({ agentId: 'a1', datasetId: 'd1', title: 'A' })
      const b = s.create({ agentId: 'a1', datasetId: 'd1', title: 'B' })
      await SLEEP(2)
      s.archive(a.id, true)
      return { active: listShape(), all: listAll(), archivedFlag: s.get(a.id).archived }
    })
    await run('unarchive', async (s) => {
      const a = s.create({ agentId: 'a1', datasetId: 'd1', title: 'A' })
      s.archive(a.id, true)
      await SLEEP(2)
      s.archive(a.id, false)
      return { active: listShape() }
    })
    await run('list-order', async (s) => {
      const a = s.create({ agentId: 'a1', datasetId: 'd1', title: 'A' })
      await SLEEP(2)
      const b = s.create({ agentId: 'a1', datasetId: 'd1', title: 'B' })
      await SLEEP(2)
      const c = s.create({ agentId: 'a1', datasetId: 'd1', title: 'C' })
      await SLEEP(2)
      s.addMessage(a.id, { role: 'user', content: 'touch' })
      return { order: listShape().map((x) => x.title), ids: listShape().map((x) => x.id) }
    })
    await run('get-missing', async (s) => ({ got: s.get('sess_aaaaaaaaaaaa') }))
    await run('corrupt-isolated', async (s) => {
      fs.writeFileSync(path.join(dir, 'sess_bbbbbbbbbbbb.json'), '{这个不是 JSON', 'utf8')
      const got = call(() => s.get('sess_bbbbbbbbbbbb'))
      return { got, list: listShape(), status: statusShape() }
    })
    await run('remove-readable', async (s) => {
      const created = s.create({ agentId: 'a1', datasetId: 'd1' })
      const removed = s.remove(created.id)
      return { removed: sessionShape(removed), list: listShape(), fileGone: !fs.existsSync(path.join(dir, `${created.id}.json`)) }
    })
    await run('remove-again', async (s) => ({ removed: sessionShape(s.remove('sess_cccccccccccc')) }))
    await run('remove-bad-id', async (s) => ({ removed: sessionShape(s.remove('xyz')) }))
    await run('remove-unreadable', async (s) => {
      fs.writeFileSync(path.join(dir, 'sess_dddddddddddd.json'), '{坏文件', 'utf8')
      return { removed: sessionShape(s.remove('sess_dddddddddddd')) }
    })
    await run('evict-over-max', async (s) => {
      const a = s.create({ agentId: 'a1', datasetId: 'd1', title: 'A' })
      await SLEEP(2)
      s.create({ agentId: 'a1', datasetId: 'd1', title: 'B' })
      await SLEEP(2)
      s.create({ agentId: 'a1', datasetId: 'd1', title: 'C' })
      return { titles: listAll().map((x) => x.title), aGone: s.get(a.id) === null }
    }, { env: { max: 2 } })
    await run('evict-keeps-archived', async (s) => {
      const a = s.create({ agentId: 'a1', datasetId: 'd1', title: 'A' })
      await SLEEP(2)
      s.create({ agentId: 'a1', datasetId: 'd1', title: 'B' })
      s.archive(a.id, true)
      await SLEEP(2)
      s.create({ agentId: 'a1', datasetId: 'd1', title: 'C' })
      return { all: listAll().map((x) => x.title), aStillThere: s.get(a.id) !== null }
    }, { env: { max: 2 } })

    return out
  }

  return { runCases, canon }
}

export { createHarness }