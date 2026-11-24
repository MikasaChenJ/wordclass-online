let context: AudioContext | undefined
let pronunciation: Record<string, string> = {}
let source: AudioBufferSourceNode | undefined
let playback: AbortController | undefined
let sequence = 0
let status = ''
let active = 0
let cachedBytes = 0
const maxConcurrent = 3
const maxDecodedBytes = 24 * 1024 * 1024
const cache = new Map<string, AudioBuffer>()
const missingFiles = new Map<string, number>()
class VoiceMissing extends Error {}
const listeners = new Set<() => void>()
type RequestJob = {
  promise: Promise<AudioBuffer>; run: () => void; cancel: (reason: unknown) => void; listeners: number; started: boolean
}
const loading = new Map<string, RequestJob>()
const queued: string[] = []

export function subscribeVoice(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const voiceStatus = () => status

function publish(message: string) {
  if (message === status) return
  status = message
  for (const listener of listeners) listener()
}

function audioContext() {
  context ??= new AudioContext({ latencyHint: 'interactive' })
  return context
}

export function unlockVoice() {
  if (window.AudioContext) void audioContext().resume().catch(() => {})
}

export function setPronunciation(files: Record<string, string> = {}) {
  stopVoice()
  pronunciation = files
}

export function stopVoice() {
  sequence++
  playback?.abort()
  playback = undefined
  source?.stop()
  source = undefined
  publish('')
}

function remember(url: string, buffer: AudioBuffer) {
  const size = buffer.length * buffer.numberOfChannels * 4
  if (size > maxDecodedBytes) throw new Error('Decoded pronunciation is too large')
  if (cache.delete(url)) cachedBytes -= size
  cache.set(url, buffer)
  cachedBytes += size
  for (const [oldest, previous] of cache) {
    if (cachedBytes <= maxDecodedBytes) break
    cache.delete(oldest)
    cachedBytes -= previous.length * previous.numberOfChannels * 4
  }
}

function pump() {
  while (active < maxConcurrent && queued.length) {
    loading.get(queued.shift()!)!.run()
  }
}

function waitFor(url: string, job: RequestJob, signal: AbortSignal) {
  job.listeners++
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false
    function finish() {
      if (settled) return false
      settled = true
      job.listeners--
      signal.removeEventListener('abort', abort)
      return true
    }
    function abort() {
      if (!finish()) return
      reject(signal.reason)
      if (job.listeners || job.started) return
      const index = queued.indexOf(url)
      if (index >= 0) {
        queued.splice(index, 1)
        loading.delete(url)
        job.cancel(signal.reason)
      }
    }
    void job.promise.then((buffer) => { if (finish()) resolve(buffer) }, (error: unknown) => { if (finish()) reject(error) })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}

function readBuffer(url: string, priority: boolean, signal: AbortSignal) {
  if ((missingFiles.get(url) ?? 0) > Date.now()) return Promise.reject(new VoiceMissing())
  const hit = cache.get(url)
  if (hit) {
    remember(url, hit)
    return Promise.resolve(hit)
  }
  const pending = loading.get(url)
  if (pending) {
    const index = priority ? queued.indexOf(url) : -1
    if (index >= 0) {
      queued.splice(index, 1)
      queued.unshift(url)
    }
    return waitFor(url, pending, signal)
  }
  let run!: () => void
  let cancel!: (reason: unknown) => void
  const promise = new Promise<AudioBuffer>((resolve, reject) => {
    cancel = reject
    run = () => {
      job.started = true
      active++
      void fetch(url, { credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(6500) })
        .then(async (response) => {
          if (response.status === 404) {
            if (missingFiles.size >= 300) missingFiles.delete(missingFiles.keys().next().value!)
            missingFiles.set(url, Date.now() + 5 * 60_000)
            throw new VoiceMissing()
          }
          if (!response.ok) throw new Error(`Pronunciation HTTP ${response.status}`)
          const buffer = await audioContext().decodeAudioData(await response.arrayBuffer())
          remember(url, buffer)
          resolve(buffer)
        })
        .catch(reject)
        .finally(() => {
          loading.delete(url)
          active--
          pump()
        })
    }
  })
  const job = { promise, run, cancel, listeners: 0, started: false }
  loading.set(url, job)
  if (priority) queued.unshift(url)
  else queued.push(url)
  const result = waitFor(url, job, signal)
  pump()
  return result
}

export async function prepareVoiceFiles(files: Iterable<string>, signal = new AbortController().signal, priority = true) {
  const urls = [...new Set(files)]
  let cursor = 0
  let failed = 0
  let missing = 0
  async function worker() {
    while (!signal.aborted && cursor < urls.length && !(priority && failed)) {
      try { await readBuffer(urls[cursor++]!, priority, signal) }
      catch (error) {
        if (error instanceof VoiceMissing) missing++
        else if (!signal.aborted) failed++
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(maxConcurrent, urls.length) }, worker))
  return { failed, missing }
}

export function filesForWords(files: Record<string, string> | undefined, words: { id: string }[]) {
  return files ? words.flatMap(({ id }) => files[id] ?? []) : []
}

export function prefetchWords(words: { id: string }[], signal: AbortSignal) {
  return prepareVoiceFiles(filesForWords(pronunciation, words), signal, false)
}

function startBuffer(buffer: AudioBuffer) {
  const audio = audioContext()
  const node = audio.createBufferSource()
  node.buffer = buffer
  node.connect(audio.destination)
  node.onended = () => {
    node.disconnect()
    if (source === node) source = undefined
  }
  source = node
  node.start()
}

export function playVoice(id: string) {
  stopVoice()
  const url = pronunciation[id]
  if (!url) { publish('此词暂无有道发音。'); return }
  if (!window.AudioContext) { publish('当前浏览器无法播放有道发音。'); return }
  const version = sequence
  const audio = audioContext()
  const hit = cache.get(url)
  if (hit && audio.state === 'running') {
    remember(url, hit)
    startBuffer(hit)
    return
  }
  publish('正在准备有道发音……')
  playback = new AbortController()
  const ready = audio.state === 'running' ? Promise.resolve() : audio.resume()
  void Promise.all([ready, readBuffer(url, true, playback.signal)]).then(([, buffer]) => {
    if (version !== sequence) return
    publish('')
    startBuffer(buffer)
  }).catch((error: unknown) => {
    if (version !== sequence) return
    publish(error instanceof VoiceMissing ? '此词暂无有道发音。' : '有道发音暂时无法播放，请再点一次重试。')
  })
}

export function playMarkTone(correct: boolean) {
  if (!window.AudioContext) return
  const audio = audioContext()
  unlockVoice()
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  const start = audio.currentTime
  oscillator.frequency.setValueAtTime(correct ? 740 : 320, start)
  gain.gain.setValueAtTime(0.08, start)
  gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(start)
  oscillator.stop(start + 0.12)
}
