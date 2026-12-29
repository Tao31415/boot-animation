// 阶段 2：Shoelace —— 第一个"懂 MINIX 文件系统"的引导程序，18–41 共 24 帧。
//
// src 指向 hdc:shoelace.asm（15 行，字节都跟镜像比对过）。文件系统侧的 inode/zone/偏移
// 全部来自 facts.js（extract-disk-facts.mjs 从超级块推导布局并断言）。
// 读盘循环会多次停在同几行上 —— 那是真实的：同一个 int 13h 被调用 123 次。

(function () {
  'use strict';
  var S = window.L011.STEPS;
  var F = window.L011_FACTS;
  var IM = F.imageInode;

  function zoneFrame(no, k, last) {
    return {
      no: no, phase: 'shoelace', tag: 'verified', focus: 'disk',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读 /Image 的第 ' + (k + 1) + ' 个 zone：zone ' + IM.zones[k] + '（hdc 0x' +
             (0xA5000 + (IM.zones[k] - 659) * 1024).toString(16).toUpperCase() + '）→ 内存 0x' +
             (0x10000 + k * 1024).toString(16).toUpperCase() + (last ? '，后面还有 ' + (IM.totalZones - k - 1) + ' 个 zone 走同样的循环' : ''),
      why: '按文件偏移展示装入位置，实际缓冲和复制指令待核实。',
      cite: 'facts.js imageInode.zones[' + k + ']；hdc:shoelace.asm 12 行（cd 13）',
      disk: { op: 'image', dev: 0x80, inode: IM.ino, zoneIdx: k, block: IM.zones[k],
              lba: Math.floor((0xA5000 + (IM.zones[k] - 659) * 1024) / 512), count: 2, to: 0x10000 + k * 1024,
              note: '/Image 第 ' + (k + 1) + '/' + IM.totalZones + ' 个 zone' }
    };
  }

  S.push(
    {
      no: 18, evidence: 'example', phase: 'shoelace', anchor: true, mode: 'real', memWindow: 'low', tag: 'verified', focus: 'mem',
      src: { file: 'hdc:shoelace.asm', line: 3, endLine: 7 },
      what: 'Shoelace 接手：+0x2B 的 jmpf $0x0030,$0x7C0 回到 0x7C0:0x0030，把 ds/ss 都设成 cs，sp=0x8400。',
      why: 'sp 选 0x8400 在引导块自身（0x7C00–0x7FFF）之上，栈往下长不会踩到自己。',
      cite: '实测字节 ea 30 00 c0 07 / 8c c8 / 8e d8 / 8e d0 / bc 00 84；image-analysis §5.4 步骤 4',
      regs: { CS: 0x07c0, IP: 0x0030, DS: 0x07c0, SS: 0x07c0, SP: 0x8400, ES: 0x0000, AX: 0x07c0, BX: 0, CX: 0, DX: 0x0080, SI: 0, DI: 0 },
      phys: { upsert: [
        { name: 'int-vector', start: 0x00000, size: 1024, color: 'lo', label: 'INT 向量表', from: 'BIOS' },
        { name: 'bios-data', start: 0x00400, size: 512, color: 'lo', label: 'BIOS 数据区', from: 'BIOS' },
        { name: 'mbr-reloc', start: 0x00600, size: 512, color: 'lo', label: 'MBR 自我复制到 0:0x600（还在跑）', from: 'MBR repnz movsb' },
        { name: 'shoelace-1', start: 0x07c00, size: 512, color: 'boot', label: 'Shoelace 第一段', from: 'hdc 0x400' }
      ] },
      procs: { upsert: [] },
      disk: 'clear',
      vga: { lines: [''] }
    },
    {
      no: 19, phase: 'shoelace', tag: 'inferred',
      src: { file: 'hdc:shoelace.asm', line: 11, endLine: 13 },
      what: "片段 +0x83 出现 INT 13h。功能号、扇区和目的地址均未核实。",
      why: "+0x87 才出现 mov bx,0x01FE。两条指令之间及中断之前的控制流不完整，无法据此画出一次到 0x7DFE 的复制。",
      cite: "hdc:shoelace.asm +0x7C、+0x83、+0x87",
      disk: { op: 'bios', dev: 0x80, note: 'INT 13h 调用示意，AH 和地址未知' },
      focus: 'disk'
    },
    {
      no: 20, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 8, endLine: 10 },
      what: "回看 +0x39 保存的盘号。TEST DL,0x80 检查最高位，为零时 JE 跳向 +0x6B。",
      why: "F6 C2 80 的寄存器操作数是 DL。此处不能推导后续磁盘调用参数。",
      cite: "hdc:shoelace.asm +0x39–0x40",
    },
    {
      no: 21, phase: 'shoelace', tag: 'inferred',
      src: { file: 'hdc:shoelace.asm', line: 2 },
      what: "头部包含 ShoeLace 标识。下面按 MINIX V1 布局演示怎样查到 /Image。",
      why: "块位置来自项目内置的文件系统数据，读取顺序和临时缓冲区为示意。",
      cite: 'hdc:shoelace.asm 2 行（99 53 68 6f 65 4c 61 63 65 00 = "ShoeLace"）；image-analysis §3.4'
    },
    {
      action: "定位分区块 1，读取 MINIX 超级块。",
      no: 22, phase: 'shoelace', tag: 'verified',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读分区块 1（超级块，hdc 0x800）：s_ninodes=20666、s_nzones=62000、s_imap_blocks=3、s_zmap_blocks=8、s_firstdatazone=659、s_log_zone_size=0（zone=1024B）、s_magic=0x137F。',
      why: 'magic 必须是 0x137F（MINIX V1）—— 后面所有偏移都由这几个数推导：imap 在块 2–4、zmap 在块 5–12、inode 表在块 13 起共 646 块、数据区从 0xA5000 起。',
      cite: 'facts.js superblock / fs；docs/linux-0.11-image-analysis.md §3.5',
      disk: { op: 'image', dev: 0x80, block: 1, lba: 4, count: 2, to: 0x9000, note: '读超级块（分区 block 1）→ 缓冲区' },
      focus: 'disk'
    },
    {
      no: 23, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读 inode 位图（块 2–4，共 3KB=24576 bit，每 bit 对应一个 inode）。',
      why: '位图在这里只是"能被查"；Shoelace 找 /Image 走的是目录项而不是扫位图 —— 按名字查 inode 是目录的功能，位图管的是分配。',
      cite: 'facts.js fs.imapStart / superblock.s_imap_blocks；image-analysis §3.6',
      disk: { op: 'image', dev: 0x80, block: 2, lba: 6, count: 2, to: 0x9000, note: '读 inode 位图第 1 块（块 2）' }
    },
    {
      no: 24, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读块位图（块 5–12，共 8KB=65536 bit，每 bit 对应一个 zone）。',
      why: 'zmap 有 8 块但 nzones=62000 只需要约 61KB —— 最后一块基本是空的，这是 MINIX 按 1KB 对齐分配元数据的结果。',
      cite: 'facts.js fs.zmapStart / superblock.s_zmap_blocks；image-analysis §3.7',
      disk: { op: 'image', dev: 0x80, block: 5, lba: 12, count: 2, to: 0x9000, note: '读块位图第 1 块（块 5）' }
    },
    {
      no: 25, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读 inode 表起始：分区块 13 起、共 646 块（=ceil(20666×32/1024)），所以 inode N 的表项在 hdc 0x3800+(N-1)×32。',
      why: '这一条纠正了 image-analysis 里两处手算值：inode 表不在 0x3400 而在 0x3800；inode 836 的表项不在 0xD3A0 而在 0xA060。本项目的 facts.js 是从超级块现场推导并断言的。',
      cite: 'facts.js fs.inodeStart=0x3800 / fs.inodeBlocks=646；image-analysis §3.8（已按实测修正）',
      disk: { op: 'image', dev: 0x80, block: 13, lba: 28, count: 2, to: 0x9000, note: '读 inode 表第 1 块（含 inode 1..32）' }
    },
    {
      no: 26, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读根目录 inode 1（表项 @hdc 0x3800）：i_mode=0x41ED（drwxr-xr-x）、i_size=192、i_nlinks=10、i_zone[0]=659。',
      why: 'i_zone[0]=659 正好等于 s_firstdatazone，所以根目录数据在 0xA5000 + (659-659)×1024 = 0xA5000。192B = 12 个 16 字节目录项。',
      cite: 'facts.js rootInode / rootDir；image-analysis §3.8、§3.9',
      disk: { op: 'image', dev: 0x80, inode: 1, block: 659, lba: 1320, count: 2, to: 0x9000, note: '读根目录数据块（zone 659 → hdc 0xA5000）' }
    },
    {
      action: "在根目录中逐项比对文件名，找到 Image 对应的 inode 836。",
      no: 27, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '逐项比较根目录 12 个目录项：. .. Image(836) bin(3) dev(55) etc(75) image(90) mnt(162) shoelace(323) tmp(324) usr(326) var(955)。目录项是 u16 inode + char[14] 名字。',
      why: '注意第 3 项是大写 Image(836)、第 6 项还有个小写 image 目录(90) —— 本镜像里两个都在，Shoelace 找的是文件那个。',
      cite: 'facts.js rootDir（12 项由 extract-disk-facts.mjs 从 0xA5000 实测读出）',
      disk: { op: 'image', dev: 0x80, inode: 1, block: 659, lba: 1320, note: '在内存里的根目录 192B 中匹配名字，不再读盘' }
    },
    {
      no: 28, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '命中 "Image" → inode 836；读它的表项（@hdc 0xA060）：i_size=125440、i_nlinks=1、i_mode=0x8186。',
      why: 'i_mode 实测是 0x8186（权限位 0o606 + MINIX 高位标志），不是 image-analysis 里写的 0x81ED -rwxr-xr-x —— 那个值与根目录的 0x41ED 撞了字，属抄录错误。',
      cite: 'facts.js imageInode（off=0xA060, size=125440, mode=0x8186）',
      disk: { op: 'image', dev: 0x80, inode: 836, block: 13 + Math.floor((0xA060 - 0x3800) / 1024), lba: 80, count: 2, note: '读 inode 836 所在的那块 inode 表' }
    },
    {
      action: "检查前 7 个直接区，首个数据区为 17320。",
      no: 29, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: 'inode 836 的 7 个直接区 i_zone[0..6] = ' + IM.zones.join(', ') + '，对应 hdc 0x10EA400 起。',
      why: '125440B 需要 123 个 1024B zone，7 个直接区远远不够，所以必须用间接块 —— 下一帧就是它。',
      cite: 'facts.js imageInode.zones / firstZoneOff=0x10EA400；image-analysis §3.10',
      disk: { op: 'image', dev: 0x80, inode: IM.ino, zoneIdx: 0, block: IM.zones[0], lba: IM.zones[0] * 2 + 2, count: 2,
             note: '第一个直接区：zone ' + IM.zones[0] }
    },
    {
      action: "通过间接块 17327 定位后续文件块。",
      no: 30, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: 'i_ind=17327：读这个间接块（hdc 0x10EC000），里面是 u16 数组，前 8 项实测 ' + IM.indZones.join(', ') + '。',
      why: '间接块里放的是"zone 号"而不是数据，所以读它是 1024B 的额外代价 —— 一个 123 区的文件要 7 直接 + 116 间接项，正好用掉间接块的一半不到。',
      cite: 'facts.js imageInode.ind / indZoneOff / indZones；image-analysis §3.8 的 i_ind 字段',
      disk: { op: 'image', dev: 0x80, inode: IM.ino, block: IM.ind, lba: IM.ind * 2 + 2, count: 2,
             note: '读 /Image 的间接块 zone ' + IM.ind }
    }
  );

  for (var k = 0; k < 6; k++) S.push(zoneFrame(31 + k, k, k === 5));

  S.push(
    {
      no: 37, evidence: 'example', phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: "按文件大小补齐 /Image 的 125440 B。末块只贡献 512 B，实际盘块号未知。",
      why: "123 个文件块中前 7 个由直接区索引，其余由间接块 17327 索引。现有记录只列了前 8 个间接项，不能推算最后一项。",
      cite: 'facts.js imageInode.totalZones / size',
      tag: 'verified', focus: 'mem',
      phys: { upsert: [{ name: 'image@0x10000', start: 0x10000, size: IM.size, color: 'sys',
                         label: '/Image 全量（bootsect+setup+system）', from: 'hdc 0x10EA400 起 123 个 zone' }] },
      disk: { op: 'image', dev: 0x80, inode: IM.ino, note: '文件块 122，实际数据区和 LBA 未知' },
    },
    {
      no: 38, phase: 'shoelace', tag: 'inferred',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: "证据在这里中断。未找到把 /Image 开头的 512 B 复制回 0x7C00 的指令。",
      why: "若覆盖 0x7C00–0x7DFF，连 +0xA9 处的远调用（物理 0x7CA9）也会被覆盖。缺少重定位或其他执行路径的证据，图中保留原内容。",
      cite: "hdc:shoelace.asm +0xA9 与 boot/bootsect.s:35,47–55",
    },
    {
      no: 39, phase: 'shoelace', tag: 'verified',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: "已知 +0xA9 的指令是远调用 1000:0000，目标物理地址 0x10000。",
      why: "这只能确认字节的解码结果，不能证明执行过该调用。",
      cite: 'hdc:shoelace.asm 14 行（实测 9a 00 00 00 10 @ shoelace+0xA9）；image-analysis §5.4 步骤 10',
    },
    {
      no: 40, evidence: 'example', phase: 'shoelace', tag: 'verified',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: "比较两份构建。硬盘 /Image 为 125440 B，项目启动记录中的软盘 Image 为 128161 B。",
      why: "引导代码的部分字节相同，system 内的符号地址已有差异。以下内核讲解使用软盘对应的构建。",
      cite: "facts.imageInode、facts.kernelFile 与 README 构建记录",
    },
    {
      no: 41, evidence: 'example', phase: 'shoelace', tag: 'verified', focus: 'mem',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: "硬盘镜像导读结束。下一步从软盘引导入口重新建立机器状态。",
      why: "两段没有可证实的连续执行轨迹。将重置寄存器、内存和磁盘视图。",
      cite: "hdc:shoelace.asm +0xA9，boot/bootsect.s:35–55",
    }
  );
})();
