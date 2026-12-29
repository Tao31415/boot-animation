// 阶段 8：init() 打开控制台、fork + execve 出两个 /bin/sh —— 36 帧（步号 228–263）。
// 页框地址为 16 MB 高端向下的示例。寄存器地址来自符号时代表函数入口。
(function () {
  'use strict';
  var S = window.L011.STEPS;

  var freePages = L011.freePages;
  var kernelMemAt = L011.kernelMemAt;

  S.push(
    /* ---------- 228：锚点（全量） ---------- */
    {
      action: "task[1] 进入 init，准备挂载根文件系统。",
      no: 228, phase: 'execve', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 168, endLine: 175 },
      what: 'init() 在用户态醒来：setup(&drive_info) 拷盘参数 → open("/dev/tty0",O_RDWR) 拿 fd 0 → dup 两次凑出 1/2，三个 fd 全指向控制台。task[1] 从此有了"标准输入输出"。',
      why: "子进程从 fork 的返回点进入 init()。接下来的 setup 系统调用读取硬盘信息并挂载根文件系统，和早期的 boot/setup.s 是两个步骤。",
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
          pages: [{ l: 0, pte: 0x00000005, pa: 0x00000, perm: 'r-x' }] }
      ] },
      current: 1,
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', ''] }
    },

    /* ---------- 229–230：setup(&drive_info) —— 屏幕 L2/L3/L4 都出自这一次陷入 ---------- */
    {
      action: "调用 setup 读取分区表，屏幕显示分区检查结果。",
      no: 229, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 172, endLine: 172, expect: 'setup((void *) &drive_info);' },
      what: 'init() 的第一条语句就是一个系统调用：setup(&drive_info)。_syscall1(int,setup,void *,BIOS) 展开成 "eax=__NR_setup、ebx=指针、int $0x80"，而 __NR_setup 就是 0（include/unistd.h:60 的注释原话 "used only by init, to get system going"）。屏幕上第二行字 `Partition table ok.` 是这一次陷入内核顺手打的。',
      why: "sys_setup 使用保留的 BIOS 硬盘参数，解析分区表并挂载根文件系统。示例从用户态切到内核栈。",
      cite: 'init/main.c:172（syscall 宏在 :25；__NR_setup=0 在 include/unistd.h:60，该文件不在本帧表登记清单内）；实现整段在 kernel/blk_drv/hd.c:71-158（清单外：字幕 :154-155，bread 读分区表 :137-138，签名校验 :142-146）；System.map sys_setup=0x13dfc；kernel/fork.c:94-95；kernel/system_call.s:80-94；include/asm/system.h:22-40 + kernel/sched.c:411',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x00013DFC, ESP: 0xFFFFB0 },
      vga: { put: 'Partition table ok.' }
    },
    {
      action: "挂载根文件系统，打印空闲块与空闲 inode 数。",
      no: 230, evidence: 'record', phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 111, expect: 'drive_info = DRIVE_INFO;' },
      what: '同一个系统调用的收尾：hd.c:156-157 连着执行 rd_load() 与 mount_root()，屏幕跟着多出 L3/L4 两行 —— `39065/62000 free blocks` 与 `19520/20666 free inodes`。这一帧本身讲的是 mount_root() 之前的另一件事：为什么 setup 传的是 &drive_info 而不是 BIOS 表的原地址 0x90080 —— main() 一进来就把 setup 收集来的 32 字节拷进了 .bss（main.c:102 定义、:111 赋值），传的是这份副本。',
      why: '两行字幕出自 fs/super.c 的 mount_root()：:269-274 数完 s_zmap 里 0 的个数打 `%d/%d free blocks`，:275-280 数 s_imap 打 `%d/%d free inodes`，两个分母就是超级块里的 s_nzones=62000、s_ninodes=20666（facts.js superblock 同值），分子是**空闲数**：本机按镜像的 imap（块 2..4）/zmap（块 5..12）逐位复算，free blocks = 39065、free inodes = 19520，与实跑屏幕逐字相同（inodes 那一圈的次数是 s_ninodes+1=20667 次，照 :276 的 `i=s_ninodes+1; while(--i>=0)`）。反直觉的地方在 drive_info 那一半：0x90000 那块 boot 参数区此时早就被 buffer_init() 铺成缓冲区池了（fs/buffer.c:361 从 4MB 往下逐 BLOCK_SIZE 铺，帧 26 已经把 boot-param 区域 drop 掉），不趁早拷走，等到 sched_init/fork 之后再读 0x90080 就是读别人的 buffer。内核侧这帧站在 mount_root()（System.map 0xd228）里，比 sys_setup 深一层调用，所以 ESP 再往下挪一档（帧深属推演，其余继承帧 229）。',
      cite: 'init/main.c:59（#define DRIVE_INFO (*(struct drive_info *)0x90080)）,102,111,172；fs/buffer.c:361；实现在 kernel/blk_drv/hd.c:156-157 与 fs/super.c:261-280（两文件均清单外）；System.map mount_root=0xd228 rd_load=0x14f98；facts.js superblock（s_ninodes 20666、s_nzones 62000）+ 镜像 imap/zmap 逐位复算（free 39065 / 19520）',
      regs: { EIP: 0x0000D228, ESP: 0xFFFFA0 },
      vga: { put: '\r\n39065/62000 free blocks\r\n19520/20666 free inodes' }
    },

    /* ---------- 231–233：open("/dev/tty0") ---------- */
    {
      action: "setup 返回用户态，准备打开控制台。",
      no: 231, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 173, expect: '(void) open("/dev/tty0",O_RDWR,0);' },
      what: 'setup 返回，顶栏回到 ring3（iret 把 system_call.s 压的那 6 项和 DS/ES/FS 逐个 pop 回去，EFLAGS 也换回带 IF 的那份）。紧接着 open("/dev/tty0",O_RDWR,0) 的返回值被 (void) 丢掉不要 —— 但它已经被填进 current->filp[0]：sys_open 从 fd=0 往上找第一个空的 filp 槽位，task[1] 刚 fork 出来时 filp[] 全空（INIT_TASK 的 /* filp */ {NULL,}），所以这一次拿到的就是 fd 0。',
      why: '这就是"标准输入"的全部来历：没有谁规定 0 是 stdin，只是这里第一个空位恰好是 0，后面所有用户程序都照这个约定写。fd 数组只是 struct file * 的数组（include/linux/sched.h:104，NR_OPEN=20 项，include/linux/fs.h:43）。',
      cite: 'init/main.c:173；include/linux/sched.h:104,124；include/linux/fs.h:43；找空位的循环在 fs/open.c:145-147（清单外，只作说明）；kernel/system_call.s:121-128（ret_from_sys_call 的 pop 序列）',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 }
    },
    {
      no: 232, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 51, endLine: 61, expect: 'struct tty_struct tty_table[] = {' },
      what: "init 调用 open(\"/dev/tty0\", O_RDWR, 0)，得到第一个空闲描述符 0。",
      why: "字符设备主设备号 4，次设备号 0。打开文件与取得控制终端是两个不同动作。",
      cite: 'kernel/chr_drv/tty_io.c:51-64,348-350；fs/open.c:163-169（清单外）；include/linux/tty.h:45-53（清单外）；facts.js disk.dev=0x80；System.map sys_open=0xa9f7',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x0000A9F7, ESP: 0xFFFFB0 }
    },
    {
      no: 233, phase: 'execve', tag: 'inferred', focus: 'vmem',
      procs: { upsert: [{ pid: 1, leader: 0, tty: -1, fd: '0=/dev/tty0' }] },
      src: { file: 'include/linux/sched.h', line: 98, expect: 'int tty;' },
      what: "init 已有 fd 0，控制终端字段 tty 仍为 -1。",
      why: "fork 创建子任务时设置 leader=0。sys_open 仅在 leader 且 tty<0 时认领控制终端，因此这里先建立文件描述符。",
      cite: "kernel/fork.c:83–92，fs/open.c:162–168（历史源码核查记录），init/main.c:173",
      regs: { EIP: 0x000181D8, ESP: 0xFFFFA0 }
    },

    /* ---------- 234–235：dup(0) 两次 ---------- */
    {
      action: "dup(0) 建立标准输出 fd 1。",
      no: 234, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 174, expect: '(void) dup(0);' },
      what: '回到 ring3 打第二次字：第一次 dup(0) → fd 1（标准输出）。dup 不改 file 结构，只是把 current->filp[0] 这个指针再抄一份到 filp[1]，并把 f_count 从 1 抬到 2。',
      why: '所以 fd 0 和 fd 1 不是"两个打开的文件"，是同一个 struct file 的两个名字：读写位置 f_pos 也是共享的。计数的语义可以照 fork 那边看 —— 复制 task 时挨个把 filp[i] 的 f_count++（kernel/fork.c:121-123），这就是"几个 fd 指向同一 inode"的记账方式。顶栏从这一帧起退回 init 的那条语句（ring3）；dup 的内核侧是 System.map 里的 sys_dup=0x119b8，本阶段不再为它单独切换。',
      cite: 'init/main.c:174；kernel/fork.c:121-123；include/linux/sched.h:104；System.map sys_dup=0x119b8（只在说明里出现，src 仍是 ring3 的调用点）',
      regs: { CS: 0x000F, DS: 0x0017, ES: 0x0017, FS: 0x0017, GS: 0x0017, SS: 0x0017,
              EIP: 0x000064EC, ESP: 0x00021E80, EFLAGS: 0x00000202 }
    },
    {
      action: "再次 dup(0)，建立标准错误 fd 2。",
      no: 235, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'init/main.c', line: 175, endLine: 175, expect: '(void) dup(0);' },
      what: '第二次 dup(0) → fd 2（标准错误）。到这里 filp[0]/[1]/[2] 三个槽位指向同一个 struct file，f_count=3，inode 就是 /dev/tty0。',
      why: '0.11 里没有"stderr 和 stdout 分开"这回事：0/1/2 三个都是同一个 tty。真正有区别的是 close_on_exec 的每一位（include/linux/sched.h:103，fs/exec.c:324-327 会在 execve 时按位关掉）—— 这正好是后面帧 252 里 /etc/rc 能活过 execve 的原因。',
      cite: 'init/main.c:175；include/linux/sched.h:103；fs/exec.c:324-327；kernel/fork.c:121-123',
      procs: { upsert: [{ slot: 1, pid: 1, name: 'init', state: 'RUN', fd: '0=1=2=/dev/tty0（f_count 3）' }] }
    },

    /* ---------- 236–238：两次 printf ---------- */
    {
      action: "查看 init 的 printf 如何向标准输出写入。",
      no: 236, phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 157, expect: 'write(1,printbuf,i=vsprintf(printbuf, fmt, args));' },
      what: 'init() 自带的 printf 不是 libc 的那一个：先在 .bss 里的 printbuf[1024] 上 vsprintf 出字符串（main.c:42），然后一次 write(1,…) 陷入内核。输出路径：sys_write → tty_write(channel=0,…) → tty_table[0].write(tty) → con_write → 0xB8000 显存。',
      why: 'tty_write 在把字符塞进 write_q 之前还要做一次 OPOST|ONLCR 翻译 —— 遇到 \'\\n\' 先补一个 CR（kernel/chr_drv/tty_io.c:305-314 的 PUTCH(13,…)）。这就是源码里那些 printf 串尾为什么要写 "\\n\\r"：到了 tty 层会变成 CR LF CR，光标稳稳落在下一行行首。',
      cite: 'init/main.c:42,151-157；kernel/chr_drv/tty_io.c:291-322（tty_write 本体）、61（write 钩子＝con_write）'
    },
    {
      action: "打印缓冲块数量和缓冲区字节数。",
      no: 237, evidence: 'record', phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 176, endLine: 177, expect: 'printf("%d buffers = %d bytes buffer space\\n\\r",NR_BUFFERS,' },
      what: '第一行 printf 上屏，两个数都是实测：`3450 buffers = 3532800 bytes buffer space`。第二个数是 NR_BUFFERS*BLOCK_SIZE（main.c:177 的实参原文），也就是 3450×1024。',
      why: '这两个数以前空着，是怕编一个假真的。现在能补上，因为两边对上了：实跑屏幕给 3450/3532800；静态也能复算 —— NR_BUFFERS 由 buffer_init() 运行时逐 BLOCK_SIZE 数出来（fs/buffer.c:37 初值 0、:361 的 `while ((b -= BLOCK_SIZE) >= (void*)(h+1))`、:374 每轮 NR_BUFFERS++、:375-376 到 0x100000 就跳回 0xA0000 绕开显存与 ROM 影子区），头一侧从 start_buffer=&end 往上长，System.map 的 end/_end=0x22f50，buffer_end=4MB（main.c:116-122 那一档）。把这个循环原样模拟一遍，唯一命中的 sizeof(struct buffer_head) 是 36（include/linux/fs.h:68-81：b_data/b_blocknr/b_dev+四个 u8 补齐到 16B，再加 5 个指针）⇒ 3450 个。敏感性：S=32 会给 3463、S=40 会给 3437，都不是屏幕上的数。这一行是 L5，下面紧跟 L6，再往下 L7 才是 /etc/rc 打的 ` Ok.`（帧 258）。',
      cite: 'init/main.c:176-177,116-122；fs/buffer.c:33（start_buffer=&end）,37,361-377；include/linux/fs.h:49（BLOCK_SIZE=1024）,68-81（struct buffer_head）—— 清单外，只进 cite；System.map end=0x22f50 _end=0x22f50；实跑屏幕（QEMU + Bochs 各一次）3450 buffers = 3532800 bytes buffer space',
      vga: { put: '\r\n3450 buffers = 3532800 bytes buffer space' }
    },
    {
      no: 238, evidence: 'record', phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'init/main.c', line: 178, expect: 'printf("Free mem: %d bytes\\n\\r",memory_end-main_memory_start);' },
      what: '第二行是真值：memory_end − main_memory_start = 16777216 − 4194304 = 12582912 字节上屏（L6）。',
      why: '两个数都是前面阶段的产物：memory_end 由 setup 探到的 EXT_MEM_K=15360KB 加回低端 1MB 得 16MB（init/main.c:112-115），>12MB 那一档把 buffer_memory_end 和 main_memory_start 都定成 4MB（:116-122）。换行写在 put 的串首而不是串尾，是因为 merge.js 的 vga 语义固定为「先 put 再 enter」（js/merge.js:139-141），而上一帧的 put 停在 L5「3450 buffers = …」的行尾；实跑屏幕从 L0 到这里逐行对得上。',
      cite: 'init/main.c:112-122,178；facts.js mem.MEMORY_END=16777216 / MAIN_MEMORY_START=4194304',
      vga: { put: '\r\nFree mem: 12582912 bytes' }
    },

    /* ---------- 239–244：第一次 fork，子进程去开 /etc/rc ---------- */
    {
      no: 239, phase: 'execve', tag: 'verified', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0x8099, EAX: 2 },
      src: { file: 'init/main.c', line: 179, endLine: 180, expect: 'if (!(pid=fork())) {' },
      what: "init 内第一次 fork。创建将要从 /etc/rc 读取命令的子进程，槽 2，PID 2。",
      why: "示例中 task[1] 及其页表已占两页，新任务页为 0xFFD000，内核栈顶为 0xFFE000。",
      cite: 'init/main.c:179；kernel/fork.c:22,69,78,81,82,84,85,94,98,141；include/linux/sched.h:4（NR_TASKS 64）；实测 slot/pid 见 notes/2026-09-20-pid-vs-slot.md §3（slot2 pid2 start_code=0x08000000）',
      phys: { upsert: [freePages(3)] },
      procs: { upsert: [{ slot: 2, pid: 2, name: 'init 的副本（还没 execve）', state: 'UNINT', fd: '0=1=2=/dev/tty0（f_count 4）',
        vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
              heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } }, pages: [] }] }
    },
    {
      no: 240, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 52, expect: 'new_data_base = new_code_base = nr * 0x4000000;' },
      what: "copy_mem 以槽 2 计算段基址 0x08000000，复制页表。此时仍由父进程 init 执行。",
      why: "新任务的代码段和数据段以槽号计算基址。页表另行分配，映射的用户页先与父进程共享。",
      cite: 'kernel/fork.c:39,52,56,116；mm/memory.c:169,172,183；init/main.c:13-15；System.map copy_mem=0x7fa1 copy_process=0x8099 sys_fork=0x7862；实测 rc shell start_code=0x08000000 见 notes/2026-09-20-pid-vs-slot.md §3',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x00007FA1, ESP: 0xFFFF98 },
      phys: { upsert: [freePages(4)] }
    },
    {
      action: "运行 PID 2 的子进程，关闭 fd 0，为脚本腾出标准输入。",
      no: 241, phase: 'execve', tag: 'verified', focus: 'vmem',
      procs: { upsert: [{pid: 2, state: 'RUN', tty: -1, leader: 0, fd: '0 已关闭，1、2 指向 tty0'}] },
      src: { file: 'init/main.c', line: 180, endLine: 182, expect: 'close(0);' },
      what: '换到刚生出来的儿子这边（同一个 init() 正文、同一条 iret 回 ring3 的路）：子进程 close(0) 把 filp[0] 清成 NULL、f_count--，然后 open("/etc/rc",O_RDONLY,0) —— 于是刚空出来的 0 号槽位被脚本占走。',
      why: '反直觉的是这个判断写法：`if (open("/etc/rc",O_RDONLY,0)) _exit(1);`。sys_open 成功时返回 fd 号，而这里 fd 恰好是 0；失败返回的是 -EACCES 之类的负数。所以"返回非 0 就自杀"完全成立，靠的就是前一行那个 close(0) 保证了最小空位是 0。顶栏回到 ring3，但栈已经不是父亲那一摞了：copy_mem 给子进程的段基址是 0x08000000，而它的"用户栈"和父亲共用同一页 user_stack（ESP 仍是 0x21E80 起算），这一点 main.c:13-15 的注释与帧 224（阶段 7）都强调过。',
      cite: 'init/main.c:180-182,173；include/linux/sched.h:104；kernel/fork.c:121-123（f_count 的记账法）；System.map sys_close=0xacb2 sys_open=0xa9f7',
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 0 },
      current: 2,
      disk: 'clear'
    },
    {
      action: "从根目录找到 etc 的目录项。",
      no: 242, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/buffer.c', line: 270, expect: 'struct buffer_head * bread(int dev,int block)' },
      what: 'open("/etc/rc") 走的是 bread：先查 inode 表拿根目录 inode 1（表项 @ hdc 0x3800，落在 block 13），再读它的 i_zone[0]=659 那块目录数据，12 个目录项里找 "etc" → inode 75。',
      why: 'block 659 是"分区里的第 659 块"（数据区第一块），跟"某个文件的第 0 块"是两回事 —— 面板上只有前者会点亮磁盘布局条，所以 note 里才写文件内的第几块。bread 也不是直接读盘：先 get_hash_table(dev,block) 找已经在池子里的 buffer，命中就不读盘（fs/buffer.c:186,214），所以 init 已经读过的块第二次是免费的。',
      cite: 'fs/buffer.c:186,214,270；facts.js rootInode（ino 1、off 0x3800、zones[0] 659）/ rootDir（etc → ino 75）；偏移公式见 design §7.2 与 facts.js fs.note；System.map bread=0xc5fe get_hash_table=0xc1df namei=0xfc83',
      regs: { CS: 0x0008, DS: 0x0010, ES: 0x0010, FS: 0x0017, GS: 0x0017, SS: 0x0010,
              EIP: 0x0000C5FE, ESP: 0xFFDF7C },
      disk: { op: 'buffer', kernelDev: 0x0301, block: 659, lba: 2 + 659 * 2, count: 2, inode: 1, zoneIdx: 0,
              note: 'bread(inode->i_dev, 659)：根目录 inode 1 的 i_zone[0] → 1024B 里 12 个目录项，etc = inode 75（facts.js rootDir）。目标地址是缓冲区池里某个 b_data，运行时才定，画不出。' }
    },
    {
      action: "读取 etc 目录，找到 rc 并以只读方式打开。",
      no: 243, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/buffer.c', line: 270 },
      what: '再 bread 一次：inode 75（etc 目录）的表项 @ hdc 0x4140（块 15 内偏移 0x160）→ 它的 i_zone[0]=3441 里找 "rc"。这次查得到了：块 3441 的 256 字节里 16 个 16 字节目录项，第 3 项就是 **rc = inode 76**，表项 @ hdc 0x4160，i_mode=0o100646、i_size=57、i_nlinks=1、**i_zone[0]=3442**。找到之后 fd 0 就归它了。',
      why: '此前这里留白，是因为 facts.js 只抽了 /、/bin、/Image、/bin/sh 四处。现在按 16 字节目录项手工解一遍就有了：struct dir_entry 是 `unsigned short inode + char name[NAME_LEN]`，NAME_LEN=14（include/linux/fs.h:36,157-160）⇒ 一项 16B，一项一项 strcmp。inode 表项偏移照 facts.js fs.note 的式子 0x3800+(N-1)*32：N=75 → 0x4140（块 15 的 0x160 处）、N=76 → 0x4160（同一块里再往后 32B）。block 3441 是 etc 目录数据，rc 自己的数据在 block 3442 —— 那 57 字节正是 /etc/rc 的三行脚本，L7 那行 ` Ok.` 来自它的第三行（帧 258）。bread 仍然先 get_hash_table 找现成的 buffer（fs/buffer.c:186,214），命中就不读盘。',
      cite: 'fs/buffer.c:186,214,270；facts.js rootDir（etc → ino 75、zones 3441）+ fs.note 的 inode 表项偏移式；include/linux/fs.h:36（NAME_LEN=14）,157-160（struct dir_entry ⇒ 一项 16 字节）—— 清单外；镜像 hdc-0.11.img 只读解析：块 3441 目录项 → inode 76 @ 0x4160、i_zone[0]=3442、i_size 57、mtime 2004-03-04T22:10:33Z；System.map bread=0xc5fe',
      disk: { op: 'buffer', kernelDev: 0x0301, block: 3441, lba: 2 + 3441 * 2, count: 2, inode: 75, zoneIdx: 0,
              note: 'bread(inode->i_dev, 3441)：etc 目录（inode 75）的 i_zone[0]，16 字节目录项里 rc = inode 76 → 表项 @ 0x4160 → i_zone[0]=3442、i_size=57（实测）' }
    },
    {
      action: "子进程调用 execve 装入 /bin/sh，标准输入指向 /etc/rc。",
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
      action: "检查保存的用户代码段选择子。",
      no: 245, phase: 'execve', tag: 'verified', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'fs/exec.c', line: 195, endLine: 196, expect: 'if ((0xffff & eip[1]) != 0x000f)' },
      what: 'sys_execve 把 trap 时压进内核栈的那个 eip 数组交出来，do_execve 第一件事就是查 eip[1]（压栈时的 CS）低 16 位是不是 0x000f —— 不是就 panic("execve called from supervisor mode")。',
      why: "栈中保存的是用户 CS=0x0F，当前内核 CS=0x08。execve 通过修改保存的 EIP 和 ESP 改变返回目标。",
      cite: 'fs/exec.c:182,195-196；include/asm/system.h:1-14；System.map do_execve=0xe512 sys_execve=0x7854；kernel/system_call.s:80-94；kernel/fork.c:94-95（esp0/ss0）',
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0xe512, EAX: 11 },
    },
    {
      action: "初始化 32 个临时参数页槽。",
      no: 246, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 193, expect: '\tunsigned long p=PAGE_SIZE*MAX_ARG_PAGES-4;' },
      what: 'MAX_ARG_PAGES=32（fs/exec.c:39）→ do_execve 在栈上开一个 page[32] 数组全清 0（:188,197-198），p 从 32*4096−4 = 0x1FFFC 起步。这 32 格只是"页框指针的目录"，一页都还没分配。',
      why: 'p 是"新进程栈顶在参数区里的偏移"，字符串是从 0x20000 那头倒着往下长的 —— 所以 copy_strings 里全是 --p、--tmp（:133）。128KB 的参数区上限就是这么来的（:36-37 的注释 "a maximum env+arg of 128kB"）。:333 那句是 `p += change_ldt(...)-MAX_ARG_PAGES*PAGE_SIZE`（**+=**，不是赋值），所以这个偏移最后要叠到段基相对地址上：参数区落在 0x3FE0000…0x4000000，p=0x1FFFC 的绝对起点是 0x3FFFFFC（数据段限长 0x4000000 减 4），帧 255/256 的算式全从这里长出来。',
      cite: 'fs/exec.c:34-39,188,193,197-198,333,161（data_limit=0x4000000）,170-175'
    },
    {
      action: "沿根目录和 bin 目录找到 sh。",
      no: 247, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 199, expect: 'if (!(inode=namei(filename)))' },
      what: 'namei("/bin/sh") 逐级查：/ → inode 1（表项 @ 0x3800，block 13；目录数据 block 659）→ bin → inode 3（表项 @ 0x3840，目录数据 block 784）→ sh → inode 6（表项 @ 0x38A0）。',
      why: '每下一级都是"读 inode 表项拿 i_zone[0] → bread 那个 block → 在 16 个目录项里 strcmp"。inode 号才是文件的本名，目录里存的只是 名字→inode号 的映射；所以 rm 一个正在跑的程序不影响执行，execve 拿到的是 inode 不是路径。inode 表项偏移 0x3800+(N-1)*32 在 facts.js 里已实测（rootInode.off 14336、shInode.off 14496 正好是 N=1 和 N=6）。顶栏下沉一层：EIP=namei（System.map 0xfc83，实现清单外是 fs/namei.c），ESP 再深一档。',
      cite: 'fs/exec.c:199；facts.js rootDir（bin → ino 3）/ binDir（sh → ino 6、zones 822）/ shInode.off=14496 / fs.note 偏移式；System.map namei=0xfc83 bread=0xc5fe bmap=0xb710（namei 本体在 fs/namei.c，清单外）',
      regs: { EIP: 0x0000FC83, ESP: 0xFFDF10 },
      disk: { op: 'buffer', kernelDev: 0x0301, block: 784, lba: 2 + 784 * 2, count: 2, inode: 3, zoneIdx: 0,
              note: 'bread(inode->i_dev, 784)：/bin 目录（inode 3）的 i_zone[0]，55 个目录项里 sh = inode 6 = facts.js shInode' }
    },
    {
      action: "核对文件类型、用户身份与执行权限。",
      no: 248, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 216, endLine: 220, expect: 'if (!(i & 1) &&' },
      what: '权限关：先要 S_ISREG（:205，目录和字符设备不能 execve），再看 i_mode 的执行位。/bin/sh 的实测 i_mode = 0o100717（facts.js shInode.mode 33231，modeStr "-rwx--xrwx"）—— 中间一组是 --x，init 是 uid 0，走 :212-215 的 >>=6 分支拿到 owner 位 7，最低位 1 → 放行。',
      why: '最后一道兜底是 `((inode->i_mode & 0111) && suser())`：只要任何一个人能执行，root 就能执行。反直觉的是这个镜像里 sh 的权限位是 0717（other 有 rwx、group 只有 x），纯历史遗留 —— 但按这段代码它照样能跑起来。EIP 回到 do_execve：这一串判定就在它正文里（:205-220），不是 callee。',
      cite: 'fs/exec.c:205-220；facts.js shInode.mode=33231 / modeStr；System.map do_execve=0xe512',
      regs: { EIP: 0x0000E512, ESP: 0xFFDF30 },
      disk: 'clear'
    },
    {
      action: "读取 /bin/sh 的首个文件块，解析 a.out 头。",
      no: 249, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 221, endLine: 225, expect: 'if (!(bh = bread(inode->i_dev,inode->i_zone[0]))) {' },
      what: 'bread(inode->i_dev, 822)：只读 inode 6 的第一个 zone，因为 struct exec 头就在文件第 0 块（:225 `ex = *(struct exec *)bh->b_data`）。i_size=283652 B、i_zone[0..6]=822…828 加间接块 829 都在 facts.js 里。',
      why: '整个 execve 到这里为止一个正文页都没读 —— 文件 inode 被挂到 current->executable（帧 252），剩下的靠缺页现读（fs/exec.c:11-17 的注释原话 "no need to read anything but the header into memory … and page faults do the actual loading. Clean."）。822 是分区 block 号，同时也是"文件里的第 0 块"，note 里说清楚。那一块的头 32B 本机直读过（只读）：ZMAGIC 0413、a_text=266240、a_data=16384、a_bss=7096、a_syms=0、a_entry=0、a_trsize=a_drsize=0 —— 帧 250 的校验和帧 254 的 code_limit 都用这组数。',
      cite: 'fs/exec.c:11-17,221-225；facts.js shInode（ino 6、size 283652、zones 822-828、ind 829）；design §7.2 换算式 block N → hdc 0x400+N*1024；镜像 hdc-0.11.img 块 822 前 32B 只读解析（struct exec 字段见 include/a.out.h:6-15）；System.map bread=0xc5fe',
      regs: { EIP: 0x0000C5FE, ESP: 0xFFDF10 },
      disk: { op: 'buffer', kernelDev: 0x0301, block: 822, lba: 2 + 822 * 2, count: 2, inode: 6, zoneIdx: 0,
              note: 'bread(inode->i_dev, 822) = /bin/sh 文件内第 0 块：取 32B 的 struct exec 头（ZMAGIC/a_text=266240/a_data=16384/a_bss=7096/a_entry=0），此后正文再不读' }
    },
    {
      action: "检查 ZMAGIC、文件长度与正文偏移。",
      no: 250, phase: 'execve', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 299, endLine: 305, expect: 'if (N_MAGIC(ex) != ZMAGIC || ex.a_trsize || ex.a_drsize ||' },
      what: 'a.out 头校验：这份 0.11 只认 ZMAGIC=0413，OMAGIC 0407 与 NMAGIC 0410（include/a.out.h:23,25,27）在这里都会被判 -ENOEXEC；还要求 a_trsize/a_drsize 为 0、N_TXTOFF(ex)==BLOCK_SIZE（:305）。/bin/sh 的实测头是 0413 / a_trsize=0 / a_drsize=0，三关全过；:301 那条 `i_size < a_text+a_data+a_syms+N_TXTOFF` 也过：283652 ≥ 266240+16384+0+1024=283648。',
      why: 'N_TXTOFF 对 ZMAGIC 是 1024（include/a.out.h:42-45：_N_HDROFF + sizeof(struct exec)，SEGMENT_SIZE 取 1024 时正好一块），意思是"正文从文件第 2 个块开始，头占满一块" —— 这样正文才能页对齐、才能按页缺页加载。OMAGIC 的正文紧贴在头后面（偏移 32），页对不上，所以这条路干脆不收。上一帧那块 1024B 里如果第 0、1 字节是 "#!"，走的就是 :226-296 的另一条路：把脚本文件名当参数插回 argv，换成解释器的 inode 重来一遍（restart_interp）。EIP 回到 do_execve：这一串校验写在它正文里（:299-309），bread 已经返回了。',
      cite: 'fs/exec.c:226,299-309,11-17（demand loading）；include/a.out.h:6-15,21-27,42-45；SEGMENT_SIZE=1024/PAGE_SIZE=4096 在 include/a.out.h:92-93；/bin/sh 头字段实测见帧 249；System.map do_execve=0xe512',
      regs: { EIP: 0x0000E512, ESP: 0xFFDF30 }
    },
    {
      action: "从高地址向下复制环境变量和参数。",
      no: 251, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 311, endLine: 312, expect: 'p = copy_strings(envc,envp,page,p,0);' },
      what: 'copy_strings 先 envp 再 argv（倒序，因为要往下长）："HOME=/" 7 字节（含结尾 0）、"/bin/sh" 8 字节 → p 从 0x1FFFC 退到 0x1FFED，落进 page[31] 那一页；这一页是此刻唯一真正 get_free_page() 出来的页（:140）。',
      why: "示例的参数页分配在 0xFFB000，字符串从页顶向下复制。返回用户态前将通过 change_ldt 挂回段尾。",
      cite: 'fs/exec.c:104-152,311-312（尤其 :133-140）,333；init/main.c:162-163（字符串字面量长度）；mm/memory.c:63-83（get_free_page）；System.map copy_strings=0xe14e get_free_page=0x986b；地址由上述算式推出，故 inferred',
      regs: { EIP: 0x0000E14E, ESP: 0xFFDF10 },
      disk: 'clear',
      phys: { upsert: [freePages(5)] },
      procs: { upsert: [{ slot: 2, pid: 2, name: 'init 的副本 → 即将变 sh', note: '字符串区起点 0x3FFFFED（段基相对），栈表格还没建' }] }
    },
    {
      action: "提交新的可执行文件，准备拆除旧映射。",
      no: 252, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 321, expect: '\tcurrent->executable = inode;' },
      what: '"OK, This is the point of no return"：旧 executable 的 inode 被 iput，新的挂进 current->executable（include/linux/sched.h:102），32 个信号处理全清成 NULL（:322-323），然后按 close_on_exec 的位关 fd。',
      why: '关键在"按位"：sys_open 每次都会 current->close_on_exec &= ~(1<<fd)（fs/open.c:150，清单外），所以 fd 0/1/2 的位都是 0 —— /etc/rc 因此能活过这次 execve，新起来的 sh 一开门就是它的脚本（inode 76、57 字节三行，帧 243）。反过来 shell 里给某个 fd 设上 close_on_exec，就能做到"exec 之后自动关掉"。EIP 回 do_execve。',
      cite: 'fs/exec.c:318-327；include/linux/sched.h:102,103；init/main.c:181；fs/open.c:150（清单外，故这条只在 why 里说明）；System.map do_execve=0xe512 iput=0xb748',
      regs: { EIP: 0x0000E512, ESP: 0xFFDF30 }
    },
    {
      no: 253, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'mm/memory.c', line: 105, expect: 'int free_page_tables(unsigned long from,unsigned long size)' },
      what: "free_page_tables 拆除子任务旧映射，释放旧页表页。",
      why: "新参数页仍由 page[] 持有。示例中 0xFFC000 刚被释放，0xFFB000 仍在使用。",
      cite: 'fs/exec.c:328-329；mm/memory.c:105-131（尤其 :121-127）,89-99；kernel/fork.c:78,94（task_struct 兼内核栈）；System.map free_page_tables=0x98fc put_page=0x9b9b',
      regs: { EIP: 0x000098FC, ESP: 0xFFDF10 },
      phys: { upsert: [freePages(5, 1)] },
    },
    {
      no: 254, phase: 'execve', tag: 'verified', focus: 'vmem',
      procs: { upsert: [{pid: 2, vm: L011.shellVM, pages: [L011.mapping(0x3fff, 4, 'stack')]}] },
      src: { file: 'fs/exec.c', line: 161, endLine: 175, expect: '\tdata_limit = 0x4000000;' },
      what: "change_ldt 重设段限长，把非空参数页挂到新地址空间顶端。",
      why: "示例复用刚释放的页表页。put_page 把参数页写成 page | 7。",
      cite: 'fs/exec.c:154-177,333；kernel/fork.c:52；mm/memory.c:197-219（put_page）；include/linux/sched.h:106（ldt[3]：0-zero 1-cs 2-ds&ss）,217（set_base）；System.map change_ldt=0xe359 put_page=0x9b9b；a_text=266240 实测见帧 249',
      regs: { FS: 0x0017, EIP: 0x0000E359, ESP: 0xFFDF10 },
      phys: { upsert: [freePages(5)] }
    },
    {
      action: "create_tables 在用户栈上构造 argc、argv 和 envp。",
      no: 255, phase: 'execve', tag: 'inferred', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 51, endLine: 58, expect: '\tsp = (unsigned long *) (0xfffffffc & (unsigned long) p);' },
      what: 'create_tables(p, argc=1, envc=1)：sp 先 4 字节对齐，往下留 envp[2] 与 argv[2] 两格，再把 envp、argv、argc 三个字压栈，然后把字符串地址逐个写进 argv/envp 表里，返回新的 sp。',
      why: "本例 p 为 0x03FFFFED。对齐到 0x03FFFFEC，再减去两个长度为 2 的指针数组和 3 个字，ESP 为 0x03FFFFD0。按页对齐得到 start_stack=0x03FFF000。",
      cite: 'fs/exec.c:46-70,333,334,338；init/main.c:162-163（argc/envc 各 1）；System.map create_tables=0xdf9d；页对齐与位移全部来自上面这几行的算式，故标 inferred',
      regs: { EIP: 0x0000DF9D, ESP: 0xFFDF0C }
    },
    {
      no: 256, phase: 'execve', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 344, endLine: 345, expect: 'eip[0] = ex.a_entry;' },
      what: "新程序入口和用户栈写入保存的返回现场。iret 后运行 /bin/sh，它从 fd 0 读取 /etc/rc。",
      why: 'a_entry / a_text / a_data / a_bss 这四个数以前不在 facts.js 里，现在实测到了（镜像块 822 的头 32B，只读）：a_entry=0、a_text=266240、a_data=16384、a_bss=7096 ⇒ eip[0]=0、eip[3]=0x3FFFFD0（帧 255），current->end_code=266240、end_data=282624、brk=289720=0x46BB8（:335-337）。顶栏的 EIP 仍是内核的 do_execve=0xe512 —— 这一帧站在"改写中断帧"这个动作上，还没 iret，用户态的 PC 要等帧 263 那一侧才谈。补 0 那一圈（:341-343 的 `i = a_text+a_data; while (i&0xfff) put_fs_byte(0,…)`）对 /bin/sh 一次都不执行：266240+16384 = 282624 = 0x45000 正好页对齐，i&0xfff=0 直接出局 —— 所以 bss 那 7096 字节的清零靠的是别处（0.11 这里根本不清，ash 自己踩 .bss）。',
      cite: 'fs/exec.c:335-345；include/a.out.h:6-15（struct exec 的字段）；init/main.c:184（execve 若返回就直接 _exit(2)）；/bin/sh 头字段实测见帧 249；System.map do_execve=0xe512',
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0, ESP: 0x03ffffd0, EAX: 0 },
      procs: { upsert: [{slot: 2, pid: 2, state: 'RUN', name: '/bin/sh（执行 rc）', fd: '0=/etc/rc · 1/2=tty0',
        vm: L011.shellVM, pages: [L011.mapping(0x3fff, 4, 'stack')] }] },
      current: 2
    },

    /* ---------- 257–258：init 收尸；rc 的第三行上屏 ---------- */
    {
      no: 257, phase: 'execve', tag: 'verified', focus: 'vmem',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'init/main.c', line: 186, endLine: 188, expect: '\tif (pid>0)' },
      what: "父进程 init 进入 wait，等待运行 /etc/rc 的子进程退出。",
      why: 'wait() 是 waitpid(-1,&i,0)，pid<0 那支在 sys_waitpid 里表示"等任意儿子"（kernel/exit.c:154-163）。儿子 _exit 时 tell_father(current->father) 把父亲唤醒（kernel/exit.c:131）；如果等到的不是自己那个 pid，循环就再睡一次 —— 这就是"不许别人替我收尸"。注意这一轮 :186-188 的 wait **不打印任何东西**：那个 `printf("\n\rchild %d died with code %04x\n\r",pid,i)` 在 :205，属于下面 while(1) 的第二轮，只有登录 shell 退出时才会执行（真机实测：屏幕从 L6 直接跳到 rc 打的 L7，中间没有任何 child died 行）。',
      cite: 'init/main.c:186-188,202-205；kernel/exit.c:141,149-163,183-192,131；kernel/sched.c:104,141；System.map sys_waitpid=0x939f',
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 7 },
      procs: { upsert: [{ slot: 1, pid: 1, name: 'init', state: 'INT（wait）' }] },
      current: 1
    },
    {
      no: 258, evidence: 'record', phase: 'execve', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/exit.c', line: 129, endLine: 131, expect: '\tcurrent->state = TASK_ZOMBIE;' },
      what: "脚本输出 Ok.，子进程退出。init 回收 PID 2，槽 2 重新可用。后台的 /etc/update 仍在。",
      why: "示例收回 task[2] 的任务页、页表和参数页。/etc/update 的分配没有逐页模拟，空闲区只体现图中跟踪的页。",
      cite: 'kernel/exit.c:105-106,107-113（把孤儿的 father 改成 1）,114-116,129-131,136-138,170-177,19-33；init/main.c:186-188,202-206,182,184；__NR_sync=36 见 include/unistd.h:96（清单外）；/etc/rc 实测三行与 inode 76/zone 3442 见帧 243；System.map do_exit=0x90fe release=0x8e48 sys_waitpid=0x939f；实跑（QEMU/Bochs）屏幕 L7 = 一个空格 + Ok.，`exit` 后 = child 4 died with code 0000；/etc/update 的 slot3/pid3/tty=-1/father=1/state=1 为 QEMU 只读物理内存实测，见 notes/2026-09-20-pid-vs-slot.md §3、§6',
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 2 },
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
      action: "init 再次 fork，登录子进程复用槽 2，PID 为 4。",
      no: 259, phase: 'execve', tag: 'verified', focus: 'vga',
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      src: { file: 'init/main.c', line: 190, endLine: 192, expect: '\t\tif ((pid=fork())<0) {' },
      what: 'while(1) 里再 fork 一个：这一行代码要的是"一个新任务"，机器给的是**槽位 2**（上一轮那个 rc shell 刚被 release，:144-146 从 i=1 扫到的第一个 NULL 又是它）+ **pid 4**（:141 的 ++last_pid 只进不退，前面已经被 init=1、rc shell=2、update=3 走到 3，这次自增成 4）。这次 fork 失败会 printf("Fork failed in init") 然后 continue —— 上一轮（:186-188）是不管失败直接 while 死等，两轮的错法不一样。',
      why: '槽位与 pid 在这一帧正式分家，两者都有实测背书：`xp/64xw 0x1c160` 读出来 task[2] 这一项在 rc shell 死后回到 0，再 fork 又指回同一页（`t=00fdb000`，notes §2/§3/§4#5 —— 连物理页都被复用，pid 却从 4 一路跳到 12）；`p->pid = last_pid`（fork.c:84）给的是 4，屏幕上 `child 4 died with code 0000`（init/main.c:205 打 wait() 的返回值）独立确认同一个数。**段基址只看槽位**：2*0x4000000 = 0x08000000（:52 用的是 nr，不是 pid），实测这个登录 shell 的 start_code 与 ldt[1]/ldt[2] 基址都正是 0x08000000，而它的 pid 是 4 —— 4*0x4000000=0x10000000 那个值是**下一个新槽位**（hello 占的 slot 4）的，不是它的。旧版把这里写成"task[3]、按槽位标 pid"，于是同一个字段一会儿是一会儿二，本次拆成 `{slot:2, pid:4}` 两个字段。',
      cite: 'init/main.c:189-192；kernel/fork.c:116,136-148,52,84；kernel/exit.c:19-33；实跑：exit → logout → 空行 → child 4 died with code 0000（init/main.c:205 的格式串）；System.map release=0x8e48；slot2/pid4 与复用同一页 t=00fdb000 见 notes/2026-09-20-pid-vs-slot.md §3、§4#5、§5',
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0x8099, EAX: 2 },
      phys: { upsert: [freePages(4)] },
      procs: { upsert: [{ slot: 2, pid: 4, name: 'init 的副本（还没 execve）', state: 'UNINT', fd: '0=1=2=/dev/tty0（f_count 4）',
        vm: { text: { start: 0, size: 0 }, data: { start: 0, size: 0 }, bss: { start: 0, size: 0 },
              heap: { start: 0, size: 0 }, stack: { top: 0x21E80, size: 4096 } }, pages: [] }] },
      current: 1
    },
    {
      no: 260, phase: 'execve', tag: 'verified', focus: 'vmem',
      procs: { upsert: [
        { pid: 1, state: 'WAIT（等待登录 shell）' },
        { slot: 2, pid: 4, name: '登录子进程', state: 'RUN', fd: '0/1/2 已关闭', tty: -1, leader: 0 }
      ] },
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 0 },
      current: 2,
      src: { file: 'init/main.c', line: 195, expect: '\t\t\tclose(0);close(1);close(2);' },
      what: "登录子进程（槽 2，PID 4）获得 CPU，关闭文件描述符 0、1、2。",
      why: '上一路要保住 /etc/rc，这一路要的是"干干净净重新认领终端"：三个 filp 槽位空出来，f_count 各减一（父进程的 0/1/2 仍然指着 tty，不受影响），紧接着的 open+dup+dup 会重新拿到 0/1/2。看着像脱裤子放屁，但少了这一步，setsid 之后 current->tty 就没法在 open 里被填上（fs/open.c:165-168 的条件是 leader 且 tty<0）。',
      cite: 'init/main.c:195,197-199；include/linux/sched.h:104；kernel/fork.c:121-123；fs/open.c:165-168（清单外）'
    },
    {
      no: 261, phase: 'execve', tag: 'inferred', focus: 'vmem',
      procs: { upsert: [{ slot: 2, pid: 4, state: 'RUN', leader: 1, tty: -1 }] },
      regs: { CS: 15, DS: 23, ES: 23, SS: 23, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: null, EAX: 4 },
      current: 2,
      src: { file: 'init/main.c', line: 196, expect: '\t\t\tsetsid();' },
      what: "setsid() 使登录子进程成为会话首进程，tty 保持 -1。",
      why: "此时已满足 leader 且 tty<0。下一步重新打开 tty0 才会认领控制终端。",
      cite: "init/main.c:196，kernel/sys.c:208–212，fs/open.c:162–168（历史源码核查记录）",
    },
    {
      no: 262, phase: 'execve', tag: 'inferred', focus: 'vmem',
      procs: { upsert: [{ slot: 2, pid: 4, state: 'RUN', tty: 0, fd: 'tty0 ×3' }] },
      savedUser: { CS: 15, SS: 23, ESP: null, EIP: null },
      regs: { CS: 8, DS: 16, ES: 16, SS: 16, FS: 23, GS: 23, EFLAGS: 0x202, ESP: null, EBP: null, EIP: 0xe512, EAX: 11 },
      current: 2,
      src: { file: 'init/main.c', line: 200, expect: '\t\t\t_exit(execve("/bin/sh",argv,envp));' },
      what: "登录子进程重新打开 tty0，取得控制终端，dup 两次，再进入 execve(\"/bin/sh\", …)。",
      why: "此时内核正在替换用户程序。描述符 0、1、2 都指向 tty0。入口与栈指针写入保存的用户现场，iret 才会返回用户态。",
      cite: 'init/main.c:165-166,197-200；fs/exec.c:311-312,333-334,46-58,161；kernel/fork.c:52（nr=2 ⇒ 0x08000000，实测 start_code 同值）；镜像 /etc/profile inode 82/zone 3520（只读）；算式见 why，故 inferred',
      phys: { upsert: [freePages(5)] }
    },
    {
      action: "登录 shell 读取 /etc/profile，切换到 /usr/root 并打印提示符。",
      no: 263, evidence: 'record', phase: 'execve', tag: 'verified', focus: 'vga',
      phys: { upsert: [freePages(6)] },
      src: { file: 'init/main.c', line: 200, endLine: 204 },
      what: 'iret 之后 task[2]（slot 2 · pid 4）落到 sh 的第一条指令（实测 a_entry=0，正文从逻辑地址 0 起），登录 shell 读 /etc/profile：`cd $HOME` ⇒ cwd=/usr/root，再把 PS1 设成 \'[`pwd`]# \'（前后那对单引号是 shell 的引用语法）⇒ 命令替换出 /usr/root，屏幕上出现 L8 `[/usr/root]# `（# 后面还有一个空格），然后卡在 read(0,…) 等键盘。init 回到 while(1) 的 wait 上，本阶段到此为止。',
      why: "登录 shell 执行 /etc/profile，切换到 HOME 并打印提示符。这里按已执行首条指令的阶段展示正文首页和参数页，其他映射未展示。",
      cite: 'init/main.c:200-204；fs/exec.c:11-17,321（demand loading + executable）；include/asm/system.h:1-14（iret 帧）；mm/memory.c:366-398（do_no_page）,197-219（put_page）；fs/buffer.c:299（bread_page）；镜像 /etc/profile inode 82、zone 3520、147B 全文只读实测；实跑屏幕 L8 = [/usr/root]# （含尾空格）；System.map do_no_page=0xa1f2 bmap=0xb710',
      regs: { CS: 15, SS: 23, DS: 23, ES: 23, FS: 23, GS: 23, EIP: null, ESP: null, EAX: null },
      vga: { put: '\r\n[/usr/root]#' },
      procs: { upsert: [{slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'RUN', tty: 0, leader: 1,
        fd: 'tty0 ×3', vm: L011.shellVM, pages: L011.shellPages }] },
      current: 2
    }
  );
})();
