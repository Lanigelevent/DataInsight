import { INDUSTRIES } from '@/shared/lib/industries.ts'
for (const id of ['securities','healthcare','education','finance','environment','legal']) {
  const i = INDUSTRIES.find(x=>x.id===id)!
  say(`\n===== ${i.label} =====`)
  say(i.prompt.slice(0, 900))
}
