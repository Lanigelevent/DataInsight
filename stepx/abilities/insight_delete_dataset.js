/* DataInsight · 显式删除本机数据集（第十二条产品能力，决策见 docs/03-decisions/DECISIONS.md D-025）
 *
 * 为什么必须有它（D7-T-OPT-6 ②）：数据集落盘后唯一"少一份"的途径是等 LRU 淘汰（上限
 * DATAINSIGHT_MAX_DATASETS），于是"我不想要这份数据了"在能力面上没有出口——用户要么
 * 手工去数据集目录里删文件（绕过所有口径，且服务已把内容读进缓存），要么什么都不做。
 * 只读的数据涉及隐私与磁盘占用，删除是一条**必须存在**的能力，而不是一条危险能力。
 *
 * 三条设计约束：
 *   1) 只需要 datasetId（加一个显式确认），不需要名称、时间等第二样信息——否则
 *      "手里只有编号"的调用方反而删不掉自己的数据；
 *   2) 返回时**盘上已经没有了**：同步删除，而不是"标记待删、下次淘汰"；
 *   3) 说清删掉的到底是什么（完整数据集 / 读不出的坏文件 / 进程没认过但盘上确有的文件），
 *      并把"没找到"与"删好了"分开放（M3-C-023：取不到 ≠ 空 ≠ 正常）。
 * 不可逆性由契约层的 riskLevel:"high" + 运行时确认闸门兜住（stepx/contract §3 规则 5），
 * 能力自身再检查一遍——声明与自保两处都成立，换任何传输通道（HTTP / MCP）都拦得住。
 * riskLevel=high 要求调用方同时传 confirm=true 和 confirmId=datasetId（亲手写出目标编号，
 * 防止复制粘贴 confirm 误删，D5-T-197 三级风险体系）。
 */
const { removeDataset, storeStatus, datasetSummaries } = require('../lib/datasets')

const ID_SHAPE = /^ds_[0-9a-f]{12}$/

const KIND_LABEL = {
  readable: 'dataset', // 一份完整可读的数据集
  unreadable: 'unreadable-file', // 盘上有文件但读不出（损坏 / 非本格式）
  'file-only': 'orphan-file', // 本进程没把它认成数据集，但盘上确有该编号的文件
}

module.exports = {
  method: 'insight_delete_dataset',
  displayName: '删除数据集',
  surface: 'builtin',
  description:
    '删除本机的一份数据集（删除数据集/清理数据/移除不再需要的表格，回答「把这份删掉」「腾出数据集上限」）：某份导入的数据不再需要、数据集已用满上限（DATAINSIGHT_MAX_DATASETS）想主动清掉旧的、或有一个读不出的坏文件卡在盘点名单里时用。只需要数据集编号——不需要名称、导入时间等第二样信息；不知道编号先用 insight_list_datasets 列出本机数据集（其 store.dir 就是文件所在目录）。参数 datasetId 表示要删除的数据集编号（形如 ds_1a2b3c4d5e6f），必填；参数 confirm 表示已知删除不可逆的显式确认标记，必填且必须是布尔 true——不是 true（含字符串 "true"）或没传时一律拒绝执行、什么都不删（契约 §3 规则 5：危险操作无确认标记必须拒绝）；参数 confirmId 是高危操作的二次防线（riskLevel=high，D5-T-197），必须传为与 datasetId 完全相同的编号——亲手写出目标编号，防止复制粘贴 confirm 误删。返回 {deleted, datasetId, name, rows, columns, removedKind, fileRemoved, freedBytes, remaining, store, note}：deleted 恒为 true（没删成时走错误而不是返回半成品），datasetId 是刚删除的编号，name/rows/columns 是被删数据集的名称与体量（仅 removedKind=dataset 时有值，读不出的那份给 null——没有可信数字就不编），removedKind 说明删掉的是哪一类东西（dataset 完整数据集 / unreadable-file 读不出的落盘文件 / orphan-file 本进程没认过但盘上确有的文件），fileRemoved 表示盘上文件是否真的删掉了（仅内存模式 DATAINSIGHT_PERSIST=0 必为 false），freedBytes 是该文件字节数、没有文件为 null，remaining 是删除之后本机还剩多少份可读数据集（与 store.datasets 同一次读数），store 与 insight_list_datasets 同形（dir/persist/max/datasets/unreadable/unreadableIds/lastWriteError），note 是口径说明。删除是同步动作：本调用返回时盘点里已经不出现它、盘上文件已经消失，因此上限当场腾出一个名额。恢复途径是重新导入同一份表格——datasetId 由内容决定，同一内容会回到同一编号（原始表格若已丢失则无法恢复）。错误路径都点名说明：编号格式不对 / 没传确认标记 / confirmId 与 datasetId 不匹配 / 数据集不存在（既不在内存也不在盘上，附当前数据集目录与是否仅内存）/ 盘上文件删不掉（内存副本已清但文件仍在，附真实报错与重试办法）。',
  keywords: ['删除数据集', '清理数据', '移除数据集', '删掉', '不要了', '腾出上限'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 要删除的数据集编号（ds_ + 12 位十六进制）。缺省处理: 必填，不传报错。例值: ds_1a2b3c4d5e6f',
      },
      confirm: {
        type: 'boolean',
        description:
          '作用: 不可逆删除的显式确认标记，必须是布尔 true。缺省处理: 必填；未传或为 false 时拒绝执行、什么都不删。例值: true',
      },
      confirmId: {
        type: 'string',
        description:
          '作用: 高危操作的二次防线（riskLevel=high，D5-T-197），必须传为与 datasetId 完全相同的编号——亲手写出目标编号，防止复制粘贴 confirm 误删。缺省处理: 必填；与 datasetId 不匹配时拒绝执行。例值: ds_1a2b3c4d5e6f',
      },
    },
    required: ['datasetId', 'confirm', 'confirmId'],
  },
  timeout: 15,
  execType: 'LOCAL',
  riskLevel: 'high',
  idKey: 'datasetId',
  confirmRequired: true, /* 向后兼容：旧调用方只看 confirmRequired 也知这是危险操作 */
  exec(params) {
    const id = params.datasetId
    if (typeof id !== 'string' || !ID_SHAPE.test(id)) {
      throw new Error(
        `数据集编号格式不对：${JSON.stringify(id)}（要求 ds_ 加 12 位十六进制）。` +
          '不知道编号就先用 insight_list_datasets 列出本机数据集，别手工拼编号',
      )
    }
    // 自保一遍：运行时闸门按声明拦（server 与宿主共用），但换传输通道时这条 exec 仍是最后一道
    if (params.confirm !== true) {
      throw new Error(
        `删除数据集 ${id} 是不可逆操作：请把参数 confirm 传布尔 true 再调用一次` +
          `（本次收到的是 ${JSON.stringify(params.confirm)}）。这不是格式检查，是要调用方确实知道删了就删不回来`,
      )
    }
    /* 高危二次防线（D5-T-197）：confirmId 必须与 datasetId 完全一致——调用方亲手写出目标编号，
     * 防止复制粘贴 confirm 误删。运行时闸门已查过，exec 内再查一遍是换通道也拦得住。 */
    if (typeof params.confirmId !== 'string' || params.confirmId !== id) {
      throw new Error(
        `删除数据集 ${id} 是高危操作（riskLevel=high）：参数 confirmId 必须传为与 datasetId 完全相同的编号` +
          `（本次收到的是 ${JSON.stringify(params.confirmId)}）。` +
          '高危操作要调用方亲手写出目标编号，防止复制粘贴 confirm 误操作',
      )
    }
    const before = datasetSummaries().find((d) => d.datasetId === id)
    const result = removeDataset(id)
    const store = storeStatus()
    if (result.found === null && !result.fileRemoved) {
      const where = store.persist
        ? `数据集目录：${store.dir}`
        : '当前 DATAINSIGHT_PERSIST=0，数据集只存在本进程内存里，重启即丢'
      throw new Error(
        `数据集不存在：${id}（内存里没有，盘上也没有该编号的文件；${where}）。` +
          '可先用 insight_list_datasets 列出本机数据集核对编号——本能力只删点名的那一个编号',
      )
    }
    if (result.fileError) {
      throw new Error(
        `数据集 ${id} 的内存副本已清掉，但盘上文件删不掉：${result.fileError}。` +
          `文件仍是 ${store.dir} 里的 ${id}.json（关闭正在占用它的程序后再调一次本能力，` +
          '第二次会走"只删文件"的路径）。在它被删掉之前，重启服务仍可能把这份数据读回来',
      )
    }
    const kind = KIND_LABEL[result.found] || 'orphan-file'
    return {
      deleted: true,
      datasetId: id,
      name: kind === 'dataset' && before ? before.name ?? null : null,
      rows: kind === 'dataset' && before ? before.rows : null,
      columns: kind === 'dataset' && before ? before.columns : null,
      removedKind: kind,
      fileRemoved: result.fileRemoved,
      freedBytes: result.freedBytes,
      remaining: store.datasets,
      store: {
        dir: store.dir,
        persist: store.persist,
        max: store.max,
        datasets: store.datasets,
        unreadable: store.unreadable,
        unreadableIds: store.unreadableIds,
        lastWriteError: store.lastWriteError,
      },
      note:
        '删除是同步的：返回时盘点里已不再出现它、盘上文件已消失，数据集上限当场腾出一个名额；' +
        '重新导入同一份表格会回到同一个 datasetId，因此可恢复的前提是原始表格还在',
    }
  },
}
