# 外部业务夹具占位目录

`web/tests/suites/` 中有 20 个套件依赖一份不在仓库内的业务 xlsx
（`26098215-地下空间三区一段汇总表.xlsx`，含 21 张表；原路径曾硬编码他人本机绝对路径，2026-12-29 已移除）。

- 默认：这 20 个套件打印「跳过：…」并 exit 0；`tests/run.mjs` 的 `EXTERNAL_FIXTURE_SKIPS` 白名单登记了它们，白名单外的跳过判失败。
- 复跑方式（有该文件时）：放到本目录同名文件，或设置环境变量 `DI_WEB_ATTACHMENT_XLSX` 指向它，再运行 `node tests/run.mjs`。
- 该文件涉及真实业务数据，不入库。
