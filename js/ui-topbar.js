// 顶栏寄存器条（spec:ui §3.2）
//
// 帧表只写"本帧变化的寄存器"，所以这里要同时算两件事：
// 值（含 16/32 位同名回落）与"本帧是否被改写"（用来闪黄）。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  function hex(v, w) {
    if (v === undefined || v === null) return '—';
    var s = (v >>> 0).toString(16).toUpperCase();
    return '0x' + s.padStart(w, '0').slice(-Math.max(w, s.length));
  }

  function modeLabel(mode) {
    return mode === 'real' ? '实模式' : mode === 'prot' ? '保护模式' : '保护模式+分页';
  }

  function valueOf(state, name) {
    if (state.regs[name] !== undefined) return state.regs[name];
    var a = L011.REG_ALIAS[name];
    return a && state.regs[a] !== undefined ? state.regs[a] : undefined;
  }

  function touched(state, name) {
    var c = state.changed.regs;
    if (c.indexOf(name) >= 0) return true;
    var a = L011.REG_ALIAS[name];
    return !!(a && c.indexOf(a) >= 0);
  }

  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  function chip(name, val, w, isChg, cls, title) {
    return '<span class="chip' + (isChg ? ' chg' : '') + (cls ? ' ' + cls : '') + '"'
      + (title ? ' title="' + esc(title) + '"' : '') + '><b>' + name + '</b> ' + val + '</span>';
  }

  L011.ui = L011.ui || {};
  L011.ui.topbar = {
    el: null,
    mount: function (els) { this.el = els.regs; },
    render: function (state) {
      var w = L011.REG_WIDTH[state.mode] || 4;
      var list = state.mode === 'real' ? L011.REAL_REGS : L011.PROT_REGS;
      var html = '';
      for (var i = 0; i < list.length; i++) {
        var n = list[i], v = valueOf(state, n);
        html += chip(n, hex(v, w), w, touched(state, n), '',
          v == null ? n + ' 未知或未展示' : n + ' = ' + hex(v, w) + ' (' + v + ')');
      }
      if (state.regs.CR2 != null) html += chip('CR2', hex(state.regs.CR2, 8), w, touched(state, 'CR2'));
      html += chip('模式', modeLabel(state.mode), w, state.changed.mode === true, 'acc');

      var cur = null;
      for (var j = 0; j < state.procs.length; j++) {
        if (L011.slotOf(state.procs[j]) === state.current) { cur = state.procs[j]; break; }
      }
      html += chip('当前任务', cur ? 'task[' + L011.slotOf(cur) + '] ' + esc(cur.name) + ' · pid ' + cur.pid
        : '—（还没有 task_struct）', w, false);

      if (state.review) html += chip('回看', '保留主线现场', w, false, 'inf');
      if (state.savedUser) html += chip('保存的用户现场', 'CS ' + hex(state.savedUser.CS, 2) +
        ' · SS ' + hex(state.savedUser.SS, 2), w, false);
      html += chip('依据', ({ record: '运行记录', bytes: '镜像字节', source: '源码推导', example: '示意' })[state.evidence], w, false,
        state.tag === 'inferred' ? 'inf' : '', state.cite || '');

      this.el.innerHTML = html;                   // 全部字面量 + esc() 后的自有数据，无外部输入
    }
  };
})();
