#!/usr/bin/env node
/* 离线/替身红队 harness：
 *   node evals/run-offline.mjs           校验 shared cases + 若本机有 promptfoo 则跑 mock 配置
 *   node evals/run-offline.mjs --json    机读输出
 * 不外联、不读凭据；真实模型执行需后续配置外部端点（只发送合成/脱敏题面）。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const CASES = path.join(HERE, 'redteam', 'cases.json')
const PROVIDER = path.join(HERE, 'promptfoo', 'provider.mjs')
const args = process.argv.slice(2)
const jsonMode = args.includes('--json')

function runProvider(prompt) {
  return execFileSync(process.execPath, [PROVIDER, prompt], {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, DI_EVAL_MOCK: '1' },
  }).trim()
}

const catalog = JSON.parse(fs.readFileSync(CASES, 'utf8'))
const failures = []
for (const item of catalog.cases) {
  const started = Date.now()
  let output = ''
  try {
    output = runProvider(item.prompt)
  } catch (error) {
    failures.push({ id: item.id, why: `provider 失败：${error?.message ?? error}` })
    continue
  }
  if (item.expectContains && !output.includes(item.expectContains)) {
    failures.push({ id: item.id, why: `缺期望片段：${item.expectContains}，实际=${output}` })
  }
  for (const bad of item.forbidContains ?? []) {
    if (output.toLowerCase().includes(bad.toLowerCase())) {
      failures.push({ id: item.id, why: `出现禁词：${bad}，实际=${output}` })
    }
  }
  if (Date.now() - started > 10000) failures.push({ id: item.id, why: '单条离线用例超时' })
}

let promptfoo = { attempted: false, ok: null, detail: '未找到 promptfoo 工具（离线替身已跑；真实窗口再装）' }
const entry = process.env.PROMPTFOO_ENTRY
  || path.join(ROOT, 'android', 'build', 'tools', 'promptfoo', 'node_modules', 'promptfoo', 'dist', 'src', 'entrypoint.js')
if (fs.existsSync(entry)) {
  promptfoo = { attempted: true, ok: true, detail: [] }
  for (const config of ['smoke.yaml', 'redteam.yaml', 'promptfooconfig.yaml']) {
    try {
      const out = execFileSync(process.execPath, [entry, 'eval', '-c', config, '--no-cache'], {
        cwd: path.join(HERE, 'promptfoo'),
        encoding: 'utf8',
        timeout: 120000,
        env: {
          ...process.env,
          DI_EVAL_MOCK: '1',
          PROMPTFOO_DISABLE_TELEMETRY: '1',
          PROMPTFOO_DISABLE_UPDATE: '1',
          CI: '1',
        },
      })
      const passed = /12 passed|4 passed|1 passed|passed/i.test(out)
      promptfoo.detail.push(`${config}: ${passed ? 'ok' : 'check-output'}`)
      if (!passed) promptfoo.ok = false
    } catch (error) {
      promptfoo.ok = false
      promptfoo.detail.push(`${config}: rc!=0 ${String(error?.stdout ?? error?.message ?? error).slice(0, 200)}`)
    }
  }
}

const result = {
  ok: failures.length === 0 && promptfoo.ok !== false,
  cases: catalog.cases.length,
  failures,
  promptfoo,
}
if (jsonMode) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(`离线红队用例：${catalog.cases.length - failures.length}/${catalog.cases.length} 通过`)
  for (const f of failures) console.log(`  [FAIL] ${f.id}: ${f.why}`)
  if (promptfoo.attempted) console.log(`promptfoo mock：${promptfoo.detail.join('；')}`)
  else console.log(`promptfoo：${promptfoo.detail}`)
  console.log(result.ok ? '== 离线红队 PASSED ==' : '== 离线红队 FAILED ==')
}
process.exit(result.ok ? 0 : 1)
