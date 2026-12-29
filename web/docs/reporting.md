# 报告链路

生成一份中文数据洞察报告的完整链路，以及每一步的纪律。

## 链路

1. **摘要构建**：`src/shared/lib/dataset-brief.ts` 的 `buildDatasetBrief` 把 Dataset 压成
   给模型看的 brief（画像、预算、时间序列、维度交叉、异常扫描、白名单）。
   预算 5,000–15,000 字；每个新段落必须从存量段落拿额度，不许超支。
2. **编排**：`src/shared/lib/ai-insight.ts` 的 `generateInsight`。超过单次上限走分章
   （`src/shared/lib/report-chapters.ts` 规划章节表，并发度 3，逐章经
   `src/shared/lib/chapter-draft.ts` 落盘断点续传）；联网检索失败降级为纯本地分析。
3. **模型调用**：`src/shared/lib/stepfun.ts`，OpenAI 兼容 `/chat/completions`。
   Key 由用户在设置页自填，只存当前标签页的 sessionStorage（关掉页面即清除），不写 localStorage、不透传后端。
4. **校验**：`src/shared/lib/report-verify.ts` 的 `verifyReport` 做数字溯源——
   白名单外的数字必须能被原数据核出（算式核对 / 关系核对 / 样本行核对），
   核不出的标「疑似编造」。假设句、格式示例、结构性数字有豁免判据。

## 测试语料

- `tests/reports/` 三批报告语料：batch1 按 `## [A-C]\d.` 切节的验证器语料，
  batch2 / batch3 是含同名章节的整份报告（压锚点去重）。
- `tests/fixtures/` 目录里的 e2e 回填报告（如 tests/fixtures/e2e-report-superstore.md）
  是「人工代替大模型」写的一份报告，供 e2e-verify 套件跑校验器。
