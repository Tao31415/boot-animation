// 阶段 4：setup.s —— 在 0x90200 收集 BIOS 参数 → 把 system 搬到 0 → 开 PE。
// 行号取自 boot/setup.s（229 行）：:36-104 探参、:108 cli、:112-125 do_move、
// :129-133 end_move + lidt/lgdt、:137-143 8042/A20（:196-201 是 empty_8042 本体）、
// :145-178 重编程 8259（本阶段一句话带过）、:185-191 lmsw + jmpi 0,8、:203-222 是 gdt/idt_48/gdt_48 数据。
// 本文件的十六进制常量有两类来源：源码本身（:行号），以及 ./Image 里 setup 那 2048B 的实测字节
// （setup 位于 Image 偏移 0x200–0x9FF，实测只有 0x200–0x337 共 312 字节有内容）。

(function () {
  'use strict';
  var S = window.L011.STEPS;

  // do_move 每轮的段号：es = 目的地段，ds = 源段 = es + 0x1000，ax 是 add 之后（下轮的目的段）。
  // 每轮 rep movsw 搬 cx=0x8000 次 × 2B = 65536 B；累计落位字节数 = 轮号 × 64KB。
  function round(n) {                       // n = 1..8
    return { es: (n - 1) * 0x1000, ax: n * 0x1000, ds: n * 0x1000, cum: n * 0x10000 };
  }
  function moved(n, txt) {
    var r = round(n);
    return { name: 'system@0x00000', start: 0x00000, size: r.cum, color: 'sys',
             label: txt, from: 'setup do_move：rep movsw ×' + n };
  }

  S.push(
    /* ============================================================ 锚点：进 setup */
    {
      action: "远跳到 9020:0000，开始执行 setup。",
      no: 72, phase: 'setup', anchor: true, mode: 'real', memWindow: 'low', tag: 'verified', focus: 'mem',
      src: { file: 'boot/setup.s', line: 36, endLine: 37, expect: 'mov ax,#INITSEG' },
      what: 'bootsect 末尾的 `jmpi 0,SETUPSEG` 把 CPU 送到 CS=0x9020、IP=0（线性 0x90200）—— setup 接手。第一行就是 `mov ax,#INITSEG / mov ds,ax`：ds=0x9000，因为下面所有参数都要按 [0]、[2]、[4]… 写进 0x90000:0x0000。本阶段 34 帧干四件事：一串 BIOS 中断探参（73–82）、把 system 从 0x10000 搬到 0x00000（83–92）、lidt/lgdt + 8042 开 A20（93–100，GDT 内容回头看 101–104）、lmsw 开保护模式跳 0x0（105）。屏幕上此刻仍然只有 bootsect 那一句 "Loading system ..." 和它自带的两个 CR LF —— 也就是 L0 有字、L1 空、光标停在 (2,0)，本阶段一个字都不往屏上写（帧 89 的 why 讲了为什么连那行字都动不到），"Partition table ok." 要到阶段 8 帧 229 才出现。',
      why: "从软盘装入的 setup 从 0x90200 开始运行。ES 仍保留 read_it 退出时的 0x4000，接下来 setup 将自行设置所需段寄存器。",
      cite: 'boot/setup.s:17-19（INITSEG/SYSSEG/SETUPSEG）、:31 entry start、:36-37；boot/bootsect.s:139（jmpi 0,SETUPSEG）、:57-62（DS/SS=0x9000、SP=0xFF00）、:38-39,89-90,107-110,151-160,192-196（ES 走 0x9000→0x1000→ENDSEG=0x4000，BX 归 0）、:43,118,133（AX = root_dev，实测 0x0301）、:52-53,68,83-88,209（SI=DI=0；DL 一路写死 0，读磁盘几何用的是 INT 13h AH=08h 且 drive=0）；实测 ./Image 偏移 0x200–0x337：setup 2048B 里只有 312B 有内容，gdt 在其中的 0x114；实测 Image 0x1FC = 01 03',
      regs: { CS: 0x9020, IP: 0x0000, DS: 0x9000, ES: 0x4000, SS: 0x9000, SP: 0xFF00,
              AX: 0x0301, BX: 0x0000, CX: 0x0000, DX: 0x0000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [
        { name: 'int-vector', start: 0x00000, size: 1024, color: 'lo', label: 'INT 向量表', from: 'BIOS' },
        { name: 'bios-data', start: 0x00400, size: 512, color: 'lo', label: 'BIOS 数据区', from: 'BIOS' },
        { name: 'image-bootsect', start: 0x7c00, size: 512, color: 'boot', label: '软盘引导扇区', from: 'Image' },
        { name: 'system@0x10000', start: 0x10000, size: 125601, color: 'sys', label: 'head.s + system（bootsect 从软盘 A 读入的那次构建）—— 125601B，System.map 就是它的；与 hdc 里旧构建的 125440 是两份东西（帧 42）', from: 'Image 0xA00–末尾' },
        { name: 'bootsect@0x90000', start: 0x90000, size: 512, color: 'boot', label: 'bootsect（新家，已跑完）—— 等 setup 来覆盖', from: 'rep movw 自 0x7C00' },
        { name: 'setup@0x90200', start: 0x90200, size: 2048, color: 'set', label: 'setup 正在这里执行', from: 'Image 0x200–0x9FF' }
      ] },
      procs: { upsert: [] },
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', ''] }
    },

    /* ==================================================== 73–82：BIOS 探参，逐条写参数块 */
    {
      action: "读取光标位置，写入引导参数区。",
      no: 73, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 38, endLine: 41, expect: 'mov ah,#0x03' },
      what: '第 1 条：`mov ah,#0x03 / xor bh,bh / int 0x10` 读第 0 页的光标位置，BIOS 把行放 DH、列放 DL，回来 `mov [0],dx` 写进 0x90000:0x0000 —— 于是 0x90000=列、0x90001=行。参数块从这一帧起盖在已经跳走的 bootsect 身上，所以 drop 掉 bootsect@0x90000。',
      why: '"盖在 bootsect 身上"是源码注释里说好的（:8-12：放到 0x90000-0x901FF，也就是 boot 块原来待的地方）—— 那 512B 已经执行完，system 又在 0x10000，这是当时全机器最划算的落脚处。读它的是 kernel/chr_drv/console.c:39-40 的 ORIG_X/ORIG_Y（`*(unsigned char *)0x90000` / `0x90001`），con_init 靠它把光标接回 BIOS 停下的位置，而不是从 0 行开始刷。还有一点别被顶栏骗了：DX 上一帧只有低字节是被 bootsect 写死的 0，这一帧 int 0x10 之后整个 DX 变成 BIOS 的光标行列 —— 具体值本机没实测，所以这里只写落点不写数；BX/CH:CL 同理（BIOS 顺手写的光标形状）。',
      cite: 'boot/setup.s:33-41、:8-12；kernel/chr_drv/console.c:39-40；boot/bootsect.s:133 + :43,249-251（0x901FC 处 root_dev=0x0301 是 bootsect 写的，setup 全程不碰这 2 字节）；init/main.c:60（ORIG_ROOT_DEV=0x901FC）；实测 Image/hdc 的 0x1FC 都是 01 03',
      regs: { AX: 0x0300, DS: 0x9000 },
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块（setup 逐条填写）', from: 'setup :41 mov [0],dx（光标列/行）' }
      ], drop: ['bootsect@0x90000'] },
      focus: 'mem'
    },
    {
      action: "调用 INT 15h 获取扩展内存大小。",
      no: 74, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 44, endLine: 46, expect: 'mov ah,#0x88' },
      what: '第 2 条：`int 0x15` 配 AH=88h 问 BIOS "1MB 以上还有多少连续内存"，返回 AX=KB 数，`mov [2],ax` 存进 0x90002。本机 EXT_MEM_K=15360 KB = 15MB，加上低端那 1MB 就是 16MB。',
      why: '这是全动画里唯一一个决定内核能长多大的数：init/main.c:112 的 `memory_end = (1<<20) + (EXT_MEM_K<<10)`，:113 再 `&= 0xfffff000` 页对齐、:114-115 封顶 16MB，:116-122 按 memory_end>12MB 挑 buffer_memory_end=4MB 并令 main_memory_start 等于它。BIOS 从来不算 1MB 以下那段（它按 64KB 段粒度报告 1MB 以上的连续区），所以低端 1MB 是内核自己加回去的。换一台机器这一帧就得换数：facts.js 里的 15360 是按 QEMU `-m 16` / Bochs `megs: 16` 配的实测值。',
      cite: 'boot/setup.s:42-46；facts.js mem.EXT_MEM_K=15360 / MEMORY_END=0x1000000 / BUFFER_MEMORY_END=0x400000 / MAIN_MEMORY_START=0x400000；init/main.c:58,110-122；spec:design §7.1 表末行',
      regs: { AX: 0x3c00 },
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块（setup 逐条填写）', from: 'setup :46 mov [2],ax = 15360 KB' }
      ] },
      focus: 'mem'
    },
    {
      action: "查询当前视频模式与屏幕列数。",
      no: 75, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 50, endLine: 53, expect: 'mov ah,#0x0f' },
      what: '第 3 条：AH=0Fh 的 INT 10h 读当前视频状态 —— AL=模式、AH=窗口列数、BH=显示页、BL=彩色模式 —— 回来两条 `mov [4],bx` 和 `mov [6],ax`，即 0x90004 存页号、0x90006 存"模式+列数"这一个字。',
      why: '偏移不是随便挑的，读的一侧已经把布局钉死了：console.c:41 `ORIG_VIDEO_PAGE = *(unsigned short *)0x90004`、:42 `ORIG_VIDEO_MODE = (*(unsigned short *)0x90006) & 0xff`、:43 `ORIG_VIDEO_COLS = (... & 0xff00) >> 8`。也就是说 setup 写进去的一个字被内核拆成"低字节=模式、高字节=列数"两半用，con_init 由此决定 80 列还是 40 列、是否单色（:629 判 ORIG_VIDEO_MODE==7）。这一步之后 AL/AH 是 BIOS 给的，本机没实测，所以本帧只报落点。',
      cite: 'boot/setup.s:48-53（含原文注释 ! bh = display page / ! al = video mode, ah = window width）；kernel/chr_drv/console.c:41-43,629',
      regs: { AX: 0x0f00 },
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块（setup 逐条填写）', from: 'setup :52-53 mov [4],bx / mov [6],ax' }
      ] },
      focus: 'mem'
    },
    {
      action: "查询 EGA/VGA 显示参数。",
      no: 76, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 57, endLine: 62, expect: 'mov ah,#0x12' },
      what: '第 4 条：AH=12h、BL=10h 的 INT 10h 是 EGA/VGA 专属查询（老 MDA/CGA 会返回别的东西），三个返回值连着写进 [8]、[10]、[12]，即 0x90008/0x9000A/0x9000C 共 6 字节。',
      why: '为什么"顺手"存三份：console.c:44-46 就等着这三个字 —— `ORIG_VIDEO_EGA_AX/BX/CX` 分别在 0x90008/0x9000a/0x9000c，con_init 用 BX 的高字节判断是不是 EGA 类显卡、要不要走那套 feature bit。本帧故意不写 regs：`mov ah,#0x12` 只定死高字节，低字节 AL 还是上一帧 INT 10h 返回的视频模式号（本机未实测，标准 VGA 上是 3），BL=0x10 由 :58 写死但 BH 是残留值 —— 顶栏沿用上一帧的数，别当读数。',
      cite: 'boot/setup.s:55-62；kernel/chr_drv/console.c:44-46',
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块（setup 逐条填写）', from: 'setup :60-62 mov [8],[10],[12]（EGA 信息）' }
      ] },
      focus: 'mem'
    },
    {
      action: "从 BIOS 向量表定位并复制第一块硬盘的参数。",
      no: 77, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 66, endLine: 74, expect: 'mov ax,#0x0000' },
      what: '第 5 条不问 BIOS，而是抄 BIOS 内存：`mov ax,#0x0000 / mov ds,ax` 先把 ds 归零，`lds si,[4*0x41]` 从线性 0x0104（= INT 41h 的向量槽）取出 far pointer —— LDS 一条指令同时装载 ds 和 si —— 然后 es=INITSEG、di=0x0080、cx=0x10，`rep movsb` 把 BIOS 里那块 16 字节的硬盘 0 参数表抄到 0x90080。',
      why: '数字全在源码里：4*0x41=0x104、cx=0x10=16 字节、di=0x0080。落点为什么是 0x0080 —— init/main.c:59 `DRIVE_INFO (*(struct drive_info *)0x90080)`，:102 那个结构体是 `char dummy[32]`：硬盘 0 占 0x90080–0x9008F、硬盘 1 占 0x90090–0x9009F，正好两半拼成 32 字节，main.c:111 整体拷进内核变量 drive_info，:172 再 `setup(&drive_info)` 交给块层。注意"抄磁盘参数"用的是 BIOS 已经准备好的参数表指针，**不是** INT 13h AH=08h —— 这份 setup.s 里唯一的 INT 13h 在 :92，是下一件事。lds 改写后的 ds/si 是 BIOS ROM 里的地址，本机没实测，所以顶栏的 DS 停在这段的起点 0x0000。',
      cite: 'boot/setup.s:64-74；init/main.c:59,102,111,172；INT 41h=固定磁盘 0 参数表指针属 BIOS 约定（本仓库无从实测，语义按约定述）',
      regs: { AX: 0x9000, DS: 0x0000, ES: 0x9000, DI: 0x0080, CX: 0x0010 },
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块（setup 逐条填写）', from: 'setup :73-74 rep movsb 16B → [0x0080] hd0' }
      ] },
      focus: 'mem'
    },
    {
      action: "复制第二块硬盘的参数表，稍后检查设备是否存在。",
      no: 78, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 78, endLine: 86, expect: 'mov ax,#0x0000' },
      what: '第 6 条：同一套动作抄硬盘 1 —— `lds si,[4*0x46]` 读线性 0x0118（INT 46h 的向量槽）拿 hd1 参数表，di=0x0090、cx=0x10，`rep movsb` 抄到 0x90090。',
      why: '4*0x46=0x118，16 字节，落点 [0x0090] 紧接 hd0 那 16 字节，两个加起来正好是 main.c:102 那个 `dummy[32]`。为什么还要 `mov ax,#0x0000 / mov ds,ax` 再来一遍：上一帧的 lds 把 ds 改成了 BIOS 参数表所在段，不重新归零就读不到 0:0x118 —— 这也是 :66 和 :78 两处都显式清 ds 的原因。',
      cite: 'boot/setup.s:76-86；init/main.c:59,102（drive_info 32B = hd0 16B + hd1 16B）',
      regs: { AX: 0x9000, DS: 0x0000, ES: 0x9000, DI: 0x0090, CX: 0x0010 },
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块（setup 逐条填写）', from: 'setup :85-86 rep movsb 16B → [0x0090] hd1' }
      ] },
      focus: 'mem'
    },
    {
      action: "查询第二块硬盘的类型，这一步不读扇区。",
      no: 79, evidence: 'example', phase: 'setup', tag: 'inferred',
      src: { file: 'boot/setup.s', line: 90, endLine: 95, expect: 'mov ax,#0x01500' },
      what: '第 7 条是本文件里唯一一次 INT 13h：`mov ax,#0x01500` 即 AH=15h（"取驱动器类型"）、AL=0，`mov dl,#0x81` 指定第二块硬盘，`int 0x13` 问一句"hd1 到底在不在"；`jc no_disk1` 是 BIOS 直接报错就走，`cmp ah,#3 / je is_disk1` 是 BIOS 报了 3 才认这块盘。源码注释就一句 "Check that there IS a hd1 :-)"。',
      why: '为什么整帧 inferred：(1) AX=0x01500 → AH=15h 是字节算出来的硬事实，但 AH=15h 的返回码含义属 BIOS 规范、本仓库无从实测，"AH==3 才算 hd1 在位"只能按代码的控制流这么读；(2) 返回到 CF/AH 的实际值机器相关，不填。DX 也只有低字节 0x81 由 :91 写死，高字节 DH 还是帧 73 那次 INT 10h 返回的光标行号（未实测），顶栏按 0x0081 显示。顺带纠正一个流传很广的说法（也是本次补帧任务摘要里的说法）：0.11 里用 INT 13h **AH=08h** 读磁盘几何的是 bootsect（boot/bootsect.s:83-88，而且它把 DL 写死成 0），setup 里唯一的 INT 13h 就是这里的 AH=15h 在位探测，磁盘参数则是帧 77/78 从 BIOS 参数表抄来的。本仓库的 hdc-0.11.img 只挂了一块盘，所以实验机器上多半跳去 no_disk1 —— 但这也是推的。',
      cite: 'boot/setup.s:88-95；boot/bootsect.s:83-88（AH=08h 在那儿）；对照 boot/setup.s:64-86（磁盘参数其实来自 BIOS 参数表）；推断依据=源码控制流 jc/cmp ah,#3/je is_disk1，返回码语义属 BIOS 规范未实测',
      regs: { AX: 0x1500, DX: 0x0081 },
      disk: { op: 'bios', dev: 0x81, ah: 0x15,
              note: 'INT 13h AH=15h 问第二块硬盘在不在 —— 不传数据，只拿 CF/AH；决定 [0x0090] 那 16 字节留不留' },
      focus: 'disk'
    },
    {
      action: "若第二块硬盘不存在，清零对应的 16 字节。",
      no: 80, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 96, endLine: 103, expect: 'no_disk1:' },
      what: '没有 hd1 就把刚抄来的表抹掉：es=INITSEG、di=0x0090、cx=0x10、ax=0x0000，`rep stosb` 往 0x90090 写 16 个 0。is_disk1: 是个空标号，两条路在这儿合流。',
      why: '为什么清 0 而不是"别管它"：上一帧无条件抄过 hd1 的参数表，BIOS 那块内存里本来就有垃圾（或上一台机器的值），留着会让内核以为有第二块盘。清完之后 drive_info 的后 16 字节全 0，块层认不出合法几何就不注册 hdb。注意 stosb 只用 AL，ax=0 是保证 AL=0；CX=0x10 在这里第二次出现（和 :72 的 rep movsb 一样长度），所以 [0x0080] 和 [0x0090] 两半永远等长。',
      cite: 'boot/setup.s:88-104（:96-103 no_disk1、:104 is_disk1）；init/main.c:59,102（DRIVE_INFO 32B 的布局）',
      regs: { AX: 0x0000, ES: 0x9000, DI: 0x0090, CX: 0x0010 },
      disk: 'clear',
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块（setup 逐条填写）', from: 'setup :102-103 rep stosb 清零 [0x0090]' }
      ] },
      focus: 'disk'
    },
    {
      action: "检查保存在 0x90000 附近的引导参数。",
      no: 81, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 9, endLine: 12 },
      what: '探参结束，0x90000–0x901FF 这 512B 现在的样子：[0x00] 光标列/行、[0x02] EXT_MEM_K=15360、[0x04] 显示页+列数、[0x06] 视频模式+窗口宽、[0x08]/[0x0A]/[0x0C] EGA 三项、[0x80–0x8F] hd0 参数表、[0x90–0x9F] hd1 参数表（可能整 16 字节为 0）、[0x1FC] root_dev=0x0301。剩下没被写过的地方还是 bootsect 那 512B 的机器码。',
      why: '这是一张"两套数据共用一块内存"的地图：setup 写的部分集中在开头 0xA0 字节内，bootsect 留的 root_dev 在末尾 0x1FC，中间大片是已执行完的死代码 —— 谁都不读，所以留着不碍事。root_dev 这一格按**实测的 0x0301** 记账：0x901FC 的来历是 :249-251 的 `.org 508 / root_dev: .word ROOT_DEV`（508=0x1FC）加上 bootsect 被搬到 0x90000，bootsect.s:133 又原样把同一个值写回去。源码 :43 的字面量是 `ROOT_DEV = 0x306`（次设备号 6），可 Image 偏移 0x1FC 与 hdc 里 /Image 的同一偏移实测都是 `01 03` = 0x0301 —— 这颗镜像是改过常量重编的，动画显示实际加载到的那一个；按 :42 的注释 "0x301 - first partition on first drive etc"，0x0301 = 主设备号 3（硬盘）+ 次设备号 1，即第一块盘的第 1 个分区。两者都非 0，bootsect 的 root_defined 快路径与后面 mount_root() 的判定都不受影响。为什么现在不搬走：源码注释说了 "It is then up to the protected mode system to read them from there before the area is overwritten for buffer-blocks" —— 参数块就地躺着，等内核读完之后被 buffer 池回收。',
      cite: 'boot/setup.s:9-12,36-104；boot/bootsect.s:41-43,133,249-251；init/main.c:58-60,110-112；kernel/chr_drv/console.c:39-47；spec:design §7.1（boot 参数块那行）',
      phys: { upsert: [
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set',
          label: 'boot 参数块：[0]/[2]/[4]/[6]/[8..C]/[80]/[90] + 末尾 [1FC] root_dev', from: 'setup :36-104 填完' }
      ] },
      focus: 'mem'
    },
    {
      action: "CLI 关闭可屏蔽中断，准备搬移内核。",
      no: 82, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 108, expect: 'cli' },
      what: '`cli` —— 注释原文 "no interrupts allowed !"。从这里一直到内核自己开中断（init/main.c:136 的 `sti();`，上一行注释还特意写 "Interrupts are still disabled"），中间隔着搬 512KB、换 GDT、开 PE、建 IDT，全程不许有中断进来。',
      why: '为什么现在关：此刻 IDT 还是 BIOS 那套 16 位实模式向量表，而下一步 do_move 要往 0x00000–0x0FFFF 写内核正文 —— 正好是向量表所在的地方。真在这时候来个 IRQ/异常，CPU 查 [0x00000+4*n] 拿到的已经是 head.s 的字节，跳过去就是执行垃圾。而且 setup 全程不碰栈指针（SS:SP 还是 bootsect 随手设的 0x9000:0xFF00），能不带包袱地跑完这一段全靠 IF=0。',
      cite: 'boot/setup.s:106-108；init/main.c:107,136；kernel/chr_drv/console.c:39-47（被搬移覆盖的 0x00000 起那 1KB 里有 BIOS 向量）',
      focus: 'mem'
    },

    /* ============================================== 83–92：do_move 把 system 搬到 0 */
    {
      action: "准备按 64 KB 为单位搬移 system。",
      no: 83, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 112, endLine: 113, expect: 'mov ax,#0x0000' },
      what: '搬家前的两行：`mov ax,#0x0000` 给出第一轮的目的段（es=0 → 线性 0x00000），`cld` 把 DF 清 0 让 movs 的地址往前涨。注释："first we move the system to it\'s rightful place"。',
      why: '为什么非搬到 0 不可：head.s 里 `pg_dir:` 是整个内核文件的第一个标号（head.s:16），`startup_32` 紧贴其后（head.s:18），链接地址就是 0；:191 那句 `jmpi 0,8` 跳的也是线性 0x00000。system 现在住在 0x10000（bootsect 的 SYSSEG=0x1000），不搬过去，所有绝对地址全错。另外注意 cld 不是防呆 —— 源和目标每轮都是"往前涨"的，DF=1 就倒着搬了。',
      cite: 'boot/setup.s:110-113；boot/head.s:16,18；boot/bootsect.s:38（SYSSEG=0x1000 → 0x10000）；facts.js kernelFile.systemStart=2560 / systemBytes=125601',
      regs: { AX: 0x0000 },
      focus: 'mem'
    },
    {
      action: "第 1 轮搬移。将 0x10000 起的 64 KB 复制到 0x00000。",
      transfer: { from: 0x10000, to: 0x0, bytes: 65536 },
      no: 84, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: 'do_move 第 1 轮：`mov es,ax` → es=0x0000（目的地 0x00000），`add ax,#0x1000` → ax=0x1000，`cmp ax,#0x9000` 不等 → `mov ds,ax` → ds=0x1000（源 0x10000），di=si=0、cx=0x8000 → `rep movsw` 一次搬 32768 个字 = 65,536 字节：0x10000–0x1FFFF → 0x00000–0x0FFFF。内存条上第一格落定。',
      why: "从 0x10000 向低地址搬移，目标比源低 64 KB。第一次复制即覆盖低端的中断向量、BIOS 数据和 0x7C00 的旧引导扇区。图中向量和数据区暂作地址参照。",
      cite: 'boot/setup.s:114-125；verify.js OVERLAP_OK（system@0x00000 与 int-vector/bios-data 同址）；spec:design §十 风险 3',
      regs: { ES: 0x0000, AX: 0x1000, DS: 0x1000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(1, 'system 第 1 轮落位：0x00000–0x0FFFF（64KB）') ], drop: ['image-bootsect'] },
      focus: 'mem'
    },
    {
      action: "第 2 轮搬移。将 0x20000 起的 64 KB 复制到 0x10000。",
      transfer: { from: 0x20000, to: 0x10000, bytes: 65536 },
      no: 85, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: '第 2 轮：es=0x1000（目的地 0x10000）← ds=0x2000（源 0x20000），又是 65,536 字节。**这一轮搬完，system 的 125,601 字节全部到位**：尾巴 0x20000–0x2EAA0 那 60,065 字节落到 0x10000–0x1EAA0，所以源侧那块已经没有有效内容了 → drop system@0x10000。',
      why: '目的地 0x10000 正是上一轮的源 —— 这是设计好的：上一轮已经把 0x10000–0x1FFFF 的内容抄到 0 了，现在拿 0x20000 的东西盖它，一步不浪费。125,601 = 0x1EAA1 是 facts.js kernelFile.systemBytes 的实测值（Image 偏移 0xA00 到文件末尾 0x1F420），前 64KB + 尾巴 60,065 B = 125,601 ✓。真正被内核当成正文用的只到 0x1EAA1，后面几轮纯粹是循环不收尾。',
      cite: 'boot/setup.s:114-125；facts.js kernelFile（systemStart=0xA00、systemBytes=125601=0x1EAA1，末地址 0x10000+0x1EAA1=0x2EAA1）；spec:design §7.1 表 0x010000 行',
      regs: { ES: 0x1000, AX: 0x2000, DS: 0x2000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(2, 'system 全 125,601B 已到位（0x00000–0x1FFFF 已落）') ], drop: ['system@0x10000'] },
      focus: 'mem'
    },
    {
      action: "第 3 轮搬移。将 0x30000 起的 64 KB 复制到 0x20000。",
      transfer: { from: 0x30000, to: 0x20000, bytes: 65536 },
      no: 86, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: '第 3 轮：es=0x2000（目的地 0x20000）← ds=0x3000（源 0x30000）。**从这一轮起，搬的已经不是 system 了** —— 0x2EAA1 往上没有任何内核字节，抄到 0x20000–0x2FFFF 的是"镜像之外的东西"：0x30000–0x3FFFF 是 bootsect 按 SYSSIZE 硬读满 192KB 时多读进来的盘上后续扇区，再往上才是从没被写过的 RAM。',
      why: '为什么源码不提前收工：整个 do_move 里没有任何长度变量 —— 循环条件只有 `cmp ax,#0x9000`，也就是"把 0x10000 到 0x8FFFF 整体往低挪 64KB，直到目的地碰到 0x9000 为止"。要按真实长度停手就得带计数器，Linus 的选择是多抄 384KB 没用的东西（第 3–8 轮，每轮 64KB）换两条指令的简单（SYSSIZE=0x3000 那个上限只在 bootsect 读盘时用过，setup 不知道也不用知道镜像实际多大）。这些地址内核之后不会读：内核正文 + 数据只到 0x22F50（facts.js symbols.end=143184），0x30000 以上要到 mem_init 才被纳入页框管理。',
      cite: 'boot/setup.s:114-125；boot/bootsect.s:7,38-39,151-160（SYSSIZE/ENDSEG 决定 read_it 会把 0x10000–0x3FFFF 读满）；facts.js symbols.end=143184=0x22F50；facts.js kernelFile.systemBytes=125601',
      regs: { ES: 0x2000, AX: 0x3000, DS: 0x3000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(3, '第 3 轮：0x20000–0x2FFFF（搬的已不是 system）') ] },
      focus: 'mem'
    },
    {
      action: "第 4 轮搬移。将 0x40000 起的 64 KB 复制到 0x30000。",
      transfer: { from: 0x40000, to: 0x30000, bytes: 65536 },
      no: 87, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: '第 4 轮：es=0x3000 ← ds=0x4000，0x40000–0x4FFFF → 0x30000–0x3FFFF。累计已写 0x00000–0x3FFFF，即 256 KB。',
      why: '账算得清：每轮 cx=0x8000 次 rep movsw、每次 2 字节 = 65,536 B，4 轮 = 262,144 B。8 轮合计 524,288 B（512 KB），而其中真正的数据只有前 125,601 B —— 面板上那块从 64KB 一路长到 512KB 的条子，就是在如实反映"循环跑了多久"而不是"搬了多少有用东西"。',
      cite: 'boot/setup.s:115-124（mov es,ax / mov ds,ax / mov cx,#0x8000 / rep movsw）；4×65536=262144、8×65536=524288 为算式',
      regs: { ES: 0x3000, AX: 0x4000, DS: 0x4000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(4, '第 4 轮：累计已写 0x00000–0x3FFFF（256KB）') ] },
      focus: 'mem'
    },
    {
      action: "第 5 轮搬移。将 0x50000 起的 64 KB 复制到 0x40000。",
      transfer: { from: 0x50000, to: 0x40000, bytes: 65536 },
      no: 88, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: '第 5 轮：es=0x4000（目的地 0x40000）← ds=0x5000（源 0x50000）。这一轮起源已经越过 bootsect 读盘的落点：read_it 写满 SYSSEG→ENDSEG（线性 0x10000–0x3FFFF）就以 es=0x4000 退出，所以 0x50000 往上从没被任何人写过，抄下来的是原样 RAM。累计已写 0x00000–0x4FFFF（320 KB）。',
      why: '把两个阶段对上：bootsect 用 SYSSEG=0x1000 起步、每次跨 64KB 把 es 加 0x1000，直到 `cmp ax,#ENDSEG` 不小于 0x4000 才 ret —— 所以 read_it 的落点最高只到 0x3FFFF，帧 72 顶栏的 ES=0x4000 正是它退出的那一刻。换句话说第 4 轮抄的源 0x40000 已经越过读盘范围，从第 5 轮起连"bootsect 摸过"的痕迹都没有了，纯搬空白。这一轮源段基址 0x5000 比 ENDSEG 0x4000 正好高一段，是两套常量对上号的地方。',
      cite: 'boot/bootsect.s:7,38-39,107-108,151-160,192-196；boot/setup.s:115-124；5×65536=327680=0x50000',
      regs: { ES: 0x4000, AX: 0x5000, DS: 0x5000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(5, '第 5 轮：累计已写 0x00000–0x4FFFF（320KB）') ] },
      focus: 'mem'
    },
    {
      action: "第 6 轮搬移。将 0x60000 起的 64 KB 复制到 0x50000。",
      transfer: { from: 0x60000, to: 0x50000, bytes: 65536 },
      no: 89, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: '第 6 轮：es=0x5000（目的地 0x50000）← ds=0x6000（源 0x60000），0x60000–0x6FFFF → 0x50000–0x5FFFF。累计已写 6×65536 = 393,216 B = 0x00000–0x5FFFF（384 KB）。',
      why: '这段地址值得停一下：整个搬移的最高落点是 0x7FFFF，再往上的 0x80000–0x8FFFF 只被"读"，而 0xB8000 的 VGA 文本显存、0xC0000 起的 ROM 影子区都在搬移范围之外 —— 所以屏幕上那行 "Loading system ..." 从头到尾一个字没变（本阶段 vga 全程不动就是这个道理）。另外 0x90000 那个方向也快靠近了：还剩两轮，源段的最高地址就到 0x8FFFF。',
      cite: 'boot/setup.s:115-124；spec:design §7.1（0x0B8000 显存、0x0A0000 LOW_MEM）；facts.js mem.VIDEO_MEM=753664=0xB8000',
      regs: { ES: 0x5000, AX: 0x6000, DS: 0x6000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(6, '第 6 轮：累计已写 0x00000–0x5FFFF（384KB）') ] },
      focus: 'mem'
    },
    {
      action: "第 7 轮搬移。将 0x70000 起的 64 KB 复制到 0x60000。",
      transfer: { from: 0x70000, to: 0x60000, bytes: 65536 },
      no: 90, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: '第 7 轮：es=0x6000（目的地 0x60000）← ds=0x7000（源 0x70000），0x70000–0x7FFFF → 0x60000–0x6FFFF。累计已写 0x00000–0x6FFFF = 448 KB。',
      why: '面板上此刻的样子：低 448KB 是一整块"被写过的内存"，而真正有内容的只有开头 125,601 字节；还剩 0x80000–0x8FFFF 一段等着最后一轮去读，再往上的 0x90000 住着刚填好的参数块、0x90200 住着正在执行的 setup 自己。这就是为什么下一轮必须是最后一轮 —— 再多走一步，源段就踩到 0x90000 了。',
      cite: 'boot/setup.s:114-125；7×65536=458752=0x70000',
      regs: { ES: 0x6000, AX: 0x7000, DS: 0x7000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(7, '第 7 轮：累计已写 0x00000–0x6FFFF（448KB）') ] },
      focus: 'mem'
    },
    {
      action: "第 8 轮搬移。将 0x80000 起的 64 KB 复制到 0x70000。",
      transfer: { from: 0x80000, to: 0x70000, bytes: 65536 },
      no: 91, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 115, endLine: 125, expect: 'mov es,ax' },
      what: '第 8 轮，最后真正动手的一轮：es=0x7000（目的地 0x70000）← ds=0x8000（源 0x80000–0x8FFFF）→ 0x70000–0x7FFFF。累计已写 0x00000–0x7FFFF，正好 512 KB。源段最高读到 0x8FFFF 就收 —— 再往上 4096 字节才是 0x90000 的参数块和 0x90200 的 setup 正身，一个字节都没多碰。',
      why: '这个上界是算出来的，不是运气：`add ax,#0x1000` 让 ax 依次取 0x1000…0x8000 当源段，源的最高地址 = 0x8000·16 + 0xFFFF = 0x8FFFF；而 0x90000 起的 512B 参数块和 0x90200 起的 setup 正身都完好 —— 这就是 :17-19 那三个常量（INITSEG=0x9000、SYSSEG=0x1000、SETUPSEG=0x9020）互相咬合的地方，也是 bootsect 当初把 setup 放在 boot 后面紧挨着的原因。',
      cite: 'boot/setup.s:17-19,114-125；0x8000<<4 + 0xFFFF = 0x8FFFF；8×65536=524288=0x80000',
      regs: { ES: 0x7000, AX: 0x8000, DS: 0x8000, CX: 0x8000, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [ moved(8, '第 8 轮：累计已写 0x00000–0x7FFFF（512KB）') ] },
      focus: 'mem'
    },
    {
      action: "检查搬移终点，源段到达 0x9000 时退出。",
      no: 92, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 117, endLine: 118, expect: 'cmp ax,#0x9000' },
      what: '第 9 次进 do_move：`mov es,ax` 把 es 设成 0x8000（这一轮的赋值还是发生了），`add ax,#0x1000` → ax=0x9000，`cmp ax,#0x9000` 相等 → `jz end_move`。**这一轮一次 movsw 都没执行**：循环体走 9 次，rep movsw 只跑了 8 次，共 512 KB。搬移收工，面板把区域收回真实尺寸 125,601 字节。',
      why: "八轮复制总计 512 KB，涵盖有效的 system 和额外空间。0x90000 的引导参数不参与搬移，内核稍后仍需读取它们。",
      cite: 'boot/setup.s:114-118,129；verify.js OVERLAP_OK 的三条 system@0x00000/int-vector|bios-data；spec:design §7.1（0x00000–0x00FFF pg_dir）；facts.js kernelFile.systemBytes=125601',
      regs: { ES: 0x8000, AX: 0x9000 },
      phys: { upsert: [
        { name: 'system@0x00000', start: 0x00000, size: 125601, color: 'sys',
          label: 'system 搬到最低端（head.s 起，0x00000–0x1EAA0）', from: 'setup do_move ×8 轮 rep movsw' }
      ], drop: ['int-vector', 'bios-data'] },
      focus: 'mem'
    },

    /* ==================================== 93–95：end_move + lidt idt_48 + lgdt gdt_48 */
    {
      action: "恢复 setup 数据段，准备装入描述符表寄存器。",
      no: 93, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 130, endLine: 131, expect: 'mov ax,#SETUPSEG' },
      what: 'end_move：`mov ax,#SETUPSEG`（0x9020）+ `mov ds,ax` 把数据段恢复成 setup 自己的段 —— 因为整个 do_move 期间 ds 是"源段"（最后停在 0x8000），不恢复的话下一条 `lidt idt_48` 就会去 0x80000 附近找那张 6 字节的表。',
      why: '源码自己把踩过的坑写在注释里：":130 ! right, forgot this at first. didn\'t work :-)"。这是全阶段唯一一个"值只能靠这条指令确定"的时刻：AX=0x9020、DS=0x9020。SS:SP 依然没人动过（还是 bootsect 的 0x9000:0xFF00，栈在物理 0x9FF00，正好在 setup 自己 2048 字节的顶上，安全）。',
      cite: 'boot/setup.s:19（SETUPSEG=0x9020）、119,129-131（含原文注释）；boot/bootsect.s:60-62（SS=0x9000/SP=0xFF00，"arbitrary value >>512"）',
      regs: { AX: 0x9020, DS: 0x9020 },
      focus: 'mem'
    },
    {
      action: "LIDT 装入临时中断描述符表寄存器。",
      no: 94, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 132, expect: 'lidt idt_48' },
      what: '`lidt idt_48` 装中断描述符表寄存器：表里的内容是 :216-218 的 `idt_48: .word 0 / .word 0,0` —— limit=0、基址=0L。注释写得毫不掩饰："load idt with 0,0"。等于宣告"中断表是空的"。',
      why: '空 IDT 是故意的，不是忘了：PE 一旦置起来，任何异常都要查 IDT；limit=0 意味着只有偏移 0 那一项在范围内，而它全是 0（P=0，不在位），所以此后任何一个异常/中断都会立刻 #GP → 双重故障 → 机器停下来，而不是悄悄跳进实模式那套已经被 system 盖掉的 BIOS 向量表。真正的 256 项 IDT 由 head.s 的 setup_idt（:80-95，256 项都指向 ignore_int）在保护模式里填，两张表的 limit/base 写在 head.s:224-226（idt_descr）与 :229-231（gdt_descr），装载动作是 :25-26 的两次 call。实测：Image 偏移 0x32C 的 6 字节确为 `00 00 00 00 00 00`。',
      cite: 'boot/setup.s:132,216-218；实测 ./Image 0x32C–0x331 = 00 00 00 00 00 00；boot/head.s:25-26,80-95,224-226,229-231',
      focus: 'mem'
    },
    {
      action: "LGDT 装入临时全局描述符表的位置与限长。",
      no: 95, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 133, expect: 'lgdt gdt_48' },
      what: '`lgdt gdt_48` 把 GDTR 装成 limit=0x800、base=0x90314。基址是 :221-222 那两行玩的小花头：`.word 0x800` + `.word 512+gdt,0x9` —— 高字 0x9 给出 0x90000，低字 512+gdt 里的 512(=0x200) 补上 setup 在自己段内的起点，gdt 是它在 setup 里的偏移 0x114，合起来 0x90000+0x200+0x114 = 0x90314。',
      why: '注释里那句 "gdt base = 0X9xxxx" 就是这个意思 —— 实模式汇编没有 32 位立即数装 far 指针的便利，就把基址拆成"高字写段、低字写 段内偏移+表偏移"。这一帧之后 CPU 已经知道这张表在哪，但还没用它取指：PE=0，GDT 不参与实模式的地址换算，所以表只是躺在内存里的 24 个字节（内容在 101–104 帧细看）。实测：Image 偏移 0x332 的 6 字节 = `00 08 14 03 09 00`，逐字对应 limit=0x0800 / base=0x00090314。',
      cite: 'boot/setup.s:133,203,220-222（含原文注释）；实测 ./Image 0x332–0x337 = 00 08 14 03 09 00、gdt 标号在 setup 偏移 0x114（= Image 0x314）；boot/head.s:107-109,229-231（内核自己那张 gdt_descr）',
      focus: 'mem'
    },

    /* ==================================== 96–100：8042 键盘控制器 / 打开 A20 */
    {
      action: "等待 8042 输入缓冲区清空。",
      no: 96, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 137, expect: 'call empty_8042' },
      what: '开始动 8042 键盘控制器。第一次 `call empty_8042` 只是"等到命令队列空"：例程本体在 :196-201 —— `in al,#0x64` 读状态端口，`test al,#2` 问"输入缓冲满不满"，`jnz empty_8042` 满就再转一圈，`ret` 出来。',
      why: '开头那两条 `.word 0x00eb,0x00eb` 是两条 `jmp $+2`，当 IO 延时用（8042 老掉牙，读写之间要留时间）—— 实测 Image 0x309 起就是 `eb 00 eb 00 e4 64 a8 02 75 f6 c3`，最后那个 `75 f6` 是 rel8=-10 的 jnz，正好跳回 :198。为什么只能死等：注释里说了 "No timeout is used - if this hangs there is something wrong with the machine"，机器不对劲就在这儿停住，反正是启动。状态字节的具体值（bit1 是满/空）是硬件实时给的，本机没实测，所以顶栏的 AX 这一帧不填 —— 能确定的只有 `mov ax,#SETUPSEG` 之后 AL 被 `in` 改写、AH=0x90。顺带：这次 call 压了返回地址，SS:SP 从 0x9000:0xFF00 短暂变成 0x9000:0xFEFE，ret 之后回到 0xFF00（下面每次 call 同理）。',
      cite: 'boot/setup.s:137,193-201；实测 ./Image 0x309–0x313 = eb 00 eb 00 e4 64 a8 02 75 f6 c3；boot/bootsect.s:60-62（SS:SP=0x9000:0xFF00）',
      regs: { SP: 0xFEFE },
      focus: 'mem'
    },
    {
      action: "向 8042 发送写输出端口命令 0xD1。",
      no: 97, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 138, endLine: 139, expect: 'mov al,#0xD1' },
      what: '`mov al,#0xD1 / out #0x64,al`：往 8042 的**命令**端口 0x64 写 0xD1，意思是"我要写输出端口 P2 的下一字节"。这是命令，不是数据，所以端口是 0x64 而不是 0x60。',
      why: '0xD1 本身只是个协议号（写 P2 输出），关键是为什么要写 P2：IBM AT 的接线里 P21 那根线接到地址线 A20 的门控上，而 P2 的其它位还管着键盘时钟/数据，所以要"整字节写回"而不是单独改一位 —— 这就是接下来 0xDF 的由来。AL=0xD1 由源码钉死；AH 还是 :130 `mov ax,#SETUPSEG` 留下的 0x90（中间只有 `in al,#0x64` 动过低字节），所以顶栏 AX=0x90D1。',
      cite: 'boot/setup.s:135-139（注释 "that was painless, now we enable A20"）；P21→A20 门控是 IBM PC/AT 硬件约定，本仓库无从实测',
      regs: { AX: 0x90d1 },
      focus: 'mem'
    },
    {
      action: "等待控制器可以接收数据。",
      no: 98, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 140, expect: 'call empty_8042' },
      what: '第二次 `call empty_8042`：把上一条命令"咽下去"再发数据。8042 收到 0xD1 后要把 P2 的当前值读回来改，命令队列没清空就写 0x60 会被丢包 —— 所以这里是同一个轮询例程，靠 :199 的 `test al,#2` 死等输入缓冲不再满。',
      why: '为什么这套 "call / out / call / out / call" 要三次轮询：8042 是单字节宽进宽出的老外设，命令(0x64)与数据(0x60)两个端口共享同一个内部队列，Linus 的写法是不判断成功与否、只在每次前后各等一次队列空 —— 所以整段最长 6 条指令、没有任何分支保护，卡住就是硬件坏了。这一帧 SP 又是 0xFEFE（call 之后、ret 之前）。',
      cite: 'boot/setup.s:140,196-201；对照 :137-143 的三段式（call/out/call/out/call）',
      regs: { SP: 0xFEFE },
      focus: 'mem'
    },
    {
      action: "写入 0xDF，打开 A20 地址线。",
      no: 99, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 141, endLine: 142, expect: 'mov al,#0xDF' },
      what: '`mov al,#0xDF / out #0x60,al`：这次走**数据**端口 0x60，把 P2 的输出值写成 0xDF —— 也就是"保持其它位、把 bit1（P21）置 1"，A20 地址线由此放行。',
      why: '0xDF = 0b1101_1111，bit1=1；要关 A20 就是 0xDD（0b1101_1101），两者只差第 1 位 —— 这一位就是 P21。为什么非开不可：8086 只有 20 根地址线，1MB 之上会回绕（地址 0x100000 又读到 0x000000），286 之后有 24 根线但兼容起见复位时把 A20 门掉了；head.s 的 setup_paging 要恒等映射前 16MB、内核要摸 1MB 以上的内存，A20 不开一切都白搭。注意这是整段里唯一一次"通过外设改内存可见性"，内存面板上不会有任何变化，所以这帧只改寄存器：AH 仍是 :130 留下的 0x90，AL=0xDF → AX=0x90DF。',
      cite: 'boot/setup.s:141-142；0xDF=0b11011111 / 0xDD=0b11011101 为位算；boot/head.s:175-214（setup_paging 恒等映射前 16MB）；spec:design §7.1（0x01000000 = 16MB 上界）',
      regs: { AX: 0x90df },
      focus: 'mem'
    },
    {
      action: "等待控制器完成写入。",
      no: 100, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 143, expect: 'call empty_8042' },
      what: '第三次 `call empty_8042`：等 0xDF 这个数据字节被 8042 收走 —— A20 序列到此结束。紧接着的 :145-178 是重编程两片 8259A：`out 0x20/0xA0` 发 0x11 初始化、向量基址改成主片 0x20–0x27 / 从片 0x28–0x2F（源码注释写作 int 0x20-0x2F）、级联字 4/2、8086 模式 0x01、最后 0xFF 全屏蔽；这一步一个内存字节都不改，本动画按源码原文一句话带过。',
      why: 'SP 回 0xFF00（三次 call/ret 全部成对，没有留栈）；AX 停在最后一次 `in al,#0x64` 读到的状态字节高位组合上，本机没实测，所以这帧不填 AX。为什么注释说"不太好玩"（"it isn\'t fun"）：IBM 原装机把 BIOS 的内部硬件中断放在 int 0x08–0x0F，和 8086 固定的异常号撞车，所以 0.11 必须重写 8259 的向量基址；源码里那串 `.word 0x00eb,0x00eb`（实测 Image 0x2F0–0x2F9 等处可见）就是每次 out 之后补的两条 `jmp $+2` 延时。屏蔽字最后写 0xFF 全挡住，是因为中断要到内核把自己那套门表建好之后才真正开（init/main.c:127 trap_init()、:136 sti()）。',
      cite: 'boot/setup.s:143,145-178（含原文注释与 .word 0x00eb,0x00eb 延时）；init/main.c:127,136；实测 ./Image 0x2E0–0x2FD 一片 e6 21/e6 a1/eb 00 eb 00',
      regs: { SP: 0xFF00 },
      focus: 'mem'
    },

    /* ============================ 101–104：回头细看刚被 lgdt 载入 GDTR 的那张表 */
    {
      action: "检查临时 GDT 的空描述符。",
      no: 101, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 203, endLine: 204, expect: 'gdt:' },
      what: '第 0 项：`.word 0,0,0,0` —— 8 个全 0 字节，即所谓 dummy / NULL 描述符。它存在的意义是让"选择子 0"永远无效：保护模式规定 RPL=0 的选择子 0 不许用于普通内存访问，把第一项填 0 正好让任何 `mov %ax,0` 式的误用立刻 #GP。表在内存里：gdt 标号 = setup 偏移 0x114 → 线性 0x90314，就住在 setup@0x90200 那 2048 字节内部（所以内存面板上没有新区域 —— 单列一个 GDT 区域会和 setup@0x90200 重叠）。',
      why: '实测 ./Image 偏移 0x314–0x31B 确为 8 个 0，接着 0x31C 才是代码段项。head.s:236 那张内核表的第一项也是 `.quad 0x0000000000000000 /* NULL descriptor */`，两边同一套写法 —— 顺带说明 setup.s 的注释 "the same ones that were built in init.s"（head.s:101-102）为什么成立。此刻 CPU 还在实模式（PE 要到 :190 才置 1），所以这张表只是被 GDTR 指着、还没被真正用来换段。',
      cite: 'boot/setup.s:203-204,19（SETUPSEG=0x9020）；实测 ./Image 0x314–0x31B = 00 00 00 00 00 00 00 00（gdt 在 setup 内偏移 0x114 → 线性 0x90314）；boot/head.s:236',
      focus: 'mem'
    },
    {
      action: "查看临时代码段描述符。",
      no: 102, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 206, endLine: 209, expect: '.word 0x07FF' },
      what: '第 1 项 = 代码段：四条 `.word` 依次是 limit_low=0x07FF、base_low=0x0000、(base_mid=0x00, access=0x9A)、(limit_high=0, flags=0xC, base_high=0x00)。按小端拼成 64 位就是 **0x00c09a00000007ff** —— 基址 0、上限 2047·4096+4095 = 8MB-1、G=1（4KB 粒度）、32 位段、access=0x9A（可执行、可读不可写、DPL=0、P=1）。它的选择子正是 :191 `jmpi 0,8` 里那个 8。',
      why: '两个容易写错的地方：(1) 是 ...0007ff 不是 ...000fff —— 0x0FFF（16MB 版）来自 head.s:237 的 `.quad 0x00c09a0000000fff`，那是内核进保护模式后换的那张表；setup 这张按 :206 的注释是 8MB（"limit=2047 (2048*4096=8Mb)"）。(2) access 0x9A = 0b1001_1010：bit7 P=1、bit6-5 DPL=00、bit4=1 说明这是代码段、低 4 位 1010 = 可执行 + 可读（不可写）+ 已访问位 A 预置为 1 —— 那位 Linus 直接写死，省得 CPU 去改。实测 ./Image 0x31C–0x323 = ff 07 00 00 00 9a c0 00，与拼法吻合。8MB 这个上限为什么够用：内核正文 + 数据只到 0x22F50 附近，段限长管的是"偏移上限"，8MB 远超需求。',
      cite: 'boot/setup.s:205-209（含 "8Mb - limit=2047 (2048*4096=8Mb)" 原文注释）、:191；实测 ./Image 0x31C–0x323 = ff 07 00 00 00 9a c0 00；boot/head.s:237（内核版 0x00c09a0000000fff = 16Mb）；facts.js symbols.end=143184',
      focus: 'mem'
    },
    {
      action: "查看临时数据段描述符。",
      no: 103, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 211, endLine: 214, expect: '.word 0x07FF' },
      what: '第 2 项 = 数据段：同样 limit=0x07FF、基址 0，只有 access 换成 0x92 → **0x00c09200000007ff**。type=0010 = 可读写数据、向下不生长、DPL=0、P=1。它的选择子是 0x10（索引 2 × 8）。',
      why: 'setup 自己不写 `mov ds,0x10` —— 这就是 :185-188 注释里 "we do no register set-up or anything, we let the gnu-compiled 32-bit programs do that" 的意思：真正用这两个描述符的是 head.s:19-23 的 `movl $0x10,%eax` + 四条 `mov %ax,%ds/%es/%fs/%gs`。所以本帧要划清一条线：表里有 0x10 这一项，和"DS 已经等于 0x10"，是两件不同的事；帧 105 进保护模式那一刻 DS 仍是 0x9020（0x9020 当作选择子看：索引 4612 > limit 0x800/8=256 项，且这项根本是垃圾，谁真去访问就 #GP —— setup 剩下的指令不访问内存，才让这套脏着进去的写法成立）。实测 ./Image 0x324–0x32B = ff 07 00 00 00 92 c0 00。',
      cite: 'boot/setup.s:210-214、185-188；实测 ./Image 0x324–0x32B = ff 07 00 00 00 92 c0 00；boot/head.s:19-23,27-30（0x10 的装载发生在内核侧）、:238（内核版数据项 0x00c0920000000fff）',
      focus: 'mem'
    },
    {
      action: "核对描述符表边界和后续初始化。",
      no: 104, phase: 'setup', tag: 'verified',
      src: { file: 'boot/setup.s', line: 220, endLine: 222, expect: 'gdt_48:' },
      what: '第 3 项往后 —— 严格说"没有第 3 项"。setup 这张表只有 3 个描述符共 24 字节（dummy/代码/数据，:204-214），gdt_48 给的 limit 却是 0x800=2048 字节，等于告诉 CPU "可以索引到 256 项"。所谓"临时项"在第 4 项，那是 head.s:239 的 `.quad 0x0000000000000000 /* TEMPORARY - don\'t use */`，setup.s 里根本没出现。',
      why: '越界索引到的是什么，实测能答：GDT[3] 落在 0x9032C，正是 setup 自己的 idt_48 那 6 个 0 再加上 gdt_48 的头两字节 → 拼出 0x0800000000000000，access 字节 0x00 → P=0；GDT[4] 在 0x90334 → 0x0000000000090314，同样 access=0 → 不在位。所以拿 0x18/0x20 当选择子只会立刻 #GP，而 setup 从 lgdt 之后到 lmsw 之前压根不做任何段访问，"limit 写得比内容大"这件事就无害 —— 换个说法：0.11 靠的是"没人去碰那 253 个空洞"，不是靠表真的填满 256 项。setup.s:221 的注释 "gdt limit=2048, 256 GDT entries" 是对 limit 效果的描述（够 256 项），不代表表里有 256 个描述符；给 LDT/TSS 留位置那 `.fill 252,8,0` 是 head.s:240 才做的事。',
      cite: 'boot/setup.s:203-214（只有 3 项）、220-222（limit=0x800）；实测 ./Image 0x314–0x32B（gdt 24B）、0x32C–0x337（idt_48+gdt_48，即 GDT[3]/GDT[4] 的字节来源）；boot/head.s:236-240（内核版含 TEMPORARY 与 .fill 252,8,0）',
      focus: 'mem'
    },

    /* ==================================================== 105：开 PE，跳进保护模式的 0x0 */
    {
      action: "LMSW 置位 CR0.PE，进入保护模式。",
      no: 105, phase: 'setup', tag: 'verified', mode: 'prot',
      src: { file: 'boot/setup.s', line: 189, endLine: 191, expect: 'mov ax,#0x0001' },
      what: '`mov ax,#0x0001`（:189，AX=0x0001）→ `lmsw ax`（:190，"This is it!"）把 CR0 的 bit0=PE 置 1，CPU 立刻改按保护模式解释段寄存器 → `jmpi 0,8`（:191）= ljmp $0,$0x08，取指段换成 GDT 第 1 项（基址 0、8MB、可执行），落点线性 0x00000 = 刚搬好的 head.s 的 startup_32。实模式到此结束。',
      why: '这一帧只改 CS/EIP/CR0 三个值，其余全是实模式遗留：DS=0x9020（end_move 恢复的 SETUPSEG）、ES=0x8000（do_move 最后一次 `mov es,ax` 留下的目的地段，**不是** 0x9000）、SS:SP 仍是 bootsect 的 0x9000:0xFF00、FS/GS 从没被写过。依据就是源码注释原话："To make things as simple as possible, we do no register set-up or anything, we let the gnu-compiled 32-bit programs do that"（:185-188），换段寄存器的活儿在 head.s:19-23。:189 那句 `mov ax,#0x0001` 写在文字里、不写进 regs：本帧顶栏只允许动 CS/EIP/CR0 三格，免得 AX 出现在"进保护模式"这一帧被误读成寄存器已经整理过。`lmsw` 只写 CR0 的低 16 位，顶栏这里按帧表约定显示 0x00000001，即只关心 PE 位（分页位 PG=CR0.31 要到 head.s 的 setup_paging 才置，那是下一阶段）。内存面板本阶段定格在三个区域：system@0x00000（125,601B）、boot-param（0x90000,512B）、setup@0x90200（2048B）—— 参数块得留着，因为内核马上要读它（main.c:110-112）。',
      cite: 'boot/setup.s:185-191（含原文注释）、:203-214（CS=8 指向的描述符）、:115（ES 的最后一个写入者）；boot/head.s:18-23,199-214；实测 ./Image 0x2FE–0x308 = b8 01 00 / 0f 01 f0 / ea 00 00 08 00；init/main.c:58-60,110-112（之后仍要读 0x90002/0x90080/0x901FC）；spec:design §5 阶段 4 行末（CS=0x08、EIP=0 而 DS/ES/SS 仍是实模式值）',
      regs: { CS: 0x0008, EIP: 0, CR0: 0x00000001 },
      focus: 'mem'
    }
  );
})();
