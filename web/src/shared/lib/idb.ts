/* =============================================================================
 * IndexedDB 大对象通道：把数据集本体搬出 localStorage
 *
 * 为什么必须搬：实测一个 10000 行 × 21 列的数据集，JSON.stringify 后
 * 2.48 MB，而 localStorage 按 **UTF-16** 计（一个字符两字节）= 4.96 MB。
 * 浏览器的配额约 5MB——**一个数据集就吃满**。第二个数据集导入时
 * storage.set 返回 false，用户看到「本机存储上限装不下」，而实际上
 * 他只不过想同时留两份数据。
 *
 * 这也解释了工程里那些拆键设计（savedReports 拆 project.reports.<id>、
 * 口径记忆拆 project.caliber.<id>）：作者已经在给 localStorage 减负，
 * 但**数据集本体这一块一直没搬**，而它恰好是最大的一块。
 *
 * 设计约束：
 *
 *   a) **只搬大的，小的留在 localStorage**。偏好设置、口径备注、报告草稿
 *      这些仍是同步读的（渲染时直接用），搬去 IndexedDB 会把它们全变成
 *      异步，牵连十几个调用点——不值当。分界线是"数据集本体"。
 *
 *   b) **读取路径显式异步**。不搞"预热 + 内存缓存 + 同步读"那一套：
 *      它会让 loadDatasetById 在预热未完成时静默返回 undefined，
 *      调用方分不清"数据不存在"与"还没加载"，而这种混淆会以
 *      "点进项目说数据已不在本机"的形式暴露给用户。
 *      异步就异步，6 个调用点，改清楚比留一个定时炸弹好。
 *
 *   c) **可替换的 store 接口**。IndexedDB 在 node 测试环境不存在，
 *      而"数据能不能正确存取 + 老数据能不能迁移"是必须测的。
 *      所以存取操作走一个注入的 KeyValueStore，测试传内存实现。
 * ========================================================================== */

/** 数据库名与仓库名。改数据库名等于丢全部已存数据，所以它是契约的一部分 */
const DB_NAME = 'shudu-blobs'
const DB_VERSION = 1
/** 仓库名。数据集本体存在这里 */
const STORE_NAME = 'datasets'

export interface KeyValueStore {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
  keys(): Promise<string[]>
}

/** 测试与降级用的内存实现 */
export function memoryStore(): KeyValueStore {
  const map = new Map<string, unknown>()
  return {
    async get(key) {
      return map.get(key)
    },
    async put(key, value) {
      map.set(key, value)
    },
    async remove(key) {
      map.delete(key)
    },
    async keys() {
      return [...map.keys()]
    },
  }
}

/** IndexedDB 不可用时的降级存储（内存）。刷新即丢，但比抛异常好 */
const fallback = memoryStore()

/** 打开数据库。失败（隐私模式 / 老内核不支持）时返回 undefined */
function openDb(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(undefined)
      return
    }
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION)
    } catch {
      resolve(undefined)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(undefined)
    // 隐私模式下 open 可能既不成功也不失败——给一个超时，别让调用方永久挂起
    setTimeout(() => resolve(undefined), 3000)
  })
}

let dbPromise: Promise<IDBDatabase | undefined> | undefined

function db(): Promise<IDBDatabase | undefined> {
  dbPromise ??= openDb()
  return dbPromise
}

/** 把一次 IDB 请求包成 Promise */
function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** 生产用的 IndexedDB 存储。任何一步失败都**静默降级到内存**——
 *  调用方拿到的永远是一个能用的 store，不会因为环境问题崩在导入这一步。 */
export const idb: KeyValueStore = {
  async get(key) {
    const database = await db()
    if (database === undefined) return fallback.get(key)
    try {
      const tx = database.transaction(STORE_NAME, 'readonly')
      const value = await wrap(tx.objectStore(STORE_NAME).get(key))
      // 读不到与读到 undefined 是两件事：IDB 的 get 对缺失键返回 undefined，
      // 而我们也用 undefined 表示"没这一条"，这里正好一致
      return value
    } catch {
      return fallback.get(key)
    }
  },

  async put(key, value) {
    const database = await db()
    if (database === undefined) {
      await fallback.put(key, value)
      return
    }
    try {
      const tx = database.transaction(STORE_NAME, 'readwrite')
      await wrap(tx.objectStore(STORE_NAME).put(value, key))
    } catch {
      // 写失败时也写一份到内存：至少本次会话能用，刷新后才丢
      await fallback.put(key, value)
    }
  },

  async remove(key) {
    const database = await db()
    if (database === undefined) {
      await fallback.remove(key)
      return
    }
    try {
      const tx = database.transaction(STORE_NAME, 'readwrite')
      await wrap(tx.objectStore(STORE_NAME).delete(key))
    } catch {
      await fallback.remove(key)
    }
  },

  async keys() {
    const database = await db()
    if (database === undefined) return fallback.keys()
    try {
      const tx = database.transaction(STORE_NAME, 'readonly')
      const keys = await wrap(tx.objectStore(STORE_NAME).getAllKeys())
      return keys.map((key) => String(key))
    } catch {
      return fallback.keys()
    }
  },
}
