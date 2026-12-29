// 把 boot-animation 会用到的源码文件整文件切进行，生成 js/data/sources.js
//
// usage: node boot-animation/tools/extract-sources.mjs
//
// 为什么必须烘进 JS 数据文件：页面用 file:// 双击打开，fetch 会被 CORS 拦掉，
// 代码面板没法现场去读源码树。所以行号与文本在这里一次性固化。
// 帧表里每帧带 src.expect（该行文本的前 20 字符），verify.js V2 会拿来比对——
// 源码一旦换版本，行号漂移会立刻报错而不是悄悄画错。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const L = path.join(ROOT, 'HIT-OSLab-master', 'Resources', 'hit-oslab-linux-20110823', 'oslab', 'linux-0.11');
const OUT = path.join(HERE, '..', 'js', 'data', 'sources.js');

// 实测行数，来源见各文件；不符说明读错了文件或换了版本
const EXPECTED_LINES = {
  'boot/bootsect.s': 260,
  'boot/setup.s': 229,
  'boot/head.s': 240,
  'init/main.c': 209,
  'kernel/fork.c': 148,
};

const wanted = JSON.parse(readFileSync(path.join(HERE, 'wanted-sources.json'), 'utf8'));
const sources = {};
const problems = [];
// Rebuild annotations from recorded bytes when the original disk and
// source tree are unavailable. Never silently fall back in normal mode.
const recorded = process.argv.includes('--from-bundle');
const previous = recorded ? JSON.parse(readFileSync(OUT, 'utf8')
  .split('window.L011_SOURCES = ')[1].trim().replace(/;$/, '')) : null;
if (recorded) console.log('仅复用内置源码与记录字节，未核对原始镜像或外部源码树');

for (const rel of wanted) {
  if (recorded) {
    sources[rel] = previous[rel];
    if (!sources[rel] || sources[rel].firstLine !== 1 ||
        (EXPECTED_LINES[rel] && sources[rel].lines.length !== EXPECTED_LINES[rel])) {
      problems.push(rel + ' 内置源码缺失或行数不符');
    }
    continue;
  }
  const abs = path.join(L, rel);
  let text;
  try {
    text = readFileSync(abs, 'utf8');
  } catch (e) {
    problems.push(`${rel}: 读不到（${e.code}）— ${abs}`);
    continue;
  }
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  sources[rel] = { firstLine: 1, lines };
  const want = EXPECTED_LINES[rel];
  if (want !== undefined && want !== lines.length) {
    problems.push(`${rel}: 行数 ${lines.length}，期望 ${want}`);
  }
}

// 剥离行内注释后再比对。汇编文件里两种注释风格混用：bootsect.s / setup.s 用 '!'，
// head.s 用 /* */；C 用 // 或 /*。取最先出现的那个标记。
function codeOf(rel, line) {
  const marks = /(\.s|\.asm)$/.test(rel) ? ['!', '/*'] : ['//', '/*'];
  let cut = -1;
  for (const m of marks) {
    const i = line.indexOf(m);
    if (i >= 0 && (cut < 0 || i < cut)) cut = i;
  }
  return (cut < 0 ? line : line.slice(0, cut)).trim();
}

// MBR 与 Shoelace 没有源码，只有镜像里的机器码。这里的反汇编是逐条对着
// hdc-0.11.img 的真实字节解出来的；脚本会把每条的 bytes 与镜像再比一次，
// 解错或抄错立刻失败，不会悄悄画进动画。
// 语义注释只写能确证的（助记符级别）；涉及"它在干什么"的推断留给帧表的 why。
const DISASM = {
  'hdc:mbr.asm': { base: 0x0000, at: 'hdc-0.11.img 扇区 0（WiniBoot v1.0）', lines: [
    { off: 0x00, bytes: 'b8 00 00', text: 'mov  ax, #0x0000' },
    { off: 0x03, bytes: '8e c0',    text: 'mov  es, ax' },
    { off: 0x05, bytes: '8e d0',    text: 'mov  ss, ax' },
    { off: 0x07, bytes: 'bc 00 7c', text: 'mov  sp, #0x7C00' },
    { off: 0x0A, bytes: 'b8 c0 07', text: 'mov  ax, #0x07C0' },
    { off: 0x0D, bytes: '8e d8',    text: 'mov  ds, ax' },
    { off: 0x0F, bytes: '80 ca 80', text: 'or   dl, #0x80        ! 置 DL 最高位' },
    { off: 0x12, bytes: '88 16 46 01', text: 'mov  [0x0146], dl' },
    { off: 0x16, bytes: 'be 00 00', text: 'mov  si, #0x0000' },
    { off: 0x19, bytes: 'bf 00 06', text: 'mov  di, #0x0600      ! 把自己搬到 0:0x0600' },
    { off: 0x1C, bytes: 'b9 00 01', text: 'mov  cx, #0x0100' },
    { off: 0x1F, bytes: 'fc',       text: 'cld' },
    { off: 0x20, bytes: 'f2 a5',    text: 'repne movsw' },
    { off: 0x22, bytes: 'bb f4 00', text: 'mov  bx, #0x00F4' },
    { off: 0x25, bytes: 'e8 1f 01', text: 'call #0x0147' },
    { off: 0x28, bytes: 'be be 01', text: 'mov  si, #0x01BE      ! 分区表起始' },
    { off: 0x2B, bytes: 'b3 01',    text: 'mov  bl, #0x01        ! BL = 1' },
    { off: 0x2D, bytes: 'b0 20',    text: 'mov  al, #0x20' },
    { off: 0x2F, bytes: '3a 1e bd 01', text: 'cmp  bl, [0x01BD]' },
    { off: 0x33, bytes: '75 02',    text: 'jne  #0x0037' },
    { off: 0xCB, bytes: 'bb 00 7c', text: 'mov  bx, #0x7C00' },
    { off: 0xCE, bytes: '53',       text: 'push bx' },
    { off: 0xCF, bytes: 'b8 00 00', text: 'mov  ax, #0x0000' },
    { off: 0xD2, bytes: '8e c0',    text: 'mov  es, ax' },
    { off: 0xD4, bytes: 'b8 01 02', text: 'mov  ax, #0x0201    ! AH=02 读扇区, AL=01 扇区数' },
    { off: 0xD7, bytes: '26 8a 74 01', text: 'mov  dh, es:[si+0x01]' },
    { off: 0xDB, bytes: '26 8a 4c 02', text: 'mov  cl, es:[si+0x02]' },
    { off: 0xDF, bytes: '26 8a 6c 03', text: 'mov  ch, es:[si+0x03]' },
    { off: 0xE3, bytes: '8a 16 46 01', text: 'mov  dl, [0x0146] ! 之前 or dl,0x80 存下的引导盘号' },
    { off: 0xE7, bytes: '26 ff 2e 4c 00', text: 'jmpf es:[0x004C] ! 整段没有 cd 13：直接跳进 INT 13h 的向量' },
    { off: 0x7E, bytes: 'b8 00 00', text: 'mov  ax, #0x0000' },
    { off: 0x81, bytes: '8e c0',    text: 'mov  es, ax' },
    { off: 0x83, bytes: 'bb 0e 01', text: 'mov  bx, #0x010E' },
    { off: 0x8B, bytes: 'b4 01',    text: 'mov  ah, #0x01        ! INT 16h AH=01 查是否有键待读' },
    { off: 0x8D, bytes: 'cd 16',    text: 'int  #0x16' },
    { off: 0x9F, bytes: 'a0 bd 01', text: 'mov  al, [0x01BD]     ! 分区表里那条目序号' },
    { off: 0xA2, bytes: 'fe c8',    text: 'dec  al' },
    { off: 0xA6, bytes: 'b4 00',    text: 'mov  ah, #0x00        ! INT 16h AH=00 阻塞读一个键' },
    { off: 0xA8, bytes: 'cd 16',    text: 'int  #0x16' },
    { off: 0xAD, bytes: '2c 31',    text: 'sub  al, #0x31        ! 把字符 1..9 变成数字' },
    { off: 0xAF, bytes: '3c 04',    text: 'cmp  al, #0x04' },
    { off: 0x1BE, bytes: '00 00 03 00 81 0f 26 cb 02 00 00 00 7e e4 01 00', text: 'dw   分区表项 1   ! boot=0x00(非活动!) type=0x81 LBA=2 扇区数=0x0001E47E=124030' },
  ] },
  'hdc:shoelace.asm': { base: 0x0400, at: 'hdc-0.11.img block 0（分区引导块）', lines: [
    { off: 0x00, bytes: 'eb 29', text: 'jmp  #0x002B      ! 跳过头部数据' },
    { off: 0x02, bytes: '99 53 68 6f 65 4c 61 63 65 00', text: 'db   99 53 68 6f...   ! 数据："ShoeLace" + 00，不是代码' },
    { off: 0x2B, bytes: 'ea 30 00 c0 07', text: 'jmpf #0x0030, $0x07C0   ! 线性 0x7C30' },
    { off: 0x30, bytes: '8c c8', text: 'mov  ax, cs' },
    { off: 0x32, bytes: '8e d8', text: 'mov  ds, ax       ! DS = CS' },
    { off: 0x34, bytes: '8e d0', text: 'mov  ss, ax' },
    { off: 0x36, bytes: 'bc 00 84', text: 'mov  sp, #0x8400' },
    { off: 0x39, bytes: '88 16 02 00', text: 'mov  [0x0002], dl   ! 存下引导盘号' },
    { off: 0x3D, bytes: 'f6 c2 80', text: 'test dl, #0x80' },
    { off: 0x40, bytes: '74 29', text: 'je   #0x006B' },
    { off: 0x7C, bytes: 'b8 01 00', text: 'mov  ax, #0x0001' },
    { off: 0x83, bytes: 'cd 13', text: 'int  #0x13        ! 参数未核实' },
    { off: 0x87, bytes: 'bb fe 01', text: 'mov  bx, #0x01FE  ! 出现在上述中断之后' },
    { off: 0xA9, bytes: '9a 00 00 00 10', text: 'lcall $0x1000, $0x0000  ! 目标线性 0x10000 = /Image 的 bootsect' },
    { off: 0x1FE, bytes: '55 aa', text: 'dw   #0xAA55      ! 首扇区末尾签名' },
  ] },
};

function hexBytes(rel) {
  const buf = recorded ? null : readFileSync(path.join(ROOT, 'hdc-0.11.img'));
  const spec = DISASM[rel];
  const ordered = spec.lines.slice().sort((a, b) => a.off - b.off);   // 按偏移排，行号才符合阅读顺序
  if (recorded && previous[rel].lines.length !== ordered.length) throw new Error(rel + ' 字节记录数变了');
  return ordered.map((l, i) => {
    const abs = spec.base + l.off;
    const prefix = '0x' + l.off.toString(16).padStart(4, '0') + '  ';
    if (recorded && !previous[rel].lines[i].startsWith(prefix)) throw new Error(rel + ' 偏移不符 ' + prefix);
    const real = recorded ? previous[rel].lines[i].slice(prefix.length, prefix.length + Math.max(29, l.bytes.length)).trim()
      : Array.from(buf.subarray(abs, abs + l.bytes.split(' ').length))
      .map((x) => x.toString(16).padStart(2, '0')).join(' ');
    if (real !== l.bytes) {
      problems.push(`${rel} +0x${l.off.toString(16)}: 字节实得 ${real} 注解写的 ${l.bytes}`);
    }
    const col = '0x' + l.off.toString(16).padStart(4, '0');
    return col + '  ' + l.bytes.padEnd(29) + l.text;
  });
}

for (const rel of Object.keys(DISASM)) sources[rel] = { firstLine: 1, lines: hexBytes(rel), at: DISASM[rel].at };

// 抽查：这几行是全库引用的锚点，剥掉行注释后必须逐字对得上
const SPOT = [
  ['boot/bootsect.s', 50, 'mov\tes,ax'],
  ['boot/bootsect.s', 56, 'jmpi\tgo,INITSEG'],
  ['boot/bootsect.s', 62, 'mov\tsp,#0xFF00'],
  ['boot/setup.s', 191, 'jmpi\t0,8'],
  ['boot/head.s', 205, 'movl $pg0+7,pg_dir'],
  ['boot/head.s', 216, 'movl %eax,%cr3'],
  ['init/main.c', 50, 'extern void mem_init(long start, long end);'],
  ['fs/exec.c', 182, 'int do_execve(unsigned long * eip,long tmp,char * filename,'],
];
for (const [rel, line, expect] of SPOT) {
  const got = sources[rel] && sources[rel].lines[line - 1];
  if (got === undefined) { problems.push(`${rel}:${line}: 取不到行`); continue; }
  if (codeOf(rel, got) !== expect.trim()) problems.push(`${rel}:${line}: 实得 ${JSON.stringify(codeOf(rel, got))} 期望 ${JSON.stringify(expect)}`);
}

if (problems.length) {
  console.error('抽取失败，未写出 sources.js：');
  problems.forEach((p) => console.error('  ✗ ' + p));
  process.exit(1);
}

const body = '// GENERATED by tools/extract-sources.mjs — do not edit by hand\n'
  + '// re-run: node boot-animation/tools/extract-sources.mjs\n'
  + '// 源码树：' + path.relative(ROOT, L).replace(/\\/g, '/') + '\n'
  + 'window.L011_SOURCES = ' + JSON.stringify(sources) + ';\n';
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, body);

let total = 0;
for (const rel of Object.keys(sources)) {
  const n = sources[rel].lines.length;
  total += n;
  console.log(`${rel.padEnd(28)} ${String(n).padStart(5)} 行` + (EXPECTED_LINES[rel] ? '  ✓ 行数核对' : ''));
}
console.log(`抽查 ${SPOT.length} 行逐字一致`);
console.log(`✓ 写出 ${path.relative(ROOT, OUT).replace(/\\/g, '/')}（${(body.length / 1024).toFixed(0)} KB, ${total} 行）`);
