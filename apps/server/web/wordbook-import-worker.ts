import { parseWordbookImport } from '../src/wordbook-sheet.ts'

self.addEventListener('message', async ({ data: file }: MessageEvent<File>) => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    self.postMessage({ result: await parseWordbookImport(file.name, bytes) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '读取词库失败，请重试。' })
  }
}, { once: true })
