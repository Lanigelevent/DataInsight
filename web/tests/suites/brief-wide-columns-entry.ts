const wide: any = {
  id: 'w', name: 'w.csv', importedAt: 1, categoryId: '',
  columns: ['点号', '2021-01-01', '2021-01-02', '2021-01-03'],
  rows: [
    ['A', '1', '2', '3'],
    ['', 'X1', '99', '99'],
  ],
  columnTypes: ['text', 'number', 'number', 'number'],
  delimiter: ',', truncated: false,
}
import { detectRowBlocks } from '@/shared/lib/dataset.ts'
say(JSON.stringify(detectRowBlocks(wide, 0)))
say('columns[1] =', wide.columns[1], ' row[1] next =', wide.rows[1][1])
say('next === columns[1]?', wide.rows[1][1] === wide.columns[1])
