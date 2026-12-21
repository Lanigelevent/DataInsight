import fs from 'node:fs'
const text = fs.readFileSync('tests/reports/reports-batch1.md','utf8')
const sections = text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))
say('sections:', sections.length)
say('first 60 chars of first:', JSON.stringify(sections[0]?.slice(0,60)))
