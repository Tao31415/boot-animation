// 从 hdc-0.11.img / Image 抽取磁盘与内存事实，生成 js/data/facts.js
//
// usage: node boot-animation/tools/extract-disk-facts.mjs
//
// 偏移量一律由超级块推导（MINIX V1 布局），不照抄文档手算值——
// docs/linux-0.11-image-analysis.md 里 inode 表起始与 inode 836 表项位置互相矛盾。
// 任一断言不过就退出并报告，不写出 facts.js。
//
// 目录遍历按 fs/inode.c:105-140 的 _bmap() 语义跨块读（7 直达 + i_ind 一级 + i_dbl 二级），
// 并从 / 起递归整棵树（限深 walk.maxDepth）；空闲块/节点数从 imap/zmap 静态推导，
// 必须复现 fs/super.c:269-280 mount_root() 的实跑打印值，对不上就抛错、不写文件。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');   // boot-animation/tools -> 仓库根
const IMG = path.join(ROOT, 'hdc-0.11.img');
const KERNEL_IMAGE = path.join(ROOT, 'Image');
const OUT = path.join(HERE, '..', 'js', 'data', 'facts.js');

const problems = [];
function check(cond, what) { if (!cond) problems.push(what); }
function bail(what) { console.error('抽取失败，未写出 facts.js：\n  ✗ ' + what); process.exit(1); }

const buf = readFileSync(IMG);
const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
const u16le = (o) => u8[o] | (u8[o + 1] << 8);
const u32le = (o) => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
const bytesAt = (o, n) => u8.subarray(o, o + n);
const ascii = (o, n) => String.fromCharCode(...bytesAt(o, n)).replace(/\0.*$/, '');
const hex = (v, w = 4) => '0x' + v.toString(16).padStart(w, '0');
const oct = (v) => '0' + v.toString(8);

// ---- 分区起点：MBR 的第一个分区项（LBA 2 起） ---------------------------
const PART_OFF = 0x400;                     // 512 * 2
const pte = 0x1be;
check(u16le(0x1fe) === 0xaa55, `MBR 签名不是 0x55AA，实得 ${hex(u16le(0x1fe))}`);
const partType = u8[pte + 4];
const partBootFlag = u8[pte];
const partLbaStart = u32le(pte + 8);
const partSectors = u32le(pte + 12);
check(partType === 0x81, `分区 type 不是 0x81，实得 ${hex(partType, 2)}`);
check(partLbaStart === 2, `分区 LBA 起始不是 2，实得 ${partLbaStart}`);

// ---- 超级块：分区内 block 1 ---------------------------------------------
const SB = PART_OFF + 1024;
const superblock = {
  s_ninodes: u16le(SB + 0x00),
  s_nzones: u16le(SB + 0x02),
  s_imap_blocks: u16le(SB + 0x04),
  s_zmap_blocks: u16le(SB + 0x06),
  s_firstdatazone: u16le(SB + 0x08),
  s_log_zone_size: u16le(SB + 0x0a),
  s_max_size: u32le(SB + 0x0c),
  s_magic: u16le(SB + 0x10),
  s_state: u16le(SB + 0x12),
};
check(superblock.s_magic === 0x137f, `超级块 magic 不是 0x137F，实得 ${hex(superblock.s_magic)}`);

const zoneSize = 1024 << superblock.s_log_zone_size;
const imapStart = PART_OFF + 2 * 1024;
const zmapStart = imapStart + superblock.s_imap_blocks * 1024;
const inodeStart = zmapStart + superblock.s_zmap_blocks * 1024;
const inodeBlocks = Math.ceil(superblock.s_ninodes * 32 / 1024);
const dataStart = inodeStart + inodeBlocks * 1024;
const inodeOff = (ino) => inodeStart + (ino - 1) * 32;
const zoneOff = (z) => dataStart + (z - superblock.s_firstdatazone) * zoneSize;

check(inodeStart === PART_OFF + 13 * 1024, `inode 表起点 ${hex(inodeStart)} 不是块 13`);
check(dataStart === PART_OFF + superblock.s_firstdatazone * 1024,
  `数据区起点 ${hex(dataStart)} 与 s_firstdatazone=${superblock.s_firstdatazone} 推不出一致`);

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

// ---- MINIX V1 的 i_mode 类型位：include/const.h:6-11（I_TYPE=0170000、
// I_DIRECTORY=0040000、I_REGULAR=0100000、I_BLOCK_SPECIAL=0060000、
// I_CHAR_SPECIAL=0020000、I_NAMED_PIPE=0010000）-----------------------------
// 换算成十六进制是掩码 0xf000、目录 0x4000、常规 0x8000、块设备 0x6000、字符设备 0x2000、
// FIFO 0x1000。0.11 在 fs/namei.c:37-56 读盘后把类型翻成自己的 S_IF*（include/sys/stat.h:23-27：
// S_IFDIR=0040000 → 内存里 S_IFDIR=0x2000 等），所以按 modeStr 里那个 0xc000 掩码判类型会把
// /dev 下的字符设备（i_mode=0x21b6）认成未知——这里按 const.h 的 0xf000 判，MINIX V1 没有符号
// 链接类型（0.11 也不支持），别按 0xa000 猜。
function typeOf(mode) {
  switch (mode & 0xf000) {
    case 0x1000: return 'p';   // I_NAMED_PIPE     0010000
    case 0x2000: return 'c';   // I_CHAR_SPECIAL   0020000
    case 0x4000: return 'd';   // I_DIRECTORY      0040000
    case 0x6000: return 'b';   // I_BLOCK_SPECIAL  0060000
    case 0x8000: return '-';   // I_REGULAR        0100000
    default: return '?';
  }
}
check(typeOf(0x81cf) === '-', `typeOf 把常规文件 0x81cf 认成 ${typeOf(0x81cf)}`);
check(typeOf(0x41ed) === 'd', `typeOf 把目录 0x41ed 认成 ${typeOf(0x41ed)}`);
check(typeOf(0x21b6) === 'c', `typeOf 把字符设备 0x21b6 认成 ${typeOf(0x21b6)}`);
check(typeOf(0x61ff) === 'b', `typeOf 把块设备 0x61ff 认成 ${typeOf(0x61ff)}`);
check(typeOf(0x1124) === 'p', `typeOf 把 FIFO 0x1124 认成 ${typeOf(0x1124)}`);
check(typeOf(0x01ed) === '?', `typeOf 对没有类型位的 0x01ed 应当返回 ?，实得 ${typeOf(0x01ed)}`);

function modeStr(mode) {
  const type = typeOf(mode);
  const perm = mode & 0o777;                       // MINIX V1 的高位（type/setuid/execute）不算权限
  let s = type;
  for (let b = 6; b >= 0; b -= 3) {
    const r = (perm >> b) & 7;
    s += (r & 4 ? 'r' : '-') + (r & 2 ? 'w' : '-') + (r & 1 ? 'x' : '-');
  }
  return s;
}

// ---- 文件块号 → zone 号：fs/inode.c:105-140 的 _bmap()，0 = 没有这一块 ----
const ZONES_PER_IND = zoneSize / 2;                // 一个间接块 = 512 个 u16 zone 号
function bmap(inode, block) {
  if (block < 7) return inode.zones[block] || 0;
  block -= 7;
  if (block < ZONES_PER_IND) {
    if (!inode.ind) return 0;
    return u16le(zoneOff(inode.ind) + block * 2);
  }
  block -= ZONES_PER_IND;
  if (block < ZONES_PER_IND * ZONES_PER_IND) {
    if (!inode.dbl) return 0;
    const l1 = u16le(zoneOff(inode.dbl) + (block >> 9) * 2);
    if (!l1) return 0;
    return u16le(zoneOff(l1) + (block & (ZONES_PER_IND - 1)) * 2);
  }
  return 0;
}

// ---- 目录项 16B、名字 14B（include/linux/fs.h:36,157-160），按 i_size 跨块读 ----
const DIR_ENTRY_LEN = 16;
const NAME_LEN = 14;
function readDir(ino) {
  const dir = parseInode(ino);
  const entries = [];
  const blocks = Math.ceil(dir.size / zoneSize);
  for (let bi = 0; bi < blocks; bi++) {
    const z = bmap(dir, bi);
    if (!z) break;                                 // 空洞：后面不会再有目录项
    const base = zoneOff(z);
    const left = Math.min(zoneSize, dir.size - bi * zoneSize);
    for (let o = 0; o + DIR_ENTRY_LEN <= left; o += DIR_ENTRY_LEN) {
      const eIno = u16le(base + o);
      if (eIno === 0) continue;                    // 空闲项
      const name = ascii(base + o + 2, NAME_LEN);
      const target = parseInode(eIno);
      entries.push({
        ino: eIno, name, size: target.size, mode: target.mode, type: typeOf(target.mode),
        nlinks: target.nlinks, mtime: target.mtime, zones: target.zones[0],
      });
    }
  }
  return { inode: dir, entries, blocks };
}

// ---- 断言：推导出的布局必须自洽 -----------------------------------------
const root = parseInode(1);
check(typeOf(root.mode) === 'd', `inode 1 不是目录，i_mode=${hex(root.mode)}`);
check(root.nlinks > 0, `inode 1 i_nlinks=${root.nlinks}，偏移推导可能有误`);
check(root.zones[0] === superblock.s_firstdatazone, `/ 的 i_zone[0]=${root.zones[0]}，不是首数据区 ${superblock.s_firstdatazone}`);
const rootDir = readDir(1);
const names = rootDir.entries.map((e) => e.name);
check(names.includes('Image'), `根目录里找不到 Image，实得 ${names.join(',')}`);
check(names.includes('bin'), '根目录里找不到 bin');
// MINIX V1 的每个目录里确实有 '.' 与 '..' 两个表项（本镜像 / 的前两项 ino 都是 1），
// 递归时必须跳过，否则第一步就死在自己身上。
const dotEntries = rootDir.entries.filter((e) => e.name === '.' || e.name === '..');
check(dotEntries.length === 2 && dotEntries.every((e) => e.ino === root.ino),
  `/ 里的 '.'/'..' 表项实得 ${dotEntries.map((e) => e.name + '→' + e.ino).join(',')}，与"两项都指回根 inode 1"不符`);

const image = rootDir.entries.find((e) => e.name === 'Image');
const imageInode = parseInode(image.ino);
check(imageInode.size === 125440, `/Image i_size=${imageInode.size}，与 image-analysis 记录的 125440 不符`);
const imageSectors = Math.ceil(imageInode.size / 512);
const totalZones = Math.ceil(imageInode.size / zoneSize);
const directZones = Math.min(7, totalZones);
const inIndirect = totalZones - directZones;
// /Image 用满 7 个直接区后走间接块：真读一个间接块出来自证
const indZones = [];
if (imageInode.ind) {
  const base = zoneOff(imageInode.ind);
  for (let i = 0; i < inIndirect && i < 8; i++) indZones.push(u16le(base + i * 2));
  check(indZones.every((z) => z > superblock.s_firstdatazone && z < superblock.s_nzones),
    `间接块 ${imageInode.ind} 里读到的 zone 号不在数据区范围：${indZones.join(',')}`);
}
// bmap() 与上面手抓的间接块必须逐项一致，否则整棵树的遍历都不可信
for (let i = 0; i < directZones; i++) check(bmap(imageInode, i) === imageInode.zones[i], `bmap(/Image,${i}) 与 i_zone[${i}] 不一致`);
for (let i = 0; i < Math.min(inIndirect, 16); i++) {
  check(bmap(imageInode, directZones + i) === u16le(zoneOff(imageInode.ind) + i * 2), `bmap(/Image,${directZones + i}) 与间接块第 ${i} 项不一致`);
}
check(bmap(imageInode, totalZones) === 0, 'bmap(/Image, totalZones) 不该还有 zone');

const bin = rootDir.entries.find((e) => e.name === 'bin');
const binDir = readDir(bin.ino);
const sh = binDir.entries.find((e) => e.name === 'sh') || null;
check(bin.ino === 3, `/bin 的 inode 是 ${bin.ino}，不是 3`);

// ---- 空闲块 / 空闲节点：把 mount_root() 的两段循环照抄一遍 -----------------
// fs/super.c:269-280：
//   free=0; i=p->s_nzones;     while (--i>=0) if (!set_bit(i&8191, p->s_zmap[i>>13]->b_data)) free++;
//   free=0; i=p->s_ninodes+1;  while (--i>=0) if (!set_bit(i&8191, p->s_imap[i>>13]->b_data)) free++;
// set_bit 是 fs/bitmap.c:19 的 btsl —— Intel 位串顺序：位 j 在字节 j>>3 的第 (j&7) 位。
// 节点那段循环上界是 s_ninodes+1，多数了一位（j=0..s_ninodes）；0 号 inode 的位在 mkfs 里记成
// 已用，所以不会凭空多出一个空闲节点。块位图同理：块 0（引导块）到 s_firstdatazone-1 全记已用。
const ZONE_BITS = superblock.s_nzones;              // j = s_nzones-1 .. 0
const INODE_BITS = superblock.s_ninodes + 1;        // j = s_ninodes .. 0
function bitAt(start, j) { return (u8[start + (j >> 3)] >> (j & 7)) & 1; }
function countFreeBits(start, blocks, hi) {
  let free = 0;
  const stop = Math.min(hi, blocks * 8 * 1024);
  for (let j = stop - 1; j >= 0; j--) if (!bitAt(start, j)) free++;
  return free;
}
function firstFreeBit(start, blocks, hi) {
  const stop = Math.min(hi, blocks * 8 * 1024);
  for (let j = 0; j < stop; j++) if (!bitAt(start, j)) return j;
  return -1;
}
function clearBitsAbove(start, blocks, from) {     // from 之后应当全是 1（mkfs 把越界位记已用）
  let clear = 0;
  for (let j = from; j < blocks * 8 * 1024; j++) if (!bitAt(start, j)) clear++;
  return clear;
}
const freeZones = countFreeBits(zmapStart, superblock.s_zmap_blocks, ZONE_BITS);
const freeInodes = countFreeBits(imapStart, superblock.s_imap_blocks, INODE_BITS);
const usedZones = superblock.s_nzones - freeZones;
const usedInodes = superblock.s_ninodes - freeInodes;
const firstFreeZone = firstFreeBit(zmapStart, superblock.s_zmap_blocks, ZONE_BITS);
const firstFreeInode = firstFreeBit(imapStart, superblock.s_imap_blocks, INODE_BITS);
const tailZoneClear = clearBitsAbove(zmapStart, superblock.s_zmap_blocks, superblock.s_nzones);
const tailInodeClear = clearBitsAbove(imapStart, superblock.s_imap_blocks, superblock.s_ninodes + 1);
let headZonesUsed = 0;
for (let j = 0; j < superblock.s_firstdatazone; j++) if (bitAt(zmapStart, j)) headZonesUsed++;

// 实跑测量值：fs/super.c:274,280 打印 "39065/62000 free blocks" 与 "19520/20666 free inodes"，
// QEMU 与 Bochs 各测一次完全一致。静态推导必须复现它们，不许为了对上数去改规则。
const MEASURED = { freeZones: 39065, totalZones: superblock.s_nzones, freeInodes: 19520, totalInodes: superblock.s_ninodes };
check(freeZones === MEASURED.freeZones, `zmap 静态推导 ${freeZones} 空闲块，与实跑 ${MEASURED.freeZones} 不符（推导值 ${freeZones}/${superblock.s_nzones}）`);
check(freeInodes === MEASURED.freeInodes, `imap 静态推导 ${freeInodes} 空闲节点，与实跑 ${MEASURED.freeInodes} 不符（推导值 ${freeInodes}/${superblock.s_ninodes}）`);
check(superblock.s_nzones === 62000, `s_nzones=${superblock.s_nzones} 与实跑打印的分母 62000 不符`);
check(superblock.s_ninodes === 20666, `s_ninodes=${superblock.s_ninodes} 与实跑打印的分母 20666 不符`);
// 保留位约定：不成立的话上面两个计数只是碰巧对上，所以单独断言。
check(headZonesUsed === superblock.s_firstdatazone, `块 0..${superblock.s_firstdatazone - 1} 里有 ${superblock.s_firstdatazone - headZonesUsed} 个位是 0，"前置块记已用"的约定不成立`);
check(bitAt(zmapStart, 0) === 1, 'zmap 位 0（0 号引导块）没有被记为已用');
check(bitAt(imapStart, 0) === 1, 'imap 位 0（0 号 inode）没有被记为已用');
check(tailZoneClear === 0, `zmap 在 s_nzones 之后还有 ${tailZoneClear} 个 0 位，越界位没有全部记为已用`);
check(tailInodeClear === 0, `imap 在 s_ninodes 之后还有 ${tailInodeClear} 个 0 位，越界位没有全部记为已用`);
check(firstFreeZone >= superblock.s_firstdatazone, `第一个空闲块位 ${firstFreeZone} 落在数据区之前`);
check(firstFreeInode >= 1, `第一个空闲节点位 ${firstFreeInode} 非法`);
const bytesFromBitmap = usedZones * zoneSize;

const bitmap = {
  zoneBits: ZONE_BITS, inodeBits: INODE_BITS,
  imapBytes: superblock.s_imap_blocks * 1024, zmapBytes: superblock.s_zmap_blocks * 1024,
  freeZones, usedZones, freeInodes, usedInodes, bytesFromBitmap,
  firstFreeZone, firstFreeInode, headZonesUsed, tailZoneClear, tailInodeClear,
  measured: MEASURED,
  note: '逐位照抄 fs/super.c:269-280 的两段 while（位序 = fs/bitmap.c:19 的 btsl：字节 j>>3 的第 j&7 位）。'
    + '块位图数 j=0..s_nzones-1（j 就是 i_zone[] 里的编号，块 j 的数据在 ' + hex(dataStart) + ' + (j-s_firstdatazone)*1024）；'
    + '节点位图因为循环上界是 s_ninodes+1，数的是 j=0..s_ninodes。保留位：块 0..s_firstdatazone-1 与 inode 0'
    + ' 在 mkfs 里就记成已用，越界位也全 1（headZonesUsed/tail*Clear 三个断言在管这件事）。'
    + '打印的分母是 s_nzones / s_ninodes，所以 "20666 free inodes" 那行的分母比实际位数少 1。',
};

// ---- 递归遍历整棵树 ------------------------------------------------------
// 旧版只读 /（ino 1）和 /bin（ino 3）两个目录就得出 binDirHasHello=false，
// 被下游读成"镜像里没有 hello 可执行文件"——那是遍历宽度不够，不是事实。
const MAX_DEPTH = 6;
const KEEP_LIMIT = 700;                            // tree 的条数上限，见下面的截断规则
const NAME_KEEP = /hello|sh|rc/;                   // 目录项名里含这三个子串的一律保留

const tree = [];
const reachIno = new Set([root.ino]);               // 可达 inode 集合（含 / 自己）
const walkStat = { dirsVisited: 0, entriesSeen: 0, regSeen: 0, execSeen: 0, chrSeen: 0, blkSeen: 0,
  fifoSeen: 0, typeHist: {}, kept: 0, dropped: 0, helloRegularFiles: [], cycles: 0, depthCut: 0, badIno: 0 };
const byPath = new Map();                          // path -> 条目（含 keep 标记）

(function walk(ino, parent, depth, ancestors) {
  walkStat.dirsVisited++;
  const { entries } = readDir(ino);
  for (const e of entries) {
    if (e.name === '.' || e.name === '..') continue;
    const p = parent + '/' + e.name;
    walkStat.entriesSeen++;
    if (e.ino < 1 || e.ino > superblock.s_ninodes) { walkStat.badIno++; continue; }
    const x = {
      path: p, ino: e.ino, mode: e.mode, size: e.size, zone0: e.zones, type: e.type,
      name: e.name, depth,
      keep: e.type === 'd' || (e.type === '-' && (e.mode & 0o111) !== 0) || NAME_KEEP.test(e.name),
    };
    if (x.type === '-') walkStat.regSeen++;
    if (x.type === 'c') walkStat.chrSeen++;
    if (x.type === 'b') walkStat.blkSeen++;
    if (x.type === 'p') walkStat.fifoSeen++;
    walkStat.typeHist[x.type] = (walkStat.typeHist[x.type] || 0) + 1;
    if (x.type === '-' && (x.mode & 0o111)) walkStat.execSeen++;
    if (e.name === 'hello' && x.type === '-') walkStat.helloRegularFiles.push({ path: p, ino: e.ino });
    byPath.set(p, x);
    tree.push(x);
    reachIno.add(e.ino);
    if (x.type === 'd') {
      if (depth >= MAX_DEPTH) { walkStat.depthCut++; continue; }
      if (ancestors.has(e.ino)) { walkStat.cycles++; continue; }  // 只沿祖先链查环，硬链接不算环
      ancestors.add(e.ino);
      walk(e.ino, p, depth + 1, ancestors);
      ancestors.delete(e.ino);
    }
  }
})(1, '', 0, new Set([root.ino]));

check(walkStat.badIno === 0, `${walkStat.badIno} 个目录项指向区间外的 inode`);
check(walkStat.cycles === 0, `祖先链上出现 ${walkStat.cycles} 次 inode 环，遍历规则得改`);
check(!walkStat.helloRegularFiles.some((h) => h.path === '/bin/hello'), '/bin 里出现了 hello，旧结论要改写');
// / 本身不是任何目录的表项，单独补一条，tree 才是"所有可达路径"
tree.unshift({ path: '/', ino: root.ino, mode: root.mode, size: root.size, zone0: root.zones[0],
  type: typeOf(root.mode), name: '', depth: 0, keep: true });

// ---- 交叉自证：可达文件占的块与位图 / inode 表三方对账 -------------------
// 位号有两种约定同时存在于这块盘上：
//   mkfs/MINIX：位 j = 绝对块号 j；
//   0.11 的 iplacer：fs/bitmap.c:93 `j += i*8192 + s_firstdatazone-1`、fs/bitmap.c:68
//     `block -= s_firstdatazone-1` —— 它把位 j 当成块 j+(s_firstdatazone-1)。
// 内核自己新建的文件会落进后一套，所以这里两种位号都认，并分开计数：mount_root 数的是"0 位的个数"，
// 与约定无关，所以 39065/19520 仍然对得上；但"块 j 到底归谁"要看是哪套约定写的。
const IPLACER_SHIFT = superblock.s_firstdatazone - 1;
const reachZones = new Set();
const iplacerRefs = [];                            // 按 mkfs 约定是空闲、按 iplacer 约定已用的块
const iplacerOwners = new Set();
let reachBytes = 0;
const cover = { files: 0, singleBlock: 0, multiBlock: 0, indirect: 0, doubleIndirect: 0,
  dirs: 0, multiBlockDirs: 0 };                    // zone 链深度的覆盖统计：证明三条分支都真跑过
for (const ino of reachIno) {
  const d = parseInode(ino);
  const t = typeOf(d.mode);
  if (t === 'c' || t === 'b' || t === 'p') continue;   // 特殊文件的 i_size 是设备号，不占数据块
  reachBytes += d.size;
  const blocks = Math.ceil(d.size / zoneSize);
  if (t === 'd') { cover.dirs++; if (blocks > 1) cover.multiBlockDirs++; }
  if (t === '-') {
    cover.files++;
    if (blocks <= 1) cover.singleBlock++;
    else if (blocks <= 7) cover.multiBlock++;
    else if (blocks <= 7 + ZONES_PER_IND) cover.indirect++;
    else cover.doubleIndirect++;
  }
  for (let bi = 0; bi < blocks; bi++) {
    const z = bmap(d, bi);
    if (!z) break;
    reachZones.add(z);
    if (!bitAt(zmapStart, z)) { iplacerRefs.push(z); iplacerOwners.add(ino); }
  }
}
check(cover.doubleIndirect > 0 && cover.indirect > 0 && cover.multiBlockDirs > 0,
  `zone 链覆盖不足：直达多块 ${cover.multiBlock}、一级间接 ${cover.indirect}、二级间接 ${cover.doubleIndirect}、跨块目录 ${cover.multiBlockDirs}——bmap 的三条分支必须都被真实数据走到`);
const stillFree = iplacerRefs.filter((z) => !bitAt(zmapStart, z - IPLACER_SHIFT));
check(stillFree.length === 0,
  `有 ${stillFree.length} 个可达块两种位号约定都记为空闲（例：${stillFree.slice(0, 5).join(',')}），位图推导规则要重查`);
const metaBlocks = inodeBlocks + superblock.s_imap_blocks + superblock.s_zmap_blocks + 2;
check(reachZones.size + metaBlocks <= usedZones,
  `可达块 ${reachZones.size} + 元数据 ${metaBlocks} 已超过位图已用 ${usedZones}，不自洽`);
let staleModeSlots = 0, zeroedUsedSlots = 0;
for (let ino = 1; ino <= superblock.s_ninodes; ino++) {
  const usedBit = bitAt(imapStart, ino);
  const hasMode = u16le(inodeOff(ino)) !== 0;
  if (hasMode && !usedBit) staleModeSlots++;       // 删过文件：0.11 只清 imap 位，不清磁盘上的 i_mode
  if (!hasMode && usedBit) zeroedUsedSlots++;      // 反向：位说已用、表项全 0
}
const iplacerOwnerPaths = [...iplacerOwners].map((ino) => {
  const hit = tree.find((x) => x.ino === ino);
  return { ino, path: hit ? hit.path : '(不可达)', size: parseInode(ino).size, mode: parseInode(ino).mode };
}).sort((a, b) => a.ino - b.ino);
const account = {
  reachableInodes: reachIno.size, usedInodes, unreachableUsedInodes: usedInodes - reachIno.size,
  reachableZoneBlocks: reachZones.size, reachableBytes: reachBytes, metaBlocks,
  unaccountedUsedZones: usedZones - reachZones.size - metaBlocks,
  iplacerShift: IPLACER_SHIFT, iplacerMarkedRefs: iplacerRefs.length,
  iplacerOwners: iplacerOwnerPaths, staleModeSlots, zeroedUsedSlots,
  zonePathCoverage: cover,
  note: 'mount_root 打印的是位图 0 位的个数，与"位号→块号"的约定无关，所以静态推导能精确对上；'
    + `但可达文件引用的块里有 ${iplacerRefs.length} 个按 mkfs 约定是空闲的，它们全部由 0.11 iplacer 的`
    + ` 658 位偏移解释（${iplacerOwnerPaths.length} 个 inode 是内核自己写出来的文件）。`
    + `另有 ${staleModeSlots} 个表项 i_mode!=0 但 imap 位为 0、${zeroedUsedSlots} 个相反`
    + '——所以"已用节点数"只能按位图算，直接数 inode 表会得 '
    + `${usedInodes + staleModeSlots - zeroedUsedSlots}。`,
};

// ---- /usr/root/hello：inode + a.out 头八字段 + 各段文件区间 ---------------
const HELLO_PATH = '/usr/root/hello';
const binHasHello = binDir.entries.some((e) => e.name === 'hello');   // 只说 /bin，不再冒充全盘事实
const helloX = byPath.get(HELLO_PATH);
check(walkStat.helloRegularFiles.length === 1, `可达的名为 hello 的常规文件有 ${walkStat.helloRegularFiles.length} 个：${walkStat.helloRegularFiles.map((h) => h.path).join(', ')}`);
check(helloX !== undefined, `遍历整棵树后仍找不到 ${HELLO_PATH}`);
check(!binHasHello, `/bin 里居然有 hello，helloPath/binHasHello 两个键的取值要重定`);
check(rootDir.entries.some((e) => e.name === 'usr' && e.ino === 326), '/usr 不是 inode 326');

let helloExec = null;
if (helloX) {
  const hi = parseInode(helloX.ino);
  const brief = (i) => ({ ino: i.ino, zone0: i.zones[0], size: i.size, nlinks: i.nlinks });
  const usr = parseInode(rootDir.entries.find((e) => e.name === 'usr').ino);
  const usrRoot = parseInode(readDir(usr.ino).entries.find((e) => e.name === 'root').ino);
  const chain = [{ path: '/', ...brief(root) }, { path: '/usr', ...brief(usr) },
    { path: '/usr/root', ...brief(usrRoot) }, { path: HELLO_PATH, ...brief(hi) }];
  check(usr.nlinks === 10 && usr.size === 160 && usr.ino === 326, `/usr 实得 ino=${usr.ino} nlinks=${usr.nlinks} size=${usr.size}，与记录的 326/10/160 不符`);
  check(usrRoot.ino === 406 && usrRoot.size === 304 && usrRoot.nlinks === 5, `/usr/root 实得 ${usrRoot.ino}/${usrRoot.size}/${usrRoot.nlinks}，与记录的 406/304/5 不符`);
  check(hi.ino === 2 && hi.mode === 0x81cf && hi.size === 20591 && hi.nlinks === 1 && hi.uid === 0 && hi.gid === 0,
    `hello 的 inode 实得 ino=${hi.ino} mode=${hex(hi.mode)} size=${hi.size} nlinks=${hi.nlinks} uid=${hi.uid} gid=${hi.gid}`);
  check(hi.mtime === 1100348489, `hello 的 i_mtime=${hi.mtime}，与记录的 2004-11-13 12:21:29Z 不符`);
  check(hi.dbl === 0 && hi.ind === 672, `hello 的 i_ind/i_dbl 实得 ${hi.ind}/${hi.dbl}，与记录的 672/0 不符`);

  // include/a.out.h:8-17 的 struct exec = 8 个 unsigned long，头 32B；
  // N_TXTOFF(x)（a.out.h:45-46）在 ZMAGIC 下 = SEGMENT_SIZE(1024)，即头占满文件的第 0 块。
  const hdrOff = zoneOff(hi.zones[0]);
  const exec = {};
  ['a_magic', 'a_text', 'a_data', 'a_bss', 'a_syms', 'a_entry', 'a_trsize', 'a_drsize']
    .forEach((k, i) => { exec[k] = u32le(hdrOff + i * 4); });
  const ZMAGIC = 0o413, OMAGIC = 0o407, NMAGIC = 0o410, HEADER_BYTES = 32;
  check(exec.a_magic === ZMAGIC, `hello 的 a_magic=${oct(exec.a_magic)}，不是 ZMAGIC(0413)，下面的段区间推导要按 N_TXTOFF 重写`);
  const N_TXTOFF = exec.a_magic === ZMAGIC ? 1024 : HEADER_BYTES;
  const seg = {
    header: [0, N_TXTOFF],
    text: [N_TXTOFF, N_TXTOFF + exec.a_text],
    data: [N_TXTOFF + exec.a_text, N_TXTOFF + exec.a_text + exec.a_data],
    syms: [N_TXTOFF + exec.a_text + exec.a_data + exec.a_trsize + exec.a_drsize,
      N_TXTOFF + exec.a_text + exec.a_data + exec.a_trsize + exec.a_drsize + exec.a_syms],
  };
  seg.strtab = [seg.syms[1], hi.size];
  check(exec.a_magic === ZMAGIC && exec.a_trsize === 0 && exec.a_drsize === 0,
    `hello 带重定位信息（trsize=${exec.a_trsize} drsize=${exec.a_drsize}），syms 起点要加进 reloc`);
  check(exec.a_bss === 0, `hello 的 a_bss=${exec.a_bss}，bss 不占文件区间，i_size 恒等式要另写`);
  check(N_TXTOFF === 1024, `ZMAGIC 的 N_TXTOFF 推出来是 ${N_TXTOFF}`);
  const sum = seg.header[1] + exec.a_text + exec.a_data + exec.a_syms
    + (seg.strtab[1] - seg.strtab[0]);
  check(sum === hi.size, `头${seg.header[1]}+text${exec.a_text}+data${exec.a_data}+syms${exec.a_syms}+strtab${seg.strtab[1] - seg.strtab[0]}=${sum}，与 i_size=${hi.size} 不等`);
  // ZMAGIC 的段必须按 1024 对齐（a.out.h 的 _N_SEGMENT_ROUND / N_DATADDR），否则段区间推不出整数块
  check(exec.a_text % 1024 === 0 && exec.a_data % 1024 === 0,
    `ZMAGIC 要求 text/data 按 1024 对齐，实得 a_text=${exec.a_text} a_data=${exec.a_data}`);

  const bodyZone = bmap(hi, 1);                     // 正文第 2 块（文件偏移 1024）
  check(bodyZone === 662, `正文首块（文件块 1）的 zone 是 ${bodyZone}，不是记录的 662`);
  const strImgOff = zoneOff(bodyZone) + 0x18;
  const str = ascii(strImgOff, 14);
  check(str === 'Hello, world!\n', `镜像 ${hex(strImgOff, 6)} 读到的正文首串是 ${JSON.stringify(str)}`);

  helloExec = {
    path: HELLO_PATH,
    inode: { ...hi, modeStr: modeStr(hi.mode), mtimeISO: new Date(hi.mtime * 1000).toISOString() },
    chain,
    exec, headerBytes: HEADER_BYTES, aMagicStr: oct(exec.a_magic),
    magicName: exec.a_magic === ZMAGIC ? 'ZMAGIC' : exec.a_magic === NMAGIC ? 'NMAGIC' : exec.a_magic === OMAGIC ? 'OMAGIC' : '?',
    N_TXTOFF, seg, bssBytes: exec.a_bss, sectionSum: sum,
    bodyZone, bodyOff: zoneOff(bodyZone),
    string: { fileOff: N_TXTOFF + 0x18, vaddr: 0x18, imgOff: strImgOff, text: str },
  };
}

// ---- tree 的截断规则：目录 + 可执行常规文件 + 名字含 hello/sh/rc ----------
const keptRaw = tree.filter((x) => x.keep);
const TYPE_ORDER = { d: 0, '-': 1, c: 2, b: 3, l: 4, p: 5, '?': 6 };
keptRaw.sort((a, b) => (TYPE_ORDER[a.type] - TYPE_ORDER[b.type]) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const kept = keptRaw.slice(0, KEEP_LIMIT).map((x) => ({ path: x.path, ino: x.ino, mode: x.mode, size: x.size, zone0: x.zone0 }));
walkStat.kept = kept.length;
walkStat.dropped = walkStat.entriesSeen - kept.length;   // 含"被规则丢掉"与"被上限丢掉"
const droppedOverLimit = Math.max(0, keptRaw.length - KEEP_LIMIT);
const keepDirs = keptRaw.filter((x) => x.type === 'd').length;
const keepExec = keptRaw.filter((x) => x.type === '-' && (x.mode & 0o111)).length;
const keepName = keptRaw.filter((x) => x.type !== 'd' && !(x.type === '-' && (x.mode & 0o111))).length;
check(kept.some((e) => e.path === HELLO_PATH), `截断把 ${HELLO_PATH} 丢掉了`);
check(kept.some((e) => e.path === '/bin/sh'), '截断把 /bin/sh 丢掉了');
check(kept.some((e) => e.path === '/'), 'tree 里居然没有 /（walk 之后补的那一条没生效）');

const typeNote = 'type 字符按 include/const.h:6-11 的 MINIX V1 类型位（掩码 0xf000）判：'
  + Object.entries(walkStat.typeHist).map(([k, v]) => `'${k}'=${v}`).join('、')
  + '。旧 modeStr 用 0xc000 判类型，会把字符设备（0x2xxx）漏成未知、把块设备（0x6xxx）当成目录。';

const treeNote = `从 /（ino 1）递归遍历，深度上限 ${MAX_DEPTH}（${walkStat.depthCut} 个目录因超深未下探），`
  + `跳过 ino=0 的空闲项与 . / ..，只沿祖先链检测 inode 环（命中 ${walkStat.cycles} 次）。`
  + `共访问 ${walkStat.dirsVisited} 个目录、看到 ${walkStat.entriesSeen} 个条目`
  + `（常规文件 ${walkStat.regSeen}，其中 i_mode&0111 的可执行文件 ${walkStat.execSeen}；字符设备 ${walkStat.chrSeen}、块设备 ${walkStat.blkSeen}、FIFO ${walkStat.fifoSeen}）。`
  + `tree 只保留三类：目录 ${keepDirs} 条、可执行常规文件 ${keepExec} 条、`
  + `名字含 hello/sh/rc 的其余条目 ${keepName} 条（三类共 ${keptRaw.length} 条），`
  + `按 目录→可执行→名字命中 再按路径排序后取前 ${KEEP_LIMIT} 条，实得 ${kept.length} 条（因上限丢弃 ${droppedOverLimit} 条）；`
  + `被规则本身丢掉的是 ${walkStat.entriesSeen - keptRaw.length} 条不可执行、名字也不含 hello/sh/rc 的常规文件`
  + `（源码、.o、库、文档等；其中 ${tree.filter((x) => !x.keep && /^\/(image|mnt)\//.test(x.path)).length} 条在 /image 与 /mnt 下的那两份根目录副本里）。`
  + `mode 是磁盘上的原始 i_mode（MINIX V1 类型位，掩码 0xf000，见 include/const.h），zone0 = i_zone[0]。`;

// ---- Image 文件本身 ------------------------------------------------------
const kImage = readFileSync(KERNEL_IMAGE);
const kernelFile = {
  bytes: kImage.length,
  bootsectBytes: 0x200,
  setupBytes: 0x800,
  systemStart: 0xa00,
  systemBytes: kImage.length - 0xa00,
  sectors: Math.ceil(kImage.length / 512),
  bootSig: u16leFrom(kImage, 0x1fe),
};
function u16leFrom(b, o) { return b[o] | (b[o + 1] << 8); }
check(kernelFile.bootSig === 0xaa55, `Image 的 bootsect 末尾签名不是 0xAA55，实得 ${hex(kernelFile.bootSig)}`);

// ---- 布局条（供磁盘面板直接渲染） ---------------------------------------
const layout = [
  { name: 'MBR', blockFrom: null, blockTo: null, off: 0, bytes: 512, note: '扇区 0，分区表 + 0x55AA' },
  { name: 'gap', blockFrom: null, blockTo: null, off: 512, bytes: PART_OFF - 512, note: '未使用' },
  { name: '引导块 Shoelace', blockFrom: 0, blockTo: 0, off: PART_OFF, bytes: 1024, note: '"ShoeLace" + 0x5FE 处 0xAA55' },
  { name: '超级块', blockFrom: 1, blockTo: 1, off: SB, bytes: 1024, note: 'MINIX V1 magic 0x137F' },
  { name: `inode 位图 ×${superblock.s_imap_blocks}`, blockFrom: 2, blockTo: 1 + superblock.s_imap_blocks, off: imapStart, bytes: superblock.s_imap_blocks * 1024, note: '每 bit 一个 inode' },
  { name: `块位图 ×${superblock.s_zmap_blocks}`, blockFrom: 2 + superblock.s_imap_blocks, blockTo: 1 + superblock.s_imap_blocks + superblock.s_zmap_blocks, off: zmapStart, bytes: superblock.s_zmap_blocks * 1024, note: '每 bit 一个 zone' },
  { name: `inode 表 ${inodeBlocks} 块`, blockFrom: 2 + superblock.s_imap_blocks + superblock.s_zmap_blocks, blockTo: 1 + superblock.s_imap_blocks + superblock.s_zmap_blocks + inodeBlocks, off: inodeStart, bytes: inodeBlocks * 1024, note: '每项 32B，inode 1 起' },
  { name: `数据区 ${superblock.s_nzones - superblock.s_firstdatazone} 块`, blockFrom: superblock.s_firstdatazone, blockTo: superblock.s_nzones, off: dataStart, bytes: buf.length - dataStart, note: '所有文件内容，含 /Image' },
];

if (problems.length) {
  console.error('抽取失败，未写出 facts.js：');
  problems.forEach((p) => console.error('  ✗ ' + p));
  process.exit(1);
}

// 物理内存大小：从模拟器配置里读，不手打。QEMU 的 -m 与 Bochs 的 megs 必须一致。
function readMemMB() {
  const docker = readFileSync(path.join(ROOT, 'Dockerfile.lab'), 'utf8');
  // 只认 QEMU 那一行的 -m（Dockerfile 里 install -D -m 0755 也叫 -m）
  const qemu = /-accel tcg[^\n]*?\s-m\s+(\d+)/.exec(docker);
  const bxrcPath = path.join(ROOT, 'HIT-OSLab-master', 'Resources', 'hit-oslab-linux-20110823',
    'oslab', 'bochs', 'bochsrc.bxrc');
  const bochs = /megs:\s*(\d+)/.exec(readFileSync(bxrcPath, 'utf8'));
  if (!qemu || !bochs) bail('读不到模拟器内存配置：Dockerfile.lab -m / bochsrc.bxrc megs');
  if (qemu[1] !== bochs[1]) bail(`QEMU ${qemu[1]}MB 与 Bochs ${bochs[1]}MB 不一致`);
  return Number(qemu[1]);
}

// 内核符号地址：帧表里所有 EIP/函数地址都从这里取，不靠猜。
const WANT = ['pg_dir', 'startup_32', 'setup_idt', 'setup_gdt', 'pg0', 'pg1', 'pg2', 'pg3',
  'after_page_tables', 'init', 'main', 'sched_init', 'copy_process', 'mem_init', 'sys_write',
  'do_execve', 'tty_read', 'tty_write', 'con_write', 'sys_call_table', 'task',
  'memory_end', 'buffer_memory_end', 'main_memory_start', 'user_stack', 'end', '_end'];
function readSymbols() {
  const p = path.join(ROOT, 'HIT-OSLab-master', 'Resources', 'hit-oslab-linux-20110823',
    'oslab', 'linux-0.11', 'System.map');
  const out = {};
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = /^([0-9a-f]{8})\s+([A-Za-z])\s+(\S+)$/.exec(line.trim());
    if (m && WANT.indexOf(m[3]) >= 0) out[m[3]] = parseInt(m[1], 16);
  }
  const missing = WANT.filter((w) => out[w] === undefined);
  if (missing.length) bail(`System.map 里找不到符号：${missing.join(', ')}`);
  return { _src: 'linux-0.11/System.map（实验内核编译产物）', ...out };
}

const MEM_MB = readMemMB();
const EXT_MEM_K = MEM_MB * 1024 - 1024;                 // setup.s 的 INT 15h AH=88h 只报 1MB 以上
const mem = {
  BOOTSEG: 0x07c0, INITSEG: 0x9000, SETUPSEG: 0x9020, SYSSEG: 0x1000,
  SYSSIZE: 0x3000, SETUPLEN: 4, ENDSEG: 0x1000 + 0x3000,
  LOADED_AT: 0x7c00, VIDEO_MEM: 0xb8000,
  MEM_MB, EXT_MEM_K,
  MEM_WINDOW_LOW: 0x00100000,                            // 面板"引导期"视窗口
  MEM_WINDOW_ALL: 0x01000000,                            // 面板"内核期"视窗口 = 页表恒等映射范围
  // init/main.c:110-121 的算法照抄一遍，让帧表直接引用而不是各自心算
  MEMORY_END: Math.min((1 << 20) + (EXT_MEM_K << 10), 16 * 1024 * 1024) & 0xfffff000,
};
mem.BUFFER_MEMORY_END = mem.MEMORY_END > 12 * 1024 * 1024 ? 4 * 1024 * 1024
  : mem.MEMORY_END > 6 * 1024 * 1024 ? 2 * 1024 * 1024 : 1 * 1024 * 1024;
mem.MAIN_MEMORY_START = mem.BUFFER_MEMORY_END;
check(mem.MEMORY_END === MEM_MB * 1024 * 1024, `memory_end 推导 ${mem.MEMORY_END} 与 ${MEM_MB}MB 不符`);
check(mem.MEM_WINDOW_ALL === 16 * 1024 * 1024, 'head.s 的页表只映射 16MB，视窗口上限须等于它');
if (problems.length) {
  console.error('抽取失败，未写出 facts.js：');
  problems.forEach((p) => console.error('  ✗ ' + p));
  process.exit(1);
}

const facts = {
  generatedFrom: { hdc: path.relative(ROOT, IMG).replace(/\\/g, '/'), image: path.relative(ROOT, KERNEL_IMAGE).replace(/\\/g, '/') },
  disk: {
    bytes: buf.length, sectors: Math.floor(buf.length / 512), sectorSize: 512, blockSize: 1024,
    mbrSignature: 0xaa55, partBootFlag, partType, partLbaStart, partSectors,
    dev: 0x80, layout,
  },
  shoelace: { off: PART_OFF, magic: ascii(PART_OFF + 3, 9), sig: u16le(PART_OFF + 0x5fe) },
  superblock,
  fs: { imapStart, zmapStart, inodeStart, inodeBlocks, dataStart, zoneSize, inodeOff: null, note: 'offset( block N ) = 0x400 + N*1024；inode N 表项 = ' + hex(inodeStart) + ' + (N-1)*32' },
  bitmap: { ...bitmap, account },
  walk: { maxDepth: MAX_DEPTH, keepLimit: KEEP_LIMIT, nameKeep: String(NAME_KEEP), note: treeNote, typeNote: typeNote, ...walkStat },
  // 根目录自己也是一个条目：树里的每个目录都来自父目录的表项，/ 例外，单独补一条。
  tree: '@@TREE@@',                                 // 占位符，输出时换成一条一行的数组
  rootInode: root,
  rootDir: rootDir.entries,
  imageInode: {
    ...imageInode, modeStr: modeStr(imageInode.mode), typeStr: typeOf(imageInode.mode),
    totalZones, directZones, inIndirect, sectors: imageSectors,
    firstZoneOff: zoneOff(imageInode.zones[0]), lastDirectOff: zoneOff(imageInode.zones[directZones - 1]),
    indZoneOff: imageInode.ind ? zoneOff(imageInode.ind) : null, indZones,
  },
  binDir: binDir.entries,
  // 两个互不干扰的事实：整棵树里 hello 在哪 / 只问 /bin 时有没有 hello。
  // 旧键 binDirHasHello=false 曾被下游读成"镜像里没有 hello 这个文件"。
  helloPath: HELLO_PATH,
  binHasHello,
  helloChain: helloExec ? helloExec.chain : [],
  helloExec,
  shInode: sh ? { ...parseInode(sh.ino), modeStr: modeStr(parseInode(sh.ino).mode) } : null,
  kernelFile,
  mem,
  symbols: readSymbols(),
};

const treeLines = kept.map((x) => '  ' + JSON.stringify(x)).join(',\n');
let body = '// GENERATED by tools/extract-disk-facts.mjs — do not edit by hand\n'
  + '// re-run: node boot-animation/tools/extract-disk-facts.mjs\n'
  + 'window.L011_FACTS = ' + JSON.stringify(facts, null, 1) + ';\n';
const tokenCount = body.split('"@@TREE@@"').length - 1;
if (tokenCount !== 1) bail(`tree 占位符在 JSON 里出现 ${tokenCount} 次（应为 1），输出格式变了`);
body = body.replace('"@@TREE@@"', '[\n' + treeLines + '\n  ]');
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, body);

const fmt = (o) => hex(o, 6);
console.log(`superblock magic = ${hex(superblock.s_magic)} (expect 0x137f)`);
console.log(`firstdatazone = ${superblock.s_firstdatazone}, ninodes = ${superblock.s_ninodes}, nzones = ${superblock.s_nzones}`);
console.log(`inode table @ ${fmt(inodeStart)} (${inodeBlocks} blocks), data @ ${fmt(dataStart)}`);
console.log(`root dir: ${rootDir.entries.length} 项, /Image ino=${imageInode.ino} @ ${fmt(imageInode.off)} size=${imageInode.size} mode=${hex(imageInode.mode)} 权限=${modeStr(imageInode.mode)}`);
console.log(`/Image zone 分配：直接 ${directZones} + 间接 ${inIndirect} = ${totalZones} 个 ${zoneSize}B zone`);
console.log(`/Image 首 zone ${imageInode.zones[0]} @ 镜像 ${fmt(zoneOff(imageInode.zones[0]))}；间接块 ${hex(imageInode.ind)} @ ${fmt(zoneOff(imageInode.ind))} 前 8 项 = ${indZones.join(',')}`);
console.log(`/bin/sh ino=${sh ? sh.ino : '未找到'} size=${sh ? sh.size : '-'} mode=${sh ? hex(sh.mode) + ' 权限=' + modeStr(sh.mode) : '-'}`);
console.log(`位图静态推导：${freeZones}/${superblock.s_nzones} free blocks、${freeInodes}/${superblock.s_ninodes} free inodes`);
console.log(`  实跑（QEMU + Bochs 各一次）：${MEASURED.freeZones}/${MEASURED.totalZones}、${MEASURED.freeInodes}/${MEASURED.totalInodes} → ${freeZones === MEASURED.freeZones && freeInodes === MEASURED.freeInodes ? '一致' : '不一致'}`);
console.log(`  保留位：块 0..${superblock.s_firstdatazone - 1} 全已用 ${headZonesUsed}/${superblock.s_firstdatazone}、inode 0 已用、越界 0 位 = ${tailZoneClear}/${tailInodeClear}、首个空闲位 zone=${firstFreeZone} inode=${firstFreeInode}`);
console.log(`  已用 ${usedZones} 块 × ${zoneSize}B = ${bytesFromBitmap}B，节点 ${usedInodes}/${superblock.s_ninodes}`);
console.log(`  对账：可达 inode ${account.reachableInodes} / 位图已用 ${account.usedInodes}（差 ${account.unreachableUsedInodes}）；可达块 ${account.reachableZoneBlocks} + 元数据 ${account.metaBlocks} ≤ 已用 ${usedZones}（剩 ${account.unaccountedUsedZones} 块说不清归属）；iplacer 偏移位号解释 ${account.iplacerMarkedRefs} 个引用，归属 ${account.iplacerOwners.length} 个内核自己写出来的 inode：${account.iplacerOwners.map((o) => `${o.ino}(${o.path})`).join(' ')}`);
console.log(`  inode 表脏值：i_mode!=0 但 imap 位为 0 的 ${account.staleModeSlots} 个、反过来 ${account.zeroedUsedSlots} 个 → 已用节点数只能按位图算`);
console.log(`  zone 链覆盖（可达文件 ${account.zonePathCoverage.files} 个 / 目录 ${account.zonePathCoverage.dirs} 个）：单块 ${account.zonePathCoverage.singleBlock}、仅直达多块 ${account.zonePathCoverage.multiBlock}、走一级间接 ${account.zonePathCoverage.indirect}、走二级间接 ${account.zonePathCoverage.doubleIndirect}；跨块目录 ${account.zonePathCoverage.multiBlockDirs} 个`);
console.log(`遍历：${walkStat.dirsVisited} 个目录 / ${walkStat.entriesSeen} 条目（类型分布 ${Object.entries(walkStat.typeHist).map(([k, v]) => `${k}=${v}`).join(' ')}，其中可执行 ${walkStat.execSeen}）；环 ${walkStat.cycles}、坏 ino ${walkStat.badIno}、超深截断 ${walkStat.depthCut} 个目录`);
console.log(`tree 截断：保留 ${kept.length} 条（目录 ${keepDirs} + 可执行 ${keepExec} + 名字命中 ${keepName} = 候选 ${keptRaw.length}，上限 ${KEEP_LIMIT}，超限丢 ${droppedOverLimit}）`);
if (helloExec) {
  console.log(`${HELLO_PATH}：ino=${helloExec.inode.ino} 表项 @ ${fmt(helloExec.inode.off)} mode=${hex(helloExec.inode.mode)}(${helloExec.inode.modeStr}) size=${helloExec.inode.size} nlinks=${helloExec.inode.nlinks} mtime=${helloExec.inode.mtime}=${helloExec.inode.mtimeISO}`);
  console.log(`  i_zone[0..6]=${helloExec.inode.zones.join(',')} i_ind=${helloExec.inode.ind} i_dbl=${helloExec.inode.dbl}`);
  console.log(`  a.out ${helloExec.aMagicStr}/${helloExec.magicName} text=${helloExec.exec.a_text} data=${helloExec.exec.a_data} bss=${helloExec.exec.a_bss} syms=${helloExec.exec.a_syms} entry=${helloExec.exec.a_entry} trsize=${helloExec.exec.a_trsize} drsize=${helloExec.exec.a_drsize}；N_TXTOFF=${helloExec.N_TXTOFF}`);
  console.log(`  段区间：头${JSON.stringify(helloExec.seg.header)} text${JSON.stringify(helloExec.seg.text)} data${JSON.stringify(helloExec.seg.data)} syms${JSON.stringify(helloExec.seg.syms)} strtab${JSON.stringify(helloExec.seg.strtab)}，加总 ${helloExec.sectionSum} == i_size ${helloExec.inode.size}`);
  console.log(`  正文首块 zone ${helloExec.bodyZone} @ 镜像 ${fmt(helloExec.bodyOff)}；"Hello, world!\\n" @ 文件偏移 ${helloExec.string.fileOff} = 虚地址 ${hex(helloExec.string.vaddr, 4)} = 镜像 ${fmt(helloExec.string.imgOff)}`);
  console.log(`  链：${helloExec.chain.map((c) => `${c.path}(ino ${c.ino}, zone0 ${c.zone0})`).join(' → ')}`);
}
console.log(`/bin 里有 hello 吗：${binHasHello ? '有' : '没有'}；整棵树的结论：hello 在 ${HELLO_PATH}（旧键 binDirHasHello 的"没有"只适用于 /bin）`);
console.log(`符号实测 ${Object.keys(facts.symbols).length - 1} 个：main=${hex(facts.symbols.main, 8)} init=${hex(facts.symbols.init, 8)} do_execve=${hex(facts.symbols.do_execve, 8)} con_write=${hex(facts.symbols.con_write, 8)} user_stack=${hex(facts.symbols.user_stack, 8)} _end=${hex(facts.symbols._end, 8)}`);
console.log(`物理内存 ${mem.MEM_MB}MB（QEMU -m 与 Bochs megs 一致）→ EXT_MEM_K=${mem.EXT_MEM_K} memory_end=${hex(mem.MEMORY_END, 8)} buffer_end=${hex(mem.BUFFER_MEMORY_END, 8)} main_start=${hex(mem.MAIN_MEMORY_START, 8)}`);
console.log(`Image 文件 ${kernelFile.bytes}B = ${kernelFile.sectors} 扇区, system ${kernelFile.systemBytes}B`);
console.log(`✓ 写出 ${path.relative(ROOT, OUT).replace(/\\/g, '/')}`);
