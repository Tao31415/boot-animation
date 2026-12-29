async page => {
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.reload();
  const results = await page.evaluate(async () => {
    const L = L011, p = L.player, v = L.ui.vga, q = selector => document.querySelector(selector);
    const check = (ok, reason) => { if (!ok) throw new Error('#' + p.no + ' ' + reason); };
    const setSpeed = speed => {
      for (let i = 0; i < 4 && p.speed !== speed; i++) p.els.speed.click();
      check(p.speed === speed, 'speed');
    };
    function screen() {
      const s = L.state.vga;
      return v.shown.length === s.out && q('.vga-grid').textContent === s.lines.join('') &&
        v.at(s.cursor.row, s.cursor.col).classList.contains('cur') && q('.vga-grid .cur');
    }
    // Measure before rendering the next frame. Also check the visible DOM
    // during the frame, so a last-instant finish alone cannot pass.
    async function playTo(start, end, speed, onStep) {
      p.goto(start);
      setSpeed(speed);
      const orig = p.goto;
      let watchdog;
      try {
        await new Promise((resolve, reject) => {
          watchdog = setTimeout(() => reject(new Error('playback stalled at ' + p.no)), 12000);
          p.goto = function (n, fromPlay) {
            try {
              if (n === 231) check(screen(), 'incomplete output before 231');
              orig(n, fromPlay);
              onStep(n);
              if (n === end) resolve();
            } catch (err) { reject(err); }
          };
          p.els.play.click();
        });
      } finally {
        p.goto = orig;
        clearTimeout(watchdog);
        if (p.no !== L.STEPS.length - 1) p.els.pause.click();
      }
    }

    const samples = [];
    for (const speed of [0.5,1,2,4]) {
      let sample, entered;
      await playTo(228,232,speed,n => {
        if (n === 230) {
          entered = performance.now();
          setTimeout(() => {
            if (p.no === 230) sample = [speed, v.shown.length, L.state.vga.out, !!screen()];
          }, 700 / speed * 0.89);
        }
        if (n === 231) {
          check(sample && sample[1] === 83 && sample[2] === 83 && sample[3], 'during 230 at ' + speed);
          samples.push([...sample, Math.round(performance.now() - entered)]);
        }
      });
      await playTo(318,319,speed,() => {});
      check(!p.playing && p.timer === null && p.els.pause.disabled, 'end still playing');
      check(screen() && L.state.vga.lines[9] === 'Hello, world!', 'end at ' + speed);
    }
    await playTo(229,230,2,() => {});
    check(screen() && v.timer === null, 'pause');
    await playTo(229,230,2,() => { setSpeed(4); setSpeed(0.5); setSpeed(1); });
    check(screen() && v.timer === null, 'speed changes');
    await playTo(229,230,2,() => q('[data-view=mem]').click());
    check(screen() && v.timer === null, 'tab switch');
    L.ui.tabs.setFollow(true);
    p.goto(229);
    check(screen(), 'back');
    p.goto(319);
    await new Promise(r => setTimeout(r, 360));
    check(screen(), 'stale callback');
    for (const n of [105,144,317]) {
      p.goto(n-1); p.goto(n);
      check(q(n === 317 ? '.pg-row.cur[data-page="0"]' : '.chip.acc.chg'), 'highlight');
    }
    for (const n of [48,84,85,86,87,88,89,90,91]) {
      p.goto(n-1); p.goto(n);
      check(!q('#event-strip').hidden && q('.copy-target'), 'copy');
      if (n === 48) check(q('.copy-source'), 'source retained');
    }
    p.goto(299);
    const active = q('.seg-dk.cur');
    p.goto(300);
    check(active && active === q('.seg-dk.cur'), 'disk repainted');
    return samples;
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(() => { L011.player.goto(229); L011.player.goto(230); });
  const active = await page.evaluate(() => document.getAnimations().map(a => a.animationName));
  if (active.length) throw new Error('reduced motion: ' + active);
  await page.emulateMedia({reducedMotion:'no-preference'});
  return {samples:results, reducedMotion:active};
}
