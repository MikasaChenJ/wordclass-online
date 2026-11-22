import { checkWordbookImportFile, type parseWordbookImport } from '../src/wordbook-sheet.ts'

type Result = Awaited<ReturnType<typeof parseWordbookImport>>
type Reply = { result: Result } | { error: string }

export async function parseWordbookFile(file: File) {
  checkWordbookImportFile(file)
  return new Promise<Result>((resolve, reject) => {
    const worker = new Worker('/wordbook-import-worker.js', { type: 'module' })
    const close = () => { clearTimeout(timeout); worker.terminate() }
    const timeout = setTimeout(() => {
      close()
      reject(new Error('读取词库超时，请拆分文件后重试。'))
    }, 15_000)
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      close()
      if ('error' in data) reject(new Error(data.error))
      else resolve(data.result)
    }
    worker.onerror = () => {
      close()
      reject(new Error('无法读取这个词库文件，请重试。'))
    }
    worker.postMessage(file)
  })
}
