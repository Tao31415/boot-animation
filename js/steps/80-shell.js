// 阶段 9：shell 读一行命令（步号 264–279，共 16 帧）
//   read(0,buf,n) → sys_read → rw_char → tty_read → 队列空 → interruptible_sleep_on → schedule()
//   → （task[0] 在 pause() 里空转）→ IRQ1 把扫描码变 ASCII 填 primary 队列 → 中断尾巴上的
//   copy_to_cooked 逐字符规范 + 回显 → 回车把 secondary.data 置 1 并提交这一行 → wake_up
//   → tty_read 逐字节 put_fs_byte 拷出 6 字节 → shell 判定 "hello" 是外部命令，决定 fork+execve。
//
// 本阶段的事实来源全部是 HIT-OSLab 这棵 20110823 树，它和早期 linux-0.11 有三处**写法不同**，
// 帧表按这棵树写：
//   1) tty_read 里不是 sleep_on(&tty->secondary.read_q)，而是 sleep_if_empty(&tty->secondary)
//      → interruptible_sleep_on(&queue->proc_list)（tty_io.c:122-128）。等待队列字段叫 proc_list。
//   2) sleep_on/wake_up 不在 include/asm/system.h 里（那文件只有 gate/段描述符宏），
//      它们是 kernel/sched.c:151-194 的函数，声明在 include/linux/sched.h:147-149。
//   3) 规范队列叫 tty->secondary（不是 secondary.read_q），"行"的计数是 tty_queue.data，
//      1024 字节的环由 include/linux/tty.h:14 的 TTY_BUF_SIZE 决定（没有 TTY_READ_Q_SIZE/NR_CHARS）。
// 另外：keyboard.S / linux/tty.h / fs/read_write.c 不在 src.file 允许清单或 sources.js 登记表里，
// 所以它们的结论一律挂在清单内文件的对应行上，原文行号写进 cite。

(function () {
  'use strict';
  var S = window.L011.STEPS;

  // /bin/sh 的 a.out 头是从镜像直读的（inode 6，zone 822 @ 0xCDC00，用 facts.js 的 fs 布局算偏移）：
  //   a_magic=0413(ZMAGIC) a_text=0x41000(266240) a_data=0x4000(16384) a_bss=0x1bb8(7096)
  //   a_syms=0 a_entry=0 a_trsize=0 a_drsize=0
  // fs/exec.c:154-177 change_ldt 与 :336-338（end_code/end_data/brk/start_stack）把它翻译成逻辑地址：
  // text 0..0x41000、data 0x41000..0x45000、bss 0x45000..0x46BB8（=brk），
  // 用户栈在数据段限长 0x4000000 往下的 32 页参数区里：:193 的 p=0x1FFFC 经 :311-312 退到 0x1FFE8
  // （"-/bin/sh" 9B + "HOME=/usr/root" 15B），:333 那句 `p += change_ldt(...)-0x20000`（是 +=）把它抬到
  // 段基相对 0x3FFFFE8，create_tables:51-58 再退 7 个字 ⇒ **execve 入口 ESP=0x3FFFFCC**、
  // start_stack=0x3FFFF000；帧 264/276 显示的 0x3FFFFC0 是"ash 又压了一层"之后的值。
  //
  // 顶栏的特权级在本阶段换过三次，规则与第 8 阶段一致（kernel/fork.c:94-95 `esp0=PAGE_SIZE+(long)p`、
  // `ss0=0x10` ⇒ ring3→ring0 必换栈）：
  //   · 264–267：shell 自己在内核里（tty_read / sleep_if_empty）⇒ CS=0x08、SS=0x10、
  //     ESP 在它那张 task_struct 页的内核栈上。这一页现在是 **0x402000**（槽位 2 的那页：阶段 8 帧 239 给 rc shell
  //     要来的那页，rc shell 死后被登录 shell 复用，实测连 task_struct 的地址都复用了 —— notes §4#5），
  //     页顶 esp0=0x403000，往下数：iret 帧 0x402FEC → 6 次 push 0x402FD4 → call 0x402FD0 → 函数体 0x402F94。
  //     （旧版写的 0x403000/0x404000 是"池底还在 0x403000"那版底图的产物，已整体下移 0x1000。）
  //   · 268–272：键盘中断。它打断的是 **task[0]（idle 正在 pause()/schedule() 里）**，ring0→ring0 不换栈，
  //     所以 ESP 跳到 init_task 那一页：System.map init_task=0x1b140 ⇒ 页顶/esp0=0x1c140 往下数。
  //   · 273–275：shell 被唤醒，回到自己的内核栈；276 起 iret 回 ring3 ⇒ SS=0x17 + 用户 ESP/EBP。
  //   EFLAGS 全阶段只有一格是 0x2：帧 267 站在 sleep_if_empty 的 cli()…sti() 窗口里（tty_io.c:124,127）。
  //   int 0x80 是 set_system_gate 装的 type=15 ⇒ 32 位**陷阱门**，CPU 进门不清 IF，system_call.s
  //   自己也没有 cli（这棵树里 :83 是 `push %ds`），所以其余内核帧仍是 0x202。
  //
  // slot 与 pid 是两个字段（实测，见阶段 8 文件头第 0 条与 notes/2026-09-20-pid-vs-slot.md）：
  // 本阶段的登录 shell 是 **slot 2 / pid 4**（旧版按槽位写成 pid 3，那个 3 在真机上是 /etc/update 的 pid）；
  // 帧顶层 `current:` 一律填 **slot**（merge.js:174 只认 f.current，写在 procs 里的 current 不生效）。
  var PAGES_USED = 6;      // 进本阶段时全池累计已占页数，见下面 poolAt 的注释
  // 锚点是全量快照，phases.js 的 KERNEL_MEM 把池底画回 0x400000；这里按台账抬到真实位置：
  // 0x400000=task[1] 页、0x401000=init 段页表（阶段 7）、0x402000=task[2] 页、0x403000=它的段尾页表、
  // 0x404000=它的 argv/envp 页、0x405000=/bin/sh 正文页 0（帧 263 之后第一条取指缺页要的那页）⇒ 池底 0x406000。
  // 台账不含 /etc/update（slot 3/pid 3）那 3 页 —— 它的 fork/execve 没逐帧画，阶段 8 帧 258 已交代。
  function poolAt(k) {
    var st = 0x400000 + k * 4096;
    var base = L011.KERNEL_MEM, out = [], i, r;
    for (i = 0; i < base.length; i++) {
      r = base[i];
      if (r.name === 'free-pages') {
        r = { name: 'free-pages', start: st, size: 0x1000000 - st, color: 'free',
              label: '空闲页框（get_free_page 从这里出）· 自 0x400000 起累计已发出 ' + k + ' 页',
              from: 'mem_init + fork/execve/缺页取页' };
      }
      out.push(r);
    }
    return out;
  }
  var SH_VM = {
    text: { start: 0x00000, size: 0x41000 },
    data: { start: 0x41000, size: 0x4000 },
    bss: { start: 0x45000, size: 0x1BB8 },
    heap: { start: 0x46BB8, size: 0 },
    stack: { top: 0x04000000, size: 4096 }
  };
  // 这个任务此刻真映射着的两页（段内相对逻辑页号 → 面板台账里的物理页框，见 poolAt 的注释）：
  //   l=0     正文第 0 页 = 0x405000（第一条取指缺页由 do_no_page→bread_page→put_page 建，阶段 8 帧 263 的末尾）
  //   l=0x3FFF 参数/栈页 = 0x404000（execve 里 put_page(page[31], base+0x3FFF000) 建，帧 254/262）
  // 逻辑 0x3FFFFC0（用户 ESP）与 0x3FFFF40（read 的 buf）都落在后一页里。
  var SH_PAGES = [{ l: 0, pte: 0x00405067, pa: 0x405000, perm: 'r-x' },
                  { l: 0x3FFF, pte: 0x00404067, pa: 0x404000, perm: 'rw-' }];
  // 内核正文 + .data/.bss（init/idle 用的那份，和 phases.js 的 KERNEL_MEM 同一套边界：
  // System.map 首个 .data 符号 envp=0x1b000、_edata=__bss_start=0x1eaa1、_end=0x22f50）
  var KERN_VM = {
    text: { start: 0x00000, size: 0x1B000 },
    data: { start: 0x1B000, size: 0x1EAA1 - 0x1B000 },
    bss: { start: 0x1EAA1, size: 0x22F50 - 0x1EAA1 },
    heap: { start: 0, size: 0 },
    stack: { top: 0x21E80, size: 4096 }
  };

  S.push(
    {
      no: 264, phase: 'shell', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'inferred', focus: 'vmem',
      current: 2,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 230, expect: 'int tty_read(unsigned channel, char * buf, int nr)' },
      what: 'shell 在用户态执行 read(0, buf, n)：int 0x80 → system_call → sys_call_table[3]=sys_read → fd 0 的 inode 是字符设备 → rw_char(READ, minor=0, …) → tty_read(0, buf, n)。此刻输入队列里一个字符都没有，本帧是"睡下去之前"的世界全量快照。',
      why: '阻塞点是 tty_read 的 :256-258（队列空 → sleep_if_empty(&tty->secondary)）：进程把自己挂进等待队列再 schedule() 让出 CPU，机器继续跑 task[0] 的 for(;;) pause() —— 这是全片第一次"进程停住而机器还在动"。顶栏这对 SS/ESP 必须挂在**内核栈**上：int 0x80 从 ring3 进 ring0 时 CPU 按 TSS 换栈（kernel/fork.c:94-95 `p->tss.esp0 = PAGE_SIZE + (long)p; p->tss.ss0 = 0x10;`），此刻 ring3 那份 SS=0x17/ESP=0x3FFFFC0 只作为 iret 帧里的两个字段躺在内核栈上，read 的 buf（0x3FFFF40，start_stack 那一页）只能靠 FS=0x17 + put_fs_byte 隔着段去写。ESP 的算法：这一帧的 current 是 **slot 2**（登录 shell 的 task_struct 页 = 面板上的 0x402000；它的 pid 是 4，与页号无关 —— 段基址/栈页/GDT 下标全都只看槽位，fork.c:52,94,112）⇒ esp0=页顶 0x403000 → 硬件压 SS/ESP/EFLAGS/CS/EIP 5 项到 0x402FEC → system_call.s:83-88 的 6 次 push 到 0x402FD4 → call sys_read 到 0x402FD0 → sys_read/rw_char/tty_read 三层帧加局部量到 0x402F94，**只有最后一档属推演**（内核函数的帧大小不在 System.map 里），EBP=0x402FA0 记当前帧保存的旧 ebp。ECX/EDX 是"陷入那一刻"的参数快照（system_call.s 把它们连同 EBX 压栈当实参，压完这三个寄存器就被内核当 scratch 用），别读成 tty_read 里的活变量。EFLAGS=0x202：0x80 这条门是 sched.c:411 的 set_system_gate 装的，_set_gate 的 type=15 ⇒ 描述符类型 nibble 0xF = 32 位**陷阱门**，CPU 进门不清 IF，system_call.s 自己也没有 cli（这棵树里 :83 是 `push %ds`）⇒ 系统调用期间中断照常开着；IF=0 要等帧 267 走进 sleep_if_empty 的 cli() 才出现。',
      cite: '实测：kernel/chr_drv/tty_io.c:230,256-258；fs/read_write.c:55-69（sys_read 按 S_ISCHR 分派）与 fs/char_dev.c:16-23（rw_char→tty_read，两文件未登记进 sources.js）；kernel/system_call.s:80-94,121-128；include/unistd.h:63（__NR_read=3）；System.map system_call=0x7746 sys_read=0xaebd rw_char=0xd94d tty_read=0x155be init_task=0x1b140；kernel/fork.c:94-95（esp0/ss0=0x10）；include/asm/system.h:22-40（_set_gate：type=15 ⇒ 0xF=32 位陷阱门，不清 IF；type=14 ⇒ 0xE=中断门才清）+ kernel/sched.c:411；kernel/system_call.s:89-93（DS=ES=0x10、FS=0x17）、GS 全程不碰（include/asm/system.h:13）；CR0=0x80000003 的三位各有出处：PE=boot/setup.s:189-190 的 lmsw、MP=boot/head.s:47-49 的 orl $2、PG=boot/head.s:217-219 的 orl $0x80000000（没装 x87 的机器上 head.s:61-62 会把它换成 0x80000005）；CR3=0 见 head.s:215-216 + facts.js symbols.pg_dir=0；/bin/sh 的 a.out 头直读镜像（见文件头注释）；vga.lines 逐行实跑核对（QEMU + Bochs）+ 本机静态复算（free blocks/inodes 见第 8 阶段帧 230、buffers 见帧 237）。推定：内核 ESP/EBP 的帧深那一档与页框号（面板约定）、ECX/EDX 是建模值（buf 落在同一页、count=1024=一个 tty 队列容量 include/linux/tty.h:14），没有任何一帧的文字依赖它们的具体数字；用户侧 ESP=0x3FFFFC0/EBP=0x3FFFFC8 按"ash 从入口 ESP=0x3FFFFCC 又压了一层"取整（算式见文件头与 fs/exec.c:193,311-312,333,46-58）；slot/pid 与"该任务的 task_struct 页 = 0x402000"的实测口径见 docs/superpowers/notes/2026-09-20-pid-vs-slot.md §3、§6。',
      regs: {
        CS: 0x00000008, EIP: 0x000155BE, DS: 0x00000010, ES: 0x00000010, FS: 0x00000017,
        GS: 0x00000017, SS: 0x00000010, ESP: 0x00402F94, EAX: 0x00000003, EBX: 0x00000000,
        ECX: 0x03FFFF40, EDX: 0x00000400, ESI: 0x00000000, EDI: 0x00000000, EBP: 0x00402FA0,
        EFLAGS: 0x00000202, CR0: 0x80000003, CR3: 0x00000000
      },
      phys: { upsert: poolAt(PAGES_USED) },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'idle (task[0])', state: 'RUN（for(;;) pause()；schedule 内圈只数 task[63]..task[1]，0 号是兜底）', vm: KERN_VM, pages: [] },
        { slot: 1, pid: 1, name: 'init', state: 'WAIT（睡在 wait 队列，等 shell 退出）', fd: '—', vm: KERN_VM, pages: [] },
        { slot: 3, pid: 3, name: '/etc/update（后台作业）', state: 'INT（实测 state=1、father=1、tty=-1）',
          fd: '0=/etc/rc · 1=2=/dev/tty0（rc shell 死后那张 struct file 还在，f_count=1）',
          vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
                heap: { start: 0, size: 0 }, stack: { top: 0x4000000, size: 4096 } }, pages: [] },
        { slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'RUN（在 tty_read 里，还没睡）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', 'Partition table ok.', '39065/62000 free blocks',
                     '19520/20666 free inodes', '3450 buffers = 3532800 bytes buffer space',
                     'Free mem: 12582912 bytes', ' Ok.', '[/usr/root]#'] }
    },
    {
      no: 265, phase: 'shell', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 237, endLine: 241, expect: 'if (channel>2 || nr<0) return -1;' },
      what: 'tty_read 的门面活儿：channel>2 或 nr<0 直接 -1，否则 tty = &tty_table[channel]，再从 termios 取 VTIME=0、VMIN=1（:240-241）。fd 0 → 次设备号 0 → 就是控制台那一张 tty_struct。',
      why: 'tty_table 是编译期静态数组，一张里有三个 1024 字节的环形队列：read_q@0x1c470（primary，中断填）、write_q@0x1c880（出字符）、secondary@0x1cc90（规范层产出、read 消费）。地址是纯算的：struct termios=36B（termios.h:54-61，4×unsigned long + c_line + c_cc[17] 补到 4 对齐）+ pgrp/stopped/write 指针 = 48B 头，每个 tty_queue = 4×4B + 1024B = 1040B，于是 sizeof(tty_struct)=3168，正好对上 System.map 里 table_list(0x1e960) − tty_table(0x1c440) = 0x2520 = 3×3168。',
      cite: 'kernel/chr_drv/tty_io.c:51-92,237-241；include/linux/tty.h:14-22,45-53,63（TTY_BUF_SIZE=1024；INIT_C_CC：VINTR=3 VQUIT=28 VERASE=127 VKILL=21 VEOF=4 VTIME=0 VMIN=1）；include/termios.h:53-70；System.map tty_table=0x1c440 table_list=0x1e960；fs/read_write.c:69 + fs/char_dev.c:23（channel 就是次设备号）。注：0x1c440–0x1cc90 落在物理内存面板 kernel-data 那一格（0x1B000–0x1EAA1）里 —— phases.js 的分界已按 System.map 的 envp=0x1b000（首个 .data 符号）、_edata=__bss_start=0x1eaa1 改正，tty_table 本来就住在 .data，命名这回对上了。'
    },
    {
      no: 266, phase: 'shell', tag: 'verified',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 256, endLine: 259, expect: 'if (EMPTY(tty->secondary) || (L_CANON(tty) &&' },
      what: 'while (nr>0) 的第一轮就撞上判定：secondary 空（head==tail==0，静态初值就是 tty_io.c:64 那句 {0,0,0,0,""}），条件成立 → sleep_if_empty(&tty->secondary)。',
      why: 'read 睡的是 secondary，不是 read_q —— 后者归中断和规范层用，用户永远看不到。控制台默认 c_lflag = ISIG|ICANON|ECHO|ECHOCTL|ECHOKE（tty_io.c:56；八进制 1|2|10|1000|4000 相加 = 2571 = 0xA0B），ICANON 还额外带一条"半路别理我"的豁免：!secondary.data && LEFT(secondary)>20。data 是"已完成行数"，LEFT 是环形队列剩余空间（tty.h:27）—— 只要没读到行回车，就算有数据也继续睡。',
      cite: 'kernel/chr_drv/tty_io.c:249-259,56,62-64；include/termios.h:169-179（ISIG 0000001 ICANON 0000002 ECHO 0000010 ECHOCTL 0001000 ECHOKE 0004000）；include/linux/tty.h:16-30'
    },
    {
      no: 267, phase: 'shell', tag: 'verified', focus: 'vmem', current: 0,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 126, endLine: 128, expect: 'interruptible_sleep_on(&queue->proc_list);' },
      what: '睡下去：cli（:124）→ 把自己的指针写进 secondary.proc_list → state=TASK_INTERRUPTIBLE（sched.c:177）→ schedule()（:178）挑走 CPU。从这一帧起 task[2]（slot 2 · pid 4）停在这里不动，跑的是 task[0] 的 for(;;) pause()。',
      why: '循环体是 while (!current->signal && EMPTY(*queue)) —— 被信号打断、或者被一次"没意义的 wake_up"叫醒，都不算有数据，条件还在就再睡回去。这一版的底层原语是 interruptible_sleep_on（sched.c:167-186），早期 0.11 那句 sleep_on(&tty->secondary.read_q) 在这棵树里已经不存在了；睡之前是 cli 的（:124），所以醒来后要把 :127 的 sti 补回去，sti 在 while 之外。**顶栏这一格是全阶段唯一的 IF=0**：EFLAGS 从 0x202 变 0x2 就是那声 cli，bit1 恒 1 不变；ESP/EBP 再往下两层（sleep_if_empty 是 static、没有符号，interruptible_sleep_on 的帧算到 0x402F78，仍在这个任务自己的那一页 0x402000 上）。',
      regs: { EIP: 0x00006DBB, ESP: 0x00402F78, EBP: 0x00402F84, EFLAGS: 0x00000002 },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'idle (task[0])', state: 'RUN（pause() 里空转，中断一来到它）', vm: KERN_VM, pages: [] },
        { slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'WAIT（挂在 tty_table[0].secondary.proc_list）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      cite: 'kernel/chr_drv/tty_io.c:122-128；kernel/sched.c:167-178（tmp=*p; *p=current; repeat: state=TASK_INTERRUPTIBLE; schedule();）,104-142（schedule 挑 counter 最大的 TASK_RUNNING，末尾 switch_to(next)）,144-148（sys_pause 就是 state=TASK_INTERRUPTIBLE+schedule）；init/main.c:141-148（task0 的 for(;;) pause()）；include/linux/sched.h:19-21,147-149；System.map interruptible_sleep_on=0x6dbb schedule=0x6a5f sys_pause=0x6b60'
    },
    {
      no: 268, phase: 'shell', tag: 'verified',
      src: { file: 'kernel/chr_drv/console.c', line: 683, expect: 'set_trap_gate(0x21,&keyboard_interrupt);' },
      what: '中断来了：IDT 第 0x21 项是 con_init 装的 trap gate → keyboard_interrupt：inb $0x60 读扫描码 → call key_table(,%eax,4) 分派 → do_self 查 key_map（config.h 定义的是 KBD_US）把扫描码换成 ASCII → put_queue 把字节写进 table_list[0]，也就是 tty_table[0].read_q（primary 队列）。',
      why: '中断上下文里不回显、不睡眠、不碰 secondary，它只往 primary 队列塞原始 ASCII；规范处理在中断尾巴上：pushl $0; call do_tty_interrupt（keyboard.S:68-69）→ copy_to_cooked(tty_table+0)。US 布局的扫描码：h=0x23、e=0x12、l=0x26、o=0x18、enter=0x1C（key_map[0x1C]=13=CR）；put_queue 用的是硬编码偏移 head=4/tail=8/proc_list=12/buf=16（keyboard.S:21-26），和 include/linux/tty.h 的 struct tty_queue 一字对得上。**顶栏这一格换人了**：中断打断的是 idle，不是睡在 0x402000 那页（slot 2）上的 shell —— ring0→ring0 不换栈（换栈只发生在提权那一刻），所以 ESP/EBP 跳到 init_task 自己的那一页：System.map init_task=0x1b140 ⇒ 页顶 = esp0 = PAGE_SIZE+0x1b140 = 0x1c140；idle 这一摞是 int 0x80（硬件 5 项 + system_call.s 的 6 项）→ sys_pause → schedule → switch_to 之后停在 0x1C0D0 上下，再压 interrupt 的 iret 帧 3 项（0x21 也是 trap gate，没有错误码 ⇒ 只压 EIP/CS/EFLAGS）+ keyboard_interrupt 的 6 项 push ⇒ ESP≈0x1C0AC（帧深属推演，页顶与两处 push 清单可数）。EFLAGS 回到 0x202：console.c:683 的 set_trap_gate(0x21,…) 展开成 type=15=陷阱门，硬件进门不清 IF，键盘中断期间定时器之类照常能来。',
      cite: 'kernel/chr_drv/console.c:683；kernel/chr_drv/keyboard.S:37-77（入口/inb 0x60/key_table 分派/出口）,453-484（do_self：mode 选 alt_map/shift_map/key_map）,88-109（put_queue：movl table_list,%edx → movb %al,buf(%edx,%ecx)）,295-309（KBD_US key_map）；include/linux/config.h:19（#define KBD_US）；kernel/chr_drv/tty_io.c:99-103,343-346；System.map keyboard_interrupt=0x173fe table_list=0x1e960 do_tty_interrupt=0x15a14 init_task=0x1b140；include/asm/system.h:22-40（type=15 ⇒ 陷阱门不清 IF）+ kernel/sched.c:411（int 0x80 同理）；kernel/fork.c:94-95（esp0 公式）（keyboard.S 未登记进 sources.js，故 src.file 挂在装 gate 的 console.c 上）',
      regs: { EIP: 0x000173FE, ESP: 0x0001C0AC, EBP: 0x0001C0B8, EFLAGS: 0x00000202 }
    },
    {
      no: 269, phase: 'shell', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 145, endLine: 150, expect: 'void copy_to_cooked(struct tty_struct * tty)' },
      what: 'do_tty_interrupt(0) → copy_to_cooked(&tty_table[0])：GETCH 从 read_q 取一个字节，做 ICRNL 一类的输入翻译（:151-158）、ICANON/ISIG 判定（:161-209）、回显（:212-224），最后 PUTCH 进 secondary（:225）。前三个键 h/e/l 已经走完全程，屏幕上 L8 从 `[/usr/root]#` 长成 `[/usr/root]# hel`。',
      why: '回显既不是 read() 干的，也不是 keyboard.S 直接干的，而是这同一个中断尾巴上的规范层：PUTCH 到 write_q 之后立刻 tty->write(tty)，控制台的 write 函数就是 tty_table[0] 里填的 con_write（tty_io.c:61），它把字符按 (row*80+col)*2 写进 0xB8000。所以"打字看得见"和"read 返回"是两件事。put 里打头那个空格不是回显，是**提示符的第 13 个字符**：/etc/profile 里写的是 PS1=\'[`pwd`]# \'（# 后面带一个空格，实测见第 8 阶段帧 263），而锚点的 vga.lines 只能存字符串、merge.js 又按"末行行尾"推光标 ⇒ 锚点那行记成 \'[/usr/root]#\'（12 字符），第 13 个空格由这一帧 put 串的前导空格补上，于是回显的 h 正好落在 col 13。顶栏仍站在 idle 那一摞上（中断上下文），ESP/EBP 往 copy_to_cooked 的帧里再退一档。',
      regs: { EIP: 0x000151F0, ESP: 0x0001C08C, EBP: 0x0001C098 },
      vga: { put: ' hel' },
      cite: 'kernel/chr_drv/tty_io.c:145-227（尤其 149-150、212-223、225）,51-64（tty_table[0] 的 write 字段 = con_write）；kernel/chr_drv/console.c:445；System.map copy_to_cooked=0x151f0 con_write=0x15a88 do_tty_interrupt=0x15a14'
    },
    {
      no: 270, phase: 'shell', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 225, expect: 'PUTCH(c,tty->secondary);' },
      what: '剩下两个键 l/o 同样处理完：secondary 里现在是 "hello" 五个字节 —— head=5、tail=0、data 仍然是 0；屏幕上 L8 已是 `[/usr/root]# hello`（提示符 12 字符 + 第 13 格空格 + 5 个回显字符，光标停在 col 18）。',
      why: 'data 是"这一行完成了没有"的计数，只有 \\n（或 EOF）才让它 ++（:210-211），所以字符虽然已经被搬进 secondary、也已经回显，read() 还是拿不到它们。ERASE 能删掉刚打的字符正是这个机制：tty_io.c:177-190 直接 DEC(secondary.head) 把最后一个字节从行里抹掉，再按 ECHO 往 write_q 塞一个 127（被删的那个字符是控制符时才塞两个，:183-185）。退格键之所以就是 ERASE，是因为 US key_map 里 0x0E→127，而 INIT_C_CC 的 c_cc[VERASE] 也是 \\177。',
      vga: { put: 'lo' },
      cite: 'kernel/chr_drv/tty_io.c:177-190,210-211,225；include/linux/tty.h:25（DEC）,28（LAST）,63（INIT_C_CC 的 VERASE=\\177）；kernel/chr_drv/keyboard.S:298（.byte 127,9 → 0x0E=退格=127、0x0F=tab=9）；include/termios.h:66（VERASE 2）'
    },
    {
      no: 271, phase: 'shell', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 151, endLine: 156, expect: 'if (c==13)' },
      what: '回车进来（扫描码 0x1C → ASCII 13）：控制台 c_iflag=ICRNL 把 13 换成 10，于是 :210-211 让 tty->secondary.data++ —— 这一行"提交"了；回显走 c==10 分支（:213-215）往 write_q 塞 LF+CR，con_write 让光标换行，提示符那行就此结束（屏幕 L8 定格在 `[/usr/root]# hello`，光标落到 L9 行首，后面 hello 的输出就从那一行走）。',
      why: '提交不是"把整块从 primary 搬到 secondary"：字符早就被前 5 次中断逐个搬过去了。提交的实质只是 secondary.data 从 0 变 1 —— 那才是 tty_read 眼里的"有货"。这也是为什么 read 返回的一定是整行（含 \\n）而不是半行。',
      vga: { put: '\n' },
      cite: 'kernel/chr_drv/tty_io.c:151-158,210-215,225,53（ICRNL 是 console 的默认 c_iflag）；include/linux/tty.h:16-22（struct tty_queue.data）；kernel/chr_drv/keyboard.S:300（key_map 0x1C=13）；kernel/chr_drv/console.c:445（con_write 消费 write_q）'
    },
    {
      no: 272, phase: 'shell', tag: 'verified', focus: 'vmem', current: 0,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 227, expect: 'wake_up(&tty->secondary.proc_list);' },
      what: 'copy_to_cooked 的最后一行：wake_up(&tty->secondary.proc_list) → (**p).state=0（TASK_RUNNING）、*p=NULL —— shell 回到就绪态，等下一次 schedule() 挑中它。',
      why: '反直觉的地方：这句每敲一个键都执行一次（它在 while 之外、函数结尾）。前 5 个键也都把 shell 唤成 READY 过，但它在 :256-258 一看 data==0 就又睡回去了（interruptible_sleep_on 尾部有 goto repeat）。所以"行结束才返回"的门是 canonical 条件，不是 wake_up 的时机。另外 keyboard.S 的 put_queue 也会把 state 清 0（:102-106），不过那是对着 read_q 的 proc_list 做的，规范模式下没人睡在那儿。',
      regs: { EIP: 0x00006F27, ESP: 0x0001C088 },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'idle (task[0])', state: 'RUN（中断从这里返回）', vm: KERN_VM, pages: [] },
        { slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'READY（state=0，等 schedule 挑中）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      cite: 'kernel/chr_drv/tty_io.c:145-227；kernel/sched.c:188-194（wake_up：(**p).state=0; *p=NULL;）,167-186（repeat/goto 的重睡）,117-119,124-141；include/linux/sched.h:19,149；kernel/chr_drv/keyboard.S:102-106；System.map wake_up=0x6f27（keyboard.S 未登记，故 src.file 用 tty_io.c 的调用点）'
    },
    {
      no: 273, phase: 'shell', tag: 'verified', focus: 'vmem', current: 2,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 262, endLine: 272, expect: 'GETCH(tty->secondary,c);' },
      what: 'shell 被挑回来（idle 的下一轮 pause() 进 schedule()，或下一次 do_timer 的 counter 用尽）：tty_read 从睡点继续，这次 EMPTY 为假、data=1 → 判定不成立，进 do-while 逐字节 GETCH + put_fs_byte 拷进用户 buf；拷到 \\n 时 secondary.data--（:263-264），队列空 → 出循环。',
      why: '0.11 的 read 不用 memcpy，是一个字节一个字节 put_fs_byte（:268），靠 FS=0x17 指到进程的 LDT 数据段（system_call.s:92-93）—— 段式与页式混用年代的写法。唤醒到真正跑起来之间还隔一次调度：keyboard_interrupt 出口是光秃秃的 iret，不检查该不该重新调度，所以 READY 的 shell 只能等 pause()/do_timer 里的 schedule()。顶栏这格的 ESP/EBP 又搬回 shell 自己的内核栈（它的 task_struct 页 = 0x402000，页顶 esp0=0x403000 往下到 0x402F94）：帧 268–272 那一摞是 idle 的，shell 醒来后 switch_to 恢复的是它睡下时的现场；EFLAGS 也随 sleep_if_empty :127 的 sti 回到 0x202。',
      regs: { EIP: 0x000155BE, ESP: 0x00402F94, EBP: 0x00402FA0, EFLAGS: 0x00000202 },
      procs: { upsert: [
        { slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'RUN（tty_read 里往用户 buf 拷 6 字节）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      cite: 'kernel/chr_drv/tty_io.c:254-272；kernel/sched.c:144-148,305-335（do_timer 里 counter 归零才 schedule()）；kernel/chr_drv/keyboard.S:71-77（出口只有 iret）；kernel/system_call.s:92-93；include/asm/segment.h（put_fs_byte）。EIP 记在 tty_read 符号起点 0x155be（System.map），真实恢复点是 sleep_if_empty 内部 —— 那个 static 函数没有符号。'
    },
    {
      no: 274, phase: 'shell', tag: 'verified',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 279, endLine: 284, expect: 'if (L_CANON(tty)) {' },
      what: 'b−buf = 6 不为 0 且 ICANON → break：规范模式下"拿到一整行"就够了，nr 还剩 1018 也不再等下一行。',
      why: '这就是 read(0, buf, 1024) 只返回 6 的原因。同一个 if 的 else 分支（:282-283）是非规范模式："攒够 minimum（这里是 VMIN=1）就走" —— 两条路完全不同，开关就在 termios 的 ICANON 上。',
      cite: 'kernel/chr_drv/tty_io.c:273-284,241（minimum=c_cc[VMIN]=1）；include/linux/tty.h:63'
    },
    {
      no: 275, phase: 'shell', tag: 'verified',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 288, expect: 'return (b-buf);' },
      what: 'tty_read 返回 (b−buf) = 6，sys_read 原样带回用户态：eax 就是返回值，ebx/ecx/edx/fs/es/ds 在出口逐个 pop 回来，最后 iret。shell 手里现在是 "hello\\n" 这 6 个字节。',
      why: 'int 0x80 的调用约定：编号在 eax，参数从 ebx 起（system_call.s:86-88 把 edx/ecx/ebx 压栈当参数），结果回 eax（:95 pushl %eax 存住返回值 → :121 3: popl %eax 带回用户态）。所以 libc 的 read 桩只要把 fd/buf/n 摆进 ebx/ecx/edx 再 int 就够了。注意 :286-287：只有"一个字节都没拷到又被信号打断"才返回 -EINTR，所以 0.11 的行读不会被信号切成半行。',
      regs: { EAX: 0x00000006 },
      cite: 'kernel/chr_drv/tty_io.c:285-288；kernel/system_call.s:80-94,101-128（ret_from_sys_call / restore_all：popl %eax,popl %ebx/ecx/edx,pop %fs/es/ds,iret）；fs/read_write.c:69；include/unistd.h:63'
    },
    {
      no: 276, phase: 'shell', tag: 'inferred', focus: 'vga', current: 2,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 345, endLine: 346, expect: 'copy_to_cooked(tty_table+tty);' },
      what: '回看整条链的落点：中断只负责把 ASCII 送进 primary 队列、规范层把它煮进 secondary、read 再取走 —— 内核侧到 345 行这一句为止闭环。用户态的 shell 拿到的就是一行 "hello\\n"，后面所有判断都是 /bin/sh 自己的事（ash 的源码不在这棵内核树里）。',
      why: '顶栏的 EIP 退回显示 /bin/sh 的 a_entry（从镜像 /bin/sh 的 a.out 头实测 = 0，text 从逻辑 0 开始）：ash 没有符号进 System.map，静态给不出它在正文里的真实 PC —— 这一格读作"在用户态的 /bin/sh 里"，别读成"在程序入口"。SS/ESP/EBP 也在这一帧换回用户侧：iret 用的是内核栈上那份 iret 帧（SS=0x17、ESP 由 fs/exec.c:345 的 eip[3] 定成入口 0x3FFFFCC），"ash 又压了一层"之后取整到 0x3FFFFC0 —— 从 264 到 275 那 12 帧挂的是内核栈，这一帧起才是 shell 自己的栈。CS=0x0f、DS/ES/SS=0x17 是 LDT 的用户段选择子（include/asm/system.h:1-14 的 move_to_user_mode 用的就是这两个值）；EFLAGS=0x202 是 ring3 那份（IF=1、bit1 恒 1），不是内核侧继承下来的 0x2。',
      regs: { CS: 0x0000000F, DS: 0x00000017, ES: 0x00000017, FS: 0x00000017, GS: 0x00000017, SS: 0x00000017,
              EIP: 0x00000000, ESP: 0x03FFFFC0, EBP: 0x03FFFFC8, EFLAGS: 0x00000202 },
      procs: { upsert: [
        { slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'RUN（用户态：解析这一行）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      cite: '推定：shell 的用户态 PC 与它内部的解析动作都不可实测（/bin/sh 无符号）。实测部分：kernel/chr_drv/tty_io.c:145-227,343-346（链条本身）；kernel/chr_drv/keyboard.S:68-69；include/asm/system.h:1-14；include/linux/sched.h:19-23；镜像 /bin/sh 头 a_entry=0。'
    },
    {
      no: 277, phase: 'shell', tag: 'inferred',
      src: { file: 'init/main.c', line: 179, endLine: 185, expect: 'if (!(pid=fork())) {' },
      what: 'shell 先按空白把这一行切成 argv：argv[0]="hello"。第一步是和内建命令比（cd、pwd、exit、export…… 这些都不 fork），比不中才算外部命令；这一行里没有 < 和 >，重定向分支检查过就跳过。',
      why: '内建命令必须"不 fork"：否则 cd 改的是子进程的 cwd，父 shell 一动都不动 —— 帧 263 里 /etc/profile 那句 `cd $HOME` 能生效、提示符才会变成 [/usr/root]，靠的就是它是内建。外部命令的骨架就是内核里这段唯一同构的代码 —— init() 自己：fork → 子进程 close/open 调 fd → execve → 父进程 wait（init/main.c:179-188）。ash 干的是同一件事，只是把 "/bin/sh" 换成按 PATH 找到的那个名字（本镜像里 hello 的真实位置是 /usr/root/hello，见帧 279）。',
      cite: '推定依据：init/main.c:162-166,179-188（内核树里唯一的同构样本）+ 0.11 的 /bin/sh 是 ash，其源码不在本仓库（HIT-OSLab 树里只有内核 + 库，没有 shell 正文），所以"切词/内建表/重定向符判定"这三步只能按同构段推；facts.js shInode（/bin/sh inode 6、i_size=283652，实测）；/usr/root/.profile 与 /etc/profile 均在镜像里实测存在（ino 407 / ino 82）。'
    },
    {
      no: 278, phase: 'shell', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 104, expect: 'struct file * filp[NR_OPEN];' },
      what: '为什么重定向必须在 fork 之后、execve 之前做：fd 只是 task_struct->filp[] 的下标，元素指向共享的 struct file；fork 时整张 task_struct 被 *p = *current 连着拷过去（fork.c:82），再逐个 f->f_count++（:121-123），所以在子进程里 close(0)+open("in.txt") 换掉的只是它自己的 filp[0]。',
      why: '这一行没有 < 或 >，shell 只是"检查过、跳掉"。顺序不能反：execve 不清理 0/1/2（它只按 close_on_exec 关掉标了 FD_CLOEXEC 的其它 fd，exec.c:324-327），所以重定向若在 execve 之后做就没机会了；在 fork 之前做又会脏了父 shell 自己的 fd。',
      cite: 'include/linux/sched.h:103-104（close_on_exec、filp[NR_OPEN]）；kernel/fork.c:82,121-123；fs/exec.c:324-327；include/linux/fs.h（struct file 的 f_count）。本阶段这一帧不改变任何状态 —— 它是"机制说明帧"，讲清下一阶段的 fork/重定向为什么长成那样。'
    },
    {
      no: 279, phase: 'shell', tag: 'inferred', focus: 'vga',
      src: { file: 'fs/exec.c', line: 182, expect: 'int do_execve(unsigned long * eip,long tmp,char * filename,' },
      what: '结论定下来了：内建不中、没有重定向，于是走外部命令 —— fork 自己，子进程 execve(找到的那个路径, argv, envp)，父进程回去 wait。本阶段结束在"决定执行 hello"，真正的 copy_process/sys_fork 是下一阶段的第一件事（步号 280 起）。',
      why: 'shell 找不到可执行文件时就打印一行错误、回到读命令的循环（也就是回到帧 264 那个 read 的入口，重新睡在 secondary 上），不 fork；找得到才 fork+execve。"找不找得到"这件事现在是实测的，不再是推定：/bin 里确实没有 hello（55 个目录项，facts.js binDirHasHello=false；实跑 `ls /bin/hello` → `ls: /bin/hello: ENOENT`），它在 **/usr/root/hello** —— 目录链 /（ino 1，zone 659）→ usr（ino 326，zone 9861）→ root（ino 406，zone 14045）→ hello（**inode 2**），登录 shell 的 cwd 正是 /usr/root（帧 263 的 `cd $HOME`），所以按 PATH 命中的就是它；`pwd` 实跑也回 /usr/root。inode 2 的全套字段实测：i_size=20591、i_mode=0x81cf=0o100717（`ls -l` 渲染成 `-rwx--xrwx`，和 /bin/sh 同一套怪权限）、i_mtime=2004-11-13 12:21:29Z、i_nlinks=1、i_zone[0..6]=687,662,663,664,665,670,671、i_ind=672（间接块内容是 673..686 这 14 个块）。它第 0 块（=镜像 0xac000）里的 a.out 头也是实测：ZMAGIC 0413 / a_text=12288 / a_data=4096 / a_bss=0 / a_syms=1692 / a_entry=0。下一阶段的 hello 因此不必再"参照 /bin/sh 猜"。还有一处编号要说清，而且这一处是**实测改写**的：面板的进程行现在带两个字段 —— `slot`（task[] 下标：决定段基址 nr*0x4000000、内核栈那一页、GDT 里 _TSS/_LDT 的下标）与 `pid`（`last_pid`：决定 `wait()` 的返回值和屏幕上那行字）。这个登录 shell 是 **slot 2 / pid 4** —— 槽位是从刚死的 rc shell 手里复用的（实测连 task_struct 的物理页 0xfdb000 都复用），pid 4 由 `child 4 died with code 0000`（init/main.c:205 打 wait() 的返回值）和内存读数各自独立确认；它马上要 fork 的那个 hello 是 **slot 4 / pid 6**，不是旧版写的"槽位 4 ⇒ pid 4"。中间那个 pid 5 去哪了：`last_pid@0x1f220` 在 shell 空闲时实测已经是 5，而 task[] 里根本没有第 5 号任务 —— 这份镜像的 /bin/sh **每打印一次提示符还额外 fork 一次**（实测：只按一个回车、或敲内建 `pwd`，last_pid 都 +1；敲一行外部命令 +2），那个儿子在 50ms 的采样粒度里就退出并被收尸，只在编号上留了个脚印。机制本身在本仓库查不到源码（shell 二进制不在这棵内核树里），所以这条只能标 inferred；能钉死的是计数律"每敲一行 = 命令子进程 1 次 fork + 提示符 1 次 fork"。',
      cite: '推定：fork+execve 这个决定发生在无符号的 ash 正文里，只能按 init/main.c:179-188 的同构段与 shell 的公开行为推。实测：fs/exec.c:182（do_execve 的签名，下一阶段第一帧就是它；System.map do_execve=0xe512 sys_execve=0x7854）；include/unistd.h:62,71（__NR_fork=2、__NR_execve=11）+ kernel/system_call.s:94（call sys_call_table(,%eax,4)）；facts.js binDirHasHello=false / shInode；hdc-0.11.img 只读解析（/usr/root/hello = inode 2，i_mode 0x81cf、i_size 20591、mtime 2004-11-13T12:21:29Z、i_zone[0..6]=687,662,663,664,665,670,671、i_ind=672→673..686、块 687 头部 a.out 八字）；实跑（QEMU + Bochs）：hello 回车 → `Hello, world!`、`ls /bin/hello` → ENOENT、`pwd` → /usr/root、`exit` → logout + 空行 + child 4 died with code 0000；VGA 上没有新输出（"hello" 与换行都在帧 269–271 的回显里已经落屏，帧 271 之后光标在 L9 行首）；slot/pid 双标与 last_pid 计数律（每行命令 +2）为 QEMU 只读物理内存实测，见 docs/superpowers/notes/2026-09-20-pid-vs-slot.md §3、§4#6#7、§5、§6。'
    }
  );
})();
