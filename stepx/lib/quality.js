/* =============================================================================
 * stepx/lib/quality.js —— 数据质量维度（DAMA 口径的裁剪版，纯逻辑 · 零依赖）
 *
 * 为什么单独一个文件：质量维度要能脱离报告被单测直接钉（agent-check 用固定事实
 * 断言三态），也要和列角色挑选共用同一套「编号类 / 时间类列名」的正则——两处各抄
 * 一份，迟早会漂成两个答案。
 *
 * 诚实纪律（与 D3-D-049 同一口径）：
 *   - 只有**算出来的事实**才给「通过 / 有缺口」；
 *   - 没有证据的维度一律「未检查」并写明为什么——绝不因为"没报错"就当通过；
 *   - 及时性只报「数据最近一期距今多久」这个事实，不擅自判定"及不及时"
 *     （数据更新时点没有声明，拿一个阈值当真相就是编）。
 * ============================================================================= */
'use strict'

/** 标识类列名（编号/单号/账号…）：拿它当维度只会得到「一格一行」的废话，但它正是查重复的入口。 */
const ID_LIKE = /编号|序号|代码|单号|账号|证件|手机号|^(id|no|num|code|key|uuid|guid|sn)$/i
/** 时间列名（与 agent-runtime 的日期列口径同一份）。 */
const DATE_LIKE = /月|日|年|时间|日期|date|month|year|day|period|week/i

/** 三态的中文说法（界面与报告共用；不认识的取值不猜，原样交回）。 */
const STATUS_LABEL = { pass: '通过', gap: '有缺口', unchecked: '未检查' }

/** 把 "2026-02" / "2026-02-14" 解析成 {year, month}；解析不出返回 null（不猜）。 */
function parseMonth(value) {
  const match = /^(\d{4})[-/年](\d{1,2})/.exec(String(value || '').trim())
  if (!match) return null
  const month = Number(match[2])
  if (!Number.isInteger(month) || month < 1 || month > 12) return null
  return { year: Number(match[1]), month }
}

/** 两个月份之间的整月差（后者比前者晚多少个月；负数表示"未来"）。 */
function monthsBetween(from, to) {
  const a = parseMonth(from)
  const b = parseMonth(to)
  if (!a || !b) return null
  return (b.year - a.year) * 12 + (b.month - a.month)
}

/**
 * 列画像的**覆盖面**（EX-07 第 4 步的地基）。
 *
 * 「50 列均无缺失」这句话在纸面上是对整张表的断言，但它背后只跑了 50 列——
 * 全表画像的能力口径是**最多返回 50 列**（超出要逐列查），所以 `total > items.length`
 * 是常态而不是意外。这里把三种情形分清楚：
 *   - `complete`：本轮做过全表画像，且并上逐列补查后已经覆盖到 `total` 列 ⇒ 允许对全表下判断；
 *   - 部分覆盖：只画像了其中若干列 ⇒ **正面的结论（无缺失/无重复/没有时间列）一律降级成未检查**，
 *     并把已检/总量分母写在纸面上；
 *   - 没做过全表画像（只查了个别列）⇒ 同样不许说满，但**看见的缺口照样要报**（gap 不受覆盖面限制）。
 * 看见缺口就说 gap 是因为"发现了问题"不需要全表资格；说"没有问题"才需要。
 *
 * **分母本身也是证据**（EX-13 收尾挂账，2026-10-29 补）：`total` 缺失（能力没回列总数）时，
 * 原来按"看到的即全部"处理 ⇒ `fullTable` 一真就 complete，纸面上写"51 列均无缺失 / 完整性：通过"，
 * 而这句话的分母是谁给的？没人给。缺省值冒充分母和冒充列名是同一族缺陷，所以
 * **全覆盖要求拿得出真实分母**：`total` 是有限数值且 `covered >= total`。分母缺失就退回"覆盖不足"，
 * 并把"列总数没给出"这句写在纸面上（与 `agg.dimension` 缺省不写"分组"同一个口径）。
 * 本仓的真实通路给得出分母：`insight_get_column_profile` 不指定列时返回 `{total, returned, items}`，
 * `total` 是列数（不是 items 长度），所以这一条改的是"没有分母的载荷"，不会把已有结论改松。
 */
function profileCoverage(profile) {
  const source = profile && typeof profile === 'object' ? profile : {}
  const items = Array.isArray(source.items) ? source.items : []
  // NaN / Infinity 不是分母：数值型但不是能拿来比大小的列数。
  const total = typeof source.total === 'number' && Number.isFinite(source.total) ? source.total : null
  const fullTable = Boolean(source.fullTable)
  const covered = items.length
  // 全覆盖 = 本轮做过全表画像，且有**给得出的**列总数，并且并上逐列补查后已覆盖到它。
  const complete = covered > 0 && fullTable && total !== null && covered >= total
  return {
    items,
    covered,
    total,
    fullTable,
    complete,
    /**
     * 「覆盖到的都没有问题」这类**正面结论**的完整说法。
     * 全覆盖时就是原话；覆盖不足时必须带已检/总量分母，并把没看的那部分点出来。
     * @param {string} clean 全覆盖时的那句正面结论（如「51 列均无缺失」）
     */
    positive(clean) {
      if (complete) return clean
      const rest = total === null
        ? fullTable ? '且本轮没拿到列总数，没有分母就不说整张表都查过' : '本轮没做全表画像，也没拿到列总数，其余列没查'
        : `未覆盖的 ${total - covered} 列本轮没画像，不判断`
      return `已检 ${covered}${total === null ? '' : ` / 共 ${total}`} 列，覆盖到的没有问题；${rest}`
    },
    /** 看见的问题（gap）照报，覆盖不足时补一句范围（发现缺陷不需要全表资格）。 */
    scope() {
      if (complete) return ''
      return `（范围：本轮画像 ${covered}${total === null ? ' 列、列总数未给出' : ` / 共 ${total}`} 列）`
    },
  }
}

/**
 * 从本轮已算出的事实派生四个质量维度。
 *
 * @param {object} facts collectFacts() 攒下的事实表（只读）
 * @param {Date} [now] 当前时点（及时性用；测试注入固定值，避免跟着时钟漂）
 * @returns {Array<{key:string,label:string,status:'pass'|'gap'|'unchecked',detail:string,source:string}>}
 */
function qualityDimensions(facts, now) {
  const source = facts && typeof facts === 'object' ? facts : {}
  const profile = source.insight_get_column_profile || null
  const coverage = profileCoverage(profile)
  const items = coverage.items
  const trend = source.insight_get_group_trend || null
  const dims = []

  // ① 完整性：缺失只认列画像里的 missing（数值列无法解析的单元格也计在 missing 里）。
  if (items.length) {
    const missing = items.filter((c) => (c.missing || 0) > 0)
    if (missing.length) {
      const worst = [...missing].sort((a, b) => (b.missing || 0) - (a.missing || 0))[0]
      dims.push({
        key: 'completeness',
        label: '完整性',
        status: 'gap',
        // 发现的缺口照报，覆盖不足时把范围说清（不是"整表有 N 列缺失"，而是"画像到的这些列里"）。
        detail: `${missing.length} 列有缺失，最多的是 ${worst.name}（${worst.missing} 个）${coverage.scope()}`,
        source: 'insight_get_column_profile',
      })
    } else if (coverage.complete) {
      dims.push({
        key: 'completeness',
        label: '完整性',
        status: 'pass',
        detail: `${items.length} 列均无缺失`,
        source: 'insight_get_column_profile',
      })
    } else {
      // 覆盖不全时"没发现缺失"只是没看全，不构成对全表的通过：状态退回未检查，分母写在纸面上。
      dims.push({
        key: 'completeness',
        label: '完整性',
        status: 'unchecked',
        detail: coverage.positive(`${items.length} 列均无缺失`),
        source: 'insight_get_column_profile',
      })
    }
  } else {
    dims.push({
      key: 'completeness',
      label: '完整性',
      status: 'unchecked',
      detail: '没拿到列画像，缺失无从判断',
      source: '',
    })
  }

  // ② 唯一性：只有编号类列能查（count − distinct = 多出来的行数），其余列重复是正常业务。
  const idColumns = items.filter(
    (c) => c.type === 'text' && ID_LIKE.test(String(c.name)) && typeof c.distinct === 'number',
  )
  if (!idColumns.length) {
    dims.push({
      key: 'uniqueness',
      label: '唯一性',
      status: 'unchecked',
      // "没有编号类列"也是对全表的说法：覆盖不足时要点明是在哪几列里没找到（一条都没画像时不装查过）。
      detail: coverage.complete || coverage.covered === 0
        ? '没有编号类列，未检查重复'
        : `画像到的 ${coverage.covered}${coverage.total === null ? '' : ` / 共 ${coverage.total}`} 列里没有编号类列，未检查重复`,
      source: coverage.complete ? 'insight_get_column_profile' : '',
    })
  } else {
    const duplicated = idColumns
      .map((c) => ({ name: c.name, extra: (c.count || 0) - (c.distinct || 0) }))
      .filter((x) => x.extra > 0)
    if (duplicated.length) {
      const head = duplicated
        .slice(0, 2)
        .map((x) => `${x.name} 去重后少 ${x.extra} 行`)
        .join('；')
      dims.push({
        key: 'uniqueness',
        label: '唯一性',
        status: 'gap',
        detail: `${duplicated.length} 个编号类列有重复（${head}）${coverage.scope()}`,
        source: 'insight_get_column_profile',
      })
    } else {
      dims.push({
        key: 'uniqueness',
        label: '唯一性',
        status: coverage.complete ? 'pass' : 'unchecked',
        detail: coverage.positive(`${idColumns.length} 个编号类列均无重复`),
        source: 'insight_get_column_profile',
      })
    }
  }

  // ③ 有效性：能力面没有声明取值域/格式，不拿"没解析出错"冒充通过。
  dims.push({
    key: 'validity',
    label: '有效性',
    status: 'unchecked',
    detail: '能力面没有取值域与格式声明（数值解析失败已计入缺失），本批不判定',
    source: '',
  })

  // ④ 及时性：只说数据最近一期是多久以前，不擅自判定"及不及时"。
  const dateColumn = items.find((c) => c.type === 'text' && DATE_LIKE.test(String(c.name))) || null
  const latest = trend && Array.isArray(trend.items)
    ? trend.items
      .map((item) => parseMonth(item && item.lastMonth))
      .filter(Boolean)
      .sort((a, b) => (b.year * 12 + b.month) - (a.year * 12 + a.month))[0]
    : null
  if (!dateColumn) {
    dims.push({
      key: 'timeliness',
      label: '及时性',
      status: 'unchecked',
      // 覆盖不足时"没有可识别的时间列"同样只是这一份覆盖面里的结论。
      detail: coverage.complete || coverage.covered === 0
        ? '没有可识别的时间列，无法判断数据新鲜度'
        : `画像到的 ${coverage.covered}${coverage.total === null ? '' : ` / 共 ${coverage.total}`} 列里没有可识别的时间列，无法判断数据新鲜度`,
      source: '',
    })
  } else if (latest) {
    const latestText = `${latest.year}-${String(latest.month).padStart(2, '0')}`
    const months = monthsBetween(latestText, formatMonth(now || new Date()))
    dims.push({
      key: 'timeliness',
      label: '及时性',
      status: 'unchecked',
      detail:
        `数据最近一期 ${latestText}` +
        (typeof months === 'number' ? `（距今 ${months} 个月）` : '') +
        '；没有声明数据更新时点，不判断是否及时',
      source: 'insight_get_group_trend',
    })
  } else {
    dims.push({
      key: 'timeliness',
      label: '及时性',
      status: 'unchecked',
      detail: `有时间列 ${dateColumn.name}，但本轮没算出走势，未判断数据新鲜度`,
      source: '',
    })
  }

  return dims
}

/** 把一个 Date 格式化成 YYYY-MM（本地时区；这里只用于"距今几个月"的粗粒度比较）。 */
function formatMonth(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/**
 * 质量维度小节（进报告正文）：三态逐条写清，未检查的维度也写出来——
 * "没查"与"查了没问题"在纸面上必须长得不一样。
 */
function qualitySection(facts, now) {
  const dims = qualityDimensions(facts, now)
  if (!dims.length) return null
  return {
    title: '质量维度',
    lines: dims.map((d) => `- ${d.label}：${STATUS_LABEL[d.status] || d.status} — ${d.detail}`),
  }
}

module.exports = {
  ID_LIKE,
  DATE_LIKE,
  STATUS_LABEL,
  qualityDimensions,
  qualitySection,
  profileCoverage,
  monthsBetween,
  parseMonth,
}
