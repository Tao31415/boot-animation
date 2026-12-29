// 阶段 10：hello —— fork(task[4]) → execve("hello" ⇒ /usr/root/hello) → 缺页装正文 → write(1,...) → con_write 上屏。
// 步号 280–319（40 帧），phase 全是 hello，只有 280 是锚点（锚点必须自带 mode:'prot+pg'，否则 merge.js:56 的
// `s.mode = frame.mode || 'real'` 会让顶栏把这 40 帧的 CS/EIP/ESP 按 16 位实模式渲染）。
//
// 行号取自 HIT-OSLab-master/Resources/hit-oslab-linux-20110823/oslab/linux-0.11 的
// kernel/fork.c(148)、fs/exec.c(353)、mm/memory.c(431)、kernel/chr_drv/tty_io.c(350)、
// kernel/chr_drv/console.c(710)、include/a.out.h(220)、include/asm/system.h(67)。
// 符号地址是逐个 `grep -w <符号> .../linux-0.11/System.map` 复核过的实测值（与 facts.js symbols 同源同值）：
// copy_process=0x8099 find_empty_process=0x8353 copy_mem=0x7fa1 get_free_page=0x986b copy_page_tables=0x9a61
// sys_fork=0x7862 do_execve=0xe512 sys_execve=0x7854 copy_strings=0xe14e change_ldt=0xe359 create_tables=0xdf9d
// do_no_page=0xa1f2 put_page=0x9b9b bmap=0xb710 bread=0xc5fe bread_page=0xc696 page_fault=0xa5a4
// tty_read=0x155be tty_write=0x15857 con_write=0x15a88 sys_call_table=0x1b020 task=0x1c160 gdt=0x5cb8 pg_dir=0x0。
// 规矩：只有 System.map 查得到的符号才许写死地址；static 的（share_page、ws_init 等）查不到 ⇒ 本阶段一律不给数，
// 只在 why 里说清"为什么给不出"。
//
// 五件必须先说清楚的事：
//  1) hello 这个文件**在镜像里真实存在**，路径是 `/usr/root/hello`（**不在 /bin**：/bin 实测 55 个目录项里没有它）。
//     目录链 /(ino 1) → usr(326) → root(406) → hello(**2**)；`/usr/root` 正是 root 的 HOME、交互 shell 的 pwd
//     （实跑 `pwd` 实测输出 `/usr/root`），所以裸命令 `hello` 起得来（实跑验证过）。下面这些全是直读镜像的实测值，
//     复算过程见 docs/superpowers/notes/2026-09-20-hello-phase-real.md §2：
//     inode 2、i_mode=0x81cf（0.11 的 ls 按"低 9 位当权限"渲染成 `-rwx--xrwx`）、i_uid=0、i_gid=0
//     （**磁盘表项里 i_gid 只占 1 字节**，i_uid 占 2 字节 —— include/linux/fs.h:85,88）、i_size=20591、
//     i_mtime=1100348489（2004-11-13 12:21:29Z）、i_nlinks=1；
//     i_zone[0..6] = **687, 662, 663, 664, 665, 670, 671**、i_ind=672（内容 673..686）、i_dbl=0 ⇒ 共 21 块。
//     **zone 号不连续（687 打头、662 紧跟）是真实的碎片化，磁盘面板照这个画，不许顺手排成连号。**
//     a.out 头（zone 687 = 镜像偏移 0xac000）实测：a_magic=ZMAGIC 0413、a_text=12288、a_data=4096、a_bss=0、
//     a_syms=1692、a_entry=0、a_trsize=a_drsize=0，N_TXTOFF=1024；段区间 头[0,1024)/text[1024,13312)/
//     data[13312,17408)/syms[17408,19100)/strtab[19100,20591)，加总 == i_size ✓。
//     正文首块 = 文件块 1 = zone **662** = 镜像 0xa5c00；`Hello, world!\n` 实测在镜像 0xa5c18 ⇒ **vaddr 0x18**
//     （ZMAGIC 下正文从 vaddr 0 起、文件块 0 是头）。a_entry=0 ⇒ 首条指令在 vaddr 0，实测字节
//     `8b 44 24 08 a3 00 30 00 00 e8 1a 00 00 00 6a 00 e8 db 0d 00 00 eb f9 00`（crt0 的 ___main 那一套）。
//     libc 桩实测（文件偏移 = vaddr + 1024）：`_write`@13116（vaddr 0x2F3C）= `53 b8 04 00 00 00 8b 5c 24 08
//     8b 4c 24 0c 8b 54 24 10 cd 80`；`_exit`@4640(0xE20)、`_close`@13084(0x2F1C)、`_ioctl`@13196(0x2F8C)。
//     全文只有 4 处 `cd 80`，四个桩各有一个调用者（0xE16/0x1BEA/0x1DCB/0x2F76，都在 libc 里）。
//     来路：hello.c(ino 410, 74 B) → hello.o(ino 432, 156 B, OMAGIC) → 静态链 /usr/local/lib/crt0.o +
//     _f_printf.o/_vfprintf.o；/usr/root/.bash_history(ino 408) 里就是原始命令
//     `gcc -c -o hello.o hello.c`、`gcc -o hello hello.o`、`./hello`。
//  2) 屏幕文本按实跑测量（QEMU 与 Bochs 各跑一次，除两行环境差异外逐字一致，见
//     docs/superpowers/notes/2026-09-20-qemu-boot-log.md §3、§5）：`Partition table ok.` 是单数、
//     ` Ok.` 前带 1 个空格（/etc/rc 第 3 行 `echo " Ok. "`）、提示符原文是 `[/usr/root]# `（`#` 后带 1 空格）、
//     `Loading system ...` 自带 CR LF 所以它下面空一行；`Unexpected HD interrupt` 只有 QEMU 会打 ⇒ 不出现。
//  3) 段基址按 fork.c:52 是 nr*0x4000000，task[4] 就是 0x10000000；但虚存面板一直是"段内相对地址"
//     （阶段 8/9 也是这么画的，vm.text.start 全为 0），所以本阶段照旧把基址折回 0 画，只在帧 290 交代一次。
//  4) 页框示例从 16 MB 高端向下分配，省略未跟踪的分配。
//  5) **slot 与 pid 是两个字段**（实测，docs/superpowers/notes/2026-09-20-pid-vs-slot.md §2–§6，
//     与阶段 7/8 同一口径）：`find_empty_process()`（kernel/fork.c:136-148）返回的是 task[] 的**槽位下标** nr，
//     写进 `p->pid` 的却是另一个变量 `last_pid`（:84，:141 自增、只进不退）；段基址 `nr*0x4000000`（:52）、
//     GDT 里的 `_TSS(nr)`/`_LDT(nr)`（:112,130-131）、`switch_to(nr)` 全用**槽位**，屏幕上那行
//     `child %d died` 用 **pid**。所以本阶段：`procs.upsert` 每条都带 `{slot, pid}`、帧顶层 `current:`
//     一律填 **slot**。实测：交互 shell = **slot 2 / pid 4**（旧版写成 pid 3，那个 3 是 /etc/update 的 pid）、
//     hello = **slot 4 / pid 6**（旧版写成 pid 4，那是 shell 的 pid）。
(function () {
  'use strict';
  var S = window.L011.STEPS;

  var SH_PAGES = L011.shellPages;
  var shared = [L011.mapping(0, 5, 'text', false), L011.mapping(0x3fff, 4, 'stack', false)];
  var argPage = L011.mapping(0x3fff, 9, 'stack');
  var textPage = L011.mapping(0, 8, 'text');
  var helloVM = {
    text: { start: 0, size: 12288 }, data: { start: 12288, size: 4096 },
    bss: { start: 16384, size: 0 }, heap: { start: 16384, size: 0 },
    stack: { top: 0x4000000, size: 4096 }
  };

  S.push(
    /* ==================================================== 280：锚点 —— shell 决定 fork 的那一瞬间 */
    {
      action: "槽 2 的登录 shell 进入 sys_fork，准备创建子进程。",
      no: 280, phase: 'hello', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'inferred', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'kernel/fork.c', line: 69, expect: 'int copy_process(int nr,long ebp,long edi,long esi,long gs,long none,' },
      what: 'shell（**task[2] · pid 4**）认完内建命令、没有重定向，于是走外部命令这条路：fork 自己。本帧是 sys_fork 刚陷进内核、`copy_process()` 第一句还没执行时的全量世界：current 还是 2（槽位号 —— 它的 pid 是 4），task[4] 连影子都没有。',
      why: "shell 以系统调用号 2 进入 sys_fork。顶栏显示内核段，用户 CS、SS 保存在内核栈上。上一次 read 的返回值不再是本次调用号。",
      cite: "kernel/system_call.s:80–94,208–219，kernel/fork.c:69，项目记录 sys_fork=0x7862",
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0x7862, EAX: 2, EBX: null, ECX: null, EDX: null, ESI: null, EDI: null, CR0: 0x80000003, CR3: 0 },
      phys: { upsert: L011.kernelMemAt(6) },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'idle (task[0])', state: 'RUN（for(;;) pause()）', vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 },
            bss: { start: 0, size: 0 }, heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } }, pages: [] },
        { slot: 1, pid: 1, name: 'init', state: 'WAIT（睡在 wait 队列，等 shell 退出）', fd: 'tty0 ×3',
          vm: { text: { start: 0x00000, size: 0x1EAC4 }, data: { start: 0x1EAC4, size: 0x22F50 - 0x1EAC4 },
            bss: { start: 0x22F50, size: 0 }, heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } }, pages: [] },
        { slot: 3, pid: 3, name: '/etc/update（后台作业）', state: 'INT（实测 state=1、father=1、tty=-1）',
          fd: '0=/etc/rc · 1=2=/dev/tty0（rc shell 死后那张 struct file 还在，f_count=1）',
          vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
                heap: { start: 0, size: 0 }, stack: { top: 0x04000000, size: 4096 } }, pages: [] },
        { slot: 2, pid: 4, tty: 0, leader: 1, name: '/bin/sh（登录 shell）', state: 'RUN（刚 read 回一行 "hello"）',
          fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: { text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
                bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
                stack: { top: 0x04000000, size: 4096 } },
          pages: SH_PAGES }
      ] },
      current: 2,
      disk: 'clear',
      // 进入 hello 阶段时 shell 已经把命令回显到第 9 行，下一行留给程序输出。
      // 锚点必须携带这份全量 VGA 快照，否则直接打开 #step=280 会丢掉命令。
      vga: { lines: ['Loading system ...', '', 'Partition table ok.', '39065/62000 free blocks',
        '19520/20666 free inodes', '3450 buffers = 3532800 bytes buffer space', 'Free mem: 12582912 bytes',
        ' Ok.', '[/usr/root]# hello', ''] }
    },

    /* ---------- 281–287：copy_process 的前半 —— 槽号、task_struct、身份字段、TSS ---------- */
    {
      action: "找到空闲槽 4，分配 PID 6。",
      no: 281, phase: 'hello', tag: 'inferred', focus: 'vmem',
      regs: { EIP: 0x8353, EAX: 4 },
      src: { file: 'kernel/fork.c', line: 136, expect: 'int find_empty_process(void)' },
      what: 'sys_fork 先调 find_empty_process()：:141 把 last_pid 自增，:142-143 拿它跟 task[64] 里已有的 pid 逐个比、撞上就 goto repeat，:144-146 从头找第一个空槽 —— **返回的是槽位下标，不是进程号**。本机器上此刻 task[] 的占用实测是 0=idle、1=init、2=交互 shell（pid 4）、3=/etc/update（pid 3），:144 的循环从 i=1 起、task[0] 永不参与分配，所以第一个 NULL 槽是 **4** ⇒ copy_process 的第一参数 nr=4、段基址 4*0x4000000=0x10000000、GDT 走 _TSS(4)/_LDT(4)。而 :141 那次自增给出的是 **pid 6**：last_pid 在 shell 空闲时实测已经是 5，自增后正好 6。',
      why: "编号来源各自独立。last_pid 的记录值已是 5，故下一个 PID 为 6。现有采样没有捕获 PID 5 对应的任务，无法确定它的来源或寿命。",
      cite: 'kernel/fork.c:136-148；include/linux/sched.h:4（NR_TASKS=64）；System.map find_empty_process=0x8353 last_pid=0x1f220 task=0x1c160；kernel/system_call.s:208-219（sys_fork 的调用点在清单外，sys_fork=0x7862）；实测 task[] 占用（slot0 idle / slot1 pid1 init / slot2 pid4 登录 shell / slot3 pid3 /etc/update）与 last_pid=5 为 QEMU 只读物理内存读数，见 docs/superpowers/notes/2026-09-20-pid-vs-slot.md §2、§3、§4#6#7、§6；推定：「提示符那次 fork」的机制（无源码可查，只有 last_pid 的计数律）'
    },
    {
      action: "分配新的任务页，页顶用作内核栈顶。",
      no: 282, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'vmem',
      regs: { EIP: 0x8099, EAX: null },
      src: { file: 'kernel/fork.c', line: 78, expect: 'p = (struct task_struct *) get_free_page();' },
      what: '整个 task_struct 独占一整页：get_free_page() 要来的 4KB 直接强转成 struct task_struct *。拿不到页就 :79-80 return -EAGAIN。紧接着 :81 `task[nr] = p;` 把它挂进 task[]。',
      why: "示例中前六页已经分配。下一页从 0xFF9000 开始，页顶 0xFFA000 是该任务的内核栈顶。task_struct 与内核栈共享这 4 KB。",
      cite: "kernel/fork.c:78–81,94，mm/memory.c:63–83",
      phys: { upsert: [L011.freePages(7)] },
    },
    {
      action: "复制父任务结构，暂不复制内核栈。",
      no: 283, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 82, expect: '*p = *current;' },
      what: '一条 C 结构赋值把父进程（task[2] · pid 4）的整个 task_struct 原样拷进新页：ldt[3]、filp[20]、pwd/root/executable、signal、tty 号、start_code……全都先继承过来。行尾注释 NOTE! this doesn’t copy the supervisor stack 点出这份拷贝的边界。',
      why: "赋值只复制 task_struct，不会复制父进程的内核栈。接下来还要更新身份字段、TSS 和段基址。",
      cite: 'kernel/fork.c:82；include/linux/sched.h:90,100-106（start_code/end_code/…、pwd/root/executable、close_on_exec、filp[NR_OPEN]、ldt[3]）；include/asm/system.h:16-20（get_base/set_base）；slot/pid 双标见文件头第 5 条',
      procs: { upsert: [
        { slot: 4, pid: 6, name: '/bin/sh（fork 出来的孪生 · 还没 execve）', state: 'UNINT',
          vm: { text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
                bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
                stack: { top: 0x04000000, size: 4096 } }, pages: [] }
      ] },
      current: 2
    },
    {
      no: 284, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 83, endLine: 92, expect: 'p->state = TASK_UNINTERRUPTIBLE;' },
      what: "设置子任务的 state、pid=6、father=4 和 counter 等字段。直到初始化结束前都不能调度。",
      why: "任务已经登记到 task[]，初始化期间保持 TASK_UNINTERRUPTIBLE。最后才写入 TASK_RUNNING。子任务清除 leader 标志，继承会话与控制终端。父 PID 是 4，父槽位是 2。",
      cite: "kernel/fork.c:83–92,132，include/linux/sched.h:19–23，kernel/sched.c:104–141",
      procs: { upsert: [{ slot: 4, pid: 6, name: '/bin/sh（fork 出来的孪生 · 还没 execve）', state: 'UNINT（:83 立起，:132 才放开）', fd: '继承父的 filp[]（帧 293 才加引用计数）' }] }
    },
    {
      no: 285, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 93, endLine: 98, expect: 'p->tss.back_link = 0;' },
      what: "初始化 TSS。esp0 取任务页顶，ss0 为 0x10，用户 EAX 固定为 0。",
      why: "子进程第一次被调度时，CPU 从 TSS 恢复寄存器。父进程从系统调用取得子进程 PID，子进程则从保存的用户现场取得 0。",
      cite: 'kernel/fork.c:93-98,69-72（形参顺序就是 system_call.s 压栈的顺序）、:133（return last_pid）；include/linux/sched.h:53-78（struct tss_struct 全文）；include/linux/sched.h:130（INIT_TASK 里 tss.esp0 同式）；include/asm/system.h:1-14（iret 降 CPL）',
      procs: { upsert: [{ slot: 4, pid: 6, name: '/bin/sh（fork 出来的孪生 · 还没 execve）', state: 'UNINT', fd: '继承父的 filp[]',
        vm: { text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
              bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
              stack: { top: 0x04000000, size: 4096 } }, pages: [] }] }
    },
    {
      action: "填写其他寄存器和 LDT 选择子。",
      no: 286, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 99, endLine: 113, expect: 'p->tss.ecx = ecx;' },
      what: ':99-113 把剩下十六个字段抄完：ecx/edx/ebx/esp/ebp/esi/edi 照形参；六个段寄存器全部 `& 0xffff`；ldt=_LDT(nr)；trace_bitmap=0x80000000。',
      why: "段选择子只保留低 16 位。槽 4 的 TSS 和 LDT 选择子分别为 0x60、0x68。trace_bitmap 中调试陷阱位是 0。",
      cite: 'kernel/fork.c:99-113；include/linux/sched.h:155-158（FIRST_TSS_ENTRY=4、FIRST_LDT_ENTRY=5、_TSS(n)、_LDT(n)）；boot/head.s:236-240（GDT 前三项）；kernel/sched.c:392-394（同样按"两项一任务"清空 GDT）；实测 tss.ldt=104=_LDT(4) 见 notes/2026-09-20-pid-vs-slot.md §3、§4#1',
      procs: { upsert: [{ slot: 4, pid: 6, name: '/bin/sh（fork 出来的孪生 · 还没 execve）', state: 'UNINT', fd: '继承父的 filp[]',
        vm: { text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
              bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
              stack: { top: 0x04000000, size: 4096 } }, pages: [] }] }
    },
    {
      action: "检查是否需要保存浮点协处理器状态。",
      no: 287, phase: 'hello', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 114, endLine: 115, expect: 'if (last_task_used_math == current)' },
      what: "若浮点单元上一次由当前任务使用，则执行 clts 和 fnsave。这里展示条件判断，不推断实际分支。",
      why: '为什么判的是"上一个用了浮点的任务"而不是"我用了浮点"：80387 是全机唯一一份，现场属于谁只有 CPU 知道，内核就用 last_task_used_math 这一个变量记着；要派生子任务时如果浮点单元归父进程所有，就得先在父这边 fnsave 出来，否则子的 tss.i387 是垃圾。fnsave 之前那句 clts 清 CR0.TS，是因为此时若 TS=1，一条浮点指令会先抛 int 7 而存不下现场。帧 120/121 里 head.s 置的 MP/EM 位就是这套机制的另一半。',
      cite: 'kernel/fork.c:114-115；include/linux/sched.h:42-51（struct i387_struct，7+20 个 long = 108B，正落在 TSS 末尾 :77）；kernel/system_call.s:162-169（math_state_restore/math_emulate 二选一）；boot/head.s:45-49,56-67'
    },

    /* ---------- 288–292：copy_mem 与页表复制 ---------- */
    {
      action: "调用 copy_mem，准备复制页表。",
      no: 288, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 116, expect: 'if (copy_mem(nr,p)) {' },
      what: '现场准备好了，:116 进 copy_mem(nr=4, p)。失败就走 :117-119：task[nr] 改回 NULL、把刚要的那页 free_page 还回去、返回 -EAGAIN —— 此刻还不存在"半死进程"要收拾。',
      why: "子进程先复制页表，共享映射的物理页。可写用户页被设为只读，后续写入可触发写时复制。",
      cite: 'kernel/fork.c:116-119；init/main.c:13-15；System.map copy_mem=0x7fa1 copy_page_tables=0x9a61'
    },
    {
      action: "检查父进程的代码段和数据段基址与限长。",
      no: 289, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 44, endLine: 51, expect: 'code_limit=get_limit(0x0f);' },
      what: 'copy_mem 先量尺寸：:44-45 取父进程 LDT 里代码段(0x0f)与数据段(0x17)的限长；:46-47 取两个段的基址；:48-49 要求基址必须相同（否则 panic("We don’t support separate I&D")）；:50-51 要求 data_limit>=code_limit。',
      why: '0x0f 与 0x17 是选择子的字面量，不是数组下标：TI=1（bit2）表示查 LDT，索引 = 选择子>>3，所以 0x0f→LDT[1]=代码段、0x17→LDT[2]=数据段，正好对上 p->ldt[1]/p->ldt[2]（LDT[0] 是空的 NULL 描述符）。get_limit() 在清单外的 include/asm/segment.h 里，它读的是描述符缓存还是内存里的表项其实无所谓 —— 这一段只把两个 32 位量取出来当参数用。/bin/sh 这边实测 a_text=0x41000、a_data=0x4000，change_ldt 当时算出的 code_limit=(0x41000+4095)&0xFFFFF000=**0x41000**（a_text 本来就页对齐，:159-160 用的实参是 a_text 而不是 text+data）、data_limit=0x4000000（:161 写死），两值都满足这里的两条前置要求。',
      cite: 'kernel/fork.c:44-51；fs/exec.c:159-161（code_limit/data_limit 的来历）；include/linux/sched.h:105-106（struct desc_struct ldt[3]）；实测 /bin/sh a.out 头（阶段 9 帧 264 的 cite）；System.map change_ldt=0xe359（static ⇒ 表里是 t 记号）'
    },
    {
      action: "为槽 4 设置段基址 0x10000000。",
      no: 290, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 52, endLine: 55, expect: 'new_data_base = new_code_base = nr * 0x4000000;' },
      what: '每个任务 64MB 私有空间：nr=4 ⇒ 基址 0x10000000。:53 记进 p->start_code，:54-55 set_base 把 ldt[1]/ldt[2] 的基址字段换成这个新值（限长还是从父进程拷来的那份）。',
      why: "每个槽位占 64 MB 线性地址空间。槽 4 的起点是 0x10000000，对应页目录项 64。图中逻辑地址仍从 0 起。",
      cite: 'kernel/fork.c:52-55；fs/exec.c:161；boot/head.s:205-208（pg_dir 只填了 4 项 = 16MB）；include/asm/system.h:16-20（set_base 改的是描述符第 24-31 位与 56-63 位）；mm/memory.c:169（copy_page_tables 为高段新建页表页）'
    },
    {
      action: "将线性地址换算为页目录项偏移。",
      no: 291, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'mm/memory.c', line: 150, endLine: 163, expect: 'int copy_page_tables(unsigned long from,unsigned long to,long size)' },
      what: '页表复制的算术前段：:158-159 要求 from/to 都 4MB 对齐；:160-161 `from_dir=(from>>20)&0xffc`、`to_dir=(to>>20)&0xffc` —— 直接把"页目录项的线性地址"算出来（因为 pg_dir 就在 0，且 0–16MB 恒等映射）；:162 把字节数换算成 4MB 段个数。',
      why: "目录索引为 address >>> 22，每项 4 B，所以相对页目录基址的字节偏移为 (address >>> 20) & 0xffc。64 MB 覆盖 16 项，仅为存在的页表建立副本。",
      cite: 'mm/memory.c:150-163；boot/head.s:205-208,216；System.map pg_dir=0x0 copy_page_tables=0x9a61'
    },
    {
      action: "复制已有页表，并将父子共享的用户页标成只读。",
      no: 292, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'vmem',
      procs: { upsert: [{slot: 2, pid: 4, pages: shared}, {slot: 4, pid: 6, pages: shared}] },
      src: { file: 'mm/memory.c', line: 169, endLine: 184, expect: 'if (!(to_page_table = (unsigned long *) get_free_page()))' },
      what: '内圈：给每个要复制的 4MB 段要一张新页表页（:169，并 :171 以 |7 写进目标目录项）；:172 `nr=(from==0)?0xA0:1024` —— 只有 from==0 那一段扫到第 160 项为止；:174-178 把父项搬过来并清掉 R/W 位；:179-184 只有 `this_page > LOW_MEM(1MB)` 的页才回写父项、才给 mem_map[] 加引用计数。',
      why: "这里只演示 shell 的正文首页和参数页。两页位于不同的 4 MB 区间，需要两张页表。父子指向相同页框并清除 R/W 位，后续写入可触发写时复制。",
      cite: "mm/memory.c:169–184，kernel/fork.c:56",
      phys: { upsert: [L011.freePages(9)] },
    },

    /* ---------- 293–296：fork 收尾，父子各自上路 ---------- */
    {
      action: "增加共享文件和 inode 的引用计数。",
      no: 293, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 121, endLine: 129, expect: 'for (i=0; i<NR_OPEN;i++)' },
      what: ':121-123 遍历子的 filp[20]（NR_OPEN=20，include/linux/fs.h:43），凡非空就把指向的 struct file 的 f_count++；:124-129 给 current 的 pwd、root、executable 三个 inode 各 i_count++。',
      why: '这一步才是"共享"真正的记账处：filp[] 数组本身在 :82 被整块拷过，父子各自的槽位指向同一张 struct file（fd 0/1/2 全都指向 tty0 那一张 filp），所以必须把这张 file 的引用计数抬起来，否则父进程 close 一次就会把子还在用的 file 结构释放掉。注意三个 inode 计数加的是 **current**（父）的而不是 p 的 —— 因为 :82 已经把同一批指针拷给了子，两边现在共享同一个对象，加一次等于加两倍？不是：i_count 记的是"有多少个 task_struct 引用它"，父子各算一个，而这三行只把 current 的三个加 1，正好补上子进程多出来的那一份。这三个 inode 实测是 pwd=**/usr/root(ino 406)**、root=**/(ino 1)**、executable=**/bin/sh(ino 6)** —— 前两个正是帧 299 那条目录链的起点与根，第三个马上要在帧 308 被 iput 掉换成 inode 2。',
      cite: 'kernel/fork.c:82,121-129；include/linux/fs.h:43（NR_OPEN=20）、:93-114（struct m_inode 的 i_count）、:116-122（struct file 的 f_count）；include/linux/sched.h:100-104（pwd/root/executable/filp）；实测 inode 1/406/6 表项 + /usr/root 的 i_nlinks=5（notes §2）；facts.js shInode.ino=6'
    },
    {
      action: "安装任务描述符并把 PID 6 置为可运行。",
      no: 294, phase: 'hello', tag: 'verified', focus: 'vmem',
      procs: { upsert: [{ slot: 4, pid: 6, state: 'RUN' }] },
      src: { file: 'kernel/fork.c', line: 130, endLine: 133, expect: 'set_tss_desc(gdt+(nr<<1)+FIRST_TSS_ENTRY,&(p->tss));' },
      what: ':130-131 把 TSS/LDT 两个描述符写进 GDT 的第 12、13 项（gdt+(nr<<1)+4 / +5，nr=**槽位** 4）；:132 `p->state = TASK_RUNNING;` —— 注释 do this last, just in case；:133 return last_pid。',
      why: '`gdt+(nr<<1)+FIRST_TSS_ENTRY` 的算术要按描述符个数算：nr=4 ⇒ +8+4 = 第 12 个描述符，字节偏移 12*8 = 96，选择子 = 96|0 = 0x60；LDT 是第 13 个 ⇒ 0x68。任务号 n 与选择子的通式就是 _TSS(n)=(n<<4)+(FIRST_TSS_ENTRY<<3)（include/linux/sched.h:159），n<<4 恰好等于"两项 16 字节"。这里的 nr 从头到尾是 **task[] 的下标**（帧 281 那个 4），不是 pid —— 同一个任务的 pid 是 6，它不进 GDT 半步；:133 返回的才是 pid。到这里 task[4] 才算在机器眼里存在 —— 在此之前它既不会被 schedule() 挑中（state 还不是 RUNNING），也没有可用的段描述符。',
      cite: 'kernel/fork.c:130-133；include/linux/sched.h:155-160；boot/head.s:236-240（GDT 头三项）；kernel/sched.c:392-394（sched_init 里同样的 gdt+2+FIRST_TSS_ENTRY 写法）；System.map gdt=0x5cb8；实测 _TSS(4)/_LDT(4) 用槽位：notes/2026-09-20-pid-vs-slot.md §3、§7#1'
    },
    {
      action: "父进程的 fork 返回值为 6。",
      focus: 'vmem',
      no: 295, phase: 'hello', tag: 'verified',
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 6 },
      src: { file: 'kernel/fork.c', line: 133, expect: 'return last_pid;' },
      what: 'sys_fork 的返回值：copy_process 返回 last_pid=**6**，system_call.s 把它写回**父进程**内核栈上的 eax 槽，随后 iret 回 ring3 ⇒ task[2]（pid 4）的 fork() 得到 6。子进程从来不"返回"，它是被 switch_to 用 TSS 直接恢复出来的，那份快照里 eax=0（:98）。',
      why: "父任务经系统调用返回路径恢复用户现场，子任务则由硬件任务切换直接恢复 TSS 中的用户现场。",
      cite: 'kernel/fork.c:98,133；kernel/system_call.s:94（call sys_call_table(,%eax,4)，表地址 System.map sys_call_table=0x1b020）、:101-128（ret_from_sys_call / restore_all）、:208-219（sys_fork=0x7862）；include/linux/sched.h:173-186（switch_to 的 ljmp）；include/unistd.h:62'
    },
    {
      no: 296, phase: 'hello', tag: 'inferred', focus: 'vmem',
      procs: { upsert: [{ slot: 2, pid: 4, state: 'WAIT（等待 hello）' }, { slot: 4, pid: 6, state: 'RUN' }] },
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 0 },
      src: { file: 'kernel/sched.c', line: 104, endLine: 141, expect: 'void schedule(void)' },
      what: "本次调度选择 task[4]。子进程从 TSS 恢复用户现场，看到 fork 返回 0。",
      why: '本帧标 inferred 的只有两处、且都是数值：(1) 谁先被挑中取决于 counter 的实际大小与 tick 时机，静态推不出，帧只按"子任务已 RUNNING，迟早轮到"讲；(2) 子进程恢复后的 EIP/ESP 是父进程陷入 int 0x80 那一刻的快照，ash 无符号 ⇒ 推不出具体地址。真实的线性地址空间此刻是 0x10000000 起（帧 290），面板按段内相对画。这一步之后 current=**4**（槽位号 —— switch_to 的参数就是它，帧 294 的 _TSS(4) 也是它；这个任务的 pid 是 6，不出现在这儿），接下来它要调 execve。',
      cite: 'kernel/sched.c:104-141；include/linux/sched.h:173-186（switch_to 的 ljmp 用 _TSS(nr)，nr 是槽位）；kernel/fork.c:98-113（被恢复的那批字段）；推定：调度时机与恢复后的 PC',
      current: 4
    },

    /* ---------- 297–305：do_execve 前半 —— namei、bread、a.out 头 ---------- */
    {
      no: 297, phase: 'hello', tag: 'verified', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'fs/exec.c', line: 182, expect: 'int do_execve(unsigned long * eip,long tmp,char * filename,' },
      what: "子进程通过 int 0x80 进入 do_execve。eip 参数指向内核栈上保存的用户现场。",
      why: "eip[0..4] 依次保存用户 EIP、CS、EFLAGS、ESP 和 SS。现在执行的是内核代码，当前 CS=0x08，保存的用户 CS=0x0F。",
      cite: 'fs/exec.c:182-184；kernel/system_call.s:233 附近（sys_execve 的宏展开）与 :80-94（压栈顺序）；kernel/fork.c:69-72（同一份快照的第二种解法）；include/unistd.h:71,87（__NR_execve=11 与 _syscall3 宏）',
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0xe512, EAX: 11 },
    },
    {
      action: "核对保存的用户 CS，清空临时参数页数组。",
      no: 298, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 195, endLine: 198, expect: 'if ((0xffff & eip[1]) != 0x000f)' },
      what: ':195-196 检查 eip[1]（也就是栈上那份 CS）低 16 位是不是 0x000f —— 不是就从内核态调了 execve，panic("execve called from supervisor mode")。:197-198 把 page[32]（MAX_ARG_PAGES）全清零。',
      why: "eip 指向内核栈中的用户返回现场。eip[1] 是保存的 CS，必须来自用户代码段。临时页数组清零后，copy_strings 才能判断某页是否已分配。",
      cite: 'fs/exec.c:195-198；fs/exec.c:39（`#define MAX_ARG_PAGES 32`，不在 config.h 里）；include/asm/system.h:1-14（0x0f/0x17 的字面量出处）；kernel/fork.c:106-107（同样按 0xffff 截段选择子）'
    },
    {
      action: "在 /usr/root 下找到 hello，对应 inode 2。",
      no: 299, phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 199, expect: 'if (!(inode=namei(filename)))' },
      what: 'namei(命令名)：文件名里没有斜杠 ⇒ 从 **pwd 起查**，而交互 shell 的 pwd 实测就是 `/usr/root`（inode 406、i_zone[0]=块 14045、i_size=304）。:107 用 `i_size / sizeof(struct dir_entry)` 算项数：本镜像是 MINIX **V1**，目录项 **16 字节**（include/linux/fs.h:36 `NAME_LEN 14` + 2 字节 inode 号），304/16 = **19 项**；逐个 match() 比名字，第 8 项（块内偏移 +112）实测就是 `02 00 68 65 6c 6c 6f 00…` = **ino 2、name="hello"**。命中后 iget(0x0301, 2) → read_inode 用 bread 把表项抄进内存 inode；找不到返回 NULL ⇒ :200 return -ENOENT。',
      why: '本帧的每个数都是直读镜像得到的（复算见 notes/2026-09-20-hello-phase-real.md §2）：/usr/root 目录块 14045 = 镜像偏移 0x400+14045*1024 = 0xdb7800，那条目录项在 0xdb7870；inode 2 的表项 = 0x3800+(2-1)*32 = **0x3820**（=14368），read_inode 算的块号是 `2 + s_imap_blocks(3) + s_zmap_blocks(8) + (2-1)/32` = **块 13**，表项在该块内第 1 格。旧帧那句"在 /bin 目录块 784 的 1024B 里比 30B 目录项、推定 inode 55"整条作废：/bin 是 inode 3、块 784、i_size=880=**55 项×16B**，55 项里**没有** hello，且 `ls /bin/hello` 实跑回 `ENOENT` —— hello 从来就不在 /bin。30/32 字节那套是 MINIX V2/V3（magic 0x2468/0x2DF5），本盘 magic 0x137F 属 V1。',
      cite: '实测：fs/exec.c:199-200；fs/namei.c:63-77（match，`len > NAME_LEN` 直接判失败）、:92-150（find_entry 逐级比目录项）；fs/inode.c:294-313（read_inode 的 block 算法）——三文件均未登记进 sources.js，行号只写在这里；镜像直读 inode 1/2/3/406 表项与块 659/784/14045；System.map namei=0xfc83 iget=0xba84 bread=0xc5fe。唯一没实测的是 ash 交给 execve 的字符串到底是 `hello` 还是 `./hello`（ash 无符号），两种写法都落在同一张目录项上、走同一条 namei 路径。',
      disk: { op: 'buffer', kernelDev: 0x0301, block: 14045, lba: 2 + 14045 * 2, count: 2, inode: 406, zoneIdx: 0,
              note: 'bread(inode->i_dev, 14045)：/usr/root（inode 406）i_zone[0]，19 个 16B 目录项里第 8 项 = "hello"→inode 2；镜像偏移 0xdb7800，命中处 0xdb7870。随后 iget 再 bread(13) 取 inode 2 的表项（偏移 0x3820）' }
    },
    {
      no: 300, evidence: 'example', phase: 'hello', tag: 'inferred', focus: 'disk',
      src: { file: 'fs/exec.c', line: 201, endLine: 202, expect: 'argc = count(argv);' },
      what: "count() 分别计算 argv 与 envp 中的非空指针数。示例取 argc=1、envc=1。",
      why: "这里用 hello 和 HOME=/usr/root 举例。init 传给登录 shell 的环境可以从源码读出，shell 传给 hello 的完整环境没有实跑记录。",
      cite: 'fs/exec.c:75-79,201-202,262-263,311-312；init/main.c:162-166（argv_rc/envp_rc 与 argv/envp 四个字面量的长度，阶段 8 已实测；交互 shell 那份是 `"-/bin/sh"` + `"HOME=/usr/root"`）；System.map 有 `0000e0f8 t count`（static 记号 t，位置正落在 create_tables=0xdf9d 与 copy_strings=0xe14e 之间 ⇒ 就是 fs/exec.c:75 那个）'
    },
    {
      action: "检查 hello 的文件类型和执行权限。",
      no: 301, evidence: 'bytes', phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 205, endLine: 220, expect: 'if (!S_ISREG(inode->i_mode)) {' },
      what: '可执行性三连判，全部拿实测值走一遍：:205 `S_ISREG(0x81cf)` —— 0x81cf & S_IFMT(0170000=0xF000) = 0x8000 = S_IFREG ✓ 普通文件；:209-211 i_mode 里没有 S_ISUID(04000)/S_ISGID(02000) ⇒ e_uid/e_gid 就取 current 的 0/0；:212 `current->euid(0) == inode->i_uid(0)` ⇒ `i >>= 6`，0x81cf>>6 = 0x207，bit0=1 ⇒ :216 那个"既没执行位又非 root"的失败条件不成立，通过。',
      why: '右移的把戏是把 9 个权限位里"跟我有关的那一组"挪到最低位再看 bit0 —— 与 include/sys/stat.h:30 的 S_ISREG、:36-40 的 S_IRWXU 配合，等价于 access(x)。hello 的 0x81cf = 0o100717：owner=rwx、group=--x、other=rwx，所以 0.11 的 `ls -l` 把它渲染成 **`-rwx--xrwx`**（实跑 `ls -l hello` 的原文就是 `-rwx--xrwx   1 root     root        20591 Nov 13  2004 hello`）—— 别按"标准 -rwxr-xr-x"去猜，那是把 MINIX V1 磁盘 mode 位义与 VFS 位义混为一谈的结果。i_gid 在磁盘表项里只占 **1 字节**（i_uid 占 2 字节，include/linux/fs.h:83-91 的 struct d_inode）⇒ 手解表项时别按 16 位读 gid。另一处要改口：:216-219 失败时给的返回值是 **-ENOEXEC**（源码如此），不是旧帧写的 -EACCES；:221 的 bread 失败才给 -EACCES —— 也就是说"能不能执行"和"读得到读不到"是两次独立失败、两个不同的 errno。',
      cite: 'fs/exec.c:205-220；include/sys/stat.h:20-40（S_IFMT/S_IFREG/S_ISUID/S_ISREG，未登记进 sources.js）；include/linux/fs.h:83-91（struct d_inode：i_mode/i_uid 各 2B、i_gid/i_nlinks 各 1B、i_zone[9]）；实测：镜像 inode 2 表项 @0x3820（mode cf 81、uid 00 00、gid 00、size 6f 50 00 00、mtime 49 fc 95 41、nlink 01）、实跑 `ls -l hello` 输出（notes/2026-09-20-qemu-boot-log.md §5）',
      disk: { op: 'buffer', kernelDev: 0x0301, block: 13, lba: 2 + 13 * 2, count: 2, inode: 2,
              note: 'inode 2 的表项在镜像偏移 0x3800+(2-1)*32 = 0x3820（read_inode 走的是 bread(块 13)，表项在块内第 1 格）；实测 mode=0x81cf uid=0 gid=0 size=20591 nlink=1 mtime=1100348489' }
    },
    {
      no: 302, evidence: 'bytes', phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 221, expect: 'if (!(bh = bread(inode->i_dev,inode->i_zone[0]))) {' },
      what: "bread 取 inode 2 的第 0 块（zone 687）。缓存未命中才需要请求磁盘数据。",
      why: "ZMAGIC 的 N_TXTOFF 为 1024 B。文件头占用首块，正文从文件块 1 开始。",
      cite: 'fs/exec.c:221-225；include/a.out.h:6-15,40,42-45,93；fs/buffer.c:270-292（bread）、:37-51（get_hash_table）；System.map bread=0xc5fe getblk=0xc253；实测：zone 687 = 镜像偏移 0xac000 的头 32B（notes §2）；对照实测 /bin/sh 的头在块 822（阶段 9 帧 264 cite）',
      disk: { op: 'buffer', kernelDev: 0x0301, block: 687, lba: 2 + 687 * 2, count: 2, inode: 2, zoneIdx: 0,
              note: 'bread(hello, i_zone[0]=687) → 该块头 32B 就是 struct exec（ZMAGIC 0413、text 12288、data 4096、bss 0、syms 1692、entry 0）；镜像偏移 0xac000；lba=2+2N（分区起始扇区 2，1 块=2 扇区）' }
    },
    {
      action: "读取 hello 的 a.out 头，入口偏移为 0。",
      no: 303, evidence: 'bytes', phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'include/a.out.h', line: 6, expect: 'struct exec {' },
      what: '这 32 字节的头就是 a.out 的全部元数据，hello 的八个字段实测：a_magic=ZMAGIC(0413=267)、a_text=**12288**、a_data=**4096**、a_bss=**0**、a_syms=**1692**、a_entry=**0**、a_trsize=0、a_drsize=0；i_size=20591 ⇒ **21 块**（7 个直接区 + 间接块 672 里的 14 个）。段排布：头 [0,1024) / text [1024,13312) / data [13312,17408) / syms [17408,19100) / strtab [19100,20591) —— `1024+12288+4096+1692+1491 = 20591` 分毫不差。',
      why: "此时读到的是将要装入的布局。旧地址空间要到第 308 步才拆除。a_entry=0 是段内偏移。",
      cite: 'include/a.out.h:6-15（八字段）、:27（ZMAGIC 0413）、:40,42-45（_N_HDROFF/N_TXTOFF）、:93（SEGMENT_SIZE 1024）；fs/exec.c:299-309（三条检查）；实测：zone 687 头 32B、间接块 672 内容 673..686、21 块拼接 == i_size、strtab 首 4B=1491（notes §2）；对照 /bin/sh 实测头 0x41000/0x4000/0x1bb8/0 且 a_syms=0（已 strip）',
    },
    {
      action: "排除 #! 解释器脚本分支。",
      no: 304, phase: 'hello', tag: 'verified',
      src: { file: 'fs/exec.c', line: 226, endLine: 226, expect: "if ((bh->b_data[0] == '#') && (bh->b_data[1] == '!') && (!sh_bang)) {" },
      what: '脚本壳判定：块 0 的头两个字节是 "#!" 才进 :227-297 那一大段解释器分支（解析出 interp、把 filename/i_arg/i_name 依次 copy_strings 进参数页、然后 iput 掉脚本 inode、namei 解释器、`goto restart_interp` 重来一遍）。hello 头块前 8 字节实测 `0b 01 00 00 00 30 00 00` —— 首字节 0x0B 不是 `#`(0x23)，:298 `brelse(bh)` 把缓冲头放回去，直接进 :299 的正式校验。',
      why: "本次 execve 的文件是二进制程序。先前 init 执行的同样是 /bin/sh，脚本 /etc/rc 作为标准输入交给 shell。两个过程都不需要内核处理 #!。",
      cite: "fs/exec.c:226–298，init/main.c:179–184",
    },
    {
      action: "校验可执行文件长度、段大小和正文偏移。",
      no: 305, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 299, endLine: 309, expect: 'if (N_MAGIC(ex) != ZMAGIC || ex.a_trsize || ex.a_drsize ||' },
      what: '正式校验三连，hello 的实测值全过：:299 N_MAGIC=0413=ZMAGIC ✓、a_trsize=a_drsize=0 ✓、a_text+a_data+a_bss = 12288+4096+0 = **16384** ≤ 0x3000000 ✓、i_size **20591** ≥ a_text+a_data+a_syms+N_TXTOFF = 12288+4096+1692+1024 = **19100** ✓；:305-309 N_TXTOFF(ex)=1024 恰好等于 BLOCK_SIZE ✓。',
      why: ':300 那个 0x3000000 上限是"别超过 48MB"，因为数据段限长固定 0x4000000 且段尾要留 32 页参数区（MAX_ARG_PAGES*4096=0x20000）：48MB+16MB=64MB 正好把段撑满。N_TXTOFF 只可能取 SEGMENT_SIZE 对齐后的 1024 或 sizeof(struct exec)=32（:40,42-45 的三目），而 0.11 只接受前者 —— 也就是说它**不接受 OMAGIC/NMAGIC** 那两种头，链接器必须按 1KB 对齐吐正文；实测 /usr/root/hello.o（ino 432、156 B）就是 OMAGIC 0407 的 `.o`，在这道关口上直接 -ENOEXEC，只有 `gcc -o hello hello.o` 出来的那份才可执行。这一帧同时解释了帧 316 里 do_no_page 那句 `block = 1 + tmp/BLOCK_SIZE` 为什么有个 +1：文件块 0 整个是头的家，正文从块 1 开始。',
      cite: 'fs/exec.c:299-309；include/a.out.h:18,23,27,40,42-48（N_MAGIC/OMAGIC/ZMAGIC/_N_HDROFF/N_TXTOFF/N_DATOFF）；fs/exec.c:39（MAX_ARG_PAGES=32）；BLOCK_SIZE=1024 在 include/linux/fs.h:49；实测：hello 头八字段 + hello.o(ino 432) 的 OMAGIC 头（notes §2）',
    },

    /* ---------- 306–311：参数页、换 LDT、建栈 ---------- */
    {
      action: "准备复制参数与环境字符串。",
      no: 306, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'fs/exec.c', line: 310, endLine: 317, expect: 'if (!sh_bang) {' },
      what: ':310-317 非 #! 路线的参数搬运：p 现在停在 0x20000-4（do_execve 开头 :193 算的 PAGE_SIZE*MAX_ARG_PAGES-4，减去 :333 才加回段基址），先 copy_strings(envc,envp,...) 再 copy_strings(argc,argv,...)，任何一次返回 0 就是 -ENOMEM。',
      why: "从高地址向低地址复制。先复制的环境字符串在高处，参数字符串在更低的位置。临时区大小为 32 页，change_ldt 将其映射到段尾。",
      cite: 'fs/exec.c:39（MAX_ARG_PAGES=32）,193,310-317,333；System.map copy_strings=0xe14e（static ⇒ 表里是 t 记号）'
    },
    {
      action: "从页顶向下复制字符串，本例仅使用 page[31]。",
      no: 307, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'fs/exec.c', line: 132, endLine: 146, expect: 'while (len) {' },
      what: 'copy_strings 的内圈：:133 三个自减把指针往回退一格，:134-145 每当跨进新的一页就 `page[p/PAGE_SIZE] = get_free_page()`，:146 一字节一字节 *(pag+offset)=get_fs_byte(tmp) 拷进去。len 是"含结尾 NUL"的长度（:124-127 那个 do-while 先加再判）。',
      why: "以 hello 和 HOME=/usr/root 为例，含两个 NUL 共 21 B，只分配 page[31]。示例页框为 0xFF6000，稍后将映射到线性 0x13FFF000。",
      cite: 'fs/exec.c:124-146；kernel/system_call.s:89-93；mm/memory.c:63-83；帧内页框号沿用面板约定（文件头第 4 条）',
      phys: { upsert: [L011.freePages(10)] },
    },
    {
      action: "替换可执行文件并释放旧页表。",
      no: 308, phase: 'hello', tag: 'verified', focus: 'mem',
      phys: { upsert: [L011.freePages(10, 2)] },
      procs: { upsert: [{slot: 4, pid: 6, name: '/usr/root/hello（装入中）', vm: null, pages: []}] },
      src: { file: 'fs/exec.c', line: 319, endLine: 329, expect: 'if (current->executable)' },
      what: ':319-321 把旧 executable（/bin/sh 的 inode 6）iput 掉、换上 hello 的（inode 2，帧 299 起的那个）；:322-323 32 个信号处理器全清 NULL；:324-327 按 close_on_exec 位图关掉标了 FD_CLOEXEC 的 fd，然后位图清零；:328-329 free_page_tables 两次，把旧的代码段与数据段页表全拆掉。',
      why: "旧页表页可以回收。与父进程共享的页框在引用计数降到 1 时仍然保留，只有降到 0 才能重用。",
      cite: 'fs/exec.c:319-329；mm/memory.c:105-145（free_page_tables）；include/linux/sched.h:103（close_on_exec）；kernel/fork.c:121-129（帧 293 的对称操作）；facts.js shInode.ino=6'
    },
    {
      action: "重设段限长，保持槽 4 的线性基址。",
      no: 309, phase: 'hello', tag: 'verified', focus: 'vmem',
      procs: { upsert: [{slot: 4, pid: 6, vm: helloVM}] },
      src: { file: 'fs/exec.c', line: 154, endLine: 169, expect: 'static unsigned long change_ldt(unsigned long text_size,unsigned long * page)' },
      what: 'change_ldt(ex.a_text=12288, page)：code_limit = (12288+4096-1)&0xFFFFF000 = **0x3000**（12288 本来就页对齐，所以等于 a_text）；data_limit 固定 0x4000000；:162-167 把 current->ldt[1]/[2] 的基址原样写回、限长改成新值；:169 一句内联汇编 `pushl $0x17 / popl %fs` 强制 FS 指向新数据段。',
      why: "段基址仍为 0x10000000。代码段限长取整到页，数据段限长为 64 MB。重载 FS 后使用新的数据段描述符。",
      cite: 'fs/exec.c:154-176,333；mm/memory.c:49-50（CODE_SPACE 的定义就写在 mm 里，include/linux/mm.h 只有 10 行、没这个宏）、:252（唯一使用者 do_wp_page）；include/asm/system.h:16-20；kernel/system_call.s:89-93；System.map change_ldt=0xe359（static）；实测 hello 头 a_text=12288/a_data=4096（notes §2）'
    },
    {
      no: 310, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'vmem',
      phys: { upsert: [L011.freePages(10, 1)] },
      procs: { upsert: [{slot: 4, pid: 6, pages: [argPage]}] },
      src: { file: 'fs/exec.c', line: 170, endLine: 176, expect: 'data_base += data_limit;' },
      what: "change_ldt 只挂回非空参数页。page[31] 对应逻辑 0x03FFF000，线性 0x13FFF000。",
      why: "put_page 在目录项缺失时申请页表页，写入 page | 7 后返回物理页地址。这里复用一张释放的页表页，不复制参数内容。",
      cite: 'fs/exec.c:170-176,333；mm/memory.c:197-219（put_page）；boot/head.s:205-208（页目录只 4 项这件事在 >16MB 的段上由 :199-202 现场新建页表页补足）；System.map put_page=0x9b9b'
    },
    {
      action: "建立用户栈，栈顶指向 argc。",
      no: 311, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 51, endLine: 58, expect: 'sp = (unsigned long *) (0xfffffffc & (unsigned long) p);' },
      what: 'create_tables：:51 把 p 对齐到 4 字节；:52-55 从顶端往下依次腾出 envp[envc+1] 与 argv[argc+1] 两块指针数组，记下两个数组的起始地址；:56-58 依次压回 envp、argv、argc —— 于是栈顶（最低地址）那个字就是 argc，正是 C 的 main(argc, argv, envp) 约定。',
      why: "示例 argc=1、envc=1。两组以 NULL 结尾的指针数组占 4 个字，再压入 3 个字。返回的 sp 指向 argc，sp+4 和 sp+8 分别存放 argv 与 envp。",
      cite: "fs/exec.c:46–70,334，第 300 步的参数示例",
    },

    /* ---------- 312–314：写回 task_struct 的六个字段，返回用户态 ---------- */
    {
      action: "记录正文与数据边界、初始堆顶和用户栈页。",
      no: 312, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 335, endLine: 340, expect: 'current->brk = ex.a_bss +' },
      what: ':335-337 一行三赋值（从里往外算）：end_code = a_text = **12288**；end_data = a_text+a_data = **16384**；brk = end_data + a_bss = **16384**（hello 的 a_bss 实测就是 0）。:338 start_stack = p & 0xfffff000（p 是 create_tables 返回的新 sp）。:339-340 euid/egid ← 帧 301 算出的 e_uid/e_gid = **0/0**（root 执行 root 的文件，没 setuid）。',
      why: '三个数全来自实测头（zone 687 的 32B），不是构造的：a_bss=0 让 brk 与 end_data 完全重合 —— 也就是说 hello **没有**未初始化数据区，gcc 1.40 那套 printf 的静态缓冲是**带初值的 .data**（实测数据段 +0x18/+0x1C，即 vaddr 0x3018/0x301C，分别存着缓冲指针 0x34C0 与长度 1024），所以 a_data 有整整 4096B 而 a_bss 是 0。界限 end_data=16384 直接决定帧 315/316 那条"tmp < end_data 就从文件读、否则给全零页"的分流：vaddr 0x3000 那一页（data）算"在文件里"，也是 bread_page 拽进来的（文件块 13..16 = zone 679..682）。brk 只是将来 brk(2) 的起点。对照：/bin/sh 那次是 end_code=0x41000、end_data=0x45000、brk=0x46bb8（阶段 9 实测头算出来的）。',
      cite: 'fs/exec.c:335-340,375-376；mm/memory.c:375-378；实测：hello 头八字段 + 数据段头 32B（notes §2、§6）；阶段 9 帧 264 的 /bin/sh a.out 头'
    },
    {
      action: "数据段末端恰好页对齐，无需补零。",
      no: 313, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 341, endLine: 343, expect: 'i = ex.a_text+ex.a_data;' },
      what: ':341-343 `i = a_text+a_data; while (i&0xfff) put_fs_byte(0,(char*)i++);` —— 本意是把 end_data 到下一个页边界之间的每一字节写 0。**对 hello 一次都不执行**：i=16384，16384 & 0xfff = 0，循环条件当场为假。旧帧说的"0x100–0xFFF 那 3840 字节被抹平"是按推定头 a_text=0x100 算的，已作废。',
      why: "本例数据末尾恰好页对齐。若末页不满，do_no_page 按页首计算 tmp，末尾超出文件有效数据的部分需要清零。",
      cite: 'fs/exec.c:341-343；mm/memory.c:274-280（get_empty_page）、:366-378（do_no_page 的 !executable||tmp>=end_data 分支）；include/asm/system.h:45-52（put_fs_byte）；实测：hello a_text+a_data=16384、/bin/sh = 0x45000（notes §2）'
    },
    {
      no: 314, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 344, endLine: 345, expect: 'eip[0] = ex.a_entry;' },
      what: "内核写回用户 EIP=0 和新 ESP，iret 返回用户态。下一步首次取指。",
      why: "示例中 0x1FFFC − 21 = 0x1FFE7，加 0x3FE0000 后为 0x3FFFFE7。向下对齐至 0x3FFFFE4，再减去 7 × 4 B，得到 ESP=0x03FFFFC8。实际参数环境未核实。",
      cite: 'fs/exec.c:333-346；kernel/fork.c:69-72（同一份快照的字段顺序）；kernel/system_call.s:80-94,101-128；System.map sys_execve=0x7854 do_execve=0xe512；实测 hello 正文首 24B（notes §2）',
      regs: { CS: 15, SS: 23, DS: 23, ES: 23, FS: 23, GS: 23, EIP: 0, ESP: 0x03ffffc8, EAX: 0 },
      procs: { upsert: [{ slot: 4, pid: 6, name: '/usr/root/hello', state: 'RUN', fd: 'tty0 ×3' }] },
    },

    /* ---------- 315–317：第一条指令就缺页，正文按页从盘上拽进来 ---------- */
    {
      no: 315, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, EIP: 0, ESP: 0x03ffffc8 },
      regs: { CS: 8, SS: 16, DS: 16, ES: 16, FS: 16, ESP: null, EIP: 0xa1f2, EAX: null, CR2: 0x10000000 },
      src: { file: 'mm/memory.c', line: 366, endLine: 374, expect: 'void do_no_page(unsigned long error_code,unsigned long address)' },
      what: "首次取指触发缺页。槽 4 的段基址 0x10000000 加 EIP 0，得到 CR2=0x10000000，页目录索引 64。",
      why: "参数页已在段尾，正文还未映射。错误码 bit 0 为 0 表示页不存在，为 1 表示保护冲突。bit 1 区分读和写。这里是用户态读取不存在的页。页故障属于 fault，返回时重试出错指令，与门类型无关。do_no_page 对齐线性地址并减去 start_code，得到 tmp=0。",
      cite: 'mm/memory.c:366-374、:247（do_wp_page，另一支）；mm/page.s:12-40（page_fault 汇编：CR2 读法、bit0 分流、call do_no_page/do_wp_page —— 该文件未登记进 sources.js）；kernel/traps.c:57,199（声明与 set_trap_gate(14,&page_fault)，同样未登记）；boot/head.s:88-95（256 个门里第 14 号原本指向 ignore_int，trap_init 才换成真的）；System.map do_no_page=0xa1f2 page_fault=0xa5a4'
    },
    {
      no: 316, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'mm/memory.c', line: 375, endLine: 387, expect: 'if (!current->executable || tmp >= current->end_data) {' },
      what: "tmp=0，跳过 ZMAGIC 头，正文从文件块 1 开始。bread_page 取四个 1 KB 块填入一页。",
      why: "按没有可共享页的路径演示。bmap 将文件块 1–4 映射到 zone 662–665，覆盖 LBA 1326–1333。缓存是否命中决定是否实际读盘。",
      cite: 'mm/memory.c:375-387、:345-364（share_page 与 :351 那道 i_count<2）；fs/buffer.c:299-318（bread_page：getblk/ll_rw_block/wait_on_buffer/COPYBLK/brelse）；fs/inode.c:72-143（_bmap/bmap：块 0–6 直达 i_zone[]、7–518 走一级间接 i_zone[7]、再往上二级 i_zone[8]，未登记进 sources.js）；include/a.out.h:40,42-45；实测 inode 2 的 i_zone[0..6]=687,662,663,664,665,670,671、i_ind=672（notes §2）；System.map bmap=0xb710 bread_page=0xc696 getblk=0xc253',
      disk: { op: 'buffer', kernelDev: 0x0301, block: 662, lba: 1326, count: 8, inode: 2, zoneIdx: 1,
              note: '文件块 1–4 → 分区块 662–665 → 示例正文页框 0xFF7000' },
      phys: { upsert: [L011.freePages(10)] },
    },
    {
      no: 317, evidence: 'example', phase: 'hello', tag: 'verified', focus: 'vmem',
      phys: { upsert: [L011.freePages(11)] },
      regs: { EIP: 0x9b9b },
      src: { file: 'mm/memory.c', line: 388, endLine: 394, expect: 'i = tmp + 4096 - current->end_data;' },
      what: "put_page 把正文首页映射到线性 0x10000000，写入 PTE = page | 7。",
      why: "目录索引 64，页表索引 0。若缺少页表则先申请一页，分配失败返回 0。函数直接写入映射并返回 page。低三位表示存在、可写、用户可访问。text 是段用途，A/D 位未作实测。异常返回后 CPU 重新取指，后续用户指令和其他按需调页从略。",
      cite: 'mm/memory.c:388-397,197-219；fs/exec.c:341-343（帧 313 是同一类"补齐零"的手法，方向相反）；实测：hello 的 text+data=16384 页对齐 ⇒ i 为负、清零循环不执行；页框号沿用面板约定（文件头第 4 条）；System.map put_page=0x9b9b get_free_page=0x986b',
      procs: { upsert: [{slot: 4, pid: 6, pages: [textPage, argPage]}] },
    },

    /* ---------- 318–319：write(1,...) 一路走到显存 ---------- */
    {
      no: 318, phase: 'hello', tag: 'inferred', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'kernel/chr_drv/tty_io.c', line: 291, expect: 'int tty_write(unsigned channel, char * buf, int nr)' },
      what: "write(1, buf, 14) 经字符设备分派到 tty_write(0, buf, 14)。",
      why: "1 是标准输出的文件描述符。它指向 /dev/tty0，次设备号 0 选择 tty_table[0]。示例按 libc 缓冲区 0x34C0 传参。输出行的 13 个可见字符加 LF 共 14 B，ONLCR 使队列接收 CR 和 LF，共 15 B。",
      cite: "kernel/chr_drv/tty_io.c:54,61,291–327，fs/read_write.c:83–96 与 fs/char_dev.c:21–24,85–103（历史源码核查记录）",
      disk: 'clear',
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0x15857, EAX: 4, EBX: 1, ECX: 0x34c0, EDX: 14 },
    },
    {
      action: "con_write 把 Hello, world! 写入 VGA，光标移至下一行。",
      no: 319, evidence: 'record', phase: 'hello', tag: 'verified', focus: 'vga',
      regs: { EIP: 0x15a88 },
      src: { file: 'kernel/chr_drv/console.c', line: 452, endLine: 466, expect: 'GETCH(tty->write_q,c);' },
      what: "tty_table[0] 的 con_write 将 13 个可见字符逐一写入 VGA，再处理 CR、LF。第 10 行显示 Hello, world!，光标落到第 11 行行首。",
      why: "con_write 向 VGA 文本显存写字符与属性，每格 2 B。CR 将列号归零，LF 进入下一行。这一帧停在输出完成时，后续的进程退出和回收不在本动画范围。",
      cite: 'kernel/chr_drv/console.c:445-472,64-77（static attr）,107-130（scrup）,204-232（lf/cr）,617-640（con_init）；kernel/chr_drv/tty_io.c:51-64（tty_table[0].write = con_write）；include/linux/tty.h:24-30（GETCH/CHARS）；实测：屏幕原文（notes/2026-09-20-qemu-boot-log.md §3、§5）、显存 0xB8000 + (row*80+col)*2（facts.js mem.VIDEO_MEM=0xb8000）、hello 正文 `_exit` 桩 @0xE20（notes §2）；System.map con_write=0x15a88 do_exit=0x90fe',
      vga: { put: 'Hello, world!\r\n' }
    }
  );
})();
