// merge.js 的单元测试。跑法：node --test boot-animation/test/
//
// merge.js 是给浏览器用的普通 <script>（不能是 ES Module，否则 file:// 挂掉），
// 它把东西挂在 globalThis.L011 上；Node 里用 createRequire 加载同一个文件即可，
// 不用 new Function 去编译源码字符串。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

createRequire(import.meta.url)('../js/merge.js');
const { buildState, apply, snapshot, emptyState } = globalThis.L011;

const A1 = {
  no: 0, phase: 'mbr', anchor: true, mode: 'real', tag: 'verified', focus: 'mem',
  src: { file: 'boot/bootsect.s', line: 47 },
  what: '入口',
  regs: { CS: 0x07c0, IP: 0x0000, DS: 0x0000, ES: 0x0000, SS: 0x0000, SP: 0x7c00 },
  phys: { upsert: [{ name: 'mbr', start: 0x7c00, size: 512, color: 'boot' }] },
  disk: 'clear',
  vga: { lines: [''] },
};
const A2 = {
  no: 4, phase: 'shoelace', anchor: true, mode: 'real', focus: 'disk',
  src: { file: 'boot/bootsect.s', line: 56 },
  what: '第二个阶段',
  regs: { CS: 0x07c0, IP: 0x0100, DS: 0x07c0, ES: 0x07c0, SS: 0x0000, SP: 0x7c00 },
  phys: { upsert: [{ name: 'shoelace', start: 0x7c00, size: 1024, color: 'boot' },
                   { name: 'image@0x10000', start: 0x10000, size: 125440, color: 'sys' }] },
  disk: { lba: 2, block: 0 },
  vga: { lines: ['ShoeLace'] },
};

test('省略的寄存器继承上一帧', () => {
  const s = buildState([A1, { no: 1, phase: 'mbr', regs: { DS: 0x07c0 } }], 1);
  assert.equal(s.regs.CS, 0x07c0);
  assert.equal(s.regs.DS, 0x07c0);
  assert.equal(s.regs.IP, 0x0000);
});

test('phys 按 name upsert，drop 生效', () => {
  const s = buildState([A1, { no: 1, phase: 'mbr', phys: { drop: ['mbr'], upsert: [{ name: 'setup', start: 0x90200, size: 2048, color: 'set' }] } }], 1);
  assert.deepEqual(s.phys.map((r) => r.name), ['setup']);
});

test('phys 保持 start 升序，同址区域都保留', () => {
  const s = buildState([A1, { no: 1, phase: 'mbr', phys: { upsert: [{ name: 'system', start: 0x10000, size: 125440 }] } }], 1);
  assert.deepEqual(s.phys.map((r) => r.name), ['mbr', 'system']);
  assert.ok(s.phys[0].start < s.phys[1].start);
});

test('vga 只追加；一帧内先 put 后 enter', () => {
  const s = buildState([A1, { no: 1, phase: 'mbr', vga: { put: 'ab', enter: true } }, { no: 2, phase: 'mbr', vga: { put: 'c' } }], 2);
  assert.deepEqual(s.vga.lines.slice(0, 2), ['ab', 'c']);
  assert.deepEqual(s.vga.cursor, { row: 1, col: 1 });
});

test('vga 的 put 里写 \\n 表示先换行再打印', () => {
  const s = buildState([A1, { no: 1, phase: 'mbr', vga: { put: 'Linux 0.11\n\r/# ' } }], 1);
  assert.deepEqual(s.vga.lines.slice(0, 2), ['Linux 0.11', '/# ']);
  assert.deepEqual(s.vga.cursor, { row: 1, col: 3 });
});

test('vga 超过 25 行时上滚，永远只有 25 行', () => {
  const frames = [A1];
  for (let i = 1; i <= 30; i++) frames.push({ no: i, phase: 'mbr', vga: { put: 'L' + i, enter: true } });
  const t = buildState(frames, 30);
  assert.equal(t.vga.lines.length, 25);
  assert.equal(t.vga.lines[0], 'L7');           // L1..L6 已被挤出屏幕
  assert.equal(t.vga.lines[24], '');            // 最后一次 enter 产生的空行
});

test('vga 满 80 列自动换行', () => {
  const s = buildState([A1, { no: 1, phase: 'mbr', vga: { put: 'x'.repeat(85) } }], 1);
  assert.equal(s.vga.lines[0].length, 80);
  assert.equal(s.vga.lines[1], 'xxxxx');
});

test('disk: clear 归零，出现则浅合并，省略则继承', () => {
  assert.equal(buildState([A1], 0).disk, null);
  const s = buildState([A1, { no: 1, phase: 'mbr', disk: { lba: 2, count: 1 } }, { no: 2, phase: 'mbr', disk: { count: 4 } }], 2);
  assert.equal(s.disk.lba, 2);
  assert.equal(s.disk.count, 4);
});

test('procs 按 pid upsert 与 drop', () => {
  const p = (pid, name) => ({ pid, name, state: 'RUN' });
  const s = buildState([A1, { no: 1, phase: 'mbr', procs: { upsert: [p(1, 'init'), p(2, 'sh')] } },
    { no: 2, phase: 'mbr', procs: { upsert: [p(2, 'sh2')], drop: [1] } }], 2);
  assert.deepEqual(s.procs.map((x) => x.pid + ':' + x.name), ['2:sh2']);
});

test('跳步 = 从本阶段锚点重放，与逐帧推进一致', () => {
  const frames = [A1,
    { no: 1, phase: 'mbr', regs: { DS: 0x07c0 } },
    { no: 2, phase: 'mbr', vga: { put: '阶段一的输出' } },
    { no: 3, phase: 'mbr', disk: { lba: 1 } },
    A2,
    { no: 5, phase: 'shoelace', regs: { ES: 0x07c1 } },
    { no: 6, phase: 'shoelace', vga: { put: '!' } }];
  const jumped = buildState(frames, 6);
  const manual = apply(apply(snapshot(A2), frames[5]), frames[6]);

  assert.equal(jumped.phase, 'shoelace');
  assert.equal(jumped.vga.lines[0], 'ShoeLace!');       // 锚点覆盖了阶段一的内容
  assert.equal(jumped.regs.ES, 0x07c1);
  assert.equal(jumped.disk.lba, 2);                     // 继承 A2，不是帧 3 的 lba:1
  assert.deepEqual(jumped.vga.lines, manual.vga.lines);
});

test('changed 标出本帧真正动了哪些面板（供自动跟随与动效）', () => {
  const s = buildState([A1, { no: 1, phase: 'mbr', regs: { DS: 0x07c0 }, vga: { put: 'z' } }], 1);
  assert.deepEqual(s.changed.regs, ['DS']);
  assert.equal(s.changed.vga, true);
  assert.deepEqual(s.changed.phys, []);
  assert.equal(s.changed.disk, false);
  assert.equal(s.focus, null);            // focus 是一次性的：帧没写就交给兜底规则
  assert.equal(buildState([A1], 0).focus, 'mem');   // 锚点自己的 focus 保留
});

test('snapshot 与 apply 都不污染原始帧对象', () => {
  buildState([A1, { no: 1, phase: 'mbr', regs: { DS: 1 }, phys: { upsert: [{ name: 'mbr', start: 0x7c00, size: 1 }] }, procs: { upsert: [{ pid: 1 }] }, vga: { put: 'q' } }], 1);
  assert.equal(A1.regs.DS, 0x0000);
  assert.equal(A1.phys.upsert[0].size, 512);
  assert.deepEqual(A1.vga, { lines: [''] });
  assert.ok(!('procs' in A1));
});

test('同一帧重复 buildState 结果一致（可倒放的前提）', () => {
  const frames = [A1, { no: 1, phase: 'mbr', regs: { AX: 1 }, vga: { put: 'a' } }, { no: 2, phase: 'mbr', regs: { AX: 2 }, vga: { put: 'b' } }];
  assert.deepEqual(buildState(frames, 2), buildState(frames, 2));
  assert.equal(buildState(frames, 1).vga.lines[0], 'a');
  assert.equal(buildState(frames, 0).vga.lines[0], '');   // 回到 0 帧不含后帧内容
});

test('memWindow 粘住：切到 all 之后不随帧省略而回退', () => {
  assert.equal(buildState([A1], 0).memWindow, 'low');
  const frames = [A1, { no: 1, phase: 'mbr', memWindow: 'all' }, { no: 2, phase: 'mbr', regs: { AX: 1 } }];
  assert.equal(buildState(frames, 1).memWindow, 'all');
  assert.equal(buildState(frames, 2).memWindow, 'all');
});

test('emptyState 给全 25 行空缓冲与默认值', () => {
  const s = emptyState();
  assert.equal(s.vga.lines.length, 25);
  assert.equal(s.no, -1);
  assert.equal(s.disk, null);
  assert.deepEqual(s.phys, []);
  assert.deepEqual(s.procs, []);
  assert.equal(s.mode, 'real');
});

test('carriage return overwrites existing VGA cells without shifting the tail', () => {
  const s = buildState([A1, { no: 1, vga: { put: 'abcdef\rXY' } }], 1);
  assert.equal(s.vga.lines[0], 'XYcdef');
  assert.deepEqual(s.vga.cursor, { row: 0, col: 2 });
  assert.equal(s.vga.out, 8);
});
