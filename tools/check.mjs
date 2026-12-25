// 在 Node 里跑浏览器那套帧表自检，不需要 DOM。
// usage: node boot-animation/tools/check.mjs
//
// 思路：造一个 window === globalThis 的假环境，再用间接 eval 把 index.html 里
// 那串 <script src> 按同样顺序求值；这些脚本都是 IIFE + 往 window 上挂，天然可复用。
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
  if (rel.indexOf('js/player.js') === 0 || rel.indexOf('js/ui-') === 0) continue;   // 需要 DOM，跳过
  (0, eval)(readFileSync(B(...rel.split('/')), 'utf8'));
}

const failures = globalThis.L011.runVerify();
console.log(`（按 index.html 顺序求值 ${tags.length} 个脚本，跳过需 DOM 的）`);
process.exit(failures.length ? 1 : 0);
