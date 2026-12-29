# Linux 0.11 启动动画修复方案与执行顺序

> 供接手者逐项执行。先读 [交接文档](../../../HANDOFF.md) 和 [带截图的审查报告](../../../output/playwright/linux011-review.html)。S0–S8 已实施，复选框与文末复测结果同步。下文复现数字和代码片段保留为修复前记录。

**目标**　读者在桌面浏览器正放、倒放、跳步或独立打开链接时，都能看到与 Linux 0.11 执行语义相符的源码、寄存器、任务、内存和屏幕状态，并能读完当前动作。

**架构**　保留普通脚本、增量帧、阶段锚点和 `L011.buildState(STEPS, no)`。帧表描述事件，合并器恢复状态，播放器决定当前视图，面板只绘制状态。动画结束或取消后都落到同一个确定结果。

**技术栈**　HTML、CSS、原生 JavaScript、Node 内置测试、Playwright Chromium。页面保持零构建、可双击 `index.html` 离线打开。浏览器自动化仅用于开发验证。

**依据**　当前提交 `7366797`，报告共 17 项，12 项 P1、5 项 P2。下文按报告中带优先级的条目从上到下编号 R01–R17，跳过小标题。步号和行号均按修复前版本定位。

## 一、先做什么，为什么

先让读者看到正确的面板，再核对它显示的内容。引导和调度的时序稳定后，才能确定每个动画的起点和终点。最后调整布局和时间，避免把错误的状态变化做成更醒目的动画。

| 顺序 | 交付内容 | 报告问题 | 完成标志 |
|---|---|---|---|
| S0 | 固定复现方法，确认自检检查当前目录 | 全部问题的验证基础 | 独立加载与连续播放分别留证 |
| S1 | 恢复首屏、图例和手动操作 | R11、R17 | 200 个空白链接降到 0 |
| S2 | 统一任务身份，恢复跨阶段 VGA 输出 | R05、R09 | 51 帧错配降到 0，输入命令不丢 |
| S3 | 分清启动路径，纠正反汇编、读盘和证据标签 | R01、R02、R03、R10 | 每次读盘的设备、操作和地址一致 |
| S4 | 校准初始化、调度、终端和系统调用 | R04、R06、R08 | 首次 fork 早于父进程 pause，子进程现场一致 |
| S5 | 校准缺页地址与内存窗口 | R07、R14 | 第 315 步线性地址正确，窗口不绘制越界区域 |
| S6 | 重排桌面双栏与讲解层次 | R12、R13 | 导航可点击，正文段可见，每步开头可读 |
| S7 | 调整播放、跟随和变化高亮 | R15、R16 | 输出不被截断，模式和页表变化可追踪 |
| S8 | 全量回归与更新使用说明 | 全部 17 项 | 逐项记录通过、失败或未核实 |

**建议第一批只做 S0–S2。** 这三步不依赖原始镜像，能先恢复可靠的调试界面。S3 缺失的历史证据单独记录，不阻塞可由源码和界面独立验证的 S4–S8。每批先记录失败样例，再做最小修改并回归。提交、推送和发布均不属于本次文档工作。

## 二、全局约束和文件分工

- 只优化桌面浏览器。覆盖 1200×800、1280×720、1366×768、1440×900、1536×864、1920×1080，含缩窄后的桌面窗口。手机布局和 `panim/` 原生版不在本轮范围。
- `js/steps/*.js` 维护业务事件，`js/merge.js` 维护继承与变更集，`js/verify.js` 做跨帧约束，`js/player.js` 和 `js/ui-tabs.js` 管理播放、主视图及图例。严禁为了过测试改弱已有断言。
- 保留当前 10 阶段、320 帧和 `#step=0…319` 的可访问性。能用原步号修正的内容不全局重排。若同阶段内调整事件位置，在 README 列出受影响的旧步号和新事件，测试按事件查找并抽查旧链接。
- `js/data/facts.js` 和 `js/data/sources.js` 是生成物。源头分别是 `tools/extract-disk-facts.mjs` 和 `tools/extract-sources.mjs`。缺输入时先修生成逻辑、测试和解释，记录哪些产物尚未再生成，禁止手填运行结果。后续改动共享帧时说明对原生导出的影响。
- 报告中的数值是修复前基线。以下文件名标为“新增”的测试、函数及数据字段都是计划内容。每批完成后在本文件勾选，并在交接文档填写实际结果。

## 三、分步实施

### S0　先让错误可以稳定复现

**涉及**　`tools/check.mjs:10–13`、`test/merge.test.mjs`。建议新增 `test/boot-flow.test.mjs` 和 `tools/review-desktop.js`，前者只加载数据脚本和合并器，后者按 Playwright CLI 的 `async page => {}` 形式运行。

- [x] 在项目根目录跑现有两条检查。确认 `tools/check.mjs` 读到当前工作树的 index.html。当前机器的相邻目录与项目指向同一目录，但脚本写死了 `boot-animation`，复制到其他目录可能失效。
- [x] 用脚本相对路径定位当前项目，复制到临时独立目录再次运行，确认无需相邻仓库。沿用 index.html 脚本顺序，禁止把帧数据另抄一份供测试。
- [x] 新增浏览器检查，逐个加载不同文档，再在同一文档按顺序回放。只改 hash 会漏掉首次挂载问题。先记录原始差异，后续各批将对应差异收紧为断言。

```js
// tools/check.mjs 中替换 ROOT 与 B 的定义
const ROOT = path.resolve(HERE, '..');
const B = (...parts) => path.join(ROOT, ...parts);
```

下列浏览器检查可作为首个回归用例。在根目录启动 `python3 -m http.server 8127 --bind 127.0.0.1`，把代码存入上述拟新增的浏览器检查文件，在已打开的 Playwright CLI 会话运行 `playwright-cli run-code --filename=tools/review-desktop.js`。没有全局命令时用 `npx --yes --package @playwright/cli playwright-cli`。检查结束关闭会话和临时服务。

```js
async page => {
  const bad = { panel: [], task: [] };
  await page.setViewportSize({ width: 1440, height: 900 });
  for (let n = 0; n < 320; n++) {
    await page.goto('http://127.0.0.1:8127/?reload=' + n + '#step=' + n);
    const result = await page.evaluate(() => {
      const s = window.L011.state;
      const visible = [...document.querySelectorAll('#view .panel')]
        .filter(el => el.clientWidth > 0 && el.clientHeight > 0);
      const task = s.procs.find(p => (p.slot ?? p.pid) === s.current);
      const label = [...document.querySelectorAll('#regs .chip')]
        .find(el => el.textContent.includes('当前任务'))?.textContent ?? '';
      return {
        no: s.no,
        panel: visible.length === 1 && visible[0].id === 'view-' + L011.ui.tabs.current,
        task: s.current == null || !!task && label.includes('task[' + s.current + ']')
          && label.includes(task.name)
      };
    });
    if (result.no !== n || !result.panel) bad.panel.push(n);
    if (!result.task) bad.task.push(n);
  }
  return bad;
}
```

**验收**　初次运行应复现 200 个空白页和 51 个任务错配。S1 后 `panel` 应为空，S2 后两项均为空。最终用例遇到非空数组应抛出带步号的错误。

### S1　恢复首屏和操作反馈

**涉及**　`js/ui-tabs.js:29–114`、`js/player.js:22–34,149–161`、`js/ui-mem.js:39–44,57`、`js/ui-vmem.js:85–87`、`css/panels.css:51–63`。

- [x] 复现第 0、42、144 步独立加载空白。第 264 步手动点 VGA，确认图例未更新。先关闭跟随再走到第 7 步，确认未读圆点没有出现。
- [x] 在所有面板挂载后调用 `this.show(this.current)`。把原 `tabs.render` 中的选择逻辑移到测量之前，先处理手动锁定和自动跟随，再绘制可见面板，最后刷新图例。隐藏面板首次显示时用当前状态重绘，避免用 400px 兜底值定位。
- [x] 抽出 `tabs.refreshLegend(state)`，标签、进程和内存视窗点击后都调用。每次未读变化都重绘标签，离开手动锁定前连续 8 帧不得抢回视图。开关显示明确的开启或关闭文字，增加 `.seg.on` 样式。
- [x] 数字键按 `(Number(k) + 9) % 10` 映射，忽略修饰键和可编辑控件，保留按钮原生键盘行为。检查 1、2、0 分别到第 0、18、280 步，方向键、空格、Home、End 仍可用。

**验收**　S0 独立加载检查的 `panel.length === 0`。连续 0–7 步始终有图，手动切换当帧无需额外走一步，图例、焦点和未读状态一致。

### S2　统一进程标识和屏幕快照

**涉及**　`js/merge.js:78–82,195–202`、`js/ui-topbar.js:55–59`、`js/ui-vmem.js:35–42`、`js/steps/80-shell.js:157–182`、`js/steps/90-hello.js:118–120`、`js/verify.js:195–217`、`test/boot-flow.test.mjs`。

- [x] 先对第 263、264、296、317 步做进程身份断言，再比较第 279 和 280 步全部 VGA 行与光标。当前第 280 步可见字符数由 170 降为 164。
- [x] 共享 `L011.slotOf = p => p.slot ?? p.pid`。顶栏和虚存选择按槽位查找，明示 PID。合并器的增删保留 PID 身份，另用 `changed.slots` 表示变化槽位。手选记录同时保存槽位和 PID，槽位复用时解除过期选择。
- [x] 第 280 步的全量快照保留第 279 步第 9 行的命令和下一空行，继续支持直接跳入。禁止在渲染器中拼接丢失的字符。
- [x] 将末屏校验从子串存在扩展为命令、输出及光标顺序。新增以下断言，`L` 由测试按 S0 的顺序载入，`assert` 使用 `node:assert/strict`。

```js
const at = n => L.buildState(L.STEPS, n);
const current = s => s.procs.find(p => (p.slot ?? p.pid) === s.current);
assert.equal(current(at(264)).pid, 4);
assert.equal(current(at(317)).pid, 6);
assert.deepEqual(at(280).vga.lines, at(279).vga.lines);
assert.deepEqual(at(280).vga.cursor, at(279).vga.cursor);
assert.deepEqual(at(319).vga.lines.slice(8, 10), ['[/usr/root]# hello', 'Hello, world!']);
```

**验收**　S0 两个差异数组均为空，按 279 → 280 → 279、直接进入 280 和播放到 319 三种方式得到相同的命令行。第 317 步顶栏必须是 task[4]、pid 6、hello。

### S3　拆清引导路径，纠正磁盘语义

**涉及**　`js/steps/00-mbr.js`、`js/steps/10-shoelace.js`、`js/steps/20-bootsect.js`、`js/steps/30-setup.js`、`js/steps/50-main.js:208`、`js/steps/70-execve.js:310`、`tools/extract-sources.mjs:79–125`、`js/ui-disk.js`、`js/merge.js:169,205–206`、`js/ui-topbar.js`、`js/verify.js`、`README.md`。

- [x] 先固定测试数据。第 26、28、29、30 步的分区块分别为 659、39、17320、17327，绝对 LBA 应为 1320、80、34642、34656。第 56 步设备为 0，CHS (0,0,2) 对应软盘 LBA 1；第 58、59、79 步均无扇区传输。
- [x] 保留第 0–41 步作为硬盘镜像导读，在第 38 步标注缺失的复制证据和覆盖范围。第 42 步作为独立软盘启动入口，明确重新建立初始状态，不继承硬盘路径的寄存器和旧镜像。建议保留原首屏，增加“直接看内核启动”入口。跨路径时展示说明，避免声称两段属于一次连续实跑。
- [x] 从生成脚本修正 16 位解码。MBR 偏移 0x20 为 MOVSW，0x25 的相对调用目标为 0x147，0xD7–0xDF 从 ES:[SI+1…3] 依次读 DH、CL、CH。Shoelace 偏移 0x3D 测 DL。第 19 步缺少完整控制流，不能用中断之后的赋值证明调用参数。
- [x] 新磁盘操作替换旧记录，保留省略继承、显式清空和同一次操作的补丁语义。分开 BIOS 设备号、软盘扇区序号、硬盘绝对 LBA 和内核设备号。第 37 步不能拿间接块代替最后一个数据块，无法确认的字段显示未知。
- [x] 将证据分为运行记录、镜像字节、源码推导和示意。保留兼容字段 `tag`，每帧独立判断证据，V7 校验所有推演帧出处。合并第 42 步重复 cite，纠正第 48 步“实测”、第 165 步请求数组初始化及 README 的第 7/38 步错引。

```js
const hdcLba = block => 2 + block * 2; // 本镜像分区起点 LBA 2，每块 1024 B
assert.deepEqual([659, 39, 17320, 17327].map(hdcLba), [1320, 80, 34642, 34656]);
for (const n of [26, 28, 29, 30]) assert.equal(at(n).disk.lba, hdcLba(at(n).disk.block));
assert.equal(at(56).disk.dev, 0);
assert.equal(at(56).disk.lba, 1);
```

**验收**　保留原有浅合并单测，并新增换操作不继承旧 CHS 的测试。第 56 步右栏显示软驱且不高亮 hdc 分区。AH=00、08、15 分别显示复位、读取参数、查询类型。没有原始镜像时不得声称完成二进制复核。

### S4　按源码恢复初始化、fork、调度和终端

**涉及**　`js/steps/20-bootsect.js:133–145`、`js/steps/40-head.js:72,154`、`js/steps/50-main.js:271–396`、`js/steps/60-sched.js:46–432`、`js/steps/70-execve.js:147–161,210–469`、`js/steps/90-hello.js:89–121,244–274,460–475`、`js/verify.js`。

- [x] 新增事件顺序断言，先复现第 187 → 188 步 IF 被回退、第 210–212 步先于首次 fork、第 241–255 和 296–302 步已执行用户代码的任务仍标 UNINT。
- [x] 将第 122–132、188–203 步标明为回看，展示对应源码，保留主线现场。第 204 步说明 sti 后的状态，避免重复执行。第 51 步只声明 DS、ES 已设置，SS 到第 52 步才对齐。
- [x] 在原 210–226 范围内先讲 fork、复制与父进程返回，再讲父进程 pause 和调度。无人可运行时选择 task[0] 作为条件示例。第 239 步明确是 init 内第一次 fork。
- [x] 在任务变为可运行、切换 current 和系统调用出入口时分别写入必要字段。第 260–262 步由登录子进程执行，第 294 步更新 RUN，第 296 步子进程返回 EAX=0。区分内核现场和保存的用户现场，禁止用用户 CS=0x0F 表示正在执行的内核函数。
- [x] 第 233 步区分打开 tty0 和认领控制终端。登录子进程 setsid 后重新打开 tty0 才满足条件。第 318 步区分文件描述符 1 和终端次设备号 0。

```js
for (const n of [241, 255, 260, 261, 262, 296, 302]) {
  assert.doesNotMatch(current(at(n)).state, /^UNINT/);
}
assert.equal(current(at(261)).pid, 4);
assert.equal(at(296).regs.EAX, 0);
assert.equal(at(297).regs.CS, 8);
```

**验收**　用 `init/main.c:132–148,172–205` 核对主线。关键顺序为 sched_init → buffer_init → hd_init → floppy_init → sti → move_to_user_mode → fork。随后分别展示父进程 pause 和子进程 init，不能把某次调度先后写成必然规律。

### S5　对齐缺页过程、虚存和物理内存

**涉及**　`js/steps/90-hello.js:210,379–456`、`js/data/phases.js:78–84`、`js/ui-vmem.js:63–77`、`js/ui-mem.js:49–110`、`js/ui-tabs.js:12`、`js/verify.js`。

- [x] 复现第 315 步线性地址为 0、第 310–314 步参数页缺失，以及第 186 步手动看低 1MB 时仍显示 4–16MB 页框池。
- [x] 同屏区分逻辑偏移 0、槽 4 的段基址 0x10000000、CR2 线性地址 0x10000000、页目录索引 64、tmp=0 和正文文件块 1。错误码 bit 0 是存在性或保护冲突，bit 1 表示读写。重试源自页故障的 fault 语义。
- [x] 还原 `put_page` 写入 `page | 7` 的语义。把段用途与 PTE 的 P、R/W、U/S 位分列。第 310 步就展示已挂回的参数页，第 317 步增加正文页。未知映射标“未展示”。页框按真实高端向下顺序示意，不把地址示例写作运行测量值。
- [x] 对每个区域先与窗口求交集再算高度。裁剪后的集合同时供图例、计数和绘图使用，重叠地址按区间并集计数。窗口改变时刷新标题和布局。保留手动视窗只覆盖当前步的行为。

```js
const linear = at(315).current * 0x04000000 + 0;
assert.equal(linear, 0x10000000);
assert.equal(linear >>> 22, 64);
assert.ok(current(at(310)).pages.some(p => p.l === 0x3fff));
assert.ok(current(at(317)).pages.some(p => p.l === 0 && (p.pte & 7) === 7));
const clippedSize = (r, top) => Math.max(0, Math.min(top, r.start + r.size) - Math.max(0, r.start));
assert.equal(clippedSize({ start: 0x400000, size: 0xc00000 }, 0x100000), 0);
```

**验收**　从第 309 步顺播到 319，倒回 315，再独立加载 317。页表、当前任务和内存区域与同号快照相同。第 186 步低窗口图例与标题都为 0–1MB，滚动内容不再因越界区域膨胀至 8384px。

### S6　桌面阅读布局

**涉及**　`index.html`、`css/layout.css:24–84`、`css/panels.css:1–35,89–108,149–175`、`css/theme.css:23–30`、`js/ui-code.js:61–109`、`js/ui-vmem.js:63–85`。

- [x] 用 S0 浏览器脚本在六个尺寸先测量阶段标签中心命中、当前行宽度、虚存 text 底边与视图底边。第 279 步说明滚到底再进入 280，复现开头被跳过。
- [x] 将十阶段导航放到顶栏下方，横跨两栏。左栏标题展示当前源码文件及行号，与右栏视图标签对齐。窄桌面保持双栏，必要时允许横向滚动。避免上下堆叠再全局隐藏溢出。
- [x] 虚存段的地址和色块改用同排网格，移除地址元素纵向 62px 占位。零长度段合并成边界标记，正文与数据可通过图内滚动到达。物理块优先显示短名称、字节数和起点。
- [x] 说明区初始高度建议为 `clamp(160px, 22vh, 220px)`，支持展开和拖动。先用一两行讲动作，长解释和出处按需展开。建议正文 14–15px，辅助字 12–13px。用文本节点与强调节点展示，不直接注入 HTML。新步 `noteEl.scrollTop = 0`，同一步手动换视图保持阅读位置。

```css
.vm-stack {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  grid-auto-rows: minmax(24px, auto);
  overflow: auto;
  min-height: 0;
}
.vm-stack .vm-seg { height: auto; }
```

同步删除 `js/ui-vmem.js` 写在段元素上的百分比行内高度，避免其覆盖 CSS。布局验收按内容能否读到判断，长篇解释允许在展开后滚动。

| 桌面视口 | 修复前说明需滚动 | 第 317 步原问题 |
|---|---:|---|
| 1200×800 | 251/320 | 右栏底边超出窗口 452px |
| 1280×720 | 312/320 | text 底边越界 254px |
| 1366×768 | 302/320 | text 底边越界 190px |
| 1440×900 | 297/320 | text 底边越界 32px |
| 1536×864 | 287/320 | text 底边越界 68px |
| 1920×1080 | 272/320 | text 可见，说明仍需滚动 |

**验收**　六个尺寸下，十个阶段中心点均能命中自身，当前动作首屏可读，源码和说明可分别滚动，六种窗口均能读到 text、data 和完整出处。第 279 → 280 步说明从开头开始。

### S7　让动画完整表达变化

**涉及**　`js/player.js:22–55,101–109`、`js/ui-tabs.js:85–114`、`js/ui-vga.js:12–98`、`js/merge.js:17–20,164,195–202`、`js/ui-topbar.js:53`、`js/ui-vmem.js:72–75`、`css/panels.css:78,108,120,145`。

- [x] 先测第 228–232 步。在离开 230 前记录 `L011.ui.vga.shown.length` 与 `L011.state.vga.out`。原先 2× 只有 63/83 个字符。记录第 105、144 步模式高亮和第 317 步页表高亮，当前均缺失。
- [x] 保留 0.5×、1×、2×、4×。按实际经过时间批量揭示字符，4×、跳步、倒放和减少动态效果时直接落定。切走或暂停时终止旧定时器并同步最终文本与光标，防止过时回调写入新帧。
- [x] 显式 focus 优先，普通寄存器变化不独占右栏。保留手动 8 帧锁定和关闭跟随功能。默认播放原有 76 次视图切换和 32 段单帧停留作为对照，逐项检查关键事件是否看完。
- [x] 按槽位和逻辑页号组合比较映射，使用稳定键而非对象引用。对比前后 mode，给变化的 PTE 和模式一次性高亮，首次加载和大跨度跳步直接显示最终值。VGA 只更新变化的格子及前后光标。减少动态效果时关闭 flash、pulse 和 blink，保留静态边框。
- [x] 正确性验收后再增强第 48 步的复制、第 84–91 步的八轮搬移和第 315–317 步的地址换算。复制保留源块，目标块增长，箭头分别标明地址和长度。静止画面也要能读懂结果。

```js
const revealCount = (total, elapsed, duration) =>
  duration <= 0 ? total : Math.min(total, Math.floor(total * elapsed / duration));
assert.equal(revealCount(46, 350, 350), 46);
assert.equal(revealCount(46, 0, 0), 46);
const pageKey = (proc, entry) => [proc.slot ?? proc.pid, entry.l].join('/');
assert.equal(pageKey({ slot: 4, pid: 6 }, { l: 0 }), '4/0');
```

**验收**　四档速度下第 230 步离开前显示 83/83，319 步完整显示输出。播放中连续变速、暂停、后退、跳到末步，没有旧字符重现。切换系统减少动态效果后无闪烁。测量真实 DOM 更新，不能只看状态重建时间。

### S8　整体验收与文档同步

- [x] 从根目录运行以下命令。新增测试文件完成前，基线只运行前两条。

```sh
node tools/check.mjs
node --test test/merge.test.mjs
node --test test/boot-flow.test.mjs
git diff --check
```

- [x] 分别核验双击离线启动和回环 HTTP 自动化。六种尺寸各走 320 步，1440×900 逐个独立加载全部链接。再按 0 → 42 → 56 → 105 → 144 → 187 → 209 → 227 → 233 → 263 → 279 → 280 → 296 → 315 → 317 → 319 和逆序手动抽查。
- [x] 对照原报告保留第 0、56、279、280、317、319 步的修复后截图，记录浏览器、窗口、播放速度和实际失败信息。手动选择的视图可以不同，同号帧的系统状态应一致。
- [x] 更新 `README.md` 的两条引导路径、证据说明、快捷键、实际复测命令和已知限制。核对共享帧与 `panim/tools/gen-frames.mjs` 的兼容性，原生版如需同步生成，单独记录。交接文档仅将真实完成的项目改为完成。

## 四、证据边界

对照 [Linux 0.11 历史源码包](https://cdn.kernel.org/pub/linux/kernel/Historic/old-versions/linux-0.11.tar.gz) 的 `boot/bootsect.s`、`init/main.c`、`kernel/fork.c`、`kernel/sched.c`、`kernel/sys.c`、`fs/open.c`、`fs/char_dev.c`、`mm/page.s`、`mm/memory.c`，以及 [80386 参考手册 §9.8.14](https://www.scs.stanford.edu/05au-cs240c/lab/i386/s09_08.htm)。项目教学版和历史原版行号可能不同，以函数和指令为准。

当前可验证帧表、内置源码、记录字节与助记符的对应关系和浏览器显示。缺少匹配的 Image、hdc-0.11.img、System.map 与模拟器跟踪。不能确认的 Shoelace 复制过程、真实 BIOS 几何参数、特定构建的运行地址继续标为未核实。若后续取得原始输入，先核对构建和镜像来源，再运行提取脚本并检查差异。

## 五、修复后验收记录

2026-12-29，基线 `7366797`，Chromium 160.0.8195.19，Node 26.15.0。原报告保持原样。以下为 S0–S8 完成时的工作区结果，后续以 `7fed89d` 提交。后续修复和复测见[交接记录](../../../HANDOFF.md)。

| 条目 | 结论 | 验证内容 |
|---|---|---|
| R01 | 页面通过，历史路径未核实 | 0–41 为硬盘导读，38 保留覆盖冲突，42 重建软盘启动现场，旧镜像不再继承 |
| R02 | 已收录字节通过 | 从已有记录生成 MOVSW、CALL 0x147、ES:[SI+1…3]、TEST DL；19 的调用参数标为未知。未读取原盘 |
| R03 | 通过 | 26、28、29、30 的 LBA 为 1320、80、34642、34656。软驱 0、内核 0x0301 与 BIOS 盘号分开。58、59、79 无传输字段 |
| R04 | 通过 | 122–132、188–203 回看保留现场。210 首次 fork，223 父返回，224 进入 pause，227 子恢复 |
| R05 | 通过 | 独立加载任务错配 51 → 0，317 为槽 4、PID 6 |
| R06 | 通过 | 运行中的子进程不再为 UNINT；260–262 为登录子任务，295、296 返回值分别为 6、0；内核和保存的用户段分开 |
| R07 | 通过 | 310 挂回参数页，315 的 CR2=0x10000000、目录索引 64，316 取文件块 1–4，317 新增正文映射，页框为示例 |
| R08 | 通过 | 233 的 init 未取得控制终端，261 后重新打开 tty0 才取得。318 从 fd 1 分派到 tty_write(0,…) |
| R09 | 通过 | 279 与 280 的屏幕和光标相同，均为 170 字符；319 保留命令和输出，光标 (10,0) |
| R10 | 通过 | 四类证据独立标示，推演检查逐帧出处。165 初始化请求数组；未重新采集运行证据 |
| R11 | 通过 | 1440×900 独立加载和顺序回放各 320 次，每次恰好一个可见面板，空白 200 → 0 |
| R12 | 通过 | 六种尺寸的全部阶段中心点均命中自身，317 的 text/data 可见，当前源码行无超宽 |
| R13 | 通过 | 六种尺寸每步动作至多两行，默认说明区溢出 0。详情可展开和拖动，同帧换视图保留滚动，279→280 归顶 |
| R14 | 通过 | 186 的 1 MB 窗口裁剪后为 7 区，覆盖并集 921504 B，不含高端页框池 |
| R15 | 通过 | 四档输出均完整，自动跟随切换 76 → 40 次，单帧停留 32 → 3 段（263、316、319） |
| R16 | 通过 | 105、144 模式高亮，317 页键 4/0 高亮。48 保留源块，84–91 按轮更新源、目标地址和长度。减少动态效果时活跃动画为 0 |
| R17 | 通过 | 数字键 1/2/0，方向键、Home、End、空格、原生按钮、8 步锁定、未读圆点、视图与进程图例通过 |

### 浏览器复测

直接打开本机 file URL 与回环 HTTP 分别运行同一套检查。两套均覆盖 320 个新文档、320 次单页推进、6 × 320 次尺寸回归、16 个关键步骤正逆序快照比较。尺寸为 1200×800、1280×720、1366×768、1440×900、1536×864、1920×1080。浏览器自动化直接加载本地文件，未执行 Finder 双击或测试其他浏览器。

| 速度 | 旧版已显示字符 | file 已显示 / 应显示 | HTTP 已显示 / 应显示 | 修复后实测停留时间（file / HTTP） |
|---|---:|---:|---:|---:|
| 0.5× | 83 | 83/83 | 83/83 | 1405 / 1409 ms |
| 1× | 83 | 83/83 | 83/83 | 710 / 708 ms |
| 2× | 63 | 83/83 | 83/83 | 354 / 356 ms |
| 4× | 83 | 83/83 | 83/83 | 184 / 184 ms |

在停留预算 89% 处读取真实 VGA 文本、格数和光标，离开 230 前再次核对。附加检查包括第 319 步输出、暂停、连续变速、切走、倒退与陈旧回调。首次运行的测试脚本在汇总时出现 `ReferenceError: samples is not defined`，已修复并完整重跑，最终无失败。

修复后截图为 1366×768、静止、减少动态效果开启，第 280 步手动选择 VGA 与上一步对照。[第 0 步](../../../output/playwright/after/step-0.png) · [第 56 步](../../../output/playwright/after/step-56.png) · [第 279 步](../../../output/playwright/after/step-279.png) · [第 280 步](../../../output/playwright/after/step-280.png) · [第 317 步](../../../output/playwright/after/step-317.png) · [第 319 步](../../../output/playwright/after/step-319.png)

### 可重跑命令与边界

在项目根目录运行 `node tools/check.mjs`、`node --test test/merge.test.mjs`、`node --test test/boot-flow.test.mjs`、`git diff --check`。实际为 320 帧、10 组自检无失败，单测 15/15 和 13/13，差异检查无输出。安装开发用 Playwright 和 Chromium 后，使用 `node tools/review.mjs --screenshots`，再以 `node tools/review.mjs http://127.0.0.1:38128/` 检查已启动的本机服务。

S8 验收时，原生导出脚本连同 plug.c 在临时副本内生成 320 帧，未改仓库中的 frames.h，未编译或运行原生版。生成器通过 `--from-bundle` 保留原有 C 与汇编源码，只有两个 hdc 反汇编条目的注解变化。原始输入缺失，不能重新验证运行轨迹、真实软盘参数或物理页号。
