// 进程虚存面板（spec:ui §5.2）
//
// 64MB 逻辑空间按等比会把 text 段压成 1px，所以这里刻意用"分段固定高度 + 标注真实字节数"
// —— 虚存视图要讲的是布局顺序，不是大小对比。地址与字节数一律写实测/推演的真值。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  var SEG_H = { text: 15, data: 12, bss: 10, heap: 10, stack: 20 };     // 百分比，其余归"未使用"
  var ORDER = ['stack', 'gap1', 'heap', 'gap2', 'bss', 'data', 'text'];  // 高地址在上

  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function hx(v, w) { return '0x' + Number(v || 0).toString(16).toUpperCase().padStart(w || 5, '0'); }
  function dec(v) { return Number(v || 0).toLocaleString('en-US'); }

  function segRange(p, name) {
    var s = p.vm || {};
    if (name === 'stack') return { start: (s.stack ? s.stack.top : 0) - (s.stack ? s.stack.size : 0), size: s.stack ? s.stack.size : 0 };
    if (name === 'gap1') return { start: s.heap ? s.heap.start + s.heap.size : 0, size: (s.stack ? s.stack.top - s.stack.size : 0) - (s.heap ? s.heap.start + s.heap.size : 0) };
    if (name === 'heap') return { start: s.heap ? s.heap.start : 0, size: s.heap ? s.heap.size : 0 };
    if (name === 'gap2') return { start: s.bss ? s.bss.start + s.bss.size : (s.data ? s.data.start + s.data.size : 0), size: (s.heap ? s.heap.start : 0) - (s.bss ? s.bss.start + s.bss.size : (s.data ? s.data.start + s.data.size : 0)) };
    return { start: s[name] ? s[name].start : 0, size: s[name] ? s[name].size : 0 };
  }

  L011.ui = L011.ui || {};
  L011.ui.vmem = {
    box: null, shownPid: null,

    mount: function (box) { box.innerHTML = '<div class="vm-wrap"></div>'; this.box = box; },

    // task[] 槽位号与 pid 是两件事（fork.c:136-148 返回槽位、:84 写入 last_pid 当 pid，
    // copy_mem 的段基址与 GDT 的 _TSS(n)/_LDT(n) 下标、switch_to 的 n 全用槽位）。
    // 面板一律以槽位为主键：帧里的 current 就是槽位号。老帧没写 slot 时退回 pid（两者相同）。
    keyOf: function (p) { return p.slot === undefined ? p.pid : p.slot; },

    pick: function (state) {
      var keys = state.procs.map(function (p) { return L011.ui.vmem.keyOf(p); });
      var shown = this.shownPid;
      if (keys.indexOf(shown) >= 0 && state.changed.procs.indexOf(shown) < 0) return shown;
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
        return '<span class="proc-chip' + (K(x) === K(p) ? ' on' : '') + '" data-pid="' + K(x) + '">' +
          'task[' + K(x) + '] ' + esc(x.name) + ' · pid ' + x.pid + ' · ' + esc(x.state || 'RUN') + '</span>';
      }).join('');

      var segs = ORDER.map(function (name) {
        var r = segRange(p, name), free = name.indexOf('gap') === 0;
        var label = free ? '未使用' : name;
        var h = free ? (name === 'gap1' ? 18 : 15) : SEG_H[name];
        return '<span class="ax">' + (free ? '' : hx(r.start, 7)) + '</span>' +
          '<span class="vm-seg ' + (free ? 'free' : 's-' + name) + '" style="height:' + h + '%">' +
          '<b>' + label + '</b><em>' + (r.size ? dec(r.size) + ' B @ ' + hx(r.start, 7) : '') + '</em></span>';
      }).join('');

      var pages = (p.pages || []).map(function (g) {
        return '<div class="pg-row' + (state.changed.pages.indexOf(g) >= 0 ? ' cur' : '') + '">' +
          '<span>' + hx(g.l << 12, 7) + '</span><span>' + hx(g.pte, 8) + '</span><span>' +
          hx(g.pa, 7) + '</span><span class="perm">' + esc(g.perm || 'rw-') + '</span></div>';
      }).join('') || '<div class="vm-empty small">页表还没建 —— head.s 的 setup_paging 之后才有</div>';

      wrap.innerHTML =
        '<div class="proc-chips">' + chips + '</div>' +
        '<div class="vm-body"><div class="vm-col"><div class="vm-h">逻辑地址空间（task[' + K(p) + '] · pid ' + p.pid + ' ' + esc(p.name) + '，从 0 起）</div>' +
        '<div class="vm-stack">' + segs + '</div></div>' +
        '<div class="vm-col pages"><div class="vm-h">页表：逻辑页 → 页表项 → 物理页帧</div>' +
        '<div class="pg-h"><span>逻辑页</span><span>PTE</span><span>页帧</span><span>权限</span></div>' + pages + '</div></div>';

      var self = this;
      wrap.querySelectorAll('.proc-chip').forEach(function (c) {
        c.addEventListener('click', function () { self.shownPid = +c.dataset.pid; self.render(state); });
      });
    },

    legend: function (state) {
      if (!state.procs.length) return '还没有 task_struct —— 引导期的地址全在 1MB 以下，见"物理内存"Tab';
      var key = this.pick(state), K = this.keyOf;
      var p = state.procs.filter(function (x) { return K(x) === key; })[0] || state.procs[0];
      return 'task[' + K(p) + '] · pid ' + p.pid + ' ' + p.name +
        ' · 逻辑空间上限 64MB（0.11 的 data_limit=0x4000000，段基址 = 槽位×0x4000000，fork.c:52）· ' +
        '共 ' + (p.pages || []).length + ' 项页表';
    }
  };
})();
