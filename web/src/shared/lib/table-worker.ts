import { parseTableFile, type ParsedFile } from './table-file'

type WorkerMessage =
  | { type: 'progress'; done: number; total: number; current: string }
  | { type: 'done'; result: ParsedFile }
  | { type: 'error'; message: string }

/**
 * 在 Web Worker 里解析用户文件（P2/PERF-03）：避免 xlsx/docx 大文件同步解析阻塞主线程（INP）。
 * 无 Worker 环境（Node/SSR 测试）自动退回主线程实现，行为一致。
 */
export async function parseTableFileInWorker(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (done: number, total: number, current: string) => void,
): Promise<ParsedFile> {
  if (typeof Worker === 'undefined') return parseTableFile(buffer, fileName, onProgress)
  return new Promise<ParsedFile>((resolve, reject) => {
    const worker = new Worker(new URL('./parse-worker.ts', import.meta.url), { type: 'module' })
    let settled = false
    const cleanup = () => {
      if (settled) return
      settled = true
      worker.terminate()
    }
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const data = event.data
      if (data.type === 'progress') {
        onProgress?.(data.done, data.total, data.current)
        return
      }
      cleanup()
      if (data.type === 'done') resolve(data.result)
      else reject(new Error(data.message || '文件解析失败'))
    }
    worker.onerror = (event) => {
      cleanup()
      reject(new Error(event.message ? `文件解析失败：${event.message}` : '文件解析失败：工作线程异常'))
    }
    try {
      worker.postMessage({ buffer, fileName }, [buffer])
    } catch (error) {
      cleanup()
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
