# stepx/test/fixtures —— 跨仓契约夹具

## mcp-tools.str-agent.json

**来源**：str-agent 仓（独立插件仓；本仓只读参照，不修改）的
`bench/baseline/tools.snapshot.json` —— 最新开发 master 的完整 MCP
`tools/list` 快照（当前 52 条，含 report / followup / review / intent 路由相关工具）。

**快照日期**：2026-12-20（base `c8390437065d85843447d034d56d1e8d5133bd77`，str-agent 1.4.2）

**用途**（两处共用同一份对照基准，避免各写一套）：

1. `test/mock-mcp-tools.js` —— mock MCP 桥的工具目录（HTTP 与 stdio 两种 mock 共用）：
   完整 52 条工具面用于发现与 opt-in 纪律验证；4 条数据工具委托宿主 DEV 替身执行，
   2 条 agent 工具在缺 `STRAGENT_API_KEY` 时给可读错误，其余工具只验证 `tools/list` 形状。
2. `test/contract-drift.js` —— 跨仓契约漂移检查的完整工具面基准；4 条旧数据金标另作稳定性存在性核对。

**刷新纪律**：本文件是插件工具面的快照，不得单方面改写（否则等于宿主自说自话）。
插件侧改了能力声明后：

```cmd
node stepx/test/contract-drift.js <str-agent 仓路径>
```

报出漂移 → 按插件完整快照逐字刷新本文件 → 再跑一次确认无漂移。
（路径随设备而异，故从命令行传入，不写死绝对路径。）
