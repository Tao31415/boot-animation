// 阶段 7：sched_init / move_to_user_mode / fork —— 从 task[0] 到第一个用户态进程。
// 页框地址为 16 MB 高端向下的示例。寄存器地址来自符号时代表函数入口。
(function () {
  'use strict';
  var S = window.L011.STEPS;

  S.push(
    {
      action: "查看静态初始任务 task[0] 和调度器的关系。",
      no: 188, phase: 'sched', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'verified', focus: 'mem',
      review: true,
      src: { file: 'kernel/sched.c', line: 385 },
      what: 'sched_init()：task[0] 不需要被创建 —— 它就是躺在 .data/.bss 里由 INIT_TASK 宏静态展开的 init_task，current 与 task[0] 都指着它；sched_init 只是把 TSS0/LDT0 挂进 GDT、清 NT、ltr/lldt，再装时钟与 0x80 门。',
      why: "回看第 172 步。这里展开 sched_init 的细节，顶栏保留第 187 步执行 sti 后的现场。task[0] 是静态任务，调度器没有其他可运行任务时可以选择它。",
      cite: 'kernel/sched.c:62,65,385；include/linux/sched.h:115；System.map sched_init=0x761d task=0x1c160 user_stack=0x20e80 _end=0x22f50（facts.js symbols）；boot/head.s:19-24,216-219（段寄存器/cr3/cr0）；boot/bootsect.s:244-247（msg1 自带两个 CR LF）；kernel/blk_drv/hd.c:154-155（那行字幕真正的主人）',
      regs: { CS: 8, EIP: 0x66c8, DS: 16, ES: 16, FS: 16, GS: 16, SS: 16, ESP: 0x21e70, EFLAGS: 0x202, CR0: 0x80000003, CR3: 0 },
      phys: { upsert: L011.KERNEL_MEM },
      procs: L011.INITIAL_TASK,
      current: 0,
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', ''] }

    },

    // ---------- 189–197：sched_init() 剩余部分逐条 ----------
    {
      action: "检查调度器初始化的结构大小约束。",
      no: 189, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'kernel/sched.c', line: 387, endLine: 391 },
      what: 'sched_init 的局部量只有一个 desc_struct *p（每项 8 字节，用来挪 GDT 槽）和一句编译期自检 sizeof(struct sigaction)!=16 就 panic。',
      why: '本树里没有 set_base_addr/set_limit 那种"改现成描述符"的调用：head.s 写好的 GDT[0..3] 一律不动，GDT[4]/[5] 是用 _set_tssldt_desc 一次写满 8 字节。（set_base/set_limit 确实存在，但用在 copy_mem 给 LDT 改基址，见帧 222。）EIP 本帧不写，继承锚点的 sched_init=0x761d：这些语句都在 sched_init 函数体内部，System.map 只给到函数级符号，函数里第几条指令的地址要反汇编才准，这里不猜。',
      cite: 'kernel/sched.c:387-391；include/linux/head.h:4-9（desc_struct{a,b}=8 字节，GDT_NUL/CODE/DATA/TMP=0/1/2/3）；include/linux/sched.h:217-218',
      focus: 'mem'
    },
    {
      action: "定位 GDT 中任务 0 的描述符。",
      no: 190, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'kernel/sched.c', line: 392, endLine: 393 },
      what: 'set_tss_desc(gdt+FIRST_TSS_ENTRY,&init_task.task.tss) 与 set_ldt_desc(gdt+FIRST_LDT_ENTRY,&init_task.task.ldt)：FIRST_TSS_ENTRY=4、FIRST_LDT_ENTRY=5，即 GDT 下标 4 与 5，字节偏移 0x20 与 0x28。',
      why: 'sched.h:152 的注释把前 4 项列清了：0-nul、1-cs、2-ds、3-syscall（head.s:239 那项 .quad 0 就标着 TEMPORARY - don’t use），所以 TSS0/LDT0 只能排在第 5、6 个描述符。骨架帧说的"GDT 第 2/3 项"和 ltr $0x20 自相矛盾，以这里为准。',
      cite: 'kernel/sched.c:392-393；include/linux/sched.h:152-156；boot/head.s:236-239；include/linux/head.h:11-14',
      focus: 'mem'
    },
    {
      action: "展开 TSS 描述符的写入过程。",
      no: 191, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 52, endLine: 53 },
      what: '_set_tssldt_desc 第一条 movw $104,%1：GDT 里的界限写成 104 字节 —— TSS 头 26 个 long（back_link…trace_bitmap）正好 104 字节，i387 状态区从 104 开始，被挡在限长之外。',
      why: '这是段描述符少见地按"字节"给界限：因为 104 远小于 4096，只能用字节粒度（帧 193 会看到 G 位被清成 0）。CPU 做任务切换时也只搬这 104 字节。',
      cite: 'include/linux/sched.h:52-63；include/linux/sched.h:53-77（struct tss_struct 字段序）；include/asm/system.h:65-66',
      focus: 'mem'
    },
    {
      action: "把基址分别写入描述符的三个字段。",
      no: 192, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 54, endLine: 60 },
      what: '基址拆三段塞进描述符：movw %ax,%2（bit0-15）→ rorl $16 → movb %al,%3（bit16-23）→ movb %ah,%6（bit24-31）→ 再 rorl 还原 eax。addr 就是 &init_task.tss 或 &init_task.ldt。',
      why: '32 位基址被 8 字节描述符切成三段纯属历史包袱（Intel 当年为了和 286 的 6 字节描述符兼容）。init_task 是 static，System.map 里没有它的地址，所以这里只讲拆法、不写具体数。',
      cite: 'include/linux/sched.h:52-63；kernel/sched.c:57（static union task_union init_task）；System.map task=0x1c160（task[] 数组在 .data）',
      focus: 'mem'
    },
    {
      action: "设置描述符类型与访问属性。",
      no: 193, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 57, endLine: 58 },
      what: 'movb $type,%4 写的是描述符偏移 +5 那一字节（访问/type 字节）：TSS 用 0x89（present+DPL0+type9=386 可用 TSS），LDT 用 0x82（present+DPL0+type2=LDT）；紧跟的 movb $0x00,%5 清掉偏移 +6。',
      why: '偏移 +6 这一字节同时装"界限高 4 位"和 G/D-B/AVL 标志：写 0 等于 limit16-19=0、G=0（字节粒度，正好配 104 的限长）。DPL 也被钉死在 0 —— 所以 TSS/LDT 描述符只有内核能碰，ring3 拿不到。',
      cite: 'include/linux/sched.h:52-63；include/asm/system.h:65-66（0x89/0x82 就是从这儿传进去的实参）',
      focus: 'mem'
    },
    {
      action: "定位下一对任务描述符。",
      no: 194, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'kernel/sched.c', line: 394, endLine: 401 },
      what: 'p = gdt+2+FIRST_TSS_ENTRY 即 GDT[6]（偏移 0x30）；循环 i=1..NR_TASKS-1 一次跳两项把 126 个 TSS/LDT 槽全写成 0，同时 task[i]=NULL —— NR_TASKS=64，最多 63 个进程。',
      why: '槽号是算得出的：fork 时填的是 gdt+(nr<<1)+FIRST_TSS_ENTRY（fork.c:130），所以 task[1] 的 TSS 选择子 _TSS(1)=(1<<4)+0x20=0x30、LDT 选择子 _LDT(1)=0x38，正是这里清出来的 GDT[6]/GDT[7]。',
      cite: 'kernel/sched.c:394-401；include/linux/sched.h:4,155-158；kernel/fork.c:130-131',
      focus: 'mem'
    },
    {
      action: "清除嵌套任务标志，准备载入任务寄存器。",
      no: 195, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'kernel/sched.c', line: 403 },
      what: 'pushfl ; andl $0xffffbfff,(%esp) ; popfl —— 清掉 EFLAGS 的 bit14 = NT（嵌套任务标志），上一行源码注释原话就是 Clear NT。',
      why: '骨架帧说的"清 TF"不对：TF 是 bit9（0x200），~0xffffbfff = 0x4000 = NT。NT 必须是 0，否则紧接着 move_to_user_mode 的那次 iret 会被 CPU 当成"从嵌套任务返回"而去切回一个根本不存在的父任务。',
      cite: 'kernel/sched.c:402-403；include/asm/system.h:1-14；EFLAGS bit14=NT / bit9=TF 属 i386 手册事实（非本树代码）',
      focus: 'mem'
    },
    {
      no: 196, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 159, endLine: 160 },
      what: 'ltr(0) 展开成 movl $0x20,%eax + ltr %%ax；lldt(0) 是 movl $0x28,%eax + lldt %%ax —— 寄存器里最后留下的是 0x28。',
      why: '选择子算法 _TSS(n)=(n<<4)+(FIRST_TSS_ENTRY<<3)、_LDT(n)=(n<<4)+(FIRST_LDT_ENTRY<<3)，n=0 时正好等于 GDT 下标 4/5 的字节偏移。ltr 之后 TR=TSS0，ring3 陷入内核时 CPU 才有地方读 esp0/ss0；lldt 之后才有 LDT0，帧 202/207 里那对 0x0f/0x17 选择子（bit2=TI=1，查的是 LDT 表）才认得出来。',
      cite: 'include/linux/sched.h:155-160；kernel/sched.c:404-405',
      focus: 'mem'
    },
    {
      action: "查看 switch_to 如何通过 TSS 切换任务。",
      no: 197, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 173, endLine: 186 },
      what: 'switch_to(n) 的真身：cmp current 相等就 je 1f 什么都不做，否则 movw 把 _TSS(n) 写进 __tmp.b、xchg 换掉 current，最后 ljmp *（内存里的 6 字节指针）到那个 TSS 门 —— 这是货真价实的硬件任务切换。',
      why: "switch_to 使用远跳执行硬件任务切换。处理器保存原任务状态，从目标 TSS 恢复寄存器。这里不依赖嵌套任务返回。",
      cite: 'include/linux/sched.h:173-186；kernel/sched.c:141；kernel/system_call.s:96-128（ret_from_sys_call 到 iret）',
      focus: 'mem'
    },

    // ---------- 198–203：task[0]=init_task 的关键字段（INIT_TASK 宏）----------
    {
      action: "查看初始任务的状态、时间片与优先级。",
      no: 198, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 116, endLine: 117 },
      what: 'INIT_TASK 头三项 { 0,15,15 } = state=TASK_RUNNING(0)、counter=15、priority=15；TASK_* 常量依次是 0/1/2/3/4（RUNNING、INTERRUPTIBLE、UNINTERRUPTIBLE、ZOMBIE、STOPPED）。',
      why: 'counter 是"这个时间片还剩几个 tick"，HZ=100 → 15 tick ≈ 150ms；do_timer 每次给 current->counter 减 1，减到 0 才调 schedule()。schedule() 在 RUNNING 的任务里挑 counter 最大的（只扫 task[63..1]，task[0] 那份 15 只决定它多久让位一次，从不参加比较 —— 见帧 226），全 0 时统一重算 counter=(counter>>1)+priority，所以 priority 就是"下一轮的起跑配额"。EIP 本帧不写也不改：INIT_TASK 是编译期把常量摊进 .data/.bss 的静态初始化，不是一段正在执行的代码；CPU 此刻仍在 sched_init（继承 0x761d），本帧只是把那张表摊开看。198–203 六帧同此。',
      cite: 'include/linux/sched.h:5,19-23,116；kernel/sched.c:332-335,124-139',
      focus: 'vmem'
    },
    {
      action: "核对任务号、会话和终端字段的初值。",
      no: 199, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 119, endLine: 124 },
      what: 'pid etc.. 一行：0,-1,0,0,0 → pid=0、father=-1、pgrp/session/leader=0；再接 alarm/utime…全 0、used_math=0、tty=-1、umask=0022、pwd/root/executable=NULL、filp[]={NULL}。',
      why: 'father=-1 是"没有父亲"的哨兵值：tell_father() 找不到父亲时会 printk "BAD BAD - no father found" 并把自己 release 掉（exit.c:87-99）—— 所以 task[0] 绝对不许 exit，它只能一直 idle。',
      cite: 'include/linux/sched.h:119-124；kernel/exit.c:85-99',
      focus: 'vmem'
    },
    {
      action: "检查初始任务的内核栈顶与页目录。",
      no: 200, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 130, endLine: 131 },
      what: 'INIT_TASK 的 tss 前 8 个 long：{0, PAGE_SIZE+(long)&init_task, 0x10, 0,0,0,0, (long)&pg_dir} → back_link=0、esp0=init_task 那一页的页尾 = 0x1b140+0x1000 = 0x1C140（System.map: 0001b140 d init_task）、ss0=0x10、esp1/ss1/esp2/ss2=0、cr3=&pg_dir。',
      why: 'cr3 写的是 0 号页目录：0.11 全内核只有这一张页目录，切任务时压根不换 cr3（invalidate() 干脆把 cr3 强制写回 0），所以谁都能直接读写别人的物理页 —— "进程隔离"在 0.11 里只到段界限为止。',
      cite: 'include/linux/sched.h:130；boot/head.s:216,218；mm/memory.c:39（invalidate 把 cr3 写回 0）、:43（LOW_MEM=0x100000）；System.map pg_dir=0x0 init_task=0x1b140（0x1b140+4096=0x1c140）',
      focus: 'vmem'
    },
    {
      action: "定位早期使用的 user_stack。",
      no: 201, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'kernel/sched.c', line: 67, endLine: 72 },
      what: 'long user_stack[PAGE_SIZE>>2] 是那 4KB 初始栈，stack_start={&user_stack[1024],0x10} 早在 head.s 就被 lss 装过：SS=0x10、ESP=&user_stack[1024]=0x21E80（user_stack=0x20e80）。',
      why: '反直觉：main() 一直跑在 user_stack 这 4KB 上 —— 同一个数组先被 head.s 当内核栈（SS:ESP=0x10:0x21E80），move_to_user_mode 之后又原封不动变成 task[0] 的用户栈（SS 换 0x17、esp 不变，见帧 205）。而从 ring3 真的陷回内核时用的又是另一页：tss.esp0=&init_task+4096（帧 200）。fork 之后子进程的内核栈在自己那页 task_struct 里（帧 216），可父子"用户态"用的仍是同一张物理 user_stack —— 这就是帧 224 那句 main 不许再碰栈的由来。',
      cite: 'kernel/sched.c:57,65-72；boot/head.s:24；System.map user_stack=0x20e80；init/main.c:11-21',
      focus: 'vmem'
    },
    {
      action: "查看初始 TSS 中的段选择子。",
      no: 202, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 132, endLine: 133 },
      what: 'tss 的段字段：esi/edi=0，es/cs/ss/ds/fs/gs 六个全写 0x17，ldt=_LDT(0)=0x28，trace_bitmap=0x80000000（只留最高位，表示不跟踪任何段）。',
      why: '0x17 = LDT0 第 2 项（数据段、RPL3）。INIT_TASK 连 tss.cs 都写成 0x17，看着别扭但无害：task[0] 的 TSS 从没被当作"入口"用过 —— CPU 只在切走时往里写、切回来时按写进去的值恢复，写进去的永远是真实现场。真正的 ring3 cs 来自帧 207 那个 0x0f。',
      cite: 'include/linux/sched.h:125-133,158；include/asm/system.h:6',
      focus: 'vmem'
    },
    {
      action: "查看初始任务 LDT 的代码段与数据段。",
      no: 203, phase: 'sched', tag: 'verified',
      review: true,
      src: { file: 'include/linux/sched.h', line: 125, endLine: 129 },
      what: 'init_task.ldt 三项：{0,0} 空槽、代码 {0x9f,0xc0fa00}、数据 {0x9f,0xc0f200}。按描述符位段拆开：base=0、limit 字段=0x9f 且 G=1 → (0x9f+1)*4096=640KB、DPL=3、type 0xA=代码/0x2=数据。',
      why: '这就是 sched.h:113 注释里的 Base=0, limit=0x9ffff：task[0] 的"用户态地址空间"就是恒等映射的低 640KB 内核本体，它没有任何私有内存 —— 这也是为什么 main() 一 fork 就必须小心栈。',
      cite: 'include/linux/sched.h:111-113,125-129；include/linux/sched.h:235-249（get_base 的位段拆法）；boot/head.s:236-238',
      focus: 'vmem'
    },

    // ---------- 204–209：sti() 之后、move_to_user_mode 伪造 iret 帧（一帧一个值）----------
    {
      no: 204, phase: 'sched', tag: 'inferred',
      src: { file: 'init/main.c', line: 137, expect: 'move_to_user_mode();' },
      what: "回到主线。第 187 步的 sti 已打开中断，接下来执行 move_to_user_mode()。",
      why: "IF 保持为 1。现在调度器、缓冲区、硬盘和软盘驱动都已初始化。",
      cite: 'init/main.c:136-137；include/asm/system.h:16（sti）；kernel/sched.c:406-411,332-335；System.map main=0x66c8；EFLAGS bit1 恒 1 属 i386 手册事实',
      focus: 'mem'
    },
    {
      action: "保存原 ESP，构造将要交给用户态的栈。",
      no: 205, phase: 'sched', tag: 'verified',
      src: { file: 'include/asm/system.h', line: 2, endLine: 4 },
      what: 'move_to_user_mode 往栈上摆的第 1、2 个值：movl %esp,%eax 先抄下当前 esp，pushl $0x17 是将生效的 SS，pushl %eax 是将生效的 ESP —— 两个值都还落在 user_stack 那一页里。',
      why: '反直觉：栈指针不是"往上抬"到别处，而是把压栈之前的旧 esp 原样交给 ring3。后面 5 次弹出会让 esp 精确回到抄下来的那个值，那 20 字节的伪造帧就地作废、不留痕迹。',
      cite: 'include/asm/system.h:1-14；kernel/sched.c:67-72（那一页就是 user_stack）',
      focus: 'mem'
    },
    {
      no: 206, phase: 'sched', tag: 'inferred',
      src: { file: 'include/asm/system.h', line: 5 },
      what: '第 3 个值：pushfl —— 把此刻（IF=1、NT=0）的 EFLAGS 原封不动搬去当 ring3 的 flags 映像。',
      why: '0.11 进用户态不新造 flags，只是"内核现在的样子交给用户态"，所以中断在用户态一开始就是开着的。精确位值取决于压栈瞬间的状态，这里只按已知的 IF=1/NT=0/bit1=1 记账，故标 inferred。',
      cite: 'include/asm/system.h:5；kernel/sched.c:403；init/main.c:136',
      focus: 'mem'
    },
    {
      action: "压入未来的用户 CS=0x0F，当前 CS 仍是 0x08。",
      no: 207, phase: 'sched', tag: 'verified',
      src: { file: 'include/asm/system.h', line: 6 },
      what: '第 4 个值：pushl $0x0f = 将生效的 CS。0x0f 拆开是 index=1、TI=1（bit2）、RPL=3 → 刚用 lldt 装好的 LDT0 的第 1 项，也就是帧 203 里那个 base 0/640KB 的代码段。',
      why: "此时只是把未来的用户 CS 压栈。当前仍在内核中执行，CS 要等 iret 才切换。",
      cite: 'include/asm/system.h:6；include/linux/sched.h:125-128,152-156；boot/head.s:237；kernel/fork.c:44',
      focus: 'mem'
    },
    {
      action: "压入 iret 将要返回的指令地址。",
      no: 208, phase: 'sched', tag: 'verified',
      src: { file: 'include/asm/system.h', line: 7 },
      what: '第 5 个值：pushl $1f —— 将生效的 EIP 就是宏里紧挨 iret 之后那个 1: 标号；因为这个宏是 inline 展开进 main() 的，1: 就在 main 自己的代码里。',
      why: '所以"进用户态"并没有跳到什么入口函数，eip 指向的就是 iret 的下一条指令：整条 iret 的作用只是降 CPL 加换 SS，执行顺序完全没变。具体地址取决于 gcc 排布，System.map 里也没有这个局部标号（`1:` 这种数字标号不进符号表），故不写数 —— EIP 继承帧 204 起的 main=0x66c8：这个宏是 inline 展开进 main() 的，所以那个 1: 就在 main 的代码里，函数级地址是查得到的，指令级地址查不到。',
      cite: 'include/asm/system.h:7-13；init/main.c:137',
      focus: 'mem'
    },
    {
      action: "执行 iret 进入用户态，重载数据段。",
      no: 209, phase: 'sched', tag: 'verified',
      src: { file: 'include/asm/system.h', line: 8, endLine: 13 },
      what: 'iret 一次弹出 eip/cs/eflags，因 CPL 变化再多弹 esp/ss → CS=0x0f、SS=0x17、ESP=抄下来的旧值、CPL 0→3；接着执行 movl $0x17,%eax 和四条 movw，把 DS/ES/FS/GS 全换成 0x17。',
      why: "iret 装入用户 CS 和 SS，随后用 0x17 重载数据段。此后 task[0] 从用户态发起第一次 fork。",
      cite: 'include/asm/system.h:1-14；kernel/sched.c:393,405（LDT0 已装载）；init/main.c:137',
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: null },
      focus: 'mem'
    },

    // 210–223 fork, 224–226 parent pause and scheduler, 227 child
    {
      no: 210, phase: 'sched', tag: 'verified',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'init/main.c', line: 138 },
      what: "第一次 fork。task[0] 通过 int 0x80 进入 sys_fork，系统调用号为 2。",
      why: "main.c 先判断 if (!fork())，父进程返回之后才进入 pause 循环。这里展示父进程先返回的一种时序。",
      cite: 'init/main.c:11-23,138；kernel/system_call.s:81-94；include/unistd.h:62（__NR_fork=2）；System.map sys_fork=0x7862 sys_call_table=0x1b020',
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EAX: 2, EIP: 0x7862 },
      focus: 'vmem'
    },
    {
      action: "选择空闲槽并分配 PID，本次两者都是 1。",
      no: 211, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 136, endLine: 147 },
      what: 'sys_fork 先 call find_empty_process：last_pid 先 ++ 到 1（再逐个比对 task[i]->pid 防重号），然后从 i=1 起找第一个空槽返回 nr=1；失败（js）就直接 ret，eax 里带着 -EAGAIN。',
      why: '0.11 的 pid 与 task 槽号是两套编号：last_pid 全局递增、槽位找空，所以 pid=1 和 nr=1 只是第一次 fork 时的巧合，往后就对不上了（execve 之后 pid 继续涨、槽号只到 63）。',
      cite: 'kernel/fork.c:136-147（find_empty_process 本体，:136 就是函数头，非 static）、:22（last_pid 的定义）；kernel/system_call.s:208-219（sys_fork：5 次 push + call copy_process + addl $20,%esp + 1: ret）；System.map find_empty_process=0x8353 sys_fork=0x7862',
      regs: { EIP: 0x00008353 },
      focus: 'vmem'
    },
    {
      no: 212, phase: 'sched', tag: 'inferred',
      src: { file: 'kernel/fork.c', line: 78, endLine: 80 },
      what: "get_free_page 从高端向下寻找空闲页，给 task[1] 分配一个 4 KB 页框。",
      why: "假设 16 MB 顶部尚未分配，本例取 0xFFF000，页顶为 esp0。页号仅示意，未模拟后台分配。",
      cite: "kernel/fork.c:78,94，mm/memory.c:63–83",
      regs: { EIP: 0x0000986B },
      phys: { upsert: [L011.freePages(1)] },
      focus: 'vmem'
    },
    {
      no: 213, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 81 },
      what: 'task[nr] = p —— 任务数组第 1 槽从 sched_init 清好的 NULL 变成新 task_struct 指针。',
      why: '槽位一旦登记就不能撤：后面 copy_mem 失败时会 task[nr]=NULL + free_page(p)（fork.c:116-120）回滚。GDT 里那对 0x30/0x38 空槽此时还全是 0，要到帧 222 才填。虚存面板这里给出的 stack 与 task[0] 一模一样 —— 子进程此刻的用户栈就是父进程那一页（它自己的内核栈要等帧 216 的 esp0）。',
      cite: 'kernel/fork.c:81,116-120；kernel/sched.c:395-401；System.map user_stack=0x20e80 copy_process=0x8099',
      regs: { EIP: 0x00008099 },
      procs: { upsert: [{ pid: 1, name: 'init', state: 'UNR',
        vm: { text: { start: 0x00000, size: 0x1EAC4 }, data: { start: 0x1EAC4, size: 0x22F50 - 0x1EAC4 },
              bss: { start: 0x22F50, size: 0 }, heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } },
        pages: [] }] },
      current: 0,
      focus: 'vmem'
    },
    {
      action: "复制父任务的 task_struct，保留独立内核栈。",
      no: 214, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 82 },
      what: '*p = *current; —— 整个 struct task_struct 一次赋值，拷的是"当前任务"task[0]（也就是 init_task 本体），源码注释紧跟着 NOTE! this doesn’t copy the supervisor stack。',
      why: '骨架帧写的 memcpy(p,next,&init_task) 在本树里不存在（next 也不是它的参数）：语义差别很实在 —— 子进程继承的是父进程此刻的 pwd/root/filp/ldt/tss，而不是 INIT_TASK 那份编译期初值。内核栈当然不在结构体里，所以"supervisor stack"要另起一页（帧 216）。',
      cite: 'kernel/fork.c:82；include/linux/sched.h:80-109,115',
      focus: 'vmem'
    },
    {
      action: "将子任务暂设为不可运行，填写 PID 和父进程号。",
      no: 215, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 83, endLine: 92 },
      what: 'p->state=TASK_UNINTERRUPTIBLE(2)、p->pid=last_pid(1)、p->father=current->pid(0)、p->counter=p->priority(15)、signal/alarm/leader/utime/stime/cutime/cstime 清零、p->start_time=jiffies。',
      why: '先把自己锁成"不可中断睡眠"是一道门闸：这张表还没填完、页表还没拷，绝不能让 schedule() 看见它。直到 copy_mem 成功、GDT 两槽填好之后，才在 fork.c:132 最后一步改成 TASK_RUNNING（源码注释 do this last, just in case）。',
      cite: 'kernel/fork.c:83-92,132；include/linux/sched.h:20-21',
      procs: { upsert: [{ pid: 1, name: 'init', state: 'UNR' }] },
      focus: 'vmem'
    },
    {
      no: 216, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 93, endLine: 95 },
      what: "填写子进程 TSS。esp0 指向 task_struct 所在页的页顶，ss0=0x10。",
      why: "从用户态进入内核态时使用该内核栈。首次运行的用户寄存器由其余 TSS 字段恢复。",
      cite: 'kernel/fork.c:93-95；kernel/sched.c:24-34,57；include/linux/sched.h:130',
      focus: 'vmem'
    },
    {
      action: "为子进程保存用户寄存器，并把 EAX 设为 0。",
      no: 217, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 96, endLine: 105 },
      what: 'tss 的寄存器现场全来自 sys_fork 传进来的那 17 个参数：eip=父进程 int 0x80 的下一条、eflags/ecx/edx/ebx/esp/ebp/esi/edi 照抄、p->tss.eax = 0、cs=0x0f、ss=0x17。',
      why: '本树里 tss.eax 就是写死的 0（fork.c:98），不是别的版本里"=2、让子进程从 restore_all 走那条特殊 ret"的写法：父子都是正常返回，区分返回值靠的就是各自 TSS 里的 eax —— 父进程从 sys_fork 尾部那条 1: ret 拿到 eax=last_pid，子进程将来从 TSS 恢复时拿到 0。',
      cite: 'kernel/fork.c:69-72,96-105；kernel/system_call.s:208-219；include/asm/system.h:6（cs 的来历）',
      focus: 'vmem'
    },
    {
      action: "填写段选择子和新任务的 LDT 选择子。",
      no: 218, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 106, endLine: 113 },
      what: '六个段寄存器一律 & 0xffff（tss_struct 里它们是 long，注释明写 16 high bits zero），再 p->tss.ldt=_LDT(1)、p->tss.trace_bitmap=0x80000000；若上一个用过协处理器还要多存一份 i387 状态。',
      why: '选择子在这里算得出来：_TSS(1)=(1<<4)+(4<<3)=0x30、_LDT(1)=(1<<4)+(5<<3)=0x38，正好是帧 194 清出来的 GDT[6]/GDT[7]。注意"子进程 es 被置 0 迫使重载段寄存器"那条在本树没有 —— 这里只做 16 位截断，重载发生在硬件任务切换时由 CPU 自己完成。',
      cite: 'kernel/fork.c:106-115；include/linux/sched.h:54-78,155-158；kernel/sched.c:394-401',
      focus: 'vmem'
    },
    {
      action: "读取父任务段限长，为子任务设置新的段基址。",
      no: 219, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 44, endLine: 55 },
      what: 'copy_mem(1,p)：先量段（code_limit=get_limit(0x0f)、data_limit=get_limit(0x17)，两条选择子分别就是帧 207/209 那个 cs 和 ds，父进程这里都是 640KB），再 new_code_base = new_data_base = 1*0x4000000 = 64MB 写进 p->start_code 并用 set_base 改掉 p->ldt[1]/[2] 的基址。',
      why: '父子在同一张页目录里错开 64MB 一格：task[0] 的 LDT 基址仍是 0，低 640KB 归父进程；task[1] 的段从 0x4000000 起算，靠的却是同一批物理页 —— 段机制负责给"独立地址空间"记账，分页机制负责让它们重叠。顺带两条 panic：代码段与数据段基址不同就 "We don’t support separate I&D"，data_limit 小于 code_limit 就 "Bad data_limit"。',
      cite: 'kernel/fork.c:39-62；include/linux/sched.h:190-201,217；include/linux/sched.h:251-254（get_limit 的 lsll+incl）；include/linux/head.h:16-19（LDT_NUL/CODE/DATA）；System.map copy_mem=0x7fa1（src 挂在它的函数体 :44-55 上，EIP 就记它）',
      regs: { EIP: 0x00007FA1 },
      focus: 'vmem'
    },
    {
      no: 220, phase: 'sched', tag: 'inferred',
      src: { file: 'kernel/fork.c', line: 56 },
      what: "copy_page_tables 为 task[1] 分配页表页，复制低 640 KB 的 160 个页表项。",
      why: "from=0 时只复制 0xA0 项。共享页目录中，槽 1 的线性地址从 0x04000000 起。",
      cite: 'kernel/fork.c:45,56；include/linux/sched.h:29；mm/memory.c:150-188（158-161 对齐检查与 from_dir/to_dir、169 get_free_page、171 *to_dir|=7、172 nr=0xA0、177 this_page&=~2、178 写子页表）；mm/memory.c:39；System.map copy_page_tables=0x9a61 get_free_page=0x986b',
      regs: { EIP: 0x00009A61 },
      phys: { upsert: [L011.freePages(2)] },
      focus: 'vmem'
    },
    {
      action: "复制低端内存映射，检查父子页表项的写保护差别。",
      no: 221, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 116 },
      what: '关键分叉在 mm/memory.c:179 那个 if (this_page > LOW_MEM)：640KB 全在 1MB 以下，所以这一轮 mem_map[] 一次没 ++（:183）、父页表项也没被回写成只读（:180）—— 父子共用同一批"仍然可写"的页。',
      why: '这才是 main.c:13-15 那句 NO COPY ON WRITE (!!!) 的真实代价：task[0] 那 160 页引用计数一步未加、写保护也没做，于是 fork 之后 main() 若再压栈，就会和子进程那份一模一样的栈互相踩 —— 所以 main() 此后只准用 pause/fork 这种不留栈帧的 inline 调用，连普通函数调用都算违规。',
      cite: 'kernel/fork.c:116；mm/memory.c:177-184,43（LOW_MEM=0x100000）；init/main.c:11-21',
      procs: { upsert: [{ pid: 1, name: 'init', state: 'UNR',
        pages: [{ l: 0, pte: 0x00000005, pa: 0x00000, perm: 'r-x' },
                { l: 0x21, pte: 0x00021005, pa: 0x21000, perm: 'r-x' }] },
        { pid: 0, name: 'init_task', state: 'RUN',
        pages: [{ l: 0, pte: 0x00000007, pa: 0x00000, perm: 'rw-' },
                { l: 0x21, pte: 0x00021007, pa: 0x21000, perm: 'rw-' }] }] },
      focus: 'vmem'
    },
    {
      action: "安装 TSS、LDT 描述符，最后把子进程设为可运行。",
      no: 222, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 130, endLine: 133 },
      what: 'if (current->pwd/root/executable) 逐个 i_count++（本树 task[0] 三个都是 NULL，跳过）→ set_tss_desc(gdt+(1<<1)+FIRST_TSS_ENTRY,&p->tss) 与 set_ldt_desc(同+FIRST_LDT_ENTRY,&p->ldt) 填上 GDT[6]/[7] → 最后一步 p->state=TASK_RUNNING → return last_pid。',
      why: '顺序即正确性：必须"先能被描述符找到、再被 schedule 看见"。这就是为什么 state 的赋值是整个函数最后一行（源码注释 do this last, just in case）。',
      cite: 'kernel/fork.c:121-133；include/linux/sched.h:21（TASK_RUNNING=0）；System.map copy_process=0x8099',
      regs: { EIP: 0x00008099 },
      procs: { upsert: [{ pid: 1, name: 'init', state: 'RUN' }] },
      focus: 'vmem'
    },
    {
      no: 223, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 133, expect: 'return last_pid;' },
      what: "父进程 task[0] 从 fork 返回，EAX=1，跳过 init()。",
      why: "子进程任务已就绪。它的 TSS 保存了 EAX=0，实际何时切换由调度决定。",
      cite: 'kernel/sched.c:124-141,332-335；kernel/fork.c:133；include/linux/sched.h:173-186；System.map schedule=0x6a5f copy_process=0x8099',
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 1 },
      focus: 'vmem'
    },
    {
      no: 224, phase: 'sched', tag: 'verified',
      regs: { EAX: 29 },
      src: { file: 'init/main.c', line: 148 },
      what: "父进程进入 for (;;) pause() 循环。",
      why: "task[0] 通过系统调用让调度器检查是否有其他任务可运行。",
      cite: 'init/main.c:23-24,148；include/asm/system.h:39-40；kernel/sched.c:411,392；include/unistd.h:89（__NR_pause=29）、include/linux/sys.h:74-79；kernel/system_call.s:94',
      focus: 'vmem'
    },
    {
      action: "sys_pause 把当前任务置为可中断睡眠并调用 schedule。",
      no: 225, phase: 'sched', tag: 'verified',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'kernel/sched.c', line: 146, endLine: 148 },
      what: 'sys_pause()：current->state = TASK_INTERRUPTIBLE（1），然后 schedule()，返回 0 —— task[0] 在这一刻"睡下"了。顶栏从这一帧起切回内核：pause() 那句 int 0x80 让 CPU 按 TR=TSS0 换到内核栈、CS=0x08、SS=0x10，system_call.s:89-93 再把 DS/ES 改成 0x10、FS 改成 0x17（GS 没人动，留 ring3 那份 0x17）—— 与阶段 8 帧 229 那次陷入同一套写法。ESP 不写：内核栈顶是 tss.esp0=&init_task+4096，而 init_task 是 static 联合、System.map 里没有它。',
      why: '普通任务这么睡就得有信号才醒；task[0] 是唯一的例外，main.c:141-147 的注释原话就是"For task0 pause() just means we go check if some other task can run"。',
      cite: 'kernel/sched.c:144-149；init/main.c:141-148；include/linux/sched.h:20；System.map sys_pause=0x6b60',
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0x6b60, EAX: 29 },
      procs: { upsert: [{ pid: 0, name: 'init_task', state: 'INT' }] },
      focus: 'vmem'
    },
    {
      no: 226, phase: 'sched', tag: 'inferred',
      src: { file: 'kernel/sched.c', line: 124, endLine: 141 },
      what: "schedule() 扫描 task[63] 到 task[1]。本例中 task[1] 已就绪，选择它继续。",
      why: "仅当其他任务均不能运行时才回退到 task[0]。这是条件分支，不代表刚创建的 task[1] 不可运行。",
      cite: 'kernel/sched.c:96-102,111-120,124-141；include/linux/sched.h:7-8,173-186；System.map schedule=0x6a5f',
      regs: { EIP: 0x00006A5F },
      focus: 'vmem'
    },
    {
      no: 227, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 179, endLine: 186 },
      what: "switch_to(1) 通过远跳装入子任务 TSS。task[1] 从 fork 的用户态返回点继续，EAX=0，随后进入 init()。",
      why: "硬件任务切换从子进程 TSS 直接恢复用户现场，EAX 为 0。只有子进程进入 init()，父进程继续自己的 pause 循环。",
      cite: 'include/linux/sched.h:173-186；kernel/fork.c:96-105；kernel/system_call.s:96-128；init/main.c:138-139；System.map init=0x64ec main=0x66c8 schedule=0x6a5f',
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 0 },
      procs: { upsert: [{ pid: 1, name: 'init', state: 'RUN' }] },
      current: 1,
      focus: 'vmem'
    }
  );
})();
