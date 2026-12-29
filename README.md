# Linux 0.11 启动过程动画

从引导扇区到 `Hello, world!`，共 10 个阶段、320 步。双击 [index.html](index.html) 即可离线阅读。网页只使用本地 HTML、CSS 和普通 JavaScript，无需安装 Node 或启动服务器。

## 从哪里开始

- [第 0 步 · 硬盘镜像导读](index.html#step=0) 讲解 hdc 的 MBR、Shoelace 和 MINIX 文件布局。第 19 步的 BIOS 参数、第 37 步的末块位置和第 38 步的复制路径缺少直接证据。0x7C00–0x7DFF 覆盖范围包含 0x7CA9 的远调用，图中保留原内容。
- [第 42 步 · 软盘内核启动](index.html#step=42) 按项目记录的独立软盘 Image 开始，重新建立寄存器和物理内存。随后加载 setup、system，切入保护模式、建立分页，进入 main、init、登录 shell，最后执行 hello。页面顶端可直接切换入口。

顶栏的“运行记录”指项目既有记录，“镜像字节”指内置字节或文件系统数据，“源码推导”表示按源码解释，“示意”标出假设。证据标签针对当前动作。未测得的寄存器用横线表示，符号地址表示函数入口，页框是按高端向下分配的教学示例。回看第 122–132 和 188–203 步时，源码展开早先调用的细节，顶栏保留主线现场。

## 操作

| 操作 | 用途 |
|---|---|
| ←、→ | 单步后退、前进 |
| 空格 | 开始演示或暂停。按钮获得焦点时保留原生行为 |
| Home、End | 跳到第 0、319 步 |
| 1 至 9、0 | 依次跳到第 1 至 10 阶段 |
| 步号选择框或 `#step=279` | 直接打开指定步骤 |
| 速度 | 循环选择 0.5×、1×、2×、4×。1× 每步 700 ms |

演示按关键动作切换右栏。手选面板后连续 8 步保持该视图，关闭自动跟随后用圆点提示变化。按进程按钮可独立查看指定槽与 PID，点回当前任务恢复跟随。物理内存窗口可以在 1 MB 与 16 MB 间切换，临时选择仅保留到下一步。覆盖字节数按窗口内区间并集计算，彩色块保留最小高度，详情见下方图例。

说明区默认显示当前动作，点击“详细讲解与出处”可展开。拖动分隔条或聚焦后按 ↑、↓ 调整高度，双击复位。源码和说明分别滚动。4×、跳步、倒退和系统偏好减少动态效果时，VGA 直接显示完整文本。

### 旧链接和新事件

第 210–226 步调整了同阶段内的讲解顺序，链接与总步数均保留。

| 旧步号 | 现在的步号 | 事件 |
|---|---|---|
| 213–225 | 210–222 | 首次 fork、复制任务和页表、设为可运行 |
| 226 的父进程返回 | 223 | task[0] 的 EAX 为 1 |
| 210–212 | 224–226 | 父进程 pause 与调度，空闲回退只作为条件说明 |
| 227 | 227 | task[1] 恢复用户现场，EAX 为 0 |

[第 279 步](index.html#step=279) 与 [第 280 步](index.html#step=280) 保持相同的命令和光标。[第 315 步](index.html#step=315) 的入口偏移为 0，线性地址为 0x10000000。[第 317 步](index.html#step=317) 显示新写入的正文页和已有参数页。

## 验证与数据维护

在项目根目录运行以下检查。自检按当前 index.html 的脚本顺序构造 320 个状态，验证源码行、区域、磁盘、任务、末屏等约束。浏览器也会在加载时把自检结果写入控制台。

```sh
node tools/check.mjs
node --test test/merge.test.mjs test/boot-flow.test.mjs
git diff --check
```

浏览器回归另外需要开发环境中可加载的 `playwright` 包与 Chromium。可在项目外安装，把该目录的 node_modules 加入 NODE_PATH。默认直接检查 file URL，传入本机 HTTP 地址即可复测服务模式。仅 `--screenshots` 会写入 `output/playwright/after/`。

```sh
node tools/review.mjs --screenshots
# 如需 HTTP 复测，另开终端运行下一行的服务
python3 -m http.server 8127 --bind 127.0.0.1
node tools/review.mjs http://127.0.0.1:8127/
```

也可用 Playwright CLI 打开页面后，分别执行 `playwright-cli run-code --filename=tools/review-desktop.js`、`tools/review-layout.js` 和 `tools/review-playback.js` 对应的检查。前者强制新文档独立加载每个步号，同时测顺序回放。后两者分别检查六种桌面尺寸和四档播放。原始问题见[审查报告](output/playwright/linux011-review.html)，本次结果见[修复计划](docs/superpowers/plans/2026-12-29-linux011-boot-repair.md)。

帧数据在 `js/steps/`，阶段首帧为完整锚点，其他帧只写增量。`action` 是可选短说明，`what`、`why` 和 `cite` 保留详情，每个推演步骤单独注明依据。磁盘操作用 `op` 开始一条新记录，省略 `op` 则修补同一条记录，`disk: 'clear'` 清除记录。进程按 PID 更新，`current` 保存任务槽，页映射按槽与逻辑页号比较。

生成物不可手改。有配套镜像和源码树时运行 `node tools/extract-disk-facts.mjs` 和 `node tools/extract-sources.mjs`。原始输入缺失时，`node tools/extract-sources.mjs --from-bundle` 仅复用现有内置源码并比对记录字节与偏移，重新生成反汇编注释，不能用于证明与原盘一致。本轮未重新生成 facts.js。

## panim 版（MVP 三面板）

`panim/` 子目录把这同一份 JS 帧表接到 panim 引擎上，做成数据驱动的步进动画（每 0.7s 一帧），用 raylib 画源码/寄存器、说明、VGA 三块面板，中文自动折行。JS 帧表仍是唯一真源，`panim/tools/gen-frames.mjs` 把它烘焙成 C 数据 `panim/src/frames.h`，改帧后重跑 `make -C panim gen`。

```sh
make -C panim build    # 编译引擎 + 插件（复用 src/gui 的 raylib，不装额外工具）
make -C panim run      # 交互预览
make -C panim test     # 冒烟测试
```

当前是 MVP：只移植 3 个核心面板，`phys`/`procs`/`pages`/`disk` 数据未导出；`R` 渲染 mp4 因 320 帧 × 0.7s 的时长而极慢。中文字体经 `panim/tools/subset-font.py` 裁剪到 568KB（繁体 NotoSansTC 缺简体字形，故改用系统简体字体裁剪）。详见 [`panim/README.md`](panim/README.md)。

## 项目已有的模拟器与镜像记录

以下数值来自原项目的说明和内置数据。当前工作区缺少匹配的原始镜像、符号表与跟踪记录，本轮未重新运行 QEMU 或 Bochs。

- **`hello` 在镜像里**：先前"镜像没有 hello"的结论是**遍历宽度不够**造成的——旧脚本只看 `/` 和 `/bin`。
  全树递归之后它在 **`/usr/root/hello`**：inode 2、`i_mode=0x81cf`（0.11 的 `ls -l` 渲成 `-rwx--xrwx`）、
  20591 B、mtime 2004-11-13T12:21:29Z、`i_zone[0..6]=687,662,663,664,665,670,671` + 间接块 672→673..686。
  a.out 头（ZMAGIC）：`a_text=12288 / a_data=4096 / a_bss=0 / a_syms=1692 / a_entry=0`，`N_TXTOFF=1024`。
  源链是同目录 `hello.c`(ino 410) → `hello.o`(ino 432) 静态链 crt0+printf，`.bash_history` 里就是那两条 `gcc` 命令。
  实跑输出原文 **`Hello, world!`**（带感叹号）。
- **`NR_BUFFERS`**：屏幕原文 `3450 buffers = 3532800 bytes buffer space`，QEMU 与 Bochs 一致，
  并用 `fs/buffer.c:351` 的算法 + `System.map end=0x22f50` + `sizeof(buffer_head)=36` 复算到同一个 3450
  （敏感性：S=32→3463、S=40→3437）。第二个数是 `NR_BUFFERS*BLOCK_SIZE`。
- **完整屏幕 9 行**（Bochs 口径）：`Loading system ...` / 空行 / `Partition table ok.` /
  `39065/62000 free blocks` / `19520/20666 free inodes` / 上面那行 buffers / `Free mem: 12582912 bytes` /
  ` Ok.`（`/etc/rc` 第三行的 echo）/ 提示符 **`[/usr/root]# `**。后两行 free 计数由镜像位图静态推导，与实跑逐字相同。
- **pid 与 task[] 槽位是两件事**：`find_empty_process()` 返回槽位、`p->pid = last_pid` 是另一个数，
  段基址与 GDT 的 `_TSS(n)/_LDT(n)` 全按槽位算。读 guest 物理内存实测：交互 shell = **槽位 2 / pid 4**
  （所以屏幕是 `child 4 died`），`hello` = **槽位 4 / pid 6**，`/etc/update` 占着 pid 3。
  面板与帧数据因此拆成 `slot` + `pid` 两个字段。
- **`ROOT_DEV` 取实际加载值 `0x0301`**（`Image` 与 hdc 里 `/Image` 的偏移 `0x1FC` 实测都是 `01 03`），
  源码 `bootsect.s:43` 的 `0x306` 差异在帧 63 的 `why` 里交代。
- **msg1 的 `put` 串按真实字节改准**（`0d 0a` + 18 字符 + `0d 0a 0d 0a` 共 24B，`Image` 偏移 `0x13F`）。
- **两份内核产物不是同一次构建**：hdc 里的 `/Image`（i_size 125440 ⇒ system 122880）是当年 `mount-hdc`
  拷进去的旧产物，`oslab/linux-0.11/Image`（128161 ⇒ system 125601，`System.map` 对应的那份）才是实跑的。
  前 `0xA0F` 字节逐字相同，从 system 的 vaddr `0x10` 分叉（`stack_start` `0x192a4` vs `0x1c260`、
  `main` `0x664c` vs `0x66c8`）。bootsect 从 DL=0 的软驱读取。两段导读对应不同构建。

## 核查边界

- 第 38 步的复制假设缺少指令或运行轨迹，不能据此连接两条路径。
- 第 60 步假设软盘每道 18 扇区。第 66–69 步的轮次依此演示，CHS 的扇区号从 1 起，LBA 从 0 起。
- ash 内部的程序计数器、实际环境字符串、PID 5 的来源和逐页物理分配均未核实。仅展示教学涉及的映射。
- 本次只验证桌面 Chromium 网页与临时目录中的原生帧导出。原生版要同步更新须另行执行 `make -C panim gen`。
