import { insightMessages } from '@/shared/lib/ai-insight.ts'
import { industryPromptBlock, getIndustry, setIndustry } from '@/shared/lib/industries.ts'
import { reportTypePromptBlock, setReportType, getReportType } from '@/shared/lib/report-types.ts'
import { stylePromptBlock, setReportStyle, getReportStyle } from '@/shared/lib/report-styles.ts'
import { humanWritingBlock } from '@/shared/lib/writing-rules.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
setIndustry('general'); setReportType('standard'); setReportStyle('professional')
const sys = insightMessages('x','')[0].content
say('system 总长', sys.length)
say('  行业块', industryPromptBlock(getIndustry()).length)
say('  类型块', reportTypePromptBlock(getReportType()).length)
say('  风格块', stylePromptBlock(getReportStyle()).length)
say('  去AI味', humanWritingBlock().length)
say('  其余（角色/任务/免责/裁决/方法论/质量门槛/自检/通用要求）', sys.length - industryPromptBlock(getIndustry()).length - reportTypePromptBlock(getReportType()).length - stylePromptBlock(getReportStyle()).length - humanWritingBlock().length)
// 三段偏好块合计（prompt-check 测的就是这个）
const three = industryPromptBlock(getIndustry()).length + reportTypePromptBlock(getReportType()).length + stylePromptBlock(getReportStyle()).length
say('\n三段偏好块合计', three)
