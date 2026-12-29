// 把"增量帧表"重放成一个完整的世界状态 State。
//
// 这是全项目唯一的一处逻辑，刻意写成查表 + if/switch：没有解析、没有回溯、
// 没有依赖图。渲染层只接受 buildState() 的产物，永远不自己算继承。
//
// 浏览器里作为普通 <script> 挂到 globalThis.L011；Node 里被 test/merge.test.mjs
// 直接 require，两边同一份代码。

(function (root) {
  'use strict';

  var L011 = root.L011 = root.L011 || {};

  var ROWS = 25;
  var COLS = 80;

  // task[] 槽位和进程 pid 是两条独立的身份线索。早期帧没有 slot
  // 时退回 pid，保证旧帧和新帧能在同一合并器里重放。
  L011.slotOf = function (p) { return p.slot ?? p.pid; };

  function pageChanges(before, after, slot, changed) {
    var keys = new Set(before.concat(after).map(function (p) { return p.l; }));
    keys.forEach(function (l) {
      var a = before.find(function (p) { return p.l === l; });
      var b = after.find(function (p) { return p.l === l; });
      var key = slot + '/' + l;
      if ((!a || !b || a.pa !== b.pa || a.pte !== b.pte) && !changed.includes(key)) changed.push(key);
    });
  }

  function emptyChanged() {
    return { mode: false, regs: [], phys: [], physDropped: [], procs: [], slots: [], pages: [], disk: false, vga: false, first: false };
  }

  function emptyState() {
    return {
      no: -1, phase: null, src: null, what: '', why: '', cite: '', tag: 'verified',
      mode: 'real', focus: null, memWindow: 'low',
      regs: {},
      phys: [],
      procs: [],
      current: null,
      disk: null,
      vga: { lines: blankLines(), cursor: { row: 0, col: 0 }, out: 0 },
      changed: emptyChanged(),
    };
  }

  function blankLines() {
    var a = [], i;
    for (i = 0; i < ROWS; i++) a.push('');
    return a;
  }

  function cloneRegion(r) {
    return { name: r.name, start: r.start, size: r.size, color: r.color, label: r.label, from: r.from, byStep: r.byStep };
  }

  function cloneProc(p) {
    var c = {};
    for (var k in p) c[k] = (p[k] && typeof p[k] === 'object') ? JSON.parse(JSON.stringify(p[k])) : p[k];
    return c;
  }

  // 锚点帧必须是全量的：这里把它读成一个完整 State，之后的帧才允许只写增量。
  function describe(s, frame) {
    s.tag = frame.tag || 'verified';
    s.cite = frame.cite || '';
    s.why = frame.why || '';
    s.action = frame.action || frame.what;
    s.transfer = frame.transfer || null;
    s.preferredView = frame.focus || s.preferredView || 'mem';
    s.review = !!frame.review;
    if (frame.savedUser) s.savedUser = shallow(frame.savedUser);
    else if ((frame.current !== undefined && frame.current !== s.current) || (frame.regs && frame.regs.CS === 15)) s.savedUser = null;
    s.evidence = frame.evidence || (s.tag === 'inferred' ? 'example'
      : frame.src && /^hdc:/.test(frame.src.file) ? 'bytes' : 'source');
  }

  function snapshot(frame) {
    var s = emptyState();
    s.no = frame.no;
    s.phase = frame.phase;
    s.mode = frame.mode || 'real';
    s.memWindow = frame.memWindow || 'low';
    s.focus = frame.focus || null;
    describe(s, frame);
    s.current = frame.current === undefined ? null : frame.current;
    if (frame.src) s.src = { file: frame.src.file, line: frame.src.line, endLine: frame.src.endLine };
    if (frame.what) s.what = frame.what;

    var k;
    for (k in (frame.regs || {})) s.regs[k] = frame.regs[k];

    var ups = (frame.phys && frame.phys.upsert) || [];
    for (var i = 0; i < ups.length; i++) s.phys.push(cloneRegion(ups[i]));
    sortPhys(s);

    var pu = (frame.procs && frame.procs.upsert) || [];
    for (var j = 0; j < pu.length; j++) s.procs.push(cloneProc(pu[j]));

    s.disk = !frame.disk || frame.disk === 'clear' ? null : shallow(frame.disk);

    if (frame.vga && frame.vga.lines) {
      for (var r = 0; r < Math.min(ROWS, frame.vga.lines.length); r++) s.vga.lines[r] = frame.vga.lines[r];
      var last = Math.min(ROWS, frame.vga.lines.length) - 1;
      s.vga.cursor = { row: last < 0 ? 0 : last, col: last < 0 ? 0 : frame.vga.lines[last].length };
      for (var q = 0; q < s.vga.lines.length; q++) s.vga.out += s.vga.lines[q].length;
    }
    s.changed = emptyChanged();
    s.changed.first = true;
    return s;
  }

  function shallow(o) {
    var c = {}, k;
    for (k in o) c[k] = o[k];
    return c;
  }

  function sortPhys(s) {
    s.phys.sort(function (a, b) { return a.start - b.start; });
  }

  function upsert(list, key, item) {
    for (var i = 0; i < list.length; i++) {
      if (list[i][key] === item[key]) {
        var merged = shallow(list[i]);
        for (var k in item) merged[k] = item[k];
        list[i] = merged;
        return false;                       // false = 更新，true = 新增
      }
    }
    list.push(item);
    return true;
  }

  function drop(list, key, names) {
    for (var i = list.length - 1; i >= 0; i--) {
      for (var j = 0; j < names.length; j++) if (list[i][key] === names[j]) { list.splice(i, 1); break; }
    }
  }

  function putChar(v, ch) {
    if (ch === '\n') { enterLine(v); return; }          // put 里可以带 \n，用来表达"换行后再写"
    if (ch === '\r') { v.cursor.col = 0; return; }      // 0.11 的 printk 串里大量用 "\n\r"
    if (v.cursor.col >= COLS) enterLine(v);
    var row = v.cursor.row;
    v.lines[row] = (v.lines[row].slice(0, v.cursor.col) + ch + v.lines[row].slice(v.cursor.col + 1)).slice(0, COLS);
    v.cursor.col++;
    v.out++;
  }

  function enterLine(v) {
    v.cursor.row++;
    v.cursor.col = 0;
    if (v.cursor.row >= ROWS) {
      v.lines.shift();
      v.lines.push('');
      v.cursor.row = ROWS - 1;
      v.scrolled = (v.scrolled || 0) + 1;
    }
  }

  // 一帧里的 vga 语义固定为「先 put 再 enter」，即 {put:'x', enter:true} = 打印 x 后换行；
  // 要"换行后再打印"就在 put 里写 \n（{put:'\n/# '}）。别在一帧里同时用 enter 和带 \n 的 put。
  function applyVga(s, vga) {
    var v = s.vga, moved = false, i;
    if (vga.cls) { v.lines = blankLines(); v.cursor = { row: 0, col: 0 }; v.out = 0; return true; }
    if (vga.lines) {                         // 只允许锚点帧用；非锚点帧出现就是帧表写错了
      v.lines = blankLines();
      for (i = 0; i < Math.min(ROWS, vga.lines.length); i++) v.lines[i] = vga.lines[i];
      v.cursor = { row: Math.max(0, vga.lines.length - 1), col: vga.lines.length ? vga.lines[vga.lines.length - 1].length : 0 };
      return true;
    }
    if (typeof vga.put === 'string') {
      for (i = 0; i < vga.put.length; i++) putChar(v, vga.put.charAt(i));
      moved = true;
    }
    if (vga.enter) { enterLine(v); moved = true; }
    return moved;
  }

  // 一帧补丁打到状态上。f 里没写的字段一律不动。
  function apply(s, f) {
    var ch = emptyChanged(), k, i;
    s.no = f.no;
    s.phase = f.phase;

    ch.mode = !!f.mode && f.mode !== s.mode;
    if (f.mode) s.mode = f.mode;
    if (f.memWindow) s.memWindow = f.memWindow;   // 视窗口是粘的：切到 16MB 后不回退
    // focus 是"本帧想去哪个面板"，一次性：不写就归 null，由 ui-tabs 按 changed 兜底。
    // 锚点的 focus 只作用于锚点自己那一帧（snapshot 里带过来）。
    s.focus = f.focus || null;
    describe(s, f);
    if (f.src) s.src = { file: f.src.file, line: f.src.line, endLine: f.src.endLine };
    if (f.what !== undefined) s.what = f.what;
    if (f.current !== undefined) s.current = f.current;

    if (f.regs) {
      for (k in f.regs) {
        if (s.regs[k] !== f.regs[k]) { s.regs[k] = f.regs[k]; ch.regs.push(k); }
      }
    }

    if (f.phys) {
      if (f.phys.drop) { drop(s.phys, 'name', f.phys.drop); }
      var ups = f.phys.upsert || [];
      for (i = 0; i < ups.length; i++) {
        var copy = cloneRegion(ups[i]);
        upsert(s.phys, 'name', copy);
        ch.phys.push(copy.name);              // 新增与改写都要重新生长/闪烁
      }
      if (f.phys.drop) ch.physDropped = f.phys.drop.slice();
      sortPhys(s);
    }

    if (f.procs) {
      if (f.procs.drop) {
        for (i = 0; i < s.procs.length; i++) {
          if (f.procs.drop.indexOf(s.procs[i].pid) >= 0) {
            var droppedSlot = L011.slotOf(s.procs[i]);
            pageChanges(s.procs[i].pages || [], [], droppedSlot, ch.pages);
            if (ch.slots.indexOf(droppedSlot) < 0) ch.slots.push(droppedSlot);
          }
        }
        drop(s.procs, 'pid', f.procs.drop);
      }
      var pu = f.procs.upsert || [];
      for (i = 0; i < pu.length; i++) {
        var pc = cloneProc(pu[i]);
        var pid = pc.pid;
        var previous = s.procs.find(function (p) { return p.pid === pid; });
        var slot = pc.slot ?? (previous ? L011.slotOf(previous) : pid);
        // A new occupant never inherits the previous process's mappings.
        var occupant = s.procs.find(function (p) { return L011.slotOf(p) === slot; });
        if (occupant && occupant.pid !== pid) drop(s.procs, 'pid', [occupant.pid]);
        if (pc.pages || (occupant && occupant.pid !== pid)) {
          pageChanges(occupant && occupant.pages || [], pc.pages || [], slot, ch.pages);
        }
        upsert(s.procs, 'pid', pc);
        ch.procs.push(pid);
        if (ch.slots.indexOf(slot) < 0) ch.slots.push(slot);
      }
    }

    if (f.disk === 'clear') { s.disk = null; ch.disk = true; }
    else if (f.disk) {
      // An operation starts a fresh record. A patch with no op only
      // changes fields of the same operation.
      s.disk = Object.assign({}, f.disk.op ? null : s.disk, f.disk);
      ch.disk = true;
    }

    if (f.vga) ch.vga = applyVga(s, f.vga);

    s.changed = ch;
    return s;
  }

  function indexOfNo(frames, no) {
    if (frames[no] && frames[no].no === no) return no;
    for (var i = 0; i < frames.length; i++) if (frames[i].no === no) return i;
    return -1;
  }

  function anchorIndex(frames, to) {
    for (var i = to; i >= 0; i--) if (frames[i].anchor) return i;
    return 0;
  }

  function buildState(frames, no) {
    var at = indexOfNo(frames, no);
    if (at < 0) throw new Error('没有步号 ' + no + '（共 ' + frames.length + ' 帧）');
    var start = anchorIndex(frames, at);
    var s = snapshot(frames[start]);
    for (var i = start + 1; i <= at; i++) apply(s, frames[i]);
    return s;
  }

  L011.memoryWindow = function (regions, top) {
    var clipped = [], end = 0, bytes = 0;
    regions.forEach(function (region) {
      var start = Math.max(0, region.start);
      var size = Math.min(top, region.start + region.size) - start;
      if (size > 0) clipped.push(Object.assign({}, region, { start: start, size: size }));
    });
    clipped.sort(function (a, b) { return a.start - b.start; });
    clipped.forEach(function (r) {
      bytes += Math.max(0, r.start + r.size - Math.max(end, r.start));
      end = Math.max(end, r.start + r.size);
    });
    return { regions: clipped, bytes: bytes };
  };

  L011.emptyState = emptyState;
  L011.snapshot = snapshot;
  L011.apply = apply;
  L011.buildState = buildState;
  L011.ROWS = ROWS;
  L011.COLS = COLS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
