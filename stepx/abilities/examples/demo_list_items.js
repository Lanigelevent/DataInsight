/* 分页与截断测试夹具（文档 §8.4「大结果截断与总量字段」条目 + §5.2 第 3 条）：
 * 模拟 1200 条存量数据，任何单次调用最多回 50 条，并带 total / returned 字段。
 * sort 字段专门用来测枚举越界的拒绝路径。
 */
module.exports = {
  method: 'demo_list_items',
  displayName: '示例·条目列表',
  description:
    '分页列出演示数据条目（大结果截断示例，库存 1200 条）。验证分页参数、返回上限与总量字段时用。参数 limit 表示单页条数，缺省为 10，最大 50；参数 offset 表示起始偏移，缺省为 0；参数 sort 表示排序方式，可选 id 或 name，缺省为 id。返回 {total, returned, offset, items}，total 为总量，returned 为本次实际返回条数。',
  inputSchema: {
    type: 'object',
    properties: {
      limit: {
        type: 'number',
        description: '作用: 单页条数。缺省处理: 未传按 10，上限 50。例值: 20',
      },
      offset: {
        type: 'number',
        description: '作用: 起始偏移。缺省处理: 未传按 0。',
      },
      sort: {
        type: 'string',
        enum: ['id', 'name'],
        description: '作用: 排序方式。缺省处理: 未传按 id。',
      },
    },
    required: [],
  },
  timeout: 15,
  exec(params) {
    const total = 1200;
    const offset = Math.max(0, params.offset ?? 0);
    const limit = Math.min(50, Math.max(1, params.limit ?? 10));
    const items = [];
    for (let i = 0; i < limit && offset + i < total; i++) {
      items.push({ id: offset + i + 1, name: `条目 ${offset + i + 1}` });
    }
    return { total, returned: items.length, offset, items };
  },
};
