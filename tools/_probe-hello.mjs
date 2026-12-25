// 临时探针：在 hdc-0.11.img 里定位 hello 可执行文件，实测 inode / zone / a.out 头
//
// usage: node boot-animation/tools/_probe-hello.mjs
//        node boot-animation/tools/_probe-hello.mjs --blocks 5209,9782,14045
//
// 布局推导完全照 tools/extract-disk-facts.mjs（从超级块算，不抄文档），
// 但目录项按 MINIX V1 的 32 字节（u16 inode + char name[30]）解析。
// a.out 头按 linux-0.11/include/a.out.h 的 struct exec（8 个 32 位字，a_magic 在前）。

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const IMG = path.join(ROOT, 'HIT-OSLab-master', 'Resources', 'hit-oslab-linux-20110823', 'oslab', 'hdc-0.11.img');

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const TARGET_BLOCKS = argOf('blocks', '5209,9782,14045').split(',').map(Number);
const NAME_HINT = argOf('name', 'hello');

const buf = readFileSync(IMG);
const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
const u16le = (o) => u8[o] | (u8[o + 1] << 8);
const u32le = (o) => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
const hex = (v, w = 4) => '0x' + (v >>> 0).toString(16).padStart(w, '0');
const oct = (v) => (v >>> 0).toString(8);
const hexBytes = (o, n) => Array.from(u8.subarray(o, o + n)).map((b) => b.toString(16).padStart(2, '0')).join(' ');
const printable = (o, n) => Array.from(u8.subarray(o, o + n)).map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
const cstr = (o, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = u8[o + i]; if (c === 0) break; s += String.fromCharCode(c); } return s; };

const NAME_LEN = 14;                       // include/linux/fs.h:36 "#define NAME_LEN 14"
const DIR_ENTRY_SIZE = 2 + NAME_LEN;       // struct dir_entry, include/linux/fs.h:157-160 => 16 B
// 说明：任务书里写的"目录项 32 字节、名字 30 字节"是 MINIX V2/V3 的格式；
// 本镜像（V1，s_magic 0x137F）按 16 字节解析才对——根目录 i_size=192 正好 12 项。
const ARG_DS = argOf('dir-size', '16');
if (Number(ARG_DS) !== DIR_ENTRY_SIZE) console.log(`  (--dir-size=${ARG_DS} 只是注释用途，解析固定用 ${DIR_ENTRY_SIZE})`);

// ---- 布局（超级块驱动） --------------------------------------------------
const PART_OFF = 0x400;
const SB = PART_OFF + 1024;
const sb = {
  s_ninodes: u16le(SB + 0x00), s_nzones: u16le(SB + 0x02),
  s_imap_blocks: u16le(SB + 0x04), s_zmap_blocks: u16le(SB + 0x06),
  s_firstdatazone: u16le(SB + 0x08), s_log_zone_size: u16le(SB + 0x0a),
  s_max_size: u32le(SB + 0x0c), s_magic: u16le(SB + 0x10), s_state: u16le(SB + 0x12),
};
if (sb.s_magic !== 0x137f) { console.error('超级块 magic 不对：' + hex(sb.s_magic)); process.exit(1); }
const zoneSize = 1024 << sb.s_log_zone_size;
const imapStart = PART_OFF + 2 * 1024;
const zmapStart = imapStart + sb.s_imap_blocks * 1024;
const inodeStart = zmapStart + sb.s_zmap_blocks * 1024;
const inodeBlocks = Math.ceil(sb.s_ninodes * 32 / 1024);
const dataStart = inodeStart + inodeBlocks * 1024;
const inodeOff = (ino) => inodeStart + (ino - 1) * 32;
const zoneOff = (z) => dataStart + (z - sb.s_firstdatazone) * zoneSize;   // zone -> 镜像偏移
const blockOff = (b) => PART_OFF + b * 1024;                              // 块号 -> 镜像偏移
const offToBlock = (o) => Math.floor((o - PART_OFF) / 1024);

console.log('== 布局（由超级块推导，与 facts.js 一致）==');
console.log(`  ninodes=${sb.s_ninodes} nzones=${sb.s_nzones} imap=${sb.s_imap_blocks} zmap=${sb.s_zmap_blocks}`);
console.log(`  firstdatazone=${sb.s_firstdatazone} zoneSize=${zoneSize}`);
console.log(`  inodeStart=${hex(inodeStart)} (${hex(inodeStart, 4)}=block ${(inodeStart - PART_OFF) / 1024})  inodeTableBlocks=${inodeBlocks}`);
console.log(`  dataStart=${hex(dataStart)} = block ${(dataStart - PART_OFF) / 1024} (expect ${sb.s_firstdatazone})`);
if ((dataStart - PART_OFF) / 1024 !== sb.s_firstdatazone) console.log('  !! dataStart 与 firstdatazone 不一致');

// ---- inode / 目录项 ------------------------------------------------------
function parseInode(ino) {
  const o = inodeOff(ino);
  const zones = [];
  for (let i = 0; i < 7; i++) zones.push(u16le(o + 14 + i * 2));
  return {
    ino, off: o,
    mode: u16le(o + 0), uid: u16le(o + 2), size: u32le(o + 4), mtime: u32le(o + 8),
    gid: u8[o + 12], nlinks: u8[o + 13], zones,
    ind: u16le(o + 28), dbl: u16le(o + 30),
  };
}
const S_IF = { 0x8000: '-', 0x4000: 'd', 0xa000: 'l', 0xc000: 'c', 0x6000: 'b', 0x1000: 'p' };
function modeStr(mode) {
  const t = S_IF[mode & 0xc000] || '?';
  const suid = mode & 0x800 ? (mode & 0x400 ? 's' : 'S') : '';
  let s = t;
  for (let b = 6; b >= 0; b -= 3) {
    const r = (mode >> b) & 7;
    s += (r & 4 ? 'r' : '-') + (r & 2 ? 'w' : '-') + (((r & 1) ? 'x' : '-') + (b === 6 ? '' : ''));
  }
  return s + (suid ? ' suid-bit=' + suid : '');
}
function dirBytes(ino, n) { return Math.min(n, 32 * 1024); }   // 目录最多读 32KB，防越界

function readZones(ino, max = 8 * 1024 * 1024) {
  const it = parseInode(ino);
  const list = [];
  for (let i = 0; i < 7; i++) if (it.zones[i]) list.push(it.zones[i]);
  if (it.ind) { const base = zoneOff(it.ind); for (let i = 0; i < 512; i++) { const z = u16le(base + i * 2); if (z) list.push(z); } }
  if (it.dbl) { const base = zoneOff(it.dbl); for (let i = 0; i < 512; i++) { const z = u16le(base + i * 2); if (!z) continue; const ib = zoneOff(z); for (let j = 0; j < 512; j++) { const zz = u16le(ib + j * 2); if (zz) list.push(zz); } } }
  return list.slice(0, Math.ceil(Math.min(it.size, max) / zoneSize));
}

function readDir(ino) {
  const it = parseInode(ino);
  const out = [];
  let pos = 0;
  for (const z of readZones(ino, it.size)) {
    for (let o = zoneOff(z); o < zoneOff(z) + zoneSize && pos < it.size; o += DIR_ENTRY_SIZE, pos += DIR_ENTRY_SIZE) {
      const eIno = u16le(o);
      const name = cstr(o + 2, NAME_LEN);
      if (eIno === 0 || name === '') continue;
      out.push({ ino: eIno, name, offInDir: pos, raw: hexBytes(o, DIR_ENTRY_SIZE) });
    }
  }
  return out;
}

// ---- 全量反查：zone -> 拥有它的 inode ------------------------------------
const zoneOwner = new Map();   // zone -> [{ino, slot}]
const liveInodes = [];
for (let ino = 1; ino <= sb.s_ninodes; ino++) {
  const o = inodeOff(ino);
  if (o + 32 > buf.length) break;
  const it = parseInode(ino);
  if (it.nlinks === 0 && it.size === 0) continue;
  liveInodes.push(it);
  const add = (z, slot) => { if (!z || z < sb.s_firstdatazone || z >= sb.s_nzones) return; if (!zoneOwner.has(z)) zoneOwner.set(z, []); zoneOwner.get(z).push({ ino, slot }); };
  for (let i = 0; i < 7; i++) add(it.zones[i], 'zone[' + i + ']');
  add(it.ind, 'i_ind'); add(it.dbl, 'i_dbl');
  if (it.ind) { const b = zoneOff(it.ind); for (let i = 0; i < 512; i++) { const z = u16le(b + i * 2); if (z) { if (!zoneOwner.has(z)) zoneOwner.set(z, []); zoneOwner.get(z).push({ ino, slot: 'ind[' + i + ']' }); } } }
}
console.log(`\n== 全量扫描：${liveInodes.length} 个 nlink>0 的 inode，${zoneOwner.size} 个 zone 有主 ==`);

// ---- 路径推导：从 inode 1 递归走目录树 -----------------------------------
const paths = new Map();      // ino -> [path...]
const byPath = new Map();     // 'a/b/c' -> {ino, ...}
function walk(ino, prefix, depth, seen) {
  if (depth > 12) return;
  const key = ino + '@' + prefix;
  if (seen.has(ino) && depth > 0) return;   // 目录硬链接成环的保护
  seen.add(ino);
  for (const e of readDir(ino)) {
    if (e.name === '.' || e.name === '..') continue;
    if (e.ino < 1 || e.ino > sb.s_ninodes) continue;
    const target = parseInode(e.ino);
    if ((target.mode & 0xc000) === 0) { console.log(`  !! ${prefix}/${e.name} 的 inode ${e.ino} mode=0，视为伪项跳过`); continue; }
    const p = prefix + '/' + e.name;
    if (!paths.has(e.ino)) paths.set(e.ino, []);
    if (!paths.get(e.ino).includes(p)) paths.get(e.ino).push(p);
    byPath.set(p, { ino: e.ino, it: target });
    if ((target.mode & 0xc000) === 0x4000) walk(e.ino, p, depth + 1, new Set(seen));
  }
}
paths.set(1, ['']);
walk(1, '', 0, new Set());
console.log(`== 目录树遍历：可达 ${byPath.size} 条路径 ==`);
if (argv.includes('--list')) for (const p of [...byPath.keys()].sort()) console.log('  ' + p + '  -> ino ' + byPath.get(p).ino);

// ---- 反查父目录：谁在目录项里指向给定 inode ------------------------------
function parentsOf(targetIno) {
  const out = [];
  for (const it of liveInodes) {
    if ((it.mode & 0xc000) !== 0x4000) continue;
    for (const e of readDir(it.ino)) if (e.ino === targetIno && e.name !== '.' && e.name !== '..') out.push({ dir: it.ino, name: e.name });
  }
  return out;
}
const fpCache = new Map();
function fullPath(ino, seen = new Set()) {
  if (ino === 1) return '';
  if (fpCache.has(ino)) return fpCache.get(ino);
  if (seen.has(ino)) return '<环>';
  seen.add(ino);
  const ps = parentsOf(ino);
  if (!ps.length) { fpCache.set(ino, '<无父目录(孤儿)>#' + ino); return fpCache.get(ino); }
  const { dir, name } = ps[0];
  const pdir = fullPath(dir, seen);
  const r = pdir + '/' + name;
  fpCache.set(ino, r);
  return r;
}

// ---- 目标块的归属 --------------------------------------------------------
function own(what) {
  const b = Number(what);
  const o = blockOff(b);
  console.log(`\n== 块 ${b} @ 镜像 ${hex(o, 6)} .. ${hex(o + 1023, 6)} | zone 号 = 块号（本 fs zoneSize==1024）==`);
  console.log(`  头 64B hex: ${hexBytes(o, 64)}`);
  console.log(`  头 64B asc: ${printable(o, 64)}`);
  const owners = zoneOwner.get(b) || [];
  if (!owners.length) console.log(`  没有任何 nlink>0 的 inode 指向块 ${b}（可能是已删文件的残留块 / 空闲块）`);
  for (const w of owners) {
    const it = parseInode(w.ino);
    const known = paths.get(w.ino);
    console.log(`  ← inode ${w.ino} (${w.slot}) mode=${hex(it.mode)} ${modeStr(it.mode)} size=${it.size} nlink=${it.nlinks} mtime=${it.mtime}(${new Date(it.mtime * 1000).toISOString()}) 路径=${(known && known.length ? known : ['<不可达>']).join(' | ')}`);
    if (!known || !known.length) console.log(`      反查父目录链：${fullPath(w.ino)}`);
  }
  if (owners.length && (parseInode(owners[0].ino).mode & 0xc000) === 0x4000) {
    console.log(`  按 ${DIR_ENTRY_SIZE}B 目录项解析块 ${b}：`);
    for (let i = 0; i < 1024 / DIR_ENTRY_SIZE; i++) {
      const e = o + i * DIR_ENTRY_SIZE;
      const eIno = u16le(e); const name = cstr(e + 2, NAME_LEN);
      if (!eIno && !name) continue;
      console.log(`    +${String(i * DIR_ENTRY_SIZE).padStart(4)}  ino=${String(eIno).padStart(5)}  name="${name}"`);
    }
  }
}
for (const b of TARGET_BLOCKS) own(b);
console.log('\n-- 额外：偏移 0xab6be 所在块 --');
own(offToBlock(0xab6be));

// ---- 全量扫描所有目录 inode 的目录项（不只走得到的树）--------------------
const allEntries = [];
for (const it of liveInodes) {
  if ((it.mode & 0xc000) !== 0x4000) continue;
  for (const e of readDir(it.ino)) allEntries.push({ dirIno: it.ino, dirPath: fullPath(it.ino), ...e });
}
console.log(`\n== 全量目录项扫描：${new Set(liveInodes.filter((i) => (i.mode & 0xc000) === 0x4000).map((i) => i.ino)).size} 个目录 inode，${allEntries.length} 条目录项 ==`);

console.log('\n== 名字匹配 /' + NAME_HINT + '/i 的目录项（全量扫描）==');
const hits = allEntries.filter((e) => new RegExp(NAME_HINT, 'i').test(e.name)).map((e) => ({ ...e, path: e.dirPath + '/' + e.name }));
for (const e of hits.sort((a, b) => a.ino - b.ino)) {
  const it = parseInode(e.ino);
  console.log(`  ${e.path.padEnd(36)} ino=${String(it.ino).padStart(5)} ${modeStr(it.mode).slice(0, 1)} size=${String(it.size).padStart(7)} mode=${hex(it.mode)} mtime=${it.mtime} zone[0..6]=${it.zones.join(',')} ind=${it.ind} dbl=${it.dbl}`);
}
if (!hits.length) console.log('  （无）');

// ---- a.out 头解码 --------------------------------------------------------
function readFile(ino, max = 8 * 1024 * 1024) {
  const it = parseInode(ino);
  const chunks = [];
  let got = 0;
  for (const z of readZones(ino, Math.max(it.size, 1))) {
    if (got >= Math.min(it.size, max)) break;
    const need = Math.min(zoneSize, Math.min(it.size, max) - got);
    chunks.push(Buffer.from(u8.subarray(zoneOff(z), zoneOff(z) + need)));
    got += need;
  }
  return { it, bytes: Buffer.concat(chunks), zones: readZones(ino, Math.max(it.size, 1)), readable: got };
}
function decodeExec(bytes, off = 0, label = '') {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const g = (i) => (dv.getUint32(off + i * 4, true) >>> 0);
  if (bytes.length < off + 32) { console.log(`  ${label}: 只有 ${bytes.length} 字节，不够 32B 头`); return null; }
  const NAMES = ['a_magic', 'a_text', 'a_data', 'a_bss', 'a_syms', 'a_entry', 'a_trsize', 'a_drsize'];
  const m = Object.fromEntries(NAMES.map((n, i) => [n, g(i)]));
  const OMAGIC = 0o407, NMAGIC = 0o410, ZMAGIC = 0o413;
  const kind = m.a_magic === OMAGIC ? 'OMAGIC' : m.a_magic === NMAGIC ? 'NMAGIC' : m.a_magic === ZMAGIC ? 'ZMAGIC' : '未知';
  const txtoff = m.a_magic === ZMAGIC ? (1024 - 32) + 32 : 32;   // include/a.out.h:40-45, SEGMENT_SIZE=1024@a.out.h:93
  console.log(`  a.out 头（32B，8 个 u32le）@ 文件偏移 ${off}`);
  for (const [n, i] of [['a_magic', 0], ['a_text', 1], ['a_data', 2], ['a_bss', 3], ['a_syms', 4], ['a_entry', 5], ['a_trsize', 6], ['a_drsize', 7]]) {
    console.log(`    ${n.padEnd(8)} = ${String(g(i)).padStart(10)}  ${hex(g(i), 8)}  (八进制 0${g(i).toString(8)})`);
  }
  const dataoff = txtoff + m.a_text;
  const treloff = dataoff + m.a_data;
  console.log(`    magic 判定 = ${kind}（0.11 里 OMAGIC=0407 NMAGIC=0410 ZMAGIC=0413，include/a.out.h:23-27）`);
  console.log(`    N_TXTOFF=${txtoff} N_DATOFF=${dataoff} N_TRELOFF=${treloff} N_SYMOFF=${treloff + m.a_trsize + m.a_drsize} N_STROFF=${treloff + m.a_trsize + m.a_drsize + m.a_syms}  (a.out.h:42-65)`);
  console.log(`    exec.c:299 要求 ZMAGIC && !a_trsize && !a_drsize && i_size>=a_text+a_data+a_syms+N_TXTOFF`);
  m.__txtoff = txtoff; m.__dataoff = dataoff;
  m.__symsloff = treloff + m.a_trsize + m.a_drsize;
  m.__stroff = m.__symsloff + m.a_syms;
  return m;
}
function reportFile(p) {
  const v = byPath.get(p);
  if (!v) { console.log(`\n!! 路径 ${p} 不可达`); return null; }
  return reportIno(p, v.ino);
}
function reportIno(p, ino) {
  const it0 = parseInode(ino);
  console.log(`\n== ${p} ==`);
  const it = it0;
  console.log(`  inode=${it.ino}  表项偏移=${hex(it.off, 6)} (= ${hex(inodeStart)} + (${it.ino}-1)*32)`);
  console.log(`  i_mode=${hex(it.mode)} (${oct(it.mode)}) ${modeStr(it.mode)}   i_uid=${it.uid} i_gid=${it.gid} i_nlinks=${it.nlinks}`);
  console.log(`  i_size=${it.size}   i_mtime=${it.mtime} (${new Date(it.mtime * 1000).toISOString()})`);
  console.log(`  i_zone[0..6]=${it.zones.join(', ')}`);
  const zl = readZones(it.ino, Math.max(it.size, 1));
  console.log(`  i_ind=${it.ind} i_dbl=${it.dbl}   需要 zone 数=ceil(${it.size}/${zoneSize})=${Math.ceil(it.size / zoneSize)}，实际映射 ${zl.length} 个：${zl.slice(0, 12).join(',')}${zl.length > 12 ? ',…' : ''}`);
  if (it.ind) {
    const b = zoneOff(it.ind);
    const arr = []; for (let i = 0; i < 24; i++) arr.push(u16le(b + i * 2));
    console.log(`  间接块 ${it.ind} @ 镜像 ${hex(b, 6)} 前 24 项: ${arr.join(',')}`);
    const n = zl.length;
    console.log(`  file block -> zone -> 镜像偏移（前 ${Math.min(n, 24)} 个）:`);
    for (let i = 0; i < Math.min(n, 24); i++) {
      const src = i < 7 ? `i_zone[${i}]` : `ind[${i - 7}]@块${it.ind}+${(i - 7) * 2}`;
      console.log(`    #${String(i).padStart(2)} zone=${String(zl[i]).padStart(5)} 镜像 ${hex(zoneOff(zl[i]), 6)}  来源 ${src}`);
    }
  }
  const { bytes } = readFile(it.ino);
  console.log(`  按 zone 映射拼出 ${bytes.length} 字节${bytes.length === it.size ? ' == i_size ✓' : ' != i_size ✗（差 ' + (it.size - bytes.length) + '）'}`);
  console.log(`  前 64B hex: ${hexBytes2(bytes, 64)}`);
  console.log(`  前 64B asc: ${printable2(bytes, 64)}`);
  const m = decodeExec(bytes, 0, p);
  return { it, bytes, m, zl };
}
function hexBytes2(b, n) { return Array.from(b.subarray(0, n)).map((x) => x.toString(16).padStart(2, '0')).join(' '); }
function printable2(b, n) { return Array.from(b.subarray(0, n)).map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join(''); }

// hello / hello.c / hello.o
const seenIno = new Set();
const wanted = [];
for (const h of hits) { if (seenIno.has(h.ino)) continue; seenIno.add(h.ino); wanted.push(h); }
for (const h of wanted.slice(0, 12)) {
  const r = reportIno(h.path, h.ino);
  if (!r) continue;
  const bytes = r.bytes;
  const s = bytes.toString('latin1');
  const marks = [];
  for (const pat of ['Hello', 'hello', 'HELLO', 'int 0x80', 'gcc_compiled']) {
    let i = -1; while ((i = s.indexOf(pat, i + 1)) >= 0 && marks.length < 40) marks.push(`${JSON.stringify(pat)}@${i}(${hex(i, 4)})`);
  }
  console.log(`  特征串命中：${marks.length ? marks.join('  ') : '（无）'}`);
  const cd80 = []; for (let i = 0; i + 1 < bytes.length; i++) if (bytes[i] === 0xcd && bytes[i + 1] === 0x80) cd80.push(i);
  const b804 = []; for (let i = 0; i + 4 < bytes.length; i++) if (bytes[i] === 0xb8 && bytes[i + 1] === 0x04) b804.push(i);
  const b401 = []; for (let i = 0; i + 1 < bytes.length; i++) if (bytes[i] === 0xcd && bytes[i + 1] === 0x21) b401.push(i);
  console.log(`  cd 80 (int $0x80) 出现 ${cd80.length} 次 @ ${cd80.slice(0, 16).join(',')}`);
  console.log(`  b8 04 (mov $4,%ax) 出现 ${b804.length} 次 @ ${b804.slice(0, 16).join(',')}`);
  console.log(`  cd 21 (int $0x21, MINIX) 出现 ${b401.length} 次 @ ${b401.slice(0, 16).join(',')}`);
  if (r.m) {
    const t = r.m;
    console.log(`  自洽检查：N_TXTOFF(${r.m.__txtoff})+a_text+a_data+a_syms = ${r.m.__txtoff + t.a_text + t.a_data + t.a_syms} vs i_size=${r.it.size}`);
    const tail = bytes.subarray(Math.max(0, bytes.length - 160));
    console.log(`  末 160B hex: ${hexBytes2(tail, tail.length)}`);
    console.log(`  末 160B asc: ${printable2(tail, tail.length)}`);
  }
}

// ---- 对照：/bin/sh -------------------------------------------------------
console.log('\n== 对照 /bin/sh ==');
const shHit = allEntries.find((e) => e.name === 'sh' && /\/bin$/.test(fullPath(e.dirIno)));
if (shHit) reportIno('/bin/sh', shHit.ino); else console.log('  找不到 /bin/sh');
for (const p of argOf('also', '').split(',').filter(Boolean)) reportFile(p);

// ---- 深挖：/usr/root/hello 的目录项字节 / 系统调用现场 -------------------
const hello = allEntries.find((e) => e.name === 'hello');
if (hello) {
  const r = reportIno(hello.dirPath + '/hello', hello.ino);
  console.log(`\n  目录项原始 16 B @ /usr/root(ino ${hello.dirIno}) 块内偏移 ${hello.offInDir}: ${hello.raw}`);
  console.log(`    → inode 字段 = ${u16le(zoneOff(parseInode(hello.dirIno).zones[0]) + hello.offInDir)}，name 字段 = ${JSON.stringify(cstr(zoneOff(parseInode(hello.dirIno).zones[0]) + hello.offInDir + 2, NAME_LEN))}`);
  if (r) {
    const { bytes, zl, m } = r;
    console.log(`  段边界：text [${m.__txtoff},${m.__dataoff}) data [${m.__dataoff},${m.__txtoff + m.a_text + m.a_data}) syms [${m.__symsloff},${m.__stroff}) strtab [${m.__stroff},${bytes.length})`);
    console.log(`  file block -> 段归属：`);
    for (let i = 0; i < zl.length; i++) {
      const from = i * zoneSize, to = Math.min(bytes.length, from + zoneSize);
      const seg = from < m.__txtoff ? 'header' : to <= m.__dataoff ? 'text' : from >= m.__stroff ? 'strtab' : from >= m.__symsloff ? 'syms' : from >= m.__txtoff + m.a_text && to <= m.__txtoff + m.a_text + m.a_data ? 'data' : 'mixed';
      console.log(`    #${String(i).padStart(2)} zone=${String(zl[i]).padStart(5)} 文件 [${from},${to}) 镜像 ${hex(zoneOff(zl[i]), 6)}  段=${seg}`);
    }
    const dump = (label, o, n) => {
      const s = Math.max(0, o - (n >> 1)), e = Math.min(bytes.length, s + n);
      console.log(`  ${label} @ 文件 ${o}(${hex(o, 4)}) → 镜像 ${hex(zoneOff(zl[Math.floor(o / zoneSize)]) + (o % zoneSize), 6)}:`);
      console.log(`    hex ${hexBytes2(bytes.subarray(s, e), e - s)}`);
      console.log(`    asc ${printable2(bytes.subarray(s, e), e - s)}`);
      const blk = Math.floor(o / zoneSize);
      console.log(`    (落在 file block ${blk} = zone ${zl[blk]}，块内偏移 ${o % zoneSize})`);
    };
    dump('"Hello, world!" 字面量', bytes.toString('latin1').indexOf('Hello, world'), 64);
    for (const off of [4650, 13094, 13117, 13134, 13214]) dump(`特征 @`, off, 48);
    console.log(`  文件头 32 B（=镜像 ${hex(zoneOff(zl[0]), 6)}）: ${hexBytes2(bytes, 32)}`);
    console.log(`  符号表首 48 B: ${hexBytes2(bytes.subarray(m.__symsloff, m.__symsloff + 48), 48)}`);
    console.log(`  a_syms=${m.a_syms} = ${m.a_syms / 12} 个 12B nlist（若整除则结构为 n_un(4)+type(1)+other(1)+desc(2)+value(4)）`);
    const st = bytes.subarray(m.__stroff);
    console.log(`  strtab 首 4 B = ${hexBytes2(st, 4)} = ${u32le(zoneOff(zl[Math.floor(m.__stroff / zoneSize)]) + (m.__stroff % zoneSize))}（= 字符串表自身长度？i_size-N_STROFF=${bytes.length - m.__stroff}）`);
    console.log(`  strtab 前 96 B asc: ${printable2(st.subarray(0, 96), 96)}`);
  }
}

// ---- /usr/root/.bash_history 里的编译/运行记录 ---------------------------
const hist = allEntries.find((e) => e.name === '.bash_history' && e.dirPath === '/usr/root');
if (hist) {
  const { bytes } = readFile(hist.ino);
  const lines = bytes.toString('latin1').split('\n');
  console.log(`\n== /usr/root/.bash_history (ino ${hist.ino}, ${bytes.length} B, ${lines.length} 行) 里与 hello 有关的行 ==`);
  lines.forEach((l, i) => { if (/hello|gcc |bcc |objdump/i.test(l)) console.log(`  #${i}: ${JSON.stringify(l)}`); });
}

