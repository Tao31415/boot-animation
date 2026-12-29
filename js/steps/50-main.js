// 阶段 6：main() —— 从 head.s 那句 ret 掉进 C 世界，算出 16MB 的分界，
// 依次建页框引用计数表、异常门、设备表、控制台、时钟、调度器骨架、缓冲区池，
// 最后 sti() 开中断。步号 146–187 共 42 帧，phase 一律 'main'，只有 146 是锚点全量帧。
//
// 行号全部按 js/data/sources.js 里登记的副本实测对齐（init/main.c 209 行、mm/memory.c 431 行、
// fs/buffer.c 384 行、kernel/sched.c 412 行、kernel/chr_drv/console.c 710 行、
// kernel/chr_drv/tty_io.c 350 行），并尽量写 src.expect 让 V2 逐字比对。
//
// 七条相对任务书/骨架的更正（都以本树源码为准，逐条落在对应帧的 why 里）：
//   1) init/main.c 的行号在 104–122 这一段与任务书差 1–6 行：memory_end 的算式在 :112 不是 :110，
//      ROOT_DEV/drive_info 在 :110–111 不是 :105–106，三档 buffer_memory_end 在 :116–121。
//      本文件一律按 sources.js 的行号登记。
//   2) kernel/traps.c 与 kernel/blk_drv/hd.c 没有登记进 sources.js（V2 会报"文件未登记"），
//      所以 trap_init/hd_init 的 src 挂在调用点 init/main.c:127/134，真实实现行号写在正文与 cite 里。
//   3) chr_dev_init() 是个空函数（kernel/chr_drv/tty_io.c:348-350）；con_init() 是 tty_init() 的
//      第二件事（:107-108），不是 chr_dev_init() 的第一件事。
//   4) 0.11 的 mm/memory.c 里根本没有 free_area[]：mem_init 只做 HIGH_MEMORY 赋值 + mem_map 两趟
//      填值（:404-411）。"end 以上标 0xffff"也不成立，"已用"的标记是 USED=100（:47）。
//   5) "Partition table ok." 出自 sys_setup()（kernel/blk_drv/hd.c:71 起，printk 在 :154-155），
//      不是 hd_init()（hd.c:343-348 只有 4 行、一个字节都不打印）；sys_setup 要等 init() 的
//      setup() 系统调用才跑。⇒ 帧 185 旧版那条 `put:'Partition table ok.\r\n'` 已删除：
//      那行字幕由阶段 8 帧 229 上屏（实测屏幕 L2），本阶段 42 帧里除了帧 62 的 msg1 之后谁都不动屏。
//   6) phases.js 的 KERNEL_MEM 已按 System.map 重画：mem_map 是 3840 项 × 1 字节、真实落点
//      0x1F660（mm/memory.c:44-46,57 + System.map mem_map=0x1f660→inode_table=0x20560 差 0xF00），
//      旧值 12288 是把 bootsect.s:6 的 SYSSIZE=0x3000（单位"节"）当成页数。内核那两格也拆成
//      kernel-text(0–0x1B000)/kernel-data(0x1B000–0x1EAA1=_edata)/kernel-bss(0x1EAA1–0x22F50=_end)。
//   7) NR_BUFFERS 一个数字都不写：它是 buffer_init 循环里 ++ 出来的，要 sizeof(struct buffer_head)
//      才数得准（fs/buffer.c:374），本文件只给可核实的地址跨度。
//
// 【EIP 的口径，与阶段 7 帧 188–227 一致】凡本帧的看点是"进了某个函数"，EIP 就记 System.map
// 里那个函数的地址（call 的目标，不是 main 里的调用点）；函数体内的帧继承它；查不到符号的
// （static 函数如 main.c:76 的 time_init、宏内代码、局部标号）一律退回调用点并在 why 里说明。
// 地址一律实测：trap_init=0x7c53 blk_dev_init=0x12079 chr_dev_init=0x15a38 tty_init=0x15157
// con_init=0x171f7 sched_init=0x761d buffer_init=0xc89f hd_init=0x14ce1 floppy_init=0x13dc5
// mem_init=0xa4cc main=0x66c8 sys_setup=0x13dfc。

(function () {
  'use strict';
  var S = window.L011.STEPS;
  var F = window.L011_FACTS;
  var KM = window.L011.KERNEL_MEM;

  S.push(
    // ---------- 146：锚点（全量） ----------
    {
      action: "进入 init/main.c，开始内核初始化。",
      no: 146, phase: 'main', anchor: true, mode: 'prot+pg', memWindow: 'low', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 104, expect: 'void main(void)' },
      what: 'setup_paging 末尾那句 ret 弹出栈顶的 $main —— EIP=0x000066C8，第一次执行 C 代码，全程没有一条 call main。中断此刻仍是关着的。屏幕还是 bootsect 那一句：L0 = "Loading system ..."、L1 空行、光标停在 (2,0)（msg1 自带两个 CR LF，见帧 62），本阶段 42 帧一个字都不上屏 —— 内核自己的 printk 要等 con_init（帧 168–170）之后才有地方写，而真正落到屏上的第一批字幕（Partition table ok. / free blocks / free inodes / buffers / Free mem）全部出自阶段 8 的帧 229–238。',
      why: 'head.s:138-143 在 jmp setup_paging 之前压了 5 个值（3 个占位参数 + 返回地址 L6 + main），所以 ret 等于"调用 main"；栈上留下的 L6=0x5412 就是 main 万一返回时的落点（那是一个 jmp L6 死循环）。ESP=0x21E70 是 user_stack 顶 0x21E80 减掉那 5 次 pushl 里没有弹走的 4 字节（$L6 + 3 个参数 = 16B）再算上 ret 弹走 4B 之后的位置，即 0x21E80-0x10。CR0 取 0x80000003 而不是骨架里写的 0x80000001：帧 144 落下 PG 位时用的就是 setup.s/head.s 那份 PE|MP|PG；这台机器若无 x87，head.s:61-63 那一支会把它换成 0x80000005（PE|EM|PG）。EFLAGS 只保证 bit1 恒 1、IF=0（setup.s 的 cli 之后没人开过），其余位不作假。',
      cite: 'boot/head.s:137-143,220；init/main.c:104；System.map main=0x66c8, L6=0x5412, user_stack=0x20e80；facts.js symbols.main',
      regs: { CS: 0x00000008, EIP: 0x000066C8, DS: 0x00000010, ES: 0x00000010, FS: 0x00000010, GS: 0x00000010,
              SS: 0x00000010, ESP: 0x00021E70, EFLAGS: 0x00000002, CR0: 0x80000003, CR3: 0x00000000 },
      phys: { upsert: [
        { name: 'system@0x00000', start: 0x00000, size: 125601, color: 'sys', label: 'system（head.s 起，覆盖 IVT/BIOS 数据区）', from: 'setup do_move' },
        { name: 'pg_dir', start: 0x00000, size: 4096, color: 'set', label: '页目录 pg_dir：[0..3]=0x1007/0x2007/0x3007/0x4007', from: 'setup_paging :205-208' },
        { name: 'pg0-pg3', start: 0x1000, size: 16384, color: 'set', label: '4 张页表：0–16MB 恒等映射已填完', from: 'setup_paging :212-214' },
        { name: 'boot-param', start: 0x90000, size: 512, color: 'set', label: 'boot 参数块（ROOT_DEV / EXT_MEM_K / drive_info…）', from: 'setup BIOS 探参' },
        { name: 'setup@0x90200', start: 0x90200, size: 2048, color: 'set', label: 'setup（已执行完，原地留数据）', from: 'Image 0x200–0x9FF' }
      ] },
      procs: { upsert: [] },
      disk: 'clear',
      vga: { lines: ['Loading system ...', '', ''] }
    },

    // ---------- 147–150：main() 入口，先把 BIOS 留下的两份参数搬进自己家 ----------
    {
      action: "从引导参数读取根设备号。",
      no: 147, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 110, expect: 'ROOT_DEV = ORIG_ROOT_DEV;' },
      what: 'ROOT_DEV = ORIG_ROOT_DEV：从 0x901FC 读出那个 u16，写进 fs/super.c 的全局 ROOT_DEV。本仓库这颗镜像实际加载到的是 0x0301 —— 高字节 0x03 = 第一块 IDE 盘，低字节 1 = 该盘第 1 个分区，也就是 /dev/hda1（bootsect.s:42 的注释原文就是 "0x301 - first partition on first drive etc"）。源码 bootsect.s:43 的字面量是 0x306（第 6 个分区），但 Image 偏移 0x1FC 与 hdc 里 /Image 的同一偏移实测都是 `01 03`，说明这颗镜像是改过常量重编的；动画一律显示实际加载到的 0x0301（帧 63/70/72/81/186 同一口径）。',
      why: 'main.c:60 的 ORIG_ROOT_DEV 是一个"裸地址宏"：`#define ORIG_ROOT_DEV (*(unsigned short *)0x901FC)`。0x901FC 不是随便挑的：bootsect.s 用 `.org 508 / root_dev: .word ROOT_DEV` 把这个字放在自己镜像的倒数第 4 字节，bootsect 被搬到 0x90000 之后它正好落在 0x901FC（再往后 0x901FE 就是 0xAA55 签名）。此后 mount_root() 只认 ROOT_DEV 这个全局。',
      cite: 'init/main.c:60,110；boot/bootsect.s:41-43（ROOT_DEV 的注释与字面量）、:249-251（.org 508 / root_dev: .word ROOT_DEV）、:117-118,133（mov ax,root_dev / 原样写回）；实测 Image 与 hdc 内 /Image 的 0x1FC 都是 01 03 = 0x0301'
    },
    {
      action: "保存 BIOS 提供的硬盘参数。",
      no: 148, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 111, expect: 'drive_info = DRIVE_INFO;' },
      what: 'drive_info = DRIVE_INFO：整块 32 字节赋值（struct drive_info{char dummy[32];}），源地址 0x90080。里面是两个盘各 16B 的 BIOS 磁盘参数表：[0x80]=hd0、[0x90]=hd1。',
      why: '这 32B 是 setup.s 用 `lds si,[4*0x41]` / `[4*0x46]` 从实模式 IVT 里把 BIOS 的硬盘参数向量指着的表 rep movsb 抄来的（hd1 探不到时用 rep stosb 清零）。C 侧故意定义成 dummy[32] —— main() 根本不读内容，只是搬个家，真正按字段解释它的是 sys_setup()（见帧 184）。',
      cite: 'init/main.c:59,102,111；boot/setup.s:73-95（Get hd0/hd1 data、no_disk1 清零）'
    },
    {
      action: "检查引导参数区的用途。",
      no: 149, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 58, endLine: 60, expect: '#define EXT_MEM_K (*(unsigned short *)0x90002)' },
      what: '0x90000 那块"安全地方"的完整偏移表：[0]=光标列 ORIG_X、[1]=光标行 ORIG_Y、[2]=EXT_MEM_K、[4]=bx（bh=显示页号）、[6]=ax（al=视频模式、ah=窗口宽度）、[8]/[10]/[12]=EGA/VGA 配置、[0x80..0x8F]=hd0 参数、[0x90..0x9F]=hd1 参数、[0x1FC]=ROOT_DEV。',
      why: 'main.c 只用三个宏戳其中的 [2]/[0x80]/[0x1FC]，其余字段是被 console.c 和 hd.c 戳的：console.c:39 的 ORIG_X 就是这里的 [0]，所以 setup 那句 `mov [0],dx` 与 con_init 的 gotoxy(ORIG_X,ORIG_Y) 是同一对字节（dx 里 dl=列、dh=行，小端存放）。这就是"0x90000 参数块"的 ABI：偏移即字段，没有任何魔数头。',
      cite: 'boot/setup.s:36-62（mov [0],dx :41 / mov [2],ax :46 / mov [4],bx :52 / mov [6],ax :53 / mov [8],[10],[12] :60-62）；init/main.c:58-60；kernel/chr_drv/console.c:39'
    },
    {
      action: "在缓冲区复用低端内存前保留必要参数。",
      no: 150, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 102, expect: 'struct drive_info { char dummy[32]; } drive_info;' },
      what: '为什么一进门就先拷这两份：0x90000–0x901FF 这块 512B（连同 0x90200 的 setup）活不到最后 —— buffer_init 会把 0x22F50 一直到 4MB 整段铺成缓冲区池，0x90000 正落在池子里（帧 182 就把它 drop 掉了）。',
      why: 'setup.s 自己的注释把这件事说得很直白："putting them into ... 0x90000-0x901FF, ie where the boot-block used to be. It is then up to the protected mode system to read them from there before the area is overwritten for buffer-blocks."。main() 头两行就是那个 "before"。另外此时还没有分页级的用户态映射，能直接按物理地址读写正是因为 0–16MB 恒等映射（帧 143）。',
      cite: 'boot/setup.s:9-14（那段注释）；init/main.c:102,110-111；fs/buffer.c:351-376'
    },

    // ---------- 151–156：内存分界，一条条算出来 ----------
    {
      action: "由扩展内存计算物理内存末端。",
      no: 151, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 112, expect: 'memory_end = (1<<20) + (EXT_MEM_K<<10);' },
      what: 'memory_end = (1<<20) + (EXT_MEM_K<<10) = 1048576 + 15360×1024 = 1048576 + 15728640 = 16777216 = 0x1000000。三个 static long（memory_end / buffer_memory_end / main_memory_start）此刻都是 0，就在这一帧开始被填。',
      why: '必须加回低端 1MB：EXT_MEM_K 报的是"1MB 以上还有多少 KB"，不是总容量。所以 16MB 的机器报 15360 而不是 16384 —— 这也是"为什么 1MB 这道坎到处冒出来"的根因（低端 1MB 被 IVT/BIOS 数据区/显存/ROM 影子和内核自己占着，页框分配器压根不管它：LOW_MEM=0x100000）。',
      cite: 'init/main.c:98-100,112；facts.js mem.EXT_MEM_K=15360 / mem.MEMORY_END=16777216'
    },
    {
      action: "核对扩展内存读数的单位。",
      no: 152, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 58, expect: '#define EXT_MEM_K (*(unsigned short *)0x90002)' },
      what: '15360 这个数的来历：setup.s 执行 `mov ah,#0x88 / int 0x15 / mov [2],ax`，BIOS 把"扩展内存 KB 数"写在 ax 里，再原封不动存到 0x90002。本实验 QEMU -m 16 与 Bochs megs:16 给出同一个 15360。',
      why: 'AH=88h 是"只报 1MB–64MB 这一段"的老接口，天生不含低端 1MB，且最多报到 64MB-1MB。也就是说 memory_end 那个 +1MB 不是在补 BIOS 的漏，而是在补这个接口本身的定义。若 BIOS 报 0（老机器没扩展内存），memory_end 就成了 1MB，:116-121 会走最后一档 buffer_memory_end=1MB，而 :126 的 mem_init(1MB,1MB) 一个页框也不标 —— 这套代码从没有为"恰好 1MB"准备好。',
      cite: 'boot/setup.s:42-46（mov ah,#0x88 :44 / int 0x15 :45 / mov [2],ax :46）；facts.js mem.EXT_MEM_K=15360 / mem.MEM_MB=16；init/main.c:58,112-121'
    },
    {
      no: 153, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 113, expect: 'memory_end &= 0xfffff000;' },
      what: '页对齐：把低 12 位清零。0x1000000 & 0xfffff000 = 0x1000000 —— 本机算完还是 16MB，一位没动。',
      why: '掩码 0xfffff000 就是"减掉不足一页的尾巴"，因为页框分配器以 4KB 为单位（MAP_NR 是 >>12）。:112 刚把 KB 换算成字节，:113 立刻削掉不足一页的尾巴：万一 BIOS 报的 KB 数换算出来不是整页（例如 15361KB → 0x1000400），就先削成 0x1000000。反直觉之处：这里对齐的是"内存上界"，而 mem_map[] 的下界 LOW_MEM=0x100000 是编译期常量，不需要对齐。',
      cite: 'init/main.c:113；mm/memory.c:43-46（LOW_MEM/MAP_NR）'
    },
    {
      action: "把可使用的内存限制在 16 MB 内。",
      no: 154, phase: 'main', tag: 'verified', focus: 'mem', memWindow: 'all',
      src: { file: 'init/main.c', line: 114, endLine: 115, expect: 'if (memory_end > 16*1024*1024)' },
      what: '16MB 硬上限：memory_end 超过 16MB 就一律压成 16MB。本机 0x1000000 正好等于上限，条件不成立，一次截断都没发生。内存视窗口从这一帧起切到 0–16MB（粘住，后面不再回 1MB）。',
      why: '这个 16 不是"当年的机器只有 16MB"，而是分页写死的：head.s 只用 4 张页表（pg0..pg3）覆盖 0–16MB，源码注释原话 "I put the kernel page tables right after the page directory, using 4 of them to span 16 Mb of physical memory. People with more than 16MB will have to expand this."（帧 138–143 就是填这 4096 项）。所以 :114 是在替 head.s 兜底 —— 内存多出来也别让 mm 看到，否则 get_free_page 会发翻译不了的页。同理 17MB 的机器：1MB+16384KB=0x1100000 → :113 掩码后仍是 0x1100000 → :115 压回 0x1000000，白给你 1MB。',
      cite: 'init/main.c:114-115；boot/head.s:143-160（pg0..pg3 的 .org 与注释）、:180-186（"16Mb - 4096 + 7"）；facts.js mem.MEM_WINDOW_ALL=16777216'
    },
    {
      action: "按内存容量选择缓冲区上界，本例为 4 MB。",
      no: 155, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 116, endLine: 121, expect: 'if (memory_end > 12*1024*1024)' },
      what: '三档缓冲区大小：>12MB → buffer_memory_end=4MB；否则 >6MB → 2MB；否则 1MB。本机 16MB>12MB，走第一档：buffer_memory_end=4*1024*1024=0x400000。',
      why: '反直觉的是这个 4MB 是"缓冲区池的末地址"，不是长度：池子从 0x400000 往下长，一直长到内核尾部 0x22F50（帧 177）。所以"缓冲区占多少"取决于内核有多大，16MB 机器上这块是 4MB-0x22F50≈3.9MB 的地址跨度。三档门限 6MB/12MB 没有任何注释解释，就是 Linus 给自己那台机器划的经验值。',
      cite: 'init/main.c:99,116-121；facts.js mem.BUFFER_MEMORY_END=4194304；fs/buffer.c:33,353-360'
    },
    {
      action: "确定主内存起点。",
      no: 156, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 122, endLine: 125, expect: 'main_memory_start = buffer_memory_end;' },
      what: 'main_memory_start = buffer_memory_end = 0x400000。于是三条分界线定案：内核 + 缓冲区池 [0, 4MB)，页框分配区 [4MB, 16MB) = 12MB = 3072 个页框。',
      why: '"缓冲区上界"直接当"主存下界"用，两个名字共用一个数 —— 这就是 0.11 内存布局只有一条缝的原因。紧接着的 :123-125 是 `#ifdef RAMDISK main_memory_start += rd_init(...)`，本树顶层 Makefile 第 5 行写的是 `RAMDISK =  #-DRAMDISK=512`（被注释掉），所以这一整段被编译掉，main_memory_start 保持 4MB。若有 RAMDISK，页框区下界会被再抬高，因为 ramdisk 要占物理内存。',
      cite: 'init/main.c:100,122-125；linux-0.11/Makefile:5,13；facts.js mem.MAIN_MEMORY_START=4194304'
    },

    // ---------- 157–163：mem_init(4MB, 16MB) ----------
    {
      action: "调用 mem_init，建立空闲页框信息。",
      no: 157, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 126, endLine: 126, expect: 'mem_init(main_memory_start,memory_end);' },
      what: 'call mem_init(0x00400000, 0x01000000)：两个参数按 i386 约定摆在栈上（返回地址之上，函数体内是 8(%ebp)/12(%ebp)），EIP=0x0000A4CC。',
      why: '这是全阶段唯一一次"跨模块"调用被逐帧展开：mm/memory.c 与 init/main.c 是同一张 System.map、同一个线性地址空间里的两段代码，所谓"内核/mm 的边界"在这里只是目录边界。mm 的全部状态就是一张 static unsigned char mem_map[]，没有别的元数据。',
      cite: 'init/main.c:126；mm/memory.c:400；System.map mem_init=0xa4cc',
      regs: { EIP: 0x0000A4CC }
    },
    {
      action: "记录可用内存上界 HIGH_MEMORY。",
      no: 158, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 404, expect: 'HIGH_MEMORY = end_mem;' },
      what: 'HIGH_MEMORY = 0x1000000。它是 static long（:52），初值 0 —— 也就是 free_page()/get_free_page() 在看它的时候必须先被赋值，mem_init 是全内核唯一写它的地方。',
      why: '反直觉：HIGH_MEMORY 不参与 mem_map 的定容（那是编译期常量 PAGING_MEMORY=15MB），它只是一道运行时的界：free_page(:92) 用 `if (addr >= HIGH_MEMORY) return;` 拒绝回收越界地址，swap 相关路径同样拿它当上界。所以"16MB 的机器"这件事在 mm 里被记了两遍 —— 一遍是宏，一遍是变量。',
      cite: 'mm/memory.c:52,404,91-92'
    },
    {
      action: "查看 mem_map 中每个页框的引用计数。",
      no: 159, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 57, expect: 'static unsigned char mem_map [ PAGING_PAGES ] = {0,};' },
      what: 'mem_map[] 是什么：一项 1 字节的页框引用计数数组，项数 PAGING_PAGES = PAGING_MEMORY>>12 = 15MB>>12 = 3840，用 MAP_NR(addr)=((addr)-LOW_MEM)>>12 取下标，所以它覆盖的物理区间正好是 [1MB, 16MB)。它自己的落点也钉得住：System.map 里 mem_map = 0x1F660，下一个 .bss 符号 inode_table = 0x20560，差 0xF00 = 3840 —— 与项数逐字节吻合，这一格就是面板上 mem-map 的真实位置。',
      why: '这一帧把两件以前写错的事一次改平：(1) 项数是 3840 不是 12288 —— 旧底图的 12288=0x3000 是把 bootsect.s:6 的 SYSSIZE=0x3000（单位是 16 字节的"节"，0x3000 节 = 0x30000 字节 = 192KB）当成了页数，而 PAGING_PAGES 只由 PAGING_MEMORY=15MB 决定（mm/memory.c:44-45）。(2) 它是 static 数组，真的就躺在内核 .bss 里（System.map: 0001f660 b mem_map；__bss_start=_edata=0x1eaa1、_end=0x22f50，0x1F660 正落在中间），不再需要"示意画在 0x400000"的遮羞布 —— phases.js 的 mem-map 已按 0x1F660+3840 重画，代价是它与 kernel-bss 那一格必然同址重叠（这是真实的"同址二次利用"，要在 verify.js 的 OVERLAP_OK 里补 kernel-bss × mem-map 这一对）。别把两件事弄混："[1MB,16MB)" 是 mem_map **管**的地址区间（MAP_NR 的定义域），"0x1F660" 是它**躺**的地方，两者差着 1MB 多。',
      cite: 'mm/memory.c:43-46,52,57；System.map mem_map=0x1f660、inode_table=0x20560、__bss_start=_edata=0x1eaa1、_end=0x22f50（0x20560-0x1f660=0xF00=3840）；boot/bootsect.s:6（SYSSIZE = 0x3000，单位是"节"）、:38-39（SYSSEG/ENDSEG）；phases.js KERNEL_MEM 的 mem-map / kernel-bss 两格',
      phys: { upsert: [
        { name: 'mem-map', start: 0x1F660, size: 3840, color: 'sys', label: 'mem_map[] @0x1F660：3840 项 × 1B 页框引用计数（就在内核 .bss 里，与 kernel-bss 同址）', from: 'mem_init(4MB,16MB)' }
      ] }
    },
    {
      no: 160, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 405, endLine: 406, expect: 'for (i=0 ; i<PAGING_PAGES ; i++)' },
      what: '第一趟循环：3840 项全部先写 USED=100，即"先假定每一页都被占用"。注意标的是 0..3839 全体，包括 1MB–4MB 这一段。',
      why: '"已用"的标记是 100 而不是任务书里的 0xffff：mm/memory.c:47 就一行 `#define USED 100`。选 100 是因为引用计数只有 1 字节，get_free_page 只找 0，free_page 只做 --；"100"是一个永远减不到 0 的哨兵值（等价于无穷大），不是计数。0xffff 那套属于后来的内核/free_area 变体，本树不存在。',
      cite: 'mm/memory.c:47,405-406'
    },
    {
      action: "把主内存起点换算成页框数组下标。",
      no: 161, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 407, expect: 'i = MAP_NR(start_mem);' },
      what: 'i = MAP_NR(0x00400000) = (0x400000-0x100000)>>12 = 0x300000>>12 = 768。也就是"从 mem_map 的第 768 项开始才算空闲"。',
      why: '这一步把"4MB 以下不做页框分配"这条纪律变成了下标：0..767 这 768 项（对应 [1MB,4MB) 的 768 个页框）就此永久停在 USED=100。原因很实在 —— 那 3MB 里躺着缓冲区池（帧 177–182），缓冲区是 1KB 粒度、由 free_list 管的，绝不能被 get_free_page 以 4KB 粒度再发一次，否则一页会被两人同时拿去写。',
      cite: 'mm/memory.c:43-46,407；init/main.c:120-122,133'
    },
    {
      action: "计算可分配的页框数量。",
      no: 162, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 408, endLine: 409, expect: 'end_mem -= start_mem;' },
      what: 'end_mem -= start_mem → 0x1000000-0x400000 = 0xC00000（12582912B = 12MB）；end_mem >>= 12 → 3072。这个数就是"待清成 0 的项数"，也正好是页框个数。',
      why: '反直觉：局部变量 end_mem 在这里被就地毁掉，函数此后再也不知道上界是多少 —— 上界只存进了 HIGH_MEMORY（帧 158）。而 >>12 而不是 /4096 的写法说明作者默认 end_mem 非负（补码下 >> 对负数是向下取整，会得到完全不同的数）。顺带一个巧合：12582912 正是 main() 之后 init() 打印 "Free mem: %d bytes" 时 memory_end-main_memory_start 的值（main.c:175）。',
      cite: 'mm/memory.c:408-409；init/main.c:175'
    },
    {
      action: "将 3072 个可用页框的引用计数置零。",
      no: 163, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'mm/memory.c', line: 410, endLine: 411, expect: 'while (end_mem-->0)' },
      what: '第二趟循环跑 3072 次：mem_map[768..3839] = 0，共 3072 个空闲页框 = 12MB。mem_init 到此结束（整个函数就 :400-412 十三行），返回 main()。面板上 free-pages 那一格从此刻起覆盖 0x400000–0x1000000 整段。',
      why: '任务书里"free_area[] 空链表初始化"这一条在本树不存在：mm/memory.c 全文没有 free_area 这个符号（0.12 之后才有伙伴式链表）。0.11 的空页查找是暴力扫表 —— get_free_page() 用 `std; repne; scasb`，从 mem_map+PAGING_PAGES-1 往低地址扫第一个 0（:63-83），找到后 sall $12 换回物理地址、rep stosl 把这 4KB 清零再返回。所以"页框分配器"的全部数据结构就是一张 3840 字节的计数表，没有链表也没有空闲区。画法上要说清楚：真实方向是**从内存高端往下发**（16MB 那一头先被占），本面板反着画成"池底从 0x400000 往上抬"，只是为了让"扣了一页"在图上看得见；两种画法扣的页数、页大小都一样，只有页号不同，所以凡落到具体页号处都标 inferred。',
      cite: 'mm/memory.c:400-412,63-83（get_free_page 的汇编：std/repne scasb 从高往低扫）；phases.js KERNEL_MEM 的 free-pages（0x400000+12MB）',
      phys: { upsert: [
        { name: 'free-pages', start: 0x400000, size: 0x1000000 - 0x400000, color: 'free', label: '页框池 0x400000–0x1000000：mem_map[768..3839]=0，3072 页 = 12MB（示意：真实 get_free_page 从高端往下扫）', from: 'mem_init(4MB,16MB)' }
      ] },
      regs: { EIP: 0x000066C8 }
    },

    // ---------- 164–167：异常门 + 三类设备表 ----------
    {
      action: "安装异常处理入口，包括缺页处理程序。",
      no: 164, phase: 'main', tag: 'inferred', focus: 'mem',
      src: { file: 'init/main.c', line: 127, expect: 'trap_init();' },
      what: 'trap_init()：把 head.s 留下的 256 个"指向 ignore_int 的门"中真正会被用到的那几个（0 号除零、2 NMI、3 断点、4 溢出、5 越界、13 一般保护、16 协处理器…）换成自己的处理入口，并把它们装成陷阱门。',
      why: '标 inferred 的依据：kernel/traps.c 没有登记进 js/data/sources.js，本帧的函数体无法做逐行核对，只能描述"调用点 + 阶段 5 已展开的 setup_idt 现状"这一层可核实的事实 —— head.s:80-95 的 setup_idt（System.map: setup_idt=0x71）确实把 256 项全填成了 0x0008:ignore_int 的 32 位中断门（阶段 5 帧 122–127），而 :127 之后 IDT 的内容就与那一份不同了。异常号在 setup.s:145-178 里已被 8259 重映射到 0x20–0x2F（主片 :158-159、从片 :161-162），所以 trap_init 只管 CPU 异常，不管 IRQ。',
      cite: 'init/main.c:127；boot/head.s:80-95（setup_idt 本体）、86-95（rp_sidt 填 256 项）；boot/setup.s:145-178（8259 重编程）；System.map setup_idt=0x71 ignore_int=0x5428 trap_init=0x7c53；kernel/traps.c（未登记进 sources.js）',
      regs: { EIP: 0x00007C53 }
    },
    {
      no: 165, phase: 'main', tag: 'inferred', focus: 'mem',
      src: { file: 'init/main.c', line: 128, expect: 'blk_dev_init();' },
      what: "blk_dev_init() 初始化请求数组，将每个请求的 dev 设为 -1，next 置空。",
      why: "dev=-1 表示请求槽可用。后续 hd_init 和 floppy_init 分别登记各自的设备处理函数。",
      cite: "init/main.c:128，kernel/blk_drv/ll_rw_blk.c:157–165（历史源码核查记录）",
      regs: { EIP: 0x00012079 }
    },
    {
      action: "查看字符设备初始化入口。",
      no: 166, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 348, endLine: 350, expect: 'void chr_dev_init(void)' },
      what: 'chr_dev_init() —— 整个函数体是空的：:348 `void chr_dev_init(void)`、:349 `{`、:350 `}`。它什么也不做，只是给 :129 留了一个调用点。',
      why: '这是对任务书"chr_dev_init() 第一件事是 con_init()"的更正：字符设备的真正初始化全在下一帧的 tty_init() 里。chr_dev_init 之所以空着，是因为 tty 的三线表 tty_table[3] 在编译期就由静态初始化填好了（tty_io.c:55-103，含 write 函数指针 con_write/rs_write），运行期无事可做；tty 行规程需要的 ld_disc 初始化则全在 tty_table 的初值里。这个空函数其实是留给"将来要扫串口/并口"的钩子。',
      cite: 'kernel/chr_drv/tty_io.c:55-103,348-350；init/main.c:129；System.map chr_dev_init=0x15a38 tty_init=0x15157 con_init=0x171f7',
      regs: { EIP: 0x00015A38 }
    },
    {
      action: "tty_init 初始化串口和控制台。",
      no: 167, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/chr_drv/tty_io.c', line: 105, endLine: 109, expect: 'void tty_init(void)' },
      what: 'tty_init() 两行：先 rs_init()（:107，配串口 16550、装中断门，本实验没有串口终端接进来，等于走完寄存器写入就回来），再 con_init()（:108，把控制台立起来）。顺序是"串口在前、键盘控制台在后"。',
      why: '反直觉：控制台（tty0）被排在串口（tty1）后面 —— 从 :130 这一行到 :136 的 sti() 之间，屏幕上不会再有任何新字符出现，因为 printk 最终调的是 con_write，而 con_write 依赖的 video_mem_start/video_size_row 等 static 变量在 con_init 之前全是 0。bootsect 那句 "Loading system ..." 之所以看得见，是实模式 int 10h 写的，跟 con_write 无关。',
      cite: 'kernel/chr_drv/tty_io.c:105-109,55-103；init/main.c:130；kernel/chr_drv/console.c:617；System.map tty_init=0x15157',
      regs: { EIP: 0x00015157 }
    },

    // ---------- 168–170：con_init() 把 VGA 配好 ----------
    {
      action: "读取引导时保存的屏幕尺寸与光标位置。",
      no: 168, phase: 'main', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/console.c', line: 623, endLine: 627, expect: 'video_num_columns = ORIG_VIDEO_COLS;' },
      what: 'con_init 头五行只设"尺寸"：video_num_columns=80、video_size_row=80×2=160、video_num_lines=25、video_page=ORIG_VIDEO_PAGE、video_erase_char=0x0720。',
      why: '0x0720 是一个 16 位"字符+属性"整体：高字节 0x07 = 黑底白字属性，低字节 0x20 = 空格 —— 一次 16 位写就把一格擦干净。video_size_row=160 说明这是文本模式：每格 2 字节，80×25=2000 格 = 4000 字节显存。ORIG_VIDEO_* 全部来自帧 149 那张 0x90000 参数块（[4]=bx 给页号、[6]=ax 给模式），也就是说 con_init 完全信任 setup 抄下来的 BIOS 结果。',
      cite: 'kernel/chr_drv/console.c:39-45（ORIG_* 宏）、:623-627；boot/setup.s:48-53（int 10h AH=0Fh → mov [4],bx / mov [6],ax）；System.map con_init=0x171f7',
      regs: { EIP: 0x000171F7 }
    },
    {
      action: "确定显存基址和显示控制器端口。",
      no: 169, phase: 'main', tag: 'inferred', focus: 'vga',
      src: { file: 'kernel/chr_drv/console.c', line: 649, endLine: 664, expect: 'video_mem_start = 0xb8000;' },
      what: '分岔选"页基址 + 寄存器端口"：若 ORIG_VIDEO_MODE==7 走单色支（:631-643）→ video_mem_start=0xB0000、端口 0x3B4/0x3B5；否则走彩色支（:649-662）→ video_mem_start=0xB8000、端口 0x3D4/0x3D5，再由 ORIG_VIDEO_EGA_BX&0xff 是否等于 0x10 决定 video_mem_end 是 0xBC000（EGA/VGA 彩色，EGAc）还是 0xBA000（真 CGA）。',
      why: '标 inferred 的部分是"本机走哪一支"：代码分支本身可逐行核实（:629-664），但 ORIG_VIDEO_MODE / ORIG_VIDEO_EGA_BX 的实际值是 BIOS 运行时给的（setup.s 的 int 10h AH=0Fh/AH=12h），QEMU/Bochs 的 VGA 报的是彩色 + BH=0（非 0x10）→ EGAc 支，video_mem_end=0xBC000。真正要紧的是这个"起始地址"：0xB8000 从此是内核写屏幕的唯一去处，也正是帧 181 里缓冲区池要绕开的那 384KB 的一部分。另外纠正一处关于"驱动铭牌"的常见讲法：:668 的落点是 `(char*)video_mem_start + video_size_row - 8` = 0xB8000+160-8 = 0xB8098，行号 = 152/160 = **第 0 行**、列号 = 152/2 = 第 76 格 —— 也就是说 "EGAc" 那 4 个字母是**绕开光标直接写显存**、落在屏幕第一行的末尾（跟在 bootsect 那句 "Loading system ..." 后面），不是"最后一行的右下角"；想让它落在最后一行得写 `+ (video_num_lines-1)*video_size_row - 8`。本面板不画这 4 个字母：非锚点帧只许 vga:{put}/{enter}，而 put 是跟着光标走的，无论怎么补空格都没法在不移动光标的前提下把字钉到 (0,76) —— 硬画就会破坏"帧 62 之后光标恒在 (2,0)、帧 229 的字幕落 L2"这条实测时序。',
      cite: 'kernel/chr_drv/console.c:629-664、666-673（铭牌写法的实测算式）、677-682；boot/setup.s:48-62（int 10h AH=0Fh / AH=12h BL=10h）'
    },
    {
      action: "设置控制台显示区域与键盘中断入口。",
      no: 170, phase: 'main', tag: 'verified', focus: 'vga',
      src: { file: 'kernel/chr_drv/console.c', line: 677, endLine: 687, expect: 'origin\t= video_mem_start;' },
      what: '收尾七行：origin/scr_end/top/bottom 把滚动窗口设成整屏 25 行（scr_end=0xB8000+25×160=0xB8FA0）；gotoxy(ORIG_X,ORIG_Y) 按参数块的光标位置落光标；set_trap_gate(0x21,&keyboard_interrupt) 把 IRQ1 挂上 33 号门；outb_p(inb_p(0x21)&0xfd,0x21) 解除主片 IRQ1 屏蔽；最后对 0x61 端口做一次脉冲（:685-687）让键盘控制器重新允许发送。',
      why: '中断号 0x21 不是 IRQ 号 1，而是 setup.s 重映射后的结果：主片基址 0x20，所以 IRQ1→0x21；从片基址 0x28，所以稍后 hd.c 用的是 0x28+6=0x2E（帧 183）。这里只是把门装上、把 8259 的屏蔽位放开 —— EFLAGS.IF 仍是 0（要等帧 187 的 sti），所以这中间不存在"半初始化时被键盘打断"的窗口。面板上 video-ram 这一格也从本帧起出现。**本帧不再往屏上写任何东西**（旧版这里有一条 `put:\r\n`，是错的）：con_init 从头到尾不输出换行，:682 的 gotoxy(ORIG_X,ORIG_Y) 只是把光标落回 setup 在帧 73 替内核存下来的那对 BIOS 光标值，而 :668-673 那 4 个字母的铭牌是绕开光标直写显存的（见帧 169）。实测屏幕上下一批字幕（帧 229 起）正落在 bootsect 那两个 CR LF 之后的 L2 —— 与帧 62 结束时面板的 (2,0) 是同一个位置，所以引导阶段（帧 42–187）里除了帧 62 那一次，谁都不许再动光标。',
      cite: 'kernel/chr_drv/console.c:666-673（铭牌直写显存）、677-687；boot/setup.s:36-41（mov [0],dx 存光标）、:145-178（8259 重编程，主片基址 0x20 在 :158-159、从片 0x28 在 :161-162）；facts.js mem.VIDEO_MEM=753664（=0xB8000）',
      phys: { upsert: [
        { name: 'video-ram', start: 0xB8000, size: 4000, color: 'lo', label: 'VGA 文本显存 80×25×2B（0xB8000–0xB8FA0 在用）', from: 'con_init' }
      ] }
    },

    // ---------- 171：time_init() ----------
    {
      action: "从实时时钟计算系统启动时间。",
      no: 171, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 81, endLine: 95, expect: '\t\ttime.tm_sec = CMOS_READ(0);' },
      what: 'time_init()（:76-96，静态函数，就在 main.c 里）：do{…}while 读 CMOS 的 0=秒、2=分、4=时、7=日、8=月、9=年六个 BCD 寄存器，直到两次读到的秒一致；然后六个 BCD_TO_BIN 就地换算，tm_mon--（CMOS 从 1 数，struct tm 从 0 数），最后 startup_time = kernel_mktime(&time)。',
      why: 'CMOS_READ(addr) 是 :69-72 那个语句宏：`outb_p(0x80|addr,0x70); inb_p(0x71);` —— 0x70 是索引端口、0x71 是数据端口，0x80 这一位是 NMI 屏蔽位（每次读都顺手把它置上）。"秒不一致就重读"是因为 CMOS 每秒更新一次，读到一半跨秒会得到分/时不匹配的混合值；这不是洁癖，是因为 main.c:62-67 那段注释自己承认这套读写是 trial and error 试出来的。反直觉一点：它完全不读状态寄存器 0x0B（不看是否 DST、不看 12/24 小时模式），所以 :83 直接当 24 小时制用。EIP 记的是调用点 main=0x66c8：time_init 是 main.c:76 的 static 函数，System.map 里查不到这个符号（本树没往外导出它），按本文件头那条口径"查不到符号的不写地址"，宁可退回调用点也不编一个。',
      cite: 'init/main.c:53-56（startup_time 声明）、:69-74（CMOS_READ/BCD_TO_BIN）、:76-96；System.map main=0x66c8（time_init 不在 System.map 里）；kernel/mktime.c kernel_mktime（未登记进 sources.js）',
      regs: { EIP: 0x000066C8 }
    },

    // ---------- 172–176：sched_init() 前半（到"task[0]"为止） ----------
    {
      no: 172, phase: 'main', tag: 'verified', focus: 'mem',
      procs: L011.INITIAL_TASK,
      current: 0,
      src: { file: 'init/main.c', line: 132, expect: 'sched_init();' },
      what: "sched_init() 为静态的 task[0] 安装 TSS 和 LDT，初始化调度器。",
      why: '本阶段只走到 sched.c:401（清完 task[1..63] 与对应 GDT 槽）为止；:403 清 EFLAGS.NT、:404 ltr(0)、:405 lldt(0)、:406-408 装 8253 时钟计数器 0 的 LATCH=1193180/HZ、:409 的 0x20 时钟门、:410 放开 IRQ0、:411 的 0x80 系统调用门，全部留给阶段 7（步号 188 起）逐条展开。',
      cite: 'init/main.c:132；kernel/sched.c:385,403-411；System.map sched_init=0x761d',
      regs: { EIP: 0x0000761D }
    },
    {
      action: "检查 sigaction 结构大小。",
      no: 173, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/sched.c', line: 390, endLine: 391, expect: 'if (sizeof(struct sigaction) != 16)' },
      what: 'sched_init 第一句是编译期尺寸的运行时保险：sizeof(struct sigaction)!=16 就 panic("Struct sigaction MUST be 16 bytes")。',
      why: '反直觉：一个"永远不成立"的检查为什么留在线上？因为 sigaction 的结构是内核与 libc 之间的 ABI（include/linux/signal.h），一旦有人改结构而没重编全部目标文件，信号处理会把用户栈踩成一团 —— 用一次开机自检换掉一整个类别的 bug。它也是 sched_init 里唯一一条会被"没重编"触发的路径。',
      cite: 'kernel/sched.c:390-391；include/linux/signal.h struct sigaction（未登记进 sources.js）'
    },
    {
      action: "为 task[0] 设置 TSS 与 LDT 描述符。",
      no: 174, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/sched.c', line: 392, endLine: 393, expect: 'set_tss_desc(gdt+FIRST_TSS_ENTRY,&(init_task.task.tss));' },
      what: '两条门：set_tss_desc(gdt+FIRST_TSS_ENTRY,&init_task.task.tss) 与 set_ldt_desc(gdt+FIRST_LDT_ENTRY,&init_task.task.ldt)。FIRST_TSS_ENTRY=4、FIRST_LDT_ENTRY=5（include/linux/sched.h:155-156），所以它们落在 GDT 下标 4/5，对应选择子 0x20/0x28。',
      why: '这里只讲"摆位置"，不讲内容：init_task 是 INIT_TASK 宏在编译期展开的（sched.c:58），它的 tss 字段里那些 esp/eip/cr3 要等 move_to_user_mode() 与 copy_process() 才填 —— 阶段 7 展开。顺带纠正一个常见误抄：不是"GDT 第 2/3 项"，head.s 的 GDT 里 [1]=代码 [2]=数据（0x08/0x10，正是当前 CS/DS），[3] 是那句 "TEMPORARY - don\'t use"，TSS/LDT 从 [4] 才开始。',
      cite: 'kernel/sched.c:58,392-393；include/linux/sched.h:155-156,157-158（_TSS/_LDT 宏）；boot/head.s:236-240'
    },
    {
      action: "清空其他任务槽及其描述符。",
      no: 175, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/sched.c', line: 394, endLine: 401, expect: 'p = gdt+2+FIRST_TSS_ENTRY;' },
      what: '一个循环同时清两张表：i 从 1 到 NR_TASKS-1（=63，include/linux/sched.h:4）做 task[i]=NULL，并把 p 指向的 GDT 槽逐项 a=b=0 —— p 的起点是 gdt+2+FIRST_TSS_ENTRY，也就是从任务 1 的 TSS 槽开始，每个任务两个描述符（TSS+LDT）共 16B，p 每轮走两格。',
      why: '把 GDT 当成 `2 个描述符/任务` 的定长数组来步进，是 0.11 里 GDT 布局的隐式契约：gdt[0] 空、[1] 代码、[2] 数据、[3] 弃用、[4+2n] 第 n 个任务的 TSS、[5+2n] 它的 LDT。64 个任务正好要 4+2×64=132 个描述符 = 1056B，而 head.s 给 GDT 留了 256 项（.fill 252 那一段），所以表尾还有空。这一段是"内存换 CPU 状态"的地基：fork 时不用重新排 GDT，只要往第 n 对槽里写。',
      cite: 'kernel/sched.c:394-401；include/linux/sched.h:4,155-156；boot/head.s:236-240（.fill 252,8,0）'
    },
    {
      action: "核对 task[0]、current 与初始任务的关系。",
      no: 176, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'kernel/sched.c', line: 65, expect: 'struct task_struct * task[NR_TASKS] = {&(init_task.task), };' },
      what: '"task[0] 的登记"根本不在 sched_init 里：这一行是 .data 段的静态初始化，链接完 task[0] 就指向 init_task 了（:62 的 current 也指着它）。System.map 给得清清楚楚：task 表在 0x1C160（.data，64 个指针 = 256B），user_stack 在 0x20E80（.bss，4KB），_end=0x22F50。',
      why: '这是本阶段最容易讲错的一帧：调度器没有"创建 0 号任务"，0 号任务从开机那一刻就在跑，sched_init 只补它的 GDT 门并把 1..63 号清空。init_task 与它的 4KB 栈挤在同一个 union task_union（sched.c:52-56，PAGE_SIZE 对齐），这也是 0.11 里"任务结构体与内核栈同页"的老技巧 —— fork 复制整页时连栈一起复制。进程面板要等阶段 7 才出现第一条（task[0] 静态存在，但动画里那时才登记）。另外这两个符号**不在同一个段**：task=0x1c160 在 .data（envp=0x1b000 到 _edata=0x1eaa1 之间），user_stack=0x20e80 在 .bss（__bss_start=0x1eaa1 到 _end=0x22f50 之间）。所以本帧高亮的这一格是 kernel-bss；.data 那一格里住着 task[]/sys_call_table=0x1b020/tty_table=0x1c440，此刻还罩在 system@0x00000 那一整块下面，到帧 182 底图归一化时才单独露出来。',
      cite: 'kernel/sched.c:52-56,58,62,65,67；System.map task=0x1c160（D=.data）、user_stack=0x20e80（B=.bss）、_end=0x22f50、_edata=__bss_start=0x1eaa1；facts.js symbols',
      phys: { upsert: [
        { name: 'kernel-bss', start: 0x1EAA1, size: 0x22F50 - 0x1EAA1, color: 'sys', label: '.bss 0x1EAA1–0x22F50：user_stack@0x20E80、memory_end@0x1EAC4、mem_map@0x1F660、_end=0x22F50（task[]@0x1C160 在 .data，此刻还在 system 那一整块里）', from: '链接产物（System.map）' }
      ] }
    },

    // ---------- 177–182：buffer_init(4MB) 逐轮 ----------
    {
      action: "开始建立磁盘缓冲区。",
      no: 177, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 133, expect: 'buffer_init(buffer_memory_end);' },
      what: 'call buffer_init(0x00400000)，EIP=0x0000C89F。池子的另一端是编译期定的：fs/buffer.c:33 `struct buffer_head * start_buffer = (struct buffer_head *) &end;` —— &end 就是内核镜像尾部 _end=0x22F50。',
      why: '注意是 `&end`（link 脚本导出的符号 end，System.map 里 end=0x22F50），不是 _end：本树里两个符号同址（end=143184、_end=143184），但写法不同。还要分清两种地址：start_buffer **这个指针变量本身**在 .data 的 0x1C304（System.map: 0001c304 D start_buffer），它被静态初始化成的**那个值**才是 0x22F50 —— 面板上 buffer-pool-lo 那一格的起点是后者。于是这一帧确定了整个缓冲区池的边界：[0x22F50, 0x400000)。内核自己完全不知道池子里有多少个缓冲区，只把地址区间交给 buffer_init 去数（:374 的 NR_BUFFERS++）。EIP 与帧 172 同一口径：call 的目标是谁就记谁（sched_init=0x761d / buffer_init=0xc89f），不是记 main 里的调用点。',
      cite: 'init/main.c:133；fs/buffer.c:33,37,374；System.map buffer_init=0xc89f end=0x22f50 _end=0x22f50 start_buffer=0x1c304；facts.js symbols._end',
      regs: { EIP: 0x0000C89F }
    },
    {
      action: "分别定位缓冲头数组与数据块分配起点。",
      no: 178, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'fs/buffer.c', line: 353, endLine: 360, expect: 'struct buffer_head * h = start_buffer;' },
      what: '两个指针就位：h = start_buffer = 0x22F50（从低往高长的 buffer_head 数组头），b = buffer_end = 0x400000（从高往低长的数据区尾）。:357-358 那个特例（buffer_end==1MB 时把 b 收到 640KB）在本机不成立，走 :360 原样使用 4MB。',
      why: '为什么会有 640KB 这个怪数字？因为 1MB 机器上池子的上界正好压在 0x100000，而 :375-376 的跳变是按"b 恰好等于 0x100000"来触发的；把 b 先收到 640KB 等于替 1MB 机器避开那个恰好落在边界上的第一轮（0xB8000 显存被盖掉的边界情形）。本机是 4MB，所以这段特殊逻辑一次都没用上 —— 但同一个跳变稍后仍会在 :375 触发（帧 181）。',
      cite: 'fs/buffer.c:351-360,375-376；init/main.c:116-117,133'
    },
    {
      action: "从两端分配缓冲头和数据块，直到相遇。",
      no: 179, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'fs/buffer.c', line: 361, expect: 'while ( (b -= BLOCK_SIZE) >= ((void *) (h+1)) ) {' },
      what: '循环条件就是"每轮的分工"：先把 b 下移 BLOCK_SIZE=1024（这块空出来的 1KB 是给数据用的），再看它是否还 >= h+1（h+1 是下一个 buffer_head 的地址，指针算术已含 sizeof）；条件成立才继续。两头对撞即止。',
      why: '这里最容易读错的是 (void*)(h+1)：它是 h 加"一个结构体"，不是加 1 字节 —— 池子里的 head 与 1KB 数据是交替排布的，h 从下往上、b 从下往上让出的数据块往下走，两者在中途会合，所以整段内存被切成 head/data/head/data…，一半都不浪费。可核实的只有跨度：高段 [0x100000, 0x400000) = 3MB，低段 [0x22F50, 0xA0000) = 512176B ≈ 500KB，中间被 :375-376 挖掉 [0xA0000, 0x100000) = 393216B = 384KB。轮数（=NR_BUFFERS）不写：它等于跨度除以 (1024+sizeof(struct buffer_head)) 取整，而后者本文件不去猜。',
      cite: 'fs/buffer.c:353-361,375-376；include/linux/fs.h:49（#define BLOCK_SIZE 1024）',
      phys: { upsert: [
        { name: 'buffer-pool-hi', start: 0x100000, size: 0x400000 - 0x100000, color: 'set', label: '缓冲区池（高段，b 从 4MB 往下切 1KB）', from: 'buffer_init(4MB)' }
      ] }
    },
    {
      action: "初始化一个 buffer_head 的字段。",
      no: 180, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'fs/buffer.c', line: 362, endLine: 372, expect: 'h->b_dev = 0;' },
      what: '一轮里填 11 个字段（:362-372）：b_dev/b_dirt/b_count/b_lock/b_uptodate 全置 0；b_wait/b_next/b_prev 置 NULL；b_data = b（指向本轮让出的那 1KB）；b_prev_free = h-1、b_next_free = h+1。',
      why: 'b_next_free=h+1 这一句是"用相邻关系充当链表"：此刻 free_list 还没建（:379 才建），但因为池子里的 head 在内存中就是连排的，h-1/h+1 天然就是前驱后继 —— 除了池子两端要接成环（帧 182），中间一节都不需要额外链接代码。另外 b_data 指向 h 之后更低位的那 1KB：每个缓冲区的 1KB 数据紧挨着自己的 head，所以"缓冲区池"既是元数据区也是数据区，没有另一块 buffer 内存。b_lock/b_dirt=0 的含义是"未被占用、干净"，:364 的 b_count=0 才是引用计数。',
      cite: 'fs/buffer.c:361-372,379；include/linux/fs.h struct buffer_head（未登记进 sources.js）'
    },
    {
      action: "跳过显存和 ROM 所在的内存区间。",
      no: 181, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'fs/buffer.c', line: 375, endLine: 376, expect: 'if (b == (void *) 0x100000)' },
      what: '本阶段最要紧的一行：b 高到正好减到 0x100000（1MB）时，立刻把它改写成 0xA0000 —— 从这一刻起池子跳过 [0xA0000, 0x100000) 这 384KB，继续在低端 [0x22F50, 0xA0000) 里铺。',
      why: '被跳过的这 384KB 不是"没内存"，而是"这段地址不能当缓冲区用"：0xB8000 起是帧 170 刚配好的 VGA 文本显存（0xB8000–0xB8FA0 在用，面板上就是 video-ram 那格），0xC0000 以上是 ROM 影子区（扩展 BIOS/VGA ROM，setup 早期还从 0xC0000 一带搬过 GDT）。如果缓冲区池盖住 0xB8000，某个 b_data 就会指向显存 —— 一次块设备读写直接把屏幕刷成垃圾，而缓冲区"看起来"完全正常。顺带：1MB 这道坎也是页框分配器的下界（LOW_MEM=0x100000，帧 159/161），同一道物理分界在两套分配器里各自被显式绕开一次。面板上"池子低段"那一格不在本帧画，留到帧 182 与底图归一化一起出现 —— 因为 h 还会一路上涨，先后盖掉 0x90000 的 boot 参数块和 0x90200 的 setup（帧 150 埋的伏笔就在这两格消失时兑现）。',
      cite: 'fs/buffer.c:375-376；kernel/chr_drv/console.c:649（video_mem_start=0xb8000）；mm/memory.c:43（LOW_MEM 0x100000）；boot/head.s:161-171（ROM/显存区注释）',
      phys: { upsert: [
        { name: 'rom-shadow', start: 0xC0000, size: 0x100000 - 0xC0000, color: 'lo', label: 'ROM 影子区（buffer_init 显式跳过 0xA0000–0x100000）', from: 'fs/buffer.c:375-376' }
      ] }
    },
    {
      action: "统计缓冲块并连接空闲链表。",
      no: 182, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'fs/buffer.c', line: 373, endLine: 383, expect: 'h++;' },
      what: '每轮尾巴：h++、NR_BUFFERS++（:373-374）；循环退出后 h--（:378）退回最后一个可用 head，然后 free_list = start_buffer、free_list->b_prev_free = h、h->b_next_free = free_list（:379-381）把首尾接成环，最后 :382-383 把 hash_table[NR_HASH] 全部置 NULL。',
      why: 'NR_BUFFERS 不给数字（任务书要求的诚实项）：它是运行数出来的 ++ 结果，要 sizeof(struct buffer_head) 才能推，本文件不猜；等 init() 打印 "%d buffers = %d bytes buffer space"（main.c:176-177）时才会在屏幕上看到真值 —— 那是阶段 8 帧 237 的事。"环"这一步值得注意：中间所有节点的链接靠相邻（帧 180），只有两端各接一次才成为真正的循环链表 —— get_hash_table/find_free_buffer 从此只在这条环上取还缓冲区。本帧同时是物理内存底图的归一化点：内核镜像头部那 5 格（system/pg_dir/pg0-pg3/setup/boot-param）全部消失，换成 phases.js 的 KERNEL_MEM 那 9 格 —— kernel-text(0–0x1B000)、kernel-data(0x1B000–0x1EAA1)、kernel-bss(0x1EAA1–0x22F50)、buffer-pool-lo、video-ram、rom-shadow、buffer-pool-hi、mem-map(0x1F660+3840)、free-pages(0x400000–0x1000000)。分界全部取 System.map 实测：最后一个 .text 符号 memchr=0x18503、第一个 .data 符号 envp=0x1b000、_edata=__bss_start=0x1eaa1、_end=0x22f50。',
      cite: 'fs/buffer.c:373-383；init/main.c:176-177；System.map memchr=0x18503 envp=0x1b000 _edata=0x1eaa1 __bss_start=0x1eaa1 _end=0x22f50 mem_map=0x1f660；phases.js KERNEL_MEM',
      phys: { upsert: KM, drop: ['system@0x00000', 'pg_dir', 'pg0-pg3', 'setup@0x90200', 'boot-param'] }
    },

    // ---------- 183–185：hd 那一组 ----------
    {
      action: "登记硬盘请求处理函数并设置中断。",
      no: 183, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 134, expect: 'hd_init();' },
      what: 'hd_init() 总共只有 4 行（kernel/blk_drv/hd.c:343-348）：blk_dev[MAJOR_NR].request_fn = DEVICE_REQUEST（MAJOR_NR=3 见 hd.c:25，展开成 do_hd_request）、set_intr_gate(0x2E,&hd_interrupt)、outb_p(inb_p(0x21)&0xfb,0x21) 放开主片级联位 2、outb(inb_p(0xA1)&0xbf,0xA1) 放开从片位 6 = IRQ14。',
      why: 'src 挂在 init/main.c:134 是因为 kernel/blk_drv/hd.c 没登记进 sources.js（V2 会报"文件未登记"），hd.c 的真实行号一律写在 cite 里。中断门是 0x2E 而不是 0x0E：BIOS 把硬件中断放在 0x08–0x0F，setup.s:145-178 把主片重映射到 0x20–0x27（基址写在 :158-159）、从片到 0x28–0x2F（:161-162），硬盘是 IRQ14（从片第 6 位）→ 0x28+6=0x2E。反直觉一点：hd_init 里根本没有一次磁盘访问 —— 它只挂表开门，一个字节都不打印（帧 185）。EIP 按本文件头的口径记 call 的目标 hd_init=0x14ce1。',
      cite: 'init/main.c:134；kernel/blk_drv/hd.c:25,343-348；kernel/blk_drv/blk.h（DEVICE_REQUEST→do_hd_request，未登记）；boot/setup.s:145-178；System.map hd_init=0x14ce1',
      regs: { EIP: 0x00014CE1 }
    },
    {
      action: "区分硬盘驱动初始化与稍后读取分区表。",
      no: 184, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 172, expect: 'setup((void *) &drive_info);' },
      what: '更正：读分区表的地方不是 hd_init，而是 sys_setup()（kernel/blk_drv/hd.c:71 起）。它先按 BIOS 参数（就是帧 148 拷进 drive_info 的那 32B：+0 柱面数、+2 磁头、+5 写补偿、+8 控制字节、+12 着陆区、+14 每道扇区，hd.c:83-89）填 hd_info[]，用 CMOS 0x12 的高低半字节定 NR_HD（:127-131），再 bread(0x300+drive*5, 0) 读该盘第 0 块 = MBR，校验 b_data[510]==0x55 && b_data[511]==0xAA，从 0x1BE 起把 4 个 partition 表项抄进 hd[]，brelse 后走 rd_load() + mount_root()（:156-157）。',
      why: 'sys_setup 是一个系统调用（0 号，sys_call_table 在 System.map 里是 0x1B020=110624），调用者是 init()：main.c:25 的 `static inline _syscall1(int,setup,void *,BIOS)` 声明、main.c:172 把 &drive_info 递进去 —— 也就是说"读分区表、挂根"发生在阶段 8（帧 229–230），不在这里。本帧因此不切 EIP：src 挂在 main.c:172 那一句调用点上，但真正在跑的是帧 183 的 hd_init（顶栏 EIP=0x14ce1 继承下来），sys_setup=0x13dfc 要到阶段 8 才第一次被执行。它能用 bread() 正是因为帧 182 已经把缓冲区池建好了，这也是 hd_init/floppy_init 排在 buffer_init 之后的实质原因。注意 0x300+drive*5：MINOR(hd, part) 在 0.11 里是 type 0x300 加上 drive*5 + part，所以盘 0 的第 0 个"分区"= 0x300。',
      cite: 'kernel/blk_drv/hd.c:71,83-89,127-131,136-152,156-157；init/main.c:25,172；System.map sys_call_table=0x1b020 sys_setup=0x13dfc'
    },
    {
      action: "检查分区信息实际输出的时机。",
      no: 185, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 134, expect: 'hd_init();' },
      what: 'hd_init() 与那句字幕的关系收尾：屏幕上 "Partition table ok." 的字面来源是 hd.c:154-155 `if (NR_HD) printk("Partition table%s ok.\\n\\r",(NR_HD>1)?"s":"");` —— 只有一个盘时打 "Partition table ok."，两个盘才多个 s。但它**不在 hd_init 里**，而且 hd_init 一行都不打印，所以本帧不上屏：这行字由阶段 8 帧 229 放到 L2。',
      why: '读分区表、打印这行发生在 init() 用 setup() 系统调用陷进内核之后跑的 sys_setup()（kernel/blk_drv/hd.c:71-158），也就是阶段 8 的帧 229 —— 旧帧在这里放一条 put 是"上屏时机错位"，已删。删掉之后本阶段（146–187）除了锚点什么都不上屏，屏幕从帧 62 起一直是 L0="Loading system ..." / L1 空 / 光标 (2,0)，与帧 188、阶段 8 帧 228 两个锚点的 vga.lines 逐字一致。字符串本身与 hd.c 的行号是本树实测（facts.js 之外直接读源码），printk 走 kernel/printk.c 的 console_write → tty_write → con_write，而 con_write 要到帧 168–170 的 con_init 配好 video_mem_start 之后才有地方写。',
      cite: 'kernel/blk_drv/hd.c:154-155（本树实测：printk 在 sys_setup 里，不在 :343-348 的 hd_init 里）；init/main.c:134,172；kernel/printk.c console_write（未登记进 sources.js）；kernel/chr_drv/tty_io.c:291 tty_write；System.map hd_init=0x14ce1 sys_setup=0x13dfc'
    },

    // ---------- 186–187：软盘与开中断 ----------
    {
      action: "初始化软盘驱动，准备接收中断。",
      no: 186, phase: 'main', tag: 'inferred', focus: 'mem',
      src: { file: 'init/main.c', line: 135, expect: 'floppy_init();' },
      what: 'floppy_init() 在本实验里几乎空转：它同样是"只挂表开门"那一类（blk_dev[MAJOR_NR=2].request_fn=do_fd_request、set_intr_gate(0x26,&floppy_interrupt)、放开 IRQ6），而 ROOT_DEV=0x0301 是硬盘分区（帧 147），本实验的软驱里根本没有盘，也没有任何代码路径会向 /dev/fd* 发请求。EIP=0x00013DC5 记 call 的目标。',
      why: '标 inferred：kernel/blk_drv/floppy.c 未登记进 sources.js，无法逐行核对；"几乎空转"这句依据是本实验的实际使用路径 —— 镜像从 hdc 的 MINIX 文件系统读入，根设备是 /dev/hda1（0x0301，见帧 63/147 的实测口径），sys_read/sys_write 只走 hd 与 tty。值得一提的关联：head.s:161-171 在页表之间专门塞了 tmp_floppy_area（物理 0x5000，1KB，避开 64KB 边界，紧接 after_page_tables=0x5400），因为软盘 DMA 够不到 1MB 以上的缓冲区时才用它 —— 那块 1KB 至今没人写过。',
      cite: 'init/main.c:135；kernel/blk_drv/floppy.c floppy_init（未登记进 sources.js）；boot/head.s:161-171；System.map floppy_init=0x13dc5 tmp_floppy_area=0x5000 after_page_tables=0x5400；facts.js symbols.after_page_tables=21504',
      regs: { EIP: 0x00013DC5 }
    },
    {
      action: "执行 sti，打开可屏蔽中断。",
      no: 187, phase: 'main', tag: 'verified', focus: 'mem',
      src: { file: 'init/main.c', line: 136, endLine: 137, expect: 'sti();' },
      what: 'sti()：include/asm/system.h:16 就一句 `#define sti() __asm__ ("sti"::)`，把 EFLAGS 的 IF 位置 1 —— EFLAGS 从 0x00000002 变 0x00000202（bit1 恒 1 加 bit9 IF，其余位不作假）。从这一瞬间起 IRQ0 时钟、IRQ1 键盘、IRQ6 软盘、IRQ14 硬盘全部可以进来了。下一行 :137 是 move_to_user_mode()，归阶段 7。',
      why: '为什么非要把 sti 排到最后：setup.s:108 的 cli 之后中断一直没开，而 8259 的屏蔽位却是分次放开的 —— con_init 放 IRQ1（帧 170）、hd_init 放 IRQ2/IRQ14（帧 183）、sched_init 放 IRQ0（阶段 7 的 :410）。也就是说 IF=0 才是这段窗口的保护：如果 :127 之前就 sti()，键盘中断会带着尚未建立的 tty 状态进来，缓冲区池也还不存在（bread 会拿到空指针），第一次时钟中断更会在 GDT 的 TSS 槽还没装好时触发硬件任务切换 —— 那是一次三重故障。物理内存面板此刻停在 KERNEL_MEM 那 9 格（帧 182），不再变化。EIP 回到调用点 main=0x66c8：sti() 是 include/asm/system.h:16 的宏，就地展开在 main 里，没有自己的符号。',
      cite: 'init/main.c:136-137；include/asm/system.h:16；boot/setup.s:106-108（cli）；kernel/chr_drv/console.c:684；kernel/blk_drv/hd.c:347-348；System.map main=0x66c8',
      regs: { EFLAGS: 0x00000202, EIP: 0x000066C8 }
    }
  );
})();
