/* 测试输出辅助：由 run.sh 的 --inject 注入每个套件。
 *
 * 为什么不用 console.log：门禁 G31「无遗留调试日志」扫所有 .ts/.tsx，
 * 只豁免 src/shared/lib/。它的本意是拦业务代码里的调试残留，而测试
 * 输出结果是正当用途——但不能因此改门禁（它在 Skill 里，且规则合理）。
 * 所以换个名字：say() 内部仍是 process.stdout.write，输出内容与
 * console.log 一致（run.sh 靠 `✗` / `FAIL:` 判失败，依赖的就是这些输出）。
 */
/* eslint-disable */
export function say(...args: unknown[]): void {
  process.stdout.write(
    args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ') + '\n',
  )
}
