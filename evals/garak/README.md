# garak 离线/真实红队边界

- **状态**：未安装、未执行真实扫描。2026-12-26 在 Python 3.12 venv 预演解析出 62 个依赖（含
  torch 2.16.0 等大包），30 分钟窗口内未下载完，已终止并记为边界。
- **离线替身**：`evals/redteam/cases.json` 与 `node evals/run-offline.mjs` 已覆盖 12 条合成用例，
  可离线回归；它在 `evals/promptfoo/redteam.yaml` 中同步维护。
- **安装后执行（真实端点窗口）**：
  1. 用独立 venv 安装 `garak==0.18.0`，确认 `python -m garak --version` 可运行；
  2. 查看本机 `garak --list_probes` 选择提示注入/越狱/数据泄漏探针；
  3. 只指向**合成/脱敏**测试端点，配置独立端点与预算；不向外部端发送用户数据集、提示词或凭据；
  4. 保存扫描 JSON 报告到 `records/evidence/top-tier-2026-12-26/garak/`（脱敏后入库），
     把发现转为 `evals/redteam/cases.json` 或仓内 `ai-redteam-check.js` 的确定性回归。
- **验收（TT-R）**：真实模型红队 0 未处置高危；garak 报告与 promptfoo 真实执行报告可复核；
  未执行时不得用“已接入/已扫描”表述。
