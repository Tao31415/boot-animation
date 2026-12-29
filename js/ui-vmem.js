// 进程虚存面板（spec:ui §5.2）
//
// 64MB 逻辑空间按等比会把 text 段压成 1px，所以这里刻意用"分段固定高度 + 标注真实字节数"
// —— 虚存视图要讲的是布局顺序，不是大小对比。地址与字节数一律写实测/推演的真值。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  var ORDER = ['stack', 'gap1', 'heap', 'gap2', 'bss', 'data', 'text'];  // 高地址在上

  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function hx(v, w) { return '0x' + Number(v || 0).toString(16).toUpperCase().padStart(w || 5, '0'); }
  function dec(v) { return Number(v || 0).toLocaleString('en-US'); }

  function segRange(p, name) {
    var s = p.vm || {};
    if (name === 'stack') return { start: (s.stack ? s.stack.top : 0) - (s.stack ? s.stack.size : 0), size: s.stack ? s.stack.size : 0 };
    if (name === 'gap1' && !s.heap) return { size: 0 };
    if (name === 'gap1') return { start: s.heap ? s.heap.start + s.heap.size : 0, size: (s.stack ? s.stack.top - s.stack.size : 0) - (s.heap ? s.heap.start + s.heap.size : 0) };
    if (name === 'heap') return { start: s.heap ? s.heap.start : 0, size: s.heap ? s.heap.size : 0 };
    if (name === 'gap2') return { start: s.bss ? s.bss.start + s.bss.size : (s.data ? s.data.start + s.data.size : 0), size: (s.heap ? s.heap.start : 0) - (s.bss ? s.bss.start + s.bss.size : (s.data ? s.data.start + s.data.size : 0)) };
    return { start: s[name] ? s[name].start : 0, size: s[name] ? s[name].size : 0 };
  }

  L011.ui = L011.ui || {};
  L011.ui.vmem = {
    box: null, shown: null,

    mount: function (box) { box.innerHTML = '<div class="vm-wrap"></div>'; this.box = box; },

    // task[] 槽位号与 pid 是两件事（fork.c:136-148 返回槽位、:84 写入 last_pid 当 pid，
    // copy_mem 的段基址与 GDT 的 _TSS(n)/_LDT(n) 下标、switch_to 的 n 全用槽位）。
    // 面板一律以槽位为主键：帧里的 current 就是槽位号。老帧没写 slot 时退回 pid（两者相同）。
    keyOf: function (p) { return L011.slotOf(p); },

    pick: function (state) {
      var keys = state.procs.map(function (p) { return L011.ui.vmem.keyOf(p); });
      var selected = this.shown;
      if (selected) {
        var selectedProc = state.procs.filter(function (p) {
          return L011.ui.vmem.keyOf(p) === selected.slot && p.pid === selected.pid;
        })[0];
        // 槽位复用或 PID 变化都必须解除手选，不能把旧进程的地址空间留给新任务。
        if (selectedProc) return selected.slot;
        this.shown = null;
      }
      return state.current !== null && keys.indexOf(state.current) >= 0 ? state.current
        : (keys.length ? keys[keys.length - 1] : null);
    },

    render: function (state) {
      if (!this.box) return;
      var wrap = this.box.querySelector('.vm-wrap');

      if (!state.procs.length) {
        wrap.innerHTML = '<div class="vm-empty">bootsect / setup / head.s 阶段还没有进程概念<br>' +
          '—— 到 sched_init() 登记 task[0]=init_task、再由 fork 出 task[1] 开始，这里才会有内容</div>';
        return;
      }
      var key = this.pick(state);
      var K = this.keyOf;
      var p = state.procs.filter(function (x) { return K(x) === key; })[0] || state.procs[0];

      var chips = state.procs.map(function (x) {
        var running = K(x) === state.current;
        var name = x.name.split('（')[0].split(' ')[0].split('/').pop();
        return '<button class="proc-chip' + (K(x) === K(p) ? ' on' : '') + (running ? ' running' : '') +
          '" data-slot="' + K(x) + '" aria-pressed="' + (K(x) === K(p)) + '">' +
          (running ? '▸ ' : '') + '[' + K(x) + '] ' + esc(name) + ' · ' + x.pid + ' · ' +
          esc((x.state || 'RUN').split('（')[0]) + '</button>';
      }).join('');

      var edges = [];
      var segs = ORDER.map(function (name) {
        var r = segRange(p, name), free = name.indexOf('gap') === 0;
        if (r.size <= 0) {
          if (!free && p.vm && p.vm[name]) edges.push(name + ' @ ' + hx(r.start, 1));
          return '';
        }
        var label = free ? '间隙' : name;
        var bss = p.vm && p.vm.bss;
        if (name === 'stack' && bss && r.start >= bss.start &&
            r.start + r.size <= bss.start + bss.size) label = 'stack（位于 bss 内）';
        return '<span class="ax">' + hx(r.start, 7) + '</span>' +
          '<span class="vm-seg ' + (free ? 'free' : 's-' + name) + '">' +
          '<b>' + label + '</b><em>' + dec(r.size) + ' B</em></span>';
      }).join('');
      if (edges.length) segs += '<small class="vm-edge">零长度 · ' + edges.join(' · ') + '</small>';
      if (!p.vm) segs = '<small class="vm-edge">旧地址空间已拆除</small>';

      var pages = (p.pages || []).map(function (g) {
        var bits = [g.pte & 1 ? 'P' : '–', g.pte & 2 ? 'RW' : 'RO', g.pte & 4 ? 'US' : 'S'].join(' ');
        var changed = state.changed.pages.includes(K(p) + '/' + g.l);
        return '<div class="pg-row' + (changed ? ' cur' : '') + '" data-page="' + g.l + '">' +
          '<span>' + esc(g.use || '映射') + ' · ' + hx(g.l << 12, 7) + '</span><span class="perm">' + bits + '</span>' +
          '<span>PTE ' + hx(g.pte, 8) + '</span><span>→ ' + hx(g.pa, 7) + '</span></div>';
      }).join('') || '<div class="vm-empty small">' +
        (state.mode !== 'prot+pg' ? '尚未启用分页' : !p.vm ? '旧映射已释放' : '本步未展示具体映射') + '</div>';

      wrap.innerHTML =
        '<div class="proc-chips">' + chips + '</div>' +
        '<div class="vm-body"><div class="vm-col"><div class="vm-h">段内偏移 · task[' + K(p) + '] · pid ' + p.pid + '</div>' +
        '<div class="vm-stack">' + segs + '</div></div>' +
        '<div class="vm-col pages"><div class="vm-h">页表 · 示例页框 · P / R/W / U/S</div>' + pages + '</div></div>';

      var self = this;
      wrap.querySelectorAll('.proc-chip').forEach(function (c) {
        c.addEventListener('click', function () {
          var slot = +c.dataset.slot;
          var chosen = state.procs.filter(function (x) { return K(x) === slot; })[0];
          self.shown = chosen && slot !== state.current ? { slot: slot, pid: chosen.pid } : null;
          self.render(state);
          wrap.querySelector('[data-slot="' + slot + '"]').focus({ preventScroll: true });
          if (L011.ui.tabs && L011.ui.tabs.refreshLegend) L011.ui.tabs.refreshLegend(state);
        });
      });
    },

    legend: function (state) {
      if (!state.procs.length) return '本步尚未展示 task_struct，物理内存视图可查看已标注区域。';
      var key = this.pick(state), K = this.keyOf;
      var p = state.procs.filter(function (x) { return K(x) === key; })[0] || state.procs[0];
      return (this.shown ? '手动查看 ' : '当前任务 ') + 'task[' + K(p) + '] · pid ' + p.pid + ' ' + esc(p.name) +
        ' · ' + esc(p.state || 'RUN') + (p.fd ? ' · ' + esc(p.fd) : '') +
        '<br>段基址 ' + hx(K(p) * 0x4000000, 8) + ' · 展示 ' + (p.pages || []).length +
        ' 项映射。页框为高端向下分配示例，未展示的映射不代表缺页。';
    }
  };
})();
