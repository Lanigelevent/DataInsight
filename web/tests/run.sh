#!/bin/bash
# =============================================================================
# 回归测试入口：把全部套件打包成 node 可执行文件后逐个跑。
#
# 为什么用 esbuild 打包而不是 ts-node / vitest：套件 import 的是**工程源码**
# （src/shared/lib/*.ts，带 @/ 别名），且要用 `--define:import.meta.env` 把
# DEV 置为 false（否则 import.meta.env.DEV 在 node 下直接抛）。esbuild 一条
# 命令同时解决别名、TS、env 三件事（package.json 已显式声明 devDependency）。
# 注：Windows 推荐用 `node tests/run.mjs`（npm test 默认入口）。
#
# 用法：
#   npm test                 # 全量
#   npm test -- <关键字>      # 只跑名字含关键字的套件，如 npm test -- verify
# =============================================================================
set -u
cd "$(dirname "$0")/.."        # → 仓库根，套件里的相对路径 sample/ 才找得到

FILTER="${1:-}"
OUT=.test-build                # 打包产物，gitignore 掉
mkdir -p "$OUT"

pass=0; fail=0; skip=0; failed=(); skipped=()
for src in tests/suites/*-entry.ts; do
  name=$(basename "$src" -entry.ts)
  # 支持按关键字过滤：npm test -- <词>
  if [ -n "$FILTER" ] && [[ "$name" != *"$FILTER"* ]]; then continue; fi

  # 默认 cjs；顶层 await 的（superstore 那批用 await 读 xlsx）回退 esm
  outfile="$OUT/$name.cjs"
  # --loader:.svg=dataurl 是给页面套件用的：DataPage 静态 import 了空态插图，
  # node 下没有 svg loader 会直接打包失败。text 足够——测试只把它当字符串。
  if ! npx esbuild "$src" --bundle --platform=node --format=cjs \
       --outfile="$outfile" --define:import.meta.env='{"DEV":false}' \
       --inject:tests/say.ts --loader:.svg=dataurl --log-level=error 2>"$OUT/.berr"; then
    if grep -q 'Top-level await' "$OUT/.berr"; then
      outfile="$OUT/$name.mjs"
      npx esbuild "$src" --bundle --platform=node --format=esm \
        --outfile="$outfile" --define:import.meta.env='{"DEV":false}' \
        --inject:tests/say.ts --loader:.svg=dataurl --log-level=error 2>>"$OUT/.berr" || { echo "🔧 $name 打包失败"; head -3 "$OUT/.berr"; fail=$((fail+1)); failed+=("$name"); continue; }
    else
      echo "🔧 $name 打包失败"; head -3 "$OUT/.berr"; fail=$((fail+1)); failed+=("$name"); continue
    fi
  fi

  result=$(node "$outfile" 2>&1); code=$?
  # 输出里出现 ✗ 或 FAIL: 也算失败——那是套件内的行内报告标记
  if [ $code -eq 0 ] && echo "$result" | grep -q '^跳过：'; then
    skip=$((skip+1)); skipped+=("$name")
  elif [ $code -ne 0 ] || echo "$result" | grep -qE '✗|FAIL:'; then
    fail=$((fail+1)); failed+=("$name")
    echo "❌ $name (exit $code)"; echo "$result" | tail -10 | sed 's/^/    /'
  else pass=$((pass+1)); fi
done

echo ""; echo "======== 通过 $pass，失败 $fail，跳过 $skip ========"
[ ${#failed[@]} -gt 0 ] && echo "失败：${failed[*]}"
[ ${#skipped[@]} -gt 0 ] && echo "跳过（外部夹具不在交接包内）：${skipped[*]}"
# 清理打包产物，别让它们进 git
rm -rf "$OUT"
[ $fail -eq 0 ]
