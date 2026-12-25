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
//  4) 物理页框沿用面板约定：空闲池底往上抬，而且**跨阶段累计** —— 阶段 9 末帧（279）交过来的池底是
//     **0x406000**，本阶段四次发页按 0x406000→0x407000→0x408000→0x409000→0x40A000 递增：
//     帧 282 发出 0x406000（task[4] 的 task_struct 页，也是它的内核栈 ⇒ esp0=0x407000）、
//     帧 292 发出 0x407000（hello 段尾的新页表页）、帧 307 发出 0x408000（argv/envp 页）、
//     帧 316 发出 0x409000（hello 正文页 0）。真实的 get_free_page 是
//     std;repne scasb 从 mem_map 尾往前扫（mm/memory.c:63-83），首个页框落在高端 —— 这点阶段 7 的帧 215
//     已经标 inferred 说过了，本阶段同因。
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

  // 锚点是全量快照，但 phases.js 的 KERNEL_MEM 把池底画回 0x400000（那一刻还没人取页）。
  // 走到本阶段时全池累计已发 6 页（阶段 7 的 2 页 + 阶段 8 的 1 页 + 阶段 9 的 3 页，逐页台账见
  // 阶段 9 文件里的 poolAt 注释），所以帧 280 用这一句把 free-pages 那一格换掉，
  // 免得每进一个阶段面板就把已占的页"吐"回去。区域名不变 ⇒ V3/V9 照旧过。
  var PAGES_USED = 6;      // 进本阶段时全池累计已占页数 ⇒ 池底 0x406000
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
  // /bin/sh（slot 2 · pid 4）此刻真映射着的两页 —— 与阶段 9 的 SH_PAGES 逐字节同值：
  // 正文页 0 = 0x405000、段顶参数页 0x3FFF000 = 0x404000（台账见文件头第 4 条与阶段 9 的 poolAt 注释）。
  var SH_PAGES = [{ l: 0, pte: 0x00405067, pa: 0x405000, perm: 'r-x' },
                  { l: 0x3FFF, pte: 0x00404067, pa: 0x404000, perm: 'rw-' }];

  S.push(
    /* ==================================================== 280：锚点 —— shell 决定 fork 的那一瞬间 */
    {
      no: 280, phase: 'hello', anchor: true, mode: 'prot+pg', memWindow: 'all', tag: 'inferred', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 69, expect: 'int copy_process(int nr,long ebp,long edi,long esi,long gs,long none,' },
      what: 'shell（**task[2] · pid 4**）认完内建命令、没有重定向，于是走外部命令这条路：fork 自己。本帧是 sys_fork 刚陷进内核、`copy_process()` 第一句还没执行时的全量世界：current 还是 2（槽位号 —— 它的 pid 是 4），task[4] 连影子都没有。',
      why: '这一帧的每一个数都是从阶段 9 末帧（279）原样接过来的：EAX=6 是 tty_read 返回的那 6 个字符（"hello"+换行，帧 275），ESP/EBP 是 ash 自己的用户栈，CR0=0x80000003 是 head.s:45-49 置的 MP 与 :216-219 置的 PG。EIP=0 是 /bin/sh 的 a_entry 实测值（直读镜像 inode 6 的块 822 那 32B 头得到 a_text=0x41000 a_data=0x4000 a_bss=0x1bb8 a_entry=0），但它只代表"这个程序从段首起执行"，不代表此刻的 PC —— 此刻 PC 在 ash 正文里，无符号，推不出来，所以整帧标 inferred。将要 execve 的那个子进程的目标是 **/usr/root/hello**（inode 2，实测在镜像里；文件头第 1 条），交互 shell 的 pwd 就是 /usr/root，所以帧 299 的 namei 从那儿起查。进程行与池底也是接过来的、不是重算的：`{slot, pid}` 双标见文件头第 5 条，此刻表里是 0/0 idle、1/1 init、2/4 这个登录 shell、3/3 的 /etc/update（它还活着，实测 state=1、father=1、tty=-1），池底 0x406000（阶段 9 台账的最后一页正是这个 shell 的正文页 0x405000）；这个 shell 自己的 task_struct 页 = 0x402000 ⇒ esp0=0x403000，与阶段 9 帧 264 同一套。',
      cite: '实测：kernel/fork.c:69（sys_fork 唯一的生产者，调用者在清单外的 kernel/system_call.s:208-219）；facts.js shInode（inode 6、i_size=283652、zones[0]=822）；System.map copy_process=0x8099 sys_fork=0x7862；include/unistd.h:62,71（__NR_fork=2、__NR_execve=11）。推定：EIP/ESP/EBP/ECX 的具体值 —— 承接阶段 9 帧 264 同一套建模值，无一帧文字依赖它们。slot/pid 与池底的实测口径见 docs/superpowers/notes/2026-09-20-pid-vs-slot.md §3 与阶段 9 文件头的 poolAt 台账。',
      regs: { CS: 0x0000000F, EIP: 0x00000000, DS: 0x00000017, ES: 0x00000017, FS: 0x00000017, GS: 0x00000017,
              SS: 0x00000017, ESP: 0x03FFFFC0, EAX: 0x00000006, EBX: 0x00000000, ECX: 0x03FFFF40,
              EDX: 0x00000400, ESI: 0x00000000, EDI: 0x00000000, EBP: 0x03FFFFC8,
              EFLAGS: 0x00000002, CR0: 0x80000003, CR3: 0x00000000 },
      phys: { upsert: poolAt(PAGES_USED) },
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
        { slot: 2, pid: 4, name: '/bin/sh（登录 shell）', state: 'RUN（刚 read 回一行 "hello"）',
          fd: 'tty0 ×3（同一张 filp）· 实测 tty=0、pgrp=sess=4',
          vm: { text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
                bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
                stack: { top: 0x04000000, size: 4096 } },
          pages: SH_PAGES }
      ] },
      current: 2,
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', 'Partition table ok.', '39065/62000 free blocks',
        '19520/20666 free inodes', '3450 buffers = 3532800 bytes buffer space', 'Free mem: 12582912 bytes',
        ' Ok.', '[/usr/root]#', ''] }
    },

    /* ---------- 281–287：copy_process 的前半 —— 槽号、task_struct、身份字段、TSS ---------- */
    {
      no: 281, phase: 'hello', tag: 'inferred', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 136, expect: 'int find_empty_process(void)' },
      what: 'sys_fork 先调 find_empty_process()：:141 把 last_pid 自增，:142-143 拿它跟 task[64] 里已有的 pid 逐个比、撞上就 goto repeat，:144-146 从头找第一个空槽 —— **返回的是槽位下标，不是进程号**。本机器上此刻 task[] 的占用实测是 0=idle、1=init、2=交互 shell（pid 4）、3=/etc/update（pid 3），:144 的循环从 i=1 起、task[0] 永不参与分配，所以第一个 NULL 槽是 **4** ⇒ copy_process 的第一参数 nr=4、段基址 4*0x4000000=0x10000000、GDT 走 _TSS(4)/_LDT(4)。而 :141 那次自增给出的是 **pid 6**：last_pid 在 shell 空闲时实测已经是 5，自增后正好 6。',
      why: '槽号和 pid 是两条独立的线索，本帧把两者钉死：返回的是"槽下标 i"（= 形参 nr，写进 task[] 的那个数），进程号用的是 last_pid，写进 p->pid（:84）。本机器上两者**不再相等**（槽位 4 / pid 6）—— 旧版写的"恰好都是 4"是把槽位当 pid，与帧 284 的 `p->father = current->pid`（= **4**，父 shell 的 pid）、帧 294 的 GDT 下标（`_TSS(4)`/`_LDT(4)` 用**槽位** 4）都会打架。另外 :141 那句 `(++last_pid)<0` 判的是把它当有符号数溢出（pid 转了一圈回到负数），不是槽位越界；槽位不够才是 :147 的 return -EAGAIN。"pid 为什么是 6 而不是 5"这一条只能推：实测 `last_pid@0x1f220` 在 shell 空闲时就已经是 5，而 task[] 里根本没有第 5 号任务 —— 这份镜像的 /bin/sh **每打印一次提示符还额外 fork 一次**（只按一个回车、或敲内建 `pwd`，last_pid 都 +1；一行外部命令 +2），那个儿子在 50ms 的采样粒度里就退出并被收尸、只在编号上留个脚印。机制本身在本仓库查不到源码（shell 二进制不在这棵内核树里），**所以整帧标 inferred**；能钉死的是那两个读数（slot 4 / pid 6）与计数律，参照阶段 8 帧 258/259 与阶段 9 帧 279 的同一条口径。',
      cite: 'kernel/fork.c:136-148；include/linux/sched.h:4（NR_TASKS=64）；System.map find_empty_process=0x8353 last_pid=0x1f220 task=0x1c160；kernel/system_call.s:208-219（sys_fork 的调用点在清单外，sys_fork=0x7862）；实测 task[] 占用（slot0 idle / slot1 pid1 init / slot2 pid4 登录 shell / slot3 pid3 /etc/update）与 last_pid=5 为 QEMU 只读物理内存读数，见 docs/superpowers/notes/2026-09-20-pid-vs-slot.md §2、§3、§4#6#7、§6；推定：「提示符那次 fork」的机制（无源码可查，只有 last_pid 的计数律）'
    },
    {
      no: 282, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/fork.c', line: 78, expect: 'p = (struct task_struct *) get_free_page();' },
      what: '整个 task_struct 独占一整页：get_free_page() 要来的 4KB 直接强转成 struct task_struct *。拿不到页就 :79-80 return -EAGAIN。紧接着 :81 `task[nr] = p;` 把它挂进 task[]。',
      why: '为什么给一页而不是 kmalloc 一小块：这个结构后面要当 TSS 的栈底用 —— :94 `p->tss.esp0 = PAGE_SIZE + (long)p`，也就是"task_struct 那一页的顶端"就是本进程从 ring3 掉进 ring0 时的内核栈顶。一个结构同时装描述符、装文件指针表、又当栈用，是 0.11 最省内存的写法；代价是它的内核栈只有 4KB 减掉结构本身那么大（光 tss 就 212B：26 个 long + 108B 的 i387 区，include/linux/sched.h:53-78,42-51）。面板上空闲页框的起点因此从 0x406000 抬到 0x407000，即这一页发出去的是**页框 0x406000** ⇒ p=0x406000、子的内核栈顶 esp0=0x407000（页框号是面板约定，见文件头第 4 条；父 shell 那一页是 0x402000、esp0=0x403000，两页各不相干）。',
      cite: 'kernel/fork.c:78-81,94；include/linux/sched.h:80-109（struct task_struct 全文）；System.map get_free_page=0x986b free_page=0x98a0；mm/memory.c:63-83（真实扫描方向）；页框台账见文件头第 4 条（承接阶段 9 帧 279 的池底 0x406000）',
      phys: { upsert: [
        { name: 'free-pages', start: 0x407000, size: 0x1000000 - 0x407000, color: 'free',
          label: '空闲页框（task[4] 的 task_struct 已占 1 页 0x406000）', from: 'fork.c:78 get_free_page' }
      ] }
    },
    {
      no: 283, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 82, expect: '*p = *current;' },
      what: '一条 C 结构赋值把父进程（task[2] · pid 4）的整个 task_struct 原样拷进新页：ldt[3]、filp[20]、pwd/root/executable、signal、tty 号、start_code……全都先继承过来。行尾注释 NOTE! this doesn’t copy the supervisor stack 点出这份拷贝的边界。',
      why: '"supervisor stack"就是帧 282 那一页 —— *p=*current 拷的是内容，不拷那块物理页本身，所以父子各自的 task_struct 在两个不同的页框里（面板上：父 = 0x402000 ⇒ esp0=0x403000，子 = 0x406000 ⇒ esp0=0x407000），p->tss.esp0 指向的是子自己的那一页顶。而 ldt[] 被整块拷过来这件事，正是下一帧要按 :84-92 逐项覆盖、以及帧 289-290 必须重设基址的原因：拷贝来的 ldt[1]/ldt[2] 里写的还是父进程的 0x08000000（= 槽位 2 × 0x4000000；帧 290 要把它换成槽位 4 的 0x10000000）。',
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
      what: ':83-92 十四行把刚拷来的身份字段全部改掉：state=TASK_UNINTERRUPTIBLE、pid=last_pid(**6**)、father=current->pid(**4**)、counter=priority、signal/alarm/leader 清零、utime/stime/cutime/cstime 归零、start_time=jiffies。',
      why: '两处的先后顺序是刻意的。state 先设成"不可中断"，是因为此刻这张 task_struct 已经被 task[] 公开了（:81），而 schedule() 的挑选循环只看 state==TASK_RUNNING —— 一个字段没填完的半成品绝不能被选中，所以直到 :132 才改回 TASK_RUNNING（那行注释 do this last, just in case 说的就是这件事）。leader=0 更要留意：进程组长不继承，所以子进程没有自己的会话，session 相关的一切（tty 的 pgrp）还挂在父那边。:84/:85 这两行也是本阶段唯一一处"两个号码同时出现"的地方：p->pid 拿的是 last_pid（6），p->father 拿的是 current->pid（**4**，父 shell 的 pid，不是它的槽位 2）—— 于是屏幕将来那行 `child 6 died` 里的 6 就是这里的 pid。',
      cite: 'kernel/fork.c:83-92,132（:84 p->pid=last_pid、:85 p->father=current->pid）；include/linux/sched.h:3-6（TASK_RUNNING=2、TASK_UNINTERRUPTIBLE=1、TASK_ZOMBIE=4）；kernel/sched.c:104-141（挑选循环只认 TASK_RUNNING）；实测父 shell pid=4 见 notes/2026-09-20-pid-vs-slot.md §3、§5',
      procs: { upsert: [{ slot: 4, pid: 6, name: '/bin/sh（fork 出来的孪生 · 还没 execve）', state: 'UNINT（:83 立起，:132 才放开）', fd: '继承父的 filp[]（帧 293 才加引用计数）' }] }
    },
    {
      no: 285, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 93, endLine: 98, expect: 'p->tss.back_link = 0;' },
      what: '开始填 TSS：:93 back_link=0；:94 esp0 = PAGE_SIZE+(long)p（那一页的顶端，面板上 p=0x406000 ⇒ esp0=0x407000）；:95 ss0=0x10；:96 eip=形参 eip；:97 eflags=形参 eflags；:98 eax=0。',
      why: 'tss.eax=0 是 fork 的全部魔法所在：子进程将来第一次被调度上 CPU，是靠 ljmp 到它的 TSS 恢复现场，恢复出来的寄存器组就是这里填的 —— 别的都照抄父进程在 int 0x80 那一刻的快照，唯独 eax 被硬写成 0。于是同一段用户代码从 iret 回到 ring3 之后，读到 fork() 的返回值分别是"**父拿到 pid 6**（fork.c:133 `return last_pid`）、子拿到 0"，而儿子在 task[] 里的槽位是 4（段基址、GDT、switch_to 全按 4 走）—— 靠的不是分支而是一次寄存器赋值。esp0/ss0=0x10 则是 ring3→ring0 换栈的落点：0.11 里内核栈不是一个独立结构，就是 task_struct 那一页的剩余部分。',
      cite: 'kernel/fork.c:93-98,69-72（形参顺序就是 system_call.s 压栈的顺序）、:133（return last_pid）；include/linux/sched.h:53-78（struct tss_struct 全文）；include/linux/sched.h:130（INIT_TASK 里 tss.esp0 同式）；include/asm/system.h:1-14（iret 降 CPL）',
      procs: { upsert: [{ slot: 4, pid: 6, name: '/bin/sh（fork 出来的孪生 · 还没 execve）', state: 'UNINT', fd: '继承父的 filp[]',
        vm: { text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
              bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
              stack: { top: 0x04000000, size: 4096 } }, pages: [] }] }
    },
    {
      no: 286, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 99, endLine: 113, expect: 'p->tss.ecx = ecx;' },
      what: ':99-113 把剩下十六个字段抄完：ecx/edx/ebx/esp/ebp/esi/edi 照形参；六个段寄存器全部 `& 0xffff`；ldt=_LDT(nr)；trace_bitmap=0x80000000。',
      why: '段寄存器只留低 16 位是必需的而不是随手：形参是从父进程内核栈上按 4 字节槽取出来的，高 24 位是压栈前残留的垃圾，而 TSS 里描述符选择子字段本身就只占 16 位。_LDT(nr) 展开是 `(nr<<4)+(FIRST_LDT_ENTRY<<3)`（include/linux/sched.h:156,158 —— 是 `<<4` 不是 `<<3`，因为一个任务在 GDT 里占**两项**共 16 字节），**nr 是槽位 4**（这个任务的 pid 是 6，可 GDT 不认 pid）⇒ 64+40 = 104 = **0x68** ⇒ GDT 第 13 个描述符（104/8）：每个任务占相邻两项，TSS 在 2n+4（_TSS(4)=0x60 ⇒ 第 12 个）、LDT 在 2n+5，这一步只是写下标，真正把描述符放进 GDT[13] 要到 :131。trace_bitmap 最高位置 1 = "谁都不跟踪"，也就是关掉调试寄存器的按指令中断。',
      cite: 'kernel/fork.c:99-113；include/linux/sched.h:155-158（FIRST_TSS_ENTRY=4、FIRST_LDT_ENTRY=5、_TSS(n)、_LDT(n)）；boot/head.s:236-240（GDT 前三项）；kernel/sched.c:392-394（同样按"两项一任务"清空 GDT）；实测 tss.ldt=104=_LDT(4) 见 notes/2026-09-20-pid-vs-slot.md §3、§4#1',
      procs: { upsert: [{ slot: 4, pid: 6, name: '/bin/sh（fork 出来的孪生 · 还没 execve）', state: 'UNINT', fd: '继承父的 filp[]',
        vm: { text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
              bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
              stack: { top: 0x04000000, size: 4096 } }, pages: [] }] }
    },
    {
      no: 287, phase: 'hello', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 114, endLine: 115, expect: 'if (last_task_used_math == current)' },
      what: '最后一个补丁式分支：只有当"上一个用浮点的任务正是我"时，才 clts + fnsave 把 80387 的现场存进 p->tss.i387（那 108 字节就在 TSS 末尾）。本机器上 shell 从没执行过浮点指令，last_task_used_math 是 NULL，分支不进。',
      why: '为什么判的是"上一个用了浮点的任务"而不是"我用了浮点"：80387 是全机唯一一份，现场属于谁只有 CPU 知道，内核就用 last_task_used_math 这一个变量记着；要派生子任务时如果浮点单元归父进程所有，就得先在父这边 fnsave 出来，否则子的 tss.i387 是垃圾。fnsave 之前那句 clts 清 CR0.TS，是因为此时若 TS=1，一条浮点指令会先抛 int 7 而存不下现场。帧 120/121 里 head.s 置的 MP/EM 位就是这套机制的另一半。',
      cite: 'kernel/fork.c:114-115；include/linux/sched.h:42-51（struct i387_struct，7+20 个 long = 108B，正落在 TSS 末尾 :77）；kernel/system_call.s:162-169（math_state_restore/math_emulate 二选一）；boot/head.s:45-49,56-67'
    },

    /* ---------- 288–292：copy_mem 与页表复制 ---------- */
    {
      no: 288, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/fork.c', line: 116, expect: 'if (copy_mem(nr,p)) {' },
      what: '现场准备好了，:116 进 copy_mem(nr=4, p)。失败就走 :117-119：task[nr] 改回 NULL、把刚要的那页 free_page 还回去、返回 -EAGAIN —— 此刻还不存在"半死进程"要收拾。',
      why: '整个 fork 里只有这一步动页表，所以整个动画里"地址空间"这件事也在这一帧之后才有得看。0.11 的 fork 是**真复制**地址空间吗？答案是"复制页表、不复制页"：copy_mem 只新建目录/页表项，物理页框全部共用、引用计数 ++，正文页顺手写保护 —— 这就是所谓"伪 COW"。而 main.c:13-15 那句 NO COPY ON WRITE 说的是内核自己的 0–640KB 不许被这样共享（帧 292 用 mm/memory.c:179 兑现这句话）。',
      cite: 'kernel/fork.c:116-119；init/main.c:13-15；System.map copy_mem=0x7fa1 copy_page_tables=0x9a61'
    },
    {
      no: 289, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 44, endLine: 51, expect: 'code_limit=get_limit(0x0f);' },
      what: 'copy_mem 先量尺寸：:44-45 取父进程 LDT 里代码段(0x0f)与数据段(0x17)的限长；:46-47 取两个段的基址；:48-49 要求基址必须相同（否则 panic("We don’t support separate I&D")）；:50-51 要求 data_limit>=code_limit。',
      why: '0x0f 与 0x17 是选择子的字面量，不是数组下标：TI=1（bit2）表示查 LDT，索引 = 选择子>>3，所以 0x0f→LDT[1]=代码段、0x17→LDT[2]=数据段，正好对上 p->ldt[1]/p->ldt[2]（LDT[0] 是空的 NULL 描述符）。get_limit() 在清单外的 include/asm/segment.h 里，它读的是描述符缓存还是内存里的表项其实无所谓 —— 这一段只把两个 32 位量取出来当参数用。/bin/sh 这边实测 a_text=0x41000、a_data=0x4000，change_ldt 当时算出的 code_limit=(0x41000+4095)&0xFFFFF000=**0x41000**（a_text 本来就页对齐，:159-160 用的实参是 a_text 而不是 text+data）、data_limit=0x4000000（:161 写死），两值都满足这里的两条前置要求。',
      cite: 'kernel/fork.c:44-51；fs/exec.c:159-161（code_limit/data_limit 的来历）；include/linux/sched.h:105-106（struct desc_struct ldt[3]）；实测 /bin/sh a.out 头（阶段 9 帧 264 的 cite）；System.map change_ldt=0xe359（static ⇒ 表里是 t 记号）'
    },
    {
      no: 290, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 52, endLine: 55, expect: 'new_data_base = new_code_base = nr * 0x4000000;' },
      what: '每个任务 64MB 私有空间：nr=4 ⇒ 基址 0x10000000。:53 记进 p->start_code，:54-55 set_base 把 ldt[1]/ldt[2] 的基址字段换成这个新值（限长还是从父进程拷来的那份）。',
      why: '这就是 0.11 的"进程地址空间隔离"的全部家当 —— 一行乘法。64MB（0x4000000）来自 data_limit=0x4000000（fs/exec.c:161），于是 nr 最多到 …… 16MB 内存的机器上，槽位号乘出来的线性地址第 4 个任务就已经越过 head.s 建的那 4 个页目录项了：task[4] 的 0x10000000 落在全空的 pg_dir[4] 之后，靠 :56 的 copy_page_tables 现场新建页表页才映射得起来。本帧之后虚存面板画的是"段内相对地址"（text 从 0 起），与阶段 8/9 同一套约定，真实线性地址一律 = 本段基址 + 面板值。',
      cite: 'kernel/fork.c:52-55；fs/exec.c:161；boot/head.s:205-208（pg_dir 只填了 4 项 = 16MB）；include/asm/system.h:16-20（set_base 改的是描述符第 24-31 位与 56-63 位）；mm/memory.c:169（copy_page_tables 为高段新建页表页）'
    },
    {
      no: 291, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 150, endLine: 163, expect: 'int copy_page_tables(unsigned long from,unsigned long to,long size)' },
      what: '页表复制的算术前段：:158-159 要求 from/to 都 4MB 对齐；:160-161 `from_dir=(from>>20)&0xffc`、`to_dir=(to>>20)&0xffc` —— 直接把"页目录项的线性地址"算出来（因为 pg_dir 就在 0，且 0–16MB 恒等映射）；:162 把字节数换算成 4MB 段个数。',
      why: '那个 `& 0xffc` 是这帧唯一的技巧：from>>20 给出目录索引 0–1023，再乘 4（&0xffc 等价于 `*4` 并清掉低 2 位）就是表项的线性地址。整个算法把页目录当数组下标用，前提是 `_pg_dir = 0`（:160 行尾注释原话）—— 也就是帧 139 里 head.s 写进 CR3 的那个 0。size=0x4000000 ⇒ 16 个目录项的循环，但真正干的活只有父目录项已存在（P=1）的那几段：task[2]（pid 4）只用过段首那 1 页正文与段尾 32 页参数区里的 1 页，其余 :166-167 一律 continue 跳过。',
      cite: 'mm/memory.c:150-163；boot/head.s:205-208,216；System.map pg_dir=0x0 copy_page_tables=0x9a61'
    },
    {
      no: 292, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 169, endLine: 184, expect: 'if (!(to_page_table = (unsigned long *) get_free_page()))' },
      what: '内圈：给每个要复制的 4MB 段要一张新页表页（:169，并 :171 以 |7 写进目标目录项）；:172 `nr=(from==0)?0xA0:1024` —— 只有 from==0 那一段扫到第 160 项为止；:174-178 把父项搬过来并清掉 R/W 位；:179-184 只有 `this_page > LOW_MEM(1MB)` 的页才回写父项、才给 mem_map[] 加引用计数。',
      why: '0xA0 = 640KB>>12：内核在 1MB 以下只恒等映射到 0xA0000 为止（显存/ROM 之上就不碰了），这是 :172 那个特例的意思。而 :179 那道 `> LOW_MEM` 门槛是全套机制里最反直觉的一处 —— 低 1MB 的页（页目录、四张页表、system 正文、0–640KB 那一片）**引用计数一次都不加、父页表项也不写保护**，因为 mm 一旦把它们共享出去就无法安全回收，所以 0.11 干脆禁止用户程序依赖这部分内存的共享语义。这正是 init/main.c:13-15 那句 "NO COPY ON WRITE" 的实据。本机器上 task[2]（pid 4）的正文页在面板上画成 pa=0x405000（>1MB，台账见文件头第 4 条），走的是正常共享分支 —— 复制出来的子页表项指向同一个 0x405000 且清掉 R/W；那一页从此有 2 个引用。本帧要的新页表页拿的是页框 0x407000，池底抬到 0x408000。',
      cite: 'mm/memory.c:169-184；mm/memory.c:43-47（LOW_MEM=0x100000、PAGING_MEMORY=15MB、PAGING_PAGES=3840、MAP_NR —— 这几个常量定义在 mm/memory.c 里，include/linux/mm.h 只有 10 行）；init/main.c:13-15；System.map mem_map=0x1f660（static ⇒ 小写 b，3840 个 unsigned char）；本帧的 0xA0 特例另见阶段 8 帧 228 的 why；父页 pa=0x405000 与阶段 9 的 SH_PAGES 同值',
      phys: { upsert: [
        { name: 'free-pages', start: 0x408000, size: 0x1000000 - 0x408000, color: 'free',
          label: '空闲页框（+ task_struct 1 页 0x406000 + 新页表页 1 页 0x407000；本阶段累计 2 页）', from: 'memory.c:169 get_free_page' }
      ] }
    },

    /* ---------- 293–296：fork 收尾，父子各自上路 ---------- */
    {
      no: 293, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'kernel/fork.c', line: 121, endLine: 129, expect: 'for (i=0; i<NR_OPEN;i++)' },
      what: ':121-123 遍历子的 filp[20]（NR_OPEN=20，include/linux/fs.h:43），凡非空就把指向的 struct file 的 f_count++；:124-129 给 current 的 pwd、root、executable 三个 inode 各 i_count++。',
      why: '这一步才是"共享"真正的记账处：filp[] 数组本身在 :82 被整块拷过，父子各自的槽位指向同一张 struct file（fd 0/1/2 全都指向 tty0 那一张 filp），所以必须把这张 file 的引用计数抬起来，否则父进程 close 一次就会把子还在用的 file 结构释放掉。注意三个 inode 计数加的是 **current**（父）的而不是 p 的 —— 因为 :82 已经把同一批指针拷给了子，两边现在共享同一个对象，加一次等于加两倍？不是：i_count 记的是"有多少个 task_struct 引用它"，父子各算一个，而这三行只把 current 的三个加 1，正好补上子进程多出来的那一份。这三个 inode 实测是 pwd=**/usr/root(ino 406)**、root=**/(ino 1)**、executable=**/bin/sh(ino 6)** —— 前两个正是帧 299 那条目录链的起点与根，第三个马上要在帧 308 被 iput 掉换成 inode 2。',
      cite: 'kernel/fork.c:82,121-129；include/linux/fs.h:43（NR_OPEN=20）、:93-114（struct m_inode 的 i_count）、:116-122（struct file 的 f_count）；include/linux/sched.h:100-104（pwd/root/executable/filp）；实测 inode 1/406/6 表项 + /usr/root 的 i_nlinks=5（notes §2）；facts.js shInode.ino=6'
    },
    {
      no: 294, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/fork.c', line: 130, endLine: 133, expect: 'set_tss_desc(gdt+(nr<<1)+FIRST_TSS_ENTRY,&(p->tss));' },
      what: ':130-131 把 TSS/LDT 两个描述符写进 GDT 的第 12、13 项（gdt+(nr<<1)+4 / +5，nr=**槽位** 4）；:132 `p->state = TASK_RUNNING;` —— 注释 do this last, just in case；:133 return last_pid。',
      why: '`gdt+(nr<<1)+FIRST_TSS_ENTRY` 的算术要按描述符个数算：nr=4 ⇒ +8+4 = 第 12 个描述符，字节偏移 12*8 = 96，选择子 = 96|0 = 0x60；LDT 是第 13 个 ⇒ 0x68。任务号 n 与选择子的通式就是 _TSS(n)=(n<<4)+(FIRST_TSS_ENTRY<<3)（include/linux/sched.h:159），n<<4 恰好等于"两项 16 字节"。这里的 nr 从头到尾是 **task[] 的下标**（帧 281 那个 4），不是 pid —— 同一个任务的 pid 是 6，它不进 GDT 半步；:133 返回的才是 pid。到这里 task[4] 才算在机器眼里存在 —— 在此之前它既不会被 schedule() 挑中（state 还不是 RUNNING），也没有可用的段描述符。',
      cite: 'kernel/fork.c:130-133；include/linux/sched.h:155-160；boot/head.s:236-240（GDT 头三项）；kernel/sched.c:392-394（sched_init 里同样的 gdt+2+FIRST_TSS_ENTRY 写法）；System.map gdt=0x5cb8；实测 _TSS(4)/_LDT(4) 用槽位：notes/2026-09-20-pid-vs-slot.md §3、§7#1'
    },
    {
      no: 295, phase: 'hello', tag: 'verified',
      src: { file: 'kernel/fork.c', line: 133, expect: 'return last_pid;' },
      what: 'sys_fork 的返回值：copy_process 返回 last_pid=**6**，system_call.s 把它写回**父进程**内核栈上的 eax 槽，随后 iret 回 ring3 ⇒ task[2]（pid 4）的 fork() 得到 6。子进程从来不"返回"，它是被 switch_to 用 TSS 直接恢复出来的，那份快照里 eax=0（:98）。',
      why: '同一个系统调用有两个出口、两套寄存器值，这是 0.11 讲 fork 时最容易被讲糊的一处，所以本帧值得单独停：父走的是"调用→压栈→sys_call_table[2]→正常 ret 到 ret_from_sys_call→iret"；子走的是"schedule() 里 ljmp *{offset,_TSS(4)}→CPU 从 TSS 装回全部寄存器→iret"（_TSS 的下标又是**槽位** 4，而返回值是 pid 6 —— 一个 fork 同时用到两套编号，正好是文件头第 5 条那一例）。两条路最后都落在同一条用户态指令之后，唯一的区别是 EAX。本帧只讲顶栏那两格 EAX 的分别，不动内存与虚存。',
      cite: 'kernel/fork.c:98,133；kernel/system_call.s:94（call sys_call_table(,%eax,4)，表地址 System.map sys_call_table=0x1b020）、:101-128（ret_from_sys_call / restore_all）、:208-219（sys_fork=0x7862）；include/linux/sched.h:173-186（switch_to 的 ljmp）；include/unistd.h:62'
    },
    {
      no: 296, phase: 'hello', tag: 'inferred', focus: 'vmem',
      src: { file: 'kernel/sched.c', line: 104, endLine: 141, expect: 'void schedule(void)' },
      what: '父 shell 很快在 execve 之前或之后的某次让位里进 schedule()：挑选循环扫 task[63..1]，task[4] 现在 state=TASK_RUNNING 且 counter=priority>0，于是 switch_to(4) —— ljmp 到 TSS4，CPU 把 :99-113 那批寄存器整份装进 CPU，子进程从"int 0x80 刚返回"的位置开始跑，EAX=0。',
      why: '本帧标 inferred 的只有两处、且都是数值：(1) 谁先被挑中取决于 counter 的实际大小与 tick 时机，静态推不出，帧只按"子任务已 RUNNING，迟早轮到"讲；(2) 子进程恢复后的 EIP/ESP 是父进程陷入 int 0x80 那一刻的快照，ash 无符号 ⇒ 推不出具体地址。真实的线性地址空间此刻是 0x10000000 起（帧 290），面板按段内相对画。这一步之后 current=**4**（槽位号 —— switch_to 的参数就是它，帧 294 的 _TSS(4) 也是它；这个任务的 pid 是 6，不出现在这儿），接下来它要调 execve。',
      cite: 'kernel/sched.c:104-141；include/linux/sched.h:173-186（switch_to 的 ljmp 用 _TSS(nr)，nr 是槽位）；kernel/fork.c:98-113（被恢复的那批字段）；推定：调度时机与恢复后的 PC',
      current: 4
    },

    /* ---------- 297–305：do_execve 前半 —— namei、bread、a.out 头 ---------- */
    {
      no: 297, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'fs/exec.c', line: 182, expect: 'int do_execve(unsigned long * eip,long tmp,char * filename,' },
      what: '子进程把 __NR_execve=11 塞进 eax、ebx/ecx/edx 放 filename/argv/envp 三个指针，int 0x80 → sys_execve（system_call.s:233）→ do_execve。第一个形参 eip 是**调用者自己内核栈上那份寄存器快照的地址**（此刻是 task[4] 那一页 —— 面板上页框 0x406000 —— 顶上的 esp0 栈 0x407000，不是父进程 task[2]（pid 4）的 0x402000/esp0 0x403000），不是当前 PC —— 后面 :344-345 直接改这两个字，等于原地换掉"iret 要回到的地方"。',
      why: 'eip 这个名字很容易读错：它指向栈上保存的 cs:eip 那一格里，形参表里的 `long tmp` 就是紧跟其上的 cs，再往上依次 eflags/esp/ss —— 与 copy_process 的形参顺序是同一份布局（system_call.s 压栈一次，两处按同样的顺序解出来）。所以 execve 不需要"跳转"，它把要跳的地址写进那张表，然后正常返回，iret 自会带它去。System.map 里 do_execve=0xe512、sys_execve=0x7854。',
      cite: 'fs/exec.c:182-184；kernel/system_call.s:233 附近（sys_execve 的宏展开）与 :80-94（压栈顺序）；kernel/fork.c:69-72（同一份快照的第二种解法）；include/unistd.h:71,87（__NR_execve=11 与 _syscall3 宏）',
      regs: { EAX: 0x0000000B }
    },
    {
      no: 298, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'fs/exec.c', line: 195, endLine: 198, expect: 'if ((0xffff & eip[1]) != 0x000f)' },
      what: ':195-196 检查 eip[1]（也就是栈上那份 CS）低 16 位是不是 0x000f —— 不是就从内核态调了 execve，panic("execve called from supervisor mode")。:197-198 把 page[32]（MAX_ARG_PAGES）全清零。',
      why: '0x0f 就是用户代码段选择子：TI=1 + 索引 1 + RPL=3。0.11 里**没有 USER_CS 这个宏**（全树 grep 无定义），0x0f/0x17 是 move_to_user_mode 里的字面量（include/asm/system.h:3,6）—— 所以这一判是在问"你是从 ring3 陷进来的吗"。为什么非要 ring3 —— 因为 :344 要往 eip 指向的那块**内核栈**里写新入口，而 :120 的 get_fs_long/:127 的 get_fs_byte 是按调用者的段限长去读 argv 字符串的；如果是内核态调进来，这些用户指针根本读不动，页表也对不上。这一步之后 page[] 全 0 是必需的：:138-141 用 `page[p/PAGE_SIZE]` 是否为 0 判断"这一页的参数页还没申请"。',
      cite: 'fs/exec.c:195-198；fs/exec.c:39（`#define MAX_ARG_PAGES 32`，不在 config.h 里）；include/asm/system.h:1-14（0x0f/0x17 的字面量出处）；kernel/fork.c:106-107（同样按 0xffff 截段选择子）'
    },
    {
      no: 299, phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 199, expect: 'if (!(inode=namei(filename)))' },
      what: 'namei(命令名)：文件名里没有斜杠 ⇒ 从 **pwd 起查**，而交互 shell 的 pwd 实测就是 `/usr/root`（inode 406、i_zone[0]=块 14045、i_size=304）。:107 用 `i_size / sizeof(struct dir_entry)` 算项数：本镜像是 MINIX **V1**，目录项 **16 字节**（include/linux/fs.h:36 `NAME_LEN 14` + 2 字节 inode 号），304/16 = **19 项**；逐个 match() 比名字，第 8 项（块内偏移 +112）实测就是 `02 00 68 65 6c 6c 6f 00…` = **ino 2、name="hello"**。命中后 iget(0x80, 2) → read_inode 用 bread 把表项抄进内存 inode；找不到返回 NULL ⇒ :200 return -ENOENT。',
      why: '本帧的每个数都是直读镜像得到的（复算见 notes/2026-09-20-hello-phase-real.md §2）：/usr/root 目录块 14045 = 镜像偏移 0x400+14045*1024 = 0xdb7800，那条目录项在 0xdb7870；inode 2 的表项 = 0x3800+(2-1)*32 = **0x3820**（=14368），read_inode 算的块号是 `2 + s_imap_blocks(3) + s_zmap_blocks(8) + (2-1)/32` = **块 13**，表项在该块内第 1 格。旧帧那句"在 /bin 目录块 784 的 1024B 里比 30B 目录项、推定 inode 55"整条作废：/bin 是 inode 3、块 784、i_size=880=**55 项×16B**，55 项里**没有** hello，且 `ls /bin/hello` 实跑回 `ENOENT` —— hello 从来就不在 /bin。30/32 字节那套是 MINIX V2/V3（magic 0x2468/0x2DF5），本盘 magic 0x137F 属 V1。',
      cite: '实测：fs/exec.c:199-200；fs/namei.c:63-77（match，`len > NAME_LEN` 直接判失败）、:92-150（find_entry 逐级比目录项）；fs/inode.c:294-313（read_inode 的 block 算法）——三文件均未登记进 sources.js，行号只写在这里；镜像直读 inode 1/2/3/406 表项与块 659/784/14045；System.map namei=0xfc83 iget=0xba84 bread=0xc5fe。唯一没实测的是 ash 交给 execve 的字符串到底是 `hello` 还是 `./hello`（ash 无符号），两种写法都落在同一张目录项上、走同一条 namei 路径。',
      disk: { dev: 0x80, block: 14045, lba: 2 + 14045 * 2, count: 2, inode: 406, zoneIdx: 0,
              note: 'bread(0x80, 14045)：/usr/root（inode 406）i_zone[0]，19 个 16B 目录项里第 8 项 = "hello"→inode 2；镜像偏移 0xdb7800，命中处 0xdb7870。随后 iget 再 bread(13) 取 inode 2 的表项（偏移 0x3820）' }
    },
    {
      no: 300, phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 201, endLine: 202, expect: 'argc = count(argv);' },
      what: ':201-202 数清楚 argv 与 envp 各几项（count() 在 :75-79，就是 while(*p++) 数到 NULL）。hello 这一路 argv 只有一项（命令名本身）⇒ argc=1；envp 是从 shell 继承下来的那一份，而交互 shell 的 envp 实测只有 **1 项**（init/main.c:166 `static char * envp[] = { "HOME=/usr/root", NULL };`）⇒ envc=1。',
      why: 'argc/envc 后面有两处用途，且必须是"含结尾 NULL 指针"的个数：create_tables(:52-55) 用它俩腾出 argv[]/envp[] 两个指针数组的位置，而 copy_strings(:311-312) 用的 argc/envc 就是这里的原值（不像 #! 分支 :262-263 会加减）。所以这两个数决定参数字符串页的占用量 —— hello 这一路一共只有 1+1 个字符串、二十来字节，只会用到 32 个参数页里的最底一页（见帧 307）。',
      cite: 'fs/exec.c:75-79,201-202,262-263,311-312；init/main.c:162-166（argv_rc/envp_rc 与 argv/envp 四个字面量的长度，阶段 8 已实测；交互 shell 那份是 `"-/bin/sh"` + `"HOME=/usr/root"`）；System.map 有 `0000e0f8 t count`（static 记号 t，位置正落在 create_tables=0xdf9d 与 copy_strings=0xe14e 之间 ⇒ 就是 fs/exec.c:75 那个）'
    },
    {
      no: 301, phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 205, endLine: 220, expect: 'if (!S_ISREG(inode->i_mode)) {' },
      what: '可执行性三连判，全部拿实测值走一遍：:205 `S_ISREG(0x81cf)` —— 0x81cf & S_IFMT(0170000=0xF000) = 0x8000 = S_IFREG ✓ 普通文件；:209-211 i_mode 里没有 S_ISUID(04000)/S_ISGID(02000) ⇒ e_uid/e_gid 就取 current 的 0/0；:212 `current->euid(0) == inode->i_uid(0)` ⇒ `i >>= 6`，0x81cf>>6 = 0x207，bit0=1 ⇒ :216 那个"既没执行位又非 root"的失败条件不成立，通过。',
      why: '右移的把戏是把 9 个权限位里"跟我有关的那一组"挪到最低位再看 bit0 —— 与 include/sys/stat.h:30 的 S_ISREG、:36-40 的 S_IRWXU 配合，等价于 access(x)。hello 的 0x81cf = 0o100717：owner=rwx、group=--x、other=rwx，所以 0.11 的 `ls -l` 把它渲染成 **`-rwx--xrwx`**（实跑 `ls -l hello` 的原文就是 `-rwx--xrwx   1 root     root        20591 Nov 13  2004 hello`）—— 别按"标准 -rwxr-xr-x"去猜，那是把 MINIX V1 磁盘 mode 位义与 VFS 位义混为一谈的结果。i_gid 在磁盘表项里只占 **1 字节**（i_uid 占 2 字节，include/linux/fs.h:83-91 的 struct d_inode）⇒ 手解表项时别按 16 位读 gid。另一处要改口：:216-219 失败时给的返回值是 **-ENOEXEC**（源码如此），不是旧帧写的 -EACCES；:221 的 bread 失败才给 -EACCES —— 也就是说"能不能执行"和"读得到读不到"是两次独立失败、两个不同的 errno。',
      cite: 'fs/exec.c:205-220；include/sys/stat.h:20-40（S_IFMT/S_IFREG/S_ISUID/S_ISREG，未登记进 sources.js）；include/linux/fs.h:83-91（struct d_inode：i_mode/i_uid 各 2B、i_gid/i_nlinks 各 1B、i_zone[9]）；实测：镜像 inode 2 表项 @0x3820（mode cf 81、uid 00 00、gid 00、size 6f 50 00 00、mtime 49 fc 95 41、nlink 01）、实跑 `ls -l hello` 输出（notes/2026-09-20-qemu-boot-log.md §5）',
      disk: { dev: 0x80, block: 13, lba: 2 + 13 * 2, count: 2, inode: 2, zoneIdx: 0,
              note: 'inode 2 的表项在镜像偏移 0x3800+(2-1)*32 = 0x3820（read_inode 走的是 bread(块 13)，表项在块内第 1 格）；实测 mode=0x81cf uid=0 gid=0 size=20591 nlink=1 mtime=1100348489' }
    },
    {
      no: 302, phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'fs/exec.c', line: 221, expect: 'if (!(bh = bread(inode->i_dev,inode->i_zone[0]))) {' },
      what: 'bread(inode->i_dev, inode->i_zone[0]) —— hello 的 i_zone[0] 实测是 **687**，读的就是它那 1KB 的**头块**：先在 hash 表里找 <i_dev, 687> 这个缓冲头，命中就 ref++ 直接返回；没命中才 get_empty_bit→LL_DEF_BUSY→sync_dev 真的发起一次 IDE 读（lba = 2 + 687*2 = 1376）。:225 `ex = *(struct exec *)bh->b_data` 把这块的头 32B 抄进本地变量。',
      why: '为什么 execve 只读第 0 块就够：ZMAGIC 的 `N_TXTOFF = _N_HDROFF + sizeof(struct exec) = (1024-32)+32 = 1024`（include/a.out.h:40,42-45、:93 SEGMENT_SIZE=1024），也就是**头在文件块 0 的开头、正文从块 1 起**，所以块 0 前 32B 就是 struct exec。实测这 32 字节：`0b 01 00 00 | 00 30 00 00 | 00 10 00 00 | 00 00 00 00 | 9c 06 00 00 | 00 00 00 00 | 00 00 00 00 | 00 00 00 00`，块内其余 992B 全 0。注意 hello 的 zone 号是**碎掉的**：头块 687 比正文首块 662 还高（分区里 662 是空闲的旧块，先分配的反而在后面），所以 :221 读 687、帧 316 读 662..665，两次读的 LBA 完全不相邻。b_data 落在缓冲区池的哪个槽是运行时从 free_list 摘的，画不出，本帧 disk.to 不填。',
      cite: 'fs/exec.c:221-225；include/a.out.h:6-15,40,42-45,93；fs/buffer.c:270-292（bread）、:37-51（get_hash_table）；System.map bread=0xc5fe getblk=0xc253；实测：zone 687 = 镜像偏移 0xac000 的头 32B（notes §2）；对照实测 /bin/sh 的头在块 822（阶段 9 帧 264 cite）',
      disk: { dev: 0x80, block: 687, lba: 2 + 687 * 2, count: 2, inode: 2, zoneIdx: 0,
              note: 'bread(hello, i_zone[0]=687) → 该块头 32B 就是 struct exec（ZMAGIC 0413、text 12288、data 4096、bss 0、syms 1692、entry 0）；镜像偏移 0xac000；lba=2+2N（分区起始扇区 2，1 块=2 扇区）' }
    },
    {
      no: 303, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'include/a.out.h', line: 6, expect: 'struct exec {' },
      what: '这 32 字节的头就是 a.out 的全部元数据，hello 的八个字段实测：a_magic=ZMAGIC(0413=267)、a_text=**12288**、a_data=**4096**、a_bss=**0**、a_syms=**1692**、a_entry=**0**、a_trsize=0、a_drsize=0；i_size=20591 ⇒ **21 块**（7 个直接区 + 间接块 672 里的 14 个）。段排布：头 [0,1024) / text [1024,13312) / data [13312,17408) / syms [17408,19100) / strtab [19100,20591) —— `1024+12288+4096+1692+1491 = 20591` 分毫不差。',
      why: '这一组数不是构造的，是从镜像 zone 687（偏移 0xac000）直读出来的（notes §2），每一处都能复查：`a_magic=267` 就是 `0b 01 00 00` 的小端；`a_entry=0` 与阶段 9 实测的 /bin/sh 一致（ZMAGIC 下正文从线性 0 起，入口自然在段首）；`a_syms=1692 = 141×12B` 的 nlist 表 + 1491B 字符串表都在正文之后 —— 也就是说 hello **没被 strip**（/bin/sh 的 a_syms 是 0），链接单元就写在 strtab 里：`/usr/local/lib/crt0.o`、`hello.o`、`_f_printf.o`、`_vfprintf.o`、`___utod`…，与 /usr/root/.bash_history(ino 408) 里那三条原始命令 `gcc -c -o hello.o hello.c` / `gcc -o hello hello.o` / `./hello` 对得上。data 有整整 4096B 而 bss 是 0：gcc 1.40 的 printf/`_iob` 那套静态缓冲都在 .data 里（帧 318 的写缓冲就落在那儿）。',
      cite: 'include/a.out.h:6-15（八字段）、:27（ZMAGIC 0413）、:40,42-45（_N_HDROFF/N_TXTOFF）、:93（SEGMENT_SIZE 1024）；fs/exec.c:299-309（三条检查）；实测：zone 687 头 32B、间接块 672 内容 673..686、21 块拼接 == i_size、strtab 首 4B=1491（notes §2）；对照 /bin/sh 实测头 0x41000/0x4000/0x1bb8/0 且 a_syms=0（已 strip）',
      procs: { upsert: [
        { slot: 4, pid: 6, name: '/usr/root/hello（execve 进行中）', state: 'RUN', fd: 'tty0 ×3（继承自 shell）',
          vm: { text: { start: 0, size: 12288 }, data: { start: 12288, size: 4096 },
                bss: { start: 16384, size: 0 }, heap: { start: 16384, size: 0 },
                stack: { top: 0x04000000, size: 4096 } }, pages: [] }
      ] }
    },
    {
      no: 304, phase: 'hello', tag: 'verified',
      src: { file: 'fs/exec.c', line: 226, endLine: 226, expect: "if ((bh->b_data[0] == '#') && (bh->b_data[1] == '!') && (!sh_bang)) {" },
      what: '脚本壳判定：块 0 的头两个字节是 "#!" 才进 :227-297 那一大段解释器分支（解析出 interp、把 filename/i_arg/i_name 依次 copy_strings 进参数页、然后 iput 掉脚本 inode、namei 解释器、`goto restart_interp` 重来一遍）。hello 头块前 8 字节实测 `0b 01 00 00 00 30 00 00` —— 首字节 0x0B 不是 `#`(0x23)，:298 `brelse(bh)` 把缓冲头放回去，直接进 :299 的正式校验。',
      why: '这一帧存在的理由是它解释了阶段 8 为什么走了另一条路：/etc/rc 是个脚本，它进的就是这个分支，所以那次 execve 在 :296 跳回 :204 重跑了一次 —— argv[0] 被换成解释器名、多插了一个参数、inode 从 rc 换成 /bin/sh。而 brelse 在这里只减引用计数、不还内存：块 687 大概率会留在缓冲区里，但下一次要的是块 662（帧 316 的 bread_page），hash 键是 <dev,block>，所以那次命不中、要真读盘。',
      cite: 'fs/exec.c:226-297,298；fs/buffer.c:256-268（brelse）、:37-51（get_hash_table 按 <dev,block> 命中）；include/a.out.h:27（ZMAGIC=0413 ⇒ 八进制 413 = 0x10B ⇒ 小端字节 `0b 01`，**不是** "13 01"）；实测 zone 687 头 8 字节（notes §2）；对照阶段 8 帧 244–250（/etc/rc 走 #! 分支的全过程）；System.map iput=0xb748 namei=0xfc83'
    },
    {
      no: 305, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 299, endLine: 309, expect: 'if (N_MAGIC(ex) != ZMAGIC || ex.a_trsize || ex.a_drsize ||' },
      what: '正式校验三连，hello 的实测值全过：:299 N_MAGIC=0413=ZMAGIC ✓、a_trsize=a_drsize=0 ✓、a_text+a_data+a_bss = 12288+4096+0 = **16384** ≤ 0x3000000 ✓、i_size **20591** ≥ a_text+a_data+a_syms+N_TXTOFF = 12288+4096+1692+1024 = **19100** ✓；:305-309 N_TXTOFF(ex)=1024 恰好等于 BLOCK_SIZE ✓。',
      why: ':300 那个 0x3000000 上限是"别超过 48MB"，因为数据段限长固定 0x4000000 且段尾要留 32 页参数区（MAX_ARG_PAGES*4096=0x20000）：48MB+16MB=64MB 正好把段撑满。N_TXTOFF 只可能取 SEGMENT_SIZE 对齐后的 1024 或 sizeof(struct exec)=32（:40,42-45 的三目），而 0.11 只接受前者 —— 也就是说它**不接受 OMAGIC/NMAGIC** 那两种头，链接器必须按 1KB 对齐吐正文；实测 /usr/root/hello.o（ino 432、156 B）就是 OMAGIC 0407 的 `.o`，在这道关口上直接 -ENOEXEC，只有 `gcc -o hello hello.o` 出来的那份才可执行。这一帧同时解释了帧 316 里 do_no_page 那句 `block = 1 + tmp/BLOCK_SIZE` 为什么有个 +1：文件块 0 整个是头的家，正文从块 1 开始。',
      cite: 'fs/exec.c:299-309；include/a.out.h:18,23,27,40,42-48（N_MAGIC/OMAGIC/ZMAGIC/_N_HDROFF/N_TXTOFF/N_DATOFF）；fs/exec.c:39（MAX_ARG_PAGES=32）；BLOCK_SIZE=1024 在 include/linux/fs.h:49；实测：hello 头八字段 + hello.o(ino 432) 的 OMAGIC 头（notes §2）',
      procs: { upsert: [{ slot: 4, pid: 6, name: '/usr/root/hello（头校验通过）', state: 'RUN', fd: 'tty0 ×3' }] }
    },

    /* ---------- 306–311：参数页、换 LDT、建栈 ---------- */
    {
      no: 306, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'fs/exec.c', line: 310, endLine: 317, expect: 'if (!sh_bang) {' },
      what: ':310-317 非 #! 路线的参数搬运：p 现在停在 0x20000-4（do_execve 开头 :193 算的 PAGE_SIZE*MAX_ARG_PAGES-4，减去 :333 才加回段基址），先 copy_strings(envc,envp,...) 再 copy_strings(argc,argv,...)，任何一次返回 0 就是 -ENOMEM。',
      why: '顺序是"环境变量在前、参数在后"，而 p 一路往下减，所以在临时页里内存布局从高地址看是 argv 贴着顶、envp 在其下 —— create_tables 之后 argv[0] 指向的字符串位置比 envp[0] 更高。为什么用 0x20000 而不是段顶：因为 :333 `p += change_ldt(...)-MAX_ARG_PAGES*PAGE_SIZE`，change_ldt 返回 data_limit=0x4000000，两个数一加减掉 0x20000，结果正好落在 **base+0x3FE0000 … base+0x4000000** 这 32 页里 —— 也就是参数被挂到数据段的**最顶端**（帧 310 逐页 put_page，帧 314 的 p≈0x3FFFF47 就在这个窗口的最上面一页）。',
      cite: 'fs/exec.c:39（MAX_ARG_PAGES=32）,193,310-317,333；System.map copy_strings=0xe14e（static ⇒ 表里是 t 记号）'
    },
    {
      no: 307, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'fs/exec.c', line: 132, endLine: 146, expect: 'while (len) {' },
      what: 'copy_strings 的内圈：:133 三个自减把指针往回退一格，:134-145 每当跨进新的一页就 `page[p/PAGE_SIZE] = get_free_page()`，:146 一字节一字节 *(pag+offset)=get_fs_byte(tmp) 拷进去。len 是"含结尾 NUL"的长度（:124-127 那个 do-while 先加再判）。',
      why: '为什么要判 `!(pag = page[...]) && !(pag = page[...] = get_free_page())`：前者是"这一页已经申请过"就不再申请 —— 32 个槽位就是一张稀疏数组，按 p/PAGE_SIZE 索引；后者才真的要一页，失败返回 0 触发外层 -ENOMEM。hello 这一路的字符串实测就这么点：argv[0] 是命令名（`hello` = 5+1 = 6B；若 ash 传的是 `./hello` 则 7+1 = 8B）+ envp[0] 的 `HOME=/usr/root`（14+1 = 15B）⇒ 二十来字节，全都落在 0x1FFFC 往下那一页里，所以 32 页中只有**最靠顶的 page[31] 那一格**被申请过 1 页 —— 空闲页框从 0x408000 抬到 0x409000（发出去的那一页是页框 0x408000，帧 310 把它挂到 base+0x3FFF000）。get_fs_byte 用的是 FS 段，此刻 FS=0x17（system_call.s:89-93 在陷入时统一改成的用户数据段），所以读的是子进程自己的旧地址空间。',
      cite: 'fs/exec.c:124-146；kernel/system_call.s:89-93；mm/memory.c:63-83；帧内页框号沿用面板约定（文件头第 4 条）',
      phys: { upsert: [
        { name: 'free-pages', start: 0x409000, size: 0x1000000 - 0x409000, color: 'free',
          label: '空闲页框（+参数页 1 页 0x408000；本阶段累计 3 页）', from: 'exec.c:138-140 get_free_page' }
      ] }
    },
    {
      no: 308, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'fs/exec.c', line: 319, endLine: 329, expect: 'if (current->executable)' },
      what: ':319-321 把旧 executable（/bin/sh 的 inode 6）iput 掉、换上 hello 的（inode 2，帧 299 起的那个）；:322-323 32 个信号处理器全清 NULL；:324-327 按 close_on_exec 位图关掉标了 FD_CLOEXEC 的 fd，然后位图清零；:328-329 free_page_tables 两次，把旧的代码段与数据段页表全拆掉。',
      why: ':322 那个循环是 execve 语义的核心之一：信号处置不跨程序保留（除了被 execve 忽略的 SIG_IGN —— 0.11 这里干脆全清，比 POSIX 粗糙），hello 从干净的 sigaction[] 起跳。:324-327 也只关"标了位"的：fd 0/1/2 从没被标过 FD_CLOEXEC（shell 打开 tty 时标的是别处），所以 execve 之后 hello 照样能用 1 号 fd 往控制台写 —— 这就是重定向要放在 fork 之后 execve 之前做的道理（阶段 9 帧 278）。:328-329 拆页表时 mem_map[] 逐项 --，引用计数回到 1 的页直接 free_page 还给池子。',
      cite: 'fs/exec.c:319-329；mm/memory.c:105-145（free_page_tables）；include/linux/sched.h:103（close_on_exec）；kernel/fork.c:121-129（帧 293 的对称操作）；facts.js shInode.ino=6'
    },
    {
      no: 309, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 154, endLine: 169, expect: 'static unsigned long change_ldt(unsigned long text_size,unsigned long * page)' },
      what: 'change_ldt(ex.a_text=12288, page)：code_limit = (12288+4096-1)&0xFFFFF000 = **0x3000**（12288 本来就页对齐，所以等于 a_text）；data_limit 固定 0x4000000；:162-167 把 current->ldt[1]/[2] 的基址原样写回、限长改成新值；:169 一句内联汇编 `pushl $0x17 / popl %fs` 强制 FS 指向新数据段。',
      why: '代码段限长要"一页向上取整"是因为写保护判定用得上：mm/memory.c:49-50 的 `CODE_SPACE(addr)` 拿 (addr+4095)&~4095 与 start_code+end_code 比（:252 的 do_wp_page 是唯一使用者），从而决定"往代码区写"要不要真的复制一份。hello 的 text 12288B = 整整 3 页（vaddr 0x0000–0x2FFF），data 4096B = 1 页（0x3000–0x3FFF），所以 :159-160 的取整对它没有任何影响。而 :169 那句非做不可：段寄存器背后缓存的还是**旧**限长（/bin/sh 的 0x41000），而 0.11 里所有 get_fs_byte/put_fs_long 都靠 FS 寻址；限长变了不重写 FS，旧的 64MB 缓存就会继续放过越界访问。基址为什么不改（:162-164 取出来又原样写回）：execve 不换段基址，只有 fork 才换（copy_mem:52）。',
      cite: 'fs/exec.c:154-176,333；mm/memory.c:49-50（CODE_SPACE 的定义就写在 mm 里，include/linux/mm.h 只有 10 行、没这个宏）、:252（唯一使用者 do_wp_page）；include/asm/system.h:16-20；kernel/system_call.s:89-93；System.map change_ldt=0xe359（static）；实测 hello 头 a_text=12288/a_data=4096（notes §2）'
    },
    {
      no: 310, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 170, endLine: 176, expect: 'data_base += data_limit;' },
      what: ':170-175 把 :306 攒下的 32 个临时页倒着挂回新地址空间：data_base(=段基址+64MB) 每次减 4096，page[i] 非 0 就 put_page(page[i], data_base)。返回 data_limit=0x4000000。',
      why: '倒序（i 从 MAX_ARG_PAGES-1 往 0）配 `data_base -= PAGE_SIZE` 才让页号与地址同向对齐：data_base 从 base+0x4000000 起，每轮先减 4096 —— 所以 **page[31] 落到 base+0x3FFF000、page[0] 落到 base+0x3FE0000**（旧帧把这两个数少写了一位）。hello 这一路只有 page[31] 非 0（帧 307 只申请了 1 页），所以 :173 那个 `if (page[i])` 32 次里只成立 1 次、put_page 只被调一次。put_page（mm/memory.c:197-219）只做三件事：算出目录/页表项、若那一格已经有映射就 free_page 并返回 0、否则写 |7 并把页表项地址返回 —— 它不拷一个字节，物理页直接搬过去用，所以这一步不花内存带宽，也不新占页框。',
      cite: 'fs/exec.c:170-176,333；mm/memory.c:197-219（put_page）；boot/head.s:205-208（页目录只 4 项这件事在 >16MB 的段上由 :199-202 现场新建页表页补足）；System.map put_page=0x9b9b'
    },
    {
      no: 311, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 51, endLine: 58, expect: 'sp = (unsigned long *) (0xfffffffc & (unsigned long) p);' },
      what: 'create_tables：:51 把 p 对齐到 4 字节；:52-55 从顶端往下依次腾出 envp[envc+1] 与 argv[argc+1] 两块指针数组，记下两个数组的起始地址；:56-58 依次压回 envp、argv、argc —— 于是栈顶（最低地址）那个字就是 argc，正是 C 的 main(argc, argv, envp) 约定。',
      why: ':59-68 的后半是"回填字符串指针"：argv[k] 处写上当前 p，然后 p 一路跳过那个以 NUL 结尾的字符串 —— 因为 :307 拷字符串时是从高往低倒着塞的，这里再顺着读一遍就能给每一项算出地址，argv 数组与字符串本体在同一批页里、方向相反，两次遍历刚好对得上。:63/:68 各补一个 NULL 终止符。返回的 sp 才是新栈指针 —— 它比压进去的 argc 还低 4 字节。',
      cite: 'fs/exec.c:46-70,334；阶段 8 帧 251–256（/bin/sh 那次 create_tables 的逐字节算式）；System.map create_tables=0xdf9d（static）；argc=1/envc=1 的实测出处见帧 300（init/main.c:165-166）'
    },

    /* ---------- 312–314：写回 task_struct 的六个字段，返回用户态 ---------- */
    {
      no: 312, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 335, endLine: 340, expect: 'current->brk = ex.a_bss +' },
      what: ':335-337 一行三赋值（从里往外算）：end_code = a_text = **12288**；end_data = a_text+a_data = **16384**；brk = end_data + a_bss = **16384**（hello 的 a_bss 实测就是 0）。:338 start_stack = p & 0xfffff000（p 是 create_tables 返回的新 sp）。:339-340 euid/egid ← 帧 301 算出的 e_uid/e_gid = **0/0**（root 执行 root 的文件，没 setuid）。',
      why: '三个数全来自实测头（zone 687 的 32B），不是构造的：a_bss=0 让 brk 与 end_data 完全重合 —— 也就是说 hello **没有**未初始化数据区，gcc 1.40 那套 printf 的静态缓冲是**带初值的 .data**（实测数据段 +0x18/+0x1C，即 vaddr 0x3018/0x301C，分别存着缓冲指针 0x34C0 与长度 1024），所以 a_data 有整整 4096B 而 a_bss 是 0。界限 end_data=16384 直接决定帧 315/316 那条"tmp < end_data 就从文件读、否则给全零页"的分流：vaddr 0x3000 那一页（data）算"在文件里"，也是 bread_page 拽进来的（文件块 13..16 = zone 679..682）。brk 只是将来 brk(2) 的起点。对照：/bin/sh 那次是 end_code=0x41000、end_data=0x45000、brk=0x46bb8（阶段 9 实测头算出来的）。',
      cite: 'fs/exec.c:335-340,375-376；mm/memory.c:375-378；实测：hello 头八字段 + 数据段头 32B（notes §2、§6）；阶段 9 帧 264 的 /bin/sh a.out 头'
    },
    {
      no: 313, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 341, endLine: 343, expect: 'i = ex.a_text+ex.a_data;' },
      what: ':341-343 `i = a_text+a_data; while (i&0xfff) put_fs_byte(0,(char*)i++);` —— 本意是把 end_data 到下一个页边界之间的每一字节写 0。**对 hello 一次都不执行**：i=16384，16384 & 0xfff = 0，循环条件当场为假。旧帧说的"0x100–0xFFF 那 3840 字节被抹平"是按推定头 a_text=0x100 算的，已作废。',
      why: '为什么这里是死代码也值得讲：这三行的存在方式是"用一次缺页异常来分配 bss 首页"—— 若 end_data 不页对齐，那一页此刻确实还没有页表项（帧 308 刚 free_page_tables 拆完），put_fs_byte 会立刻撞 int 14，而 do_no_page 对 tmp>=end_data 的地址走 :376 的 get_empty_page，白手起家要一页全零的页，写 0 写上去毫无副作用。但**真实链接器按 1KB 对齐吐正文**（ZMAGIC 的硬性要求，:305 那道 N_TXTOFF==BLOCK_SIZE），跑出来的 a_text/a_data 都是页的整数倍：hello 是 12288+4096=16384 ✓，/bin/sh 是 0x41000+0x4000=0x45000 ✓ —— 两个实测程序上这段都不执行一次。换句话说 bss 那几页要靠**第一次访问**时的缺页去 get_empty_page（帧 315 那条分支），跟 execve 无关。',
      cite: 'fs/exec.c:341-343；mm/memory.c:274-280（get_empty_page）、:366-378（do_no_page 的 !executable||tmp>=end_data 分支）；include/asm/system.h:45-52（put_fs_byte）；实测：hello a_text+a_data=16384、/bin/sh = 0x45000（notes §2）'
    },
    {
      no: 314, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'fs/exec.c', line: 344, endLine: 345, expect: 'eip[0] = ex.a_entry;' },
      what: '最后两笔：eip[0]=a_entry=**0**（新 PC，实测头里的字段值）、eip[3]=p（新栈指针 ≈0x3FFFF28）。:346 return 0 → sys_execve 返回 → system_call.s 的 ret_from_sys_call/restore_all 把栈上那份快照原样 iret 回 ring3。CPU 从 eip[0] 取第一条指令 —— 实测就是 vaddr 0 处的 `8b 44 24 08`（`mov 8(%esp),%eax`，crt0 在取 argc），紧跟着 `a3 00 30 00 00` 把它存进 0x3000（数据段里 argc 的全局槽）。',
      why: '这一帧解释了帧 297 反复强调的那件事：execve 从来不"跳"。它改的是**内核栈上的寄存器快照**，iret 才是跳转本身，所以整条路上没有一条 jmp/call 指向 a_entry，也就没有"内核代码跳到用户地址"的控制流转移问题。eip[3] 是栈槽的索引：那份快照从 eip 起依次是 eip、cs、eflags、esp、ss（copy_process:69-72 的形参顺序是它的镜像），所以 +3 恰好落在 esp 上。ESP 这个数是按源码一步步算出来的：p 从 0x1FFFC 起被 copy_strings 减掉 21B（argv[0]="hello" 6B 含 NUL + "HOME=/usr/root" 15B，见帧 300/307）⇒ 0x1FF47，:333 加回 0x3FE0000 ⇒ 0x3FFFF47，create_tables 对齐到 0x3FFFF44、腾出 argv[2]/envp[2] 两组指针再压 3 个字 ⇒ **0x3FFFF28**；:338 的 start_stack = 0x3FFFF28 & 0xFFFFF000 = **0x3FFF000**，也就是 32 页参数区的**最顶一页**（帧 310 里 page[31]→base+0x3FFF000 那一格）。若 ash 传给 execve 的是 `./hello` 而非 `hello`，ESP 只再低 2 字节，页号不变。',
      cite: 'fs/exec.c:333-346；kernel/fork.c:69-72（同一份快照的字段顺序）；kernel/system_call.s:80-94,101-128；System.map sys_execve=0x7854 do_execve=0xe512；实测 hello 正文首 24B（notes §2）',
      regs: { CS: 0x0000000F, EIP: 0x00000000, SS: 0x00000017, ESP: 0x03FFFF28, EAX: 0x00000000 },
      procs: { upsert: [{ slot: 4, pid: 6, name: '/usr/root/hello', state: 'RUN', fd: 'tty0 ×3',
        vm: { text: { start: 0, size: 12288 }, data: { start: 12288, size: 4096 },
              bss: { start: 16384, size: 0 }, heap: { start: 16384, size: 0 },
              stack: { top: 0x04000000, size: 4096 } }, pages: [] }] }
    },

    /* ---------- 315–317：第一条指令就缺页，正文按页从盘上拽进来 ---------- */
    {
      no: 315, phase: 'hello', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 366, endLine: 374, expect: 'void do_no_page(unsigned long error_code,unsigned long address)' },
      what: '取指线性地址 0x00000000（段基址 + 0）——页表项在帧 308 被拆成 P=0 —— CPU 抛 int 14。traps.c:199 的 `set_trap_gate(14,&page_fault)` 落到 mm/page.s:14 那段汇编：:21-24 先把 DS/ES/FS 换成内核数据段 0x10，:25 `movl %cr2,%edx` 读硬件里的出错地址，:28 `testl $1,%eax` 用 error_code 的 bit0 分辨"写"还是"取"——非写才 :30 调 do_no_page。memory.c:373-374 先 address &= 0xfffff000 归到页首，再 tmp = address - current->start_code。',
      why: '为什么"第一条指令"就缺页是设计而不是意外：帧 310 只把 1 页参数页挂回去了，正文/数据一页都没建 —— 0.11 的 execve 结束时刻意留一个空的地址空间，靠 CPU 的页故障把正文按需拽进来。用 trap gate（而不是 interrupt gate）装的 14 号门意味着压栈的返回地址就是**那条出错指令本身**，所以 do_no_page 返回后同一条取指会重跑一遍 —— 这正是帧 317 末尾"这回直接命中"的机制依据。CR2 是硬件里的"最近一次缺页线性地址"寄存器，唯一一处必须由汇编去读的现场；`tmp` 的含义是"页在文件里的偏移"，因为 a.out 的线性布局与文件布局按页对齐（N_TXTOFF=1024 且正文页对齐），才有后面 :384 那个 tmp/1024 的直接换算。',
      cite: 'mm/memory.c:366-374、:247（do_wp_page，另一支）；mm/page.s:12-40（page_fault 汇编：CR2 读法、bit0 分流、call do_no_page/do_wp_page —— 该文件未登记进 sources.js）；kernel/traps.c:57,199（声明与 set_trap_gate(14,&page_fault)，同样未登记）；boot/head.s:88-95（256 个门里第 14 号原本指向 ignore_int，trap_init 才换成真的）；System.map do_no_page=0xa1f2 page_fault=0xa5a4'
    },
    {
      no: 316, phase: 'hello', tag: 'verified', focus: 'disk',
      src: { file: 'mm/memory.c', line: 375, endLine: 387, expect: 'if (!current->executable || tmp >= current->end_data) {' },
      what: '走"有正文、且 tmp(0) < end_data(16384)"这一支：:379 share_page(tmp) 想跟别的任务共享同一页 —— 它 :351 先量 `executable->i_count < 2` 就直接放弃（此刻 hello 的 inode 只被 task[4] 一个人引用），再遍历所有 task 比 executable 与页号，找不到。:381 get_free_page 要一页；:383 注释 remember that 1 block is used for header 之后 :384 `block = 1 + tmp/BLOCK_SIZE` = **1**，:385-386 连着算 4 个块号 `nr[i] = bmap(executable, block+i)`，:387 `bread_page(page, executable->i_dev, nr)` 一次读 4 块到这页里。',
      why: 'tmp=0 ⇒ block=1 —— 这就是"ZMAGIC 的文件块 0 装标题、块 1 起才是正文"在代码里的唯一落点（与帧 305 的 N_TXTOFF 检查互为表里）。四个块号是 bmap 换算的：文件块 1..4 都 <7 ⇒ 走直达区 i_zone[1..4]，实测 = **662, 663, 664, 665**（注意 i_zone[0]=687 那个头块反而排在后面，盘上是碎开的）。bread_page（fs/buffer.c:299-318）并不是"四次 bread"：它先对每个块 getblk(dev,b[i])、没uptodate 才 ll_rw_block(READ) 把 4 个请求**一次性**挂给 IDE，然后逐个 wait_on_buffer + COPYBLK 拷 1024B 到 page+0/1024/2048/3072、再 brelse —— 这正是它注释里"there is some speed to be got by reading them all at the same time"的意思。所以"一页正文" = 4 个 1KB 块 = 8 个扇区，面板 lba = 2+2*662 = 1326 起连读 8 扇区。',
      cite: 'mm/memory.c:375-387、:345-364（share_page 与 :351 那道 i_count<2）；fs/buffer.c:299-318（bread_page：getblk/ll_rw_block/wait_on_buffer/COPYBLK/brelse）；fs/inode.c:72-143（_bmap/bmap：块 0–6 直达 i_zone[]、7–518 走一级间接 i_zone[7]、再往上二级 i_zone[8]，未登记进 sources.js）；include/a.out.h:40,42-45；实测 inode 2 的 i_zone[0..6]=687,662,663,664,665,670,671、i_ind=672（notes §2）；System.map bmap=0xb710 bread_page=0xc696 getblk=0xc253',
      disk: { dev: 0x80, block: 662, lba: 2 + 662 * 2, count: 8, inode: 2, zoneIdx: 1,
              note: 'bread_page 要 4 个块：bmap(hello,1..4) = i_zone[1..4] = zone 662,663,664,665（镜像 0xa5c00 / 0xa6000 / 0xa6400 / 0xa6800），连读 8 扇区 lba 1326–1333，读进本帧 :381 要来的那一页 —— 面板上发出去的页框是 0x409000，空闲池底因此从 0x409000 抬到 0x40A000（台账见文件头第 4 条）' },
      phys: { upsert: [
        { name: 'free-pages', start: 0x40A000, size: 0x1000000 - 0x40A000, color: 'free',
          label: '空闲页框（+ hello 正文页 1 页 0x409000；本阶段累计 4 页）', from: 'memory.c:381 get_free_page' }
      ] }
    },
    {
      no: 317, phase: 'hello', tag: 'verified', focus: 'vmem',
      src: { file: 'mm/memory.c', line: 388, endLine: 394, expect: 'i = tmp + 4096 - current->end_data;' },
      what: ':388-393 把这页里"超出 end_data 的部分"手工清零 —— 对 hello 这一页**清零字节数是 0**：i = tmp(0) + 4096 - end_data(16384) = -12288，`while (i-- > 0)` 一次都不进（旧帧写的"清 3840 字节"来自推定头 a_text=0x100，作废）。:394 put_page(page, address) 把页框挂到线性 0x00000000（+段基址）。挂上之后 iret 回到用户态、重新执行那条取指 —— 这回页表项在位，直接命中。',
      why: '清零这道工序存在的理由是：一页装 4 个文件块，若 end_data 落在页中间，那一格之后是盘上别的字节（或上一任文件的残留），不清就等于把别人的数据当自己的未初始化全局变量用。hello 恰好躲过去了 —— 它的 text 12288 + data 4096 = 16384 是整页倍数（帧 312/313 同一条事实），所以每一页都装满有效字节、没有尾巴。put_page（:197-219）在这一步还兼任"该地址已有映射则 free_page 并返回 0"的守门人，失败就 :396-397 free_page+oom。面板上 hello 的 pages 从此有第一项：l=0（逻辑页号，ui-vmem 按 l<<12 画成 0x0000000）→ pa=0x409000（页框号按面板约定，文件头第 4 条），perm 是 r-x —— R/W 位在 :394 写的是 |7 全开，写保护由 mm 层在别处（copy_page_tables:177 清 bit1、do_wp_page）负责；pte 一律写成 pa|0x67（present|rw|user|accessed），与阶段 9 的 SH_PAGES 同一形式。',
      cite: 'mm/memory.c:388-397,197-219；fs/exec.c:341-343（帧 313 是同一类"补齐零"的手法，方向相反）；实测：hello 的 text+data=16384 页对齐 ⇒ i 为负、清零循环不执行；页框号沿用面板约定（文件头第 4 条）；System.map put_page=0x9b9b get_free_page=0x986b',
      procs: { upsert: [
        { slot: 4, pid: 6, name: '/usr/root/hello', state: 'RUN', fd: 'tty0 ×3',
          vm: { text: { start: 0, size: 12288 }, data: { start: 12288, size: 4096 },
                bss: { start: 16384, size: 0 }, heap: { start: 16384, size: 0 },
                stack: { top: 0x04000000, size: 4096 } },
          pages: [{ l: 0, pte: 0x00409067, pa: 0x409000, perm: 'r-x' },
                  { l: 0x3FFF, pte: 0x00408067, pa: 0x408000, perm: 'rw-' }] }
      ] }
    },

    /* ---------- 318–319：write(1,...) 一路走到显存 ---------- */
    {
      no: 318, phase: 'hello', tag: 'inferred', focus: 'mem',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 291, expect: 'int tty_write(unsigned channel, char * buf, int nr)' },
      what: 'hello 正文里的第一次系统调用是 `write(1, buf, 14)`：EAX=4(__NR_write)、EBX=1、ECX=待写缓冲、EDX=**14**（实测字面量 `Hello, world!\n` 正好 14 字节：13 个可见字符 + LF，NUL 不算）。sys_write → S_ISCHR ⇒ rw_char(WRITE,...) → tty_write(1, buf, 14)。:297-303 是门面与"写队列没满"的循环，:304 get_fs_byte 一个字节一个字节从用户空间取字符。',
      why: 'ECX 不在正文里 —— 这一点旧帧是错的（它写 ECX=0xC0 并说"消息地址就在那页正文里"）。实测调用链：main(vaddr 0x28) `68 18 00 00 00` pushl $0x18（那个字面量）→ `_f_printf`@0x40 `68 08 30 00 00` pushl $0x3008（printf 固定要写的那个 FILE/_iob 项，_iob 表实测就在数据段首 vaddr 0x3000 起）→ call `_vfprintf`@0x20C（栈帧 `sub $0xb4,%esp`）→ libc 的 write 包装（vaddr 0x1D90 起，`cmpl $4,0x38d0`/`cmpl $0xb,0x38d0` 是 EINTR/EAGAIN 重试，errno 全局量在 0x38d0）→ 0x1DC6 处 `pushl %edi; pushl %esi; pushl 8(%esp); call 0x2F3C`，四个 `cd 80` 桩里的写桩（其余三个是 _exit@0xE20、_close@0x2F1C、_ioctl@0x2F8C，各有一个 libc 调用者，打印这一步只走写桩）。所以字符串是先经 stdio 缓冲再交给内核的：实测数据段 0x3018 处存着缓冲指针 **0x34C0**、0x301C 处存着长度 **1024**，面板按 0x34C0 画；至于此刻缓冲里已经填到第几格，静态推不出。OPOST|ONLCR 是控制台 tty 出厂就带的输出后处理位（tty_io.c:54 那行注释 "change outgoing NL to CRNL"），于是 :305-317 生效：遇到 LF(10) 且 O_NLCR 时先 PUTCH(13) 再 continue —— 一个 LF 被改写成 CR+LF 两个字符，cr_flag（:293 那个 static）保证同一行不重复补。所以"14 个字节写进去"会变成"15 个字节进 write_q"。write_q 是 1024 字节的环形队列（tty.h:14 TTY_BUF_SIZE=1024），一次 15 个字符填不满，:303 的 while 一圈跑完 nr 归 0，:322 才调 tty->write(tty)。',
      cite: 'kernel/chr_drv/tty_io.c:291-327,54,61；fs/read_write.c:70-85 与 fs/char_dev.c:16-23（两文件未登记进 sources.js，行号写在此处）；include/unistd.h:63（__NR_write=4）；include/linux/tty.h:14；System.map tty_write=0x15857 rw_char=0xd94d sys_write=0xb097（对照 tty_read=0x155be con_write=0x15a88）；实测：hello 正文/桩字节与调用点 0x1DC6-0x1DCF、_write@0x2F3C、数据段 0x3018/0x301C（notes §2、§6）；推定：ECX 的精确一格与陷入时的内核 ESP（本帧只按面板既有约定写 CS=0x08/SS=0x10，ESP 沿用上帧的用户栈值）',
      disk: 'clear',
      regs: { EAX: 0x00000004, EBX: 0x00000001, ECX: 0x000034C0, EDX: 0x0000000E, CS: 0x00000008, SS: 0x00000010,
              EIP: 0x00015857 }
    },
    {
      no: 319, phase: 'hello', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/console.c', line: 452, endLine: 466, expect: 'GETCH(tty->write_q,c);' },
      what: '终点：tty->write 就是 tty_io.c:61 那张表里写死的 con_write。:450 CHARS(write_q) 数出待处理字符数（15），:451-452 逐个 GETCH 出来，:453 的 switch 停在 case 0：:455 可打印 ⇒ :456-460 先看 x 是否越行（越了就 lf()）⇒ :461-464 那条内联汇编把 (c, attr=0x07) 一个 16 位写进 pos ⇒ :465-466 pos+=2、x++。13 个可见字符 + 一个 CR + 一个 LF 全写完，屏幕 **L9（第 10 行）** 出现实测原文 `Hello, world!`（带感叹号），随后 LF 让光标落到 L10 行首。',
      why: '全链路到这一帧闭合。`movw %ax,%1` 的两个字节就是 VGA 文本模式的一格字符单元：低字节 ASCII、高字节属性 0x07（黑底灰字，console.c:77 的 `static unsigned char attr=0x07`）；pos 是"当前光标"的显存指针，初值由 con_init 按 0xB8000+origin+x*2 算好，之后每写一格自增 2 —— 也就是说屏幕从来不是"被刷出来的"，而是 CPU 一次 16 位普通写内存。CR(13) 走 :471-472 的 cr()（x=0、pos 回到行首），LF(10) 走 :469-470 的 lf()（y++、必要时 scrup() 滚屏）—— 实跑屏幕 L9 之后光标在 L10，与提示符换行后等待下一条命令一致（实跑原文：`[/usr/root]# hello` 之后另起一行输出 `Hello, world!`）。此后 main 返回，crt0 在 vaddr 0x0E 处 `6a 00 e8 db 0d 00 00` = `pushl $0; call 0xF2`（libc 的 exit），最终走实测的 `_exit` 桩 @vaddr 0xE20 = `53 b8 01 00 00 00 8b 5c 24 08 cd 80 5b c3`（`mov $1,%eax` ⇒ __NR_exit=1）；紧跟其后的 0x15 `eb f9` 跳回 0x10 是"exit 绝不返回"的兜底循环。回收路径（do_exit→tell_father→init 的 wait 返回→shell 再 fork）在帧 320 之后的扩展段里。',
      cite: 'kernel/chr_drv/console.c:445-472,64-77（static attr）,107-130（scrup）,204-232（lf/cr）,617-640（con_init）；kernel/chr_drv/tty_io.c:51-64（tty_table[0].write = con_write）；include/linux/tty.h:24-30（GETCH/CHARS）；实测：屏幕原文（notes/2026-09-20-qemu-boot-log.md §3、§5）、显存 0xB8000 + (row*80+col)*2（facts.js mem.VIDEO_MEM=0xb8000）、hello 正文 `_exit` 桩 @0xE20（notes §2）；System.map con_write=0x15a88 do_exit=0x90fe',
      vga: { put: 'Hello, world!\r\n' }
    }
  );
})();
