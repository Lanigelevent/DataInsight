# 存储口径

数据只存本机，分两层：

- **数据集本体走 IndexedDB**（`src/shared/lib/idb.ts`，库 `shudu-blobs`，store `datasets`）。
  一个 10000 行 × 21 列的数据集 JSON 序列化后约 2.5 MB，localStorage 按 UTF-16 计
  很容易吃满 5 MB 配额，所以本体单独放 IndexedDB，读取显式异步。
- **偏好与小件走 localStorage**（`src/shared/lib/storage.ts`，统一 `app.` 前缀）：
  项目索引、报告、口径备注、行业/类型/风格偏好。
  写入返回是否真的落盘，调用方必须把配额失败告诉用户。
- **API Key 只走当前标签页的 sessionStorage**（键 `app.stepfun.apiKey`，关掉页面即清除），
  不写 localStorage；旧版留在 localStorage 的 `app.stepfun.apiKey` 在首次读取时迁入本会话并立刻删除。

IndexedDB 在 node 测试环境不存在：存取走可注入的 `KeyValueStore` 接口
（`src/shared/lib/idb.ts` 的 `memoryStore`），测试传内存实现。

## 导入

表格解析在 `src/shared/lib/csv.ts`（分隔文本，自动探测分隔符）与
`src/shared/lib/table-file.ts`（xlsx / docx 等容器格式）。超过 10000 行截断并标记，
全量统计（`computeFullStats`）在导入时一次算好固化——截断后的行不参与"全量结论"。
