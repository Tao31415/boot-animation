// 阶段 8：init() 打开控制台、fork + execve 出两个 /bin/sh —— 36 帧（步号 228–263）。
//
// 这一段的"事实"分三层，帧里逐条标清楚：
//   1) 源码实值：init/main.c:151-209、fs/exec.c、kernel/fork.c、kernel/exit.c、mm/memory.c、
//      fs/buffer.c、kernel/chr_drv/tty_io.c、include/{a.out.h,asm/system.h,linux/sched.h}；
//   2) 镜像实值：facts.js 的 rootDir / binDir / rootInode / shInode（extract-disk-facts.mjs 断言过）；
//   3) 推演：栈上 ESP、页框记账口径 —— 一律 tag:'inferred' 并把算式写进 cite。
//
// 已经实测掉、不再是留白的四条（原来空着是因为没数过，现在全部复算吻合）：
//   · "%d buffers = %d bytes"：实跑屏幕 = `3450 buffers = 3532800 bytes buffer space`。
//     第二个数是 NR_BUFFERS*BLOCK_SIZE（main.c:177 原文如此，不是 sizeof(buffer_head)*NR_BUFFERS）。
//     NR_BUFFERS 由 buffer_init() 运行时逐 1KB 数出来（fs/buffer.c:37 初值 0、:361-377 循环、:375 跳显存），
//     按 System.map `end/_end=0x22f50` + buffer_end=4MB 复算：S=32→3463、**S=36→3450**、S=40→3437
//     —— sizeof(struct buffer_head)=36（include/linux/fs.h:68-81：16B 头 + 5 个指针）唯一命中。
//   · /bin/sh 的 a.out 头（镜像 inode 6、zone 822 @ hdc 0xCDC00，只读）：
//     ZMAGIC 0413 / a_text=266240(0x41000) / a_data=16384(0x4000) / a_bss=7096(0x1BB8) / a_syms=0 / a_entry=0
//     ⇒ change_ldt 的 code_limit = (0x41000+0xFFF)&0xFFFFF000 = 0x41000；brk = 266240+16384+7096 = 289720 = 0x46BB8。
//   · /etc/rc：/etc = inode 75、表项 @ hdc 0x4140、i_zone[0]=3441；按 16 字节目录项
//     （include/linux/fs.h:36 NAME_LEN=14、:157-160 struct dir_entry）解出 **rc = inode 76**，
//     表项 @ 0x4160，i_mode=0o100646、i_size=57、i_zone[0]=3442，内容正好 3 行（见帧 258）。
//   · bread() 把数据放进哪一格缓冲区池：b_data 是运行时从 free_list 摘的，静态无解 —— 这条仍然是留白。
// 另外：本仓库这棵源码树里 chr_dev[] 分发表和 tty_open() 根本不存在（chr_dev_init() 是空函数，
// kernel/chr_drv/tty_io.c:348-350），tty_struct 也没有 columns/rows 字段， SCREEN_LENGTH 全树 0 命中 ——
// 所以这一段不画"主设备号查表进 tty_open"，改画真实的 tty_table[0].write = con_write。
//
// 三条本阶段自带的口径，帧里不再逐条重复：
//  0) **slot 与 pid 是两个字段**（实测，docs/superpowers/notes/2026-09-20-pid-vs-slot.md §2–§6）：
//     `find_empty_process()`（kernel/fork.c:136-148）返回的是 task[] 的**槽位下标** nr（:144-146 从 i=1 起找
//     第一个 NULL），写进 `p->pid` 的却是另一个变量 `last_pid`（:84，:141 自增、只进不退）；`copy_mem(nr,p)`
//     （:52）拿 nr×0x4000000 当段基址，GDT 里 `_TSS(nr)/_LDT(nr)` 用的也是 **nr**。
//     所以本阶段起：`procs.upsert` 的元素带 `{slot, pid}` 两个数，帧顶层 `current:` 一律填 **slot**
//     （面板按 task[] 槽位选行，虚存/物理内存/GDT 上看得见的那些地址全是 slot 的函数），
//     屏幕上出现的数字（`child 4 died`、shell 自己打的 `<8>`）才是 pid。本机器实测：
//     idle 0/0、init 1/1、rc shell 2/2、/etc/update 3/3、**交互 shell slot 2 复用 / pid 4**、**hello slot 4 / pid 6**。
//  1) 顶栏的特权级跟着"这一帧站在哪一侧"走：站在 init 的那条语句上就是 ring3
//     （CS=0x0F、SS=0x17、ESP=0x21E80 = user_stack 顶、EFLAGS=0x202）；站在内核函数体里就是
//     CS=0x08 + System.map 的真符号地址 + SS=0x10 + **该任务自己的**内核栈（kernel/fork.c:94-95
//     `p->tss.esp0 = PAGE_SIZE + (long)p; p->tss.ss0 = 0x10;`）。
//     内核 ESP 的算法（每个任务站在自己那页 task_struct 上，页号见下面的 freePages 台账）：
//     init（slot 1）= 0x400000 那页 ⇒ esp0 页顶 0x401000 → 硬件 iret 帧 5 项 0x400FEC → system_call.s:83-88 的
//     6 次 push 0x400FD4 → call 处理函数 0x400FD0 → 再减各层局部量；帧 242–256 的 current 已经是刚 fork 出来的
//     儿子（slot 2 = 0x402000 那页、esp0=0x403000），所以那几帧是 0x402Fxx 一族。
//     **最后这一档属推演**（局部量大小不在 System.map 里），前四档是可数的。
//     EIP 查不到真值的（static 局部标号、编译器内部符号）一律不写，靠继承父帧，并在该帧 why 里说明。
//     EFLAGS 反倒是**全程 0x202 不变**：0x80 这条门是 set_system_gate 装的（kernel/sched.c:411），
//     它展开成 type=15 ⇒ 描述符类型 nibble 0xF = 32 位**陷阱门**，CPU 进门不清 IF；这棵树的
//     system_call.s 自己也没有 cli（:83 是 `push %ds`，早期教材里那句"进门先 cli"在这份代码里不存在）。
//     只有走进显式 cli()…sti() 的那几段才该看到 IF=0（kernel/chr_drv/tty_io.c:124 的 sleep_if_empty、
//     console.c:99-104、sched.c 的 schedule() 首段等）—— 本阶段没有一帧停在那种窗口里。
//     页框号按"全池累计发页"记账（见下面的 freePages，池底自 phases.js 的 0x400000 起上抬）：
//     阶段 7 已经用掉 2 页（0x400000=task[1] 的 task_struct 页、0x401000=init 段的那张页表页），
//     所以本阶段第一个新页是 **0x402000 = task[2] 的 task_struct 页**（esp0=0x403000）——
//     旧版把 task[1]/task[2]/task[3] 全画成同一页 0x403000 的口径已经作废，三个阶段的任务现在各占各的页。
//  2) VGA 字幕按时序补：'Loading system ...' 自带 13,10,13,10 两个换行（boot/bootsect.s:244-247）
//     ⇒ 它下面必有一行空白；`Partition table ok.` 与 free blocks/free inodes 两行是 setup() 系统调用
//     内部的 printk 打的（kernel/blk_drv/hd.c:155、fs/super.c:274,280），所以落在帧 229–230，
//     不在更早的阶段。内核串尾的 "\n\r" 一律改写成下一帧 put 的串首 "\r\n"（merge.js 的 vga 语义
//     固定为「先 put 再 enter」，一帧里不能同时用 enter 和带 \n 的 put）—— 只有帧 229 是例外：
//     锚点的两条尾部换行已经把光标放到 L2 行首了，所以它的 put 直接写字幕，不再前缀 \r\n。

(function () {
  'use strict';
  var S = window.L011.STEPS;

  // 页框记账：free-pages 只允许"抬高 start、缩小 size"，不许新增区域名（会和 free-pages 重叠）。
  // k = **全池累计已占页数**（含阶段 7 的 2 页）；面板口径是"自 phases.js 的 0x400000 起顺序发页"
  // （真机 get_free_page 从 mem_map 末尾往前扫，mm/memory.c:63-83，所以页框号属推演项）。
  // 台账：0x400000=task[1] 页、0x401000=init 段页表（阶段 7）；本阶段起 0x402000=task[2] 页 …
  function freePages(k) {
    var st = 0x400000 + k * 4096;
    return {
      name: 'free-pages', start: st, size: 0x1000000 - st, color: 'free',
      label: '空闲页框（get_free_page 从这里出）· 自 0x400000 起累计已发出 ' + k + ' 页（阶段 7 占 2 页）',
      from: 'mem_init + fork/execve 取页'
    };
  }
  // 锚点是全量快照，但 phases.js 的 KERNEL_MEM 把池底画回 0x400000（那一刻还没人取页）。
  // 本帧表走到阶段 8 时池底已经抬到 k 页，所以锚点用这一句把 free-pages 那一格换掉，
  // 免得每进一个阶段面板就把已占的页"吐"回去。区域名不变 ⇒ V3/V9 照旧过。
  function kernelMemAt(k) {
    var base = L011.KERNEL_MEM, out = [], i;
    for (i = 0; i < base.length; i++) out.push(base[i].name === 'free-pages' ? freePages(k) : base[i]);
    return out;
  }

  S.push(
    /* ---------- 228：锚点（全量） ---------- */
    {
      no: 228, phase: 'execve', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 168, endLine: 175 },
      what: 'init() 在用户态醒来：setup(&drive_info) 拷盘参数 → open("/dev/tty0",O_RDWR) 拿 fd 0 → dup 两次凑出 1/2，三个 fd 全指向控制台。task[1] 从此有了"标准输入输出"。',
      why: 'init 的 ring3 是名符其实的：move_to_user_mode() 用 iret 把 CPL 降到 3（include/asm/system.h:1-14），main.c:138 的 fork 才让子任务去跑 init()。但 init 的"用户地址空间"其实是内核自己 —— copy_mem 给的段基址是 nr*0x4000000=0x04000000（kernel/fork.c:52），页表由 copy_page_tables 从内核恒等映射复制低 640KB（mm/memory.c:172 的 0xA0 特例），段限长还是 INIT_TASK 的 0x9f（include/linux/sched.h:127-128 → 640KB），所以 printbuf、argv_rc 这些躺在内核 .bss/.data 里的东西，用「用户指针」照样读写得到。这一步之后 printf 才有地方输出：fd 1 → tty 0 → con_write → 0xB8000。寄存器条里只有段选择子、EIP（System.map 的 init=0x64ec）、ESP（user_stack 顶 = 0x20e80+4096，init 的"用户栈"就是内核那一页）、CR0/CR3 与 EFLAGS 有出处，六个通用寄存器一律填 0 占位 —— 它们跨 int 0x80 不保留，画不出真值。这一行的 pid/slot 恰好都是 1（实测：task[1] 的 start_code=0x04000000、pid=1），后面几帧两者才开始分叉；它自己的 task_struct 躺在阶段 7 要的那一页（面板上 0x400000），所以它进内核时的栈顶是 esp0=0x401000。EFLAGS 是 0x202 而不是 0x200：bit1 在 386 之后恒 1，而 move_to_user_mode() 用的是 `pushfl`（include/asm/system.h:5）—— 它把当时内核的 EFLAGS 原样搬进 iret 帧，sti() 之后那一位是 1，所以 ring3 拿到的就是 0x202。屏幕此刻只有 bootsect 那一行：msg1 的内容是 13,10 + "Loading system ..." + 13,10,13,10（boot/bootsect.s:244-247），自带**两个**换行 ⇒ 文本行下面固定留一行空白，光标已经停在第 3 行（下标 2）行首，等着 sys_setup 的字幕。',
      cite: 'init/main.c:168-175,23-26,138；include/asm/system.h:1-14；kernel/fork.c:52；mm/memory.c:172；include/linux/sched.h:104,127-128；System.map init=0x64ec user_stack=0x20e80；boot/bootsect.s:244-247（msg1 自带两个 CRLF）',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80,
              EAX: 0x00000000, EBX: 0x00000000, ECX: 0x00000000, EDX: 0x00000000,
              ESI: 0x00000000, EDI: 0x00000000, EBP: 0x00000000,
              EFLAGS: 0x00000202, CR0: 0x80000003, CR3: 0x00000000 },
      phys: { upsert: kernelMemAt(2) },
      procs: { upsert: [
        { slot: 0, pid: 0, name: 'init_task', state: 'RUN',
          vm: { text: { start: 0x00000, size: 0x1B000 }, data: { start: 0x1B000, size: 0x1EAA1 - 0x1B000 },
                bss: { start: 0x1EAA1, size: 0x22F50 - 0x1EAA1 }, heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } },
          pages: [] },
        { slot: 1, pid: 1, name: 'init', state: 'RUN', fd: '/dev/tty0 ×3（本阶段建立）',
          vm: { text: { start: 0x00000, size: 0x1B000 }, data: { start: 0x1B000, size: 0x1EAA1 - 0x1B000 },
                bss: { start: 0x1EAA1, size: 0x22F50 - 0x1EAA1 }, heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } },
          pages: [{ l: 0, pte: 0x00000067, pa: 0x00000, perm: 'r-x' }] }
      ] },
      current: 1,
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', ''] }
    },

    /* ---------- 229–230：setup(&drive_info) —— 屏幕 L2/L3/L4 都出自这一次陷入 ---------- */
    {
      no: 229, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 172, endLine: 172, expect: 'setup((void *) &drive_info);' },
      what: 'init() 的第一条语句就是一个系统调用：setup(&drive_info)。_syscall1(int,setup,void *,BIOS) 展开成 "eax=__NR_setup、ebx=指针、int $0x80"，而 __NR_setup 就是 0（include/unistd.h:60 的注释原话 "used only by init, to get system going"）。屏幕上第二行字 `Partition table ok.` 是这一次陷入内核顺手打的。',
      why: 'setup 是 0.11 里唯一"由 init 触发、专门给内核自己用"的系统调用：处理函数 kernel/blk_drv/hd.c:71 的 sys_setup() 用 static int callable 保证只认第一次调用，第二次直接 return -1。所以它是"开机动硬盘驱动"的开关，而不是给用户程序用的。那行字幕的来历要更正一处常见说法：它**不是 hd_init() 打的**，而是 hd.c:136-152 这个 for 循环把每个盘的 MBR 用 bread() 读回来、验过 0x55AA、抄完 4 个分区项之后的 `if (NR_HD) printk("Partition table%s ok.\n\r",(NR_HD>1)?"s":"")`（:154-155）—— 实跑只有一个盘 ⇒ %s 是空串，原文就是 "Partition table ok."。顶栏到这一帧切进内核：CS=0x08 + EIP=sys_setup（System.map 0x13dfc）+ SS=0x10 + 内核栈（kernel/fork.c:94-95 的 esp0=PAGE_SIZE+(long)p、ss0=0x10；这一帧站在 init 自己身上，它那一页 task_struct = 面板上的 0x400000 ⇒ esp0 页顶 0x401000 往下：int 0x80 硬件压 SS/ESP/EFLAGS/CS/EIP 5 项到 0x400FEC、system_call.s:83-88 再压 ds/es/fs/edx/ecx/ebx 6 项到 0x400FD4、call sys_setup 再压 1 项到 0x400FD0，剩下的帧深属推演）；DS/ES=0x10、FS=0x17 也是 system_call.s:89-93 改的。EFLAGS 这一格**不**跟着换成 0x2：0x80 的门是 sched.c:411 的 set_system_gate，展开成 type=15 ⇒ 描述符类型 0xF = 32 位**陷阱门**，CPU 进门不清 IF，而 system_call.s 自己也没有 cli（这棵树里 :83 是 `push %ds`）⇒ 整次系统调用 IF 仍是 1，EFLAGS 保持 ring3 那份 0x202（bit1 恒 1）。真要把 IF 关掉得走进显式的 cli()…sti() 窗口，那是第 9 阶段帧 267 的事。',
      cite: 'init/main.c:172（syscall 宏在 :25；__NR_setup=0 在 include/unistd.h:60，该文件不在本帧表登记清单内）；实现整段在 kernel/blk_drv/hd.c:71-158（清单外：字幕 :154-155，bread 读分区表 :137-138，签名校验 :142-146）；System.map sys_setup=0x13dfc；kernel/fork.c:94-95；kernel/system_call.s:80-94；include/asm/system.h:22-40 + kernel/sched.c:411',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x00013DFC, ESP: 0x00400FB0 },
      vga: { put: 'Partition table ok.' }
    },
    {
      no: 230, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 111, expect: 'drive_info = DRIVE_INFO;' },
      what: '同一个系统调用的收尾：hd.c:156-157 连着执行 rd_load() 与 mount_root()，屏幕跟着多出 L3/L4 两行 —— `39065/62000 free blocks` 与 `19520/20666 free inodes`。这一帧本身讲的是 mount_root() 之前的另一件事：为什么 setup 传的是 &drive_info 而不是 BIOS 表的原地址 0x90080 —— main() 一进来就把 setup 收集来的 32 字节拷进了 .bss（main.c:102 定义、:111 赋值），传的是这份副本。',
      why: '两行字幕出自 fs/super.c 的 mount_root()：:269-274 数完 s_zmap 里 0 的个数打 `%d/%d free blocks`，:275-280 数 s_imap 打 `%d/%d free inodes`，两个分母就是超级块里的 s_nzones=62000、s_ninodes=20666（facts.js superblock 同值），分子是**空闲数**：本机按镜像的 imap（块 2..4）/zmap（块 5..12）逐位复算，free blocks = 39065、free inodes = 19520，与实跑屏幕逐字相同（inodes 那一圈的次数是 s_ninodes+1=20667 次，照 :276 的 `i=s_ninodes+1; while(--i>=0)`）。反直觉的地方在 drive_info 那一半：0x90000 那块 boot 参数区此时早就被 buffer_init() 铺成缓冲区池了（fs/buffer.c:361 从 4MB 往下逐 BLOCK_SIZE 铺，帧 26 已经把 boot-param 区域 drop 掉），不趁早拷走，等到 sched_init/fork 之后再读 0x90080 就是读别人的 buffer。内核侧这帧站在 mount_root()（System.map 0xd228）里，比 sys_setup 深一层调用，所以 ESP 再往下挪一档（帧深属推演，其余继承帧 229）。',
      cite: 'init/main.c:59（#define DRIVE_INFO (*(struct drive_info *)0x90080)）,102,111,172；fs/buffer.c:361；实现在 kernel/blk_drv/hd.c:156-157 与 fs/super.c:261-280（两文件均清单外）；System.map mount_root=0xd228 rd_load=0x14f98；facts.js superblock（s_ninodes 20666、s_nzones 62000）+ 镜像 imap/zmap 逐位复算（free 39065 / 19520）',
      regs: { EIP: 0x0000D228, ESP: 0x00400FA0 },
      vga: { put: '\r\n39065/62000 free blocks\r\n19520/20666 free inodes' }
    },

    /* ---------- 231–233：open("/dev/tty0") ---------- */
    {
      no: 231, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 173, expect: '(void) open("/dev/tty0",O_RDWR,0);' },
      what: 'setup 返回，顶栏回到 ring3（iret 把 system_call.s 压的那 6 项和 DS/ES/FS 逐个 pop 回去，EFLAGS 也换回带 IF 的那份）。紧接着 open("/dev/tty0",O_RDWR,0) 的返回值被 (void) 丢掉不要 —— 但它已经被填进 current->filp[0]：sys_open 从 fd=0 往上找第一个空的 filp 槽位，task[1] 刚 fork 出来时 filp[] 全空（INIT_TASK 的 /* filp */ {NULL,}），所以这一次拿到的就是 fd 0。',
      why: '这就是"标准输入"的全部来历：没有谁规定 0 是 stdin，只是这里第一个空位恰好是 0，后面所有用户程序都照这个约定写。fd 数组只是 struct file * 的数组（include/linux/sched.h:104，NR_OPEN=20 项，include/linux/fs.h:43）。',
      cite: 'init/main.c:173；include/linux/sched.h:104,124；include/linux/fs.h:43；找空位的循环在 fs/open.c:145-147（清单外，只作说明）；kernel/system_call.s:121-128（ret_from_sys_call 的 pop 序列）',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 }
    },
    {
      no: 232, phase: 'execve', tag: 'inferred', focus: 'mem',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 51, endLine: 61, expect: 'struct tty_struct tty_table[] = {' },
      what: '本仓库这棵源码树里没有 tty_open()，也没有 chr_dev[] 分发表 —— chr_dev_init() 是个空函数（kernel/chr_drv/tty_io.c:348-350），open 一个字符设备不做任何设备特定的初始化。tty 的"多态"是编译期写死在 tty_table[] 里的：第 0 项是控制台，write 钩子就是 con_write（tty_io.c:61）。',
      why: '推演部分：/dev/tty0 是主设备号 4、次设备号 0 的字符设备，这个判定在 fs/open.c:163-169（MAJOR(inode->i_zone[0])==4），fs/open.c 不在本帧表登记清单内，所以整帧标 inferred。另外教科书上"tty 有 columns/rows、控制台有 SCREEN_LENGTH"在这份 0.11 里都不存在：struct tty_struct 只有 termios/pgrp/stopped/write 四个字段加三个队列（include/linux/tty.h:45-53，清单外），80×25 是 con_init 直接写 VGA 寄存器配出来的。顶栏到这一帧又进内核（同一句 open 的 int 0x80 里面），EIP 记 sys_open 的符号起点 0xa9f7 —— 帧的 src 只能挂在清单内的 tty_io.c:51 上，但真正在做分派的是 fs/open.c，两边讲的是一次陷入。',
      cite: 'kernel/chr_drv/tty_io.c:51-64,348-350；fs/open.c:163-169（清单外）；include/linux/tty.h:45-53（清单外）；facts.js disk.dev=0x80；System.map sys_open=0xa9f7',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x0000A9F7, ESP: 0x00400FB0 }
    },
    {
      no: 233, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'include/linux/sched.h', line: 98, expect: 'int tty;' },
      what: 'task_struct 里的 tty 字段从 -1 变成 0：INIT_TASK 给的是 -1（include/linux/sched.h:123 的 /* fs info */ -1,0022,...），open 一个主设备号 4 的字符设备时顺手把 current->tty 记成次设备号，并把 tty_table[0].pgrp 记成 current->pgrp。',
      why: '这一格字段决定了"键盘上的 Ctrl-C 打断谁"：tty 中断处理只往 tty_table[channel].pgrp 那个进程组里塞 SIGINT（kernel/chr_drv/tty_io.c:111-120 的 tty_intr），而进程退出时只有 leader 才有权清掉这个 pgrp（kernel/exit.c:123-124）。所以帧 261 里那个 setsid() 不是可有可无的装饰。EIP 往下一层：这次赋值在 fs/open.c 的 open() 里（System.map open=0x181d8，sys_open 的直接 callee），ESP 相应再深一档；再往下的 namei/bread 调用链要到帧 242 才画。',
      cite: 'include/linux/sched.h:98,123；kernel/exit.c:123-124；kernel/chr_drv/tty_io.c:111-120；赋值语句在 fs/open.c:165-168（清单外），故整帧 inferred；System.map open=0x181d8 sys_open=0xa9f7',
      regs: { EIP: 0x000181D8, ESP: 0x00400FA0 }
    },

    /* ---------- 234–235：dup(0) 两次 ---------- */
    {
      no: 234, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 174, expect: '(void) dup(0);' },
      what: '回到 ring3 打第二次字：第一次 dup(0) → fd 1（标准输出）。dup 不改 file 结构，只是把 current->filp[0] 这个指针再抄一份到 filp[1]，并把 f_count 从 1 抬到 2。',
      why: '所以 fd 0 和 fd 1 不是"两个打开的文件"，是同一个 struct file 的两个名字：读写位置 f_pos 也是共享的。计数的语义可以照 fork 那边看 —— 复制 task 时挨个把 filp[i] 的 f_count++（kernel/fork.c:121-123），这就是"几个 fd 指向同一 inode"的记账方式。顶栏从这一帧起退回 init 的那条语句（ring3）；dup 的内核侧是 System.map 里的 sys_dup=0x119b8，本阶段不再为它单独切换。',
      cite: 'init/main.c:174；kernel/fork.c:121-123；include/linux/sched.h:104；System.map sys_dup=0x119b8（只在说明里出现，src 仍是 ring3 的调用点）',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 }
    },
    {
      no: 235, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 175, endLine: 175, expect: '(void) dup(0);' },
      what: '第二次 dup(0) → fd 2（标准错误）。到这里 filp[0]/[1]/[2] 三个槽位指向同一个 struct file，f_count=3，inode 就是 /dev/tty0。',
      why: '0.11 里没有"stderr 和 stdout 分开"这回事：0/1/2 三个都是同一个 tty。真正有区别的是 close_on_exec 的每一位（include/linux/sched.h:103，fs/exec.c:324-327 会在 execve 时按位关掉）—— 这正好是后面帧 252 里 /etc/rc 能活过 execve 的原因。',
      cite: 'init/main.c:175；include/linux/sched.h:103；fs/exec.c:324-327；kernel/fork.c:121-123',
      procs: { upsert: [{ slot: 1, pid: 1, name: 'init', state: 'RUN', fd: '0=1=2=/dev/tty0（f_count 3）' }] }
    },

    /* ---------- 236–238：两次 printf ---------- */
    {
      no: 236, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 157, expect: 'write(1,printbuf,i=vsprintf(printbuf, fmt, args));' },
      what: 'init() 自带的 printf 不是 libc 的那一个：先在 .bss 里的 printbuf[1024] 上 vsprintf 出字符串（main.c:42），然后一次 write(1,…) 陷入内核。输出路径：sys_write → tty_write(channel=0,…) → tty_table[0].write(tty) → con_write → 0xB8000 显存。',
      why: 'tty_write 在把字符塞进 write_q 之前还要做一次 OPOST|ONLCR 翻译 —— 遇到 \'\\n\' 先补一个 CR（kernel/chr_drv/tty_io.c:305-314 的 PUTCH(13,…)）。这就是源码里那些 printf 串尾为什么要写 "\\n\\r"：到了 tty 层会变成 CR LF CR，光标稳稳落在下一行行首。',
      cite: 'init/main.c:42,151-157；kernel/chr_drv/tty_io.c:291-322（tty_write 本体）、61（write 钩子＝con_write）'
    },
    {
      no: 237, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 176, endLine: 177, expect: 'printf("%d buffers = %d bytes buffer space\\n\\r",NR_BUFFERS,' },
      what: '第一行 printf 上屏，两个数都是实测：`3450 buffers = 3532800 bytes buffer space`。第二个数是 NR_BUFFERS*BLOCK_SIZE（main.c:177 的实参原文），也就是 3450×1024。',
      why: '这两个数以前空着，是怕编一个假真的。现在能补上，因为两边对上了：实跑屏幕给 3450/3532800；静态也能复算 —— NR_BUFFERS 由 buffer_init() 运行时逐 BLOCK_SIZE 数出来（fs/buffer.c:37 初值 0、:361 的 `while ((b -= BLOCK_SIZE) >= (void*)(h+1))`、:374 每轮 NR_BUFFERS++、:375-376 到 0x100000 就跳回 0xA0000 绕开显存与 ROM 影子区），头一侧从 start_buffer=&end 往上长，System.map 的 end/_end=0x22f50，buffer_end=4MB（main.c:116-122 那一档）。把这个循环原样模拟一遍，唯一命中的 sizeof(struct buffer_head) 是 36（include/linux/fs.h:68-81：b_data/b_blocknr/b_dev+四个 u8 补齐到 16B，再加 5 个指针）⇒ 3450 个。敏感性：S=32 会给 3463、S=40 会给 3437，都不是屏幕上的数。这一行是 L5，下面紧跟 L6，再往下 L7 才是 /etc/rc 打的 ` Ok.`（帧 258）。',
      cite: 'init/main.c:176-177,116-122；fs/buffer.c:33（start_buffer=&end）,37,361-377；include/linux/fs.h:49（BLOCK_SIZE=1024）,68-81（struct buffer_head）—— 清单外，只进 cite；System.map end=0x22f50 _end=0x22f50；实跑屏幕（QEMU + Bochs 各一次）3450 buffers = 3532800 bytes buffer space',
      vga: { put: '\r\n3450 buffers = 3532800 bytes buffer space' }
    },
    {
      no: 238, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 178, expect: 'printf("Free mem: %d bytes\\n\\r",memory_end-main_memory_start);' },
      what: '第二行是真值：memory_end − main_memory_start = 16777216 − 4194304 = 12582912 字节上屏（L6）。',
      why: '两个数都是前面阶段的产物：memory_end 由 setup 探到的 EXT_MEM_K=15360KB 加回低端 1MB 得 16MB（init/main.c:112-115），>12MB 那一档把 buffer_memory_end 和 main_memory_start 都定成 4MB（:116-122）。换行写在 put 的串首而不是串尾，是因为 merge.js 的 vga 语义固定为「先 put 再 enter」（js/merge.js:139-141），而上一帧的 put 停在 L5「3450 buffers = …」的行尾；实跑屏幕从 L0 到这里逐行对得上。',
      cite: 'init/main.c:112-122,178；facts.js mem.MEMORY_END=16777216 / MAIN_MEMORY_START=4194304',
      vga: { put: '\r\nFree mem: 12582912 bytes' }
    },

    /* ---------- 239–244：第一次 fork，子进程去开 /etc/rc ---------- */
    {
      no: 239, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 179, endLine: 180, expect: 'if (!(pid=fork())) {' },
      what: '开机后第一个 fork：sys_fork → copy_process(2,…) 用 get_free_page() 要一页放 task_struct，填进 task[2]，然后 *p=*current 整体复制，再逐项覆盖：state=TASK_UNINTERRUPTIBLE、pid=last_pid=2、father=1、tss.eax=0（子进程里 fork 返回 0 就靠这一格）。',
      why: '这一页同时还是子进程的内核栈：p->tss.esp0 = PAGE_SIZE + (long)p（kernel/fork.c:94）—— task_struct 和它的内核栈共用一页，页尾是栈顶，这是 0.11 里最省钱的一笔；面板上这一页 = 0x402000 ⇒ 儿子的 esp0=0x403000（帧 242 起的那些 0x402Fxx 就是从这儿数的）。pid=2 也是可算的：last_pid 初值 0（kernel/fork.c:22），sched_init 里那次 fork 发到 1，find_empty_process 的 ++last_pid（:141）现在给到 2；**槽位**也恰好是 2（:144-146 从 i=1 起第一个 NULL 槽），实测 rc shell 就是 slot 2 / pid 2、start_code=0x08000000 —— 这是全片最后一处 slot 与 pid 相等的地方，下一帧开始两者就分叉了。',
      cite: 'init/main.c:179；kernel/fork.c:22,69,78,81,82,84,85,94,98,141；include/linux/sched.h:4（NR_TASKS 64）；实测 slot/pid 见 notes/2026-09-20-pid-vs-slot.md §3（slot2 pid2 start_code=0x08000000）',
      phys: { upsert: [freePages(3)] },
      procs: { upsert: [{ slot: 2, pid: 2, name: 'init 的副本（还没 execve）', state: 'UNINT', fd: '0=1=2=/dev/tty0（f_count 4）',
        vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
              heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } }, pages: [] }] }
    },
    {
      no: 240, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 52, expect: 'new_data_base = new_code_base = nr * 0x4000000;' },
      what: 'copy_mem(2,p) 给 task[2]（槽位，不是 pid）的 LDT[1]/LDT[2] 换基址：nr=2 ⇒ 2*0x4000000 = 0x08000000（实测这个任务的 start_code 正是 0x08000000），然后 copy_page_tables(0x04000000, 0x08000000, 640KB) —— 再要一页当新页表（面板上 0x403000），把父进程 160 项 PTE 原样搬过去。顶栏还站在**父亲**这一摞上：copy_mem 是 sys_fork 的一部分，跑在 init 的内核栈（0x400F98），儿子要到帧 241 才第一次拥有 CPU。',
      why: '注意这里没有写时复制：PTE 直接共享、只把 mem_map[] 的引用计数 ++（mm/memory.c:183），main.c:13 的注释原话就是 "NO COPY ON WRITE (!!!)"。所以 fork 之后父子里外跑的是同一份物理内存 —— 也正因为它俩共享，帧 241 里子进程 close(0) 只会清掉子进程自己的 filp[0]，父进程的 fd 0 毫发无损。段基址用 nr 不用 pid 是这件事最直白的证据：将来交互 shell 复用槽位 2 而 pid 变成 4 时，它的段基址仍是 0x08000000（实测），而不是 4*0x4000000。',
      cite: 'kernel/fork.c:39,52,56,116；mm/memory.c:169,172,183；init/main.c:13-15；System.map copy_mem=0x7fa1 copy_process=0x8099 sys_fork=0x7862；实测 rc shell start_code=0x08000000 见 notes/2026-09-20-pid-vs-slot.md §3',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x00007FA1, ESP: 0x00400F98 },
      phys: { upsert: [freePages(4)] }
    },
    {
      no: 241, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 180, endLine: 182, expect: 'close(0);' },
      what: '换到刚生出来的儿子这边（同一个 init() 正文、同一条 iret 回 ring3 的路）：子进程 close(0) 把 filp[0] 清成 NULL、f_count--，然后 open("/etc/rc",O_RDONLY,0) —— 于是刚空出来的 0 号槽位被脚本占走。',
      why: '反直觉的是这个判断写法：`if (open("/etc/rc",O_RDONLY,0)) _exit(1);`。sys_open 成功时返回 fd 号，而这里 fd 恰好是 0；失败返回的是 -EACCES 之类的负数。所以"返回非 0 就自杀"完全成立，靠的就是前一行那个 close(0) 保证了最小空位是 0。顶栏回到 ring3，但栈已经不是父亲那一摞了：copy_mem 给子进程的段基址是 0x08000000，而它的"用户栈"和父亲共用同一页 user_stack（ESP 仍是 0x21E80 起算），这一点 main.c:13-15 的注释与帧 224（阶段 7）都强调过。',
      cite: 'init/main.c:180-182,173；include/linux/sched.h:104；kernel/fork.c:121-123（f_count 的记账法）；System.map sys_close=0xacb2 sys_open=0xa9f7',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 },
      current: 2,
      disk: 'clear'
    },
    {
      no: 242, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/buffer.c', line: 270, expect: 'struct buffer_head * bread(int dev,int block)' },
      what: 'open("/etc/rc") 走的是 bread：先查 inode 表拿根目录 inode 1（表项 @ hdc 0x3800，落在 block 13），再读它的 i_zone[0]=659 那块目录数据，12 个目录项里找 "etc" → inode 75。',
      why: 'block 659 是"分区里的第 659 块"（数据区第一块），跟"某个文件的第 0 块"是两回事 —— 面板上只有前者会点亮磁盘布局条，所以 note 里才写文件内的第几块。bread 也不是直接读盘：先 get_hash_table(dev,block) 找已经在池子里的 buffer，命中就不读盘（fs/buffer.c:186,214），所以 init 已经读过的块第二次是免费的。',
      cite: 'fs/buffer.c:186,214,270；facts.js rootInode（ino 1、off 0x3800、zones[0] 659）/ rootDir（etc → ino 75）；偏移公式见 design §7.2 与 facts.js fs.note；System.map bread=0xc5fe get_hash_table=0xc1df namei=0xfc83',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x0000C5FE, ESP: 0x00402F7C },
      disk: { dev: 0x80, block: 659, lba: 2 + 659 * 2, count: 2, inode: 1, zoneIdx: 0,
              note: 'bread(0x80, 659)：根目录 inode 1 的 i_zone[0] → 1024B 里 12 个目录项，etc = inode 75（facts.js rootDir）。目标地址是缓冲区池里某个 b_data，运行时才定，画不出。' }
    },
    {
      no: 243, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/buffer.c', line: 270 },
      what: '再 bread 一次：inode 75（etc 目录）的表项 @ hdc 0x4140（块 15 内偏移 0x160）→ 它的 i_zone[0]=3441 里找 "rc"。这次查得到了：块 3441 的 256 字节里 16 个 16 字节目录项，第 3 项就是 **rc = inode 76**，表项 @ hdc 0x4160，i_mode=0o100646、i_size=57、i_nlinks=1、**i_zone[0]=3442**。找到之后 fd 0 就归它了。',
      why: '此前这里留白，是因为 facts.js 只抽了 /、/bin、/Image、/bin/sh 四处。现在按 16 字节目录项手工解一遍就有了：struct dir_entry 是 `unsigned short inode + char name[NAME_LEN]`，NAME_LEN=14（include/linux/fs.h:36,157-160）⇒ 一项 16B，一项一项 strcmp。inode 表项偏移照 facts.js fs.note 的式子 0x3800+(N-1)*32：N=75 → 0x4140（块 15 的 0x160 处）、N=76 → 0x4160（同一块里再往后 32B）。block 3441 是 etc 目录数据，rc 自己的数据在 block 3442 —— 那 57 字节正是 /etc/rc 的三行脚本，L7 那行 ` Ok.` 来自它的第三行（帧 258）。bread 仍然先 get_hash_table 找现成的 buffer（fs/buffer.c:186,214），命中就不读盘。',
      cite: 'fs/buffer.c:186,214,270；facts.js rootDir（etc → ino 75、zones 3441）+ fs.note 的 inode 表项偏移式；include/linux/fs.h:36（NAME_LEN=14）,157-160（struct dir_entry ⇒ 一项 16 字节）—— 清单外；镜像 hdc-0.11.img 只读解析：块 3441 目录项 → inode 76 @ 0x4160、i_zone[0]=3442、i_size 57、mtime 2004-03-04T22:10:33Z；System.map bread=0xc5fe',
      disk: { dev: 0x80, block: 3441, lba: 2 + 3441 * 2, count: 2, inode: 75, zoneIdx: 0,
              note: 'bread(0x80, 3441)：etc 目录（inode 75）的 i_zone[0]，16 字节目录项里 rc = inode 76 → 表项 @ 0x4160 → i_zone[0]=3442、i_size=57（实测）' }
    },
    {
      no: 244, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 183, endLine: 184, expect: 'execve("/bin/sh",argv_rc,envp_rc);' },
      what: 'execve("/bin/sh", argv_rc, envp_rc) —— argv 只有 {"/bin/sh", NULL}，envp 只有 {"HOME=/", NULL}（main.c:162-163），命令行里没有 /etc/rc 这个名字。',
      why: '脚本是靠 fd 0 喂进去的：子进程刚把 /etc/rc 开成了标准输入，sh 起来后没人关它，于是"读脚本"和"读键盘"走的是同一条 read(0,…) 路径 —— 这就是为什么 /etc/rc 只需要写命令行、不需要 sh 后面的参数。envp 里 HOME=/ 也在这里定下，第二个 shell 用的是另一份（main.c:166 的 HOME=/usr/root）。',
      cite: 'init/main.c:162-163,180-184,166；/etc/rc 实测 inode 76、i_zone[0]=3442（帧 243）',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 },
      disk: 'clear',
      procs: { upsert: [{ slot: 2, pid: 2, name: 'init 的副本 → 即将变 sh', fd: '0=/etc/rc · 1=2=/dev/tty0' }] }
    },

    /* ---------- 245–256：do_execve 走一遍 ---------- */
    {
      no: 245, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 195, endLine: 196, expect: 'if ((0xffff & eip[1]) != 0x000f)' },
      what: 'sys_execve 把 trap 时压进内核栈的那个 eip 数组交出来，do_execve 第一件事就是查 eip[1]（压栈时的 CS）低 16 位是不是 0x000f —— 不是就 panic("execve called from supervisor mode")。',
      why: 'eip[] 就是 iret 帧：eip[0]=新 EIP、eip[1]=CS、eip[2]=EFLAGS、eip[3]=ESP（move_to_user_mode 的 push 顺序正好是它的倒影，include/asm/system.h:1-14）。所以帧 256 里"改 eip[0] 和 eip[3]"就等于换了程序的入口和栈指针 —— 换页、换段全靠改写一个中断帧，没有别的机制。init 的 CS 确实是 0x0f，所以它这次 execve 合法。顶栏从这一帧起整段留在内核里（245–256），EIP 用 System.map 的符号起点：sys_execve=0x7854 只是跳板，正文在 do_execve=0xe512；ESP=0x402F30 是按**儿子**（task[2] · pid 2）那一页 task_struct 算的 —— 面板上该页 = 0x402000 ⇒ esp0=0x403000 → 硬件 iret 帧 20B → 0x402FEC，system_call.s 的 6 次 push → 0x402FD4，call sys_execve → 0x402FD0，再往下是 sys_execve 转参数 + do_execve 自己的 `page[32]`（128B）与局部量 ⇒ 0x402F30；最后这一档是推演（结构体大小不在 System.map 里）。**从这一帧起栈换了主人**：跑 do_execve 的是刚 fork 出来的儿子，不再是 init 那一摞 0x400Fxx。',
      cite: 'fs/exec.c:182,195-196；include/asm/system.h:1-14；System.map do_execve=0xe512 sys_execve=0x7854；kernel/system_call.s:80-94；kernel/fork.c:94-95（esp0/ss0）',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x0000E512, ESP: 0x00402F30 }
    },
    {
      no: 246, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 193, expect: '\tunsigned long p=PAGE_SIZE*MAX_ARG_PAGES-4;' },
      what: 'MAX_ARG_PAGES=32（fs/exec.c:39）→ do_execve 在栈上开一个 page[32] 数组全清 0（:188,197-198），p 从 32*4096−4 = 0x1FFFC 起步。这 32 格只是"页框指针的目录"，一页都还没分配。',
      why: 'p 是"新进程栈顶在参数区里的偏移"，字符串是从 0x20000 那头倒着往下长的 —— 所以 copy_strings 里全是 --p、--tmp（:133）。128KB 的参数区上限就是这么来的（:36-37 的注释 "a maximum env+arg of 128kB"）。:333 那句是 `p += change_ldt(...)-MAX_ARG_PAGES*PAGE_SIZE`（**+=**，不是赋值），所以这个偏移最后要叠到段基相对地址上：参数区落在 0x3FE0000…0x4000000，p=0x1FFFC 的绝对起点是 0x3FFFFFC（数据段限长 0x4000000 减 4），帧 255/256 的算式全从这里长出来。',
      cite: 'fs/exec.c:34-39,188,193,197-198,333,161（data_limit=0x4000000）,170-175'
    },
    {
      no: 247, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 199, expect: 'if (!(inode=namei(filename)))' },
      what: 'namei("/bin/sh") 逐级查：/ → inode 1（表项 @ 0x3800，block 13；目录数据 block 659）→ bin → inode 3（表项 @ 0x3840，目录数据 block 784）→ sh → inode 6（表项 @ 0x38A0）。',
      why: '每下一级都是"读 inode 表项拿 i_zone[0] → bread 那个 block → 在 16 个目录项里 strcmp"。inode 号才是文件的本名，目录里存的只是 名字→inode号 的映射；所以 rm 一个正在跑的程序不影响执行，execve 拿到的是 inode 不是路径。inode 表项偏移 0x3800+(N-1)*32 在 facts.js 里已实测（rootInode.off 14336、shInode.off 14496 正好是 N=1 和 N=6）。顶栏下沉一层：EIP=namei（System.map 0xfc83，实现清单外是 fs/namei.c），ESP 再深一档。',
      cite: 'fs/exec.c:199；facts.js rootDir（bin → ino 3）/ binDir（sh → ino 6、zones 822）/ shInode.off=14496 / fs.note 偏移式；System.map namei=0xfc83 bread=0xc5fe bmap=0xb710（namei 本体在 fs/namei.c，清单外）',
      regs: { EIP: 0x0000FC83, ESP: 0x00402F10 },
      disk: { dev: 0x80, block: 784, lba: 2 + 784 * 2, count: 2, inode: 3, zoneIdx: 0,
              note: 'bread(0x80, 784)：/bin 目录（inode 3）的 i_zone[0]，55 个目录项里 sh = inode 6 = facts.js shInode' }
    },
    {
      no: 248, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 216, endLine: 220, expect: 'if (!(i & 1) &&' },
      what: '权限关：先要 S_ISREG（:205，目录和字符设备不能 execve），再看 i_mode 的执行位。/bin/sh 的实测 i_mode = 0o100717（facts.js shInode.mode 33231，modeStr "-rwx--xrwx"）—— 中间一组是 --x，init 是 uid 0，走 :212-215 的 >>=6 分支拿到 owner 位 7，最低位 1 → 放行。',
      why: '最后一道兜底是 `((inode->i_mode & 0111) && suser())`：只要任何一个人能执行，root 就能执行。反直觉的是这个镜像里 sh 的权限位是 0717（other 有 rwx、group 只有 x），纯历史遗留 —— 但按这段代码它照样能跑起来。EIP 回到 do_execve：这一串判定就在它正文里（:205-220），不是 callee。',
      cite: 'fs/exec.c:205-220；facts.js shInode.mode=33231 / modeStr；System.map do_execve=0xe512',
      regs: { EIP: 0x0000E512, ESP: 0x00402F30 },
      disk: 'clear'
    },
    {
      no: 249, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 221, endLine: 225, expect: 'if (!(bh = bread(inode->i_dev,inode->i_zone[0]))) {' },
      what: 'bread(0x80, 822)：只读 inode 6 的第一个 zone，因为 struct exec 头就在文件第 0 块（:225 `ex = *(struct exec *)bh->b_data`）。i_size=283652 B、i_zone[0..6]=822…828 加间接块 829 都在 facts.js 里。',
      why: '整个 execve 到这里为止一个正文页都没读 —— 文件 inode 被挂到 current->executable（帧 252），剩下的靠缺页现读（fs/exec.c:11-17 的注释原话 "no need to read anything but the header into memory … and page faults do the actual loading. Clean."）。822 是分区 block 号，同时也是"文件里的第 0 块"，note 里说清楚。那一块的头 32B 本机直读过（只读）：ZMAGIC 0413、a_text=266240、a_data=16384、a_bss=7096、a_syms=0、a_entry=0、a_trsize=a_drsize=0 —— 帧 250 的校验和帧 254 的 code_limit 都用这组数。',
      cite: 'fs/exec.c:11-17,221-225；facts.js shInode（ino 6、size 283652、zones 822-828、ind 829）；design §7.2 换算式 block N → hdc 0x400+N*1024；镜像 hdc-0.11.img 块 822 前 32B 只读解析（struct exec 字段见 include/a.out.h:6-15）；System.map bread=0xc5fe',
      regs: { EIP: 0x0000C5FE, ESP: 0x00402F10 },
      disk: { dev: 0x80, block: 822, lba: 2 + 822 * 2, count: 2, inode: 6, zoneIdx: 0,
              note: 'bread(0x80, 822) = /bin/sh 文件内第 0 块：取 32B 的 struct exec 头（ZMAGIC/a_text=266240/a_data=16384/a_bss=7096/a_entry=0），此后正文再不读' }
    },
    {
      no: 250, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 299, endLine: 305, expect: 'if (N_MAGIC(ex) != ZMAGIC || ex.a_trsize || ex.a_drsize ||' },
      what: 'a.out 头校验：这份 0.11 只认 ZMAGIC=0413，OMAGIC 0407 与 NMAGIC 0410（include/a.out.h:23,25,27）在这里都会被判 -ENOEXEC；还要求 a_trsize/a_drsize 为 0、N_TXTOFF(ex)==BLOCK_SIZE（:305）。/bin/sh 的实测头是 0413 / a_trsize=0 / a_drsize=0，三关全过；:301 那条 `i_size < a_text+a_data+a_syms+N_TXTOFF` 也过：283652 ≥ 266240+16384+0+1024=283648。',
      why: 'N_TXTOFF 对 ZMAGIC 是 1024（include/a.out.h:42-45：_N_HDROFF + sizeof(struct exec)，SEGMENT_SIZE 取 1024 时正好一块），意思是"正文从文件第 2 个块开始，头占满一块" —— 这样正文才能页对齐、才能按页缺页加载。OMAGIC 的正文紧贴在头后面（偏移 32），页对不上，所以这条路干脆不收。上一帧那块 1024B 里如果第 0、1 字节是 "#!"，走的就是 :226-296 的另一条路：把脚本文件名当参数插回 argv，换成解释器的 inode 重来一遍（restart_interp）。EIP 回到 do_execve：这一串校验写在它正文里（:299-309），bread 已经返回了。',
      cite: 'fs/exec.c:226,299-309,11-17（demand loading）；include/a.out.h:6-15,21-27,42-45；SEGMENT_SIZE=1024/PAGE_SIZE=4096 在 include/a.out.h:92-93；/bin/sh 头字段实测见帧 249；System.map do_execve=0xe512',
      regs: { EIP: 0x0000E512, ESP: 0x00402F30 }
    },
    {
      no: 251, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 311, endLine: 312, expect: 'p = copy_strings(envc,envp,page,p,0);' },
      what: 'copy_strings 先 envp 再 argv（倒序，因为要往下长）："HOME=/" 7 字节（含结尾 0）、"/bin/sh" 8 字节 → p 从 0x1FFFC 退到 0x1FFED，落进 page[31] 那一页；这一页是此刻唯一真正 get_free_page() 出来的页（:140）。',
      why: '算式：0x1FFFC − 7 − 8 = 0x1FFED（字符串长度取自 init/main.c:162-163 的字面量，含 NUL）；只有跨页时才再要页（:134-140）。15 个字节的字符串值得 1 页 —— 这就是"参数区"的真实开销，面板上它就是全池的第 5 页 0x404000。换算成段基相对地址：:333 的 `p += change_ldt(...)-0x20000` 之后 p = 0x1FFED + 0x3FE0000 = **0x3FFFFED**，正好在 0x3FE0000…0x4000000 这 32 页窗口的最后一页（page[31]）里。inferred 的部分是"恰好只用 1 页"这个结论（依赖上面两个长度）。EIP=copy_strings（System.map 里是 local 符号 t，仍有真值 0xe14e）。',
      cite: 'fs/exec.c:104-152,311-312（尤其 :133-140）,333；init/main.c:162-163（字符串字面量长度）；mm/memory.c:63-83（get_free_page）；System.map copy_strings=0xe14e get_free_page=0x986b；地址由上述算式推出，故 inferred',
      regs: { EIP: 0x0000E14E, ESP: 0x00402F10 },
      disk: 'clear',
      phys: { upsert: [freePages(5)] },
      procs: { upsert: [{ slot: 2, pid: 2, name: 'init 的副本 → 即将变 sh', note: '字符串区起点 0x3FFFFED（段基相对），栈表格还没建' }] }
    },
    {
      no: 252, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 321, expect: '\tcurrent->executable = inode;' },
      what: '"OK, This is the point of no return"：旧 executable 的 inode 被 iput，新的挂进 current->executable（include/linux/sched.h:102），32 个信号处理全清成 NULL（:322-323），然后按 close_on_exec 的位关 fd。',
      why: '关键在"按位"：sys_open 每次都会 current->close_on_exec &= ~(1<<fd)（fs/open.c:150，清单外），所以 fd 0/1/2 的位都是 0 —— /etc/rc 因此能活过这次 execve，新起来的 sh 一开门就是它的脚本（inode 76、57 字节三行，帧 243）。反过来 shell 里给某个 fd 设上 close_on_exec，就能做到"exec 之后自动关掉"。EIP 回 do_execve。',
      cite: 'fs/exec.c:318-327；include/linux/sched.h:102,103；init/main.c:181；fs/open.c:150（清单外，故这条只在 why 里说明）；System.map do_execve=0xe512 iput=0xb748',
      regs: { EIP: 0x0000E512, ESP: 0x00402F30 }
    },
    {
      no: 253, phase: 'execve', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 105, expect: 'int free_page_tables(unsigned long from,unsigned long size)' },
      what: '拆掉旧地址空间：对 LDT[1]（代码段）和 LDT[2]（数据段）各调一次 free_page_tables，把 task[2] 从 init 抄来的那 160 项 PTE 清掉，顺带把页表页本身还回去。',
      why: '为什么内核那 640KB 不会被顺手释放：free_page 只把 mem_map[] 的计数减一（mm/memory.c:96），copy_page_tables 共享时 ++ 过（:183），减回 1 就还在。反直觉的是它连页表页也 free（:126）—— 还掉的就是帧 240 要来的那张段页表页（面板上 0x403000），所以此刻 task[2] 的内存里只剩它那页 task_struct（0x402000，兼它的内核栈），用户地址空间是空的，直到下一帧才重建。EIP=free_page_tables=0x98fc（System.map，T 符号），两次调用是 :328-329 那两行传的 get_limit(0x0f)/get_limit(0x17)。',
      cite: 'fs/exec.c:328-329；mm/memory.c:105-131（尤其 :121-127）,89-99；kernel/fork.c:78,94（task_struct 兼内核栈）；System.map free_page_tables=0x98fc put_page=0x9b9b',
      regs: { EIP: 0x000098FC, ESP: 0x00402F10 },
      phys: { upsert: [freePages(4)] }
    },
    {
      no: 254, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 161, endLine: 175, expect: '\tdata_limit = 0x4000000;' },
      what: 'change_ldt(ex.a_text, page)：code_limit = a_text+PAGE_SIZE−1 再按页抹平（:159-160），data_limit 固定 0x4000000=64MB（:161），set_base/set_limit 改 current->ldt[1]/[2]，"pushl $0x17; pop %fs" 让 FS 指向新数据段（:169），最后把 32 格 page[] 里非空的倒着 put_page 到段尾。',
      why: 'a_text 现在有实测值了：/bin/sh 的 a_text=266240=0x41000 ⇒ code_limit = (0x41000+0xFFF)&0xFFFFF000 = **0x41000**（正文段限长正好一整页对齐，一点余量都不多给）。段基址还是 copy_mem 给的 0x08000000（kernel/fork.c:52），而 :170-175 那个循环是从 `data_base+data_limit` 往下逐格退：只有 page[31] 非空 ⇒ 唯一一次 put_page 落在 0x08000000+0x4000000−0x1000 = **0x0BFFF000**（段基相对 0x3FFF000），也就是整个 64MB 段里只映射了最后那一页。put_page 会在缺页表时再要一页当页表（mm/memory.c:211，面板上 free-pages 因此又缩一格 —— 刚还掉的那张 0x403000 立刻又被这张段尾页表领走），并写下 PTE = 页框|7 —— bit0 Present、bit1 R/W、bit2 User，所以用户态能读写自己的栈（:216）。EIP=change_ldt=0xe359（local 符号 t）。',
      cite: 'fs/exec.c:154-177,333；kernel/fork.c:52；mm/memory.c:197-219（put_page）；include/linux/sched.h:106（ldt[3]：0-zero 1-cs 2-ds&ss）,217（set_base）；System.map change_ldt=0xe359 put_page=0x9b9b；a_text=266240 实测见帧 249',
      regs: { FS: 0x0017, EIP: 0x0000E359, ESP: 0x00402F10 },
      phys: { upsert: [freePages(5)] }
    },
    {
      no: 255, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 51, endLine: 58, expect: '\tsp = (unsigned long *) (0xfffffffc & (unsigned long) p);' },
      what: 'create_tables(p, argc=1, envc=1)：sp 先 4 字节对齐，往下留 envp[2] 与 argv[2] 两格，再把 envp、argv、argc 三个字压栈，然后把字符串地址逐个写进 argv/envp 表里，返回新的 sp。',
      why: '算式全在这儿：帧 251 的 p=0x3FFFFED → `0xfffffffc & p` 抹平成 0x3FFFFEC → 减 2 个字（envc+1）→ 减 2 个字（argc+1）→ 再 3 次 --sp（envp、argv、argc）⇒ **ESP=0x3FFFFD0**；start_stack = ESP & 0xfffff000 = 0x3FFFF000（:338），正好就是帧 254 唯一映射了的那一页 —— 新程序一进门栈就是可写的，不会一上来就缺页。这就是新程序 _start 一进门在栈上看到的东西：argc、argv[]、envp[]，一个字节都不是 libc 塞的。0x3FFFFD0 是段基相对偏移，线性地址要加基址 0x08000000 ⇒ 0x0BFFFFD0。旧版本这里写成 0x3FEFFD0：那是把 `p += …`（:333）当成了赋值，少加了一整页，落在没映射的 0x3FE0000 上，本次修掉。EIP=create_tables=0xdf9d。',
      cite: 'fs/exec.c:46-70,333,334,338；init/main.c:162-163（argc/envc 各 1）；System.map create_tables=0xdf9d；页对齐与位移全部来自上面这几行的算式，故标 inferred',
      regs: { EIP: 0x0000DF9D, ESP: 0x00402F0C }
    },
    {
      no: 256, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 344, endLine: 345, expect: 'eip[0] = ex.a_entry;' },
      what: '收尾三件事：bss 尾巴在页内补 0（:341-343 的 while (i&0xfff) put_fs_byte(0,…)），然后把中断帧里的 eip[0] 换成 ex.a_entry、eip[3] 换成新 ESP —— int 0x80 那句 iret 一执行，CPU 就"返回"到新程序的第一条指令。',
      why: 'a_entry / a_text / a_data / a_bss 这四个数以前不在 facts.js 里，现在实测到了（镜像块 822 的头 32B，只读）：a_entry=0、a_text=266240、a_data=16384、a_bss=7096 ⇒ eip[0]=0、eip[3]=0x3FFFFD0（帧 255），current->end_code=266240、end_data=282624、brk=289720=0x46BB8（:335-337）。顶栏的 EIP 仍是内核的 do_execve=0xe512 —— 这一帧站在"改写中断帧"这个动作上，还没 iret，用户态的 PC 要等帧 263 那一侧才谈。补 0 那一圈（:341-343 的 `i = a_text+a_data; while (i&0xfff) put_fs_byte(0,…)`）对 /bin/sh 一次都不执行：266240+16384 = 282624 = 0x45000 正好页对齐，i&0xfff=0 直接出局 —— 所以 bss 那 7096 字节的清零靠的是别处（0.11 这里根本不清，ash 自己踩 .bss）。',
      cite: 'fs/exec.c:335-345；include/a.out.h:6-15（struct exec 的字段）；init/main.c:184（execve 若返回就直接 _exit(2)）；/bin/sh 头字段实测见帧 249；System.map do_execve=0xe512',
      regs: { EIP: 0x0000E512, ESP: 0x00402F30 },
      procs: { upsert: [{ slot: 2, pid: 2, name: 'sh（跑 /etc/rc）', state: 'RUN', fd: '0=/etc/rc · 1=2=/dev/tty0',
        vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
              heap: { start: 0, size: 0 }, stack: { top: 0x4000000, size: 4096 } },
        pages: [{ l: 0x3FFF, pte: 0x00404007, pa: 0x00404000, perm: 'rw-' }] }] },
      current: 2
    },

    /* ---------- 257–258：init 收尸；rc 的第三行上屏 ---------- */
    {
      no: 257, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 186, endLine: 188, expect: '\tif (pid>0)' },
      what: '父进程 init 走进 while (pid != wait(&i)) /* nothing */; —— 空转不是真空转：sys_waitpid 找不到已死的儿子时会 current->state=TASK_INTERRUPTIBLE 再 schedule()，睡在 SIGCHLD 上。顶栏回到 ring3（这一帧站在 init 的那条语句上，儿子那侧的内核栈已经不在画面里了）。',
      why: 'wait() 是 waitpid(-1,&i,0)，pid<0 那支在 sys_waitpid 里表示"等任意儿子"（kernel/exit.c:154-163）。儿子 _exit 时 tell_father(current->father) 把父亲唤醒（kernel/exit.c:131）；如果等到的不是自己那个 pid，循环就再睡一次 —— 这就是"不许别人替我收尸"。注意这一轮 :186-188 的 wait **不打印任何东西**：那个 `printf("\n\rchild %d died with code %04x\n\r",pid,i)` 在 :205，属于下面 while(1) 的第二轮，只有登录 shell 退出时才会执行（真机实测：屏幕从 L6 直接跳到 rc 打的 L7，中间没有任何 child died 行）。',
      cite: 'init/main.c:186-188,202-205；kernel/exit.c:141,149-163,183-192,131；kernel/sched.c:104,141；System.map sys_waitpid=0x939f',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 },
      procs: { upsert: [{ slot: 1, pid: 1, name: 'init', state: 'INT（wait）' }] },
      current: 1
    },
    {
      no: 258, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/exit.c', line: 129, endLine: 131, expect: '\tcurrent->state = TASK_ZOMBIE;' },
      what: '脚本跑完，sh 退出 → do_exit：两次 free_page_tables（先按代码段限长、再按数据段的 64MB，:105-106）拆掉地址空间，挨个 sys_close 关 fd（:114-116），置 TASK_ZOMBIE、把 exit_code 留给父亲，tell_father 后 schedule()。屏幕上的 L7 ` Ok.` 是它死前干的最后一件事 —— /etc/rc 第三行 `echo " Ok. "` 的输出。',
      why: 'L7 的时序要单独讲：/etc/rc 全文实测 3 行（inode 76 的 i_zone[0]=3442 那 57 字节）：`/etc/update &`、`echo "/dev/hd1 /" > /etc/mtab`、`echo " Ok. "`（第三行首尾各一个空格，屏幕上看到的就是 ` Ok.`）。三行都在这一帧之前由同一个 sh 跑完，字幕落在这里代表"脚本收尾"这个状态点。副作用还有一处，而且它是**下一个 pid 去哪了**的唯一答案：第一条的 & 让 rc shell 先 fork 一个后台子进程去 execve /etc/update，那一次 `find_empty_process()` 拿走 **槽位 3、pid 3**（实测：task[3] 的 start_code=0x0C000000=3*0x4000000、pid=3、`tss.ldt=88=_LDT(3)`、`tty=-1`、`pgrp=sess=0` 说明它没 setsid、是个后台作业）。这一帧 do_exit 的 :107-113 又把"父亲是我"的孩子全体改成 `father=1`（源码注释自己写着 "Must change it to make father 1"），所以 update 从这一帧起挂在 init 名下 —— 实测读数 father=1 正是这件事。等 rc shell 死掉、槽位 2 空出来，下一帧的登录 shell 拿到的就是**槽位 2 + pid 4**：槽位由"从 i=1 起第一个 NULL"决定（:144-146，实测复用），pid 由只进不退的 ++last_pid 决定（:141），两者从这一刻起再也不相等。实跑 `exit` 之后 init 打的正是 `child 4 died with code 0000`（init/main.c:205 打的是 wait() 的返回值 = sys_fork 返给 init 的 last_pid）。本帧表从此**双标**：`slot` 进面板、`pid` 进屏幕文本。exit_code 那一栏是算得出的：sys_exit(code) → do_exit((code&0xff)<<8)（:136-138），正常 exit(0) → 0 → "%04x" 打 0000；若走帧 241/244 那两路失败分支的 _exit(1)/_exit(2) 则是 0100/0200。收尸在 sys_waitpid 的 TASK_ZOMBIE 分支：取 exit_code、release() 把 task[2] 摘掉并 free_page（:174-176,28）—— 三页（task_struct 0x402000、段页表 0x403000、arg 页 0x404000）一起回池子，池底因此从 0x405000 退到 0x402000。**update 那 3 页不在账上**：它的 fork/execve 发生在这一帧之前、却没有逐帧画，面板的 free-pages 只跟着"画出来的取页动作"走，这是本阶段唯一一处台账与真实占用不符的地方：池底画在 0x402000，可 0x402000 往上其实还散着 update 的 3 页没被算进来。顶栏这一格挂的是儿子最后那摞内核栈（ESP=0x402F80 = 它自己那页 0x402000 的 esp0=0x403000 往下数），可 `current` 已经回到 slot 1 —— 这一帧同时讲"它在死"和"init 收尸"两件事，寄存器站在儿子那边、进程行的消失站在 init 那边。',
      cite: 'kernel/exit.c:105-106,107-113（把孤儿的 father 改成 1）,114-116,129-131,136-138,170-177,19-33；init/main.c:186-188,202-206,182,184；__NR_sync=36 见 include/unistd.h:96（清单外）；/etc/rc 实测三行与 inode 76/zone 3442 见帧 243；System.map do_exit=0x90fe release=0x8e48 sys_waitpid=0x939f；实跑（QEMU/Bochs）屏幕 L7 = 一个空格 + Ok.，`exit` 后 = child 4 died with code 0000；/etc/update 的 slot3/pid3/tty=-1/father=1/state=1 为 QEMU 只读物理内存实测，见 notes/2026-09-20-pid-vs-slot.md §3、§6',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x000090FE, ESP: 0x00402F80 },
      vga: { put: '\r\n Ok.' },
      phys: { upsert: [freePages(2)] },
      procs: { drop: [2], upsert: [
        { slot: 1, pid: 1, name: 'init', state: 'RUN（wait 返回）', fd: '0=1=2=/dev/tty0' },
        { slot: 3, pid: 3, name: '/etc/update（/etc/rc 第一行的后台作业）',
          state: 'INT（实测 state=1；本帧 do_exit:107-113 把它的 father 从 2 改成 1）',
          fd: '0=/etc/rc · 1=2=/dev/tty0（继承 rc shell，close_on_exec 全 0 ⇒ 活过 execve）· tty 实测 -1',
          vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
                heap: { start: 0, size: 0 }, stack: { top: 0x4000000, size: 4096 } },
          pages: [] }
      ] }
    },

    /* ---------- 259–263：第二个 fork → 登录 shell ---------- */
    {
      no: 259, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 190, endLine: 192, expect: '\t\tif ((pid=fork())<0) {' },
      what: 'while(1) 里再 fork 一个：这一行代码要的是"一个新任务"，机器给的是**槽位 2**（上一轮那个 rc shell 刚被 release，:144-146 从 i=1 扫到的第一个 NULL 又是它）+ **pid 4**（:141 的 ++last_pid 只进不退，前面已经被 init=1、rc shell=2、update=3 走到 3，这次自增成 4）。这次 fork 失败会 printf("Fork failed in init") 然后 continue —— 上一轮（:186-188）是不管失败直接 while 死等，两轮的错法不一样。',
      why: '槽位与 pid 在这一帧正式分家，两者都有实测背书：`xp/64xw 0x1c160` 读出来 task[2] 这一项在 rc shell 死后回到 0，再 fork 又指回同一页（`t=00fdb000`，notes §2/§3/§4#5 —— 连物理页都被复用，pid 却从 4 一路跳到 12）；`p->pid = last_pid`（fork.c:84）给的是 4，屏幕上 `child 4 died with code 0000`（init/main.c:205 打 wait() 的返回值）独立确认同一个数。**段基址只看槽位**：2*0x4000000 = 0x08000000（:52 用的是 nr，不是 pid），实测这个登录 shell 的 start_code 与 ldt[1]/ldt[2] 基址都正是 0x08000000，而它的 pid 是 4 —— 4*0x4000000=0x10000000 那个值是**下一个新槽位**（hello 占的 slot 4）的，不是它的。旧版把这里写成"task[3]、按槽位标 pid"，于是同一个字段一会儿是一会儿二，本次拆成 `{slot:2, pid:4}` 两个字段。',
      cite: 'init/main.c:189-192；kernel/fork.c:116,136-148,52,84；kernel/exit.c:19-33；实跑：exit → logout → 空行 → child 4 died with code 0000（init/main.c:205 的格式串）；System.map release=0x8e48；slot2/pid4 与复用同一页 t=00fdb000 见 notes/2026-09-20-pid-vs-slot.md §3、§4#5、§5',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 },
      phys: { upsert: [freePages(4)] },
      procs: { upsert: [{ slot: 2, pid: 4, name: 'init 的副本（还没 execve）', state: 'UNINT', fd: '0=1=2=/dev/tty0（f_count 4）',
        vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
              heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } }, pages: [] }] },
      current: 1
    },
    {
      no: 260, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 195, expect: '\t\t\tclose(0);close(1);close(2);' },
      what: '第二个儿子先把 0/1/2 三个 fd 全关掉 —— 和上一路只关 fd 0 不一样。',
      why: '上一路要保住 /etc/rc，这一路要的是"干干净净重新认领终端"：三个 filp 槽位空出来，f_count 各减一（父进程的 0/1/2 仍然指着 tty，不受影响），紧接着的 open+dup+dup 会重新拿到 0/1/2。看着像脱裤子放屁，但少了这一步，setsid 之后 current->tty 就没法在 open 里被填上（fs/open.c:165-168 的条件是 leader 且 tty<0）。',
      cite: 'init/main.c:195,197-199；include/linux/sched.h:104；kernel/fork.c:121-123；fs/open.c:165-168（清单外）'
    },
    {
      no: 261, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'init/main.c', line: 196, expect: '\t\t\tsetsid();' },
      what: 'setsid()：把儿子变成"会话首进程"—— session = pgrp = pid、leader = 1，从此它自己就是一个会话的头。实测这一格读出来是 `pgrp=sess=4 & lead=1`（notes §3 的 slot2 那行），等于给"交互 shell 的 pid 是 4"再添一条与 `child 4 died` 互相独立的证据。',
      why: '三个字段都在 task_struct 的同一行里（long pid,father,pgrp,session,leader;，include/linux/sched.h:91），copy_process 里 leader 是被显式清 0 的（kernel/fork.c:89 "process leadership doesn\'t inherit"），所以必须靠 setsid 挣。为什么要紧：Ctrl-C 只发给 tty_table[ch].pgrp 那一组（kernel/chr_drv/tty_io.c:111-120），而这个 pgrp 是"会话首进程 open 终端时"登记的；不 setsid 的话 shell 和 init 同组，键盘上一个 ^C 会把 init 一起打断。handler 是 kernel/sys.c:206 的 sys_setsid，不在本帧表登记清单内，故整帧标 inferred。',
      cite: 'init/main.c:196；include/linux/sched.h:91；kernel/fork.c:89,121；kernel/chr_drv/tty_io.c:111-120；kernel/exit.c:123-124；kernel/sys.c:206（清单外）；System.map sys_setsid=0x8d8c（本帧 src 是 ring3 的那条语句，顶栏不换内核栈）'
    },
    {
      no: 262, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'init/main.c', line: 200, expect: '\t\t\t_exit(execve("/bin/sh",argv,envp));' },
      what: '重开 /dev/tty0 + dup 两次（:197-199）之后 execve("/bin/sh", argv, envp) —— 同一份 inode 6、同一条 do_execve 路径，只有 argv[0] 与 envp 换了：argv[0] 是 "-/bin/sh"，envp 是 "HOME=/usr/root"。',
      why: '"-/bin/sh" 里的减号不是路径，是告诉 sh "我是登录 shell"（argv[0] 首字符是 \'-\' 的 Unix 惯例），于是它启动时去读 /etc/profile（镜像里真实存在：inode 82、i_zone[0]=3520、147 字节，内容见帧 263）—— 这一步的动作在 ash 正文里，本树源码之外，属推演。HOME 也从上一路的 / 换成 /usr/root。栈偏移按帧 251/255 那套算式再来一遍：0x1FFFC − 15("HOME=/usr/root"+NUL) − 9("-/bin/sh"+NUL) = 0x1FFE8，:333 的 `p +=` 把它抬到段基相对 0x3FE0000 之上 ⇒ p=0x3FFFFE8（已经 4 字节对齐，不用再抹），减 7 个字（envp[2]+argv[2]+压栈 3 个）⇒ **ESP=0x3FFFFCC**、start_stack=0x3FFFF000；**槽位 2** ⇒ 段基址 2*0x4000000=0x08000000 ⇒ 线性 0x0BFFFFCC（pid 是 4，可它跟这个地址没有关系 —— 段基址是 slot 的函数，fork.c:52 写的就是 nr）。旧帧这里写的是 0x3FEFFE8/0x3FEFFCC/0x0FFEFFCC —— 那是把 :333 的 `+=` 当成了赋值、少叠一页的结果，本次与帧 255 一起修掉。外层 _exit(...) 是保险：execve 若失败就带着错误码退出，别让儿子跑回 init 的父代码。',
      cite: 'init/main.c:165-166,197-200；fs/exec.c:311-312,333-334,46-58,161；kernel/fork.c:52（nr=2 ⇒ 0x08000000，实测 start_code 同值）；镜像 /etc/profile inode 82/zone 3520（只读）；算式见 why，故 inferred',
      phys: { upsert: [freePages(5)] }
    },
    {
      no: 263, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 200, endLine: 204 },
      what: 'iret 之后 task[2]（slot 2 · pid 4）落到 sh 的第一条指令（实测 a_entry=0，正文从逻辑地址 0 起），登录 shell 读 /etc/profile：`cd $HOME` ⇒ cwd=/usr/root，再把 PS1 设成 \'[`pwd`]# \'（前后那对单引号是 shell 的引用语法）⇒ 命令替换出 /usr/root，屏幕上出现 L8 `[/usr/root]# `（# 后面还有一个空格），然后卡在 read(0,…) 等键盘。init 回到 while(1) 的 wait 上，本阶段到此为止。',
      why: '提示符不是内核打的，也不是硬编码的：镜像里 /etc/profile（inode 82，i_zone[0]=3520，147 字节，只读实测）全文是 `# commands common to all logins` / `TERM=console` / `cd $HOME` / `PS1=\'[`pwd`]# \'` / `PS2=\'> \'` / 两条 alias / `export TERM PS1 PS2` / `umask 066` —— PS1 里那对反引号是命令替换，pwd 打出的就是刚 cd 过去的 $HOME=/usr/root（HOME 由帧 262 的 envp 给）。所以 L8 原文是 13 个字符含尾空格；面板上写成 \'[/usr/root]#\' 不含尾空格，尾空格由下一阶段第一个回显串的前导空格补上（merge.js 的锚点光标按"末行行尾"推，帧 264 的 lines 就这么接）。sh 的正文此刻一个字节都还没进内存 —— current->executable 已挂好 inode 6，第一条取指缺页才由 do_no_page 拿 (线性地址−start_code)/BLOCK_SIZE 换算出文件里的块号、bmap+bread_page 现读现映射（mm/memory.c:366-398，:384 的注释 "remember that 1 block is used for header" 正好印证帧 250 的 N_TXTOFF=1024），最后 put_page 建映射（:394）。这是第 9 阶段的起点。页框记账停在**全池累计 5 页**（池底 0x405000）：本阶段这 3 页是 slot 2 的 task_struct 0x402000（兼它的内核栈，esp0=0x403000）+ 段尾页表 0x403000 + 一页 argv/envp 0x404000，另 2 页是阶段 7 给 init 的 0x400000/0x401000；栈那一格写成 {top: 0x4000000, size: 4096} = start_stack 那一页（0x3FFFF000…0x4000000），这样面板上 stack 区间正好含住 ESP=0x3FFFFCC —— 旧值 top=0x3FEFFCC 与 ESP 差了一整页且落在没映射的页上。',
      cite: 'init/main.c:200-204；fs/exec.c:11-17,321（demand loading + executable）；include/asm/system.h:1-14（iret 帧）；mm/memory.c:366-398（do_no_page）,197-219（put_page）；fs/buffer.c:299（bread_page）；镜像 /etc/profile inode 82、zone 3520、147B 全文只读实测；实跑屏幕 L8 = [/usr/root]# （含尾空格）；System.map do_no_page=0xa1f2 bmap=0xb710',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x00000000, ESP: 0x003FFFFCC, EFLAGS: 0x00000202 },
      vga: { put: '\r\n[/usr/root]#' },
      procs: { upsert: [{ slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'RUN', fd: '0=1=2=/dev/tty0（新会话：实测 pgrp=sess=4、tty=0）',
        vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
              heap: { start: 0, size: 0 }, stack: { top: 0x4000000, size: 4096 } },
        pages: [{ l: 0x3FFF, pte: 0x00404007, pa: 0x00404000, perm: 'rw-' }] }] },
      current: 2
    }
  );
})();
