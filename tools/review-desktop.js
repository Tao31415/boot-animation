async page => {
  // Run on a local HTTP server or directly against index.html. A fresh
  // query for each step forces a new document even with hash navigation.
  const base = page.url().split(/[?#]/)[0];
  const check = (ok, reason) => { if (!ok) throw new Error(reason); };
  const inspect = () => {
    const {state: s, ui, verify} = window.L011;
    const visible = [...document.querySelectorAll('#view .panel')].filter(p => p.clientWidth && p.clientHeight);
    const task = s.procs.find(p => (p.slot ?? p.pid) === s.current);
    const label = [...document.querySelectorAll('#regs .chip')].find(el => el.textContent.includes('当前任务'))?.textContent || '';
    const errors = [];
    if (visible.length !== 1 || visible[0].id !== 'view-' + ui.tabs.current || !visible[0].childElementCount) errors.push('panel');
    if (s.current != null && (!task || !label.includes('task[' + s.current + '] ' + task.name + ' · pid ' + task.pid))) errors.push('task');
    if (!document.querySelector('#code .cur') || verify.failures.length) errors.push('source/verify');
    const d = s.disk;
    if (ui.tabs.current === 'disk' && d) {
      const panel = visible[0];
      if (d.dev === 0 && (!panel?.textContent.includes('软驱') || panel.querySelector('.seg-dk.cur'))) errors.push('floppy');
      const op = {0:'复位',8:'读取参数',21:'查询类型'}[d.ah];
      if (op && (!panel?.textContent.includes(op) || /目标地址|扇区数 AL/.test(panel.textContent))) errors.push('operation');
    }
    if (s.no >= 279 && s.vga.lines[8] !== '[/usr/root]# hello') errors.push('command');
    if (document.querySelector('.vga-grid').textContent !== s.vga.lines.join('')) errors.push('screen');
    if (s.no === 317 && !document.querySelector('.pg-row[data-page="0"]')) errors.push('text PTE');
    return {step: s.no, errors};
  };
  const bad = [];
  function record(result, n, mode) {
    if (result.step !== n || result.errors.length) bad.push([mode, n, result]);
  }
  await page.setViewportSize({width:1440, height:900});
  for (let n = 0; n < 320; n++) {
    await page.goto(base + '?reload=' + n + '#step=' + n);
    record(await page.evaluate(inspect), n, 'load');
  }
  await page.goto(base + '?replay#step=0');
  for (let n = 0; n < 320; n++) {
    await page.evaluate(n => L011.player.goto(n), n);
    record(await page.evaluate(inspect), n, 'replay');
  }
  check(!bad.length, JSON.stringify(bad));
  const go = n => page.evaluate(n => L011.player.goto(n), n);
  const step = () => page.evaluate(() => L011.state.no);
  const tab = key => page.locator('[data-view="' + key + '"]');
  const legend = () => page.locator('#legend').textContent();
  await go(264);
  await tab('vga').click();
  check((await legend()).includes('光标'), '264 VGA legend');
  for (let n = 265; n <= 272; n++) {
    await go(n);
    check(await page.locator('#view-vga').isVisible(), 'manual hold at ' + n);
  }
  await go(273);
  check(await page.locator('#view-vmem').isVisible(), 'release hold');
  await go(284);
  await page.locator('[data-slot="4"]').click();
  check((await legend()).includes('task[4] · pid 6'), 'manual selection');
  await go(258);
  await go(284);
  check((await legend()).includes('task[2] · pid 4'), 'stale selection');
  await go(0);
  await tab('mem').click();
  await page.evaluate(() => L011.player.els.follow.click());
  await go(7);
  check(await tab('disk').evaluate(t => t.classList.contains('unread')), 'unread disk');
  await tab('disk').click();
  check(!await tab('disk').evaluate(t => t.classList.contains('unread')), 'clear unread');
  await page.evaluate(() => { L011.player.els.follow.click(); document.activeElement.blur(); });
  for (const [key, n] of [['1',0],['2',18],['0',280],['ArrowLeft',279],['ArrowRight',280],['End',319],['Home',0],['Shift+ArrowRight',0]]) {
    await page.keyboard.press(key);
    check(await step() === n, key + ' expected ' + n);
  }
  await page.keyboard.press('Space');
  check(await page.evaluate(() => L011.player.playing), 'space starts');
  await page.keyboard.press('Space');
  await tab('mem').focus();
  await page.keyboard.press('Space');
  check(!await page.evaluate(() => L011.player.playing), 'native button key');
  // Each invalid fragment should be canonicalized in-place, including
  // on file://. Back and Forward must still visit the intended steps.
  await page.goto(base + '?history#step=42');
  const initial = await page.evaluate(() => history.length);
  await page.evaluate(() => { location.hash = 'step=4294967296'; });
  await page.waitForFunction(() => location.hash === '#step=319' && L011.state.no === 319);
  await page.goBack();
  await page.waitForFunction(() => L011.state.no === 42);
  await page.goForward();
  await page.waitForFunction(() => L011.state.no === 319);
  check(await page.evaluate(() => history.length) <= initial + 1, 'extra history entries');
  for (const hash of ['#step=-1','#step=99foo']) {
    await page.evaluate(h => { location.hash = h; }, hash);
    await page.waitForFunction(() => location.hash === '#step=0' && L011.state.no === 0);
    await go(42);
  }
  await go(186);
  await tab('mem').click();
  await page.locator('#legend').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await go(187);
  check(await page.locator('#legend').evaluate(el => el.scrollTop === 0), 'stale legend scroll');
  await tab('vmem').click();
  await go(221);
  const vm = page.locator('.vm-stack');
  check((await vm.innerText()).includes('位于 bss 内') && !await vm.locator('.free').count(), 'stack overlaps free space');
  await page.locator('[data-slot="1"]').click();
  check((await page.locator('.pages').innerText()).includes('P RO US'), 'child should be read-only');
  await page.locator('[data-slot="0"]').click();
  check((await page.locator('.pages').innerText()).includes('P RW US'), 'parent should be writable');
  await go(253);
  check((await vm.innerText()).includes('已拆除'), 'old exec mappings');
  await go(254);
  check(!!await vm.locator('.s-text').count(), 'shell text segment');
  return {loads:320, replay:320, errors:bad, controls:'ok', navigation:'ok'};
}
