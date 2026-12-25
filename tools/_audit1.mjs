// 临时审计脚本：载入帧表，按 mode 输出。usage: node boot-animation/tools/_audit1.mjs <mode> [args]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const B = (...p) => path.join(ROOT, 'boot-animation', ...p);
globalThis.window = globalThis;

const tags = readFileSync(B('index.html'), 'utf8')
  .match(/<script src="(js\/[^"]+)"><\/script>/g)
  .map((s) => /src="([^"]+)"/.exec(s)[1]);
for (const rel of tags) {
  if (rel.indexOf('js/player.js') === 0 || rel.indexOf('js/ui-') === 0) continue;
  (0, eval)(readFileSync(B(...rel.split('/')), 'utf8'));
}

export const L = globalThis.L011;
export const F = L.STEPS;
export const FACTS = globalThis.L011_FACTS;
export const h = (n) => '0x' + Number(n).toString(16).toUpperCase().padStart(n >= 0x10000 ? 6 : 4, '0');
export const at = (n) => L.buildState(F, n);

const mode = process.argv[2];
const arg = process.argv[3];

if (mode === 'anchors') {
  for (const f of F) {
    if (!f.anchor) continue;
    const s = at(f.no);
    console.log(`\n===== 帧 ${f.no} anchor phase=${f.phase} mode=${s.mode} window=${s.memWindow} =====`);
    console.log('phys:');
    for (const r of s.phys) console.log(`   ${r.name.padEnd(18)} ${h(r.start)} +${h(r.size)} (${r.size})  from=${r.from || ''}`);
    console.log('regs:', JSON.stringify(s.regs));
  }
}

if (mode === 'physdiff') {
  let prev = null;
  for (const f of F) {
    if (!f.phys) continue;
    const ups = (f.phys.upsert || []);
    const s = at(f.no);
    console.log(`帧 ${f.no} [${f.phase}] ${f.tag}${f.phys.drop ? ' drop=' + f.phys.drop.join(',') : ''}`);
    for (const u of ups) console.log(`    ${u.name.padEnd(18)} ${h(u.start)} +${h(u.size)}`);
  }
}

if (mode === 'physstate') { // 全帧最终 phys 表
  const s = at(Number(arg));
  console.log(`帧 ${arg}:`);
  for (const r of s.phys) console.log(`   ${r.name.padEnd(18)} ${h(r.start)} +${h(r.size)}  end=${h(r.start + r.size)}`);
}

if (mode === 'reg') { // 某个寄存器的全部写入历史
  const k = arg;
  for (const f of F) if (f.regs && k in f.regs) {
    const s = at(f.no);
    console.log(`帧 ${String(f.no).padStart(3)} [${f.phase.slice(0,8).padEnd(8)}] ${k}=0x${(f.regs[k] >>> 0).toString(16)}`);
  }
}

if (mode === 'regtrace') { // 某寄存器每帧的继承值（找"再没被写过但值错了"的区间）
  const k = arg;
  let last = null;
  for (const f of F) {
    const s = at(f.no);
    const v = s.regs[k];
    const w = f.regs && k in f.regs;
    if (v !== last || w) {
      console.log(`帧 ${String(f.no).padStart(3)} ${w ? '写' : '  '} ${k} = ${v === undefined ? '—' : '0x' + (v >>> 0).toString(16)}`);
      last = v;
    }
  }
}

if (mode === 'frames') { // 帧范围 + 关键字段摘要
  const [a, b] = arg.split('-').map(Number);
  for (let i = a; i <= b; i++) {
    const f = F[i]; if (!f) continue;
    const s = at(i);
    const keys = Object.keys(f).filter((k) => !['no', 'phase', 'what', 'why', 'cite', 'tag', 'src', 'anchor', 'focus', 'current'].includes(k));
    console.log(`\n--帧 ${i} [${f.phase}]${f.anchor ? ' ANCHOR' : ''} ${f.tag} keys=${keys.join(',')} src=${f.src && f.src.file}:${f.src && f.src.line}`);
    console.log(`   what: ${f.what}`);
    if (f.regs) console.log(`   regs: ${Object.entries(f.regs).map(([k, v]) => `${k}=0x${(v >>> 0).toString(16)}`).join(' ')}`);
    if (f.phys) console.log(`   phys: upsert=${(f.phys.upsert || []).map((u) => `${u.name}@${h(u.start)}+${h(u.size)}`).join(' ')} drop=${(f.phys.drop || []).join(',')}`);
    if (f.cite) console.log(`   cite: ${f.cite}`);
  }
}

if (mode === 'symscan') {
  const rx = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(0x[0-9A-Fa-f]{3,})/g;
  const hits = new Map();
  for (const f of F) {
    const txt = [f.what, f.why, f.cite, JSON.stringify(f.regs || {}), JSON.stringify(f.phys || {}), JSON.stringify(f.procs || {})].join('\n');
    let m;
    while ((m = rx.exec(txt))) {
      const key = m[1] + '@' + parseInt(m[2], 16);
      if (!hits.has(key)) hits.set(key, []);
      hits.get(key).push(f.no);
    }
  }
  for (const [k, v] of [...hits].sort()) console.log(`${k}\t帧 ${v.join(',')}`);
}

// 符号地址比对 System.map
if (mode === 'symcheck') {
  const MAP = path.join(ROOT, 'HIT-OSLab-master/Resources/hit-oslab-linux-20110823/oslab/linux-0.11/System.map');
  const sym = new Map();
  for (const line of readFileSync(MAP, 'utf8').split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{8})(\s+)(\S)\s+(\S+)$/.exec(line.trim());
    if (!m) continue;
    if (!sym.has(m[4])) sym.set(m[4], parseInt(m[1], 16));
  }
  const REGNAMES = new Set(['CS', 'IP', 'DS', 'ES', 'FS', 'GS', 'SS', 'SP', 'AX', 'BX', 'CX', 'DX', 'SI', 'DI',
    'EIP', 'ESP', 'EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP', 'EFLAGS', 'CR0', 'CR2', 'CR3', 'CR4',
    'AX@', 'PE', 'PG', 'MP', 'EM', 'TS', 'ET', 'IF', 'TF', 'PF', 'CF', 'ZF', 'SF', 'OF', 'GDT', 'IDT', 'TSS', 'LDT']);
  const rx = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(0x[0-9A-Fa-f]{3,})/g;
  const rows = [];
  for (const f of F) {
    const txt = [f.what, f.why, f.cite, JSON.stringify(f.regs || {}), JSON.stringify(f.phys || {}), JSON.stringify(f.procs || {})].join('\n');
    let m;
    while ((m = rx.exec(txt))) {
      const name = m[1], val = parseInt(m[2], 16);
      if (REGNAMES.has(name.toUpperCase())) continue;
      if (sym.has(name)) {
        if (sym.get(name) !== val) rows.push(`MISMATCH ${name}: 帧 ${f.no} 写 0x${val.toString(16)}，System.map=0x${sym.get(name).toString(16)}`);
      } else {
        rows.push(`UNKNOWN ${name}=0x${val.toString(16)} @帧 ${f.no}`);
      }
    }
  }
  for (const r of [...new Set(rows)].sort()) console.log(r);
}

// 追加：校验 cite 里写死的「实测字节」是否与 Image / hdc 二进制一致
if (mode === 'bytes') {
  const { readFileSync: rf } = await import('node:fs');
  const KR = path.join(ROOT, 'HIT-OSLab-master/Resources/hit-oslab-linux-20110823/oslab/linux-0.11');
  const img = rf(path.join(KR, 'Image'));
  const hdc = rf(path.join(ROOT, 'hdc-0.11.img'));
  const R1 = /字节\s+((?:[0-9a-f]{2}[ ]?)+?)\s*@\s*(?:\.?\/)?(Image|hdc)\s*(?:偏移\s*)?(0x[0-9A-Fa-f]{2,})/g;
  const R2 = /(Image|hdc)\s+(0x[0-9A-Fa-f]{2,})\s*(?:[–-]\s*(0x[0-9A-Fa-f]{2,}))?\s*=\s*((?:[0-9a-f]{2}[ ]?)+)/g;
  let tot = 0, bad = 0;
  for (const f of F) {
    const ln = [f.what, f.why, f.cite].join(' ');
    let m;
    while ((m = R1.exec(ln))) {
      const buf = m[2] === 'hdc' ? hdc : img, off = parseInt(m[3], 16);
      const bb = m[1].trim().split(/\s+/).filter((x) => /^[0-9a-f]{2}$/.test(x)).map((x) => parseInt(x, 16));
      tot++;
      let cur = off, ok = true;
      for (const g of m[1].split('/')) {
        const part = g.trim().split(/\s+/).filter((x) => /^[0-9a-f]{2}$/.test(x)).map((x) => parseInt(x, 16));
        if (!part.length) continue;
        for (let k = 0; k < part.length; k++) if (buf[cur + k] !== part[k]) ok = false;
        cur += part.length;
      }
      if (!ok) { bad++; console.log(`帧 ${f.no} ${m[2]}+${m[3]} 期望[${bb.length}]=${bb.map(x => x.toString(16).padStart(2, '0')).join(' ')} 实得 ${[...buf.slice(off, off + bb.length)].map((x) => x.toString(16).padStart(2, '0')).join(' ')}`); }
    }
    while ((m = R2.exec(ln))) {
      const buf = m[1] === 'hdc' ? hdc : img, off = parseInt(m[2], 16);
      const end = m[3] ? parseInt(m[3], 16) : null;
      const bb = m[4].trim().split(/\s+/).filter((x) => /^[0-9a-f]{2}$/.test(x)).map((x) => parseInt(x, 16));
      const want = end === null ? bb.length : end - off + 1;
      tot++;
      let ok = (want === bb.length);
      for (let k = 0; ok && k < bb.length; k++) if (buf[off + k] !== bb[k]) ok = false;
      if (!ok) { bad++; console.log(`帧 ${f.no} ${m[1]}+${m[2]}${m[3] ? '–' + m[3] : ''} 期望[${want}]=${bb.join(' ')} 实得 ${[...buf.slice(off, off + Math.max(want, bb.length))].map((x) => x.toString(16).padStart(2, '0')).join(' ')}`); }
    }
  }
  console.log(`checked ${tot} 处字节断言，不匹配 ${bad}`);
}
