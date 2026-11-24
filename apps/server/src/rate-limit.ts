// 内存滑动窗口登录限流器：防止公网暴露后被暴力破解登录密码。
export function createLoginLimiter(options: { maxFailures?: number; windowMs?: number } = {}) {
  const maxFailures = options.maxFailures ?? 15
  const windowMs = options.windowMs ?? 15 * 60 * 1000
  const buckets = new Map<string, number[]>()

  function prune(key: string, now: number) {
    const cutoff = now - windowMs
    const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff)
    if (recent.length) buckets.set(key, recent)
    else buckets.delete(key)
    return recent
  }

  return {
    isBlocked(key: string, now = Date.now()) {
      return prune(key, now).length >= maxFailures
    },
    recordFailure(key: string, now = Date.now()) {
      const recent = prune(key, now)
      recent.push(now)
      buckets.set(key, recent)
      // 防止恶意构造大量不同 key 导致内存增长
      if (buckets.size > 10_000) {
        const oldestKey = buckets.keys().next().value
        if (oldestKey) buckets.delete(oldestKey)
      }
    },
    clear(key: string) {
      buckets.delete(key)
    },
  }
}
