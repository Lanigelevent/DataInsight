const PREFIX = 'app.'

/**
 * 业务数据的轻量持久化：WebView / 浏览器里的 localStorage（容量约 5MB，
 * 超限抛 QuotaExceededError）。同步 API 语义，业务层不用处理异步分支。
 *
 * 注意：这是「非敏感、可丢」的本地缓存。需要跨设备同步的数据必须走后端接口。
 */
export const storage = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = window.localStorage.getItem(PREFIX + key)
      if (raw === null) return fallback
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  },

  /**
   * 写入并回报是否真的落盘。配额超限 / 隐私模式时返回 false——
   * 调用方必须把这个结果告诉用户（静默失败会让用户以为数据已保存，
   * 刷新后没了却查不到原因）。
   */
  set(key: string, value: unknown): boolean {
    try {
      window.localStorage.setItem(PREFIX + key, JSON.stringify(value))
      return true
    } catch {
      return false
    }
  },

  remove(key: string): void {
    try {
      window.localStorage.removeItem(PREFIX + key)
    } catch {
      // ignore
    }
  },

  /**
   * 删掉某个前缀下的全部键，返回删了几条。
   *
   * prefix 是**完整前缀**（含 `app.`），因为调用方要删的往往是另一批键
   * （如旧版遗留的 `shudu.*`）。
   *
   * 为什么需要：「清除本机数据」要能真的清干净，而按 id 删只能删"还想得起 id"的
   * 那些。中断的生成会留下孤儿草稿（实测每份 159KB），用户改几次偏好就攒一批，
   * 不按前缀扫就永远扫不到。
   */
  removeByPrefix(prefix: string): number {
    const doomed: string[] = []
    try {
      const store = window.localStorage
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i)
        if (key !== null && key.startsWith(prefix)) doomed.push(key)
      }
      for (const key of doomed) store.removeItem(key)
    } catch {
      // 遍历被禁用（隐私模式）：删不了就算了，不抛
    }
    return doomed.length
  },
}
