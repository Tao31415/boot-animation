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
      no: 0, phase: 'mbr', anchor: true, mode: 'real', memWindow: 'low', tag: 'verified', focus: 'mem',
      src: { file: 'hdc:mbr.asm', line: 1 },
      what: '上电后 BIOS 用 INT 19h 把磁盘扇区 0（512B）读进 0x7C00，再 jmp 0x7C00 —— CPU 执行的第一条指令来自 hdc-0.11.img，不是 Image 文件。',
      why: 'BIOS 不认识任何文件系统，只能按扇区号读，所以整条引导链必须从扇区 0 一环环跳下去。DS/ES/SS 在这一刻由各家 BIOS 决定，没有保证，所以 MBR 第一件事就是自己把它们设一遍。',
      cite: 'docs/linux-0.11-image-analysis.md §5.4 步骤 1、§5.5',
      regs: { CS: 0x07c0, IP: 0x0000 },
      phys: { upsert: [
        { name: 'int-vector', start: 0x00000, size: 1024, color: 'lo', label: 'INT 向量表 + BIOS 数据区', from: 'BIOS' },
        { name: 'mbr', start: 0x07c00, size: 512, color: 'boot', label: 'MBR（WiniBoot v1.0 Nov 1989）', from: 'hdc 扇区 0' }
      ] },
      procs: { upsert: [] },
      disk: { dev: 0x80, ah: null, lba: 0, chs: [0, 0, 1], count: 1, to: 0x7c00,
              note: 'BIOS INT 19h：扇区 0 → 0x7C00（不是 MBR 自己读的）' },
      vga: { lines: [''] }
    },
    {
      no: 1, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 1, endLine: 6 },
      what: 'MBR 开头把段与栈立起来：es=0、ss=0、sp=0x7C00，然后 ds=0x7C0（配合 CS 得到线性 0x7C00）。',
      why: '栈顶选 0x7C00 是因为代码本身就在 0x7C00 往上长，栈从它下面往下走，两者暂时不会撞。',
      cite: 'hdc:mbr.asm 1–6 行（b8 00 00 / 8e c0 / 8e d0 / bc 00 7c / b8 c0 07 / 8e d8）'
    },
    {
      no: 2, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 7, endLine: 8 },
      what: 'or dl,0x80 把引导盘号强制成 0x80（第一块硬盘）并存进 [0x0146]，后面读盘时再从那儿取回来。',
      why: 'BIOS 传进来的 DL 并不可靠（软盘引导时是 0x00，硬链路引导时可能被打乱），所以这一版干脆 or 上 0x80 认定硬盘。这也是本实验里"读的是 hdc 而不是软盘"的根据。',
      cite: 'hdc:mbr.asm 7–8 行（80 ca 80 / 88 16 46 01）；对照 facts.disk.dev=0x80'
    },
    {
      no: 3, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 9, endLine: 13 },
      what: '把自己从 0x7C00 复制到 0x0000:0x0600：si=0、di=0x0600、cx=0x100（256 字=512B）、cld、repnz movsb。',
      why: '0x7C00–0x7DFF 接下来要被当作读盘的缓冲区复用（帧 14 起 bx 又指回 0x7C00），所以代码先搬到 0x600 这个安全位置继续跑。这就是"引导链上每一环都要挪窝"的第一次出现。',
      cite: 'hdc:mbr.asm 9–13 行（be 00 00 / bf 00 06 / b9 00 01 / fc / f2 a5）'
    },
    {
      no: 4, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 14, endLine: 15 },
      what: 'bx=0x00F4、call #0x011F —— 调自己的一个子程序（打印/初始化例程，反汇编未逐条展开）。',
      cite: 'hdc:mbr.asm 14–15 行（bb f4 00 / e8 1f 01）',
      tag: 'inferred',
      why: '这条 call 的目标在 MBR 内部，本工具只登记了主线字节，没逐条解到 0x11F；帧里只说"调了自己的子程序"，不猜它具体干什么。'
    },
    {
      no: 5, phase: 'mbr',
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
      what: '被选中的就是这一项 16 字节：boot=0x00、起始 CHS(0,3,0)、type=0x81、结束 CHS(0x0F,0x26,0xCB)、LBA 起始=2、扇区数=0x0001E47E=124030。',
      why: 'type=0x81 是 MINIX/旧 Linux native 分区。LBA 起始 2 意味着分区从第 2 个扇区开始，所以分区内字节偏移 = 0x400 + N×1024 —— 磁盘面板上所有 hdc 偏移都由这一条推出来。',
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
      src: { file: 'hdc:mbr.asm', line: 32, endLine: 35 },
      what: 'bx=0x7C00、push bx、ax=0、es=0 —— 把读盘目的地定回 0x7C00（自己原来的位置）。',
      why: '覆盖自己也敢：此刻 MBR 已经复制到 0x600 在跑（帧 3），0x7C00 是空出来的缓冲区。下一环 Shoelace 正是被读到这里。',
      cite: 'hdc:mbr.asm 32–35 行（bb 00 7c / 53 / b8 00 00 / 8e c0）'
    },
    {
      no: 14, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 36 },
      what: 'mov ax,#0x0201 —— AH=02（读盘功能号）、AL=01（一次只读 1 个扇区）。',
      why: '所以 1024B 的分区引导块不是一次读进来的：第一扇区由 MBR 读，第二个扇区由 Shoelace 自己读（阶段 2 帧 19）。这条决定了后面几帧的扇区数。',
      cite: 'hdc:mbr.asm 36 行（b8 01 02）；image-analysis §5.4 步骤 3、§5.4 步骤 5'
    },
    {
      no: 15, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 37, endLine: 40 },
      what: '磁头/扇区/柱面与盘号全部从内存里取：si=es:[bx+1]、cl=es:[bx+2]、ch=es:[bx+3]、dl=[0x0146]。',
      why: '注意 es 已经是 0（帧 13），bx=0x7C00，所以 es:[bx+n] 就是 0x7C00 起那几个字节 —— 参数直接从被读进来的引导块头部拿，而不是硬编码 CHS。',
      cite: 'hdc:mbr.asm 37–40 行（26 8a 74 01 / 26 8a 4c 02 / 26 8a 6c 03 / 8a 16 46 01）'
    },
    {
      no: 16, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 41 },
      what: 'jmpf es:[0x004C] —— 把 INT 13h 的向量从 0:0x4C 取出来直接远跳，等效于调 INT 13h 读那 1 个扇区。',
      why: '整段 MBR 里没有一条 cd 13。绕开 int 就不用压标志位/查中断表，是 1989 年引导程序常见的省字节省时间写法；但语义上仍是"BIOS 读盘服务"。',
      cite: 'hdc:mbr.asm 41 行（26 ff 2e 4c 00）；全扇区扫描确认 0x00–0x1BD 内无 cd 13',
      disk: { dev: 0x80, ah: 0x02, lba: 2, chs: [0, 0, 3], count: 1, to: 0x7c00,
              note: '读分区第一个扇区（=分区引导块前半）→ 0x7C00' },
      focus: 'disk'
    },
    {
      no: 17, phase: 'mbr',
      src: { file: 'hdc:mbr.asm', line: 41 },
      what: '扇区 2 的 512B 落到 0x7C00，MBR 跳过去 —— 控制权交给 Shoelace，MBR 自己已被覆盖。',
      why: '链式引导的固定协议：每一环都把下一环放到 0x7C00 再跳。Image 里的 bootsect 之所以到死都以为自己在 0x7C00，就是被这条协议绑住的（它后面还要把自身搬到 0x90000）。',
      cite: 'docs/linux-0.11-image-analysis.md §5.4 步骤 3、§5.6',
      phys: { drop: ['mbr'], upsert: [
        { name: 'shoelace-1', start: 0x07c00, size: 512, color: 'boot', label: 'Shoelace 第一段（分区引导块前半）', from: 'hdc 0x400' }
      ] },
      focus: 'mem'
    }
  );
})();
