# 数读

导入一份表格（CSV / Excel / ODS / Numbers / JSON / 粘贴文本），App 在本机做统计分析，把统计摘要交给大模型生成中文数据洞察报告。全部计算在本地完成，只有生成报告那一步调模型；报告会做数字溯源校验（白名单外的数字必须能被原数据核出）。

目标用户是**需要快速看懂一份表格、又不熟悉写代码的业务人员**。产品上有一条贯穿始终的约定：**每个数字都要说清出处**——占比要写分母（"占本组"还是"占全体"）、均值要成对给（该组 vs 全体）+ 样本量、结论要能追到原始行号、口径变了要说明（"扣除了退货"）。数据只存本机：数据集本体在 IndexedDB，偏好与小件在 localStorage（见 docs/storage.md）。

## 技术栈（版本不可随意升级）

```
React 19.3 + TypeScript 5.9 + Vite 6.4（必须 6.x）+ Tailwind 3.4（必须 3.x）
路由 HashRouter（WebView 无服务端路由，history 模式刷新会 404）
图标 lucide-react（只能具名导入，不许 import * as）
Excel: xlsx 0.20.3（官方 CDN tarball，lockfile 钉 integrity）    Word: mammoth 1.13.0    视频: xgplayer 3.0.26（锁死）
Node >= 20.19.0
```

**没有的东西同样重要**：没有状态管理库、没有 UI 组件库、没有通用 HTTP 客户端（平台后端 `@supabase/supabase-js` 为可选依赖，仅在注入 `VITE_SUPABASE_ANON_KEY` 时启用，`capability.json` 默认 `supabase:false`）、没有图表库（图表是手写实现，见 `src/shared/ui/charts/LineChart.tsx`）、没有测试框架（esbuild 打包 + node 直接跑）。判断标准是"这件事用小脚本能不能在 100 行内做完"——能就别引库。

## 目录结构

```
src/
├── app/          App UI：src/app/main.tsx（入口）→ src/app/App.tsx（路由）→ 4 个页面
│                 src/app/pages/DataPage.tsx（数据导入）
│                 src/app/pages/ProjectDetailPage.tsx（分析工作区）
│                 src/app/layout/AppShell.tsx（外壳）、PageTitle.tsx（标题注册）
│                 src/app/components/（分析结果的可视化块：YoYBlock、CrossTabBlock 等）
├── shared/
│   ├── lib/      39 个纯逻辑文件：src/shared/lib/csv.ts（表格解析）、
│   │             src/shared/lib/dataset.ts（统计）、src/shared/lib/dataset-brief.ts（摘要）、
│   │             src/shared/lib/ai-insight.ts（AI 编排）、src/shared/lib/report-verify.ts（溯源校验）、
│   │             src/shared/lib/stepfun.ts（模型调用）、src/shared/lib/storage.ts（本地存储）
│   ├── ui/       通用组件：src/shared/ui/Markdown.tsx、src/shared/ui/ReportToc.tsx、
│   │             src/shared/ui/charts/（手写图表）
│   ├── hooks/    React hooks
│   ├── bridge/   原生能力桥接：src/shared/bridge/index.ts（浏览器里自动回落 mock）
│   ├── native/   安全区 src/shared/native/safe-area.ts、视口单位 polyfill
│   └── styles/   src/shared/styles/tokens.css（唯一色值来源）+ globals.css
tests/
├── suites/       188 个套件，每个是 tests/suites/*-entry.ts，可独立 node 跑（其中 20 套依赖仓库外业务 xlsx 夹具：默认跳过并登记在 run.mjs 的跳过白名单；设 `DI_WEB_ATTACHMENT_XLSX` 或把该文件放到 `tests/fixtures/external/` 目录（文件名 `26098215-地下空间三区一段汇总表.xlsx`）后可实跑）
├── sample/       57 个文件（真实公开数据集 + 手写边界样本）
├── reports/      3 批报告语料（校验器与 Markdown 渲染的输入）
├── baseline/     3 份契约基线（label / brief / analysis）
├── run.mjs       默认 runner（node，跨平台；打包失败与夹具缺席分开计数）
└── run.sh        兼容 runner（bash 环境，同样分开计数）
```

依赖方向：`app → shared` 可以，`shared → app` 禁止。

## 快速开始

```bash
npm install
npm run typecheck     # 188 个套件之外，类型单独查
npm run dev           # 开发预览 http://127.0.0.1:5173
npm test              # 全量：node tests/run.mjs（188 个套件；打包失败/夹具缺席分别计数）
node tests/run.mjs <关键字>  # 只跑名字含关键字的套件
```

`npm run build` 通过**不代表**类型没问题——类型检查是刻意拆出去的（省构建时间）。**不要并发跑两个测试**：它们共用 `.test-build/` 放打包产物，并发时汇总会虚报通过数。

## 八条铁律（违反了会被测试或门禁拦下）

1. **颜色只写在 `src/shared/styles/tokens.css`**。组件里禁止 `#hex` / `rgb(...)` 字面值。新增颜色：先加 token → 在 tailwind.config.js 挂载 → 用 `bg-x`。
2. **不写 `dark:` 变体、不做配色切换**。本工程只有一套配色。
3. **类名不要动态拼**：`bg-${color}-500` 会让 Tailwind 扫不到而静默丢类。用完整的字面量加对象映射。
4. **原生能力只经 `@/shared/bridge`**，不要在业务代码里直接访问壳对象。浏览器里会自动回落 mock 并在终端提示。
5. **高度用 `dvh` 不用 `100vh`**（移动 WebView 的地址栏会算错）。行内样式绕过构建期重写也不行。
   5b. **源码里不放控制字符**。拿 NUL 之类的字符当分隔符看着聪明，代价是整个文件对 grep/diff 变成 binary file matches。
6. **新页面必须挂到 `src/app/App.tsx` 的路由表**，不要在组件里内联定义页面。
7. **每个数字说清出处**（见上文）。这是产品约定，也是最多测试覆盖的地方。
8. **正则不用 lookbehind**，`lucide-react` 只用具名导入，API Key 只存当前标签页的 sessionStorage（关掉页面即清除，不写 localStorage），不透传任何后端、不在源码里硬编码。

## 契约基线

`tests/baseline/` 里有三份基线：`label-baseline.json`（报告可引用数字）、
`brief-baseline.json`（摘要全文）、`analysis-baseline.json`（分析输出）。
改 `src/shared/lib/` 里任何被基线覆盖的函数之前，先跑对应 contract 套件；
"重构不改行为"的唯一可信证据是基线逐字节一致。样本缺失时按
`scripts/build-test-fixtures.mjs` 与 `scripts/build-test-reports.mjs` 重建（含来源 URL）。

## 当前状态

- 188 个套件：168 套实跑全绿 + 20 套因外部业务 xlsx 夹具缺席显式跳过（白名单在 tests/run.mjs，白名单外跳过判红；Windows 上经 tests/run.mjs 验证）
- `capability.json` 全 false：没接后端、没登录、没支付、没管理后台
