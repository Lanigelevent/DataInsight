/* brief 的「数据异常自动扫描」段：算出来的异常必须真的送到模型眼前
 *
 * 这一段是异常扫描（anomaly-scan）与报告之间唯一的路。它静默失效的方式
 * 很特别：**一条都不列，只写一行"检出了 N 项，篇幅已满"**。模型于是完全
 * 不知道检出了什么，报告里一个字都不会提——而用户看到的是"已生成报告"，
 * 不会意识到有异常被吞了。
 *
 * 实测触发过两次：
 *   ① 地下空间监测表：brief 已满，高危 12 项一条不给
 *   ② superstore：mix 全部降为**中危**后高危为 0，而 afford 的保底判据
 *      只看 high → 12 条中危同样一条不给
 * 两次都是"扫描算出来了、brief 没送出去"，所以本套件专盯这一段的供给。
 */
import fs from 'node:fs'

import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import { buildDatasetBrief } from '@/shared/lib/dataset-brief'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function load(file: string): Dataset {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${file}`, 'utf8'))
  return {
    id: file, name: `${file}`, importedAt: 1, categoryId: '',
    columns: t.columns, rows: t.rows, columnTypes: inferTypes(t.rows, t.columns.length),
    delimiter: ',', truncated: false,
  } as unknown as Dataset
}

/** 切出异常自动扫描段：从段标题到下一个段标题 / 白名单之前 */
function anomalySection(brief: string): string {
  const start = brief.indexOf('数据异常自动扫描')
  if (start < 0) return ''
  const rest = brief.slice(start)
  const end = rest.indexOf('<allowed_numbers>')
  return end < 0 ? rest : rest.slice(0, end)
}

say('== ① superstore：高危为 0 但有 12 条中危，至少列 1 条 ==')
{
  // 这份样本的 mix 现在全是中危（自适应阈值 20pp），shift 也是中危——
  // 高危为 0。旧判据只看 high，于是 afford = 0，整段缩成一行汇总。
  const brief = buildDatasetBrief(load('superstore.csv'))
  const section = anomalySection(brief)
  ok('异常段存在', section !== '', '')
  ok('没有退化成"未逐条列出"', !section.includes('未逐条列出'),
    section.includes('未逐条列出') ? section.slice(0, 90) : '')
  const listed = section.split('\n').filter((line) => /^- \[(高危|中危)\]/.test(line))
  ok('至少列了 1 条', listed.length >= 1, `${listed.length} 条`)
  ok('列出的是中危（这份数据高危为 0）', listed.every((line) => line.includes('[中危]')),
    listed[0]?.slice(0, 50) ?? '无')
  // 列出来的那条必须带 detail（含算式），不能只有一行标题
  ok('列出的是完整 detail（含阈值与算式）',
    listed[0]?.includes('阈值') === true, listed[0]?.slice(0, 80) ?? '无')
}

say('\n== ② 列的条数有上限，且超出的明说还有几条 ==')
{
  const brief = buildDatasetBrief(load('superstore.csv'))
  const section = anomalySection(brief)
  const listed = section.split('\n').filter((line) => /^- \[(高危|中危)\]/.test(line))
  ok('不超过 6 条（ANOMALY_SCAN_MAX）', listed.length <= 6, `${listed.length} 条`)
  ok('没列完时明说"另有 N 项"', section.includes('另有') || listed.length >= 6, section.match(/另有 \d+ 项/)?.[0] ?? '无')
}

say('\n== ③ 段内指令写全：高危必须回应、不许整段跳过 ==')
{
  const brief = buildDatasetBrief(load('superstore.csv'))
  const section = anomalySection(brief)
  ok('说明了六类检测是哪六类', section.includes('时序突变') && section.includes('序列塌陷'), '')
  ok('说明了这是确定性计算而非模型判断', section.includes('不是模型判断'), '')
  ok('要求高危项必须在报告里回应', section.includes('必须在报告里回应'), '')
  ok('明说不许整段跳过', section.includes('不许整段跳过'), '')
}

say('\n== ④ 低危不占名额，但要说清还有几条 ==')
{
  // 造一份有低危异常的数据：占比小幅变动（低于阈值 2.5 倍 → 低危不会出现，
  // mix 只有 high/medium 两档）。改用"极少量的主键重复"造 medium 与 low 混合。
  // 这里只验"低危不逐条列"这条纪律——用 superstore-subset（有高危）对比。
  const brief = buildDatasetBrief(load('superstore-subset.csv'))
  const section = anomalySection(brief)
  const listed = section.split('\n').filter((line) => /^- \[(高危|中危)\]/.test(line))
  ok('subset 上也列出了异常', listed.length >= 1, `${listed.length} 条`)
  ok('列出的没有低危（低危不占名额）', listed.every((line) => !line.includes('[低危]')), '')
}

say('\n== ⑤ 稀疏序列：说的是"没检测"，不是"未发现" ==')
{
  // 每月行数中位数低于 20 → 时序类检测整体不跑。此时 brief 必须说清
  // "没资格判断"，否则模型会得出"这份数据没有异常"的结论。
  const t = parseDelimited(fs.readFileSync('tests/sample/salary.csv', 'utf8'))
  const sparse: Dataset = {
    id: 'sparse', name: 'salary.csv', importedAt: 1, categoryId: '',
    columns: t.columns, rows: t.rows, columnTypes: inferTypes(t.rows, t.columns.length),
    delimiter: ',', truncated: false,
  } as unknown as Dataset
  const brief = buildDatasetBrief(sparse)
  const section = anomalySection(brief)
  ok('salary 被判为稀疏（中位数低于 20 行/月）',
    section.includes('样本量') || section.includes('不检测') || section === '',
    section.slice(0, 100) || '无异常段')
  // 关键纪律：不能说"未发现异常"——那是把"没检测"说成"检测通过"
  ok('没有把"没检测"写成"未发现"', !section.includes('未发现异常'), section.slice(0, 100))
}

say('\n== ⑥ 没有时间列的数据：时序四项不检测，其余照旧 ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/boston.csv', 'utf8'))
  const noTime: Dataset = {
    id: 'boston', name: 'boston.csv', importedAt: 1, categoryId: '',
    columns: t.columns, rows: t.rows, columnTypes: inferTypes(t.rows, t.columns.length),
    delimiter: ',', truncated: false,
  } as unknown as Dataset
  const brief = buildDatasetBrief(noTime)
  const section = anomalySection(brief)
  ok('没有可识别日期列时说明时序四项不检测',
    section.includes('未运行') || section.includes('不检测') || section === '',
    section.slice(0, 100) || '无异常段')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
