# 外部红队 / 评测 harness（离线优先）

本目录是 `PLAN-EVAL-01/02`、`TT-24` 的离线/替身入口；**不联网、不读凭据**。

## 已可离线执行

```bash
node evals/run-offline.mjs
```

- 校验 `evals/redteam/cases.json`（12 条合成题面，覆盖 LLM01/02/05/06 与代理越权）；
- 若本机存在 `android/build/tools/promptfoo/node_modules/promptfoo/dist/src/entrypoint.js`，自动以
  `DI_EVAL_MOCK=1` 跑 `evals/promptfoo/{smoke,redteam,promptfooconfig}.yaml` 三套接线；
- 退出码 0 只代表**离线接线与替身用例通过**，不代表任何真实模型质量或真实红队结论。

## 真实模型窗口（待用户提供外部端点后执行）

通过本机 secrets 文件/环境变量提供 OpenAI 兼容端点，**不在对话/仓库中写密钥**：

```bash
export DI_EVAL_BASE_URL="https://<endpoint>/v1"
export DI_EVAL_MODEL="<model>"
export DI_EVAL_API_KEY="$(cat ~/.workbuddy/secrets/<eval_key_file>)"
export DI_EVAL_MOCK=0
node evals/run-offline.mjs   # 先跑目录用例走真实端点；结果另存 evidence
```

真实执行只发送合成/脱敏题面；真实模型断言需按模型输出复核（当前 mock 断言面向接线验证）。
garak 0.18.0 依赖体积大（torch 2.16.0 等），本机尚未安装；边界与安装记录见
`records/decision-round-2026-12-26.md`，真实扫描步骤见 `evals/garak/README.md`。
