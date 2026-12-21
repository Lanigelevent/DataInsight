/* 数据集本体搬到 IndexedDB：存取、迁移、容量
 *
 * 为什么搬：实测一个 10000 行 × 21 列的数据集，JSON.stringify 后 2.48 MB，
 * 而 localStorage 按 **UTF-16** 计 = 4.96 MB，配额约 5MB——
 * **一个数据集就吃满**。第二个导入必然失败，用户看到「本机存储上限装不下」，
 * 而他只不过想同时留两份数据。
 *
 * 测试的重点不是"IndexedDB 能存东西"（那是浏览器的事），而是三件工程自己的事：
 *   ① 存取往返无损（一个 10000 行的表存进去再读出来，逐行一致）
 *   ② **老数据能迁移**：升级前本体在 localStorage，升级后要能读到并搬进 IDB
 *   ③ 删要删干净（localStorage 与 IDB 两处）
 */
import {
  deleteDataset,
  listDatasetMetas,
  listAvailableDatasets,
  loadDatasetById,
  moveDataset,
  renameDataset,
  saveDatasetFile,
  clearDataset,
  type Dataset,
} from '@/shared/lib/dataset'
import { memoryStore } from '@/shared/lib/idb'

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

/** 每个用例一份干净的 store，避免互相污染 */
const fresh = () => {
  store.clear()
  return memoryStore()
}

function dataset(rows: number, columns = 3): Dataset {
  return {
    id: 'x', name: 'probe.csv', importedAt: 1, categoryId: '',
    columns: Array.from({ length: columns }, (_unused, i) => `列${i}`),
    rows: Array.from({ length: rows }, (_unused, r) =>
      Array.from({ length: columns }, (_unused2, c) => (c === 0 ? `v${r}` : String(r * columns + c))),
    ),
    columnTypes: ['text', ...Array.from({ length: columns - 1 }, () => 'number' as const)],
    delimiter: ',', truncated: false,
  } as unknown as Dataset
}

say('== ① 存取往返无损（10000 行逐行一致）==')
{
  const kv = fresh()
  const source = dataset(10000, 21)
  const { id, persisted } = await saveDatasetFile(source, '', kv)
  ok('落盘成功', persisted === true, '')
  ok('返回了 id', typeof id === 'string' && id.length > 0, '')

  const loaded = await loadDatasetById(id, kv)
  ok('读得回来', loaded !== undefined, '')
  ok('列名一致', JSON.stringify(loaded?.columns) === JSON.stringify(source.columns), '')
  ok('行数一致', loaded?.rows.length === 10000, String(loaded?.rows.length))
  ok('**逐行一致**（不是只比行数）',
    JSON.stringify(loaded?.rows) === JSON.stringify(source.rows.map((r) => r.map(String))), '')
  ok('列类型一致', JSON.stringify(loaded?.columnTypes) === JSON.stringify(source.columnTypes), '')
  ok('索引里也有一条', listDatasetMetas().length === 1, String(listDatasetMetas().length))
  ok('索引带行列数', listDatasetMetas()[0].rows === 10000 && listDatasetMetas()[0].columns === 21,
    `${listDatasetMetas()[0].rows}×${listDatasetMetas()[0].columns}`)
}

say('\n== ② 容量：两个大数据集都放得下（localStorage 时代这是不可能的）==')
{
  const kv = fresh()
  const a = await saveDatasetFile(dataset(10000, 21), '', kv)
  const b = await saveDatasetFile(dataset(10000, 21), '', kv)
  ok('第一个成功', a.persisted === true, '')
  // **这一条是本轮的理由**：localStorage 装一个 10000×21 就满（4.96/5 MB），
  // 第二个必然失败。搬到 IndexedDB 之后不再受这个限制。
  ok('第二个也成功（这才是修好的东西）', b.persisted === true, '')
  ok('两个都读得回来',
    (await loadDatasetById(a.id, kv)) !== undefined && (await loadDatasetById(b.id, kv)) !== undefined, '')
  ok('索引有两条', listDatasetMetas().length === 2, String(listDatasetMetas().length))
  ok('listAvailableDatasets 返回两条', (await listAvailableDatasets(kv)).length === 2,
    String((await listAvailableDatasets(kv)).length))
  // 索引仍走 localStorage（它是小的），没被一起搬走
  ok('索引仍在 localStorage（小的不该搬）', store.has('app.datasets.index'), '')
  ok('本体不在 localStorage（大的必须搬）',
    !store.has(`app.dataset.${a.id}`) && !store.has(`app.dataset.${b.id}`), '')
}

say('\n== ③ 迁移：升级前在 localStorage 的老数据要能读到，并搬进 IDB ==')
{
  const kv = fresh()
  // 模拟升级前的状态：本体直接写在 localStorage（旧实现的存储位置）
  const legacyId = 'legacy-1'
  const legacy = { ...dataset(50), id: legacyId, name: '老数据.csv', categoryId: '' }
  store.set('app.dataset.' + legacyId, JSON.stringify(legacy))

  const loaded = await loadDatasetById(legacyId, kv)
  ok('老数据读得出来', loaded !== undefined, '')
  ok('行数对', loaded?.rows.length === 50, String(loaded?.rows.length))

  // 惰性迁移：读一次之后应该搬进 IDB
  ok('读完已搬进 IDB', (await kv.get('app.dataset.' + legacyId)) !== undefined, '')
  // localStorage 里那份**留着不删**：搬成功后再删更安全，
  // 万一 IDB 写入部分失败，老数据还在
  ok('localStorage 里的原件保留（不急着删）', store.has('app.dataset.' + legacyId), '')

  // 之后再读走 IDB 分支，结果一致
  const again = await loadDatasetById(legacyId, kv)
  ok('二次读取一致', JSON.stringify(again) === JSON.stringify(loaded), '')
}

say('\n== ④ 脏数据不撒给调用方 ==')
{
  const kv = fresh()
  // IDB 里躺着一个不是数据集的东西（外部改写 / 版本不兼容）
  await kv.put('app.dataset.broken', { hello: 'world' })
  ok('形状不对时返回 undefined', (await loadDatasetById('broken', kv)) === undefined, '')

  await kv.put('app.dataset.halfcols', { columns: ['a'] })
  ok('缺 rows 也返回 undefined', (await loadDatasetById('halfcols', kv)) === undefined, '')

  ok('不存在的 id 返回 undefined', (await loadDatasetById('nope', kv)) === undefined, '')
}

say('\n== ⑤ 删除要删干净（IndexedDB 与索引两处）==')
{
  const kv = fresh()
  const { id } = await saveDatasetFile(dataset(30), '', kv)
  ok('删前索引有一条', listDatasetMetas().length === 1, '')

  await deleteDataset(id, kv)
  ok('本体没了', (await loadDatasetById(id, kv)) === undefined, '')
  ok('IDB 里的键也没了', (await kv.keys()).length === 0, String((await kv.keys()).length))
  ok('索引条目没了', listDatasetMetas().length === 0, String(listDatasetMetas().length))
}

say('\n== ⑥ 重命名：本体与索引两处都改 ==')
{
  const kv = fresh()
  const { id } = await saveDatasetFile(dataset(30), '', kv)
  const saved = await renameDataset(id, '新名字.csv', kv)
  ok('返回成功', saved === true, '')
  const loaded = await loadDatasetById(id, kv)
  ok('本体里的名字改了', loaded?.name === '新名字.csv', loaded?.name ?? '无')
  ok('索引里的名字也改了', listDatasetMetas()[0].name === '新名字.csv', listDatasetMetas()[0].name)
  // 空名不改
  ok('空名返回 false', (await renameDataset(id, '   ', kv)) === false, '')
}

say('\n== ⑥b 移动分类：索引与本体两处都要改 ==')
{
  const kv = fresh()
  const { id } = await saveDatasetFile(dataset(30), '', kv)
  await moveDataset(id, 'cat-a', kv)
  ok('索引里的分类改了', listDatasetMetas()[0].categoryId === 'cat-a', listDatasetMetas()[0].categoryId)
  const loaded = await loadDatasetById(id, kv)
  // 只改索引时：列表显示在 A 分类，打开看却在 B 分类（实测出现过）
  ok('本体里的分类也跟着改', loaded?.categoryId === 'cat-a', loaded?.categoryId ?? '无')
}

say('\n== ⑦ 清空本机数据：IDB 也要清（不清等于没清）==')
{
  const kv = fresh()
  await saveDatasetFile(dataset(30), '', kv)
  await saveDatasetFile(dataset(40), '', kv)
  ok('清前 IDB 有两条', (await kv.keys()).length === 2, String((await kv.keys()).length))

  await clearDataset(kv)
  ok('IDB 清空了', (await kv.keys()).length === 0, String((await kv.keys()).length))
  ok('索引清空了', listDatasetMetas().length === 0, String(listDatasetMetas().length))
  ok('localStorage 里的索引键也没了', !store.has('app.datasets.index'), '')
}

say('\n== ⑧ store 写入失败时返回 persisted=false（不留幽灵索引）==')
{
  const broken = {
    async get() { return undefined },
    async put() { throw new Error('disk full') },
    async remove() {},
    async keys() { return [] },
  }
  const { persisted } = await saveDatasetFile(dataset(10), '', broken)
  ok('写不进去返回 false', persisted === false, '')
  // 索引没写：否则列表里出现一条点开就"数据已不在本机"的幽灵
  ok('没写索引（不留幽灵记录）', listDatasetMetas().length === 0, String(listDatasetMetas().length))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
