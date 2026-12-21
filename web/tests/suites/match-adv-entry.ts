/* 行业匹配对抗测试：构造容易误判的列名组合。
   核心断言分两类：
   ① 该猜中的要猜中（强信号足够）
   ② 不该猜的必须回落「通用」或至少不猜成明显错误的行业——乱猜比不猜伤害大 */
import { recommendIndustry } from '@/shared/lib/industry-match.ts'

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

/** 期望：具体行业 id，或 'general'（不猜），或 ['a','b']（其中之一即可） */
const CASES: { label: string; cols: string[]; want: string | string[] }[] = [
  // ---- ① 强信号足够，必须猜中 ----
  { label: '患者表', cols: ['patient_id', 'diagnosis', 'admission_date', 'ward'], want: 'healthcare' },
  { label: '贷款表', cols: ['loan_id', 'borrower', 'principal', 'interest_rate'], want: 'banking' },
  { label: '股票行情', cols: ['ticker', 'open', 'high', 'low', 'close', 'volume'], want: 'securities' },
  { label: '员工表', cols: ['employee_id', 'job_title', 'salary', 'attrition'], want: 'hr' },
  { label: '学生成绩', cols: ['student_id', 'course', 'grade', 'exam_score'], want: 'education' },
  { label: '出租车行程', cols: ['pickup', 'dropoff', 'fare', 'tolls', 'distance'], want: 'logistics' },
  { label: '酒店预订', cols: ['hotel_id', 'check_in', 'checkout', 'occupancy', 'adr'], want: 'travel' },
  { label: '发电数据', cols: ['plant', 'generation', 'fuel_type', 'line_loss'], want: 'energy' },
  { label: '混凝土浇筑', cols: ['site', 'foundation', 'concrete', 'formwork', 'curing'], want: 'civil' },
  { label: '临床试验', cols: ['subject_id', 'dosage', 'adverse_event', 'placebo'], want: 'biopharma' },
  { label: '广告投放', cols: ['campaign', 'impression', 'click', 'cpc', 'audience'], want: 'marketing' },
  { label: '案件表', cols: ['case_id', 'plaintiff', 'defendant', 'court', 'judgment'], want: 'legal' },
  { label: '工单系统', cols: ['ticket_id', 'incident', 'severity', 'mttr', 'uptime'], want: 'itops' },
  { label: '基站性能', cols: ['enodeb_id', 'rsrp', 'sinr', 'throughput'], want: 'commeng' },
  { label: '产线设备', cols: ['machine_id', 'oee', 'defect_rate', 'work_order'], want: 'manufacturing' },
  { label: '农产品', cols: ['crop', 'yield_per_hectare', 'harvest_date', 'irrigation'], want: 'agriculture' },
  { label: '空气质量', cols: ['station', 'pm25', 'pm10', 'aqi'], want: 'environment' },

  // ---- ② 陷阱：信号太泛，必须不猜 ----
  { label: '陷阱：name/age/city 三件套', cols: ['name', 'age', 'city'], want: 'general' },
  { label: '陷阱：date/value', cols: ['date', 'value'], want: 'general' },
  { label: '陷阱：id/count', cols: ['id', 'count'], want: 'general' },
  { label: '陷阱：x/y/z 坐标', cols: ['x', 'y', 'z'], want: 'general' },
  { label: '陷阱：col1..col5', cols: ['col1', 'col2', 'col3', 'col4', 'col5'], want: 'general' },
  { label: '陷阱：纯中文通用词', cols: ['名称', '数值', '备注'], want: 'general' },

  // ---- ③ 陷阱：单信号不该触发推荐 ----
  { label: '陷阱：只有 sale 一个词', cols: ['sale'], want: 'general' },
  { label: '陷阱：只有 score 一个词', cols: ['score', 'note'], want: 'general' },
  { label: '陷阱：只有 price 一个词', cols: ['price', 'date'], want: 'general' },
  { label: '陷阱：只有 level 一个词', cols: ['level', 'name'], want: 'general' },

  // ---- ④ 陷阱：易混淆行业不能猜错 ----
  { label: 'SaaS 与电信都可能命中 churn', cols: ['user_id', 'churn', 'tenure', 'plan'], want: ['telecom', 'saas'] },
  { label: '咨询与营销都可能命中 campaign', cols: ['client', 'campaign', 'benchmark', 'deliverable'], want: ['marketing', 'consulting'] },
  { label: '科研与教育都可能命中 score', cols: ['subject', 'score', 'treatment', 'control'], want: ['research', 'education'] },
  { label: '制造与汽车都可能命中 model', cols: ['model', 'year', 'mpg', 'cylinders'], want: 'automotive' },
  { label: '零售与时尚都可能命中 color', cols: ['item', 'color', 'size', 'season'], want: 'fashion' },
]

say(`\n对抗案例 ${CASES.length} 个\n`)
for (const c of CASES) {
  const r = recommendIndustry(c.cols)
  const wantList = Array.isArray(c.want) ? c.want : [c.want]
  const hit = wantList.includes(r.industryId)
  if (hit) { pass++; say(`  ok   ${c.label} → ${r.industryId}（${r.confidence}）`) }
  else { fail++; say(`FAIL  ${c.label}\n       列名 ${JSON.stringify(c.cols)}\n       got ${r.industryId}（${r.confidence}），want ${wantList.join(' 或 ')}`) }
}
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
