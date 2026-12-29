// 阶段 5：head.s —— 32 位入口、段与栈、A20 自检、x87 探测、建 IDT/GDT、压 main 的参数、
// 填页表、开分页，最后一条 ret "掉进" main()。步号 106–145（40 帧），phase 全是 head。
//
// 行号全部取自 HIT-OSLab-master/Resources/hit-oslab-linux-20110823/oslab/linux-0.11/boot/head.s（240 行）。
// 地址常量一律取 linux-0.11/System.map 实测：pg_dir=startup_32=0x0、check_x87=0x5a、setup_idt=0x71、
// rp_sidt=0x8e、setup_gdt=0xa1、pg0=0x1000、pg1=0x2000、pg2=0x3000、pg3=0x4000、tmp_floppy_area=0x5000、
// after_page_tables=0x5400、L6=0x5412、int_msg=0x5414、ignore_int=0x5428、setup_paging=0x544e、
// idt_descr=0x54a8、gdt_descr=0x54b0、idt=0x54b8、gdt=0x5cb8、stack_start=0x1c260、user_stack=0x20e80、main=0x66c8。
//
// 刻意不写的东西：
//  1) EIP 只在 System.map 钉得住的帧上写（106/121/122/127/128/133/138/145），startup_32 正文里
//     各条指令的偏移要反汇编才准，这里一个都不猜；代码面板按 src.line 指行，位置照样看得清。
//  2) EFLAGS 全程不写：cmpl/dec 只动标志位，可整寄存器的其它位是 BIOS 留下的，没人知道。
//  3) 帧 106 里 FS/GS=0 是"复位后 BIOS 惯例"，不是实测，已在该帧 why 里点名。

(function () {
  'use strict';
  var S = window.L011.STEPS;

  S.push(
    {
      action: "从偏移 0 开始执行 head.s 的 32 位启动代码。",
      no: 106, phase: 'head', anchor: true, mode: 'prot', memWindow: 'low',
      tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 18 },
      what: 'setup.s 末尾那条 jmpi 0,8 落到 :18 的 startup_32 —— 它和 pg_dir 是同一个地址 0x00000000。此刻段寄存器还是实模式那套：DS=0x9020、ES=0x8000、SS:ESP=0x9000:0xFF00，CR0 只有 PE=1。:19–24（帧 107–110）就是来收尾的。',
      why: 'spec:design §5 说 setup "什么都不设"，是真的，但具体数值要按源码数：do_move 的循环在 ax==0x9000 处 jz 跳出，所以 ES 停在最后一个目标段 0x8000；end_move 又把 DS 改回 SETUPSEG=0x9020（setup.s:129-131）；只有 SS:SP 是 bootsect.s:61-62 那份没动过。保护模式下段的基址来自 GDT（base=0），所以 ESP=0xFF00 已经不是"0x9FF00"而是线性 0xFF00 —— 正踩在刚搬来的 system 镜像里。EAX/EBX/ECX/EDX/ESI/EDI/EFLAGS 本帧一律不写：实模式最后一次写它们的是 16 位操作，386 的部分寄存器写保留高 16 位，真值取不出来，顶栏宁可显示"—"。FS/GS=0 是复位后 BIOS 惯例（唯一一处理论上算推断的值）。',
      cite: 'boot/head.s:16-18（pg_dir 与 startup_32 同址）；boot/setup.s:114-131、189-191；boot/bootsect.s:61-62；System.map pg_dir=startup_32=0x0, user_stack=0x20e80；spec:design §5 阶段 4/5 两行',
      regs: { CS: 0x0008, EIP: 0x00000000, DS: 0x9020, ES: 0x8000, FS: 0x0000, GS: 0x0000,
              SS: 0x9000, ESP: 0x0000FF00, CR0: 0x00000001 },
      phys: { upsert: [
        { name: 'system@0x00000', start: 0x00000, size: 125601, color: 'sys', label: 'system（head.s 起，覆盖 IVT/BIOS 数据区）', from: 'setup do_move' },
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set', label: 'boot 参数块', from: 'setup BIOS 探参' },
        { name: 'setup@0x90200', start: 0x90200, size: 2048, color: 'set', label: 'setup（已执行完，原地留数据）', from: 'Image 0x200–0x9FF' }
      ] },
      procs: { upsert: [] },
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', ''] }
    },
    {
      no: 107, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 19 },
      what: 'movl $0x10,%eax —— 32 位写，高位一起清成 0，EAX=0x00000010。这个 0x10 就是 GDT 第 2 项（数据段）的选择子。',
      why: '选择子的算术：index<<3 | TI | RPL ⇒ 0x10 = 索引 2、TI=0（GDT 不是 LDT）、RPL=0。索引 2 正是 :238 那条 .quad 0x00c0920000000fff（帧 131 逐字段拆）。',
      cite: 'boot/head.s:19, 238；System.map gdt=0x5cb8',
      regs: { EAX: 0x00000010 }
    },
    {
      no: 108, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 20, endLine: 21 },
      what: 'mov %ax,%ds / mov %ax,%es：DS 从 0x9020、ES 从 0x8000 一起换成 0x0010。',
      why: '写段寄存器改的不只是那可见的 16 位：CPU 同时去 GDT[2] 把基址 0、限长 16MB、G=4096 装进不可见的描述符缓存。从此 ds 寻址范围是 0x00000000–0x00FFFFFF，不再实模式那套"段值×16"。',
      cite: 'boot/head.s:20-21, 238',
      regs: { DS: 0x0010, ES: 0x0010 }
    },
    {
      no: 109, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 22, endLine: 23 },
      what: 'mov %ax,%fs / mov %ax,%gs —— FS、GS 也从（推断的）0 变成 0x0010。',
      why: '整个引导链（bootsect.s、setup.s）一次都没写过 fs/gs，它们是复位后的原始值，所以 head.s 连"旧值是多少"都不关心，直接全覆盖。四个数据段寄存器指同一个描述符是合法的：0.11 的 GDT 只有 1 个代码段 + 1 个数据段。',
      cite: 'boot/head.s:22-23（对照 boot/bootsect.s、boot/setup.s 里 fs/gs 从未出现）',
      regs: { FS: 0x0010, GS: 0x0010 }
    },
    {
      action: "LSS 从 stack_start 同时装入 SS 和 ESP。",
      no: 110, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 24 },
      what: 'lss stack_start,%esp —— 一条指令同时装 SS=0x0010 与 ESP=0x00021E80：内存里那两个字段（long *a; short b）就是这两个值。',
      why: '为什么非 lss 不可：帧 106 留下的栈是 0xFF00，而 SS 的基址已经来自 base=0 的描述符 —— 再 push 一次就往 system 正文里写。stack_start 在 .data 的 0x1c260，内容 = &user_stack[PAGE_SIZE>>2] = 0x20e80 + 4096 = 0x21e80，即内核那 4KB 初始栈的顶端。',
      cite: 'boot/head.s:24；kernel/sched.c:69-72；System.map stack_start=0x1c260, user_stack=0x20e80',
      regs: { SS: 0x0010, ESP: 0x00021E80 }
    },
    {
      action: "先建立临时中断门，再装入内核 GDT。",
      no: 111, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 25, endLine: 26 },
      what: 'call setup_idt / call setup_gdt —— 两条 call 把 2KB IDT 与 2KB GDT 填好并 lidt/lgdt 进 CPU。例程本体放在帧 122–132 逐行展开，程序顺序上它们此刻已经跑完了。',
      why: 'setup.s:132 的 lidt idt_48 是"限长 0、基址 0"的空表（setup.s:216-218），保护模式下任何异常都会 triple fault 而不是掉回实模式，所以 head.s 一进门先补真 IDT。setup_gdt 换的是整张表，这正是帧 112 要把段寄存器重写一遍的原因。',
      cite: 'boot/head.s:25-26, 80-95, 107-109；boot/setup.s:132, 216-218；System.map setup_idt=0x71, setup_gdt=0xa1, idt=0x54b8, gdt=0x5cb8'
    },
    {
      action: "用新描述符表重载段寄存器和栈。",
      no: 112, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 27, endLine: 32 },
      what: ':27–32 把 :19–24 那六条原样再做一遍：movl $0x10,%eax、ds/es/fs/gs、第二次 lss stack_start,%esp。数值一个都没变（DS 还是 0x0010、ESP 还是 0x21E80），变的是段寄存器背后的描述符缓存。',
      why: 'lgdt 换掉了整张 GDT，CPU 不会自己去查新表：只有"再写一次段寄存器"才会用新表项重装缓存。注释 :28 说 CS was already reloaded in setup_gdt，可这份 head.s 的 setup_gdt 只有 lgdt+ret（帧 128），全文件没有一条 ljmp —— cs 侥幸没事只是因为 0x08 的值和新 GDT[1] 都对得上。',
      cite: 'boot/head.s:27-32, 107-109；全库唯一一次刷新 cs 的跳转就在 boot/setup.s:191（jmpi 0,8）'
    },
    {
      no: 113, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 33 },
      what: 'A20 地址线自检开工：xorl %eax,%eax 把探针计数器清零。:34 行首的 "1:" 是数字标号，:37 的 je 1b 每次往回跳的就是那一行。',
      why: '清零是为了下一句先自增：探针值不能是 0 —— 1MB 处的未初始化内存很可能本来就是 0，写 0 再读到 0 什么也证明不了。从 1 开始的比对才有意义："我刚写进去的东西，竟然出现在另一个地址上"。',
      cite: 'boot/head.s:33-37',
      regs: { EAX: 0x00000000 }
    },
    {
      no: 114, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 34 },
      what: 'incl %eax → EAX=0x00000001：这就是要往物理 0 写进去的探针值。',
      why: '本帧不写 EIP。startup_32 正文只占 0x00000000–0x00000070（System.map 里 check_x87=0x5a、setup_idt=0x71），中间每条指令的偏移要反汇编才准，帧表一个都不猜；定位交给代码面板的 src.line。',
      cite: 'boot/head.s:34；System.map startup_32=0x0, check_x87=0x5a, setup_idt=0x71',
      regs: { EAX: 0x00000001 }
    },
    {
      action: "向地址 0 写入测试值。",
      no: 115, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 35 },
      what: 'movl %eax,0x000000 —— 把 1 直接写进物理地址 0，也就是 pg_dir[0]（System.map 里 pg_dir 和 startup_32 是同一个 0x00000000）。',
      why: '敢往 0 上写，是因为 :19–24 已经执行完、这段代码再也用不到；帧 138 的 rep stosl 会把这一页连同这个 1 一起清掉。反过来，若 A20 没开，这一笔会顺着地址回环同时"出现在" 0x100000 —— 那就是下一帧要比对的东西。',
      cite: 'boot/head.s:35, 16；System.map pg_dir=startup_32=0x0'
    },
    {
      action: "比较 0 和 1 MB 处的值，检查 A20 是否生效。",
      no: 116, phase: 'head', tag: 'inferred', focus: 'mem',
      src: { file: 'boot/head.s', line: 36 },
      what: 'cmpl %eax,0x100000 —— 读 1MB 处那个 dword 跟 1 比。0x000000 与 0x100000 只差 bit20，也就是只差 A20 这一根地址线：探针的两半凑齐了。',
      why: '推断的部分只有一句：本机器上 [0x100000] 到底读到几，谁也不知道（1MB 处是没被谁写过的 RAM，内核连 .bss 也只到 _end=0x22F50 ≈ 143KB），能确定的只有"它不等于 1"—— 等于 1 就走 :37 的 je，而 Linux 后面还活着。A20 关掉时 20 位总线把 0x100000 折回 0x0，才会读到刚写的 1。',
      cite: 'boot/head.s:36-37（:35 行注释：loop forever if it isn’t）；System.map user_stack=0x20e80, _end=0x22f50（写入上界远不到 1MB）'
    },
    {
      no: 117, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 37 },
      what: 'je 1b —— 本机器不跳（ZF=0），落到 :38 的注释块再进 :45。整个自检只跑了一圈。',
      why: 'A20 不是 head.s 开的：setup.s:137-143 对 8042 键盘控制器发了 0xD1（命令写）+ 0xDF（打开 A20）两条命令才抬起第 20 根地址线，head.s 只是验收。顺带一提：这个循环对"1MB 处恰好有个随机 1"是自愈的 —— 跳回 :34 时 EAX 已经变成 2，第二圈的比对几乎必然不同。',
      cite: 'boot/head.s:33-37；boot/setup.s:137-143'
    },
    {
      action: "若 A20 没有打开，边界两侧的地址会重合。",
      no: 118, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 33, endLine: 37 },
      what: '失败会是什么样：A20 没开 ⇒ [0] 与 [0x100000] 是同一格 ⇒ :36 永远相等 ⇒ :37 永远跳回 :34，EAX 无限自增；屏幕永远停在 bootsect 打的那句 "Loading system ..."，一句错误提示都不会有。',
      why: '这是全阶段最值得停一下的地方：死机点在所有初始化之前 —— 中断屏蔽着（setup.s:175 把 8259 全屏蔽、:108 已 cli），printk 还没起来，异常只会 triple fault。所以 0.11 只肯用一个死循环表达"A20 必须为真"，动画也不许给它编一句提示文字。',
      cite: 'boot/head.s:33-37；boot/setup.s:108, 175-176；boot/bootsect.s:244-246（msg1 的 "Loading system ..."）'
    },
    {
      action: "读取 CR0，保留处理器所需标志。",
      no: 119, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 45, endLine: 46 },
      what: 'movl %cr0,%eax 再 andl $0x80000011,%eax —— 掩码只留 PG(bit31)、PE(bit0)、ET(bit4)：本机此刻 CR0=0x00000001，与出来还是 0x00000001。',
      why: '留 PG/PE 是因为 :49 要把整个值写回 CR0，顺手不能把刚开的保护模式弄丢；留 ET(bit4) 是因为 486 上它恒为 1，清掉就丢信息；可 386 上 ET 只区分 287/387 两种型号，并不告诉你到底装没装（:53-54 的注释 We depend on ET to be correct. This checks for 287/387 说的就是这个缺口），而 setup.s:190 的 lmsw 只写了低 16 位的 PE，此刻 ET=0 —— 判不出协处理器，才要下一帧现测。',
      cite: 'boot/head.s:40-46（486 那段注释）、:53-54（We depend on ET to be correct）；boot/setup.s:189-190',
      regs: { EAX: 0x00000001 }
    },
    {
      action: "设置 MP 位，写回 CR0。",
      no: 120, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 48, endLine: 49 },
      what: 'orl $2,%eax 置 MP(bit1)，movl %eax,%cr0 → CR0=0x00000003（PE|MP）。:47 被注释掉的 orl $0x10020,%eax 是留给 486 的：bit16=WP（supervisor 写保护）、bit5=NE（x87 报错走 int 16 而不是 legacy FERR）。',
      why: 'MP/EM 两位的语义决定后面所有浮点指令的命运：MP=1、EM=0 ⇒ "当有协处理器"，wait 前缀去查 BUSY# 脚，忙就 int 7；EM=1 ⇒ 协处理器指令全按保留操作码报错，交给内核软件仿真。system_call.s:162-169 就是靠 testl $0x4,%eax（EM）在 math_state_restore 与 math_emulate 之间二选一，而 int 7 的门由 traps.c:192 的 device_not_available 占着。',
      cite: 'boot/head.s:41-49；kernel/system_call.s:162-169；kernel/traps.c:192',
      regs: { EAX: 0x00000003, CR0: 0x00000003 }
    },
    {
      action: "调用 check_x87 检测浮点协处理器。",
      no: 121, phase: 'head', tag: 'inferred', focus: 'mem',
      src: { file: 'boot/head.s', line: 50, endLine: 67 },
      what: 'call check_x87（本体 :56-67，EIP=0x5a）：fninit + fstsw %ax 取状态字，cmpb $0,%al 分两支。有 x87 时 FNINIT 之后状态字低字节是 0 ⇒ je 1f 走到 :66 那条 .byte 0xDB,0xE4（287 的 fsetpm，387 忽略）后 ret，CR0 保持 0x00000003（MP=1、EM=0，浮点交给硬件）。AL≠0（没协处理器，总线上读回全 1）则落进 :61-63，xorl $6 把 MP 清掉、EM 置上 ⇒ CR0=0x00000005，此后浮点指令走内核 math_emulate。',
      why: '两处推断，说清楚：(1) 走哪一支取决于机器上有没有 x87 —— QEMU/Bochs 都模拟了 FPU，FNINIT 后状态字为 0，所以主线取 je 那一支，CR0=0x3。(2) :60 行尾的注释 "no coprocessor: have to set bits" 挂在 je 上，可 je 的目标是 fsetpm（有 287 才有意义），真正 set bits 的反倒是 fall-through 那支 —— 源码注释与代码对不上，本帧按 :61-62 的 xorl $6 语义解释，不跟注释走。(3) :53-54 又把整段说成 checks for 287/387 —— "有/没有"与"287 还是 387"两种读法在源码里并存，帧表按 MP/EM 的实际效果讲，也就是有 / 没有 x87。',
      cite: 'boot/head.s:50, 53-54, 56-67（:60 注释、:62 "reset MP, set EM"、:66 fsetpm）；kernel/system_call.s:162-169；System.map check_x87=0x5a',
      regs: { EIP: 0x0000005A }
    },
    {
      action: "展开第 111 步的 setup_idt，取默认中断处理程序地址。",
      no: 122, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 80, endLine: 81 },
      what: '回头展开帧 111 那条 call 的里面。setup_idt（EIP=0x71）第一句 lea ignore_int,%edx → EDX=0x00005428，即中断门的入口偏移。',
      why: '为什么 256 个门全指向同一个 ignore_int：此刻任何中断都不该来（setup.s:108 已 cli、:175 把 8259 全屏蔽），但保护模式下"没装门"的中断等于 triple fault = 重启。所以先给每个可能塞一个兜底处理，它至少会打印 "Unknown interrupt"（:149-152）。',
      cite: 'boot/head.s:80-81, 149-152；System.map setup_idt=0x71, ignore_int=0x5428；boot/setup.s:108, 175',
    },
    {
      action: "构造中断门低 32 位中的段选择子。",
      no: 123, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 82 },
      what: 'movl $0x00080000,%eax —— 门描述符的前半个 dword 先立起来：高 16 位是 0x0008 = CS 选择子（GDT[1]，:237 那条代码段），低 16 位留给入口偏移。',
      why: '一个 8 字节门拆成两个 dword：低 dword = 偏移[15:0] | 选择子<<16；高 dword = 偏移[31:16]<<16 | 属性<<8 | 参数个数。所以这条 movl 一次就把选择子摆到了 bit16-31，剩下两处由帧 124、125 补。这套"eax 带 0x00080000、edx 带属性"的组合法，内核后来 include/asm/system.h:21-30 的 _set_gate 一字未改地沿用，连 0x00080000 都是同一个数。',
      cite: 'boot/head.s:82-84, 237',
    },
    {
      no: 124, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 83 },
      what: 'movw %dx,%ax —— 把 ignore_int 的低 16 位塞进 ax 低 16 位：EAX=0x00085428。这就是每个门的第 0–3 字节。',
      why: '只搬低 16 位够用，因为 ignore_int 在 0x5428 < 0x10000；高位由 edx 带着（帧 125 只覆盖 dx 低 16 位，edx 高 16 位仍是 0）。门里偏移被拆成两段存放，是 286 时代格式的遗留。',
      cite: 'boot/head.s:83；System.map ignore_int=0x5428',
    },
    {
      action: "写入中断门的类型和属性位。",
      no: 125, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 84 },
      what: 'movw $0x8E00,%dx —— dx 低 16 位换成 0x8E00，高 16 位仍留着 ignore_int 的高位 0，于是门的第二个 dword = 0x00008E00。',
      why: '0x8E 逐位拆：bit7 P=1（在位，否则中断来了就是段不存在/三重故障）、bit6-5 DPL=00（只有 0 环能触发，用户态 int 3 想叫它服务就是 #GP）、bit4 S=0（系统描述符 = 门，不是代码/数据段）、bit3-0 类型=1110 = 386 中断门（陷阱门是 1111，区别是中断门进门自动清 IF）。参数个数（第二个 dword 的 bit0-7）= 0。',
      cite: 'boot/head.s:84（行尾注释 "interrupt gate - dpl=0, present"）',
    },
    {
      no: 126, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 86, endLine: 87 },
      what: 'lea idt,%edi → EDI=0x000054B8；mov $256,%ecx → ECX=0x00000100，门数计数器。',
      why: 'idt 就在 head.s 自己的数据段里（:234 的 idt: .fill 256,8,0 只是在镜像里预留 2KB 个 0，真正的表是这段代码现填的）。0x54B8 远在 0x5000 之上，帧 138 那 5 页清零（0x0–0x4FFF）盖不到表本身 —— 被盖掉的是建表的两段代码，:77-78 注释写的是 routine 而不是 table。',
      cite: 'boot/head.s:86-87, 234, 77-78；System.map idt=0x54b8',
    },
    {
      action: "循环填入 256 个中断门并装载 IDTR。",
      no: 127, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 88, endLine: 95 },
      what: 'rp_sidt 循环（EIP=0x8e）：movl %eax,(%edi) 写偏移+选择子，movl %edx,4(%edi) 写属性+偏移高位，addl $8,%edi，dec %ecx，jne —— 256 圈填掉 2KB；最后 lidt idt_descr 把 0x54B8 交给 CPU，ret。循环完 ECX=0、EDI=0x54B8+2048=0x5CB8。',
      why: '这里没有用 rep stosl（那是帧 138 setup_paging 的招）：一个门要写两个不同的 4 字节值，两条 movl 比 rep 划算。idt_descr（:222-226）就是 lidt 要的 6 字节伪描述符：16 位限长 256*8-1=2047 + 32 位基址。EDI 收在 0x5CB8 恰好等于 gdt —— 两张表紧挨着，System.map 里 idt=0x54b8、gdt=0x5cb8、printf=0x64b8 一路闭合。',
      cite: 'boot/head.s:88-95, 222-226, 229-231, 234；System.map rp_sidt=0x8e, idt=0x54b8, gdt=0x5cb8, printf=0x64b8',
    },
    {
      action: "展开 setup_gdt，装载 GDTR。",
      no: 128, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 107, endLine: 109 },
      what: 'setup_gdt 全部两条指令（EIP=0xa1）：lgdt gdt_descr、ret。gdt_descr（:229-231）= 限长 256*8-1=2047 + 基址 gdt=0x5CB8，装载后 CPU 认的 GDT 覆盖 0x5CB8–0x64B7。',
      why: '这一帧要纠正一处教材说法：不少版本/课件里的 setup_gdt 是 lgdt 之后紧跟 ljmp $0x8,$0f 刷新 cs，这份 0.11 里 head.s 一条 ljmp 都没有（全库唯一一次刷新 cs 是 setup.s:191 的 jmpi 0,8）。所以 :27-32 只重载了 ds/es/fs/gs/ss；cs 靠"值没变、GDT[1] 还是那条代码段"侥幸没事 —— 帧 112 讲的就是这个重载的必要性。',
      cite: 'boot/head.s:107-109, 229-231, 27-32, 236-239；boot/setup.s:191；System.map setup_gdt=0xa1, gdt=0x5cb8',
    },
    {
      action: "GDT 第 0 项为空描述符。",
      no: 129, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 236 },
      what: 'GDT 第 0 项：.quad 0x0000000000000000 —— NULL 描述符。这是 CPU 的硬约定：GDT 索引 0 必须是空描述符，因为选择子 0 表示"不选任何段"（往段寄存器写 0 会把可见值和缓存的描述符一起清掉，之后拿它寻址必然 #GP，而不是悄悄用上某个段）。',
      why: '选择子的算术在这帧钉死：index<<3 | TI | RPL ⇒ 0x08 = 索引 1（帧 130 的代码段），0x10 = 索引 2（帧 131 的数据段）—— :19 那个 $0x10 和 :82 那个 $0x00080000 里的高 16 位，就是这两个数。',
      cite: 'boot/head.s:236, 19, 82；System.map gdt=0x5cb8'
    },
    {
      action: "GDT 第 1 项定义内核代码段。",
      no: 130, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 237 },
      what: 'GDT 第 1 项 = .quad 0x00c09a0000000fff（代码段）：limit=0x0FFF、base=0、属性 0x9A = P:1 / DPL:00 / S:1（代码或数据段）/ type=1010（代码、非一致位、可读、accessed=0），高字节 0xC0 = G=4096 + D/B=32 位（L=0，不是长模式）。(0xFFF+1)×4096 = 16MB-1。',
      why: '小端存法容易看反：8 字节是 ff 0f 00 00 00 00 c0 9a，即低 dword 0x00000FFF（limit[15:0]）+ base[15:0]=0，高 dword 0x00C09A00（base[23:16]=0、属性 0x9A、G/D/B=0xC0、base[31:24]=0）。和 setup.s:203-214 那份旧 GDT 的差别只在 limit：0x07FF（8MB）改成 0x0FFF（16MB），这就是 head.s:210 与 :112-114 说的 16Mb。',
      cite: 'boot/head.s:237, 210, 112-114；boot/setup.s:203-214'
    },
    {
      action: "GDT 第 2 项定义内核数据段。",
      no: 131, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 238 },
      what: 'GDT 第 2 项 = .quad 0x00c0920000000fff（数据段）：与代码段只差属性 0x9A→0x92，type=0010 = 数据段、可写、向上扩（非向下扩）、accessed=0。它才是 :19–23 和 :32 那个 0x10 的真身 —— ds/es/fs/gs/ss 五个段寄存器同时指着它。',
      why: 'SS 也指它很关键：栈段的描述符必须可写且 P=1，否则一条 push 就是 #GP；base=0 + G=4096 意味着 ESP=0x21E80 就是物理 0x21E80 —— "线性地址=物理地址"在开分页之前必须成立，否则帧 144 落下 PG 位的瞬间栈就飞了。',
      cite: 'boot/head.s:238, 19-24, 27-32'
    },
    {
      action: "查看保留的第 3 项和后续任务描述符空间。",
      no: 132, phase: 'head', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'boot/head.s', line: 239, endLine: 240 },
      what: 'GDT 第 3 项 = .quad 0，行尾注释写的是 TEMPORARY、别用（选择子 0x18，谁都别碰）；再 .fill 252,8,0 —— 一共 256 项 2KB，剩下的全是 TSS/LDT 的空位。gdt_descr 的限长就照这个数填 256*8-1=2047，:231 的注释自己说这数字谈不上什么魔术，够用就行。',
      why: '第 3 项留空是算术原因，不是随手：include/linux/sched.h:152-156 把这张表念得清清楚楚 —— 0-nul、1-cs、2-ds、3-syscall、4-TSS0、5-LDT0、6-TSS1…，FIRST_TSS_ENTRY=4，而 _TSS(n)=(n<<4)+(FIRST_TSS_ENTRY<<3)：每个任务占相邻两项（TSS+LDT 成对，位移里那个 n<<4 就是 16 字节），索引 3 一旦被占，任务 0 的 TSS 就落不齐。（顺带一句：0.11 里 int 0x80 的门实际用的是 0x08 那个代码段 —— _set_gate 里写死的 0x00080000 —— 所以索引 3 从头空到尾。）后面 252 项由 sched_init() 的 p=gdt+2+FIRST_TSS_ENTRY 逐个清零，再按任务号填。',
      cite: 'boot/head.s:239-240, 229-231；include/linux/sched.h:152-158；include/asm/system.h:21-30；kernel/sched.c:392-394, 411'
    },
    {
      no: 133, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 137, endLine: 138 },
      what: '回主线：:51 的 jmp after_page_tables 落在这（EIP=0x5400），第一次 pushl $0 → ESP=0x00021E7C。',
      why: 'after_page_tables=0x5400 与 .org 0x5000 的 tmp_floppy_area（.fill 1024,1,0）严丝合缝：0x5000+0x400=0x5400。这三个 pushl $0 是"给 main 准备的参数"（:138 注释），0.11 的 main 是 void main(void)，一个都不读 —— 但栈长得必须像一次正常的 cdecl 调用，因为紧跟着压进去的是它的返回地址。',
      cite: 'boot/head.s:51, 128-138；System.map after_page_tables=0x5400, tmp_floppy_area=0x5000；init/main.c:104',
      regs: { EIP: 0x00005400, ESP: 0x00021E7C }
    },
    {
      no: 134, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 139 },
      what: '第二次 pushl $0 → ESP=0x00021E78，压进去的字是 0x00000000。',
      why: '三个 0 从 0x21E7C 一路排到 0x21E74，正好是 cdecl 右到左的第 3、2、1 个参数位置（:138-140 三行连续 pushl $0）。ESP 的每个值都是纯算术：0x21E80 − 4×n，不依赖任何指令长度假设。',
      cite: 'boot/head.s:138-140；System.map user_stack=0x20e80（栈顶 0x21e80）',
      regs: { ESP: 0x00021E78 }
    },
    {
      no: 135, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 140 },
      what: '第三次 pushl $0 → ESP=0x00021E74。参数位到此排完，栈上从 0x21E74 到 0x21E7C 是三个 0。',
      why: '再往下压两下就不是参数了：:141 压的是 main 的返回地址、:142 压的是"跳去 main"这件事本身。0.11 用一个 jmp（:143）代替 call，所以返回地址得手工摆 —— 这是全库最巧的一招，帧 137 展开。',
      cite: 'boot/head.s:140-143',
      regs: { ESP: 0x00021E74 }
    },
    {
      action: "把 L6 压栈，作为 main 返回时的后备地址。",
      no: 136, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 141 },
      what: 'pushl $L6 → ESP=0x00021E70，栈上这个字是 0x00005412（System.map L6=0x5412）：它是 main 的"返回地址"。main 真敢 return，就落在 :144-146 的 jmp L6 死循环里。',
      why: 'L6 为什么正好在 after_page_tables 之后 18 字节：5 次 pushl（3 条 imm8 短形式各 2B + 2 条 imm32 各 5B）+ 一条 jmp rel8 2B = 18B，0x5400+0x12=0x5412 与 System.map 完全闭合 —— 这条推算顺手证明了 as86 在这里用的是短 jmp，也说明 :145 的注释 "main should never return here" 是设计而不是兜底。',
      cite: 'boot/head.s:141, 144-146；System.map after_page_tables=0x5400, L6=0x5412',
      regs: { ESP: 0x00021E70 }
    },
    {
      action: "压入 main 的入口，准备通过 ret 进入内核主函数。",
      no: 137, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 142, endLine: 143 },
      what: 'pushl $main → ESP=0x00021E6C，栈顶这个字 = 0x000066C8（System.map main）。:143 紧接 jmp setup_paging —— jmp 不压返回地址，所以 setup_paging 末尾那条 ret 弹出的正是它。',
      why: '于是"调用 main"这件事根本没有 call：栈上从低到高是 main(返回给 setup_paging 的跳板)、L6(main 的返回地址)、0、0、0 —— 从 main 的视角看，这是一次完全正常的 cdecl 调用。ret 还兼任第二件事：冲掉预取队列（:220 注释），开分页之后这一步是必需的。',
      cite: 'boot/head.s:142-143, 220；System.map main=0x66c8',
      regs: { ESP: 0x00021E6C }
    },
    {
      action: "清零页目录与四张页表占用的内存。",
      no: 138, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 200, endLine: 204 },
      what: 'setup_paging（EIP=0x544e）：ECX=1024*5=0x1400、EAX=0、EDI=0、cld;rep;stosl —— 从物理 0 起把 5 页 0x0000–0x4FFF 全写成 0，跑完 ECX=0、EDI=0x5000。',
      why: '这 5 页就是 pg_dir + pg0..pg3：0x0/0x1000/0x2000/0x3000/0x4000 全是 .org 钉死的（:116-128）。清零顺手杀掉 startup_32 正文（含帧 115 写进去的那个 1）和 setup_idt/setup_gdt 两段代码 —— :10-12 与 :77-78 两处注释说的都是这件事。但已经建好的表在 0x54B8/0x5CB8，执行这条 rep 的 setup_paging 自己在 0x544E，全都在 0x5000 之上：盖不到，也自杀不了 —— 否则它清零清到一半就把自己的下一条指令抹平了（帧 126 已埋这个坑）。',
      cite: 'boot/head.s:10-12, 77-78, 116-128, 200-204；System.map pg_dir=0x0, pg0=0x1000, pg1=0x2000, pg2=0x3000, pg3=0x4000, setup_paging=0x544e',
      regs: { EIP: 0x0000544E, ECX: 0x00000000, EDI: 0x00005000, EAX: 0x00000000 },
      phys: { upsert: [
        { name: 'pg_dir', start: 0x00000, size: 4096, color: 'set', label: '页目录 pg_dir（刚被 rep stosl 清零）', from: 'setup_paging :201-204' },
        { name: 'pg0-pg3', start: 0x01000, size: 16384, color: 'set', label: '4 张页表 pg0–pg3（清零，待填）', from: '.org 0x1000（:116-125）' }
      ] }
    },
    {
      action: "将页目录第 0 项指向 pg0。",
      no: 139, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 205 },
      what: 'movl $pg0+7,pg_dir —— 页目录第 0 项 = 0x00001007：pg0 的物理基址 0x1000，加低 3 位 0b111 = Present | R/W(可写) | U/S(用户态可访问)。',
      why: '+7 而不是 +6 是有讲究的：0.11 里内核态和任务态共用同一套页表，U/S=1 才能让任务直接访问自己那 4KB 栈与正文，省掉一份 supervisor 页表；R/W=1 在这套表里等于"可写"（与 CR0.WP 联动，:47 那句 486 建议就是想让 WP 生效）。页目录的一项管 4MB：pg_dir[0] 覆盖线性 0x000000–0x3FFFFF。',
      cite: 'boot/head.s:205（行尾注释 "set present bit/user r/w"）、:47；System.map pg0=0x1000'
    },
    {
      action: "设置另外三个目录项，覆盖低 16 MB。",
      no: 140, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 206, endLine: 208 },
      what: '剩下三项照抄：pg_dir[1]=0x00002007、pg_dir[2]=0x00003007、pg_dir[3]=0x00004007 —— 4 张表把线性 0–16MB 切成 4 段，每段 4MB。',
      why: '页目录只填了 4 项，所以 pg_dir[4..1023]（帧 138 刚清成 0）是 P=0：碰到 16MB 以上就是 int 14 页故障，而此刻 14 号门还指着 ignore_int（帧 122–127），越界只会打印 Unknown interrupt，不会悄悄跑飞。:190-197 那一大段"more than 16Mb - tough luck"说的就是这条边界。',
      cite: 'boot/head.s:206-208, 112-114, 190-197；System.map pg1=0x2000, pg2=0x3000, pg3=0x4000'
    },
    {
      action: "把 EDI 指向最后一张页表的末项。",
      no: 141, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 209, endLine: 211 },
      what: 'movl $pg3+4092,%edi → EDI=0x00004FFC（pg3 的最后一项）；movl $0xfff007,%eax → EAX=0x00FFF007（:210 注释 16Mb-4096+7，即最后一个页框 0xFF000 加 P|R|W|U）；std 把方向标志置 1。',
      why: 'std 之后 stosl 变成"写 [EDI]，然后 EDI 减 4"。倒着填的妙处：eax 每次减 0x1000（:213）就正好是上一项的页帧号，EDI 从 0x4FFC 退到 0x1000、eax 从 0xFFF007 退到 0x000007，两个指针同步走完 4096 项，连"现在该写 pg2 还是 pg1"都不用判 —— 属性位 0x7 被一路带着走，也不会丢。',
      cite: 'boot/head.s:209-213（含 "16Mb - 4096 + 7" 注释）；System.map pg3=0x4000',
      regs: { EDI: 0x00004FFC, EAX: 0x00FFF007 }
    },
    {
      action: "从最高页框开始，按地址递减填写页表。",
      no: 142, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 212, endLine: 214 },
      what: '倒着填的第 1 项：stosl 把 0x00FFF007 写进 pg3[1023]@0x4FFC，EDI→0x4FF8，subl $0x1000,%eax → EAX=0x00FFE007，jge 1b 跳回继续。语义：线性 0x00FFF000 → 物理 0x000FF000，恒等映射，16MB 的最后一格。',
      why: 'eax 减的是 0x1000（一个页框）而不是 4（一个表项），因为表项里放的是"页框基址+属性"。jge 用的是有符号比较：eax 到 0x00000007 之后再减 0x1000 就成了 0xFFFFF007（按有符号看是负数），循环到此为止 —— 4096 项，一项不多一项不少。',
      cite: 'boot/head.s:212-214；System.map pg3=0x4000',
      regs: { EDI: 0x00004FF8, EAX: 0x00FFE007 }
    },
    {
      action: "继续倒序建表，观察中间页的恒等映射。",
      no: 143, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 212, endLine: 215 },
      what: '再演示一格：第 2048 次 stosl（共 4096 次）时 EDI=0x00003000，正好跨进 pg2 的第 0 项，写进去的值是 0x00800007 —— 线性 0x800000 → 物理 0x800000，仍是恒等。4096 项全部填完时 EDI 停在 0x0FFC、最后一项是 pg0[0]=0x00000007；接着 :215 xorl %eax,%eax → EAX=0。',
      why: '0x800000 就是 8MB：1MB 以上的地址在这套页表里"线性=物理"照旧成立，但 :183-188 的注释提醒只有内核页操作用得到 >1MB 的地址，其余代码要么在 1MB 以下、要么在 mm 另行映射的本地数据空间里。EDI=0x0FFC 只是"最后一次减 4 的落点"，那一格属于 pg_dir[1023]，并没有被写。',
      cite: 'boot/head.s:212-215, 183-188；System.map pg0=0x1000, pg2=0x3000',
      regs: { EDI: 0x00000FFC, EAX: 0x00000000 },
      phys: { upsert: [
        { name: 'pg_dir', start: 0x00000, size: 4096, color: 'set', label: '页目录 pg_dir：[0..3]=0x1007/0x2007/0x3007/0x4007', from: 'setup_paging :205-208' },
        { name: 'pg0-pg3', start: 0x01000, size: 16384, color: 'set', label: '4096 项已填完：恒等映射 0–16MB', from: 'setup_paging :212-214（std 倒填）' }
      ] }
    },
    {
      action: "装入 CR3，置位 CR0.PG，启用分页。",
      no: 144, phase: 'head', tag: 'verified', mode: 'prot+pg', focus: 'mem',
      src: { file: 'boot/head.s', line: 216, endLine: 219 },
      what: 'movl %eax,%cr3 → CR3=0（页目录就在物理 0）；movl %cr0,%eax → 0x00000003；orl $0x80000000 → 0x80000003；movl %eax,%cr0 —— PG 位落下，分页从此开始。',
      why: 'CR3=0 能成立，全靠 :203 那句注释 pg_dir is at 0x000：整套页表都在最低 5 页里，控制寄存器连偏移都不用算。因为段基址是 0 且 0–16MB 恒等映射，换 PG 位时 EIP/ESP/CR3 指向的地址一个都没变 —— 这一帧改的是"翻译规则"，不是"地址"。CR0 里除 PG 还带着 :49 置的 MP（PE|MP|PG=0x80000003）；要是这台机器没 x87，:62 那一支会把它换成 0x80000005（PE|EM|PG）。',
      cite: 'boot/head.s:216-219, 203, 45-49, 61-63；System.map pg_dir=startup_32=0x0',
      regs: { CR3: 0x00000000, CR0: 0x80000003, EAX: 0x80000003 }
    },
    {
      action: "ret 弹出 main 的入口地址。",
      no: 145, phase: 'head', tag: 'verified', focus: 'mem',
      src: { file: 'boot/head.s', line: 220 },
      what: 'ret —— 弹出栈顶那个 0x000066C8：EIP=main，ESP 回到 0x00021E70（剩下 $L6=0x5412 当 main 的返回地址，再往上是三个 0 的参数位）。head.s 到此结束，全程没有一条 call main。',
      why: '这一帧之后的世界状态：CR0=0x80000003、CR3=0、CS=0x08 而 ds/es/fs/gs/ss 全 0x10、栈在 user_stack 顶 0x21E80 起往下、0–16MB 恒等映射、页目录与 4 张页表就躺在 0x0000–0x4FFF（与 system 镜像头部同址 —— head.s:10-12 从注释第一句就写明"startup code will be overwritten by the page directory"）。下一步 146 进 init/main.c:104 的 main()。',
      cite: 'boot/head.s:220, 10-12, 137-143；System.map main=0x66c8, L6=0x5412, after_page_tables=0x5400, user_stack=0x20e80；init/main.c:104；spec:design §5 阶段 5 行',
      regs: { EIP: 0x000066C8, ESP: 0x00021E70 }
    }
  );
})();
