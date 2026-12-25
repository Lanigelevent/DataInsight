# 复刻指引（新机器上把工程跑起来）

## 前置

- Node >= 20.19.0（`node --version` 确认）。
- bash（跑 `tests/run.sh`）；Windows / 无 bash 环境用 `node tests/run.mjs`，行为等价。

## 步骤

1. 还原源码后先装依赖：`npm install`。
2. 类型检查：`npm run typecheck`（tsc --noEmit，0 错误才算过）。
3. 测试样本不在仓库里时，按 `scripts/build-test-fixtures.mjs` 头部注释的来源 URL
   下载公开数据集并重建 `tests/sample/`；报告语料用 `scripts/build-test-reports.mjs` 重建。
4. 契约基线可由代码重新生成（不要手写）：
   用 tests/run.sh 里的 esbuild 命令打包三个 contract 套件后以 dump 模式运行：

   ```bash
   node .test-build/contract.cjs dump          # → tests/baseline/label-baseline.json
   node .test-build/brief-contract.cjs dump    # → tests/baseline/brief-baseline.json
   node .test-build/analysis-contract.cjs dump # → tests/baseline/analysis-baseline.json
   ```

5. 全量回归：`node tests/run.mjs`（或 `npm test`）。跑完汇总"通过 N，失败 0，跳过 M"（外部夹具缺席的套件计入跳过，不冒充通过）。

## 新增一个页面

示例：新建 `src/app/pages/XxxPage.tsx`，然后挂到 `src/app/App.tsx` 的路由表——
不要在组件里内联定义页面。标题用 `usePageTitle` 注册，外壳会按需渲染顶栏。
