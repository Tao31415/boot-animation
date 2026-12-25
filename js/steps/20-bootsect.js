// 阶段 3：bootsect.s —— 从 0x7C00 起步：搬自己到 0x90000 → 设栈 0x9FF00 → 读 setup 4 扇区
// → INT 13h AH=08h 探磁盘参数 → 打印 "Loading system ..." → read_it 把 system 逐段读进 0x10000
// → kill_motor → 算 root_dev → jmpi 0,SETUPSEG。步号 42–71（spec:design §5 的 30 帧预算）。
//
// 行号取自 HIT-OSLab …/oslab/linux-0.11/boot/bootsect.s（260 行；sources.js 的 boot/bootsect.s，
// firstLine=1）。每帧 src.expect 交给 verify.js V2 逐字比对，所以行号不可能漂。
//
// IP 偏移不是猜的，是按本仓库根目录 `Image` 的前 512 字节反汇编实测：
//   0x000 b8 c0 07 mov ax,#BOOTSEG / 0x003 8e d8 / 0x005 b8 00 90 / 0x008 8e c0
//   0x00A b9 00 01 mov cx,#256 / 0x00D 29 f6 / 0x00F 29 ff / 0x011 f3 a5 rep movsw（2 字节，到 0x012）
//   0x013 ea 18 00 00 90 jmpi go,INITSEG（ea+off16+seg16 共 5 字节，到 0x017；go 就在 0x018）/ 0x018 8c c8 / 0x01A 8e d8
//   0x01C 8e c0 / 0x01E 8e d0 mov ss,ax / 0x020 bc 00 ff mov sp,#0xFF00
//   0x023 ba 00 00 / 0x026 b9 02 00 / 0x029 bb 00 02 / 0x02C b8 04 02 / 0x02F cd 13
//   0x031 73 0a jnc→0x3D / 0x033..0x3C 复位重试（eb e6 回 0x23）
//   0x03D b2 00 / 0x03F b8 00 08 / 0x042 cd 13 / 0x044 b5 00 / 0x046 2e 89 0e 3d 01 → sectors=0x13D
//   0x04B b8 00 90 / 0x04E 8e c0 / 0x050 b4 03 / 0x052 30 ff / 0x054 cd 10
//   0x056 b9 18 00 cx=24 / 0x059 bb 07 00 / 0x05C bd 3f 01 → msg1=0x13F / 0x05F b8 01 13 / 0x062 cd 10
//   0x064 b8 00 10 / 0x067 8e c0 / 0x069 e8 32 00 call read_it→0x9E / 0x06C e8 c5 00 call kill_motor→0x134
//   0x06F 2e a1 fc 01（root_dev=0x1FC，实测 01 03 = 0x0301）/ 0x093 ea 00 00 20 90 jmpi 0,SETUPSEG
//   0x098 sread=5 0x09A head=0 0x09C track=0 / 0x0A9 3d 00 40 cmp ax,#ENDSEG(0x4000)
//   read_it 之内（同一次反汇编实测）：0x09E read_it: mov ax,es / 0x0A7 rp_read: / 0x0AE ret /
//   0x0AF ok1_read:（seg cs + mov ax,sectors 合 4 字节）/ 0x0B9 shl cx,#9 / 0x0C9 call read_track /
//   0x0CC mov cx,ax / 0x0CE add ax,sread / 0x0D9 mov ax,#1 / 0x0E2 inc track / 0x0EB mov sread,ax /
//   0x0EE shl cx,#9 / 0x0F1 add bx,cx / 0x0FE jmp rp_read / 0x100 read_track: / 0x134 kill_motor:
//   0x13D sectors(初值 0) / 0x13F msg1 = 0d 0a + "Loading system ..." + 0d 0a 0d 0a（正好 24B）
//
// 只有两类数字标 inferred：① BIOS INT 13h AH=08h 返回的每道扇区数（仓库里没有实测记录，
// 本动画取 18，依据是 bootsect.s:124/:127 自己只跟 15 与 18 比过），read_it 每轮读几个扇区
// 全由它推出来；② 没走到的分支（复位重试、按 sectors 挑 root_dev）。
//
// 【本阶段 IP 的写法，逐帧一致】IP = 本帧 src.line 首行那条指令的地址（首行若是标号
// 如 load_setup:/read_it:/ok1_read:，就取标号下面第一条指令的地址；地址一律取自
// objdump -b binary -m i8086 -Mintel 对 ./Image 前 512B 的实测反汇编，推不出的不写）。
// 唯一的例外是"本帧的看点就是一次控制转移"的那三帧（49 jmpi go,INITSEG / 57 jnc ok_load_setup /
// 71 jmpi 0,SETUPSEG）：它们写的是转移之后 CPU 真正取指的位置，否则会出现 CS 已经换段、
// IP 还留在跳转指令上的自相矛盾画面；这三帧的 why 里都写明了落点。

(function () {
  'use strict';
  var S = window.L011.STEPS;

  S.push(
    {
      no: 42, phase: 'bootsect', anchor: true, mode: 'real', memWindow: 'low', tag: 'inferred', focus: 'mem',
      src: { file: 'boot/bootsect.s', line: 46, expect: '_start:' },
      what: 'Shoelace 的 lcall $0x1000,$0 把 CPU 交给 /Image 的头 512B —— 也就是 bootsect 的 _start；它做的第一件事是假定自己在 0x7C00。',
      why: 'CS:IP 其实是 0x1000:0（物理 0x10000，Shoelace 放的那份），而 :35 的 BOOTSEG 硬写成 0x07c0，于是它搬的是 0x7C00 那份一模一样的副本。AX/BX/CX/DX/SI/DI 的入口值 BIOS 与 Shoelace 都没有约定，这里只是把现场留个底，不参与任何计算（DX=0x0080 是 MBR 那句 or dl,0x80 留下的，bootsect 全程不看它）。**这一格的长度是 125440，而帧 66–69 长出来的那一格是 125601 —— 两者不是同一次构建，不是"同一个东西的两种记法"**：hdc 里 `/Image`（inode 836）的 i_size=125440 ⇒ 它的 system 段只有 125440−512−2048=122880B，是当年 `mount-hdc` 拷进去的一份旧产物；仓库根与 `oslab/linux-0.11/` 下那份 `Image`（md5 相同，128161B ⇒ system 125601B）才是 `System.map` 对应的那次构建，也是 Bochs/QEMU 这次真正从软盘引导起来跑的。实测分叉点：两份的前 0xA0F 字节逐字相同（bootsect 512 + setup 2048 + system 头 15 字节），从 system 的 vaddr 0x10 起不同 —— `lss` 的 disp32 hdc=`0x192a4` vs Image=`0x1c260`（`stack_start`），`pushl $main` 的立即数 hdc=`0x664c` vs Image=`0x66c8`；head.s 自己的文本布局两边一致（`after_page_tables=0x5400`、`L6=0x5412`）。本动画在 bootsect 之后一律按 System.map 那次构建画，也就是下面那格 125601 的来源。',
      cite: 'boot/bootsect.s:35-43（六个常量）、:45-46 entry/_start；帧 41（Shoelace 末帧）的 lcall $0x1000,$0，实测字节 9a 00 00 00 10 @hdc 0x4A9；两份产物的差集实测：`node boot-animation/tools/_probe-hello.mjs` 之外的 vaddr 0x10/0x13 处字节比对（见 notes/2026-09-20-mem-early-phases.md 追加节）；image-analysis §2.2、§5.4 步骤 10–11。整帧 inferred：入口寄存器值没有实测来源。',
      cite: 'boot/bootsect.s:35-43（六个常量）、:45-46 entry/_start；帧 41（Shoelace 末帧）的 lcall $0x1000,$0，实测字节 9a 00 00 00 10 @hdc 0x4A9；image-analysis §2.2、§5.4 步骤 10–11。整帧 inferred：入口寄存器值没有实测来源。',
      regs: { CS: 0x1000, IP: 0x0000, DS: 0x07c0, ES: 0x07c0, SS: 0x07c0, SP: 0x8400, AX: 0x1000, BX: 0x0000, CX: 0x0000, DX: 0x0080, SI: 0x0000, DI: 0x0000 },
      phys: { upsert: [
        { name: 'int-vector', start: 0x00000, size: 1024, color: 'lo', label: 'INT 向量表 + BIOS 数据区', from: 'BIOS' },
        { name: 'bios-data', start: 0x00400, size: 512, color: 'lo', label: 'BIOS 数据区', from: 'BIOS' },
        { name: 'mbr-reloc', start: 0x00600, size: 512, color: 'lo', label: 'MBR 自我复制到 0:0x600', from: 'MBR repnz movsb' },
        { name: 'image-bootsect', start: 0x07c00, size: 512, color: 'boot', label: '/Image 头 512B 复制回 0x7C00', from: 'hdc 0x10EA400' },
        { name: 'image@0x10000', start: 0x10000, size: 125440, color: 'sys', label: 'Shoelace 读入的 hdc /Image 全文 125440B（bootsect 512 + setup 2048 + system 122880，旧一次构建）', from: 'hdc 0x10EA400' }
      ] },
      procs: { upsert: [] },
      disk: 'clear',
      vga: { lines: [''] }
    },
    {
      no: 43, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 47, expect: 'mov ax,#BOOTSEG' },
      what: '第一条指令 mov ax,#BOOTSEG：AX = 0x07c0，把"我大概在 0x7C00"这个假定先装进通用寄存器。',
      why: 'BOOTSEG 写在 :35，是常量不是算出来的。bootsect 从来不问自己被放在哪 —— 软盘引导时代 0x7C00 是唯一约定。',
      cite: 'boot/bootsect.s:47 + :35（BOOTSEG=0x07c0）；实测字节 b8 c0 07 @Image 偏移 0x000',
      regs: { AX: 0x07c0, IP: 0x0000 }
    },
    {
      no: 44, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 48, expect: 'mov ds,ax' },
      what: 'mov ds,ax：DS = 0x07c0 —— 源段定了，ds:si 指的就是物理 0x7C00。',
      why: '值看着没变（Shoelace 时代 DS 也是 0x7C0），但这条 mov 不是多余的：真实软盘引导里 DS 是 BIOS 留下的随机值，搬自己之前必须自己定。',
      cite: 'boot/bootsect.s:48；实测字节 8e d8 @Image 偏移 0x003',
      regs: { DS: 0x07c0, IP: 0x0003 }
    },
    {
      no: 45, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 49, expect: 'mov ax,#INITSEG' },
      what: 'mov ax,#INITSEG：AX 换成 0x9000 —— 同一个 ax 先装源段再装目的段，这就是 16 位代码的省法。',
      why: 'INITSEG 的注释就是全部理由：「we move boot here - out of the way」（:36）。',
      cite: 'boot/bootsect.s:49 + :36（INITSEG=0x9000）；实测字节 b8 00 90 @Image 偏移 0x005',
      regs: { AX: 0x9000, IP: 0x0005 }
    },
    {
      no: 46, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 50, expect: 'mov es,ax' },
      what: 'mov es,ax：ES = 0x9000，目的段定了 —— rep movsw 的目的线性地址 = 0x9000×16 + di = 0x90000。',
      why: '0x90000 是挑出来的：在 0x7C00 那 512B 之上很远，又在 1MB 视窗口内，bootsect 之后可以放心在低 1MB 里到处读盘而不怕把自己盖掉。',
      cite: 'boot/bootsect.s:50 + :36；实测字节 8e c0 @Image 偏移 0x008',
      regs: { ES: 0x9000, IP: 0x0008 },
      focus: 'mem'
    },
    {
      no: 47, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 51, endLine: 53, expect: 'mov cx,#256' },
      what: 'cx=#256、si=di=0：搬 256 个「字」= 512 字节 = 整个扇区，源 0x7C0:0x0000、目的 0x9000:0x0000。',
      why: '256 是字（word）不是字节，所以正好盖满一个 512B 引导块 —— 包括末尾那个 0xAA55（:252-253）。',
      cite: 'boot/bootsect.s:51-53；实测字节 b9 00 01 / 29 f6 / 29 ff @Image 0x00A–0x010（三条指令依次在 0x00A、0x00D、0x00F）',
      regs: { CX: 0x0100, SI: 0x0000, DI: 0x0000, IP: 0x000A }
    },
    {
      no: 48, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 54, endLine: 55, expect: 'rep' },
      what: 'rep + movw（as86 写成两行，机器码就是一句 f3 a5 rep movsw）：512 字节从 0x7C00 落到 0x90000，bootsect 有了新家。',
      why: '这一帧的寄存器是 rep 跑完的语义推定值（cx=0、si=di=+0x200），不是实测；而被执行的那份代码其实一直是 0x1000:0 的副本 —— 0x7C00 那份只是被搬的原料，两份内容一模一样所以看不出来。',
      cite: 'boot/bootsect.s:54-55 + :51（256 字）；实测字节 f3 a5 @Image 偏移 0x011–0x012（as86 把 rep 与 movw 写成两行，汇编出来是 2 字节的一条）；image-analysis §2.2',
      regs: { CX: 0x0000, SI: 0x0200, DI: 0x0200, IP: 0x0011 },
      phys: { upsert: [
        { name: 'bootsect@0x90000', start: 0x90000, size: 512, color: 'boot', label: 'bootsect（rep movw 搬来的新家）', from: '0x7C00 的同一份代码' }
      ] },
      focus: 'mem'
    },
    {
      no: 49, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 56, expect: 'jmpi go,INITSEG' },
      what: 'jmpi go,INITSEG：一条远跳把 CS:IP 换成 0x9000:0x0018 —— 从这一刻起执行的是 0x90000 那份。',
      why: '为什么必须远跳而不是普通 jmp：只有换段才能把取指地址真正挪到 0x90000。实测目标偏移 0x0018 正好是 go: 那条 mov ax,cs 的偏移。这一条 jmpi 本身在 0x013–0x017（ea + off16 + seg16 = 1+2+2 = 5 字节，不是 6 字节），但本帧按阶段约定显示**转移之后**的 CS:IP，而不是跳转指令自己的地址 —— 否则 CS 已经换成 0x9000、IP 还停在 0x0013，画面上就成了"在 0x90000 里执行一条还没执行过的 jmpi"。',
      cite: 'boot/bootsect.s:56-57；实测字节 ea 18 00 00 90 @Image 0x013–0x017，go 在 0x018（8c c8）；image-analysis §2.2',
      regs: { CS: 0x9000, IP: 0x0018 },
      focus: 'mem'
    },
    {
      no: 50, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 57, endLine: 58, expect: 'go:\tmov\tax,cs' },
      what: 'go: mov ax,cs + mov ds,ax：段寄存器全部以"我现在真的在哪"为准重装 —— AX=DS=0x9000。',
      why: '和帧 43–44 那一对的差别：那次信的是常量 BOOTSEG，这次信 cs 本身。源码 :65 还补了一句「Note that es is already set up」。',
      cite: 'boot/bootsect.s:57-58；实测字节 8c c8 8e d8 @Image 0x018–0x01B',
      regs: { AX: 0x9000, DS: 0x9000, IP: 0x0018 }
    },
    {
      no: 51, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 59, expect: 'mov es,ax' },
      what: 'mov es,ax：ES 再设一次 0x9000（值没变），至此 ds/es/ss 与 cs 对齐。',
      why: '重复设置不是冗余：搬完家之后每一个段寄存器都得由自己人定一遍，BIOS 和上一级引导程序留下的值都不可信。',
      cite: 'boot/bootsect.s:59；实测字节 8e c0 @Image 0x01C',
      regs: { ES: 0x9000, IP: 0x001C }
    },
    {
      no: 52, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 61, endLine: 62, expect: 'mov ss,ax' },
      what: 'mov ss,ax + mov sp,#0xFF00：栈立成 SS:SP = 0x9000:0xFF00，栈顶物理 0x9FF00，往下长。',
      why: '源码注释自己说了 「arbitrary value >>512」（:62）：0xFF00 不是算出来的，只要比自身那 512B 高出头就不会一 push 就踩到自己；它也在 bootsect（0x90000–0x901FF）与 setup（0x90200–0x909FF）之上。',
      cite: 'boot/bootsect.s:60-62 + :36；实测字节 8e d0 / bc 00 ff @Image 0x01E–0x022',
      regs: { SS: 0x9000, SP: 0xFF00, IP: 0x001E },
      focus: 'mem'
    },
    {
      no: 53, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 67, endLine: 68, expect: 'load_setup:' },
      what: 'load_setup 起手：mov dx,#0x0000 —— 注释写着 drive 0, head 0，于是 DL=0x00（0 号驱动器）、DH=0x00（0 号磁头）。',
      why: 'DL 被硬编码成 0（软盘 A），完全不理会 MBR/Shoelace 用的 0x80：bootsect 骨子里认定自己是软盘引导链的第三环，读盘只认 0 号盘的 CHS。',
      cite: 'boot/bootsect.s:67-68；实测字节 ba 00 00 @Image 0x023',
      regs: { DX: 0x0000, IP: 0x0023 },
      focus: 'disk'
    },
    {
      no: 54, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 69, expect: 'mov cx,#0x0002' },
      what: 'mov cx,#0x0002：起始扇区 2、磁道 0 —— INT 13h 的 CL 低 6 位是 1 基扇区号。',
      why: '扇区 2 就是 bootsect（扇区 1）的下一格：setup 在 Image 里的偏移正是 0x200–0x9FF（扇区 2–5）。SETUPLEN=4 是硬编码，setup 超不过 4 扇区就得截，实测 0x0200–0x0336 是真代码、0x0337–0x09FF 全零填充。',
      cite: 'boot/bootsect.s:69 + :34（SETUPLEN=4）；实测字节 b9 02 00 @Image 0x026；image-analysis §2.1 表格',
      regs: { CX: 0x0002, IP: 0x0026 }
    },
    {
      no: 55, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 70, expect: 'mov bx,#0x0200' },
      what: 'mov bx,#0x0200：读盘缓冲区指针 —— es:bx = 0x9000:0x0200 = 物理 0x90200，恰好是 SETUPSEG。',
      why: '目的地址 = 段基址 + 偏移 0x200，与 :37 的 SETUPSEG=0x9020 是同一个地方：setup 被读进 bootsect 自己屁股后面紧挨着的位置。',
      cite: 'boot/bootsect.s:70 + :37（SETUPSEG=0x9020）；实测字节 bb 00 02 @Image 0x029',
      regs: { BX: 0x0200, IP: 0x0029 }
    },
    {
      no: 56, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 71, endLine: 72, expect: 'mov ax,#0x0200+SETUPLEN' },
      what: 'mov ax,#0x0200+SETUPLEN = 0x0204（AH=02h 读扇区、AL=4 个），int 0x13 一次把 setup 的 4 个扇区读进 0x90200 —— 2048 字节的 setup@0x90200 就这么来的。',
      why: 'ax 的低字节是扇区数、高字节是功能号，一条 int 读 2048B 比 bootsect 自己整个身子（512B）还大 —— 这就是它必须先搬家的原因之一。',
      cite: 'boot/bootsect.s:71-72 + :34/:37；实测字节 b8 04 02 @Image 0x02C、cd 13 @Image 0x02F（image-analysis §5.4 步骤 13 同一处）；IP 取组首 :71 的 0x02C',
      regs: { AX: 0x0204, IP: 0x002C },
      phys: { upsert: [
        { name: 'setup@0x90200', start: 0x90200, size: 2048, color: 'set', label: 'setup 4 扇区（SETUPLEN=4）', from: 'Image 扇区 2–5（偏移 0x200–0x9FF）' }
      ] },
      disk: { dev: 0x00, ah: 0x02, lba: 2, chs: [0, 0, 2], count: 4, to: 0x90200,
              note: 'bootsect 读 setup：4 个扇区 → es:bx=0x9000:0x0200。lba 给的是 Image 内的 1 基扇区号（bootsect=1、setup=2–5、system=6–251），不是 hdc 绝对扇区：bootsect 只会按 0 号盘的 CHS 读。' },
      focus: 'disk'
    },
    {
      no: 57, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 73, expect: 'jnc ok_load_setup' },
      what: 'jnc ok_load_setup：INT 13h 只用 CF 报成败，这次 CF=0 → 跳到 ok_load_setup（实测 73 0a，目标偏移 0x003D）。',
      why: '整个 bootsect 的错误处理只有这一条 jnc 和下面 4 行 —— 没有超时、没有重试计数。本帧是控制转移帧：jnc 自己在 0x0031–0x0032（73 0a），顶栏显示的 IP=0x003D 是它的落点（ok_load_setup 的第一条指令 mov dl,#0x00）。',
      cite: 'boot/bootsect.s:73 + :79；实测字节 73 0a @Image 0x031，ok_load_setup 在 0x03D（b2 00）',
      regs: { IP: 0x003D }
    },
    {
      no: 58, phase: 'bootsect', tag: 'inferred',
      src: { file: 'boot/bootsect.s', line: 74, endLine: 77, expect: 'mov\tdx,#0x0000' },
      what: '这一帧画的是没走到的那条路：CF=1 时 dx=0、ax=0（AH=00h 复位磁盘控制器）、int 0x13，然后 j load_setup 从头再来 —— 无计数、无退出。',
      why: '源码顶部注释把话说死了：「continuos read errors will result in a unbreakable loop. Reboot by hand.」（:21-23）。inferred 的理由：本帧是 CF=1 分支，这次启动没走过它，寄存器也不按它改写（保持上一帧的 AX=0x0204/DX=0）。',
      cite: 'boot/bootsect.s:74-77 + :21-23；实测字节 ba 00 00 / b8 00 00 / cd 13 / eb e6 @Image 0x033–0x03C（eb e6 = -26 → 回 0x023 = load_setup）',
      regs: { IP: 0x0033 },
      // 上一帧那条读盘记录必须显式抹掉：disk 是浅合并的，不写 undefined 就会带着 count=4/to=0x90200 继续显示
      disk: { dev: 0x00, ah: 0x00, lba: undefined, chs: undefined, count: undefined, to: undefined,
              note: 'AH=00h 复位磁盘控制器：一个扇区都不读，接着 j load_setup 从头再来（无计数、无退出）。' },
      focus: 'disk'
    },
    {
      no: 59, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 83, endLine: 85, expect: 'mov\tdl,#0x00' },
      what: 'ok_load_setup: mov dl,#0x00、mov ax,#0x0800、int 0x13 —— AH=08h 取驱动器参数，这次 int 13h 一个字节都不读。',
      why: '目的只有一个：拿到"这条磁道有几个扇区"。没有它 read_it 不知道该一轮读多远（:163-164 直接拿 sectors 减 sread）。',
      cite: 'boot/bootsect.s:81-85；实测字节 b2 00 @Image 0x03D / b8 00 08 @0x03F / cd 13 @0x042；IP 取组首 :83 的 0x03D',
      regs: { AX: 0x0800, DX: 0x0000, IP: 0x003D },
      disk: { dev: 0x00, ah: 0x08, lba: undefined, chs: undefined, count: undefined, to: undefined,
              note: 'INT 13h AH=08h：返回 DL=驱动器数、CH:CL = 最大磁道低位/每道扇区数（CL 低 6 位，CL 高 2 位是磁道高位）、DH = 最大磁头号。不是读盘，所以没有扇区数与目的地址。' },
      focus: 'disk'
    },
    {
      no: 60, phase: 'bootsect', tag: 'inferred',
      src: { file: 'boot/bootsect.s', line: 86, endLine: 88, expect: 'mov\tch,#0x00' },
      what: 'mov ch,#0x00 抹掉磁道高位，只剩 CL = 每道扇区数；seg cs + mov sectors,cx 把它存进 cs 相对的那个 .word —— 偏移 0x13D（物理 0x9013D）。本动画取 18。',
      why: 'inferred 的就是这个 18：BIOS 现场报的值仓库里没有实测记录。取 18 有两点依据 —— 源码后面只把 sectors 跟 15（1.2Mb）和 18（1.44Mb）比过（:124、:127），而 18 让 read_it 的轮次很规整（一个 64KB 段正好 8 轮：13 + 18×6 + 7 = 128 扇区）。后面每轮读几扇区全由这个值推出来。',
      cite: 'boot/bootsect.s:86-88 + :241-242（sectors: .word 0）+ :124/:127；实测字节 b5 00（mov ch,#0x00）@Image 0x044、2e 89 0e 3d 01（seg cs + mov sectors,cx）@Image 0x046 → sectors 偏移 0x13D、初值 0x0000；IP 取组首 :86 的 0x044',
      regs: { CX: 0x0012, IP: 0x0044 },
      focus: 'mem'
    },
    {
      no: 61, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 89, endLine: 90, expect: 'mov ax,#INITSEG' },
      what: 'mov ax,#INITSEG + mov es,ax：探参数之后立刻把 es 收回 0x9000（值没变，但这一对 mov 不是多余的）。',
      why: 'int 13h 之后 es 还是不是原样，BIOS 说了算 —— 所以源码在 :65 早早留了句 「Note that es is already set up」，并在 int 13h 之后重新摆 es。这里同理：接下来 msg1 用 bp 指 cs 段、读 system 用 es 指目的段，es 必须是自己定的。',
      cite: 'boot/bootsect.s:89-90 + :65；实测字节 b8 00 90 / 8e c0 @Image 0x04B–0x04F',
      regs: { AX: 0x9000, ES: 0x9000, IP: 0x004B }
    },
    {
      no: 62, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 94, endLine: 102, expect: 'mov\tah,#0x03' },
      what: '打印那行字（:94-102 一整套）：ah=03 + bh=0 读当前光标 → cx=24（串长）、bx=0x0007（页 0、属性 7 前景灰背景黑）、bp=#msg1（实测偏移 0x13F）、ax=0x1301（AH=13h 写串、AL=01 移动光标）→ int 0x10，屏幕上出现 "Loading system ..."。',
      why: '这行字是引导扇区打的，不是内核打的 —— 后面 read_it 要跑上一阵子，总得给点动静告诉屏幕前的人没死机。msg1 的 24 字节实测就是 0d 0a + "Loading system ..."（18B）+ 0d 0a 0d 0a（:245-247，Image 偏移 0x13F），逐字节核过，没有近似。面板的 put 串只写 "Loading system ...\r\n\r\n" 这 22 字节那一对开头：真实流里 msg1 前面的 CR LF 是紧跟在 BIOS 横幅之后的换行，而本面板按口径把 BIOS 横幅整段剥掉、把自己屏幕的第 0 行当作 msg1 所在行，所以那对 CR LF 落在被剥掉的行里、不进 put。留下来的两个 CR LF 才是关键：它们让文本行下面固定空一行、光标停在 (2,0)，与阶段 6 帧 146、阶段 7 帧 188、阶段 8 帧 228 三个锚点的 vga.lines 逐字一致，也正是"下一条字幕（帧 229 的 Partition table ok.）落在 L2"这个实测时序的前提。',
      cite: 'boot/bootsect.s:94-102 + :244-247；实测字节 b4 03 / 30 ff / cd 10 / b9 18 00 / bb 07 00 / bd 3f 01 / b8 01 13 / cd 10 @Image 0x050–0x063；实测 msg1 @Image 0x13F–0x156 = 0d 0a 4c 6f 61 64 69 6e 67 20 73 79 73 74 65 6d 20 2e 2e 2e 0d 0a 0d 0a',
      regs: { AX: 0x1301, BX: 0x0007, CX: 0x0018, BP: 0x013f, IP: 0x0050 },
      disk: 'clear',            // 上面那次 AH=08h 的探参到此翻篇，本帧与盘无关
      vga: { put: 'Loading system ...\r\n\r\n' },
      focus: 'vga'
    },
    {
      no: 63, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 241, endLine: 253, expect: 'sectors:' },
      what: '回头看清这 512B 的排布：代码到 0x13C，紧跟着 sectors(.word 0)@0x13D、msg1@0x13F（24 字节），.org 508 把 root_dev(.word ROOT_DEV) 钉在 0x1FC，boot_flag 0xAA55 在 0x1FE。',
      why: 'root_dev 必须正好落在偏移 0x1FC —— 后面 setup/内核按固定物理地址 0x901FC 读它，而 0x1FE 那两个字节是 BIOS 认不认这块是引导扇区的唯一凭据。所以代码、变量、消息、分区号、签名全被压在 512B 里。ROOT_DEV 这一格全动画统一按**实际加载到的 0x0301** 显示（帧 70/72/81/147/186 同）：源码 bootsect.s:43 的字面量是 `ROOT_DEV = 0x306`（次设备号 6，按 :42 的注释即第一块盘的第 6 个分区），而 `Image` 偏移 0x1FC 实测是 `01 03` = 0x0301、hdc 里那份 `/Image` 的对应偏移实测同样是 `01 03` —— 说明这颗镜像是改了常量重新编出来的，源码树与产物不同版。两者都只是"非 0"，:119-120 的 `cmp ax,#0 / jne root_defined` 走的是同一条快路径，行为没有差别；只有它为 0 时才会去按 sectors 是 15 还是 18 挑 /dev/ps0(0x0208) 或 /dev/PS0(0x021c)。',
      cite: 'boot/bootsect.s:241-242、244-247、249-253 + :43；实测 Image 偏移 0x13D=0000、0x13F=0d 0a 4c 6f…20 2e 2e 2e 0d 0a 0d 0a（24B）、0x1FC=01 03、0x1FE=aa55；hdc 内 /Image 的 0x1FC 亦为 01 03。本帧不写 IP：:241 往后全是数据（sectors / msg1 / root_dev / boot_flag），没有任何指令可对上地址，顶栏沿用帧 62 的 0x0050。',
      focus: 'mem'
    },
    {
      no: 64, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 107, endLine: 109, expect: 'mov\tax,#SYSSEG' },
      what: 'mov ax,#SYSSEG（0x1000）+ mov es,ax + call read_it：读 system 的唯一入参就是一个 es，指向 0x10000。',
      why: '源码注释写得直白：「ok, we want to load the system (at 0x10000)」（:104-105）。SYSSEG=0x1000 这个段基址乘 16 正好是 0x10000 —— 也是 64KB 对齐的，read_it 第一件事就是验这一点。',
      cite: 'boot/bootsect.s:107-109 + :38（SYSSEG=0x1000）；实测字节 b8 00 10 / 8e c0 / e8 32 00 @Image 0x064–0x06B（调用目标 0x9E = read_it）',
      regs: { AX: 0x1000, ES: 0x1000, IP: 0x0064 },
      focus: 'mem'
    },
    {
      no: 65, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 151, endLine: 160, expect: 'read_it:' },
      what: 'read_it 入口：test ax,#0x0fff 验 es 是否 64KB 对齐，不为 0 就 die: jne die 原地自杀；然后 xor bx,bx 把段内偏移归零，进 rp_read —— 每轮开头 cmp ax,#ENDSEG(0x4000)，没到就跳去读，到了就 ret。',
      why: 'ENDSEG = SYSSEG + SYSSIZE = 0x1000 + 0x3000（实测机器码 3d 00 40 就是 0x4000）：从 0x10000 起预留 0x30000 = 196608B = 384 扇区。read_it 完全不知道 system 有多大，它只管把这三段 64KB 填满（:16-19 注释：system is at most 8*65536 bytes long，I want to keep it simple）。',
      cite: 'boot/bootsect.s:151-160 + :6/:38-39/:16-19；实测字节 8c c0 / a9 ff 0f / 75 fe / 31 db / 8c c0 / 3d 00 40 / 72 01 / c3 @Image 0x9E–0xAE',
      regs: { BX: 0x0000, IP: 0x009E }
    },
    {
      no: 66, phase: 'bootsect', tag: 'inferred',
      src: { file: 'boot/bootsect.s', line: 161, endLine: 174, expect: 'ok1_read:' },
      what: '第 1 轮：ax = sectors(18) − sread(5) = 13 扇区，read_track 现拼 CHS（cx=sread+1=6、ch=track=0、dh=head=0、dl=0）后 int 13h，读进 es:bx = 0x1000:0x0000 = 物理 0x10000，共 13×512 = 6656B；bx 累加到 0x1A00。',
      why: '两个反直觉处：① 第一笔写就从 0x10000 起头，直接把 /Image 头部那 512B bootsect 副本和 0x10200 的 setup 副本盖掉 —— 反正 bootsect 正在 0x90000 执行、setup 已经在 0x90200，盖了不心疼（所以 image@0x10000 这个区域从本帧起改名成 system@0x10000）；② sread 的初值不是 0 而是 1+SETUPLEN=5（:147），等于承认"引导扇区 + setup 这 5 个扇区已经消耗掉了"。本轮 13 扇区与 sectors=18 都来自推断，故标 inferred。',
      cite: 'boot/bootsect.s:161-174 + :198-218（read_track 拼 CHS）+ :147（sread=1+SETUPLEN，实测 Image 0x98 处 .word 0005）；实测 ok1_read: 在 Image 偏移 0x0AF（2e a1 3d 01 = seg cs + mov ax,sectors），本帧 IP 取组首 :161/163 的 0x0AF；轮次与扇区数按 sectors=18 推得（帧 60），非实测',
      regs: { AX: 0x000d, BX: 0x1a00, CX: 0x0006, DX: 0x0000, IP: 0x00AF },
      phys: { upsert: [
        { name: 'system@0x10000', start: 0x10000, size: 6656, color: 'sys', label: 'system 逐段读入（已 13 扇区）', from: '0 号盘 CHS 扇区 6–18' }
      ], drop: ['image@0x10000'] },
      disk: { dev: 0x00, ah: 0x02, lba: 6, chs: [0, 0, 6], count: 13, to: 0x10000,
              note: '第 1 轮 read_track：13 扇区 → 0x10000。lba 是 Image 内的 1 基扇区号（system 从扇区 6 起）；hdc 上 /Image 的对应位置是 inode 836 zone 17320 之后第 2 个扇区（帧 41）' },
      focus: 'disk'
    },
    {
      no: 67, phase: 'bootsect', tag: 'inferred',
      src: { file: 'boot/bootsect.s', line: 175, endLine: 196, expect: 'mov cx,ax' },
      what: '第 2 轮：上一轮的 13 让 sread 顶到 18 == sectors，于是 :179-188 结算成 head=1−head=1、sread=0；本轮读整条磁道 18 扇区到 0x10000+6656 = 0x11A00，bx 累加到 0x3E00（累计 31 扇区 = 15872B）。',
      why: '一轮 = 一条磁道，这就是 :23 那句 "loads pretty fast by getting whole sectors at a time whenever possible"：不是一扇区一扇区地抠，而是每次把整道读完；段内偏移 bx 只靠 :189-190（shl cx,#9; add bx,cx）累加。',
      cite: 'boot/bootsect.s:175-196 + :198-218；实测 mov cx,ax 在 Image 偏移 0x0CC（call read_track@0x0C9 的下一条），本帧 IP 取组首 :175 的 0x0CC；sectors=18 为推断（帧 60），轮次序列 13/18/18/…/7 由 :161-172 的公式推得，非实测',
      regs: { AX: 0x0012, BX: 0x3e00, CX: 0x0001, DX: 0x0100, IP: 0x00CC },
      phys: { upsert: [
        { name: 'system@0x10000', start: 0x10000, size: 15872, color: 'sys', label: 'system 逐段读入（已 31 扇区）', from: '0 号盘 CHS 扇区 19–36' }
      ] },
      disk: { dev: 0x00, ah: 0x02, lba: 19, chs: [0, 1, 1], count: 18, to: 0x11a00,
              note: '第 2 轮：track 0 / head 1 整条磁道 18 扇区 → 0x11A00' },
      focus: 'disk'
    },
    {
      no: 68, phase: 'bootsect', tag: 'inferred',
      src: { file: 'boot/bootsect.s', line: 180, endLine: 196, expect: 'mov ax,#1' },
      what: '第 3 轮：又一个整道 18 扇区 —— 上一轮 head 从 1 翻回 0 时 :183 inc track 把磁道推进到 1，本轮 CHS = track 1 / head 0 / 扇区 1，落在 0x13E00，累计 49 扇区 = 25088B。',
      why: ':180-186 那四行是个 2 位计数器：ax=1 减 head 让 head 在 0/1 之间翻，翻回 0 那一刻才 inc track —— 磁头号优先、柱面其次，正是软盘的排布顺序。head 用完一轮就进一道的账全在 :176-188。提醒一句顶栏的读法：本阶段 66–69 这几帧的 AX/BX/CX/DX 记的是"这一轮 read_track 交出去的那组参数"（AX=扇区数、BX=段内累加偏移、CX/DX=拼好的 CHS），而 IP 按阶段约定取 src.line 首行那条指令的地址，两者不是同一时刻的快照 —— 比如这帧 IP 停在 :180 的 `mov ax,#1` 上，那条指令跑完 AX 就成了 1。',
      cite: 'boot/bootsect.s:180-196 + :198-218；实测 mov ax,#1 在 Image 偏移 0x0D9（b8 01 00，jne ok3_read@0x0D7 的 fall-through 之后），本帧 IP 取组首 :180 的 0x0D9；sectors=18 与轮次序列同为推断（帧 60/66）',
      regs: { AX: 0x0012, BX: 0x6200, CX: 0x0101, DX: 0x0000, IP: 0x00D9 },
      phys: { upsert: [
        { name: 'system@0x10000', start: 0x10000, size: 25088, color: 'sys', label: 'system 逐段读入（已 49 扇区）', from: '0 号盘 CHS 扇区 37–54' }
      ] },
      disk: { dev: 0x00, ah: 0x02, lba: 37, chs: [1, 0, 1], count: 18, to: 0x13e00,
              note: '第 3 轮：track 1 / head 0 整条磁道 18 扇区 → 0x13E00' },
      focus: 'disk'
    },
    {
      no: 69, phase: 'bootsect', tag: 'inferred',
      src: { file: 'boot/bootsect.s', line: 189, endLine: 196, expect: 'shl cx,#9' },
      what: '段满收口：第 8 轮时段内只剩 65536−61952 = 3584B，:170-172 把 18 砍成 7 扇区填满 0x1000 段；:190-191 的 add bx,cx 溢出 16 位 → :192-195 es += 0x1000、bx 归零，再 jmp rp_read。这样一路读到 es == ENDSEG=0x4000 才 ret，返回点就是 :109 那句 call read_it 的下一条 0x006C；本帧顶栏停在收口那两条指令之一（:189 shl cx,#9 @0x00EE），AX/ES=0x4000 记的是 ret 那一刻的落点值。',
      why: '一共 3 段（0x1000/0x2000/0x3000）× 128 扇区 = 384 扇区 = 196608B —— 比 system 实际大小大得多，多读进来的那截是磁盘上当时碰到的任何东西，内核不认它。真正有效的是 125601B（= 仓库根目录 Image 128161 − bootsect 512 − setup 2048，facts.js kernelFile.systemBytes）：bootsect 读盘用的是 DL=0（软驱 A，:68/:83/:209），读的是**软盘上那次构建**的 system，正好把帧 42 里 Shoelace 从 hdc 搬来的旧一次构建（那一格 125440）盖掉 —— 两次构建的分叉点见帧 42 的 why。磁盘上 /Image 的 i_size=125440 属旧构建。轮次与"第 8 轮剩 7 扇区"由 sectors=18 推得，非实测。',
      cite: 'boot/bootsect.s:189-196 + :156-160（cmp ax,#ENDSEG）+ :38-39；实测字节 shl cx,#9 = c1 e1 09 @Image 0x0EE、add bx,cx @0x0F1、jnc rp_read @0x0F3、返回点 call read_it @0x069 的下一条 0x06C；实测 3d 00 40 @Image 0xA9（ENDSEG=0x4000）；system 实际 125601B 来自 facts.js kernelFile.systemBytes（从 Image 文件推导）；轮次推算见帧 60/66',
      regs: { AX: 0x4000, BX: 0x0000, ES: 0x4000, IP: 0x00EE },
      phys: { upsert: [
        { name: 'system@0x10000', start: 0x10000, size: 125601, color: 'sys', label: 'system（head.s + 内核）—— read_it 读满 3 段 64KB', from: 'bootsect read_it，0x10000 起' }
      ] },
      disk: { dev: 0x00, ah: 0x02, lba: 127, chs: [3, 1, 1], count: 7, to: 0x1f200,
              note: '第 8 轮：段内只剩 7 扇区 → 填满 0x1000 段后 es 进 0x2000。此后每 128 扇区换一段，直到 es==ENDSEG' },
      focus: 'mem'
    },
    {
      no: 70, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 110, endLine: 133, expect: 'call\tkill_motor' },
      what: 'call kill_motor（:233-239：push dx / dx=0x3F2 / al=0 / outb / pop dx）往 FDC 的数字输出寄存器写 0 关掉软驱马达；然后 :117-133 算 root_dev —— ax=[0x1FC]，非 0 就直接 jne root_defined 原样写回。',
      why: '关马达那段注释是源码原话："so that we enter the kernel in a known state"（:229-232）—— outb 到 FDC 的数字输出寄存器 0x3F2 写 0，关马达兼复位控制器，这一下不读任何扇区，所以 disk 面板清空。root_dev 走的是快路径：:43 源码字面量是 0x306，而 0x1FC 这一格实测（根目录 Image 与 hdc 里的 /Image 都是）`01 03` = **0x0301**，顶栏按实际加载到的 0x0301 显示（详见帧 63）；按 :42 的注释 "0x301 - first partition on first drive etc" 即第一块盘的第 1 个分区。两种写法都非 0，所以 `cmp ax,#0 / jne root_defined` 走同一条路，"按 sectors 是 15 还是 18 挑 /dev/ps0(0x0208) 还是 /dev/PS0(0x021c)"那一段没走，都不是则 jmp undef_root 死循环（:129-130）。dx 被 push/pop 保护着，本帧不动它。IP 取组首 :110 `call kill_motor` 的地址 0x006C —— 它同时也是帧 69 那次 read_it 的返回点。',
      cite: 'boot/bootsect.s:110 + :228-239 + :41-43 + :117-133；实测字节 e8 c5 00 @Image 0x6C（目标 0x134 = kill_motor 的 push dx）、ba f2 03 / b0 00 / ee @Image 0x135–0x13B、2e a1 fc 01 @Image 0x6F、Image 0x1FC=01 03（=0x0301）',
      regs: { AX: 0x0301, IP: 0x006C },
      disk: 'clear',
      focus: 'disk'
    },
    {
      no: 71, phase: 'bootsect', tag: 'verified',
      src: { file: 'boot/bootsect.s', line: 139, expect: 'jmpi\t0,SETUPSEG' },
      what: 'jmpi 0,SETUPSEG：远跳到 0x9020:0000 = 物理 0x90200，setup 的第一条指令 —— bootsect 的 30 步到此为止。',
      why: '跳完 CS=0x9020，但 SS:SP 仍是 0x9000:0xFF00，setup 沿用这条栈；而 0x90000 那 512B（bootsect 自己，已经跑完了）下一段会被 setup 当 boot 参数块写掉（setup.s:41-62 按 [0]、[2]… 直写 INITSEG:0）。这一帧与帧 49/57 同属"控制转移帧"：这条 jmpi 自己在 0x093–0x097（ea 00 00 20 90），顶栏显示的 IP=0 是转移落点而不是指令地址。',
      cite: 'boot/bootsect.s:135-139 + :37（SETUPSEG=0x9020）；实测字节 ea 00 00 20 90 @Image 0x93；下一阶段的栈与参数块见 spec:design §7.1',
      regs: { CS: 0x9020, IP: 0x0000 },
      phys: { upsert: [
        { name: 'bootsect@0x90000', start: 0x90000, size: 512, color: 'boot', label: 'bootsect：已经跑完，等着被 setup 当参数块覆盖', from: 'rep movw 自 0x7C00' },
        { name: 'setup@0x90200', start: 0x90200, size: 2048, color: 'set', label: 'setup 4 扇区（0x9020:0000，下一跳的入口）', from: 'Image 扇区 2–5（偏移 0x200–0x9FF）' }
      ] },
      focus: 'mem'
    }
  );
})();
