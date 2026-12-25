// 右栏 4 个视图 Tab + 左栏阶段 Tab + 自动跟随（spec:ui §五、§5.5）
//
// 面板模块（ui-mem / ui-vmem / ui-disk / ui-vga）各自导出
//   { mount(el), render(state, prev), legend?(state) }
// 这里只负责"给谁看"，不碰任何面板内部渲染。还没实现的面板显示占位框。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  L011.VIEWS = [
    { id: 'mem', label: '物理内存 1MB' },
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

        var t = el('div', 'tab', v.label);
        t.dataset.view = v.id;
        t.addEventListener('click', function () {
          self.show(v.id);
          self.hold = HOLD_FRAMES;                 // 刚点过，别抢
          delete self.unread[v.id];
          self.paintTabs();
        });
        els.viewTabs.appendChild(t);
      });

      (L011.PHASES || []).forEach(function (p) {
        var t = el('div', 'tab', p.label);
        t.dataset.phase = p.key;
        t.addEventListener('click', function () {
          var anchor = L011.anchorOf(p.key);
          if (anchor) L011.player.goto(anchor.no);
        });
        els.codeTabs.appendChild(t);
      });
      this.paintTabs();
    },

    show: function (id) {
      this.current = id;
      for (var k in this.views) this.views[k].style.display = (k === id) ? '' : 'none';
      this.paintTabs();
    },

    paintTabs: function () {
      var self = this;
      [].forEach.call(this.els.viewTabs.children, function (t) {
        var on = t.dataset.view === self.current;
        t.className = 'tab' + (on ? ' on' : '') + (self.unread[t.dataset.view] ? ' unread' : '');
      });
      [].forEach.call(this.els.codeTabs.children, function (t) {
        t.className = 'tab' + (t.dataset.phase === self.activePhase ? ' on' : '');
      });
    },

    // 帧没写 focus 时的兜底（spec:ui §5.5）
    fallback: function (state) {
      if (state.changed.disk) return 'disk';
      if (state.changed.vga) return 'vga';
      if (state.changed.procs.length) return 'vmem';
      if (state.changed.phys.length || state.changed.regs.length) return 'mem';
      return null;
    },

    render: function (state, prev) {
      var target = state.focus || this.fallback(state);
      if (this.follow) {
        if (this.hold > 0) this.hold--;
        else if (target && target !== this.current && this.views[target]) this.show(target);
      } else if (target && target !== this.current) {
        this.unread[target] = true;                // 关跟随时代码变化只打未读点
      }
      if (this.activePhase !== state.phase) {
        this.activePhase = state.phase;
        this.paintTabs();
      }
      var mod = L011.ui[this.current];
      this.els.legend.innerHTML = (mod && mod.legend) ? mod.legend(state) : '';
    },

    setFollow: function (on) {
      this.follow = on;
      this.hold = 0;
      if (!on) this.unread = {};
      this.paintTabs();
    },
  };
})();
