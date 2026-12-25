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
      why: 'Shoelace 没有线性缓冲区，读一个 zone 就 rep movsb 一段到 0x10000 累加，所以 cs 段里的临时缓冲永远只有一块大小。',
      cite: 'facts.js imageInode.zones[' + k + ']；hdc:shoelace.asm 12 行（cd 13）',
      disk: { dev: 0x80, ah: 0x02, inode: IM.ino, zoneIdx: k, block: IM.zones[k],
              lba: Math.floor((0xA5000 + (IM.zones[k] - 659) * 1024) / 512), count: 2, to: 0x10000 + k * 1024,
              note: '/Image 第 ' + (k + 1) + '/' + IM.totalZones + ' 个 zone' }
    };
  }

  S.push(
    {
      no: 18, phase: 'shoelace', anchor: true, mode: 'real', memWindow: 'low', tag: 'verified', focus: 'mem',
      src: { file: 'hdc:shoelace.asm', line: 3, endLine: 7 },
      what: 'Shoelace 接手：+0x2B 的 jmpf $0x0030,$0x7C0 回到 0x7C0:0x0030，把 ds/ss 都设成 cs，sp=0x8400。',
      why: 'sp 选 0x8400 在引导块自身（0x7C00–0x7FFF）之上，栈往下长不会踩到自己。',
      cite: '实测字节 ea 30 00 c0 07 / 8c c8 / 8e d8 / 8e d0 / bc 00 84；image-analysis §5.4 步骤 4',
      regs: { CS: 0x07c0, IP: 0x0030, DS: 0x07c0, SS: 0x07c0, SP: 0x8400, ES: 0x0000, AX: 0x07c0, BX: 0, CX: 0, DX: 0x0080, SI: 0, DI: 0 },
      phys: { upsert: [
        { name: 'int-vector', start: 0x00000, size: 1024, color: 'lo', label: 'INT 向量表 + BIOS 数据区', from: 'BIOS' },
        { name: 'bios-data', start: 0x00400, size: 512, color: 'lo', label: 'BIOS 数据区', from: 'BIOS' },
        { name: 'mbr-reloc', start: 0x00600, size: 512, color: 'lo', label: 'MBR 自我复制到 0:0x600（还在跑）', from: 'MBR repnz movsb' },
        { name: 'shoelace-1', start: 0x07c00, size: 512, color: 'boot', label: 'Shoelace 第一段', from: 'hdc 0x400' }
      ] },
      procs: { upsert: [] },
      disk: 'clear',
      vga: { lines: [''] }
    },
    {
      no: 19, phase: 'shoelace', tag: 'verified',
      src: { file: 'hdc:shoelace.asm', line: 11, endLine: 13 },
      what: 'mov bx,#0x01FE（es=cs=0x7C0 → 线性 0x7DFE）后再 int 13h 读 1 个扇区：引导块的第二段接在第一段后面。',
      why: '0x7DFE 比第一段的结尾 0x7DFF 早 2 字节 —— 也就是新读进来的 512B 会把第一段末尾那个 0x55AA 签名覆盖掉。这不是 bug，是"接着放"的自然结果，磁盘/内存面板上会看到两块短暂重叠。',
      cite: 'hdc:shoelace.asm 11–13 行（b8 01 00 / cd 13 / bb fe 01）；image-analysis §5.4 步骤 5',
      phys: { upsert: [{ name: 'shoelace-2', start: 0x07dfe, size: 512, color: 'boot', label: 'Shoelace 第二段', from: 'hdc 0x600' }] },
      disk: { dev: 0x80, ah: 0x02, lba: 3, chs: [0, 0, 4], count: 1, to: 0x7dfe, note: '读引导块第二扇区 → 0x7DFE' },
      focus: 'disk'
    },
    {
      no: 20, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 8, endLine: 10 },
      what: 'mov [0x0002],dl 把引导盘号存进自己的数据区，test dh,0x80 判断是不是硬引导，je 走对应分支。',
      why: 'dh/dl 的高位是 BIOS 传下来的引导盘信息；存一份是因为后面每次读盘都要用它当设备号（0x80=hdc）。',
      cite: 'hdc:shoelace.asm 8–10 行（88 16 02 00 / f6 c2 80 / 74 29）'
    },
    {
      no: 21, phase: 'shoelace', tag: 'inferred',
      src: { file: 'hdc:shoelace.asm', line: 2 },
      what: '引导块头 1KB 里带一个 MINIX 风格的 BPB：+0x02 起是 "ShoeLace" 标识，紧随其后的扇区数/头数/保留段等参数被用来定位文件系统起点。',
      why: '这一段是数据不是代码，本工具只逐条解了代码；BPB 各字段的准确含义没在二进制里逐字段核实，故标 inferred。',
      cite: 'hdc:shoelace.asm 2 行（99 53 68 6f 65 4c 61 63 65 00 = "ShoeLace"）；image-analysis §3.4'
    },
    {
      no: 22, phase: 'shoelace', tag: 'verified',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读分区块 1（超级块，hdc 0x800）：s_ninodes=20666、s_nzones=62000、s_imap_blocks=3、s_zmap_blocks=8、s_firstdatazone=659、s_log_zone_size=0（zone=1024B）、s_magic=0x137F。',
      why: 'magic 必须是 0x137F（MINIX V1）—— 后面所有偏移都由这几个数推导：imap 在块 2–4、zmap 在块 5–12、inode 表在块 13 起共 646 块、数据区从 0xA5000 起。',
      cite: 'facts.js superblock / fs；docs/linux-0.11-image-analysis.md §3.5',
      disk: { dev: 0x80, ah: 0x02, block: 1, lba: 4, count: 2, to: 0x9000, note: '读超级块（分区 block 1）→ 缓冲区' },
      focus: 'disk'
    },
    {
      no: 23, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读 inode 位图（块 2–4，共 3KB=24576 bit，每 bit 对应一个 inode）。',
      why: '位图在这里只是"能被查"；Shoelace 找 /Image 走的是目录项而不是扫位图 —— 按名字查 inode 是目录的功能，位图管的是分配。',
      cite: 'facts.js fs.imapStart / superblock.s_imap_blocks；image-analysis §3.6',
      disk: { dev: 0x80, ah: 0x02, block: 2, lba: 6, count: 2, to: 0x9000, note: '读 inode 位图第 1 块（块 2）' }
    },
    {
      no: 24, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读块位图（块 5–12，共 8KB=65536 bit，每 bit 对应一个 zone）。',
      why: 'zmap 有 8 块但 nzones=62000 只需要约 61KB —— 最后一块基本是空的，这是 MINIX 按 1KB 对齐分配元数据的结果。',
      cite: 'facts.js fs.zmapStart / superblock.s_zmap_blocks；image-analysis §3.7',
      disk: { dev: 0x80, ah: 0x02, block: 5, lba: 12, count: 2, to: 0x9000, note: '读块位图第 1 块（块 5）' }
    },
    {
      no: 25, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读 inode 表起始：分区块 13 起、共 646 块（=ceil(20666×32/1024)），所以 inode N 的表项在 hdc 0x3800+(N-1)×32。',
      why: '这一条纠正了 image-analysis 里两处手算值：inode 表不在 0x3400 而在 0x3800；inode 836 的表项不在 0xD3A0 而在 0xA060。本项目的 facts.js 是从超级块现场推导并断言的。',
      cite: 'facts.js fs.inodeStart=0x3800 / fs.inodeBlocks=646；image-analysis §3.8（已按实测修正）',
      disk: { dev: 0x80, ah: 0x02, block: 13, lba: 28, count: 2, to: 0x9000, note: '读 inode 表第 1 块（含 inode 1..31）' }
    },
    {
      no: 26, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '读根目录 inode 1（表项 @hdc 0x3800）：i_mode=0x41ED（drwxr-xr-x）、i_size=192、i_nlinks=10、i_zone[0]=659。',
      why: 'i_zone[0]=659 正好等于 s_firstdatazone，所以根目录数据在 0xA5000 + (659-659)×1024 = 0xA5000。192B = 12 个 16 字节目录项。',
      cite: 'facts.js rootInode / rootDir；image-analysis §3.8、§3.9',
      disk: { dev: 0x80, ah: 0x02, inode: 1, block: 659, lba: 1322, count: 2, to: 0x9000, note: '读根目录数据块（zone 659 → hdc 0xA5000）' }
    },
    {
      no: 27, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '逐项比较根目录 12 个目录项：. .. Image(836) bin(3) dev(55) etc(75) image(90) mnt(162) shoelace(323) tmp(324) usr(326) var(955)。目录项是 u16 inode + char[14] 名字。',
      why: '注意第 3 项是大写 Image(836)、第 6 项还有个小写 image 目录(90) —— 本镜像里两个都在，Shoelace 找的是文件那个。',
      cite: 'facts.js rootDir（12 项由 extract-disk-facts.mjs 从 0xA5000 实测读出）',
      disk: { dev: 0x80, inode: 1, block: 659, note: '在内存里的根目录 192B 中匹配名字，不再读盘' }
    },
    {
      no: 28, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '命中 "Image" → inode 836；读它的表项（@hdc 0xA060）：i_size=125440、i_nlinks=1、i_mode=0x8186。',
      why: 'i_mode 实测是 0x8186（权限位 0o606 + MINIX 高位标志），不是 image-analysis 里写的 0x81ED -rwxr-xr-x —— 那个值与根目录的 0x41ED 撞了字，属抄录错误。',
      cite: 'facts.js imageInode（off=0xA060, size=125440, mode=0x8186）',
      disk: { dev: 0x80, inode: 836, block: 13 + Math.floor((0xA060 - 0x3800) / 1024), note: '读 inode 836 所在的那块 inode 表' }
    },
    {
      no: 29, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: 'inode 836 的 7 个直接区 i_zone[0..6] = ' + IM.zones.join(', ') + '，对应 hdc 0x10EA400 起。',
      why: '125440B 需要 123 个 1024B zone，7 个直接区远远不够，所以必须用间接块 —— 下一帧就是它。',
      cite: 'facts.js imageInode.zones / firstZoneOff=0x10EA400；image-analysis §3.10',
      disk: { dev: 0x80, inode: IM.ino, zoneIdx: 0, block: IM.zones[0], lba: IM.zones[0] * 2 + 4, count: 2,
             note: '第一个直接区：zone ' + IM.zones[0] }
    },
    {
      no: 30, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: 'i_ind=17327：读这个间接块（hdc 0x10EC000），里面是 u16 数组，前 8 项实测 ' + IM.indZones.join(', ') + '。',
      why: '间接块里放的是"zone 号"而不是数据，所以读它是 1024B 的额外代价 —— 一个 123 区的文件要 7 直接 + 116 间接项，正好用掉间接块的一半不到。',
      cite: 'facts.js imageInode.ind / indZoneOff / indZones；image-analysis §3.8 的 i_ind 字段',
      disk: { dev: 0x80, inode: IM.ino, block: IM.ind, lba: IM.ind * 2 + 4, count: 2,
             note: '读 /Image 的间接块 zone ' + IM.ind }
    }
  );

  for (var k = 0; k < 6; k++) S.push(zoneFrame(31 + k, k, k === 5));

  S.push(
    {
      no: 37, phase: 'shoelace',
      src: { file: 'hdc:shoelace.asm', line: 12 },
      what: '剩下的 ' + (IM.totalZones - 6) + ' 个 zone 继续同一循环：读一个 zone → rep movsb 累加到 0x10000+，直到 ' + IM.totalZones + ' 个 zone（' + IM.size + 'B）全部就位。',
      why: '骨架把 6 轮摊开给你看清"一个 zone 一格"的节奏，这里一次性收口。真填细粒度时这一段是 117 帧的最大来源。',
      cite: 'facts.js imageInode.totalZones / size',
      tag: 'verified', focus: 'mem',
      phys: { upsert: [{ name: 'image@0x10000', start: 0x10000, size: IM.size, color: 'sys',
                         label: '/Image 全量（bootsect+setup+system）', from: 'hdc 0x10EA400 起 123 个 zone' }] },
      disk: { dev: 0x80, ah: 0x02, inode: IM.ino, zoneIdx: IM.totalZones - 1, block: IM.ind, count: 2, to: 0x10000 + (IM.totalZones - 1) * 1024,
              note: '最后一个 zone（第 ' + IM.totalZones + '/' + IM.totalZones + ' 个）' }
    },
    {
      no: 38, phase: 'shoelace', tag: 'inferred',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: '跳之前先把 /Image 的头 512B（bootsect）复制回 0x7C00，覆盖 Shoelace 自己。',
      why: 'bootsect 的代码写死了"从 0x7C00 把自己搬到 0x90000"（阶段 3 帧 43）。不复制回去的话它搬走的是 Shoelace。这一步在二进制里没找到直接对应的指令（image-analysis §5.6 同样未能定位），属逻辑必然，故标 inferred。',
      cite: 'docs/linux-0.11-image-analysis.md §5.6；boot/bootsect.s:47-55',
      phys: { upsert: [{ name: 'image-bootsect', start: 0x07c00, size: 512, color: 'boot',
                         label: '/Image 头 512B 复制回 0x7C00', from: '0x10000 处复制' }],
               drop: ['shoelace-1', 'shoelace-2'] }
    },
    {
      no: 39, phase: 'shoelace', tag: 'verified',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: 'lcall $0x1000,$0x0000 —— 远跳到线性 0x10000，即 /Image 里的 bootsect 第一条指令。',
      why: '这 5 个字节 9a 00 00 00 10 实测在 hdc 0x4A9（=引导块内偏移 0xA9）。image-analysis §5.4 步骤 10 写的偏移 0x79 是错的，本文件按实测登记。',
      cite: 'hdc:shoelace.asm 14 行（实测 9a 00 00 00 10 @ shoelace+0xA9）；image-analysis §5.4 步骤 10',
      regs: { CS: 0x1000, IP: 0x0000 }
    },
    {
      no: 40, phase: 'shoelace', tag: 'verified',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: '控制权交给 Image 自己的 bootsect；Shoelace 使命结束，它的代码区此后会被复用。',
      why: '从这一刻起，被执行的每一个字节都来自 Image 文件（也就是 hdc 里那个 inode 836）—— 前面所有环节只是为了让文件系统能被读第一层。',
      cite: 'docs/linux-0.11-image-analysis.md §5.5、§5.1'
    },
    {
      no: 41, phase: 'shoelace', tag: 'verified', focus: 'mem',
      src: { file: 'hdc:shoelace.asm', line: 14 },
      what: '阶段收尾：内存里现在有 INT 向量区、BIOS 数据区、MBR 副本 0x600、0x7C00 的 bootsect、0x10000 的 /Image 全体；栈在 0x7C0:0x8400。',
      why: '这份底图就是下一阶段（bootsect）锚点的起点。',
      cite: 'facts.js mem.* / imageInode；hdc:shoelace.asm 14 行',
      regs: { CS: 0x1000, IP: 0x0000, DS: 0x07c0, SS: 0x07c0, SP: 0x8400, ES: 0x0000, DX: 0x0080 }
    }
  );
})();
