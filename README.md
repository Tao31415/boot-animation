# Linux 0.11 启动过程动画

从**加电**到屏幕上出现 `Hello, world` 的分步动画。纯 HTML/CSS/JS，零依赖、零构建、零后端。

- 设计：`../docs/superpowers/specs/2026-09-19-linux011-boot-animation-design.md`
- 界面规格：`../docs/superpowers/specs/…-ui.md`
- 实现规格：`../docs/superpowers/specs/…-implementation.md`
- 逐任务计划：`../docs/superpowers/plans/2026-09-19-linux011-boot-animation.md`

## 打开

双击 `index.html` 就行（数据都烘在 `js/data/` 里，不需要服务器）。想换步就改地址栏的 hash：
`index.html#step=26` 直接停在第 26 帧。

## 按键

| 键 | 作用 |
|----|------|
| `→` / `←` | 下一帧 / 上一帧 |
| `空格` | 自动播放 ⇄ 暂停 |
| `Home` / `End` | 跳到首帧 / 末帧 |
| `1`…`0` | 跳到第 1…10 阶段的锚点帧 |
| 顶栏 `速度` | 0.5× / 1× / 2× / 4×（1× = 700ms/帧；4× 会跳过 VGA 打字动画） |

右栏四个视图（物理内存 / 进程虚存 / 磁盘 / VGA）由「自动跟随」按帧内变化自动切换；
手动点某个 Tab 后 8 帧内不被抢走。关掉跟随开关后，变化的 Tab 只打未读点 `●`。

物理内存面板顶部有两档视窗口：`0–1MB 引导期` 与 `0–16MB 内核期`。默认由帧决定（引导期看低 1MB，
`mem_init` 之后切到 16MB），也可以手点临时覆盖，一走帧就交还给帧表。

**小区域不按比例压扁**：有名字的区域最小高 20px（`ui-mem.js` 的 `MIN_LABEL_PX`），空隙/空闲条仍等比、只钳 3px；
磁盘全盘布局条每段最小宽 96px、一排排不下就换行（`panels.css` 的 `.seg-dk`）。所以显存 4KB、`mem_map[]`、
超级块、inode 表这些"占总量不到千分之一"的段也读得出字——代价是条子宽度/高度不再等于容量，
真实字节数一直写在块里和 `title` 上。

## 自检

```bash
node boot-animation/tools/check.mjs      # 帧表 10 组断言，全绿输出 ✓ L011 verify: 320 帧 … 0 项失败
node --test boot-animation/test/merge.test.mjs   # merge.js 的 15 条单元测试（Node 25 不吃目录参数，要写文件）
node boot-animation/tools/_probe-hello.mjs       # 只读解析 hdc 里的 /usr/root/hello：inode/zone/a.out 头/正文特征
node boot-animation/tools/_audit1.mjs symcheck   # 帧里所有 `符号=0x地址` 与 System.map 全表对账
```

V6 那一组里钉着实跑测到的屏幕原文（少了 `3450 buffers…` 或 `[/usr/root]#` 任一行就直接红），
V10 钉两类"值错了但自检看不见"的坑：锚点漏写 `mode` 会静默退回实模式（拿 CR0 的 PE/PG 反推），
`current` 填的必须是 task[] 槽位号（拿 procs 的 slot 表反查）。
浏览器里 `verify.js` 载入即跑，结果在 console（F12 看）。

## 改数据要重跑的两个脚本

`js/data/` 下的三个文件里，两个是**生成物**，别手改：

| 生成物 | 重跑命令 | 什么时候要重跑 |
|--------|---------|----------------|
| `js/data/facts.js` | `node boot-animation/tools/extract-disk-facts.mjs` | 换了 `hdc-0.11.img`/`Image`，或改了模拟器内存配置 |
| `js/data/sources.js` | `node boot-animation/tools/extract-sources.mjs` | 源码树换了版本、或新增了要显示的源文件（改 `tools/wanted-sources.json`） |

两个脚本都是"推导 + 断言"式的：偏移从超级块算、反汇编逐条与镜像字节比对、符号地址取自 `System.map`。
任何一处对不上就直接失败退出、不写出文件，所以生成的数字可以放心当事实用。

## 加一帧

1. 在对应阶段的 `js/steps/NN-xxx.js` 里 push 一条 `{no, phase, src:{file,line,expect?}, what, why?, cite?, tag?}`；
   **只写这一帧变化的字段**，其余继承上一帧；阶段首帧必须带 `anchor: true` 且是全量。
2. 后续帧的 `no` 顺延（阶段边界不改，见设计文档 §十 风险 2）。
3. `node boot-animation/tools/check.mjs` 跑绿，再浏览器里手动走一遍这一段。

## panim 版（MVP 三面板）

`panim/` 子目录把这同一份 JS 帧表接到 panim 引擎上，做成数据驱动的步进动画（每 0.7s 一帧），用 raylib 画源码/寄存器、说明、VGA 三块面板，中文自动折行。JS 帧表仍是唯一真源，`panim/tools/gen-frames.mjs` 把它烘焙成 C 数据 `panim/src/frames.h`，改帧后重跑 `make -C panim gen`。

```sh
make -C panim build    # 编译引擎 + 插件（复用 src/gui 的 raylib，不装额外工具）
make -C panim run      # 交互预览
make -C panim test     # 冒烟测试
```

当前是 MVP：只移植 3 个核心面板，`phys`/`procs`/`pages`/`disk` 数据未导出；`R` 渲染 mp4 因 320 帧 × 0.7s 的时长而极慢。中文字体经 `panim/tools/subset-font.py` 裁剪到 568KB（繁体 NotoSansTC 缺简体字形，故改用系统简体字体裁剪）。详见 [`panim/README.md`](panim/README.md)。

## 已实测落实的几处（容器 QEMU/Bochs 实跑 + 只读解析镜像）

详细取证过程在 `docs/superpowers/notes/2026-09-20-*.md`，每条都附可复跑命令。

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
  `main` `0x664c` vs `0x66c8`）。bootsect 读盘用的是 DL=0（软盘），所以帧 66 之后是**新构建**覆盖旧构建——
  帧 42 那格是 125440、帧 66 起是 125601，不是笔误。

## 仍是诚实的空白（没有编数）

- 帧 7 的「Shoelace 在 `lcall 0x10000` 之前把 `/Image` 头 512B 复制回 `0x7C00`」：bootsect 的代码要求它必然发生，
  但二进制里没找到对应指令，所以整帧标 `inferred`。
- 帧 60 的 `sectors`：`INT 13h AH=08h` 返回的每道扇区数到底给几，没有一手读数。帧里取 **18**，
  依据只是 `bootsect.s:124/127` 自己拿 15 和 18 比过；帧 66–69 的每轮扇区数（13→18→18→…→7）由它推得，一并标 `inferred`。
  要落实得在 int 13h 上断点（QEMU 的 `-d int` 日志可试）。
- 帧 296/318 一带 ash 内部的 EIP/ESP：`/bin/sh` 无符号，只能标 `inferred`。
- pid 5 那一次 fork：实测 `last_pid` 从 4 跳到 5 而 `task[]` 无新增项，机制（ash 打提示符时的瞬时 fork）无源码可查。
