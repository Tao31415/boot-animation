// 阶段 1：BIOS + MBR（WiniBoot v1.0）—— 18 帧，步号 0–17。
//
// src 指向 hdc:mbr.asm，行号即 tools/extract-sources.mjs 里 DISASM['hdc:mbr.asm'] 的行序
// （每行的字节都跟 hdc-0.11.img 实际比对过，改偏移会直接抽取失败）。
// 42 行反汇编里 1–20 是入口与分区扫描，21–31 是 INT 16h 按键/数字选择，
// 32–41 是读盘参数装载 + jmpf 跳进 INT 13h 向量，42 是分区表项本体（数据）。

(function () {
  'use strict';
  var S = window.L011.STEPS;

  S.push(
    {
      no: 0, evidence: 'example', phase: 'mbr', anchor: true, mode: 'real', memWindow: 'low', tag: 'verified', focus: 'mem',
      src: { file: 'hdc:mbr.asm', line: 1 },
      what: "硬盘镜像导读从 BIOS 交出控制权开始。这里按 07C0:0000 展示 hdc 的 MBR。",
      why: "第 0–41 步解读镜像和可能的执行路径。项目记录的内核启动使用软盘 Image，从第 42 步独立开始。入口段值为等价表示，BIOS 只需把引导扇区放在物理 0x7C00。",
      cite: "hdc:mbr.asm +0x00，项目 README 两份构建记录",
      regs: { CS: 0x07c0, IP: 0, DX: 0x80 },
      phys: { upsert: [
        { name: 'int-vector', start: 0x00000, size: 1024, color: 'lo', label: 'INT 向量表', from: 'BIOS' },
        { name: 'mbr', start: 0x07c00, size: 512, color: 'boot', label: 'MBR（WiniBoot v1.0 Nov 1989）', from: 'hdc 扇区 0' }
      ] },
      procs: { upsert: [] },
      disk: { op: 'bios', dev: 0x80, ah: null, lba: 0, chs: [0, 0, 1], count: 1, to: 0x7c00,
              note: 'BIOS INT 19h：扇区 0 → 0x7C00（不是 MBR 自己读的）' },
      vga: { lines: [''] }
    },
    {
      no: 1, phase: 'mbr',
      regs: { ES: 0, SS: 0, SP: 0x7c00, AX: 0x07c0, DS: 0x07c0, IP: 0x0d },
      src: { file: 'hdc:mbr.asm', line: 1, endLine: 6 },
      what: 'MBR 开头把段与栈立起来：es=0、ss=0、sp=0x7C00，然后 ds=0x7C0（配合 CS 得到线性 0x7C00）。',
      why: '栈顶选 0x7C00 是因为代码本身就在 0x7C00 往上长，栈从它下面往下走，两者暂时不会撞。',
      cite: 'hdc:mbr.asm 1–6 行（b8 00 00 / 8e c0 / 8e d0 / bc 00 7c / b8 c0 07 / 8e d8）'
    },
    {
      no: 2, phase: 'mbr',
      regs: { IP: 0xf },
      src: { file: 'hdc:mbr.asm', line: 7, endLine: 8 },
      what: "or dl,0x80 置位 DL 的最高位，随后保存到 [0x0146]。",
      why: "这里只展示 DL=0x80 的例子。低七位保留，不能由这条指令确定具体硬盘或实际启动设备。",
      cite: 'hdc:mbr.asm 7–8 行（80 ca 80 / 88 16 46 01）；对照 facts.disk.dev=0x80'
    },
    {
      no: 3, phase: 'mbr',
      phys: { upsert: [{ name: 'mbr-reloc', start: 0x600, size: 512, color: 'lo', label: 'MBR 副本', from: 'REPNE MOVSW' }] },
      regs: { IP: 0x20, SI: 512, DI: 0x800, CX: 0 },
      src: { file: 'hdc:mbr.asm', line: 9, endLine: 13 },
      what: "CLD 后执行 REPNE MOVSW，把 256 个字从 0x7C00 复制到 0x0600。",
      why: "记录字节 F2 A5 在 16 位模式下每次复制 2 字节。总计 512 B，源区暂时保留。",
      cite: 'hdc:mbr.asm 9–13 行（be 00 00 / bf 00 06 / b9 00 01 / fc / f2 a5）'
    },
    {
      no: 4, phase: 'mbr',
      regs: { BX: 0xf4, IP: 0x25 },
      src: { file: 'hdc:mbr.asm', line: 14, endLine: 15 },
      what: "BX 取 0x00F4，随后近调用偏移 0x0147 的子程序。",
      cite: 'hdc:mbr.asm 14–15 行（bb f4 00 / e8 1f 01）',
      tag: 'inferred',
      why: "E8 1F 01 的有符号位移为 +0x011F，下一条 IP 为 0x28。两者相加得 0x147，目标例程的用途未核实。",
    },
    {
      no: 5, phase: 'mbr',
      regs: { SI: 0x1be, BX: 1, IP: 0x28 },
      src: { file: 'hdc:mbr.asm', line: 16, endLine: 17 },
      what: 'si=0x01BE 指向分区表起始，bl=1 —— 准备挑第 1 个分区项。',
      why: '0x1BE 是 512B 扇区里分区表的固定偏移（0x1FE 前 16B×4 项）。用 bl=1 计数而不是"找 boot 标志 0x80 的那一项"，是本镜像的一个特别之处，见下一帧。',
      cite: 'hdc:mbr.asm 16–17 行；docs/linux-0.11-image-analysis.md §3.3'
    },
    {
      no: 6, phase: 'mbr', tag: 'inferred',
      src: { file: 'hdc:mbr.asm', line: 18, endLine: 20 },
      what: 'al=0x20、cmp bl,[0x01BD]、jne #0x0037 —— 拿分区序号与 0x1BD 处的字节比，不等就跳到下一个分支。',
      why: '教科书式的 MBR 是"扫分区表找 boot 标志 0x80 的那一项"。本镜像的第一项 boot 标志实测是 0x00（非活动），所以这里不可能按活动标志找；从 bl=1 + cmp [0x1BD] 的形态看它是在按序号/type 选分区，具体判定条件没逐条反汇编，整帧标 inferred。',
      cite: 'facts.js disk.partBootFlag=0x00 / partType=0x81；hdc:mbr.asm 18–20 行；image-analysis §5.8'
    },
    {
      no: 7, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 42 },
      what: "分区表第 1 项的类型为 0x81，起始 CHS 为 (0,0,3)，起始 LBA 为 2。",
      why: "按柱面、磁头、扇区显示 CHS。扇区号从 1 起算，LBA 从 0 起算。引导标志为 0，后续按选择这个分区举例。",
      cite: 'hdc-0.11.img @0x1BE 实测 16 字节；facts.js disk.partType/partLbaStart/partSectors',
      focus: 'disk'
    },
    {
      no: 8, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 21, endLine: 23 },
      what: 'ax=0、es=0、bx=0x010E —— 换到 0 段准备访问低内存（BIOS 数据区/向量区附近）。',
      why: '下面几帧要碰 BIOS 设备向量区（0x046C 一类）与 0x1BD 的分区计数，所以先把 es 归 0 用绝对地址访问。',
      cite: 'hdc:mbr.asm 21–23 行（b8 00 00 / 8e c0 / bb 0e 01）',
      tag: 'inferred'
    },
    {
      no: 9, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 24, endLine: 25 },
      what: 'ah=1、int 0x16 —— 查询键盘缓冲里是否已有按键（不取走，只测 ZF）。',
      why: 'WiniBoot 是带菜单的引导程序：它先探一下有没有人在等着按键，再决定要不要阻塞等一个选择。这一帧起是"引导程序也会读键盘"的实证。',
      cite: 'hdc:mbr.asm 24–25 行（b4 01 / cd 16）；镜像内字符串 "WiniBoot v1.0 Nov 1989"'
    },
    {
      no: 10, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 26, endLine: 27 },
      what: 'al=[0x01BD]、dec al —— 读出分区条目数再减一（后面按序号循环/校验用）。',
      cite: 'hdc:mbr.asm 26–27 行（a0 bd 01 / fe c8）',
      tag: 'inferred',
      why: '0x1BD 落在分区表尾部之前，语义按 dec al 的用法推断为"条目计数"，没有更多字节级证据。'
    },
    {
      no: 11, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 28, endLine: 29 },
      what: 'ah=0、int 0x16 —— 阻塞读一个按键，程序停在这里直到有人敲键。',
      why: '这是全动画里第一次"引导代码等外设"：没有任何内存或磁盘变化，纯粹等中断把键盘缓冲填满。',
      cite: 'hdc:mbr.asm 28–29 行（b4 00 / cd 16）'
    },
    {
      no: 12, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 30, endLine: 31 },
      what: 'sub al,0x31、cmp al,4 —— 把字符 1..9 折算成数字 0..8，再判断是否超出可选项范围。',
      why: '0x31 是字符 1。连续两条正好是"数字菜单"的标准写法，所以本镜像确实是按数字选引导项的。这一帧之后走的才是我们关心的"引导第一分区"。',
      cite: 'hdc:mbr.asm 30–31 行（2c 31 / 3c 04）',
      tag: 'inferred'
    },
    {
      no: 13, phase: 'mbr',
      regs: { ES: 0, BX: 0x7c00, AX: 0, IP: 0xcb, SI: null },
      src: { file: 'hdc:mbr.asm', line: 32, endLine: 35 },
      what: 'bx=0x7C00、push bx、ax=0、es=0 —— 把读盘目的地定回 0x7C00（自己原来的位置）。',
      why: "ES:BX 指向 0000:7C00。记录字节只覆盖部分控制流，不能用副本的存在断定当前指令地址。",
      cite: 'hdc:mbr.asm 32–35 行（bb 00 7c / 53 / b8 00 00 / 8e c0）'
    },
    {
      no: 14, phase: 'mbr',
      regs: { AX: 0x201, IP: 0xd4 },
      src: { file: 'hdc:mbr.asm', line: 36 },
      what: 'mov ax,#0x0201 —— AH=02（读盘功能号）、AL=01（一次只读 1 个扇区）。',
      why: "AX 只说明请求读一个扇区。后续如何取得引导块剩余内容仍需更多指令。",
      cite: 'hdc:mbr.asm 36 行（b8 01 02）；image-analysis §5.4 步骤 3、§5.4 步骤 5'
    },
    {
      no: 15, phase: 'mbr',
      regs: { IP: 0xd7 },
      src: { file: 'hdc:mbr.asm', line: 37, endLine: 40 },
      what: "从 ES:[SI+1]、ES:[SI+2]、ES:[SI+3] 依次读 DH、CL、CH，再从 [0x0146] 恢复 DL。",
      why: "BX 是目的偏移。缺失的控制流使此刻 SI 的绝对值无法确认，下一步按分区表第 1 项演示。",
      cite: 'hdc:mbr.asm 37–40 行（26 8a 74 01 / 26 8a 4c 02 / 26 8a 6c 03 / 8a 16 46 01）'
    },
    {
      no: 16, evidence: 'example', phase: 'mbr',
      regs: { IP: 0xe7, CX: 3, DX: 0x80 },
      src: { file: 'hdc:mbr.asm', line: 41 },
      what: "通过 ES:[0x004C] 远跳到 INT 13h 向量指定的入口。",
      why: "以读取第一个分区的引导扇区为例。远跳本身不会像 INT 那样压入中断返回现场。",
      cite: 'hdc:mbr.asm 41 行（26 ff 2e 4c 00）；全扇区扫描确认 0x00–0x1BD 内无 cd 13',
      disk: { op: 'bios', dev: 0x80, ah: 0x02, lba: 2, chs: [0, 0, 3], count: 1, to: 0x7c00,
              note: '读分区第一个扇区（=分区引导块前半）→ 0x7C00' },
      focus: 'disk'
    },
    {
      no: 17, evidence: 'example', phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 41 },
      what: "按上述读盘成功的情形，分区的首扇区覆盖 0x7C00 的 MBR。",
      why: "接下来查看这个位置的 Shoelace 代码。返回与跳转路径没有完整轨迹。",
      cite: 'docs/linux-0.11-image-analysis.md §5.4 步骤 3、§5.6',
      phys: { drop: ['mbr'], upsert: [
        { name: 'shoelace-1', start: 0x07c00, size: 512, color: 'boot', label: 'Shoelace 第一段（分区引导块前半）', from: 'hdc 0x400' }
      ] },
      focus: 'mem'
    }
  );
})();
