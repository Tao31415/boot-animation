// 播放器：步号、播放/暂停/速度、URL hash、键盘（spec:impl §六）
//
// 没有撤销栈：倒放与跳步一律 buildState(STEPS, n) 从本阶段锚点重放。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  var TICK_MS = 700;                    // 1× 时每帧间隔
  var SPEEDS = [0.5, 1, 2, 4];

  var P = L011.player = {
    no: 0, playing: false, speed: 1, timer: null, last: null, els: null,
  };

  function clamp(n) {
    var max = Math.max(0, L011.STEPS.length - 1);
    return Math.min(max, Math.max(0, Math.trunc(Number(n)) || 0));
  }

  function render(no) {
    if (!L011.STEPS.length) return;
    no = clamp(no);
    var prev = P.last;
    var adjacent = prev && no === prev.no + 1;
    document.getElementById('app').classList.toggle('animate', !!adjacent);
    var state = L011.buildState(L011.STEPS, no);
    P.no = no;
    L011.state = state;

    // 先决定右栏要显示的面板，再让面板测量和绘制。隐藏面板的首次
    // clientHeight 是 0，必须避免把它当作真实布局完成后的结果。
    if (L011.ui.tabs && L011.ui.tabs.prepare) L011.ui.tabs.prepare(state, prev);
    L011.ui.topbar.render(state, prev);
    L011.ui.code.render(state, prev);
    var view = L011.ui.tabs.current;
    L011.ui[view].render(state, prev, adjacent && view === 'vga' ? TICK_MS / P.speed : 0);
    if (view !== 'vga' && (state.changed.vga || !prev || prev.no + 1 !== no || state.changed.first)) {
      L011.ui.vga.render(state, prev);
    }
    L011.ui.tabs.render(state, prev);
    P.last = state;
    paintControls(state);
  }

  function stop() {
    L011.ui.vga.finish();
    P.playing = false;
    if (P.timer) clearTimeout(P.timer);
    P.timer = null;
  }

  function tick() {
    if (!P.playing) return;
    if (P.no >= L011.STEPS.length - 1) { stop(); paintControls(); return; }
    L011.ui.vga.finish();
    P.goto(P.no + 1, true);
    if (P.no === L011.STEPS.length - 1) {
      stop();
      paintControls();
    } else if (P.playing) {
      P.timer = setTimeout(tick, TICK_MS / P.speed);
    }
  }

  function play() {
    if (P.playing || P.no >= L011.STEPS.length - 1) return;
    P.playing = true;
    P.timer = setTimeout(tick, TICK_MS / P.speed);
    paintControls();
  }

  function paintControls(state) {
    if (!P.els) return;
    var e = P.els;
    e.prev.disabled = P.no <= 0;
    e.next.disabled = P.no >= L011.STEPS.length - 1;
    e.play.disabled = P.playing || P.no >= L011.STEPS.length - 1;
    e.pause.disabled = !P.playing;
    e.count.textContent = '步 ' + P.no + ' / ' + Math.max(0, L011.STEPS.length - 1);
    e.bar.style.width = (L011.STEPS.length > 1 ? (P.no / (L011.STEPS.length - 1)) * 100 : 0) + '%';
    if (state) {
      document.getElementById('path').textContent = state.no < L011.anchorOf('bootsect').no
        ? '当前为硬盘镜像导读 · 未核实完整执行路径' : '当前为软盘启动 · 独立入口';
      var ph = L011.phaseOf(state.phase);
      e.phase.textContent = '阶段 ' + ((L011.PHASES.indexOf(ph) + 1) || '-') + '/' + L011.PHASES.length + ' ' + (ph ? ph.label : '');
      e.jump.value = String(P.no);
    }
    e.follow.setAttribute('aria-pressed', L011.ui.tabs.follow);
    e.follow.className = 'seg' + (L011.ui.tabs.follow ? ' on' : '');
    e.follow.textContent = '自动跟随：' + (L011.ui.tabs.follow ? '开' : '关');
  }

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  function mountControls(host) {
    host.innerHTML = '';
    var bPrev = el('button', 'btn', '◀ 上一步');
    var bNext = el('button', 'btn pri', '下一步 ▶');
    var bPlay = el('button', 'btn pri', '▶ 自动演示');
    var bPause = el('button', 'btn warn', '⏸ 暂停');
    var bSpeed = el('button', 'seg', '速度 1×');
    var ePhase = el('span', 'seg', '阶段 -');
    var eCount = el('span', 'seg', '步 0 / 0');
    var eFollow = el('button', 'seg', '自动跟随：开');
    var eJump = el('select', 'seg');
    eJump.setAttribute('aria-label', '跳到步号');
    var bar = el('span', '', '');
    bar.id = 'prog'; bar.appendChild(el('i'));

    [bPrev, bNext, bPlay, bPause].forEach(function (x) { x.type = 'button'; });
    bPrev.addEventListener('click', function () { P.goto(P.no - 1); });
    bNext.addEventListener('click', function () { P.goto(P.no + 1); });
    bPlay.addEventListener('click', play);
    bPause.addEventListener('click', function () { stop(); paintControls(); });
    bSpeed.addEventListener('click', function () {
      L011.ui.vga.finish();
      var i = SPEEDS.indexOf(P.speed);
      P.speed = SPEEDS[(i + 1) % SPEEDS.length];
      bSpeed.textContent = '速度 ' + P.speed + '×';
      if (P.playing) { clearTimeout(P.timer); P.timer = setTimeout(tick, TICK_MS / P.speed); }
    });
    eFollow.addEventListener('click', function () {
      L011.ui.tabs.setFollow(!L011.ui.tabs.follow);
      paintControls();
    });
    for (var i = 0; i < L011.STEPS.length; i++) {
      var o = document.createElement('option');
      o.value = String(i); o.textContent = '#' + i;
      eJump.appendChild(o);
    }
    eJump.addEventListener('change', function () { P.goto(parseInt(eJump.value, 10)); });

    [bPrev, bNext, bPlay, bPause, bSpeed, ePhase, eCount, eJump, bar, eFollow].forEach(function (x) { host.appendChild(x); });
    P.els = { prev: bPrev, next: bNext, play: bPlay, pause: bPause, speed: bSpeed,
              phase: ePhase, count: eCount, bar: bar.firstChild, jump: eJump, follow: eFollow };
  }

  // Initial and external links replace only their own entry. Pushing a
  // correction would trap Back on a malformed or out-of-range fragment.
  function readLocation() {
    var match = /(?:^#|&)step=(-?\d+)(?:&|$)/.exec(location.hash);
    var no = clamp(match ? match[1] : 0);
    var hash = '#step=' + no;
    if (location.hash !== hash) history.replaceState(history.state, '', hash);
    if (!P.last || no !== P.no) {
      stop();
      render(no);
    }
  }

  P.goto = function (no, fromPlay) {
    no = clamp(no);
    if (!fromPlay) stop();
    var hash = '#step=' + no;
    if (location.hash !== hash) {
      if (fromPlay) history.replaceState(history.state, '', hash);
      else location.hash = hash;
    }
    render(no);
  };

  P.boot = function () {
    L011.ui.code.mount({ code: document.getElementById('code'), note: document.getElementById('note'), codeTabs: document.getElementById('code-tabs') });
    L011.ui.tabs.mount({ viewTabs: document.getElementById('view-tabs'), view: document.getElementById('view'),
                         codeTabs: document.getElementById('code-tabs'), legend: document.getElementById('legend') });
    if (L011.ui.topbar) L011.ui.topbar.mount({ regs: document.getElementById('regs') });
    mountControls(document.getElementById('controls'));

    document.addEventListener('keydown', function (ev) {
      if (ev.defaultPrevented || ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      if (ev.target && (ev.target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName))) return;
      if (ev.key === ' ' && ev.target.closest && ev.target.closest('button,summary,a')) return;
      var k = ev.key;
      if (k === 'ArrowRight') { P.goto(P.no + 1); }
      else if (k === 'ArrowLeft') { P.goto(P.no - 1); }
      else if (k === ' ') { ev.preventDefault(); P.playing ? (stop(), paintControls()) : play(); }
      else if (k === 'Home') { P.goto(0); }
      else if (k === 'End') { P.goto(L011.STEPS.length - 1); }
      else if (/^[0-9]$/.test(k)) {
        var p = L011.PHASES[(parseInt(k, 10) + 9) % 10];
        var a = p && L011.anchorOf(p.key);
        if (a) { P.goto(a.no); }
      }
      else return;
      ev.preventDefault();
    });

    window.addEventListener('hashchange', readLocation);
    readLocation();
    console.log('L011 ready: ' + L011.STEPS.length + ' 帧, 阶段 ' + L011.PHASES.length + ' 个');
  };

  window.addEventListener('load', function () { if (!P.els) P.boot(); });
})();
