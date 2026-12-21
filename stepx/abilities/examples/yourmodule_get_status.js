/* 文档 §8.1 参考实现中的示例能力，保留原样，作为最小可用样例 */
module.exports = {
  method: 'yourmodule_get_status',
  displayName: '示例·模块状态',
  description: '查询模块当前状态。无参数，返回 running 或 idle。',
  inputSchema: { type: 'object', properties: {}, required: [] },
  timeout: 15,
  exec() {
    return { status: 'running' };
  },
};
