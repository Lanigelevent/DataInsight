/* 口径记忆：抽取判据、注入纪律、存储边界
 *
 * 这个模块最容易越界的地方不是算错，而是**把用户的话当成了数据**、
 * 或者**静默替用户做了决定**。所以测试的重点是纪律，不是功能：
 *
 *   ① 抽取只做候选，且判据要能说清（用户有权知道为什么这句被选中）
 *   ② 存储的硬规则：空的不存、超长的不存、重复的不存
 *   ③ 口径块**不进白名单**——它必须与统计文本分开，
 *      否则用户话里的数字会变成"可用数据"
 *   ④ 口径块的指令要写全三条：遵守优先、数字不许当数据、矛盾时要说明
 */
import {
  addCaliberNote,
  caliberBlock,
  caliberHintReason,
  clearCaliberNotes,
  extractCaliberHint,
  listCaliberNotes,
  removeCaliberNote,
} from '@/shared/lib/caliber-memory'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

/* ---- 测试用的 localStorage ---- */
const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

const PID = 'p-caliber'
const reset = () => { store.clear(); clearCaliberNotes(PID) }

say('== ① 抽取：命中信号词的才给候选 ==')
{
  ok('「不含」命中', extractCaliberHint('华东不含上海，别把上海算进去') !== undefined, '')
  ok('「要扣」命中', extractCaliberHint('销售额要扣退货，只看净额') !== undefined, '')
  ok('「口径」命中', extractCaliberHint('这里说的口径是含税价') !== undefined, '')
  ok('「按…算」命中', extractCaliberHint('统一按含税价算销售额') !== undefined, '')
  ok('「准确说」命中', extractCaliberHint('准确说华东是六个省，不含上海') !== undefined, '')
  ok('「别算」命中', extractCaliberHint('退货别算进销售额里') !== undefined, '')
  ok('每个命中都能说清判据', caliberHintReason('销售额要扣退货，只看净额') === '调整计算式',
    caliberHintReason('销售额要扣退货，只看净额') ?? '无')
}

say('\n== ② 抽取：普通提问不给候选（否则满屏确认条）==')
{
  ok('纯提问不给', extractCaliberHint('华东的销售额是多少？') === undefined, '')
  ok('要对比不给', extractCaliberHint('帮我对比一下华东和华南') === undefined, '')
  ok('要看趋势不给', extractCaliberHint('按月份看销售额趋势') === undefined, '')
  ok('话太短不给（说不清"对什么、怎么做"）', extractCaliberHint('不含上海') === undefined, '')
  ok('空串不给', extractCaliberHint('') === undefined, '')
  ok('纯空白不给', extractCaliberHint('   \n  ') === undefined, '')
}

say('\n== ③ 抽取：不改写用户原话 ==')
{
  const text = '  华东不含上海，别把上海算进去  '
  ok('返回 trim 后的原话，不做"智能提炼"', extractCaliberHint(text) === '华东不含上海，别把上海算进去',
    extractCaliberHint(text) ?? '无')
  // 提炼是理解，理解就会错——工程不猜结构化规则，让模型自己应用原话
  ok('不把它改写成结构化规则', !/销售额\s*=\s*销售额\s*[-−]/.test(extractCaliberHint('销售额要扣退货') ?? ''), '')
}

say('\n== ④ 存储：空 / 超长 / 重复都不存 ==')
{
  reset()
  ok('空文本不加', addCaliberNote(PID, '   ') === false, '')
  ok('纯换行不加', addCaliberNote(PID, '\n\n') === false, '')
  ok('空存储里一条都没有', listCaliberNotes(PID).length === 0, String(listCaliberNotes(PID).length))

  const long = '销售额'.padEnd(220, '要扣退货')
  ok('超过 200 字不加', addCaliberNote(PID, long) === false, `${long.length} 字`)
  ok('超长的那条没进去', listCaliberNotes(PID).length === 0, '')

  ok('正常的加上了', addCaliberNote(PID, '华东不含上海', 'followup') === true, '')
  ok('完全重复的不加', addCaliberNote(PID, '华东不含上海') === false, '')
  ok('首尾空格不同的算重复', addCaliberNote(PID, '  华东不含上海  ') === false, '')
  ok('库里只有一条', listCaliberNotes(PID).length === 1, String(listCaliberNotes(PID).length))
}

say('\n== ⑤ 存储：读出来的带来源与时间，删要能删掉 ==')
{
  reset()
  addCaliberNote(PID, '销售额要扣退货', 'followup')
  addCaliberNote(PID, '华东不含上海', 'manual')
  const notes = listCaliberNotes(PID)
  ok('两条都在', notes.length === 2, String(notes.length))
  // 不断言"哪条在前"——两条可能在同一毫秒插入（Date.now 精度），
  // 那时顺序由 sort 的稳定性决定。验**不变量**：数组按 savedAt 降序。
  const times = notes.map((note) => note.savedAt)
  ok('数组按 savedAt 降序（新的在前）',
    times.every((time, i) => i === 0 || times[i - 1] >= time), times.join(','))
  ok('来源记下来了', notes.some((n) => n.source === 'followup') && notes.some((n) => n.source === 'manual'), '')
  ok('有时间戳', notes.every((n) => n.savedAt > 0), '')
  ok('有 id', notes.every((n) => typeof n.id === 'string' && n.id.length > 0), '')

  const target = notes[0].id
  ok('删掉了', removeCaliberNote(PID, target) === true, '')
  ok('删完少一条', listCaliberNotes(PID).length === 1, '')
  ok('删不存在的 id 返回 false', removeCaliberNote(PID, 'no-such-id') === false, '')
  ok('删不存在的 id 不动数据', listCaliberNotes(PID).length === 1, '')
}

say('\n== ⑥ 项目之间互相隔离 ==')
{
  reset()
  addCaliberNote(PID, '甲项目的口径')
  addCaliberNote('p-other', '乙项目的口径')
  ok('甲只有一条', listCaliberNotes(PID).length === 1, '')
  ok('乙只有一条', listCaliberNotes('p-other').length === 1, '')
  ok('内容不串', listCaliberNotes(PID)[0].text === '甲项目的口径', '')
  clearCaliberNotes(PID)
  ok('清甲不动乙', listCaliberNotes(PID).length === 0 && listCaliberNotes('p-other').length === 1, '')
  store.clear()
}

say('\n== ⑦ 口径块：没有备注时返回 undefined（不留空块占篇幅）==')
{
  ok('空数组返回 undefined', caliberBlock([]) === undefined, '')
  const block = caliberBlock([
    { id: 'a', text: '华东不含上海', source: 'followup', savedAt: 1 },
    { id: 'b', text: '销售额要扣退货', source: 'manual', savedAt: 2 },
  ])
  ok('有备注时给出块', block !== undefined, '')
  ok('用 user_caliber 标签（与统计描述分开）', block?.includes('<user_caliber>') === true, '')
  ok('两条备注都在', block?.includes('华东不含上海') === true && block?.includes('销售额要扣退货') === true, '')
}

say('\n== ⑧ 口径块：三条指令必须写全 ==')
{
  const block = caliberBlock([{ id: 'a', text: '华东不含上海', source: 'followup', savedAt: 1 }]) ?? ''
  ok('① 说明与统计冲突时以它为准', block.includes('以这里为准'), '')
  ok('② 明说里面的数字不许当数据引用', block.includes('不是数据') && block.includes('不许当作可引用的统计值'), '')
  ok('③ 矛盾无法调和时要写出矛盾', block.includes('写出矛盾'), '')
  ok('④ 用到某条口径时要注明出处', block.includes('按用户此前的口径修正'), '')
}

say('\n== ⑨ 口径块不进白名单（这条纪律的机械保证）==')
{
  // 白名单是从 brief 全文正则提取数字的。口径块若并进 brief，
  // 用户话里的数字就会进 <allowed_numbers>。这里验的是
  // **caliberBlock 的产出不含 allowed_numbers 标签**——它与 brief 分开，
  // 由调用方拼在 brief 之后，而白名单已在 buildDatasetBrief 里固化。
  const block = caliberBlock([{ id: 'a', text: '2015 年之前的数据不含上海', source: 'manual', savedAt: 1 }]) ?? ''
  ok('口径块里没有 allowed_numbers 标签', !block.includes('<allowed_numbers>'), '')
  ok('口径块里没有"只允许使用下面这些数字"的措辞', !block.includes('只允许使用下面这些数字'), '')
  // 反过来：口径里的数字确实出现在块里（用户的话不改写），
  // 所以它必须靠"分开"而不是"清洗数字"来保证纪律
  ok('用户原话里的数字照实保留（不改写）', block.includes('2015'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
