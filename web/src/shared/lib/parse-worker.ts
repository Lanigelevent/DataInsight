/// <reference lib="webworker" />
import { parseTableFile } from './table-file'

interface ParseRequest {
  buffer: ArrayBuffer
  fileName: string
}

self.onmessage = async (event: MessageEvent<ParseRequest>) => {
  const { buffer, fileName } = event.data
  try {
    const result = await parseTableFile(buffer, fileName, (done, total, current) => {
      ;(self as unknown as Worker).postMessage({ type: 'progress', done, total, current })
    })
    ;(self as unknown as Worker).postMessage({ type: 'done', result })
  } catch (error) {
    ;(self as unknown as Worker).postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}
