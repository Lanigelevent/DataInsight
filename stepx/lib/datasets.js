/* DataInsight 数据集存储：文件后端 + 进程内缓存（决策见 docs/03-decisions/DECISIONS.md D-021）。
 *
 * 对外形态与内存版一致：能力层仍然只认 datasets.get / datasets.set 与 mustDataset，
 * 持久化是实现细节，不外溢。四条口径：
 *   目录  相对 __dirname 解析，DATAINSIGHT_DATA_DIR 覆盖（C-013：不许出现盘符）
 *   格式  一个数据集一个 <datasetId>.json，含 fullStats（重启前后结论不漂移）
 *   淘汰  超过 DATAINSIGHT_MAX_DATASETS 丢"最久未用"；读只为内存记账，不为记账写盘
 *   损坏  解析失败的文件跳过并记住原因，命中该 id 时点名说明，其余照常可读（C-014）
 * DATAINSIGHT_PERSIST=0 退回纯内存，并在错误文案里说明当前是内存模式。
 */
const fs = require('node:fs')
const path = require('node:path')

const DEFAULT_MAX = 20
const FILE_SUFFIX = '.json'

// 目录与开关在**首次使用**时才解析：测试脚本可以先 require 本模块、再把
// DATAINSIGHT_DATA_DIR 指到临时目录，避免"require 顺序"变成隐性契约。
let conf = null
function config() {
  if (conf) return conf
  const rawMax = Number.parseInt(process.env.DATAINSIGHT_MAX_DATASETS ?? '', 10)
  conf = {
    dir: process.env.DATAINSIGHT_DATA_DIR || path.join(__dirname, '..', '.data', 'datasets'),
    persist: process.env.DATAINSIGHT_PERSIST !== '0',
    max: Number.isFinite(rawMax) && rawMax > 0 ? rawMax : DEFAULT_MAX,
  }
  return conf
}

const cache = new Map() // id -> dataset 对象
const usedAt = new Map() // id -> 最近使用时间（进程内记账，不落盘）
const corrupt = new Map() // id -> 读不出该文件的原因
let loaded = false
let lastWriteError = null

const isDatasetId = (id) => typeof id === 'string' && /^ds_[0-9a-f]{12}$/.test(id)
const fileOf = (id) => path.join(config().dir, `${id}${FILE_SUFFIX}`)

// Windows 上按默认编码写出的文件可能带 BOM（见 D5-T-006），JSON.parse 会因此整帧失败
const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

function rank(id) {
  if (usedAt.has(id)) return usedAt.get(id)
  try {
    return fs.statSync(fileOf(id)).mtimeMs
  } catch {
    return 0
  }
}

function loadOnce() {
  if (loaded) return
  loaded = true
  const { dir, persist } = config()
  if (!persist) return
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return // 目录还不存在 = 空库，这是正常初态，不是故障
  }
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue
    const id = name.slice(0, -FILE_SUFFIX.length)
    if (!isDatasetId(id)) continue // 不认识的文件跳过，不去猜它是什么
    const file = path.join(dir, name)
    try {
      const parsed = JSON.parse(stripBom(fs.readFileSync(file, 'utf8')))
      if (!parsed || !Array.isArray(parsed.rows) || !Array.isArray(parsed.columns)) {
        throw new Error('缺少 rows/columns 字段，不像一份数据集')
      }
      cache.set(id, parsed)
      usedAt.set(id, fs.statSync(file).mtimeMs)
    } catch (err) {
      corrupt.set(id, `${err.message}（文件 ${name} 保留未动）`)
    }
  }
}

function write(id, dataset) {
  const { dir } = config()
  const file = fileOf(id)
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(dataset), 'utf8')
    fs.renameSync(tmp, file) // 先写临时名再改名：进程中途被杀不会留下半个数据集
    lastWriteError = null
  } catch (err) {
    lastWriteError = err.message // 写失败只降级为"重启取不回"，不许把分析本身打挂
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      /* 临时文件也没删掉就算了，不影响主流程 */
    }
    console.warn(`[data] 数据集 ${id} 落盘失败：${err.message}（本进程仍可用，重启后需要重新导入）`)
  }
}

/**
 * 显式删除一个数据集（第十二条产品能力 `insight_delete_dataset` 的底层）。
 * 与内部淘汰用的 drop() 的区别：这里必须**如实回答"到底删掉了什么"**——调用方问的是
 * 这个编号还在不在，含糊就等于把"没找到"说成"删好了"（M3-C-023）。三本账（缓存 /
 * 使用记账 / 损坏名单）和盘上文件一起清，返回时盘点里就已经看不到它，而不是"等下次淘汰"。
 *   found       'readable' 内存里有完整数据集 / 'unreadable' 盘上有文件但读不出 /
 *               'file-only' 进程没认过它但盘上确有该编号的文件 / null 哪一样都没有
 *   fileRemoved 盘上确有该编号的文件并被删掉
 *   freedBytes  该文件字节数；没有文件就如实给 null，不写 0 冒充"删了个空文件"
 *   fileError   删文件时真实的报错原因（占用 / 权限）；成功或本就没有文件时为 null
 */
function removeDataset(id) {
  loadOnce()
  if (!isDatasetId(id)) {
    return { found: null, fileRemoved: false, freedBytes: null, fileError: `编号格式不是 ds_ + 12 位十六进制：${id}` }
  }
  const hadReadable = cache.has(id)
  const hadUnreadable = corrupt.has(id)
  const file = fileOf(id)
  let freedBytes = null
  let fileRemoved = false
  let fileError = null
  try {
    freedBytes = fs.statSync(file).size // 先量再删：删完就读不到大小了
    fs.rmSync(file, { force: true })
    fileRemoved = true
  } catch (err) {
    if (err && err.code !== 'ENOENT') fileError = err.message // 文件在但删不掉（占用/权限）要看得见
  }
  if (hadReadable || hadUnreadable || fileRemoved) drop(id)
  return {
    found: hadReadable ? 'readable' : hadUnreadable ? 'unreadable' : fileRemoved ? 'file-only' : null,
    fileRemoved,
    freedBytes,
    fileError,
  }
}

function drop(id) {
  cache.delete(id)
  usedAt.delete(id)
  corrupt.delete(id)
  try {
    fs.rmSync(fileOf(id), { force: true })
  } catch {
    /* 文件本来就不在 */
  }
}

function evict() {
  const ids = [...new Set([...cache.keys(), ...corrupt.keys()])].sort((a, b) => rank(a) - rank(b))
  while (ids.length > config().max) drop(ids.shift())
}

const datasets = {
  get(id) {
    loadOnce()
    const dataset = cache.get(id)
    if (dataset) usedAt.set(id, Date.now()) // 读只更新内存里的使用时间
    return dataset
  },
  set(id, dataset) {
    loadOnce()
    cache.set(id, dataset)
    usedAt.set(id, Date.now())
    corrupt.delete(id)
    if (config().persist) write(id, dataset)
    evict()
    return this
  },
  has(id) {
    loadOnce()
    return cache.has(id)
  },
  delete(id) {
    drop(id)
    return true
  },
  clear() {
    for (const id of [...cache.keys(), ...corrupt.keys()]) drop(id)
  },
  get size() {
    loadOnce()
    return cache.size
  },
  keys() {
    loadOnce()
    return [...cache.keys()]
  },
}

function mustDataset(id) {
  const dataset = datasets.get(id)
  if (dataset) return dataset
  const broken = corrupt.get(id)
  if (broken) {
    throw new Error(
      `数据集 ${id} 的落盘文件存在但读不出：${broken}。请用 insight_import_table 重新导入同一份表格——` +
        'datasetId 由内容决定，重导会回到同一个编号',
    )
  }
  const { dir, persist } = config()
  const where = persist
    ? `数据集目录：${dir}`
    : '当前 DATAINSIGHT_PERSIST=0，数据集只存在本进程内存里，重启即丢'
  throw new Error(`数据集不存在: ${id}（请先用 insight_import_table 导入；${where}）`)
}

function storeStatus() {
  loadOnce()
  const { dir, persist, max } = config()
  return {
    dir,
    persist,
    max,
    datasets: cache.size,
    unreadable: corrupt.size,
    unreadableIds: [...corrupt.keys()],
    lastWriteError,
  }
}

/**
 * 列清单 [{name,type}] —— columnList 的**唯一一份**写法，与 insight_import_table 的返回同形。
 * 给了 cap 才截断（盘点用 50）；行类能力（list_rows / filter_rows）**不截断**：
 * 那里 columnList 的用处就是和 cells 一格一格对上，截一次对应关系就断了。
 * type 缺列时按 'text' 如实回落，不猜成 number。
 */
function columnListOf(d, cap) {
  if (!Array.isArray(d.columns)) return undefined
  const names = typeof cap === 'number' ? d.columns.slice(0, cap) : d.columns
  return names.map((name, i) => ({ name, type: (d.columnTypes && d.columnTypes[i]) || 'text' }))
}

/**
 * 只读盘点（insight_list_datasets 的数据源）。
 * 刻意**一条都不碰 usedAt**：光是"列出有哪些数据"就把它们记成最近用过，会改写淘汰的账
 * ——LRU 该挑中的是没被分析过的，而不是刚被盘点过的。
 * 字段缺失按 null 如实报出（旧版本落盘的文件可能没有 fullStats），不猜一个 0 糊上去。
 */
function datasetSummaries() {
  loadOnce()
  const out = []
  for (const [id, d] of cache) {
    out.push({
      datasetId: id,
      name: d.name,
      importedAt: typeof d.importedAt === 'number' ? d.importedAt : null,
      rows: typeof d.sourceRows === 'number' ? d.sourceRows : Array.isArray(d.rows) ? d.rows.length : 0,
      columns: Array.isArray(d.columns) ? d.columns.length : 0,
      validRows: d.fullStats && typeof d.fullStats.validRows === 'number' ? d.fullStats.validRows : null,
      density: d.fullStats && typeof d.fullStats.density === 'number' ? d.fullStats.density : null,
      // columnList 与 insight_import_table 的返回**同形**：这样"找回一份数据"之后，
      // 消费方（控制台）拿到的列结构跟刚导入时一样，不必再跑一次画像才敢用
      columnList: columnListOf(d, 50),
      // 来源格式是**附加事实**：旧数据集没有 source 就如实给 null，不猜成 csv
      format: d.source && typeof d.source.format === 'string' ? d.source.format : null,
      sourceName: d.source && typeof d.source.file === 'string' ? d.source.file : null,
    })
  }
  return out
}

module.exports = { datasets, mustDataset, storeStatus, datasetSummaries, removeDataset, columnListOf }
