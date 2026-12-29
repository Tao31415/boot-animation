// 10 个阶段的边界。步号区间是"当前帧表"的真实区间：
// 骨架阶段每阶段 4 帧（0–39），把帧数填到 spec:design §5 的预算时只改这一个文件。
// 其它任何地方都不许再写死阶段边界（URL hash、verify、阶段跳转都读这里）。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  L011.PHASES = [
    { key: 'mbr',      label: 'BIOS/MBR',      file: 'hdc:mbr.asm' },
    { key: 'shoelace', label: 'Shoelace',      file: 'hdc:shoelace.asm' },
    { key: 'bootsect', label: 'bootsect.s',    file: 'boot/bootsect.s' },
    { key: 'setup',    label: 'setup.s',       file: 'boot/setup.s' },
    { key: 'head',     label: 'head.s',        file: 'boot/head.s' },
    { key: 'main',     label: 'main.c',        file: 'init/main.c' },
    { key: 'sched',    label: 'sched/fork',    file: 'kernel/sched.c' },
    { key: 'execve',   label: 'init→/bin/sh',  file: 'fs/exec.c' },
    { key: 'shell',    label: 'shell 读命令',   file: 'kernel/chr_drv/tty_io.c' },
    { key: 'hello',    label: 'hello 上屏',     file: 'kernel/chr_drv/console.c' }
  ];

  // from/to 由帧表反推，避免这里和 steps/*.js 失配
  L011.phaseRange = function (key) {
    var from = -1, to = -1;
    for (var i = 0; i < L011.STEPS.length; i++) {
      if (L011.STEPS[i].phase === key) { if (from < 0) from = i; to = i; }
    }
    return from < 0 ? null : { from: from, to: to };
  };

  L011.anchorOf = function (key) {
    for (var i = 0; i < L011.STEPS.length; i++) {
      if (L011.STEPS[i].phase === key && L011.STEPS[i].anchor) return L011.STEPS[i];
    }
    return null;
  };

  L011.phaseOf = function (key) {
    for (var i = 0; i < L011.PHASES.length; i++) if (L011.PHASES[i].key === key) return L011.PHASES[i];
    return null;
  };

  L011.STEPS = L011.STEPS || [];
  L011.FACTS = window.L011_FACTS || null;           // 各面板统一从这里取，不直接摸全局

  // 内核起来之后（buffer_init/mem_init 已完成）的物理内存底图。
  // 锚点帧是"全量快照"，所以每个后期锚点都直接引用这一份，避免各写一遍还写漏。
  // buffer-pool 被拆成两段是 fs/buffer.c:375-376 的事实：
  //   if (b == (void *)0x100000) b = (void *)0xA0000;  —— 池子跳过 0xA0000–0x100000，
  //   那 384KB 正是 VGA 显存(0xB8000) 与其上方 ROM 影子区。
  //
  // 0x00000–0x22F50 那三段的分界全部取自 System.map（HIT-OSLab …/oslab/linux-0.11/System.map）实测：
  //   最后一个 .text 符号   memchr = 0x18503     → .text 到此为止
  //   第一个 .data 符号     envp   = 0x1b000     → .data 起点（0x18503–0x1b000 那段是 .text 的
  //                                                尾部填充/rodata，面板按"正文"并入 kernel-text）
  //   _edata == __bss_start == 0x1eaa1            → .data 终点、.bss 起点
  //   _end   = 0x22f50                           → .bss 终点，也是 start_buffer 的下界
  // 旧版把 kernel-text 画到 0x1EAC4、kernel-data 从 0x1EAC4 起，是因为把 .bss 里的变量
  // memory_end（System.map: 0001eac4 b memory_end）当成了段边界 —— 它只是个 int，不是段首。
  // Simplified 16 MiB example, highest free frame first. Only the
  // contiguous low part is drawn when execve leaves holes above it.
  L011.freePages = function (depth, holes) {
    return { name: 'free-pages', start: 0x400000, size: 0xc00000 - depth * 4096, color: 'free',
      label: '连续空闲页框（示意，高端向下）' + (holes ? '，上方另有 ' + holes + ' 个空闲页' : ''),
      from: 'mm/memory.c:63–83 · 只模拟讲解涉及的分配' };
  };
  // user_stack lives inside .bss. It is not a separate area above a heap.
  L011.kernelVM = {
    text: { start: 0, size: 0x1b000 },
    data: { start: 0x1b000, size: 0x1eaa1 - 0x1b000 },
    bss: { start: 0x1eaa1, size: 0x22f50 - 0x1eaa1 },
    stack: { top: 0x21e80, size: 4096 }
  };
  L011.INITIAL_TASK = { upsert: [{ pid: 0, name: 'init_task', state: 'RUN',
    vm: L011.kernelVM,
    pages: [{ l: 0, pte: 0x00000007, pa: 0, use: '低端页' },
            { l: 0x21, pte: 0x00021007, pa: 0x21000, use: '栈所在页' }] }] };

  L011.KERNEL_MEM = [
    { name: 'kernel-text', start: 0x00000, size: 0x1B000, color: 'sys',
      label: '内核正文 0x00000–0x1B000（head.s 起，含最前面 4 张页表与 pg_dir 的落点；末个 .text 符号 memchr=0x18503）', from: 'setup do_move' },
    { name: 'kernel-data', start: 0x1B000, size: 0x1EAA1 - 0x1B000, color: 'sys',
      label: '.data 0x1B000–0x1EAA1（首个符号 envp=0x1b000、sys_call_table=0x1b020、init_task=0x1b140、task=0x1c160、start_buffer=0x1c304、tty_table=0x1c440、_edata=0x1eaa1）', from: '链接产物' },
    { name: 'kernel-bss', start: 0x1EAA1, size: 0x22F50 - 0x1EAA1, color: 'sys',
      label: '.bss 0x1EAA1–0x22F50（__bss_start=_edata=0x1eaa1、memory_end=0x1eac4、mem_map=0x1f660、inode_table=0x20560、user_stack=0x20e80、_end=0x22f50）', from: '链接产物（清零段）' },
    { name: 'buffer-pool-lo', start: 0x22F50, size: 0xA0000 - 0x22F50, color: 'set', label: '缓冲区池（低段·示意）—— buffer_head 数组自 _end=0x22F50 往上长、数据块自 4MB 往下长，两头之间有空洞，面板把两头并成一块画', from: 'buffer_init(4MB)' },
    { name: 'video-ram', start: 0xB8000, size: 4000, color: 'lo', label: 'VGA 文本显存 80×25×2B', from: 'con_init' },
    { name: 'rom-shadow', start: 0xC0000, size: 0x100000 - 0xC0000, color: 'lo', label: 'ROM 影子区（buffer_init 显式跳过）', from: 'fs/buffer.c:375' },
    { name: 'buffer-pool-hi', start: 0x100000, size: 0x400000 - 0x100000, color: 'set', label: '缓冲区池（高段·示意）—— 同上：真实数据块从 0x400000 往下长，这一段与 pool-lo 之间并非连续占用', from: 'buffer_init(4MB)' },
    // mem_map 是 mm/memory.c:57 的 `static unsigned char mem_map[PAGING_PAGES]`：一个**字节**数组，
    // 不是 int 数组。PAGING_MEMORY = 15MB、PAGING_MEMORY >> 12 = 3840（mm/memory.c:44-46），
    // 与 System.map 里 mem_map=0x1f660 → 下一个 .bss 符号 inode_table=0x20560 的差
    // 0x20560-0x1f660 = 0xF00 = 3840 完全吻合。旧值 12288 = 0x3000 是把 bootsect 的
    // SYSSIZE=0x3000（单位是 16 字节的"节"）当成页数，两重错误叠出来的。
    // 注意：0x1F660 整段落在校区 .bss（kernel-bss）里面，二者是"同址二次利用"，
    // 需要在 verify.js 的 OVERLAP_OK 里加 ['kernel-bss','mem-map'] 这一对。
    { name: 'mem-map', start: 0x1F660, size: 3840, color: 'sys',
      label: 'mem_map[] = 0x1F660 + 3840 字节（mm/memory.c:44-46,57：PAGING_MEMORY=15MB、PAGING_PAGES=3840，一个字节管一个页框）—— 它就住在内核 .bss 里', from: 'mem_init(4MB,16MB)' },
    L011.freePages(0)
  ];
  L011.kernelMemAt = function (depth) {
    return L011.KERNEL_MEM.map(function (r) {
      return r.name === 'free-pages' ? L011.freePages(depth) : r;
    });
  };
  L011.mapping = function (logical, index, use, writable) {
    var pa = 0x1000000 - (index + 1) * 4096;
    return { l: logical, pa: pa, pte: pa | (writable === false ? 5 : 7), use: use };
  };
  L011.shellVM = {
    text: { start: 0, size: 0x41000 }, data: { start: 0x41000, size: 0x4000 },
    bss: { start: 0x45000, size: 0x1bb8 }, heap: { start: 0x46bb8, size: 0 },
    stack: { top: 0x4000000, size: 4096 }
  };
  L011.shellPages = [L011.mapping(0, 5, 'text'), L011.mapping(0x3fff, 4, 'stack')];
})();
