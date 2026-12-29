# Linux 0.11 启动动画交接

## 1. 当前总目标与验收标准

保留零构建、离线可用的桌面启动动画，确保 10 阶段 320 个链接可独立访问，执行顺序、任务、内存、屏幕和源码相符，六种桌面尺寸可读，四档播放完整。2026-12-29 已完成 S0–S8 网页修复与回归，17 项逐条结果见[修复计划第五节](docs/superpowers/plans/2026-12-29-linux011-boot-repair.md#五修复后验收记录)。历史证据缺口见第 5 节。

## 2. 已完成改动清单

基线 main 的 `7366797`。保留并接续接手时的未提交改动。本次未提交、推送或操作远端。

| 文件 | 关键改动 |
|---|---|
| `tools/check.mjs`、`test/boot-flow.test.mjs` | 相对当前项目定位，按 index 脚本顺序加载，增加 13 项跨帧回归 |
| `tools/review.mjs`、`tools/review-desktop.js`、`tools/review-layout.js`、`tools/review-playback.js` | Chromium 独立加载、连续推进、操作、几何、播放时序、正反向状态与截图 |
| `js/merge.js`、`js/verify.js` | slotOf、describe、pageChanges、memoryWindow、apply 校准 PID、证据、页表、磁盘操作。V5–V7、V10 补充地址、输出和执行顺序约束 |
| `js/data/phases.js` | INITIAL_TASK、freePages、kernelMemAt、mapping、shellVM 与 shellPages 统一示意数据 |
| `tools/extract-sources.mjs`、`js/data/sources.js` | 修正 DISASM，经生成器 --from-bundle 比对内置偏移和记录字节后生成，非手改 |
| `js/steps/00-mbr.js`、`js/steps/10-shoelace.js`、`js/steps/20-bootsect.js`、`js/steps/30-setup.js` | 分开硬盘导读与软盘入口，修正解码、读盘、复制、搬移与证据 |
| `js/steps/40-head.js`、`js/steps/50-main.js`、`js/steps/60-sched.js` | 保留回看现场，按源码梳理启动顺序。旧 213–225 移到 210–222，父返回在 223，旧 210–212 移到 224–226 |
| `js/steps/70-execve.js`、`js/steps/80-shell.js`、`js/steps/90-hello.js` | 子任务与终端、279/280 快照、页框与缺页、写屏。长帧使用 action 短说明 |
| `index.html`、`css/layout.css`、`css/panels.css`、`css/theme.css` | 全宽阶段导航、桌面双栏、焦点、可调说明、页表与减少动态效果 |
| `js/player.js`、`js/ui-tabs.js`、`js/ui-code.js`、`js/ui-topbar.js` | goto、prepare、refreshLegend、noteOf、resizeNote 与顶栏现场和证据 |
| `js/ui-mem.js`、`js/ui-vmem.js`、`js/ui-disk.js`、`js/ui-vga.js` | 裁剪与区间并集、手选身份与 PTE、设备操作、reveal/finish 增量绘制 |
| `README.md`、`HANDOFF.md`、`docs/superpowers/plans/2026-12-29-linux011-boot-repair.md` | 操作、复测与证据边界 |
| `output/playwright/after/step-{0,56,279,280,317,319}.png` | 六张修复后截图。保留[原审查报告](output/playwright/linux011-review.html) |

## 3. 已运行验证与真实结果

- 隔离基线复现 200 个独立链接空白、51 帧任务错配、第 230 步 2× 仅 63/83。改名副本运行自检通过。
- `node tools/check.mjs` 通过 320 帧、10 组断言。`node --test test/merge.test.mjs` 15/15，`node --test test/boot-flow.test.mjs` 13/13，`git diff --check` 通过。
- Chromium 160.0.8195.19，`node tools/review.mjs --screenshots` 直接打开本地文件，`node tools/review.mjs http://127.0.0.1:38128/` 走临时回环服务。两次均通过独立 320、回放 320、六种桌面各 320、正反向 16 个快照，空白与错配均 0。四档均 83/83，末屏保留命令与输出。手动锁定、变速、暂停、倒退、减少动态效果通过。已关闭本次启动的服务和浏览器。
- `node tools/extract-sources.mjs --from-bundle` 通过 8 处锚点检查。只改变两个 hdc 条目。临时副本中 `node panim/tools/gen-frames.mjs` 生成 320 帧。初次缺少 plug.c 的 ENOENT 已通过补齐临时副本解决，原生版未编译。

## 4. 未完成事项与下一步第一条指令

网页计划没有待修复的失败项。若后续要核查历史证据，先确认取得匹配构建的 Image、hdc-0.11.img、System.map 和模拟器轨迹，再在副本中运行原始提取脚本并比较差异。未取得材料前保留示意标注。若只需要重新验收，第一条指令为 `node tools/check.mjs`，浏览器命令见 README。

## 5. 关键约束与已排雷结论

- 普通脚本与离线入口，桌面版。浏览器实测为 Chromium 直接加载 file URL，未操作 Finder 双击，未测其他浏览器。
- 运行记录均指项目已有资料。未重跑 QEMU、Bochs。第 19、37、38 步未知项、每道 18 扇区、ash 内部现场、PID 5 和具体页框保留证据限制。
- current 是槽位，登录 shell 为槽 2 / PID 4，hello 为槽 4 / PID 6。315 的入口偏移是 0，CR2 是 0x10000000。页框高端向下仅示意，省略无关分配。
- 不手改生成物。未改 `js/data/facts.js` 和 `panim/src/frames.h`。提交、推送、PR 均未授权。
