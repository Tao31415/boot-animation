// 帧表自检：载入即在 console 输出，也可在 Node 里跑（tools/check.mjs 或直接 require）。
// 断言清单见 spec:impl §七。这里刻意不用任何测试框架：一个 assert + 一个 failures 数组。

(function (root) {
  'use strict';
  var L011 = root.L011 = root.L011 || {};
  var FACTS = L011.FACTS || root.L011_FACTS;
  var SOURCES = root.L011_SOURCES || (L011.FACTS && {});

  var failures = [];
  function assert(cond, msg) { if (!cond) failures.push(msg); }

  // V3 的重叠白名单：这些是真实的"同址二次利用"，不是 bug（spec:design §十 风险 3）
  var OVERLAP_OK = [
    // MBR/setup/head 时代：新区域盖在已经执行完的旧区域上
    ['bootsect@0x90000', 'boot-param'],          // setup 把 BIOS 探参写进已废弃的 bootsect
    ['system@0x00000', 'pg_dir'],                // 页目录盖在 system 镜像头部（head.s 注释明说会被页表覆盖）
    ['system@0x00000', 'pg0-pg3'],               // 4 张页表同上，占 .org 强制的 0x1000–0x4FFF
    ['system@0x00000', 'int-vector'],            // system 搬到 0 起，物理盖住 IVT/BIOS 数据区
    ['system@0x00000', 'bios-data'],
    ['system@0x00000', 'mbr-reloc'],
    ['kernel-text', 'pg_dir'], ['kernel-text', 'pg0-pg3'], ['kernel-text', 'boot-param'],
    // mem_map[] 是 .bss 里的一个数组（System.map 0x1f660），整段被 kernel-bss 包着 —— 同址二次利用
    ['kernel-bss', 'mem-map'],
    // Shoelace 第二扇区刻意落在 0x7DFE：与第一扇区末尾的 0x55AA 签名重叠 2 字节
    ['shoelace-1', 'shoelace-2']
  ];
  function overlapAllowed(a, b) {
    for (var i = 0; i < OVERLAP_OK.length; i++) {
      var w = OVERLAP_OK[i];
      if ((a === w[0] && b === w[1]) || (a === w[1] && b === w[0])) return true;
      if (a.indexOf(w[0]) === 0 && b.indexOf(w[1]) === 0) return true;
      if (b.indexOf(w[0]) === 0 && a.indexOf(w[1]) === 0) return true;
    }
    return false;
  }

  function codeOf(file, text) {
    var marks = /(\.s|\.asm)$/.test(file) ? ['!', '/*'] : ['//', '/*'];
    var cut = -1;
    for (var i = 0; i < marks.length; i++) {
      var at = text.indexOf(marks[i]);
      if (at >= 0 && (cut < 0 || at < cut)) cut = at;
    }
    return (cut < 0 ? text : text.slice(0, cut)).replace(/\s+/g, ' ').trim();
  }

  function run() {
    failures.length = 0;
    var t0 = Date.now();
    var frames = L011.STEPS || [];

    // V1 连续性 + 每阶段一个锚点且是首帧
    assert(frames.length === 320, 'V1 帧数 ' + frames.length + '，应为 320');
    var anchors = {}, lastNo = -1;
    for (var i = 0; i < frames.length; i++) {
      assert(frames[i].no === i, 'V1 帧 ' + i + ' 的 no=' + frames[i].no + '，必须等于下标');
      assert(frames[i].no === lastNo + 1, 'V1 帧 ' + i + ' 步号不连续');
      lastNo = frames[i].no;
      var ph = frames[i].phase;
      assert(!!L011.phaseOf(ph), 'V1 帧 ' + i + ' 的 phase=' + ph + ' 不在 phases.js 里');
      if (frames[i].anchor) {
        assert(anchors[ph] === undefined, 'V1 阶段 ' + ph + ' 有第二个锚点（帧 ' + i + '）');
        anchors[ph] = i;
      }
    }
    L011.PHASES.forEach(function (phase) {
      var k = phase.key;
      var first = frames.findIndex(function (f) { return f.phase === k; });
      assert(first === anchors[k], 'V1 阶段 ' + k + ' 的锚点不在该阶段第一帧');
    });
    var seenPhase = [], order = [];
    frames.forEach(function (f) { if (seenPhase.indexOf(f.phase) < 0) { seenPhase.push(f.phase); order.push(f.phase); } else { assert(f.phase === seenPhase[seenPhase.length - 1], 'V1 阶段 ' + f.phase + ' 被打断（帧序不连续）'); } });
    var wantOrder = L011.PHASES.map(function (p) { return p.key; });
    assert(order.join(',') === wantOrder.join(','), 'V1 阶段顺序与 phases.js 不符：' + order.join(','));

    // V2 源码行对得上
    for (i = 0; i < frames.length; i++) {
      var f = frames[i], src = f.src || {};
      var S = SOURCES[src.file];
      if (!S) { assert(false, 'V2 帧 ' + f.no + ' 引用了不存在的源码文件 ' + src.file); continue; }
      var line = S.lines[(src.line || 1) - S.firstLine];
      assert(line !== undefined, 'V2 帧 ' + f.no + '：' + src.file + ':' + src.line + ' 越界（文件只有 ' + S.lines.length + ' 行）');
      if (src.expect !== undefined && line !== undefined) {
        assert(codeOf(src.file, line) === String(src.expect).replace(/\s+/g, ' ').trim(),
          'V2 帧 ' + f.no + '：' + src.file + ':' + src.line + ' 实得「' + codeOf(src.file, line) + '」期望「' + src.expect + '」');
      }
      if (src.endLine !== undefined) assert(src.endLine >= src.line && src.endLine < S.firstLine + S.lines.length,
        'V2 帧 ' + f.no + '：源码结束行越界');
    }

    // Structural failures can make subsequent lookups unsafe.
    if (failures.length) return report(frames, t0);
    // Each state is rebuilt independently, then reused by read-only checks.
    var states = frames.map(function (f) { return L011.buildState(frames, f.no); });
    function at(n) { return states[n]; }
    var TOP = FACTS ? FACTS.mem.MEM_WINDOW_ALL : 0x1000000;
    var prevRegs = null;
    for (i = 0; i < frames.length; i++) {
      var st = at(i);
      for (var a = 0; a < st.phys.length; a++) {
        var ra = st.phys[a];
        assert(ra.size > 0, 'V3 帧 ' + i + '：区域 ' + ra.name + ' size=' + ra.size);
        assert(ra.start + ra.size <= TOP, 'V3 帧 ' + i + '：' + ra.name + ' 越过视窗口上界');
        for (var b = a + 1; b < st.phys.length; b++) {
          var rb = st.phys[b];
          var hit = ra.start < rb.start + rb.size && rb.start < ra.start + ra.size;
          if (hit) assert(overlapAllowed(ra.name, rb.name),
            'V3 帧 ' + i + '：' + ra.name + '(0x' + ra.start.toString(16) + '+' + ra.size + ') 与 ' +
            rb.name + '(0x' + rb.start.toString(16) + '+' + rb.size + ') 重叠且不在白名单');
        }
      }
      if (prevRegs && !st.changed.first) {
        Object.keys(prevRegs).forEach(function (k) {
          assert(st.regs[k] !== undefined, 'V4 帧 ' + i + '：寄存器 ' + k + ' 消失了（值应一直继承）');
        });
      }
      prevRegs = st.regs;
      assert([null, undefined, 'mem', 'vmem', 'disk', 'vga'].indexOf(st.focus) >= 0, 'V7 帧 ' + i + '：focus=' + st.focus);
      assert(['verified', 'inferred'].indexOf(st.tag) >= 0, 'V7 帧 ' + i + '：tag=' + st.tag);
      assert(['real', 'prot', 'prot+pg'].indexOf(st.mode) >= 0, 'V7 帧 ' + i + '：mode=' + st.mode);
      assert(['low', 'all'].indexOf(st.memWindow) >= 0, 'V7 帧 ' + i + '：memWindow=' + st.memWindow);
      assert(['source', 'record', 'bytes', 'example'].includes(st.evidence), 'V7 证据分类 ' + i);
      if (st.tag === 'inferred' || st.evidence === 'example') assert(!!st.cite.trim(), 'V7 帧 ' + i + '：inferred 却没写 cite');
    }

    // V9 锚点不许"少写即删除"：上一帧还在的区域，要么这一帧还在，要么该锚点显式 drop 过
    for (i = 1; i < frames.length; i++) {
      if (!frames[i].anchor) continue;
      var before = at(i - 1).phys.map(function (r) { return r.name; });
      var after = at(i).phys.map(function (r) { return r.name; });
      var dropped = (frames[i].phys && frames[i].phys.drop) || [];
      before.forEach(function (n) {
        assert(after.indexOf(n) >= 0 || dropped.indexOf(n) >= 0,
          'V9 帧 ' + i + '（阶段 ' + frames[i].phase + ' 锚点）：区域 ' + n + ' 消失了，但锚点没显式 drop 它');
      });
    }

    // V5 磁盘帧的 block / lba 必须落在这颗盘实测过的布局里，且与所引 inode 的 zone 表对得上
    var D = FACTS && FACTS.disk, FS = FACTS && FACTS.fs;
    if (D && FS) {
      var data = D.layout[D.layout.length - 1];
      assert(data.blockTo === FACTS.superblock.s_nzones - 1 &&
        data.bytes === (data.blockTo - data.blockFrom + 1) * D.blockSize &&
        data.off + data.bytes <= D.bytes, 'V5 MINIX 数据区边界错误');
      var recs = {};
      [['rootInode', FACTS.rootInode], ['imageInode', FACTS.imageInode], ['shInode', FACTS.shInode],
        ['binDir', FACTS.binDir && FACTS.binDir.inode]].forEach(function (e) { if (e[1]) recs[e[1].ino] = e[1]; });
      if (FACTS.helloExec) recs[FACTS.helloExec.inode.ino] = FACTS.helloExec.inode;
      var treeZone = {};
      (FACTS.tree || []).forEach(function (e) { (treeZone[e.ino] || (treeZone[e.ino] = [])).push(e.zone0); });
      var metaLo = 1, metaHi = data.blockFrom - 1;   // 超级块 + imap + zmap + inode 表
      for (i = 0; i < frames.length; i++) {
        var dd = at(i).disk;
        if (!dd) continue;
        if (dd.op === 'bios' && [0, 8, 0x15].includes(dd.ah)) {
          assert(['to','lba','count','chs','sector'].every(function (key) { return !(key in dd); }), 'V5 非传输操作带地址 ' + i);
        }
        if (dd.dev === 0 && dd.ah === 2) {
          var c = dd.chs;
          assert(c && dd.sector === dd.lba + 1 && dd.sector === (c[0] * 2 + c[1]) * 18 + c[2], 'V5 软盘 CHS/LBA ' + i);
        }
        if (dd.op === 'buffer') assert(dd.dev === undefined && dd.kernelDev === 0x0301, 'V5 内核设备号 ' + i);
        if (dd.lba !== undefined && dd.dev !== 0) assert(Number.isInteger(dd.lba) && dd.lba >= 0 &&
          (dd.lba + (dd.count ?? 1)) * D.sectorSize <= D.bytes,
          'V5 帧 ' + i + '：lba ' + dd.lba + ' 换算出的偏移出了这颗盘（' + D.bytes + 'B）');
        if (dd.block === undefined) continue;
        var bk = dd.block;
        assert(dd.lba === 2 + 2 * bk, 'V5 分区块与 LBA 不符 ' + i);
        assert(Number.isInteger(bk) && bk >= 0 && bk + Math.ceil((dd.count ?? 2) / 2) <= FACTS.superblock.s_nzones, 'V5 帧 ' + i + '：block ' + bk + ' 越界');
        var ok = (bk >= metaLo && bk <= metaHi);
        var rec = dd.inode !== undefined ? recs[dd.inode] : null;
        if (!ok && rec) {
          ok = (rec.zones || []).indexOf(bk) >= 0 || rec.ind === bk ||
            ((rec.indZones || []).indexOf(bk) >= 0);
        }
        if (!ok && dd.inode !== undefined && treeZone[dd.inode]) ok = treeZone[dd.inode].indexOf(bk) >= 0;
        assert(ok, 'V5 帧 ' + i + '：block ' + bk + '（镜像 0x' + (0x400 + bk * 1024).toString(16) +
          '）既不是元数据区，也不属于 inode ' + dd.inode + ' 的任何 zone');
      }
    }

    // V6 关键实值抽查
    assert(at(0).regs.CS === 0x07c0 && at(0).regs.IP === 0, 'V6 帧 0：应为 CS=0x7C0 IP=0');
    var stk = frames.map(function (f) { return f.no; }).filter(function (n) {
      var r = at(n).regs; return r.SS === 0x9000 && r.SP === 0xff00;
    })[0];
    assert(stk !== undefined, 'V6 没有任何一帧的栈是 bootsect 的 0x9000:0xFF00（bootsect.s:61-62）');
    if (stk !== undefined) assert(L011.phaseOf(frames[stk].phase) && frames[stk].phase === 'bootsect',
      'V6 帧 ' + stk + '：出现 0x9000:0xFF00 的阶段应是 bootsect，实为 ' + frames[stk].phase);
    var setupEnd = frames.map(function (f) { return f.no; }).filter(function (n) { return at(n).mode === 'prot'; })[0];
    assert(setupEnd !== undefined, 'V6 没有任何一帧进入保护模式');
    if (setupEnd !== undefined) {
      var se = at(setupEnd);
      assert((se.regs.CR0 & 1) === 1, 'V6 帧 ' + setupEnd + '：CR0.PE 应为 1');
      assert(se.regs.DS !== 0x0010 && se.regs.SS !== 0x0010,
        'V6 帧 ' + setupEnd + '：刚开 PE 时 DS/SS 不该已经是 GDT 选择子 0x10（setup 注释：we do no register set-up）');
    }
    var pged = frames.map(function (f) { return f.no; }).filter(function (n) { return at(n).mode === 'prot+pg'; })[0];
    assert(pged !== undefined && (at(pged).regs.CR0 & 0x80000000) !== 0, 'V6 没有一帧开分页或 CR0.PG 未置位');
    var last = at(frames.length - 1);
    assert(last.vga.lines.join('\n').indexOf('Hello, world') >= 0, 'V6 末帧 VGA 没有 Hello, world');
    if (FACTS) {
      assert(FACTS.mem.MEMORY_END === 0x1000000, 'V6 facts.memory_end 应为 16MB');
      assert(FACTS.imageInode.size === 125440, 'V6 facts /Image i_size 变了');
      // 容器实跑与静态取证钉住的事实（见 docs/superpowers/notes/2026-09-20-*.md）
      var hx = FACTS.helloExec;
      assert(FACTS.helloPath === '/usr/root/hello' && hx && hx.inode.ino === 2 && hx.inode.size === 20591,
        'V6 facts.helloExec 不再是实测的 /usr/root/hello（ino 2、20591B）');
      assert(hx && hx.exec.a_text === 12288 && hx.exec.a_data === 4096 && hx.exec.a_bss === 0 &&
        hx.exec.a_entry === 0 && hx.N_TXTOFF === 1024, 'V6 hello 的 a.out 头与实测不符');
      assert(FACTS.bitmap && FACTS.bitmap.freeZones === 39065 && FACTS.bitmap.freeInodes === 19520,
        'V6 位图推导不再是实跑测到的 39065/62000 空闲块、19520/20666 空闲节点');
    }
    // 屏幕必须是实跑测到的那 9 行里的关键几句（少一行就是帧时序又错位了）
    assert(last.vga.lines[8] === '[/usr/root]# hello' && last.vga.lines[9] === 'Hello, world!' &&
      last.vga.cursor.row === 10 && last.vga.cursor.col === 0, 'V6 末屏命令、输出或换行位置不符');
    assert(JSON.stringify(at(279).vga) === JSON.stringify(at(280).vga), 'V6 hello 锚点丢失命令或光标');
    assert(at(263).vga.lines[8] === '[/usr/root]# ' && at(268).vga.cursor.col === 13 &&
      at(269).vga.out - at(268).vga.out === 3, 'V6 提示符与键盘回显边界错误');
    var scr = last.vga.lines.join('\n');
    ['Loading system ...', 'Partition table ok.', '39065/62000 free blocks', '19520/20666 free inodes',
      '3450 buffers = 3532800 bytes buffer space', 'Free mem: 12582912 bytes', ' Ok.', '[/usr/root]#',
      'Hello, world!'].forEach(function (t) {
        assert(scr.indexOf(t) >= 0, 'V6 末帧屏幕缺实跑测到的这一行：' + t);
      });
    assert(scr.indexOf('Unexpected HD interrupt') < 0,
      'V6 末帧出现了 QEMU 特有的 spurious 中断行，动画按 Bochs 口径不该有');

    // V10 两条"自检查不到的值错"里最容易复发的两类：
    //   (a) 顶栏 mode 与 CR0 的 PE/PG 位必须一致 —— 锚点漏写 mode 会静默退回实模式（merge.js 对锚点是整体快照）；
    //   (b) current 是 task[] 槽位号（fork.c:136-148），必须能在 procs 里查到（proc 以 slot 为主键，老帧退回 pid）。
    for (i = 0; i < frames.length; i++) {
      var st2 = at(i), cr0 = st2.regs.CR0;
      if (cr0 !== undefined) {
        var want = (cr0 & 0x80000000) ? 'prot+pg' : ((cr0 & 1) ? 'prot' : 'real');
        assert(st2.mode === want, 'V10 帧 ' + i + '：CR0=0x' + (cr0 >>> 0).toString(16) +
          ' 应是 mode=' + want + '，实为 ' + st2.mode);
      }
      if (st2.current !== null) {
        var running = st2.procs.find(function (p) { return L011.slotOf(p) === st2.current; });
        assert(!running || !/^UNINT/.test(running.state), 'V10 帧 ' + i + '：未就绪的子任务正在执行');
        var keys = st2.procs.map(L011.slotOf);
        assert(new Set(keys).size === keys.length, 'V10 帧 ' + i + '：重复槽位');
        assert(keys.indexOf(st2.current) >= 0,
          'V10 帧 ' + i + '：current=' + st2.current + ' 在 procs 的槽位表 [' + keys.join(',') + '] 里查不到');
      }
    }

    var fork = frames.findIndex(function (f) { return f.src.file === 'init/main.c' && f.src.line === 138; });
    var pause = frames.findIndex(function (f) { return f.src.file === 'init/main.c' && f.src.line === 148; });
    assert(fork > 0 && fork < pause, 'V10 父进程应先 fork 再 pause');
    assert(at(188).regs.EFLAGS === at(187).regs.EFLAGS && at(296).regs.EAX === 0, 'V10 回看或子任务现场错误');

    var fault = at(315);
    var hello = at(317).procs.find(function (p) { return p.pid === 6; });
    assert(fault.savedUser && fault.regs.CR2 === fault.current * 0x4000000 + fault.savedUser.EIP &&
      fault.regs.CR2 >>> 22 === 64, 'V6 缺页线性地址或目录项错误');
    assert(hello && hello.pages.some(function (p) { return p.l === 0 && p.pte === (p.pa | 7); }),
      'V6 正文首页没有正确挂回');

    return report(frames, t0);
  }

  function report(frames, t0) {
    // V8 includes one complete independent replay and all assertions.
    var ms = Date.now() - t0;
    assert(ms < 900, 'V8 ' + frames.length + ' 帧全量重放耗时 ' + ms + 'ms，超过 900ms 预算');

    var msg = 'L011 verify: ' + frames.length + ' 帧 · 10 组断言 · ' + failures.length + ' 项失败（' + ms + 'ms）';
    if (failures.length) {
      failures.forEach(function (x) { (console.error || console.log)(' ✗ ' + x); });
      console.error(msg);
    } else console.log('✓ ' + msg);
    L011.verify = { failures: failures, frames: frames.length, ms: ms };
    return failures;
  }

  L011.runVerify = run;
  if (typeof document !== 'undefined') run();          // 浏览器里载入即跑；Node 由 tools/check.mjs 显式调用
})(typeof globalThis !== 'undefined' ? globalThis : this);
