async page => {
  const sizes = [[1200,800],[1280,720],[1366,768],[1440,900],[1536,864],[1920,1080]];
  const measures = [];
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    await page.reload();
    measures.push(await page.evaluate(() => {
      const q = selector => document.querySelector(selector);
      const p = L011.player;
      const note = q('#note'), code = q('#code'), view = q('#view');
      const check = (ok, key) => {
        if (!ok) throw new Error(innerWidth + '×' + innerHeight + ' #' + p.no + ' ' + key);
      };
      const sizes = {width:innerWidth,height:innerHeight,frames:0,changes:0,singles:0,lines:0};
      let last = 0, prev;
      for (let n = 0; n < 320; n++) {
        p.goto(n);
        const tab = L011.ui.tabs.current;
        if (n && tab !== prev) {
          sizes.changes++;
          if (n - last === 1) sizes.singles++;
          last = n;
        }
        prev = tab;
        check(q('#code-tabs').children.length === 10, 'phases');
        for (const t of q('#code-tabs').children) {
          const r = t.getBoundingClientRect();
          check(t.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)), t.dataset.phase);
        }
        check(view.getBoundingClientRect().bottom <= innerHeight && view.clientWidth > 0, 'right panel');
        check(document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth, 'viewport');
        check(note.scrollTop === 0 && note.scrollHeight <= note.clientHeight + 1, 'action overflow');
        const action = q('#note .action');
        const lines = Math.round(action.offsetHeight / parseFloat(getComputedStyle(action).lineHeight));
        sizes.lines = Math.max(sizes.lines, lines);
        check(lines <= 2 && action.textContent.trim().length, 'action lines ' + lines);
        check(q('#source-title').textContent.includes(L011.state.src.file), 'source label');
        const row = q('#code .cur');
        check(row.scrollWidth <= code.clientWidth + 1 && row.getBoundingClientRect().top >= code.getBoundingClientRect().top - 1, 'source row');
        if (tab === 'mem') for (const r of q('.mem-grid').querySelectorAll('.region')) {
          check(r.scrollWidth <= r.clientWidth + 1, 'memory label');
        }
        if (tab === 'vmem' && n === 317) {
          for (const name of ['text','data']) {
            const r = q('.s-' + name).getBoundingClientRect();
            check(r.bottom <= view.getBoundingClientRect().bottom + 1 && r.top >= view.getBoundingClientRect().top, name);
          }
          check(q('.pages').scrollWidth <= q('.pages').clientWidth + 1, 'page columns');
        }
        if (n === 279) {
          q('#note summary').click();
          note.scrollTop = note.scrollHeight;
          check(note.scrollTop > 0 && q('#note .cite').getBoundingClientRect().bottom <= innerHeight + 1, 'full citation');
          const old = note.scrollTop;
          q('[data-view=vga]').click();
          check(note.scrollTop === old, 'reading position');
          L011.ui.tabs.setFollow(true);
        }
        sizes.frames++;
      }
      if (last === 319) sizes.singles++;
      p.goto(186);
      q('[data-view=mem]').click();
      q('[data-win=low]').click();
      check(!q('.mem-grid').textContent.includes('free-pages') && q('.mem-scroll').scrollHeight < innerHeight * 2, 'low memory');
      for (const el of [q('#legend'),q('[data-view=mem]')]) check(el.textContent.includes('0–1MB'), 'low label');
      p.goto(187);
      check(q('#legend').textContent.includes('0–16MB'), 'memory window reset');
      return sizes;
    }));
  }
  const rect = await page.locator('#resize-note').boundingBox();
  const before = await page.locator('#note').evaluate(e => e.clientHeight);
  await page.mouse.move(rect.x+100, rect.y+4);
  await page.mouse.down();
  await page.mouse.move(rect.x+100, rect.y-60, {steps:4});
  await page.mouse.up();
  if (await page.locator('#note').evaluate(e => e.clientHeight) < before+45) throw new Error('drag note');
  await page.setViewportSize({width:1280, height:720});
  await page.evaluate(() => L011.player.goto(61));
  const bar = page.locator('#resize-note');
  const reader = () => page.evaluate(() => {
    const q = s => document.querySelector(s);
    const r = q('#code .cur').getBoundingClientRect(), c = q('#code').getBoundingClientRect();
    const height = q('#note').offsetHeight, aria = +q('#resize-note').getAttribute('aria-valuenow');
    return {height, aria, visible:r.top >= c.top - 1 && r.bottom <= c.bottom + 1};
  });
  await bar.dblclick();
  const normal = await reader();
  await bar.focus();
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowUp');
  const enlarged = await reader();
  await bar.dblclick();
  const restored = await reader();
  if (enlarged.height <= normal.height || normal.height !== restored.height ||
      [normal,enlarged,restored].some(s => !s.visible || s.height !== s.aria)) {
    throw new Error('source position after resize ' + JSON.stringify([normal,enlarged,restored]));
  }
  return measures;
}
