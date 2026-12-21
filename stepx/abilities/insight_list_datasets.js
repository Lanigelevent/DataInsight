/* DataInsight · 本机数据集发现（把"落盘的数据集"从只有天知道变成可枚举、可检索）
 *
 * 为什么需要（D3-D-022）：datasetId 由内容 sha256 决定，落盘后重启仍可取回，但调用方
 * 手里没有编号就取不回——此前唯一的入口是"导入时返回的那一次"。这条能力把闭环补上：
 * 列编号 + 名称 + 体量 + 导入时间，任何一条分析能力都能直接接着用列出来的 datasetId。
 * 顺带把存储自身的状态一并交出（目录 / 是否落盘 / 上限 / 读不出的原因），降级一律可见（C-014）。
 *
 * 为什么检索参数长在盘点能力上，而不是新加一条"搜索数据集"能力（D3-D-024）：
 * 筛选是同一份清单的一个视图，不是另一个事实源。拆成两条能力会出现"两条给出不同 total"
 * 的口径分叉，而调用方要的只是"本机 40 份里，名字带'华东'、这个月导入的那几份"。
 *
 * 时间条件只收文本（对外一律文本这条口径的完整理由见 stepx/README「时间与数值」）：
 * 13 位毫秒时间戳读不出信息，还会被图表层当成度量；而"起止"的语义依赖**粒度的末尾**
 * （2026-10 的截止是 10-31 23:59:59.999），所以年在后的写法一律拒收并说明原因，
 * 不猜——猜错就是把"这周的数"筛成"上周的数"。
 */
const { datasetSummaries, storeStatus } = require('../lib/datasets')

const pad = (n) => String(n).padStart(2, '0')
/** 毫秒时间戳 → 本地可读时间；不是数字就如实给 null，不编一个"1970-01-01"糊上去。 */
function toText(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return null
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const TIME_SHAPE = /^(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
/**
 * 时间文本 → {粒度, 起始毫秒, 截止毫秒}（本地时区，与 importedAtText 同一口径）。
 * 一次解析同时交出**段首与段尾**两个端点：筛"起始"用段首、筛"截止"用段尾，
 * 否则"导入时间 ≤ 2026-10-26"会把 26 号当天的数据全筛掉——差一天没人会发现。
 * 粒度只到年/月/日/分/秒五档，年 1900–2099（与项目其余时间口径一致）；解析不出就返回
 * null，由调用方给出可读错误，绝不退化成 Date.parse 那种"浏览器说了算"的猜法。
 */
function parseTimeBound(raw) {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text) return null
  const m = TIME_SHAPE.exec(text)
  if (!m) return null
  const year = Number(m[1])
  if (year < 1900 || year > 2099) return null
  const month = m[2] === undefined ? null : Number(m[2])
  const day = m[3] === undefined ? null : Number(m[3])
  const hour = m[4] === undefined ? null : Number(m[4])
  const minute = m[5] === undefined ? null : Number(m[5])
  const second = m[6] === undefined ? null : Number(m[6])
  if (month !== null && (month < 1 || month > 12)) return null
  if (day !== null && (day < 1 || day > 31)) return null
  if (hour !== null && hour > 23) return null
  if (minute !== null && minute > 59) return null
  if (second !== null && second > 59) return null
  const hasMonth = month !== null
  const hasDay = day !== null
  const hasClock = hour !== null
  if (hasClock && !hasDay) return null // 「2026-10 14:30」这种半截写法不猜是哪一天
  // 段的末尾：未给出的粒度补到该粒度的最后一刻（时刻与秒都给到时补到 .999）
  const lastDay = hasMonth ? new Date(year, month, 0).getDate() : 12
  const end = new Date(
    year,
    hasMonth ? month - 1 : 0,
    hasDay ? day : lastDay,
    hasClock ? hour : 23,
    hour !== null ? minute ?? 59 : 59,
    minute !== null ? second ?? 59 : 59,
    999,
  )
  const start = new Date(
    year,
    hasMonth ? month - 1 : 0,
    hasDay ? day : 1,
    hasClock ? hour : 0,
    hour !== null ? minute ?? 0 : 0,
    minute !== null ? second ?? 0 : 0,
    0,
  )
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null // 2 月 30 日之类
  return { startMs: start.getTime(), endMs: end.getTime() }
}

/** 空白串按"没传"处理：条件回显如实写 null，而不是把一个空串当成"筛名称为空的"。 */
function activeText(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

module.exports = {
  method: 'insight_list_datasets',
  displayName: '数据集清单',
  surface: 'builtin',
  description:
    '列出并检索本机已有的数据集（数据集清单/盘点/找回/按名称或时间查找，回答「本机有哪些数据」「那份数据还在不在」）：不知道 datasetId、或服务重启后想接着用上次导入的表格、或本机数据太多想按名称和时间找时用——列出的 datasetId 可直接喂给任意分析能力（列画像 insight_get_column_profile、分组聚合 insight_get_group_aggregate、行级溯源 insight_list_rows），不想要了用 insight_delete_dataset 删除。参数 limit 表示单页条数，缺省 20、上限 50；参数 offset 表示起始偏移，缺省 0；参数 sort 表示排序方式，取 importedAt（最近导入在前，缺省）或 rows（体量大的在前），其余值报参数错误；参数 nameContains 表示按名称片段筛选（不区分大小写的包含匹配，例值: 华东）；参数 importedFrom 与 importedTo 表示按导入时间筛选的起止（含边界），只收年在前且年月日齐整的时间文本，例值: 2026-10-26；只给到年（2026）、年月（2026-10）或日（2026-10-26）时自动补成整段：importedFrom 取该段开头、importedTo 取该段末尾，因此「importedTo=2026-10」含 10 月最后一天全天；给到时刻可精确到分或秒（2026-10-26 14:30:59）；年在后的写法（10/26/2026）与月/日不齐的半截写法（2026-10 14:30）报参数错误，因为起止边界会算错、猜不起。返回 {total, matched, returned, offset, sort, filter, items:[{datasetId, name, importedAtText, rows, columns, validRows?, density?, columnList?, columnListTruncated?, format?, sourceName?}], store:{dir, persist, max, datasets, unreadable, unreadableIds, lastWriteError}, note}：total 为本机可读数据集的总数（不受分页与筛选影响，用于判断"还剩多少没看到"）；matched 是套用筛选后命中的条数（分页前的全量口径，无筛选时等于 total）；returned 等于本页 items 长度；sort 是实际生效的排序（非法值到不了这里）；filter 回显实际生效的条件 {nameContains, importedFrom, importedTo, droppedWithoutTime, droppedWithoutName}，各项没传就是 null，两个 dropped 是"因为缺该字段而无法参与比较"的条数（缺时间记账的旧文件不参与时间筛选，也不会被静默算进命中）；items 是按 sort 排序并筛选后的一页（rows 为源文件行数、columns 为列数、validRows/density 为全量口径的有效行数与单元格密度、importedAtText 为本地可读导入时间（形如 2026-10-26 05:31；时间只给文本不给数值时间戳——13 位毫秒值读不出信息，还会被当成可比的测量）、columnList 为列名与推断类型（与 insight_import_table 同形，最多 50 列，超出时 columnListTruncated=true，可用于直接接着分析）。store 是当前存储的真实状态：dir 为数据集目录，persist=false 表示当前 DATAINSIGHT_PERSIST=0、只存本进程内存且重启即丢，max 为保留上限（DATAINSIGHT_MAX_DATASETS，超出淘汰最久未用），unreadableIds 为「文件在但读不出」的编号（重新导入同一份表格即可回到同一编号），lastWriteError 非空表示最近一次落盘失败（本进程仍可用，但重启取不回），note 是一句口径说明。列出与筛选都是只读的，不会改变任何数据集的"最近使用"记账，因此不影响淘汰顺序。',
  keywords: ['数据集列表', '有哪些数据', '数据集清单', '找回数据集', '盘点', '数据集名称', '按时间查找数据集', '什么时候导入的'],
  inputSchema: {
    type: 'object',
    properties: {
      limit: {
        type: 'number',
        description: '作用: 单页条数。缺省处理: 未传按 20，上限 50。例值: 10',
      },
      offset: {
        type: 'number',
        description: '作用: 起始偏移。缺省处理: 未传按 0。例值: 20',
      },
      sort: {
        type: 'string',
        enum: ['importedAt', 'rows'],
        description: '作用: 排序方式。缺省处理: 未传按 importedAt（最近导入在前）。取值: importedAt / rows（体量大在前）',
      },
      nameContains: {
        type: 'string',
        description: '作用: 按数据集名称片段筛选（不区分大小写的包含匹配）。缺省处理: 未传或纯空白按不筛。例值: 华东',
      },
      importedFrom: {
        type: 'string',
        description:
          '作用: 导入时间下限（含）。缺省处理: 未传或纯空白按不限。例值: 2026-10-01；只给到年/月/日时取该段开头（2026-10 → 10 月 1 日 00:00:00）',
      },
      importedTo: {
        type: 'string',
        description:
          '作用: 导入时间上限（含）。缺省处理: 未传或纯空白按不限。例值: 2026-10-26；只给到年/月/日时取该段末尾（2026-10 → 10 月 31 日 23:59:59），因此含当天全天。年在后的写法报参数错误',
      },
    },
    required: [],
  },
  timeout: 15,
  execType: 'LOCAL',
  exec(params) {
    const limit = Math.min(50, Math.max(1, params.limit ?? 20))
    const offset = Math.max(0, params.offset ?? 0)
    const sort = params.sort ?? 'importedAt'
    const nameContains = activeText(params.nameContains)
    const fromText = activeText(params.importedFrom)
    const toText_ = activeText(params.importedTo)
    const from = fromText ? parseTimeBound(fromText) : null
    if (fromText && !from) {
      throw new Error(
        `参数 importedFrom 不是可解析的时间文本："${fromText}"。要求年在前且各段齐全：` +
          '2026 / 2026-10 / 2026-10-26 / 2026-10-26 14:30 / 2026-10-26 14:30:59（年份限 1900–2099）',
      )
    }
    const to = toText_ ? parseTimeBound(toText_) : null
    if (toText_ && !to) {
      throw new Error(
        `参数 importedTo 不是可解析的时间文本："${toText_}"。要求年在前且各段齐全：` +
          '2026 / 2026-10 / 2026-10-26 / 2026-10-26 14:30 / 2026-10-26 14:30:59（年份限 1900–2099）',
      )
    }
    if (from && to && from.startMs > to.endMs) {
      throw new Error(
        `时间条件互斥：起始 ${fromText}（取该段开头）晚于截止 ${toText_}（取该段末尾），这样一条都筛不中。` +
          '如果本意就是这段没有数据，请去掉时间条件先看全量清单',
      )
    }
    const needle = nameContains ? nameContains.toLowerCase() : null
    const all = datasetSummaries()
    // 排序必须**全序**：同为 null 或同值时用编号兜底，否则同一份数据两次列出顺序会飘
    const byId = (a, b) => (a.datasetId < b.datasetId ? -1 : a.datasetId > b.datasetId ? 1 : 0)
    all.sort((a, b) => {
      if (sort === 'rows') {
        if (b.rows !== a.rows) return b.rows - a.rows
        return byId(a, b)
      }
      const x = a.importedAt ?? -Infinity
      const y = b.importedAt ?? -Infinity
      if (x !== y) return y - x
      return byId(a, b)
    })

    /* 筛选发生在分页之前：先筛出 matched 的全量，再切一页。
     * 反过来（先切页再筛）会得到"total 说 40、页上只剩 2 条、matched 说不清"的结果——
     * 那正是调用方会误判成"本机只有 2 份"的写法。 */
    let droppedWithoutTime = 0
    let droppedWithoutName = 0
    const hasTimeBound = Boolean(from || to)
    const matchedList = all.filter((d) => {
      if (needle) {
        if (typeof d.name !== 'string' || !d.name) {
          droppedWithoutName += 1
          return false
        }
        if (!d.name.toLowerCase().includes(needle)) return false
      }
      if (hasTimeBound) {
        if (typeof d.importedAt !== 'number' || !Number.isFinite(d.importedAt)) {
          droppedWithoutTime += 1
          return false // 没有导入记账就不猜它属不属于这段——宁可少给一条并说明，也不多给一条
        }
        if (from && d.importedAt < from.startMs) return false
        if (to && d.importedAt > to.endMs) return false
      }
      return true
    })

    const page = matchedList.slice(offset, offset + limit).map((d) => {
      /* 键序 = 读的人看到的列序：编号 / 名称 / 什么时候导入，然后才是体量三件套。
       * 时间只给文本、不给毫秒数（与 D5「年份须文本」同一条口径）：13 位时间戳在表格里
       * 读不出信息，在图表层还会被当成度量，画出「按编号比较 17929.64 亿」这种毫无意义的柱子。 */
      const o = {
        datasetId: d.datasetId,
        name: d.name,
        importedAtText: toText(d.importedAt),
        rows: d.rows,
        columns: d.columns,
        validRows: d.validRows,
        density: d.density,
      }
      if (Array.isArray(d.columnList)) {
        o.columnList = d.columnList
        o.columnListTruncated = d.columns > d.columnList.length
      }
      /* 来源格式是附加事实（批 F）：旧数据集没有来源就**不写这两个键**，
       * 不拿 null 冒充"来源未知的 CSV"；界面按"有就显示、没有就不显示"处理。 */
      if (typeof d.format === 'string' && d.format) o.format = d.format
      if (typeof d.sourceName === 'string' && d.sourceName) o.sourceName = d.sourceName
      return o
    })
    const store = storeStatus()
    return {
      total: all.length,
      matched: matchedList.length,
      returned: page.length,
      offset,
      sort,
      filter: {
        nameContains,
        importedFrom: fromText,
        importedTo: toText_,
        droppedWithoutTime,
        droppedWithoutName,
      },
      items: page,
      store: {
        dir: store.dir,
        persist: store.persist,
        max: store.max,
        datasets: store.datasets,
        unreadable: store.unreadable,
        unreadableIds: store.unreadableIds,
        lastWriteError: store.lastWriteError,
      },
      note:
        '列出与筛选都是只读的，不改变任何数据集的「最近使用」记账，因此不影响淘汰顺序；' +
        'datasetId 由内容决定，重导同一份表格回到同一编号；total 是全库口径，不受分页与筛选影响，命中数看 matched',
    }
  },
}
