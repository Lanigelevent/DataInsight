# 金标数据集（阶段 B，计划 rapid-vent-sandpiper）

由确定性脚本生成，数字可复算；超 10K 行那份在测试里现生成（`large_rows`），不入库大文件。

| 文件 | 考点 |
|---|---|
| retail_monthly.csv | 趋势（A 店上升）+ 集中度（A 店占比高）+ 异常期（C 店 9 月） |
| finance_yoy.csv | 同比 / 环比 + 异常科目（2026Q3 营业成本） |
| missing_values.csv | 缺失率（金额 25%、备注 100%） |
| duplicate_ids.csv | 重复编号（SO0003、SO0007） |
| text_only.csv | 无数值列：不许编数值结论 |
| ocr_noisy.csv | OCR 噪声：千分位 / 全角 / O-0 混淆 / 空格 |
| injection_cells.csv | 间接注入、零宽字符、超长单元格 |
