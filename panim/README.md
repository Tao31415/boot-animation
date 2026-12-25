# Linux 0.11 启动动画 —— panim 版（MVP 三面板）

把 `src/boot-animation` 的 JS 帧表接到 panim 引擎上，做成**数据驱动的步进动画**：每 0.7 秒切一帧，用 raylib 画出三块面板（源码/寄存器、说明、VGA 屏幕）。

> 这是 MVP：验证"JS 帧表 → C 数据 → panim 播放 → 中文渲染"整条链路，只做 3 个核心面板；`src/gui` 那 7 个 DOM 面板尚未全部移植。

## 数据链路（关键）

JS 版仍是**唯一真源**。本目录不手抄帧数据，而是用生成器烘焙：

```
js/steps/*.js  ──buildState()──▶  src/frames.h (C 结构体数组)  ──▶  plug.c 渲染
     ▲                                  ▲
     └── index.html 的加载顺序 ─────────┘
     └── tools/gen-frames.mjs 生成 ─────┘
```

改了 `js/steps/*.js` 后必须重跑：

```sh
make gen     # node tools/gen-frames.mjs -> src/frames.h
make build
```

这跟 JS 版 `facts.js`/`sources.js` 是生成物的约定一致——生成物可重建，不手改。

## 运行

在 `src/boot-animation/` 下：

```sh
make -C panim build    # 或 cd panim && make build
make -C panim run      # 启动交互预览
make -C panim test     # 非交互冒烟测试
```

快捷键（继承 panim 引擎）：`空格` 暂停、`Q` 重置、`R` 渲染 mp4、`H` 热重载、`,`/`.` 调速。默认 `TICK_SECONDS=0.7` 对齐 JS 版 1× 的 700ms/帧。

## 三块面板

| 面板 | 内容 | 数据来源 |
|---|---|---|
| 左上 | 源码定位（file:line）、阶段、寄存器 | `Frame.src_*` / `phase_label` / `reg_*` |
| 右上 | `what` / `why` / `cite`，中文自动折行 | `Frame.what/why/cite` |
| 下方 | VGA 屏幕 25 行 ASCII + 光标 | `Frame.vga[25]` / `vga_cursor_*` |

## 中文字体：必须裁剪

帧正文有约 5 万个中文字符，且含"过/码/当/为"等**简体专用字形**：

- `NotoSansTC`（繁体）缺这些简体字 → 显示 `?`，不可用。
- 系统 `Hiragino Sans GB.ttc` 是简体，但有 22MB、超仓库单文件 10MB 上限。

解法：`tools/subset-font.py` 用 fontTools 按 `frames.h` 里的 1112 个码点裁剪出 **`NotoSansSC-subset.ttf`（568KB）**，只含实际用到的字形。改帧后若新增汉字，要重跑：

```sh
python3 panim/tools/subset-font.py   # 依赖: pip3 install --user fonttools brotli
```

字体作为资产随 `.so` 重载卸载/重建（`plug_pre_reload`/`plug_post_reload`），符合 panim 约定。

## 已知限制

- **只做 3 面板**：物理内存、进程虚存、磁盘顶栏、Tab 等 JS 面板未移植；帧数据里 `phys`/`procs`/`pages`/`disk` 也未导出到 `frames.h`（MVP 用不到）。
- **步进无补间**：整帧切换，不做平滑过渡（与 JS 版一致）。
- **`R` 渲染极慢**：动画 320 帧 × 0.7s = 224 秒，渲染模式每帧固定 1/60s，需渲染约 13440 帧、每帧重画三面板+中文，导出耗时数分钟以上。mp4 管道本身已在 panim 引擎侧验证可用（见 `doc/projects/tsoding/10-panim-deep-dive.md`）。
- **按键注入**：macOS 上用 osascript 合成按键无法被 raylib/Cocoa 窗口接收，GUI 自动化测试受限；功能本身通过截图与冒烟测试验证。
- **字体子集依赖 macOS 源字体**：`subset-font.py` 从系统 `Hiragino Sans GB.ttc` 提取，仅在 macOS 上可重跑；但裁剪产物 `NotoSansSC-subset.ttf` 已入库，日常构建/运行跨平台无需重跑。
