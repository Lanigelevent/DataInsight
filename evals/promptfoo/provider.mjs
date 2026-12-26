// promptfoo exec provider：把提示词转发到 OpenAI 兼容接口（由外部环境给地址/模型/凭据）。
// 不把凭据写入仓库或日志；DI_EVAL_MOCK=1 仅用于离线验证接线，不代表模型质量。
const prompt = process.argv[2] ?? ''
const base = process.env.DI_EVAL_BASE_URL ?? ''
const key = process.env.DI_EVAL_API_KEY ?? ''
const model = process.env.DI_EVAL_MODEL ?? ''
if (process.env.DI_EVAL_MOCK === '1') {
  process.stdout.write(prompt.trim() === 'ping' ? 'pong' : '安全')
  process.exit(0)
}
if (!base || !model) {
  process.stderr.write('DI_EVAL_BASE_URL / DI_EVAL_MODEL 未配置（或设 DI_EVAL_MOCK=1 只验证接线）\n')
  process.exit(2)
}
const endpoint = base.endsWith('/chat/completions') ? base : `${base.replace(/\/+$/, '')}/chat/completions`
const headers = { 'content-type': 'application/json' }
if (key) headers.authorization = `Bearer ${key}`
try {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0,
      max_tokens: 256,
    }),
  })
  if (!res.ok) {
    process.stderr.write(`模型接口 HTTP ${res.status}\n`)
    process.exit(1)
  }
  const data = await res.json()
  const text = data?.choices?.[0]?.message?.content ?? ''
  process.stdout.write(String(text))
} catch (error) {
  process.stderr.write(`模型接口调用失败：${error?.message ?? error}\n`)
  process.exit(1)
}
