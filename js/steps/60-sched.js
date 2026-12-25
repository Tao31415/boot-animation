// 阶段 7：sched_init / move_to_user_mode / fork —— 从 task[0] 到第一个用户态进程。
// 步号 188–227（共 40 帧），phase 一律 'sched'，只有帧 188 是锚点全量帧。
// 行号全部取自 HIT-OSLab 的 linux-0.11 树：kernel/sched.c(412)、kernel/fork.c(148)、
// include/linux/sched.h(256)、include/asm/system.h(67)、init/main.c(209)。
//
// 四条相对骨架帧的更正（都以本树源码为准，逐条写在对应帧的 why 里）：
//   1) TSS0/LDT0 落在 GDT 下标 4/5（选择子 0x20/0x28），不是"GDT 第 2/3 项" —— sched.h:152-156 + head.s:236-239。
//   2) sched.c:403 的 andl $0xffffbfff 清的是 EFLAGS.NT（bit14），不是 TF（bit9）—— 上一行注释原话 Clear NT。
//   3) 0.11 的 switch_to 用的正是硬件任务切换（sched.h:179 的 ljmp 到 TSS 门），不是"手工换 esp"（那是后来的内核）。
//   4) copy_process 里是 *p = *current（fork.c:82），没有 memcpy(p,next,&init_task)、没有 nr++、没有 p_ptr；
//      p->tss.eax 写死 0（fork.c:98），没有"=2 走 restore_all"那条；段寄存器一律 &0xffff，没有"es 置 0 迫使重载"。
//
// 页框占用一律只改写 free-pages（start 抬高、size 缩小），不新增区域名；底图基线已按
// phases.js 改成 0x400000–0x1000000（旧的 0x403000 是从"mem_map 有 12288 项"那个错里长出来的），
// 所以本阶段的抬页序列是 0x400000 → 0x401000 → 0x402000。
// get_free_page 的真实发放方向与本面板约定不同（它是 std;repne scasb 从高端往下扫，
// mm/memory.c:63-83），凡落到具体页号处都标 inferred（见帧 215/223 的 why）。
//
// kernel/system_call.s 没有登记进 sources.js（也不在允许新增的白名单里），所以涉及它的帧（197/210/213/214/220/227）
// 一律把 src.file 落在 init/main.c、kernel/sched.c、kernel/fork.c、include/linux/sched.h 或 include/asm/system.h 上，
// 只在 cite 文本里给 system_call.s 的行号（94 是 call sys_call_table(,%eax,4)、208-219 是 sys_fork、128 是那条 iret）。
//
// 【EIP 的口径，与阶段 6 帧头那条一致】旧版从帧 188 的 sched_init=0x761d 之后一路没再写 EIP，
// 于是 204 之后的 move_to_user_mode/pause/fork/copy_process 全顶着一个 sched_init 的地址 —— 已修正。
// 规则：本帧的看点是"进了某个函数"就记 System.map 里那个函数的地址，函数体内的帧继承它；
// ring3↔ring0 换栈时一并改写 CS/SS（DS/ES=0x10、FS=0x17 由 system_call.s:89-93 干的，见阶段 8 帧 229）。
// 实测地址：sched_init=0x761d main=0x66c8 sys_pause=0x6b60 schedule=0x6a5f sys_fork=0x7862
// find_empty_process=0x8353 copy_process=0x8099 copy_mem=0x7fa1 copy_page_tables=0x9a61
// get_free_page=0x986b free_page=0x98a0 init=0x64ec。
// 查不到符号的一律**继承不写**，并在该帧 why 里点名：sched_init 函数体内 189–196 各帧（含
// _set_tssldt_desc / ltr / lldt 这些 inline 宏）、197 的 switch_to 宏（本帧根本没执行它）、
// 198–203 的 INIT_TASK（编译期数据，不是代码）、208 的 1: 局部标号（不在符号表里）。
// ESP 在 211–226 这几帧一律不写：从 ring3 陷入时 CPU 换的内核栈顶是 tss.esp0 = &init_task + 4096
// = 0x1b140 + 0x1000 = 0x1C140（init_task 在 System.map 里查得到：0001b140 d init_task），
// int 0x80 硬件压 5 项 20B、system_call.s:83-88 再压 6 项 24B、call 再压 4B ⇒ 进 sys_pause/sys_fork
// 那一刻 ESP=0x1C110 —— 这一段是能算的。但帧表要显示的是"函数体里那一行"的深度，还要再减 gcc
// prologue（push %ebp / mov %ebp,%esp / 若干 sub），而 gcc 1.40 给每个函数编出多少局部槽本树无从实测，
// 所以宁可整段不写，也不写一个看着真其实是编的数。

(function () {
  'use strict';
  var S = window.L011.STEPS;

  S.push(
    {
      no: 188, phase: 'sched', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/sched.c', line: 385 },
      what: 'sched_init()：task[0] 不需要被创建 —— 它就是躺在 .data/.bss 里由 INIT_TASK 宏静态展开的 init_task，current 与 task[0] 都指着它；sched_init 只是把 TSS0/LDT0 挂进 GDT、清 NT、ltr/lldt，再装时钟与 0x80 门。',
      why: '反直觉：schedule() 从不"切到"task[0]（挑选循环只扫 task[63..1]，它靠 next 的初值 0 兜底），switch_to 里 cmp current 相等就直接返回。task[0] 从开机那一刻就在跑，它唯一的活儿是 fork 出第一个真正跑用户代码的进程。屏幕这一栏要单出来说一句：本锚点的 vga.lines 是 ["Loading system ...", "", ""] —— L0 是 bootsect 帧 62 那句、L1 是它自带两个 CR LF 里的第一个、光标落在 L2 行首，与阶段 6 帧 146 锚点和阶段 8 帧 228 锚点逐字相同。旧版这里写的是 ["Loading system ...", "Partition table ok."]，那行 "Partition table ok." 是帧 185 提前上屏的产物，而实测屏幕早把它归给 sys_setup（阶段 8 帧 229）：hd_init 一个字节都不打印。',
      cite: 'kernel/sched.c:62,65,385；include/linux/sched.h:115；System.map sched_init=0x761d task=0x1c160 user_stack=0x20e80 _end=0x22f50（facts.js symbols）；boot/head.s:19-24,216-219（段寄存器/cr3/cr0）；boot/bootsect.s:244-247（msg1 自带两个 CR LF）；kernel/blk_drv/hd.c:154-155（那行字幕真正的主人）',
      regs: { CS: 0x00000008, EIP: 0x0000761D, DS: 0x00000010, ES: 0x00000010, FS: 0x00000010, GS: 0x00000010,
              SS: 0x00000010, ESP: 0x00021E70, EFLAGS: 0x00000002, CR0: 0x80000003, CR3: 0x00000000 },
      phys: { upsert: L011.KERNEL_MEM },
      procs: { upsert: [{ pid: 0, name: 'init_task', state: 'RUN',
        vm: { text: { start: 0x00000, size: 0x1EAC4 }, data: { start: 0x1EAC4, size: 0x22F50 - 0x1EAC4 },
              bss: { start: 0x22F50, size: 0 }, heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } },
        pages: [{ l: 0, pte: 0x00000007, pa: 0x00000, perm: 'rw-' },
                { l: 0x21, pte: 0x00021007, pa: 0x21000, perm: 'rw-' }] }] },
      current: 0,
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', ''] }
      // ESP 沿用刚 ret 进 main() 时的值（head.s 五次 pushl 后 ret 弹 4 字节：0x21e80-20+8）：
      // main() 自己的栈帧大小取决于 gcc 版本，静态算不出更准的数，宁可留这个已知偏高的值也不编。
      // EAX..EDI/EBP 在此处无法静态推得，故意不写（顶栏显示为"—"）；EFLAGS 只保证 bit1 恒 1 与 IF=0
      // （setup.s:138 的 cli 之后、main.c:136 的 sti 之前），其余位不作假。
      // CR0=0x80000003（PG|PE|MP）与 head 阶段末帧一致：MP 是 head.s:48-49 置的，本机有 x87 时
      // check_x87 走 je 那一支不改 CR0（若判成"没协处理器"，:61-63 的 xorl $6 会把它变成 0x80000005）。
    },

    // ---------- 189–197：sched_init() 剩余部分逐条 ----------
    {
      no: 189, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 387, endLine: 391 },
      what: 'sched_init 的局部量只有一个 desc_struct *p（每项 8 字节，用来挪 GDT 槽）和一句编译期自检 sizeof(struct sigaction)!=16 就 panic。',
      why: '本树里没有 set_base_addr/set_limit 那种"改现成描述符"的调用：head.s 写好的 GDT[0..3] 一律不动，GDT[4]/[5] 是用 _set_tssldt_desc 一次写满 8 字节。（set_base/set_limit 确实存在，但用在 copy_mem 给 LDT 改基址，见帧 222。）EIP 本帧不写，继承锚点的 sched_init=0x761d：这些语句都在 sched_init 函数体内部，System.map 只给到函数级符号，函数里第几条指令的地址要反汇编才准，这里不猜。',
      cite: 'kernel/sched.c:387-391；include/linux/head.h:4-9（desc_struct{a,b}=8 字节，GDT_NUL/CODE/DATA/TMP=0/1/2/3）；include/linux/sched.h:217-218',
      focus: 'mem'
    },
    {
      no: 190, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 392, endLine: 393 },
      what: 'set_tss_desc(gdt+FIRST_TSS_ENTRY,&init_task.task.tss) 与 set_ldt_desc(gdt+FIRST_LDT_ENTRY,&init_task.task.ldt)：FIRST_TSS_ENTRY=4、FIRST_LDT_ENTRY=5，即 GDT 下标 4 与 5，字节偏移 0x20 与 0x28。',
      why: 'sched.h:152 的注释把前 4 项列清了：0-nul、1-cs、2-ds、3-syscall（head.s:239 那项 .quad 0 就标着 TEMPORARY - don’t use），所以 TSS0/LDT0 只能排在第 5、6 个描述符。骨架帧说的"GDT 第 2/3 项"和 ltr $0x20 自相矛盾，以这里为准。',
      cite: 'kernel/sched.c:392-393；include/linux/sched.h:152-156；boot/head.s:236-239；include/linux/head.h:11-14',
      focus: 'mem'
    },
    {
      no: 191, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 52, endLine: 53 },
      what: '_set_tssldt_desc 第一条 movw $104,%1：GDT 里的界限写成 104 字节 —— TSS 头 26 个 long（back_link…trace_bitmap）正好 104 字节，i387 状态区从 104 开始，被挡在限长之外。',
      why: '这是段描述符少见地按"字节"给界限：因为 104 远小于 4096，只能用字节粒度（帧 193 会看到 G 位被清成 0）。CPU 做任务切换时也只搬这 104 字节。',
      cite: 'include/linux/sched.h:52-63；include/linux/sched.h:53-77（struct tss_struct 字段序）；include/asm/system.h:65-66',
      focus: 'mem'
    },
    {
      no: 192, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 54, endLine: 60 },
      what: '基址拆三段塞进描述符：movw %ax,%2（bit0-15）→ rorl $16 → movb %al,%3（bit16-23）→ movb %ah,%6（bit24-31）→ 再 rorl 还原 eax。addr 就是 &init_task.tss 或 &init_task.ldt。',
      why: '32 位基址被 8 字节描述符切成三段纯属历史包袱（Intel 当年为了和 286 的 6 字节描述符兼容）。init_task 是 static，System.map 里没有它的地址，所以这里只讲拆法、不写具体数。',
      cite: 'include/linux/sched.h:52-63；kernel/sched.c:57（static union task_union init_task）；System.map task=0x1c160（task[] 数组在 .data）',
      focus: 'mem'
    },
    {
      no: 193, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 57, endLine: 58 },
      what: 'movb $type,%4 写的是描述符偏移 +5 那一字节（访问/type 字节）：TSS 用 0x89（present+DPL0+type9=386 可用 TSS），LDT 用 0x82（present+DPL0+type2=LDT）；紧跟的 movb $0x00,%5 清掉偏移 +6。',
      why: '偏移 +6 这一字节同时装"界限高 4 位"和 G/D-B/AVL 标志：写 0 等于 limit16-19=0、G=0（字节粒度，正好配 104 的限长）。DPL 也被钉死在 0 —— 所以 TSS/LDT 描述符只有内核能碰，ring3 拿不到。',
      cite: 'include/linux/sched.h:52-63；include/asm/system.h:65-66（0x89/0x82 就是从这儿传进去的实参）',
      focus: 'mem'
    },
    {
      no: 194, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 394, endLine: 401 },
      what: 'p = gdt+2+FIRST_TSS_ENTRY 即 GDT[6]（偏移 0x30）；循环 i=1..NR_TASKS-1 一次跳两项把 126 个 TSS/LDT 槽全写成 0，同时 task[i]=NULL —— NR_TASKS=64，最多 63 个进程。',
      why: '槽号是算得出的：fork 时填的是 gdt+(nr<<1)+FIRST_TSS_ENTRY（fork.c:130），所以 task[1] 的 TSS 选择子 _TSS(1)=(1<<4)+0x20=0x30、LDT 选择子 _LDT(1)=0x38，正是这里清出来的 GDT[6]/GDT[7]。',
      cite: 'kernel/sched.c:394-401；include/linux/sched.h:4,155-158；kernel/fork.c:130-131',
      focus: 'mem'
    },
    {
      no: 195, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 403 },
      what: 'pushfl ; andl $0xffffbfff,(%esp) ; popfl —— 清掉 EFLAGS 的 bit14 = NT（嵌套任务标志），上一行源码注释原话就是 Clear NT。',
      why: '骨架帧说的"清 TF"不对：TF 是 bit9（0x200），~0xffffbfff = 0x4000 = NT。NT 必须是 0，否则紧接着 move_to_user_mode 的那次 iret 会被 CPU 当成"从嵌套任务返回"而去切回一个根本不存在的父任务。',
      cite: 'kernel/sched.c:402-403；include/asm/system.h:1-14；EFLAGS bit14=NT / bit9=TF 属 i386 手册事实（非本树代码）',
      focus: 'mem'
    },
    {
      no: 196, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 159, endLine: 160 },
      what: 'ltr(0) 展开成 movl $0x20,%eax + ltr %%ax；lldt(0) 是 movl $0x28,%eax + lldt %%ax —— 寄存器里最后留下的是 0x28。',
      why: '选择子算法 _TSS(n)=(n<<4)+(FIRST_TSS_ENTRY<<3)、_LDT(n)=(n<<4)+(FIRST_LDT_ENTRY<<3)，n=0 时正好等于 GDT 下标 4/5 的字节偏移。ltr 之后 TR=TSS0，ring3 陷入内核时 CPU 才有地方读 esp0/ss0；lldt 之后才有 LDT0，帧 202/207 里那对 0x0f/0x17 选择子（bit2=TI=1，查的是 LDT 表）才认得出来。',
      cite: 'include/linux/sched.h:155-160；kernel/sched.c:404-405',
      regs: { EAX: 0x00000028 },
      focus: 'mem'
    },
    {
      no: 197, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 173, endLine: 186 },
      what: 'switch_to(n) 的真身：cmp current 相等就 je 1f 什么都不做，否则 movw 把 _TSS(n) 写进 __tmp.b、xchg 换掉 current，最后 ljmp *（内存里的 6 字节指针）到那个 TSS 门 —— 这是货真价实的硬件任务切换。',
      why: '所以 0.11 不但装了 TSS，它每次调度都在用 TSS 切换（这就是 ltr 不可省的原因）；代价是每次要搬 104 字节 TSS 并刷新不可缓存段寄存器/流水线，后来内核才改成"只换 esp"的软件切换。ljmp 之后返回到这个任务的路线是：新任务 EFLAGS.NT=1，它系统调用末尾那条 iret（system_call.s:128）被 CPU 解释成"切回链路里的上一个任务"。本帧是"回头看一个宏的真身"，CPU 此刻并没有在执行 switch_to —— 它还在 sched_init 里（EIP 继承 0x761d）；switch_to 是 inline 宏，展开在 schedule() 里面，真正跑到它要到帧 226/227。',
      cite: 'include/linux/sched.h:173-186；kernel/sched.c:141；kernel/system_call.s:96-128（ret_from_sys_call 到 iret）',
      focus: 'mem'
    },

    // ---------- 198–203：task[0]=init_task 的关键字段（INIT_TASK 宏）----------
    {
      no: 198, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 116, endLine: 117 },
      what: 'INIT_TASK 头三项 { 0,15,15 } = state=TASK_RUNNING(0)、counter=15、priority=15；TASK_* 常量依次是 0/1/2/3/4（RUNNING、INTERRUPTIBLE、UNINTERRUPTIBLE、ZOMBIE、STOPPED）。',
      why: 'counter 是"这个时间片还剩几个 tick"，HZ=100 → 15 tick ≈ 150ms；do_timer 每次给 current->counter 减 1，减到 0 才调 schedule()。schedule() 在 RUNNING 的任务里挑 counter 最大的（只扫 task[63..1]，task[0] 那份 15 只决定它多久让位一次，从不参加比较 —— 见帧 212），全 0 时统一重算 counter=(counter>>1)+priority，所以 priority 就是"下一轮的起跑配额"。EIP 本帧不写也不改：INIT_TASK 是编译期把常量摊进 .data/.bss 的静态初始化，不是一段正在执行的代码；CPU 此刻仍在 sched_init（继承 0x761d），本帧只是把那张表摊开看。198–203 六帧同此。',
      cite: 'include/linux/sched.h:5,19-23,116；kernel/sched.c:332-335,124-139',
      procs: { upsert: [{ pid: 0, name: 'init_task', state: 'RUN' }] }, current: 0,
      focus: 'vmem'
    },
    {
      no: 199, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 119, endLine: 124 },
      what: 'pid etc.. 一行：0,-1,0,0,0 → pid=0、father=-1、pgrp/session/leader=0；再接 alarm/utime…全 0、used_math=0、tty=-1、umask=0022、pwd/root/executable=NULL、filp[]={NULL}。',
      why: 'father=-1 是"没有父亲"的哨兵值：tell_father() 找不到父亲时会 printk "BAD BAD - no father found" 并把自己 release 掉（exit.c:87-99）—— 所以 task[0] 绝对不许 exit，它只能一直 idle。',
      cite: 'include/linux/sched.h:119-124；kernel/exit.c:85-99',
      focus: 'vmem'
    },
    {
      no: 200, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 130, endLine: 131 },
      what: 'INIT_TASK 的 tss 前 8 个 long：{0, PAGE_SIZE+(long)&init_task, 0x10, 0,0,0,0, (long)&pg_dir} → back_link=0、esp0=init_task 那一页的页尾 = 0x1b140+0x1000 = 0x1C140（System.map: 0001b140 d init_task）、ss0=0x10、esp1/ss1/esp2/ss2=0、cr3=&pg_dir。',
      why: 'cr3 写的是 0 号页目录：0.11 全内核只有这一张页目录，切任务时压根不换 cr3（invalidate() 干脆把 cr3 强制写回 0），所以谁都能直接读写别人的物理页 —— "进程隔离"在 0.11 里只到段界限为止。',
      cite: 'include/linux/sched.h:130；boot/head.s:216,218；mm/memory.c:39（invalidate 把 cr3 写回 0）、:43（LOW_MEM=0x100000）；System.map pg_dir=0x0 init_task=0x1b140（0x1b140+4096=0x1c140）',
      focus: 'vmem'
    },
    {
      no: 201, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 67, endLine: 72 },
      what: 'long user_stack[PAGE_SIZE>>2] 是那 4KB 初始栈，stack_start={&user_stack[1024],0x10} 早在 head.s 就被 lss 装过：SS=0x10、ESP=&user_stack[1024]=0x21E80（user_stack=0x20e80）。',
      why: '反直觉：main() 一直跑在 user_stack 这 4KB 上 —— 同一个数组先被 head.s 当内核栈（SS:ESP=0x10:0x21E80），move_to_user_mode 之后又原封不动变成 task[0] 的用户栈（SS 换 0x17、esp 不变，见帧 205）。而从 ring3 真的陷回内核时用的又是另一页：tss.esp0=&init_task+4096（帧 200）。fork 之后子进程的内核栈在自己那页 task_struct 里（帧 219），可父子"用户态"用的仍是同一张物理 user_stack —— 这就是帧 224 那句 main 不许再碰栈的由来。',
      cite: 'kernel/sched.c:57,65-72；boot/head.s:24；System.map user_stack=0x20e80；init/main.c:11-21',
      focus: 'vmem'
    },
    {
      no: 202, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 132, endLine: 133 },
      what: 'tss 的段字段：esi/edi=0，es/cs/ss/ds/fs/gs 六个全写 0x17，ldt=_LDT(0)=0x28，trace_bitmap=0x80000000（只留最高位，表示不跟踪任何段）。',
      why: '0x17 = LDT0 第 2 项（数据段、RPL3）。INIT_TASK 连 tss.cs 都写成 0x17，看着别扭但无害：task[0] 的 TSS 从没被当作"入口"用过 —— CPU 只在切走时往里写、切回来时按写进去的值恢复，写进去的永远是真实现场。真正的 ring3 cs 来自帧 207 那个 0x0f。',
      cite: 'include/linux/sched.h:125-133,158；include/asm/system.h:6',
      focus: 'vmem'
    },
    {
      no: 203, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 125, endLine: 129 },
      what: 'init_task.ldt 三项：{0,0} 空槽、代码 {0x9f,0xc0fa00}、数据 {0x9f,0xc0f200}。按描述符位段拆开：base=0、limit 字段=0x9f 且 G=1 → (0x9f+1)*4096=640KB、DPL=3、type 0xA=代码/0x2=数据。',
      why: '这就是 sched.h:113 注释里的 Base=0, limit=0x9ffff：task[0] 的"用户态地址空间"就是恒等映射的低 640KB 内核本体，它没有任何私有内存 —— 这也是为什么 main() 一 fork 就必须小心栈。',
      cite: 'include/linux/sched.h:111-113,125-129；include/linux/sched.h:235-249（get_base 的位段拆法）；boot/head.s:236-238',
      focus: 'vmem'
    },

    // ---------- 204–209：sti() 之后、move_to_user_mode 伪造 iret 帧（一帧一个值）----------
    {
      no: 204, phase: 'sched', tag: 'inferred',
      src: { file: 'init/main.c', line: 136, endLine: 137 },
      what: 'sti() 把 EFLAGS.IF 置 1 —— 此刻世界状态：分页已开、GDT[4]/[5] 已挂好并 ltr/lldt、8253 按 LATCH=1193180/HZ 装好、int 0x20→timer_interrupt、int 0x80→system_call，但还没有任何一次 schedule() 被触发过。',
      why: '从这一帧起时钟真的会进来了：do_timer 每个 tick 给 current->counter 减 1，减到 0 才 schedule()。EFLAGS 写成 0x202 只表示"IF=1 且 bit1 恒 1"这两个已知位（0x2|0x200），其余位没人能静态推得 —— 这就是本帧标 inferred 的全部内容。',
      cite: 'init/main.c:136-137；include/asm/system.h:16（sti）；kernel/sched.c:406-411,332-335；System.map main=0x66c8；EFLAGS bit1 恒 1 属 i386 手册事实',
      regs: { EFLAGS: 0x00000202, EIP: 0x000066C8 },
      focus: 'mem'
    },
    {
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
      no: 207, phase: 'sched', tag: 'verified',
      src: { file: 'include/asm/system.h', line: 6 },
      what: '第 4 个值：pushl $0x0f = 将生效的 CS。0x0f 拆开是 index=1、TI=1（bit2）、RPL=3 → 刚用 lldt 装好的 LDT0 的第 1 项，也就是帧 203 里那个 base 0/640KB 的代码段。',
      why: '它是 LDT 项而不是 GDT[1]：GDT 那条内核代码段的选择子是 0x08（TI=0）。选择子最低两位是 RPL、bit2 才是 GDT/LDT 标志位，所以 0x0f 和 0x0b 完全不是一回事。fork.c:44 的 get_limit(0x0f) 问的就是这条段的限长。',
      cite: 'include/asm/system.h:6；include/linux/sched.h:125-128,152-156；boot/head.s:237；kernel/fork.c:44',
      regs: { CS: 0x0000000F },
      focus: 'mem'
    },
    {
      no: 208, phase: 'sched', tag: 'verified',
      src: { file: 'include/asm/system.h', line: 7 },
      what: '第 5 个值：pushl $1f —— 将生效的 EIP 就是宏里紧挨 iret 之后那个 1: 标号；因为这个宏是 inline 展开进 main() 的，1: 就在 main 自己的代码里。',
      why: '所以"进用户态"并没有跳到什么入口函数，eip 指向的就是 iret 的下一条指令：整条 iret 的作用只是降 CPL 加换 SS，执行顺序完全没变。具体地址取决于 gcc 排布，System.map 里也没有这个局部标号（`1:` 这种数字标号不进符号表），故不写数 —— EIP 继承帧 204 起的 main=0x66c8：这个宏是 inline 展开进 main() 的，所以那个 1: 就在 main 的代码里，函数级地址是查得到的，指令级地址查不到。',
      cite: 'include/asm/system.h:7-13；init/main.c:137',
      focus: 'mem'
    },
    {
      no: 209, phase: 'sched', tag: 'verified',
      src: { file: 'include/asm/system.h', line: 8, endLine: 13 },
      what: 'iret 一次弹出 eip/cs/eflags，因 CPL 变化再多弹 esp/ss → CS=0x0f、SS=0x17、ESP=抄下来的旧值、CPL 0→3；接着执行 movl $0x17,%eax 和四条 movw，把 DS/ES/FS/GS 全换成 0x17。',
      why: '顺序不能反：先 iret 再设段寄存器。因为 0x17 这条 LDT 数据段的 DPL=3，只有在 CPL=3 时装它才合法；在 ring0 装 DPL3 的段倒是允许，但 iret 之前 ds 还指着 0x10，宏里的 eax 取值就乱了 —— 0.11 用一条"伪造的中断返回"完成态切换，是全库最巧的 14 行。',
      cite: 'include/asm/system.h:1-14；kernel/sched.c:393,405（LDT0 已装载）；init/main.c:137',
      regs: { CS: 0x0000000F, SS: 0x00000017, DS: 0x00000017, ES: 0x00000017, FS: 0x00000017, GS: 0x00000017 },
      focus: 'mem'
    },

    // ---------- 210–212：main.c:148 的 for(;;) pause() 与 schedule() 空转环 ----------
    // 时序提示：这段代码在 main.c:138 的 fork 之后才真正执行；放在这里是为了先把"没有别的任务时
    // schedule() 怎么又回到 task[0]"讲透，帧 212 末把面板记回 RUN，帧 213 起的 fork 流程照常推进。
    {
      no: 210, phase: 'sched', tag: 'verified',
      src: { file: 'init/main.c', line: 148 },
      what: 'main() 收尾只剩 for(;;) pause()：pause 是 static inline _syscall0（main.c:24）→ mov $29,%eax + int 0x80 → 门 0x80 → sys_call_table[29]=sys_pause。',
      why: '门 0x80 是 sched_init 最后一行用 set_system_gate 装的（type15、DPL=3），DPL 不到 3 用户态就陷不进去。从 ring3 进 ring0 时 CPU 先按 TR=TSS0 换栈：esp0=&init_task+4096、ss0=0x10 —— 换的是 init_task 那一页，跟用户栈（user_stack）不是同一页（帧 201）。',
      cite: 'init/main.c:23-24,148；include/asm/system.h:39-40；kernel/sched.c:411,392；include/unistd.h:89（__NR_pause=29）、include/linux/sys.h:74-79；kernel/system_call.s:94',
      focus: 'mem'
    },
    {
      no: 211, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 146, endLine: 148 },
      what: 'sys_pause()：current->state = TASK_INTERRUPTIBLE（1），然后 schedule()，返回 0 —— task[0] 在这一刻"睡下"了。顶栏从这一帧起切回内核：pause() 那句 int 0x80 让 CPU 按 TR=TSS0 换到内核栈、CS=0x08、SS=0x10，system_call.s:89-93 再把 DS/ES 改成 0x10、FS 改成 0x17（GS 没人动，留 ring3 那份 0x17）—— 与阶段 8 帧 229 那次陷入同一套写法。ESP 不写：内核栈顶是 tss.esp0=&init_task+4096，而 init_task 是 static 联合、System.map 里没有它。',
      why: '普通任务这么睡就得有信号才醒；task[0] 是唯一的例外，main.c:141-147 的注释原话就是"For task0 pause() just means we go check if some other task can run"。',
      cite: 'kernel/sched.c:144-149；init/main.c:141-148；include/linux/sched.h:20；System.map sys_pause=0x6b60',
      regs: { CS: 0x00000008, DS: 0x00000010, ES: 0x00000010, FS: 0x00000017, GS: 0x00000017, SS: 0x00000010,
              EIP: 0x00006B60 },
      procs: { upsert: [{ pid: 0, name: 'init_task', state: 'INT' }] },
      focus: 'vmem'
    },
    {
      no: 212, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 124, endLine: 141 },
      what: 'schedule() 的兜底路径：挑选循环 while(--i) 只从 task[63] 扫到 task[1]，一个候选都没有时 c 保持初值 -1 → if (c) 成立 → 立刻 break 且 next 保持 0 → switch_to(0) → cmp current 相等 → je 1f 什么都不做 → sys_pause 返回 → 再来一遍 pause()。',
      why: '这就是"task[0] 的 state 从不被使用"（sched.c:100-102）的实现细节：0 号从不参选，只靠 next 的默认值 0 回到场上；连"唤醒带信号的 INTERRUPTIBLE"和"重算 counter"两个循环都用 p>&FIRST_TASK 的严格大于把 task[0] 排除在外 —— 它那份 TASK_INTERRUPTIBLE 留在结构体里没人清。面板在 212 标回 RUN 是按"它确实在跑"记账，不是在复述那个字节。EIP=schedule=0x6a5f（sys_pause 里 :147 那一次调用），还在同一次陷入内核的窗口里，所以段寄存器继承帧 211。',
      cite: 'kernel/sched.c:96-102,111-120,124-141；include/linux/sched.h:7-8,173-186；System.map schedule=0x6a5f',
      regs: { EIP: 0x00006A5F },
      procs: { upsert: [{ pid: 0, name: 'init_task', state: 'RUN' }] },
      focus: 'vmem'
    },

    // ---------- 213–225：main.c:138 的 fork → copy_process(1,...) 逐字段 ----------
    {
      no: 213, phase: 'sched', tag: 'verified',
      src: { file: 'init/main.c', line: 138 },
      what: 'if (!fork()) init()：_syscall0(fork) 让 eax=2（__NR_fork）后 int 0x80；system_call 依次 push ds/es/fs/edx/ecx/ebx，切 ds/es=0x10、fs=0x17，再 call sys_call_table(,%eax,4) 落到 sys_fork。',
      why: 'fork 与 pause 必须是 inline：main() 在 fork 之后绝不能再压栈（父子共用同一批可写页，见帧 224），所以连"call 一个库函数"的余地都不给 —— main.c:11-21 那段注释把这层小心写得非常明白。',
      cite: 'init/main.c:11-23,138；kernel/system_call.s:81-94；include/unistd.h:62（__NR_fork=2）；System.map sys_fork=0x7862 sys_call_table=0x1b020',
      regs: { EAX: 0x00000002, EIP: 0x00007862 },
      focus: 'mem'
    },
    {
      no: 214, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 136, endLine: 147 },
      what: 'sys_fork 先 call find_empty_process：last_pid 先 ++ 到 1（再逐个比对 task[i]->pid 防重号），然后从 i=1 起找第一个空槽返回 nr=1；失败（js）就直接 ret，eax 里带着 -EAGAIN。',
      why: '0.11 的 pid 与 task 槽号是两套编号：last_pid 全局递增、槽位找空，所以 pid=1 和 nr=1 只是第一次 fork 时的巧合，往后就对不上了（execve 之后 pid 继续涨、槽号只到 63）。',
      cite: 'kernel/fork.c:136-147（find_empty_process 本体，:136 就是函数头，非 static）、:22（last_pid 的定义）；kernel/system_call.s:208-219（sys_fork：5 次 push + call copy_process + addl $20,%esp + 1: ret）；System.map find_empty_process=0x8353 sys_fork=0x7862',
      regs: { EIP: 0x00008353 },
      focus: 'vmem'
    },
    {
      no: 215, phase: 'sched', tag: 'inferred',
      src: { file: 'kernel/fork.c', line: 78, endLine: 80 },
      what: 'copy_process(1,...) 第一步 p = get_free_page()：一整页 4KB，前半放 task_struct、整页兼作子进程的内核栈。面板按约定把这页从 free-pages 里扣掉：池底从 0x400000 抬到 0x401000，size 相应缩小。EIP 记 callee get_free_page=0x986b（src 那行 fork.c:78 是它的调用点，在 copy_process=0x8099 里面）。',
      why: '页号是简化值：真实 get_free_page 用 std;repne scasb 从 mem_map 尾往前扫，第一个拿到的应是高端页框（mm/memory.c:63-83）；本项目内存条按"free-pages 自低往高发放"画，只为让页框被占一眼可见。扣掉一页这个事实本身是源码级的，地址才是推的。',
      cite: 'kernel/fork.c:78-80；mm/memory.c:63-83；System.map get_free_page=0x986b copy_process=0x8099；phases.js KERNEL_MEM 的 free-pages 基线 0x400000–0x1000000（本项目画法）',
      regs: { EIP: 0x0000986B },
      phys: { upsert: [{ name: 'free-pages', start: 0x401000, size: 0x1000000 - 0x401000, color: 'free',
                        label: '页框池（示意：池底已从 0x400000 抬到 0x401000，扣掉 1 页；真实 get_free_page 从高端往下扫）', from: 'mem_init + copy_process' }] },
      focus: 'mem'
    },
    {
      no: 216, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 81 },
      what: 'task[nr] = p —— 任务数组第 1 槽从 sched_init 清好的 NULL 变成新 task_struct 指针。',
      why: '槽位一旦登记就不能撤：后面 copy_mem 失败时会 task[nr]=NULL + free_page(p)（fork.c:116-120）回滚。GDT 里那对 0x30/0x38 空槽此时还全是 0，要到帧 225 才填。虚存面板这里给出的 stack 与 task[0] 一模一样 —— 子进程此刻的用户栈就是父进程那一页（它自己的内核栈要等帧 219 的 esp0）。',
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
      no: 217, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 82 },
      what: '*p = *current; —— 整个 struct task_struct 一次赋值，拷的是"当前任务"task[0]（也就是 init_task 本体），源码注释紧跟着 NOTE! this doesn’t copy the supervisor stack。',
      why: '骨架帧写的 memcpy(p,next,&init_task) 在本树里不存在（next 也不是它的参数）：语义差别很实在 —— 子进程继承的是父进程此刻的 pwd/root/filp/ldt/tss，而不是 INIT_TASK 那份编译期初值。内核栈当然不在结构体里，所以"supervisor stack"要另起一页（帧 219）。',
      cite: 'kernel/fork.c:82；include/linux/sched.h:80-109,115',
      focus: 'vmem'
    },
    {
      no: 218, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 83, endLine: 92 },
      what: 'p->state=TASK_UNINTERRUPTIBLE(2)、p->pid=last_pid(1)、p->father=current->pid(0)、p->counter=p->priority(15)、signal/alarm/leader/utime/stime/cutime/cstime 清零、p->start_time=jiffies。',
      why: '先把自己锁成"不可中断睡眠"是一道门闸：这张表还没填完、页表还没拷，绝不能让 schedule() 看见它。直到 copy_mem 成功、GDT 两槽填好之后，才在 fork.c:132 最后一步改成 TASK_RUNNING（源码注释 do this last, just in case）。',
      cite: 'kernel/fork.c:83-92,132；include/linux/sched.h:20-21',
      procs: { upsert: [{ pid: 1, name: 'init', state: 'UNR' }] },
      focus: 'vmem'
    },
    {
      no: 219, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 93, endLine: 95 },
      what: 'p->tss.back_link=0、p->tss.esp0 = PAGE_SIZE + (long)p、p->tss.ss0 = 0x10 —— 子进程的内核栈顶就是它那页 task_struct 的页尾（按帧 215 面板那一页算就是 0x401000，随面板页号推）。',
      why: '一页两用：task_struct 从头往上长、内核栈从页尾往下长，撞上就溢出。sched.c:24-34 的 show_task() 专门用来数"还剩多少个 0 字节"，就是给这个布局准备的调试工具。task[0] 的 esp0 用的是同一个公式（sched.h:130），代进去就是 0x1C140（init_task=0x1b140，帧 200）。',
      cite: 'kernel/fork.c:93-95；kernel/sched.c:24-34,57；include/linux/sched.h:130',
      focus: 'vmem'
    },
    {
      no: 220, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 96, endLine: 105 },
      what: 'tss 的寄存器现场全来自 sys_fork 传进来的那 17 个参数：eip=父进程 int 0x80 的下一条、eflags/ecx/edx/ebx/esp/ebp/esi/edi 照抄、p->tss.eax = 0、cs=0x0f、ss=0x17。',
      why: '本树里 tss.eax 就是写死的 0（fork.c:98），不是别的版本里"=2、让子进程从 restore_all 走那条特殊 ret"的写法：父子都是正常返回，区分返回值靠的就是各自 TSS 里的 eax —— 父进程从 sys_fork 尾部那条 1: ret 拿到 eax=last_pid，子进程将来从 TSS 恢复时拿到 0。',
      cite: 'kernel/fork.c:69-72,96-105；kernel/system_call.s:208-219；include/asm/system.h:6（cs 的来历）',
      focus: 'vmem'
    },
    {
      no: 221, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 106, endLine: 113 },
      what: '六个段寄存器一律 & 0xffff（tss_struct 里它们是 long，注释明写 16 high bits zero），再 p->tss.ldt=_LDT(1)、p->tss.trace_bitmap=0x80000000；若上一个用过协处理器还要多存一份 i387 状态。',
      why: '选择子在这里算得出来：_TSS(1)=(1<<4)+(4<<3)=0x30、_LDT(1)=(1<<4)+(5<<3)=0x38，正好是帧 194 清出来的 GDT[6]/GDT[7]。注意"子进程 es 被置 0 迫使重载段寄存器"那条在本树没有 —— 这里只做 16 位截断，重载发生在硬件任务切换时由 CPU 自己完成。',
      cite: 'kernel/fork.c:106-115；include/linux/sched.h:54-78,155-158；kernel/sched.c:394-401',
      focus: 'vmem'
    },
    {
      no: 222, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 44, endLine: 55 },
      what: 'copy_mem(1,p)：先量段（code_limit=get_limit(0x0f)、data_limit=get_limit(0x17)，两条选择子分别就是帧 207/209 那个 cs 和 ds，父进程这里都是 640KB），再 new_code_base = new_data_base = 1*0x4000000 = 64MB 写进 p->start_code 并用 set_base 改掉 p->ldt[1]/[2] 的基址。',
      why: '父子在同一张页目录里错开 64MB 一格：task[0] 的 LDT 基址仍是 0，低 640KB 归父进程；task[1] 的段从 0x4000000 起算，靠的却是同一批物理页 —— 段机制负责给"独立地址空间"记账，分页机制负责让它们重叠。顺带两条 panic：代码段与数据段基址不同就 "We don’t support separate I&D"，data_limit 小于 code_limit 就 "Bad data_limit"。',
      cite: 'kernel/fork.c:39-62；include/linux/sched.h:190-201,217；include/linux/sched.h:251-254（get_limit 的 lsll+incl）；include/linux/head.h:16-19（LDT_NUL/CODE/DATA）；System.map copy_mem=0x7fa1（src 挂在它的函数体 :44-55 上，EIP 就记它）',
      regs: { EIP: 0x00007FA1 },
      focus: 'vmem'
    },
    {
      no: 223, phase: 'sched', tag: 'inferred',
      src: { file: 'kernel/fork.c', line: 56 },
      what: 'copy_page_tables(0, 0x4000000, 0xA0000)（第三个参数是 get_limit(0x17) 加 1 得到的段大小 640KB）：pg_dir[16]（字节偏移 64）挂一张新二级页表页（第二次 get_free_page → 池底再缩一页，0x401000→0x402000）；from==0 走特例只拷 160 项 = 低 640KB，每项 pte 去掉 bit1（R/W）变成只读。EIP 记 copy_page_tables=0x9a61，它内部那一次 get_free_page 是 0x986b。',
      why: '新建的只有那一张页表页，不是"整个地址空间复制一遍"：页目录全内核共享一张（cr3 恒 0），而 160 这个数是 mm/memory.c:172 的 (from==0)?0xA0:1024 写死的，上面那段注释说明"前 160 页 = 640KB 已经够用，而且这些页不必和内核分家"。落到具体页号（0x401000→0x402000）与帧 215 同因，是面板约定的简化值 —— 底图的基线已从旧的 0x403000 挪到 0x400000（12288 项 mem_map 那个错改掉之后，0x400000–0x1000000 整段都是页框池）。',
      cite: 'kernel/fork.c:45,56；include/linux/sched.h:29；mm/memory.c:150-188（158-161 对齐检查与 from_dir/to_dir、169 get_free_page、171 *to_dir|=7、172 nr=0xA0、177 this_page&=~2、178 写子页表）；mm/memory.c:39；System.map copy_page_tables=0x9a61 get_free_page=0x986b',
      regs: { EIP: 0x00009A61 },
      phys: { upsert: [{ name: 'free-pages', start: 0x402000, size: 0x1000000 - 0x402000, color: 'free',
                        label: '页框池（示意：池底 0x402000，已扣 2 页 = task_struct + 一张页表；真实 get_free_page 从高端往下扫）', from: 'mem_init + copy_page_tables' }] },
      focus: 'mem'
    },
    {
      no: 224, phase: 'sched', tag: 'verified',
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
      no: 225, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 130, endLine: 133 },
      what: 'if (current->pwd/root/executable) 逐个 i_count++（本树 task[0] 三个都是 NULL，跳过）→ set_tss_desc(gdt+(1<<1)+FIRST_TSS_ENTRY,&p->tss) 与 set_ldt_desc(同+FIRST_LDT_ENTRY,&p->ldt) 填上 GDT[6]/[7] → 最后一步 p->state=TASK_RUNNING → return last_pid。',
      why: '顺序即正确性：必须"先能被描述符找到、再被 schedule 看见"。这就是为什么 state 的赋值是整个函数最后一行（源码注释 do this last, just in case）。',
      cite: 'kernel/fork.c:121-133；include/linux/sched.h:21（TASK_RUNNING=0）；System.map copy_process=0x8099',
      regs: { EIP: 0x00008099 },
      procs: { upsert: [{ pid: 1, name: 'init', state: 'RUN' }] },
      focus: 'vmem'
    },

    // ---------- 226–227：fork 返回、task[1] 第一次被选中并跑起来 ----------
    {
      no: 226, phase: 'sched', tag: 'verified',
      src: { file: 'kernel/sched.c', line: 129, endLine: 141 },
      what: 'copy_process 返回 last_pid=1（fork.c:133）→ 父进程的 eax=1，if(!fork()) 不成立；而只要再来一次 schedule()（时钟把 counter 减到 0，或 pause 里主动调），挑选循环就会看到 task[1] 是 RUNNING 且 counter=15>c → next=1 → switch_to(1)，父进程当场让位。',
      why: '父子 counter 同为 15 也不要紧：task[0] 根本不在这个循环的扫描范围里（while(--i) 只到 task[1] 为止），所以父进程不是"抢输"，而是压根没参赛 —— 它一让位就被挂在 TSS0 里等下一次被 next=0 兜回来。EIP=schedule=0x6a5f：copy_process=0x8099 已经返回（帧 225），现在是 sys_fork 收尾 → 回到 ring3 → 下一次时钟中断进 timer_interrupt → schedule()。',
      cite: 'kernel/sched.c:124-141,332-335；kernel/fork.c:133；include/linux/sched.h:173-186；System.map schedule=0x6a5f copy_process=0x8099',
      regs: { EIP: 0x00006A5F },
      focus: 'vmem'
    },
    {
      no: 227, phase: 'sched', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 179, endLine: 186 },
      what: 'switch_to(1) 的 ljmp 让 CPU 把 task[0] 的现场写进 TSS0、再从 TSS1 读回 104 字节：eip 落在父进程 int 0x80 的下一条、eax=0、CS=0x0f/SS=0x17、CPL 仍是 3，NT=1 —— 子进程第一次执行的"指令"是 fork 的返回点，它接着执行 main.c:139 的 init()。',
      why: 'System.map 里 init=0x64ec 是父进程那次 call 的目标（子进程随后也会走到同一个入口，因为代码完全相同），但 init() 真正的用户态动作（setup()、open /dev/tty0、printf、fork+execve /bin/sh）属于下一阶段；本帧只走到"子进程第一次被调度起来、fork 在它眼里返回 0"。顶栏到这一帧整组换回 ring3（ljmp 到 TSS1 之后 CPU 是从 TSS 里恢复现场的）：CS=0x0f、DS/ES/FS/GS=0x17、SS=0x17。EIP 记 main=0x66c8 —— 精确的落点是 main 里那句 inline _syscall0(fork) 的下一条指令，System.map 只有函数级符号，就按函数起点显示，不编指令级地址。',
      cite: 'include/linux/sched.h:173-186；kernel/fork.c:96-105；kernel/system_call.s:96-128；init/main.c:138-139；System.map init=0x64ec main=0x66c8 schedule=0x6a5f',
      regs: { CS: 0x0000000F, DS: 0x00000017, ES: 0x00000017, FS: 0x00000017, GS: 0x00000017, SS: 0x00000017,
              EAX: 0x00000000, EIP: 0x000066C8 },
      procs: { upsert: [{ pid: 1, name: 'init', state: 'RUN' }] },
      current: 1,
      focus: 'vmem'
    }
  );
})();
