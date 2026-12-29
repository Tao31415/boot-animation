// 阶段 9：shell 读一行命令（步号 264–279，共 16 帧）
// 页框地址为 16 MB 高端向下的示例。寄存器地址来自符号时代表函数入口。
(function () {
  'use strict';
  var S = window.L011.STEPS;

  // The shell pages and stack are examples. The recorded /bin/sh
  // a.out layout is shared with the fork and execve stages.
  var SH_VM = L011.shellVM;
  var SH_PAGES = L011.shellPages;
  var KERN_VM = {
    text: { start: 0x00000, size: 0x1B000 },
    data: { start: 0x1B000, size: 0x1EAA1 - 0x1B000 },
    bss: { start: 0x1EAA1, size: 0x22F50 - 0x1EAA1 },
    heap: { start: 0, size: 0 },
    stack: { top: 0x21E80, size: 4096 }
  };

  S.push(
    {
      action: "shell 调用 read 读取标准输入，进入 tty_read。",
      no: 264, phase: 'shell', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'inferred', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, EIP: null, ESP: 0x3ffffc0 },
      current: 2,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 230, expect: 'int tty_read(unsigned channel, char * buf, int nr)' },
      what: 'shell 在用户态执行 read(0, buf, n)：int 0x80 → system_call → sys_call_table[3]=sys_read → fd 0 的 inode 是字符设备 → rw_char(READ, minor=0, …) → tty_read(0, buf, n)。此刻输入队列里一个字符都没有，本帧是"睡下去之前"的世界全量快照。',
      why: "shell 读标准输入。系统调用切至内核栈，用户 CS 和 SS 存在返回现场，FS 仍指向用户数据段。这里以 1024 B 缓冲区为例。",
      cite: "kernel/chr_drv/tty_io.c:230,256–258，kernel/system_call.s:80–128，kernel/fork.c:94–95，用户缓冲与栈深为示意。",
      regs: {
        CS: 0x00000008, EIP: 0x000155BE, DS: 0x00000010, ES: 0x00000010, FS: 0x00000017,
        GS: 0x00000017, SS: 0x00000010, ESP: 0xFFDF94, EAX: 0x00000003, EBX: 0x00000000,
        ECX: 0x03FFFF40, EDX: 0x00000400, ESI: 0x00000000, EDI: 0x00000000, EBP: 0xFFDFA0,
        EFLAGS: 0x00000202, CR0: 0x80000003, CR3: 0x00000000
      },
      phys: { upsert: L011.kernelMemAt(6) },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'idle (task[0])', state: 'RUN（for(;;) pause()；schedule 内圈只数 task[63]..task[1]，0 号是兜底）', vm: KERN_VM, pages: [] },
        { slot: 1, pid: 1, name: 'init', state: 'WAIT（睡在 wait 队列，等 shell 退出）', fd: '—', vm: KERN_VM, pages: [] },
        { slot: 3, pid: 3, name: '/etc/update（后台作业）', state: 'INT（实测 state=1、father=1、tty=-1）',
          fd: '0=/etc/rc · 1=2=/dev/tty0（rc shell 死后那张 struct file 还在，f_count=1）',
          vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
                heap: { start: 0, size: 0 }, stack: { top: 0x4000000, size: 4096 } }, pages: [] },
        { slot: 2, pid: 4, tty: 0, leader: 1, name: '/bin/sh（登录 shell）', state: 'RUN（在 tty_read 里，还没睡）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', 'Partition table ok.', '39065/62000 free blocks',
                     '19520/20666 free inodes', '3450 buffers = 3532800 bytes buffer space',
                     'Free mem: 12582912 bytes', ' Ok.', '[/usr/root]#'] }
    },
    {
      action: "检查终端号和读取参数。",
      no: 265, phase: 'shell', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 237, endLine: 241, expect: 'if (channel>2 || nr<0) return -1;' },
      what: 'tty_read 的门面活儿：channel>2 或 nr<0 直接 -1，否则 tty = &tty_table[channel]，再从 termios 取 VTIME=0、VMIN=1（:240-241）。fd 0 → 次设备号 0 → 就是控制台那一张 tty_struct。',
      why: 'tty_table 是编译期静态数组，一张里有三个 1024 字节的环形队列：read_q@0x1c470（primary，中断填）、write_q@0x1c880（出字符）、secondary@0x1cc90（规范层产出、read 消费）。地址是纯算的：struct termios=36B（termios.h:54-61，4×unsigned long + c_line + c_cc[17] 补到 4 对齐）+ pgrp/stopped/write 指针 = 48B 头，每个 tty_queue = 4×4B + 1024B = 1040B，于是 sizeof(tty_struct)=3168，正好对上 System.map 里 table_list(0x1e960) − tty_table(0x1c440) = 0x2520 = 3×3168。',
      cite: 'kernel/chr_drv/tty_io.c:51-92,237-241；include/linux/tty.h:14-22,45-53,63（TTY_BUF_SIZE=1024；INIT_C_CC：VINTR=3 VQUIT=28 VERASE=127 VKILL=21 VEOF=4 VTIME=0 VMIN=1）；include/termios.h:53-70；System.map tty_table=0x1c440 table_list=0x1e960；fs/read_write.c:69 + fs/char_dev.c:23（channel 就是次设备号）。注：0x1c440–0x1cc90 落在物理内存面板 kernel-data 那一格（0x1B000–0x1EAA1）里 —— phases.js 的分界已按 System.map 的 envp=0x1b000（首个 .data 符号）、_edata=__bss_start=0x1eaa1 改正，tty_table 本来就住在 .data，命名这回对上了。'
    },
    {
      action: "规范输入队列为空，进入等待路径。",
      focus: 'vmem',
      no: 266, phase: 'shell', tag: 'verified',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 256, endLine: 259, expect: 'if (EMPTY(tty->secondary) || (L_CANON(tty) &&' },
      what: 'while (nr>0) 的第一轮就撞上判定：secondary 空（head==tail==0，静态初值就是 tty_io.c:64 那句 {0,0,0,0,""}），条件成立 → sleep_if_empty(&tty->secondary)。',
      why: 'read 睡的是 secondary，不是 read_q —— 后者归中断和规范层用，用户永远看不到。控制台默认 c_lflag = ISIG|ICANON|ECHO|ECHOCTL|ECHOKE（tty_io.c:56；八进制 1|2|10|1000|4000 相加 = 2571 = 0xA0B），ICANON 还额外带一条"半路别理我"的豁免：!secondary.data && LEFT(secondary)>20。data 是"已完成行数"，LEFT 是环形队列剩余空间（tty.h:27）—— 只要没读到行回车，就算有数据也继续睡。',
      cite: 'kernel/chr_drv/tty_io.c:249-259,56,62-64；include/termios.h:169-179（ISIG 0000001 ICANON 0000002 ECHO 0000010 ECHOCTL 0001000 ECHOKE 0004000）；include/linux/tty.h:16-30'
    },
    {
      action: "shell 睡眠，示例切换到 task[0]。",
      no: 267, phase: 'shell', tag: 'verified', focus: 'vmem', current: 0,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 126, endLine: 128, expect: 'interruptible_sleep_on(&queue->proc_list);' },
      what: '睡下去：cli（:124）→ 把自己的指针写进 secondary.proc_list → state=TASK_INTERRUPTIBLE（sched.c:177）→ schedule()（:178）挑走 CPU。从这一帧起 task[2]（slot 2 · pid 4）停在这里不动，跑的是 task[0] 的 for(;;) pause()。',
      why: "shell 在 cli 区间内休眠。切换到 idle 时 CPU 使用 task[0] 自己的 TSS，不能把睡眠中 shell 的 IF 和内核栈继续当作当前现场。",
      regs: { EIP: 0x6a5f, ESP: null, EBP: null, EFLAGS: 0x202, EAX: null },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'idle (task[0])', state: 'RUN（pause() 里空转，中断一来到它）', vm: KERN_VM, pages: [] },
        { slot: 2, pid: 4, tty: 0, leader: 1, name: '/bin/sh（登录 shell）', state: 'WAIT（挂在 tty_table[0].secondary.proc_list）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      cite: 'kernel/chr_drv/tty_io.c:122-128；kernel/sched.c:167-178（tmp=*p; *p=current; repeat: state=TASK_INTERRUPTIBLE; schedule();）,104-142（schedule 挑 counter 最大的 TASK_RUNNING，末尾 switch_to(next)）,144-148（sys_pause 就是 state=TASK_INTERRUPTIBLE+schedule）；init/main.c:141-148（task0 的 for(;;) pause()）；include/linux/sched.h:19-21,147-149；System.map interruptible_sleep_on=0x6dbb schedule=0x6a5f sys_pause=0x6b60'
    },
    {
      action: "键盘中断将扫描码转换为字符并放入输入队列。",
      no: 268, phase: 'shell', tag: 'verified',
      src: { file: 'kernel/chr_drv/console.c', line: 683, expect: 'set_trap_gate(0x21,&keyboard_interrupt);' },
      what: '中断来了：IDT 第 0x21 项是 con_init 装的 trap gate → keyboard_interrupt：inb $0x60 读扫描码 → call key_table(,%eax,4) 分派 → do_self 查 key_map（config.h 定义的是 KBD_US）把扫描码换成 ASCII → put_queue 把字节写进 table_list[0]，也就是 tty_table[0].read_q（primary 队列）。',
      why: "这里演示 IRQ1 打断 idle。键盘中断尾部调用 do_tty_interrupt，随后由 copy_to_cooked 处理输入。实际被打断的任务依赖中断时机。",
      cite: 'kernel/chr_drv/console.c:683；kernel/chr_drv/keyboard.S:37-77（入口/inb 0x60/key_table 分派/出口）,453-484（do_self：mode 选 alt_map/shift_map/key_map）,88-109（put_queue：movl table_list,%edx → movb %al,buf(%edx,%ecx)）,295-309（KBD_US key_map）；include/linux/config.h:19（#define KBD_US）；kernel/chr_drv/tty_io.c:99-103,343-346；System.map keyboard_interrupt=0x173fe table_list=0x1e960 do_tty_interrupt=0x15a14 init_task=0x1b140；include/asm/system.h:22-40（type=15 ⇒ 陷阱门不清 IF）+ kernel/sched.c:411（int 0x80 同理）；kernel/fork.c:94-95（esp0 公式）（keyboard.S 未登记进 sources.js，故 src.file 挂在装 gate 的 console.c 上）',
      regs: { EIP: 0x000173FE, ESP: 0x0001C0AC, EBP: 0x0001C0B8, EFLAGS: 0x00000202 }
    },
    {
      action: "规范处理逐字回显前三个字符 hel。",
      no: 269, evidence: 'record', phase: 'shell', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 145, endLine: 150, expect: 'void copy_to_cooked(struct tty_struct * tty)' },
      what: 'do_tty_interrupt(0) → copy_to_cooked(&tty_table[0])：GETCH 从 read_q 取一个字节，做 ICRNL 一类的输入翻译（:151-158）、ICANON/ISIG 判定（:161-209）、回显（:212-224），最后 PUTCH 进 secondary（:225）。前三个键 h/e/l 已经走完全程，屏幕上 L8 从 `[/usr/root]#` 长成 `[/usr/root]# hel`。',
      why: '回显既不是 read() 干的，也不是 keyboard.S 直接干的，而是这同一个中断尾巴上的规范层：PUTCH 到 write_q 之后立刻 tty->write(tty)，控制台的 write 函数就是 tty_table[0] 里填的 con_write（tty_io.c:61），它把字符按 (row*80+col)*2 写进 0xB8000。所以"打字看得见"和"read 返回"是两件事。put 里打头那个空格不是回显，是**提示符的第 13 个字符**：/etc/profile 里写的是 PS1=\'[`pwd`]# \'（# 后面带一个空格，实测见第 8 阶段帧 263），而锚点的 vga.lines 只能存字符串、merge.js 又按"末行行尾"推光标 ⇒ 锚点那行记成 \'[/usr/root]#\'（12 字符），第 13 个空格由这一帧 put 串的前导空格补上，于是回显的 h 正好落在 col 13。顶栏仍站在 idle 那一摞上（中断上下文），ESP/EBP 往 copy_to_cooked 的帧里再退一档。',
      regs: { EIP: 0x000151F0, ESP: 0x0001C08C, EBP: 0x0001C098 },
      vga: { put: ' hel' },
      cite: 'kernel/chr_drv/tty_io.c:145-227（尤其 149-150、212-223、225）,51-64（tty_table[0] 的 write 字段 = con_write）；kernel/chr_drv/console.c:445；System.map copy_to_cooked=0x151f0 con_write=0x15a88 do_tty_interrupt=0x15a14'
    },
    {
      action: "继续回显 lo。命令已显示，尚未提交。",
      no: 270, evidence: 'record', phase: 'shell', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 225, expect: 'PUTCH(c,tty->secondary);' },
      what: '剩下两个键 l/o 同样处理完：secondary 里现在是 "hello" 五个字节 —— head=5、tail=0、data 仍然是 0；屏幕上 L8 已是 `[/usr/root]# hello`（提示符 12 字符 + 第 13 格空格 + 5 个回显字符，光标停在 col 18）。',
      why: 'data 是"这一行完成了没有"的计数，只有 \\n（或 EOF）才让它 ++（:210-211），所以字符虽然已经被搬进 secondary、也已经回显，read() 还是拿不到它们。ERASE 能删掉刚打的字符正是这个机制：tty_io.c:177-190 直接 DEC(secondary.head) 把最后一个字节从行里抹掉，再按 ECHO 往 write_q 塞一个 127（被删的那个字符是控制符时才塞两个，:183-185）。退格键之所以就是 ERASE，是因为 US key_map 里 0x0E→127，而 INIT_C_CC 的 c_cc[VERASE] 也是 \\177。',
      vga: { put: 'lo' },
      cite: 'kernel/chr_drv/tty_io.c:177-190,210-211,225；include/linux/tty.h:25（DEC）,28（LAST）,63（INIT_C_CC 的 VERASE=\\177）；kernel/chr_drv/keyboard.S:298（.byte 127,9 → 0x0E=退格=127、0x0F=tab=9）；include/termios.h:66（VERASE 2）'
    },
    {
      action: "回车提交完整输入行，光标移到下一行。",
      no: 271, evidence: 'record', phase: 'shell', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 151, endLine: 156, expect: 'if (c==13)' },
      what: '回车进来（扫描码 0x1C → ASCII 13）：控制台 c_iflag=ICRNL 把 13 换成 10，于是 :210-211 让 tty->secondary.data++ —— 这一行"提交"了；回显走 c==10 分支（:213-215）往 write_q 塞 LF+CR，con_write 让光标换行，提示符那行就此结束（屏幕 L8 定格在 `[/usr/root]# hello`，光标落到 L9 行首，后面 hello 的输出就从那一行走）。',
      why: '提交不是"把整块从 primary 搬到 secondary"：字符早就被前 5 次中断逐个搬过去了。提交的实质只是 secondary.data 从 0 变 1 —— 那才是 tty_read 眼里的"有货"。这也是为什么 read 返回的一定是整行（含 \\n）而不是半行。',
      vga: { put: '\n' },
      cite: 'kernel/chr_drv/tty_io.c:151-158,210-215,225,53（ICRNL 是 console 的默认 c_iflag）；include/linux/tty.h:16-22（struct tty_queue.data）；kernel/chr_drv/keyboard.S:300（key_map 0x1C=13）；kernel/chr_drv/console.c:445（con_write 消费 write_q）'
    },
    {
      action: "唤醒等待输入的 shell，等待调度。",
      no: 272, phase: 'shell', tag: 'verified', focus: 'vmem', current: 0,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 227, expect: 'wake_up(&tty->secondary.proc_list);' },
      what: 'copy_to_cooked 的最后一行：wake_up(&tty->secondary.proc_list) → (**p).state=0（TASK_RUNNING）、*p=NULL —— shell 回到就绪态，等下一次 schedule() 挑中它。',
      why: '反直觉的地方：这句每敲一个键都执行一次（它在 while 之外、函数结尾）。前 5 个键也都把 shell 唤成 READY 过，但它在 :256-258 一看 data==0 就又睡回去了（interruptible_sleep_on 尾部有 goto repeat）。所以"行结束才返回"的门是 canonical 条件，不是 wake_up 的时机。另外 keyboard.S 的 put_queue 也会把 state 清 0（:102-106），不过那是对着 read_q 的 proc_list 做的，规范模式下没人睡在那儿。',
      regs: { EIP: 0x00006F27, ESP: 0x0001C088 },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'idle (task[0])', state: 'RUN（中断从这里返回）', vm: KERN_VM, pages: [] },
        { slot: 2, pid: 4, tty: 0, leader: 1, name: '/bin/sh（登录 shell）', state: 'READY（state=0，等 schedule 挑中）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      cite: 'kernel/chr_drv/tty_io.c:145-227；kernel/sched.c:188-194（wake_up：(**p).state=0; *p=NULL;）,167-186（repeat/goto 的重睡）,117-119,124-141；include/linux/sched.h:19,149；kernel/chr_drv/keyboard.S:102-106；System.map wake_up=0x6f27（keyboard.S 未登记，故 src.file 用 tty_io.c 的调用点）'
    },
    {
      action: "shell 恢复运行，把完整输入行复制到用户缓冲区。",
      no: 273, phase: 'shell', tag: 'verified', focus: 'vmem', current: 2,
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'kernel/chr_drv/tty_io.c', line: 262, endLine: 272, expect: 'GETCH(tty->secondary,c);' },
      what: 'shell 被挑回来（idle 的下一轮 pause() 进 schedule()，或下一次 do_timer 的 counter 用尽）：tty_read 从睡点继续，这次 EMPTY 为假、data=1 → 判定不成立，进 do-while 逐字节 GETCH + put_fs_byte 拷进用户 buf；拷到 \\n 时 secondary.data--（:263-264），队列空 → 出循环。',
      why: "调度恢复 shell 的内核栈。sleep_if_empty 在返回前执行 sti，tty_read 通过 FS 和 put_fs_byte 逐字节写入用户缓冲区。",
      regs: { EIP: 0x000155BE, ESP: 0xFFDF94, EBP: 0xFFDFA0, EFLAGS: 0x00000202 },
      procs: { upsert: [
        { slot: 2, pid: 4, tty: 0, leader: 1, name: '/bin/sh（登录 shell）', state: 'RUN（tty_read 里往用户 buf 拷 6 字节）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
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
      action: "tty_read 返回 6 个字节，包含换行符。",
      no: 275, phase: 'shell', tag: 'verified',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 288, expect: 'return (b-buf);' },
      what: 'tty_read 返回 (b−buf) = 6，sys_read 原样带回用户态：eax 就是返回值，ebx/ecx/edx/fs/es/ds 在出口逐个 pop 回来，最后 iret。shell 手里现在是 "hello\\n" 这 6 个字节。',
      why: 'int 0x80 的调用约定：编号在 eax，参数从 ebx 起（system_call.s:86-88 把 edx/ecx/ebx 压栈当参数），结果回 eax（:95 pushl %eax 存住返回值 → :121 3: popl %eax 带回用户态）。所以 libc 的 read 桩只要把 fd/buf/n 摆进 ebx/ecx/edx 再 int 就够了。注意 :286-287：只有"一个字节都没拷到又被信号打断"才返回 -EINTR，所以 0.11 的行读不会被信号切成半行。',
      regs: { EAX: 0x00000006 },
      cite: 'kernel/chr_drv/tty_io.c:285-288；kernel/system_call.s:80-94,101-128（ret_from_sys_call / restore_all：popl %eax,popl %ebx/ecx/edx,pop %fs/es/ds,iret）；fs/read_write.c:69；include/unistd.h:63'
    },
    {
      action: "read 返回用户态，shell 开始解析输入行。",
      no: 276, phase: 'shell', tag: 'inferred', focus: 'vga', current: 2,
      src: { file: 'kernel/chr_drv/tty_io.c', line: 345, endLine: 346, expect: 'copy_to_cooked(tty_table+tty);' },
      what: '回看整条链的落点：中断只负责把 ASCII 送进 primary 队列、规范层把它煮进 secondary、read 再取走 —— 内核侧到 345 行这一句为止闭环。用户态的 shell 拿到的就是一行 "hello\\n"，后面所有判断都是 /bin/sh 自己的事（ash 的源码不在这棵内核树里）。',
      why: "iret 已返回用户态。未记录 ash 此时的程序计数器和栈地址，入口偏移 0 不能代替当前 EIP。",
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 6 },
      procs: { upsert: [
        { slot: 2, pid: 4, tty: 0, leader: 1, name: '/bin/sh（登录 shell）', state: 'RUN（用户态：解析这一行）', fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: SH_VM, pages: SH_PAGES }
      ] },
      cite: '推定：shell 的用户态 PC 与它内部的解析动作都不可实测（/bin/sh 无符号）。实测部分：kernel/chr_drv/tty_io.c:145-227,343-346（链条本身）；kernel/chr_drv/keyboard.S:68-69；include/asm/system.h:1-14；include/linux/sched.h:19-23；镜像 /bin/sh 头 a_entry=0。'
    },
    {
      action: "解析参数并判断 hello 是否属于内建命令。",
      no: 277, phase: 'shell', tag: 'inferred',
      src: { file: 'init/main.c', line: 179, endLine: 185, expect: 'if (!(pid=fork())) {' },
      what: 'shell 先按空白把这一行切成 argv：argv[0]="hello"。第一步是和内建命令比（cd、pwd、exit、export…… 这些都不 fork），比不中才算外部命令；这一行里没有 < 和 >，重定向分支检查过就跳过。',
      why: '内建命令必须"不 fork"：否则 cd 改的是子进程的 cwd，父 shell 一动都不动 —— 帧 263 里 /etc/profile 那句 `cd $HOME` 能生效、提示符才会变成 [/usr/root]，靠的就是它是内建。外部命令的骨架就是内核里这段唯一同构的代码 —— init() 自己：fork → 子进程 close/open 调 fd → execve → 父进程 wait（init/main.c:179-188）。ash 干的是同一件事，只是把 "/bin/sh" 换成按 PATH 找到的那个名字（本镜像里 hello 的真实位置是 /usr/root/hello，见帧 279）。',
      cite: '推定依据：init/main.c:162-166,179-188（内核树里唯一的同构样本）+ 0.11 的 /bin/sh 是 ash，其源码不在本仓库（HIT-OSLab 树里只有内核 + 库，没有 shell 正文），所以"切词/内建表/重定向符判定"这三步只能按同构段推；facts.js shInode（/bin/sh inode 6、i_size=283652，实测）；/usr/root/.profile 与 /etc/profile 均在镜像里实测存在（ino 407 / ino 82）。'
    },
    {
      action: "检查本条命令是否需要重定向。",
      no: 278, phase: 'shell', tag: 'verified',
      src: { file: 'include/linux/sched.h', line: 104, expect: 'struct file * filp[NR_OPEN];' },
      what: '为什么重定向必须在 fork 之后、execve 之前做：fd 只是 task_struct->filp[] 的下标，元素指向共享的 struct file；fork 时整张 task_struct 被 *p = *current 连着拷过去（fork.c:82），再逐个 f->f_count++（:121-123），所以在子进程里 close(0)+open("in.txt") 换掉的只是它自己的 filp[0]。',
      why: '这一行没有 < 或 >，shell 只是"检查过、跳掉"。顺序不能反：execve 不清理 0/1/2（它只按 close_on_exec 关掉标了 FD_CLOEXEC 的其它 fd，exec.c:324-327），所以重定向若在 execve 之后做就没机会了；在 fork 之前做又会脏了父 shell 自己的 fd。',
      cite: 'include/linux/sched.h:103-104（close_on_exec、filp[NR_OPEN]）；kernel/fork.c:82,121-123；fs/exec.c:324-327；include/linux/fs.h（struct file 的 f_count）。本阶段这一帧不改变任何状态 —— 它是"机制说明帧"，讲清下一阶段的 fork/重定向为什么长成那样。'
    },
    {
      action: "shell 决定执行外部命令 hello，下一步发起 fork。",
      no: 279, phase: 'shell', tag: 'inferred', focus: 'vga',
      src: { file: 'fs/exec.c', line: 182, expect: 'int do_execve(unsigned long * eip,long tmp,char * filename,' },
      what: '结论定下来了：内建不中、没有重定向，于是走外部命令 —— fork 自己，子进程 execve(找到的那个路径, argv, envp)，父进程回去 wait。本阶段结束在"决定执行 hello"，真正的 copy_process/sys_fork 是下一阶段的第一件事（步号 280 起）。',
      why: "项目记录中 /bin 没有 hello，当前工作目录 /usr/root 中存在可执行文件 hello（inode 2）。shell 的具体搜索顺序和命令解析过程没有源码佐证。已经记录的登录 shell 是槽 2、PID 4，命令子进程是槽 4、PID 6。",
      cite: '推定：fork+execve 这个决定发生在无符号的 ash 正文里，只能按 init/main.c:179-188 的同构段与 shell 的公开行为推。实测：fs/exec.c:182（do_execve 的签名，下一阶段第一帧就是它；System.map do_execve=0xe512 sys_execve=0x7854）；include/unistd.h:62,71（__NR_fork=2、__NR_execve=11）+ kernel/system_call.s:94（call sys_call_table(,%eax,4)）；facts.js binDirHasHello=false / shInode；hdc-0.11.img 只读解析（/usr/root/hello = inode 2，i_mode 0x81cf、i_size 20591、mtime 2004-11-13T12:21:29Z、i_zone[0..6]=687,662,663,664,665,670,671、i_ind=672→673..686、块 687 头部 a.out 八字）；实跑（QEMU + Bochs）：hello 回车 → `Hello, world!`、`ls /bin/hello` → ENOENT、`pwd` → /usr/root、`exit` → logout + 空行 + child 4 died with code 0000；VGA 上没有新输出（"hello" 与换行都在帧 269–271 的回显里已经落屏，帧 271 之后光标在 L9 行首）；slot/pid 双标与 last_pid 计数律（每行命令 +2）为 QEMU 只读物理内存实测，见 docs/superpowers/notes/2026-09-20-pid-vs-slot.md §3、§4#6#7、§5、§6。'
    }
  );
})();
