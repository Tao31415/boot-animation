// 右栏 4 个视图 Tab + 左栏阶段 Tab + 自动跟随（spec:ui §五、§5.5）
//
// 面板模块（ui-mem / ui-vmem / ui-disk / ui-vga）各自导出
//   { mount(el), render(state, prev), legend?(state) }
// 这里只负责"给谁看"，不碰任何面板内部渲染。还没实现的面板显示占位框。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  L011.VIEWS = [
    { id: 'mem', label: '物理内存' },
    { id: 'vmem', label: '进程虚存' },
    { id: 'disk', label: '磁盘' },
    { id: 'vga', label: 'VGA 80×25' }
  ];

  var HOLD_FRAMES = 8;                 // 手动切 Tab 后暂停跟随的帧数

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  L011.ui = L011.ui || {};
  L011.ui.tabs = {
    current: 'mem', follow: true, hold: 0, unread: {}, views: {},
    els: null, changed: {},

    mount: function (els) {
      this.els = els;
      var self = this;
      L011.VIEWS.forEach(function (v) {
        var box = el('div', 'panel');
        box.id = 'view-' + v.id;
        box.style.display = 'none';
        els.view.appendChild(box);
        self.views[v.id] = box;
        var mod = L011.ui[v.id];
        if (mod && mod.mount) mod.mount(box);
        else box.innerHTML = '<div class="todo">面板 ' + v.label + ' 尚未实现（见实现计划 T7–T10）</div>';

        var t = el('button', 'tab', v.label);
        t.dataset.view = v.id;
        t.addEventListener('click', function () {
          document.getElementById('app').classList.remove('animate');
          self.show(v.id);
          self.hold = HOLD_FRAMES;                 // 刚点过，别抢
          var mod = L011.ui[v.id];
          if (L011.state && mod && mod.render) mod.render(L011.state, L011.state);
          if (L011.state) self.refreshLegend(L011.state);
          self.paintTabs();
        });
        els.viewTabs.appendChild(t);
      });

      L011.PHASES.forEach(function (p, i) {
        var t = el('button', 'tab', p.label);
        t.dataset.phase = p.key;
        t.dataset.number = (i + 1) % 10;
        t.title = '按 ' + t.dataset.number + ' · ' + p.label;
        t.addEventListener('click', function () {
          var anchor = L011.anchorOf(p.key);
          if (anchor) L011.player.goto(anchor.no);
        });
        els.codeTabs.appendChild(t);
      });
      // 面板先挂载、再显示当前项。否则第一次 player.render 时所有面板都
      // 处于 display:none，面板内部以 400px 兜底测量后又从未重绘。
      this.show(this.current);
      this.paintTabs();
    },

    show: function (id) {
      if (this.current === 'vga' && id !== 'vga') L011.ui.vga.finish();
      this.current = id;
      delete this.unread[id];
      for (var k in this.views) this.views[k].style.display = (k === id) ? '' : 'none';
      this.paintTabs();
    },

    paintTabs: function () {
      var self = this;
      [].forEach.call(this.els.viewTabs.children, function (t) {
        var on = t.dataset.view === self.current;
        t.setAttribute('aria-pressed', on);
        t.className = 'tab' + (on ? ' on' : '') + (self.unread[t.dataset.view] ? ' unread' : '');
      });
      [].forEach.call(this.els.codeTabs.children, function (t) {
        t.setAttribute('aria-current', t.dataset.phase === self.activePhase ? 'step' : 'false');
        t.className = 'tab' + (t.dataset.phase === self.activePhase ? ' on' : '');
      });
    },

    // Keep the phase's last explicit destination unless a state-changing
    // event needs a different view. Register-only changes never take focus.
    fallback: function (state) {
      if (state.changed.vga) return 'vga';
      if (state.changed.disk && state.disk) return 'disk';
      if (state.changed.pages.length || state.changed.slots.length) return 'vmem';
      return state.preferredView;
    },

    prepare: function (state, prev) {
      if (!prev || prev.no !== state.no) L011.ui.mem.override = null;
      L011.ui.vmem.pick(state);
      var strip = document.getElementById('event-strip');
      var transfer = state.transfer;
      var fault = state.no >= 315 && state.no <= 317;
      strip.hidden = !transfer && !fault;
      if (transfer) {
        strip.textContent = '复制　0x' + transfer.from.toString(16).toUpperCase() +
          ' → 0x' + transfer.to.toString(16).toUpperCase() + '　·　' + transfer.bytes + ' B';
      } else if (fault) {
        strip.textContent = '基址 0x10000000 + 0 → CR2 0x10000000 · 目录 64 → tmp 0 → 文件块 1' +
          (state.no === 317 ? ' → PTE | 7' : '');
      }
      var target = state.focus || this.fallback(state);
      if (this.follow) {
        if (this.hold > 0) {
          if (!prev || prev.no !== state.no) this.hold--;
        }
        else if (target && target !== this.current && this.views[target]) this.show(target);
      } else {
        var changed = state.changed;
        var events = { mem: changed.phys.length || changed.physDropped.length,
          disk: changed.disk, vga: changed.vga, vmem: changed.slots.length || changed.pages.length };
        for (var id in events) {
          if (id !== this.current && (events[id] || state.focus === id)) this.unread[id] = true;
        }
      }
      if (this.activePhase !== state.phase) {
        this.activePhase = state.phase;
        this.paintTabs();
      }
    },

    refreshLegend: function (state) {
      var mod = L011.ui[this.current];
      document.querySelector('[data-view=mem]').textContent = '物理内存 0–' +
        (L011.ui.mem.windowOf(state, true) === 'all' ? 16 : 1) + 'MB';
      var content = (mod && mod.legend) ? mod.legend(state) : '';
      if (this.legendText !== content || this.legendStep !== state.no) {
        this.els.legend.innerHTML = content;
        this.els.legend.scrollTop = 0;
        this.legendText = content;
        this.legendStep = state.no;
      }
    },

    render: function (state) {
      this.refreshLegend(state);
      this.paintTabs();
    },

    setFollow: function (on) {
      this.follow = on;
      this.hold = 0;
      this.unread = {};
      if (on && L011.state) {
        this.prepare(L011.state, L011.state);
        L011.ui[this.current].render(L011.state, L011.state);
        this.refreshLegend(L011.state);
      }
      this.paintTabs();
    },
  };
})();
