#!/usr/bin/env bash
# 非交互冒烟：产物 + 架构 + 启动日志 + 两种字体加载断言
set -uo pipefail
ROOT="$1"; PANIM="$2"; ENG="$3"; PLUG="$4"
UNAME_S="$(uname -s)"
fail=0
ok() { echo "  [PASS] $*"; }
bad() { echo "  [FAIL] $*"; fail=1; }

echo "== 1. 产物 =="
[ -x "$ENG" ] && ok "engine 存在" || bad "engine 缺失"
[ -f "$PLUG" ] && ok "plugin 存在" || bad "plugin 缺失"
[ -f "$ROOT/src/frames.h" ] && ok "frames.h 存在" || bad "frames.h 缺失"

echo "== 2. 架构 =="
if [ "$UNAME_S" = "Darwin" ]; then
    file "$ENG" | grep -q 'arm64\|x86_64' && ok "engine 是 Mach-O" || bad "engine 架构异常"
else
    file "$ENG" | grep -q ELF && ok "engine 是 ELF" || bad "engine 架构异常"
fi

echo "== 3. 启动日志 =="
LOG="$ROOT/tmp/smoke.log"; rm -f "$LOG"
( cd "$PANIM" && exec "$ENG" "$PLUG" ) > "$LOG" 2>&1 &
PID=$!
cleanup() {
    kill "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 1' INT TERM
for i in {1..80}; do
    kill -0 "$PID" 2>/dev/null || break
    if grep -q 'iosevka-regular.ttf' "$LOG"; then
        sleep 0.3
        break
    fi
    sleep 0.1
done
kill -0 "$PID" 2>/dev/null && ok "引擎正在运行" || bad "引擎提前退出"
grep -q "Device initialized successfully" "$LOG" && ok "设备初始化成功" || bad "未见设备初始化"
grep -Eiq "NotoSansSC-subset.ttf.*success" "$LOG" && ok "中文字体加载成功" || bad "未见中文字体加载"
grep -Eiq "iosevka-regular.ttf.*success" "$LOG" && ok "等宽字体加载成功" || bad "未见等宽字体加载"
# Ignore only this diagnostic emitted by the macOS input method client.
# Keep the complete log for diagnosis, including all raylib errors.
errors=$(grep -Ei '(^|[^[:alnum:]_])(ERROR|FATAL)([^[:alnum:]_]|$)|Assertion|Segmentation' "$LOG" |
    grep -Ev '^[0-9-]+ [0-9:.]+ panim\[[0-9]+:[0-9]+\] error messaging the mach port for IMKCFRunLoopWakeUpReliable$' || true)
if [ -n "$errors" ]; then
    bad "日志含错误/断言"
    printf '%s\n' "$errors" | head -5
else
    ok "日志无错误/断言"
fi

[ "$fail" -eq 0 ] && { echo "SMOKE OK"; exit 0; } || { echo "SMOKE FAILED"; exit 1; }
