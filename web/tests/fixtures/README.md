# tests/fixtures/

- `e2e-prompt-*.md` 与 `longreport-*.md` 由套件自身 dump 生成（e2e-entry / longreport-entry）。
- `e2e-report-superstore.md` 与 `longreport-chapter3.md` 是给 e2e-verify / verify-chapter
  用的「人工代替大模型」回填报告。原环境的手写版本不在交接包内，现行文件由
  `scripts/build-test-reports.mjs` 按重建夹具的摘要白名单动态合成。
