import { useEffect, useRef, useSyncExternalStore } from 'react'
import { prefetchWords, subscribeVoice, voiceStatus } from './audio'

export function VoiceMessage({ available }: { available: boolean }) {
  const status = useSyncExternalStore(subscribeVoice, voiceStatus)
  return <span role="status">{status || (!available && '此课堂暂无可用的有道发音。')}</span>
}

export function useVoiceRows(scope: string, available: boolean) {
  const region = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!available || !region.current || typeof IntersectionObserver === 'undefined') return
    let job: AbortController | undefined
    const visible = new Set<Element>()
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (isIntersecting) visible.add(target)
        else visible.delete(target)
      }
      job?.abort()
      job = new AbortController()
      void prefetchWords([...visible].slice(0, 30).map((row) => ({ id: row.getAttribute('data-voice-id')! })), job.signal)
    })
    for (const row of region.current.querySelectorAll('[data-voice-id]')) observer.observe(row)
    return () => { observer.disconnect(); job?.abort() }
  }, [scope, available])
  return region
}
