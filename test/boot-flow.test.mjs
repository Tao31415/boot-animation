// 不依赖 DOM 的跨阶段回归。浏览器专属的面板显示检查在 tools/review-desktop.js。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');

globalThis.window = globalThis;
const tags = read('index.html')
  .match(/<script src="(js\/[^"]+)"><\/script>/g)
  .map(s => /src="([^"]+)"/.exec(s)[1]);
for (const rel of tags) {
  if (rel.startsWith('js/player.js') || rel.startsWith('js/ui-')) continue;
  (0, eval)(read(rel));
}

const L = globalThis.L011;
const at = n => L.buildState(L.STEPS, n);
const current = s => s.procs.find(p => L.slotOf(p) === s.current);

test('关键步的 current 使用 task[] 槽位并保留 PID', () => {
  assert.equal(current(at(264)).pid, 4);
  assert.equal(current(at(317)).pid, 6);
  assert.equal(L.slotOf(current(at(317))), 4);
});

test('hello 阶段锚点保留命令行快照', () => {
  assert.deepEqual(at(280).vga.lines, at(279).vga.lines);
  assert.deepEqual(at(280).vga.cursor, at(279).vga.cursor);
  assert.deepEqual(at(319).vga.lines.slice(8, 10), ['[/usr/root]# hello', 'Hello, world!']);
});

test('槽位复用时按 PID 删除并记录变化槽位', () => {
  const s = at(258);
  assert.equal(s.procs.some(p => p.pid === 2), false);
  assert.equal(s.procs.some(p => L.slotOf(p) === 2 && p.pid === 4), false);
  const changed = L.apply(L.buildState(L.STEPS, 257), L.STEPS.find(f => f.no === 258)).changed;
  assert.deepEqual(changed.slots, [2, 1, 3]);
});

test('task identity survives partial updates and slot reuse discards the old pages', () => {
  for (const [n, slot, pid] of [[263, 2, 4], [264, 2, 4], [296, 4, 6], [317, 4, 6]]) {
    assert.equal(at(n).current, slot);
    assert.equal(current(at(n)).pid, pid);
  }
  const s = at(264);
  L.apply(s, {no: 265, procs: {upsert: [{pid: 4, state: 'WAIT'}]}});
  assert.equal(current(s).state, 'WAIT');
  assert.deepEqual(s.changed.slots, [2]);
  L.apply(s, {no: 266, procs: {upsert: [{pid: 12, slot: 2, name: 'new'}]}});
  assert.equal(current(s).pid, 12);
  assert.equal(current(s).pages, undefined);
  assert.equal(s.procs.some(p => p.pid === 4), false);
  assert.deepEqual(at(319).vga.cursor, {row: 10, col: 0});
});

test('disk operations use independent addresses, controllers and units', () => {
  for (const [n, lba] of [[26,1320],[28,80],[29,34642],[30,34656]]) {
    assert.equal(at(n).disk.lba, lba);
    assert.equal(at(n).disk.lba, 2 + 2 * at(n).disk.block);
  }
  assert.equal(at(22).disk.chs, undefined);
  assert.equal(at(37).disk.block, undefined);
  for (const [n, lba] of [[56,1],[66,5],[67,18],[68,36],[69,126]]) {
    const d = at(n).disk;
    assert.equal(d.dev, 0);
    assert.equal(d.lba, lba);
    const [c,h,s] = d.chs;
    assert.equal((c * 2 + h) * 18 + s - 1, lba);
    assert.equal(d.sector, lba + 1);
  }
  for (const n of [58,59,79]) {
    for (const key of ['count','lba','chs','to','sector']) assert.equal(at(n).disk[key], undefined);
  }
  for (const n of [242,243,247,249,299,301,302,316]) {
    assert.equal(at(n).disk.kernelDev, 0x301);
    assert.equal(at(n).disk.dev, undefined);
  }
});

test('independent floppy boot and per-step evidence', () => {
  assert.equal(at(42).regs.CS * 16 + at(42).regs.IP, 0x7c00);
  for (const n of [42,48,69,72]) assert.ok(!at(n).phys.some(r => /mbr|shoelace|image@/i.test(r.name)));
  assert.equal(at(48).tag, 'inferred');
  for (const f of L.STEPS) {
    const s = at(f.no);
    assert.ok(['record','bytes','source','example'].includes(s.evidence));
    if (s.tag === 'inferred') assert.ok(f.cite?.trim());
  }
});

test('recorded x86 instructions, fields and relative target', () => {
  const asm = file => window.L011_SOURCES['hdc:' + file + '.asm'].lines.join('\n');
  const mbr = asm('mbr');
  assert.match(mbr, /0x0020 +f2 a5 +repne movsw/i);
  assert.match(mbr, /0x0025 +e8 1f 01 +call #0x0147/i);
  for (const [i,reg] of ['dh','cl','ch'].entries()) assert.ok(mbr.includes('mov  ' + reg + ', es:[si+0x0' + (i+1) + ']'));
  assert.match(asm('shoelace'), /f6 c2 80 +test dl/i);
  assert.equal(at(19).disk.to, undefined);
  assert.equal(at(38).phys.some(r => r.name === 'image-bootsect'), false);
});

test('source reviews preserve the live register state and do not replay sti', () => {
  for (const [first,last] of [[122,132],[188,203]]) {
    for (let n = first; n <= last; n++) {
      assert.deepEqual(at(n).regs, at(first-1).regs, 'step ' + n);
      assert.equal(at(n).review, true);
    }
  }
  assert.equal(at(187).regs.EFLAGS & 0x200, 0x200);
  assert.equal(at(204).regs.EFLAGS, at(187).regs.EFLAGS);
  assert.equal(at(51).regs.SS, 0x7c0);
  assert.equal(at(52).regs.SS, 0x9000);
});

test('main forks before parent pause, child returns with zero', () => {
  const initOrder = [132,133,134,135,136,137,138,148].map(line =>
    L.STEPS.findIndex(f => f.src.file === 'init/main.c' && f.src.line === line && !f.review));
  assert.ok(initOrder.every((n,i) => n >= 0 && (!i || n > initOrder[i-1])), initOrder.join(','));
  assert.equal(at(223).regs.EAX, 1);
  assert.equal(at(227).regs.EAX, 0);
  assert.equal(current(at(227)).pid, 1);
  for (const f of L.STEPS) if (at(f.no).current != null) {
    assert.doesNotMatch(current(at(f.no)).state, /^UNINT/, 'step ' + f.no);
  }
});

test('system call transitions use the live task and kernel selectors', () => {
  for (let n = 241; n <= 256; n++) assert.equal(current(at(n)).pid, 2);
  for (let n = 260; n <= 263; n++) assert.equal(current(at(n)).pid, 4);
  assert.equal(current(at(233)).tty, -1);
  assert.equal(current(at(261)).tty, -1);
  assert.equal(current(at(262)).tty, 0);
  assert.equal(at(280).regs.EAX, 2);
  assert.match(at(294).procs.find(p => p.pid === 6).state, /^RUN/);
  assert.equal(at(295).regs.EAX, 6);
  assert.equal(at(296).regs.EAX, 0);
  for (const n of [239,245,262,280,294,297,313,318,319]) {
    assert.equal(at(n).regs.CS, 8, 'CS step ' + n);
    assert.equal(at(n).regs.SS, 16, 'SS step ' + n);
  }
  assert.equal(at(297).savedUser.CS, 15);
  assert.equal(at(318).regs.EBX, 1);
  assert.match(at(318).what, /tty_write\(0,/);
});

test('argument page survives iret and text arrives at the correct linear address', () => {
  for (let n = 310; n <= 317; n++) assert.ok(current(at(n)).pages.some(p => p.l === 0x3fff), 'argv ' + n);
  assert.equal(at(314).regs.EIP, 0);
  assert.equal(at(314).regs.ESP, 0x3ffffc8);
  assert.equal(at(315).regs.CR2, 0x10000000);
  assert.equal(at(315).regs.CR2 >>> 22, 64);
  assert.equal(at(315).regs.CS, 8);
  assert.equal(at(315).savedUser.EIP, 0);
  assert.equal(at(316).disk.block, L.FACTS.helloExec.inode.zones[1]);
  assert.equal(current(at(316)).pages.some(p => p.l === 0), false);
  const text = current(at(317)).pages.find(p => p.l === 0);
  assert.equal(text.pte, text.pa | 7);
  assert.deepEqual(at(317).changed.pages, ['4/0']);
});

test('page pool allocates downwards, clipped regions and union coverage agree', () => {
  const pool = n => at(n).phys.find(r => r.name === 'free-pages');
  assert.equal(pool(212).start, 0x400000);
  assert.equal(pool(212).start + pool(212).size, 0xfff000);
  assert.equal(pool(282).size, pool(281).size - 4096);
  const low = L.memoryWindow(at(186).phys, 0x100000);
  assert.ok(low.regions.every(r => r.start >= 0 && r.start + r.size <= 0x100000));
  assert.equal(low.regions.some(r => r.name === 'free-pages'), false);
  const clipped = L.memoryWindow([{start:-1,size:5},{start:3,size:2},{start:6,size:5}], 8);
  assert.equal(clipped.bytes, 7);
  assert.deepEqual(clipped.regions.map(r => r.size), [4,2,2]);
});

test('animation keys describe real mode and page transitions', () => {
  for (const n of [105,144]) {
    assert.equal(at(n).changed.mode, true);
    assert.equal(at(n+1).changed.mode, false);
  }
  assert.deepEqual(at(310).changed.pages, ['4/16383']);
  assert.deepEqual(at(314).changed.pages, []);
  assert.deepEqual(at(317).changed.pages, ['4/0']);
  assert.deepEqual(at(48).transfer, {from:0x7c00,to:0x90000,bytes:512});
  for (let n=84;n<=91;n++) assert.deepEqual(at(n).transfer, {from:(n-83)*65536,to:(n-84)*65536,bytes:65536});
});

test('init and its children inherit the boot address space until exec', () => {
  const vm = current(at(172)).vm;
  for (let n = 172; n < 320; n++) {
    for (const p of at(n).procs) {
      if (p.pid <= 1 || (p.pid === 2 && n < 253) || (p.pid === 4 && n < 263)) {
        assert.deepEqual(p.vm, vm, 'step ' + n + ' pid ' + p.pid);
      }
    }
  }
  assert.equal(current(at(253)).vm, null);
  assert.deepEqual(current(at(254)).vm, L.shellVM);
  assert.equal(vm.bss.start + vm.bss.size, 0x22f50);
  assert.equal(vm.stack.top - vm.stack.size, 0x20e80);
  const [parent, child] = at(221).procs;
  assert.equal(at(221).src.file, 'mm/memory.c');
  assert.equal(at(221).src.line, 177);
  for (const page of child.pages) {
    const original = parent.pages.find(p => p.l === page.l);
    assert.equal(original.pte & 2, 2);
    assert.equal(page.pte, original.pte & ~2);
  }
});

test('the shell writes the entire prompt before keyboard echo begins', () => {
  for (let n = 263; n < 269; n++) {
    assert.equal(at(n).vga.lines[8], '[/usr/root]# ');
    assert.deepEqual(at(n).vga.cursor, { row: 8, col: 13 });
  }
  assert.equal(at(269).vga.out - at(268).vga.out, 3);
  assert.equal(at(269).vga.lines[8], '[/usr/root]# hel');
  assert.equal(at(271).vga.out, 170);
});

test('idle does not keep read arguments from the waiting shell', () => {
  for (let n = 267; n <= 272; n++) {
    assert.equal(at(n).current, 0);
    assert.equal(at(n).regs.ECX, null);
    assert.equal(at(n).regs.EDX, null);
  }
  assert.equal(at(273).regs.ECX, at(264).regs.ECX);
  assert.equal(at(273).regs.EDX, at(264).regs.EDX);
});

test('the MINIX data range ends before s_nzones, excluding trailing partition space', () => {
  const {disk, superblock} = L.FACTS;
  const data = disk.layout.at(-1);
  assert.equal(data.blockTo, superblock.s_nzones - 1);
  for (const part of disk.layout.filter(p => p.blockFrom != null)) {
    assert.equal(part.off, disk.partLbaStart * disk.sectorSize + part.blockFrom * disk.blockSize);
    assert.equal(part.bytes, (part.blockTo - part.blockFrom + 1) * disk.blockSize);
  }
  assert.equal(disk.bytes - data.off - data.bytes, 15 * disk.blockSize);
});

test('init acquires its descriptors one at a time and keeps them through both shells', () => {
  const init = n => at(n).procs.find(p => p.pid === 1);
  assert.equal(at(230).src.line, 172);
  assert.doesNotMatch(init(232).fd, /tty0/);
  assert.equal(init(233).fd, '0=/dev/tty0');
  assert.match(init(234).fd, /^0=1=\/dev\/tty0/);
  for (const n of [235,239,258,263,264,280,319]) {
    assert.match(init(n).fd, /^0=1=2=\/dev\/tty0/, 'step ' + n);
    assert.equal(init(n).tty, -1);
  }
});

test('verification catches invalid anchors, missing sources, and end lines past EOF', t => {
  t.mock.method(console, 'error', () => {});
  const frames = L.STEPS;
  try {
    L.STEPS = frames.map(f => ({ ...f, src: { ...f.src } }));
    L.STEPS[1].anchor = true;
    L.STEPS[18].anchor = false;
    L.STEPS[19].src.file = 'hdc:unknown.asm';
    L.STEPS[200].src.endLine = 100000;
    const errors = L.runVerify().join('\n');
    assert.match(errors, /mbr.*第二个锚点/);
    assert.match(errors, /shoelace.*锚点/);
    assert.match(errors, /hdc:unknown/);
    assert.match(errors, /200.*结束行/);
  } finally {
    L.STEPS = frames;
    assert.deepEqual(L.runVerify(), []);
  }
});

test('both players expose full-width registers, including unknown values and CR2', () => {
  const field = (n, name) => L.displayRegisters(at(n)).find(r => r.name === name);
  assert.equal(field(62, 'BP').text, '0x013F');
  assert.equal(field(264, 'EBP').text, '0x00FFDFA0');
  assert.equal(field(315, 'ESP').text, '—');
  assert.equal(field(315, 'CR2').text, '0x10000000');
  assert.equal(field(315, 'CR2').changed, true);
  assert.equal(field(316, 'CR2').changed, false);
  for (const { no } of L.STEPS) {
    const s = at(no), names = L.displayRegisters(s).map(r => r.name);
    assert.equal(new Set(names).size, names.length);
    assert.ok(L.EVIDENCE_LABELS[s.evidence]);
    for (const name of Object.keys(s.regs)) {
      assert.ok(names.includes(name) || names.some(n => L.REG_ALIAS[n] === name), no + ' ' + name);
    }
  }
});
