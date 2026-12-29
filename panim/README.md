# Linux 0.11 启动动画的 panim 版

原生版读取与网页相同的 320 步，默认每步 0.7 秒。左上显示源码位置、当前任务和寄存器，左下显示 80×25 的 VGA 屏幕，右侧显示动作、依据、讲解和出处。物理内存、进程虚存和磁盘面板仍在[网页版](../index.html)。

## 构建与操作

从启动动画项目根目录运行下列命令。源码仓库需保留上级工程的布局。默认引擎位于 `../../opensource/tsoding/panim`，macOS 复用 `../gui/third_party/raylib`，Linux 使用引擎附带的 raylib 5.0 amd64。独立检出时可通过 Make 变量指定 `PANIM`、`RAYLIB_ROOT`（macOS）或 `VENDOR`（Linux）。使用绝对路径。运行与渲染测试需要图形会话。

```sh
make -C panim info
make -C panim build
make -C panim run
```

| 按键 | 操作 |
|---|---|
| 空格、Q | 暂停或继续、重置进度 |
| 滚轮、↑ ↓、Page Up、Page Down | 说明超出面板时滚动阅读，切换步骤自动回到开头 |
| 逗号、句点、0 | 由引擎减速、加速、恢复原速 |
| H、R | 热重载插件、通过 FFmpeg 渲染视频 |

导出按 60 Hz 推进，完整 224 秒共 13,440 个视频帧。导出时每步从说明首行开始显示。时钟测试覆盖了完整步进过程，没有调用 FFmpeg 写入视频。

## 帧数据与验证

`tools/gen-frames.mjs` 按 [index.html](../index.html) 的脚本顺序读取 `js/steps/`，通过 `buildState` 重放状态。网页顶栏和原生导出共用 `displayRegisters`。未测值在原生等宽字体中用 `-` 表示。生成器依据全表计算最大寄存器数，包含第 315 步的 CR2。

源码和讲解变化后先运行 `make -C panim gen`。生成的 `src/frames.h` 纳入版本控制，禁止手改。检查模式只比较内容，发现漂移直接失败。

```sh
make -C panim check-gen
make -C panim test
make -C panim test-render SCREENSHOTS=1
```

- `tests/render.c` 在隐藏窗口使用 raylib 逐步绘制，检查 UTF-8 换行、滚动末行、字形、寄存器、VGA、时钟和重载。截图选项会将第 0、265、315、319 步写到 `panim/tmp/native-*.png`。
- `tests/smoke.sh` 实际启动引擎并加载插件，检查初始化、字体加载和错误日志，结束时回收进程。日志位于 `panim/tmp/smoke.log`。
- `make -C panim clean` 清理本地构建和测试目录。

## 中文字体

离线子集 [NotoSansSC-subset.ttf](assets/fonts/NotoSansSC-subset.ttf) 取自 [@expo-google-fonts/noto-sans-sc 0.4.4](https://www.npmjs.com/package/@expo-google-fonts/noto-sans-sc/v/0.4.4) 中的 `400Regular/NotoSansSC_400Regular.ttf`，保留[字体许可证](assets/fonts/OFL.txt)。`tools/subset-font.py` 校验源字体 SHA-256 和所有需要的码点。运行时无需下载字体。

更新帧后可用安装了 fontTools 的 Python 检查字形。本轮使用 fontTools 4.60.2。

```sh
python3 panim/tools/subset-font.py --check
```

仅在字形缺失或重建字体时下载源包。下列命令在项目根目录执行，原包和完整字体只放在临时目录。

```sh
mkdir -p panim/tmp
(
  cd panim/tmp
  archive=$(npm pack --ignore-scripts --silent @expo-google-fonts/noto-sans-sc@0.4.4)
  tar -xzf "$archive" package/400Regular/NotoSansSC_400Regular.ttf
)
python3 panim/tools/subset-font.py --source panim/tmp/package/400Regular/NotoSansSC_400Regular.ttf
python3 panim/tools/subset-font.py --check
```
