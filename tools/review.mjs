// Run all desktop checks directly on file:// or on an existing local server.
// The optional Playwright package is used only by this development tool.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = new URL(process.argv.slice(2).find(arg => !arg.startsWith('--')) || '../index.html', import.meta.url);
if (base.protocol !== 'file:' && !(base.protocol === 'http:' && ['127.0.0.1','localhost'].includes(base.hostname))) {
  throw new Error('Only file:// or local HTTP pages are supported');
}
const browser = await chromium.launch();
try {
  console.log('Chromium', browser.version(), base.protocol);
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('requestfailed', r => errors.push(r.url().split('/').pop() + ' ' + r.failure()?.errorText));
  await page.goto(base.href);
  for (const name of ['desktop', 'layout', 'playback']) {
    const run = (0, eval)('(' + readFileSync(new URL('./review-' + name + '.js', import.meta.url), 'utf8') + ')');
    console.log(name, JSON.stringify(await run(page)));
  }
  await page.setViewportSize({width:1366, height:768});
  await page.goto(base.href + '#step=0');
  await page.emulateMedia({reducedMotion:'reduce'});
  const route = [0,42,56,105,144,187,209,227,233,263,279,280,296,315,317,319];
  const snapshots = new Map();
  for (const n of route.concat(route.slice().reverse())) {
    await page.locator('#controls select').selectOption(String(n));
    const s = await page.evaluate(() => JSON.stringify(L011.state));
    if (JSON.parse(s).no !== n || (snapshots.has(n) && snapshots.get(n) !== s)) {
      throw new Error('Non-deterministic state at ' + n);
    }
    snapshots.set(n, s);
  }
  console.log('forward/reverse snapshots', snapshots.size);
  if (process.argv.includes('--screenshots')) {
    const dir = new URL('../output/playwright/after/', import.meta.url);
    mkdirSync(dir, {recursive:true});
    for (const n of [0,56,279,280,317,319]) {
      await page.goto(base.href + '?shot=' + n + '#step=' + n);
      if (n === 280) await page.locator('[data-view=vga]').click();
      await page.evaluate(() => document.activeElement.blur());
      await page.screenshot({path:fileURLToPath(new URL('step-' + n + '.png', dir))});
    }
    console.log('screenshots', 6);
  }
  if (errors.length) throw new Error(errors.slice(0,5).join('\n'));
} finally {
  await browser.close();
}
