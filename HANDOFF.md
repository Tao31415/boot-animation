# Linux 0.11 启动动画交接

## 1. 当前总目标与验收标准

保留零构建、离线可用的 10 阶段 320 步桌面动画，让独立链接、顺播、倒退和跳步展示一致的系统状态。六种桌面尺寸、四档播放通过，原生版与网页共用帧表并可完整渲染。2026-12-29 已通过当前验证，未推送。原始 17 项验收见[修复计划第五节](docs/superpowers/plans/2026-12-29-linux011-boot-repair.md#五修复后验收记录)。

## 2. 已完成改动清单

| 提交 | 主要文件与改动 |
|---|---|
| `7fed89d` | S0–S8。基线 `7366797`。修复 `index.html`、`css/`、`js/steps/` 十阶段、`js/merge.js`、`js/verify.js`、`js/ui-*.js`、`js/player.js` 和资料生成器，保留[原审查报告](output/playwright/linux011-review.html)和[六张验收截图](output/playwright/after/)。明细见[修复计划](docs/superpowers/plans/2026-12-29-linux011-boot-repair.md) |
| `f39a834` | `js/data/phases.js` 的 kernelVM 和 `js/steps/60-sched.js`、`70-execve.js`、`80-shell.js`、`90-hello.js` 共用段边界。校正首次 fork 的写保护、init 的描述符、exec 旧映射释放、切换到 idle 的寄存器和提示符空格。`js/ui-vmem.js` 标明栈位于 bss 内。`js/merge.js` 的 putChar 正确覆盖回车后的格子。`tools/extract-disk-facts.mjs` 的 dataRegion 重算 `js/data/facts.js` 末块号与字节数。`js/verify.js` 复用独立快照并检查阶段、源码和磁盘边界。`test/boot-flow.test.mjs` 和 `test/merge.test.mjs` 补回归 |
| `966c40f` | `js/player.js` 的 readLocation 与 tick 修正越界链接、返回历史和末帧停播。`js/ui-code.js` 的 resizeNote、centerLine 同步当前行和辅助读屏值。`js/ui-tabs.js`、`js/ui-disk.js`、`js/ui-mem.js`、`js/data/registers.js` 修复图例、标签和 BP/EBP 显示。`tools/review-desktop.js`、`review-layout.js`、`review-playback.js` 覆盖真实交互 |
| `8e58ed6` | `js/data/registers.js` 的 displayRegisters 同时供 `js/ui-topbar.js` 与 `panim/tools/gen-frames.mjs` 使用，更新 `panim/src/frames.h` 和寄存器测试。`panim/plug.c`、`panim/src/wrap.h` 修复 UTF-8 折行、寄存器截断、说明滚动和步进。`panim/tools/subset-font.py` 生成随附许可证的 Noto Sans SC 子集。`panim/Makefile`、`panim/tests/render.c`、`panim/tests/smoke.sh` 和 `panim/README.md` 记录验证方式 |
| 项目入口与交接 | 根目录 `Makefile`、`.gitignore`、`README.md`、本文件及修复计划同步当前验证状态 |

## 3. 已运行验证与真实结果

- `make test` 通过 320 帧、10 组自检、36 项 Node 单测和原生帧一致性检查。新增反例覆盖重复或缺失的锚点、缺失源码和结束行越界。
- `node tools/review.mjs` 和指向本机回环服务的同一命令通过。Chromium 161.0.8219.4 在 file 和 HTTP 各独立加载 320 步、顺序回放 320 步，六种桌面尺寸各 320 步，正逆序比对 16 个快照。四档播放第 230 步均为 83/83。越界链接、前进后退、手动锁定、滚动、拖动、暂停、变速、末帧停止和减少动态效果均通过。
- `node tools/extract-sources.mjs --from-bundle` 通过 8 处锚点校验。`node tools/extract-disk-facts.mjs --from-bundle` 仅重算数据区 659–61999 共 62813184 B。重复生成无差异。
- macOS 上 `make clean` 后运行 `make test-native SCREENSHOTS=1`，实际编译和启动通过。逐步绘制 320 帧，验证 13440 次时钟推进、重载、19 个寄存器槽和 1075 个字体码点。1600×900 下最长说明占 21/24 行，压缩面板能滚至第 29 行。`python3 panim/tools/subset-font.py --check` 通过，重建后的字体逐字节一致。用 Linux 版 raylib 头文件做了 C 语法检查。
- 冒烟测试曾将 macOS 的 `error messaging the mach port for IMKCFRunLoopWakeUpReliable` 误判为引擎失败。仅排除完整匹配的这条系统诊断，已用模拟的引擎错误验证仍会失败。当前无失败用例。

## 4. 未完成事项与下一步第一条指令

本轮没有待修复的回归失败。重新验收先运行 `make test`，再按 [README](README.md) 和[原生版说明](panim/README.md) 复测。若要补历史证据，先取得同一构建的 Image、hdc-0.11.img、System.map 与模拟器轨迹，在副本中运行原始提取器并对比差异。

## 5. 关键约束与已排雷结论

- 保持普通脚本离线入口。生成文件必须由脚本产出。原生版使用上级工程的引擎和 raylib。未执行 Finder 双击、其他浏览器、Linux 原生运行或 FFmpeg 完整视频导出。
- 屏幕记录来自既有资料。本轮未运行 QEMU 或 Bochs。第 19、37、38 步的未知项、每道 18 扇区、ash 内部现场、PID 5 和具体页框保留证据限制。
- current 是任务槽位。登录 shell 为槽 2 / PID 4，hello 为槽 4 / PID 6。第 315 步入口偏移为 0，CR2 为 0x10000000。页框按高端向下示意，省略无关分配。
- 本轮获授权执行本地提交，未推送、创建 PR 或修改上级仓库的子模块指针。
