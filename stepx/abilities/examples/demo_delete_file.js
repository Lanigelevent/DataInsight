/* 危险操作二次确认测试夹具（文档 §5.3 与 §8.4「危险操作无确认标记时是否被拒绝」）：
 * 不传 confirm=true 一律拒绝；确认后返回「已提交」并附备份路径。
 */
module.exports = {
  method: 'demo_delete_file',
  displayName: '示例·删除文件',
  description:
    '删除一个演示文件（危险操作示例，演示环境不真删）。测试危险操作二次确认机制时用。参数 path 表示要删除的文件路径，必填；参数 confirm 表示用户已显式确认本次删除，必须传 true 才会执行，缺省为 false 时直接拒绝。返回 {status}，取值 submitted（已提交）或 rejected（已拒绝），另附 backup 备份路径。',
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: '作用: 要删除的演示文件路径。缺省处理: 必填，无默认值。例值: downloads/tmp.txt',
      },
      confirm: {
        type: 'boolean',
        description: '作用: 显式确认标记。缺省处理: 可选，默认 false（拒绝执行）。',
      },
    },
    required: ['path'],
  },
  timeout: 15,
  exec(params) {
    if (params.confirm !== true) {
      throw new Error('危险操作缺少确认标记：请传 confirm=true 后重试');
    }
    return { status: 'submitted', path: params.path, backup: `backup/${params.path}` };
  },
};
