// 物理内存面板：按真实字节数等比的内存条 + 地址标尺（spec:ui §5.1）
//
// 高度 = size / 视窗口上界 * 容器高。**有名字的区域另有最小可见高度 MIN_LABEL_PX**：
// 显存 4000B、mem_map、页表这类段在 16MB 窗口里等比只有 0.1px，不放宽就看不见字。
// 空隙与空闲条不需要，仍按等比、只钳到 3px。视窗口两档（0–1MB 引导期 / 0–16MB 内核期）
// 由帧的 memWindow 驱动，用户可手点覆盖。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  var MIN_PX = 3;            // 空隙/空闲：看得见一条缝即可
  var MIN_LABEL_PX = 23;     // 有名字的区域：至少容得下一行 11px 文字
  var WINDOWS = { low: 'low', all: 'all' };

  function topOf(win) {
    var m = (window.L011_FACTS || {}).mem || {};
    return win === WINDOWS.all ? (m.MEM_WINDOW_ALL || 0x1000000) : (m.MEM_WINDOW_LOW || 0x100000);
  }

  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function addr(v, top) { return '0x' + v.toString(16).toUpperCase().padStart(top > 0x100000 ? 7 : 6, '0'); }

  L011.ui = L011.ui || {};
  L011.ui.mem = {
    box: null, grid: null, winSeg: null, note: null, override: null,

    mount: function (box) {
      this.box = box;
      box.innerHTML =
        '<div class="mem-head"><button class="seg" data-win="low">0–1MB 引导期</button>' +
        '<button class="seg" data-win="all">0–16MB 内核期</button>' +
        '<span class="mem-note"></span></div>' +
        '<div class="mem-scroll"><div class="mem-grid"></div></div>';
      this.winSeg = box.querySelector('.mem-head');
      this.grid = box.querySelector('.mem-grid');
      this.note = box.querySelector('.mem-note');
      var self = this;
      if (window.ResizeObserver) {
        this.observer = new ResizeObserver(function () {
          if (box.clientHeight && L011.state) self.render(L011.state, L011.state);
        });
        this.observer.observe(this.grid.parentNode);
      }
      this.winSeg.addEventListener('click', function (ev) {
        var w = ev.target && ev.target.dataset && ev.target.dataset.win;
        if (!w) return;
        self.override = w;
        self.render(L011.state, L011.state);        // 立刻重画，不动步号
        if (L011.ui.tabs && L011.ui.tabs.refreshLegend) L011.ui.tabs.refreshLegend(L011.state);
      });
    },

    // 帧驱动 + 手点覆盖：override 只在"停在同一帧不改动"期间有效，一走帧就交还给帧表。
    windowOf: function (state, sameFrame) {
      return (sameFrame && this.override) || state.memWindow || WINDOWS.low;
    },

    render: function (state, prev) {
      if (!this.grid) return;
      var sameFrame = !!prev && prev.no === state.no;
      if (!sameFrame) this.override = null;
      var win = this.windowOf(state, sameFrame), top = topOf(win);
      var H = this.grid.parentNode.clientHeight - 30;
      var renderKey = [state.no, win, H].join('/');
      if (renderKey === this.renderKey) return;
      this.renderKey = renderKey;
      if (H <= 0) return;
      var clipped = L011.memoryWindow(state.phys, top);
      this.clipped = clipped;
      var px = function (bytes) { return Math.max(MIN_PX, Math.round(bytes / top * H)); };

      var regs = clipped.regions.slice().reverse();   // 高地址在上
      var wrote = {};
      var transfer = state.transfer;
      (state.changed.phys || []).forEach(function (n) { wrote[n] = true; });

      // 两列 grid：[地址标签][区域块]，成对同高 —— 对齐交给布局，不累加像素
      var rows = [], cursor = top;
      rows.push({ ax: addr(top, top), h: 0, free: true, first: true });
      for (var i = 0; i < regs.length; i++) {
        var r = regs[i], gap = cursor - (r.start + r.size);
        if (gap > 0) rows.push({ ax: '', h: px(gap), free: true });
        rows.push({ ax: addr(r.start, top), h: Math.max(MIN_LABEL_PX, px(r.size)), r: r, wrote: !!wrote[r.name] });
        cursor = r.start;
      }
      if (cursor > 0) rows.push({ ax: addr(0, top), h: px(cursor), free: true, last: true });
      else rows.push({ ax: '', h: 0, free: true, last: true });          // 最底下的区域已经标过 0x000000

      var html = '';
      for (var k = 0; k < rows.length; k++) {
        var row = rows[k];
        html += '<span class="ax' + (row.first ? ' ax-top' : '') + '" style="height:' + Math.max(row.h, 13) + 'px">' + row.ax + '</span>';
        if (row.free) {
          html += '<span class="free" style="height:' + row.h + 'px">' +
            (row.last ? '空闲（' + (top / 1048576) + 'MB 视窗口下界）' : '') + '</span>';
        } else {
          var t = row.r;
          var src = transfer && t.start === transfer.from;
          var dst = transfer && t.start <= transfer.to && t.start + t.size >= transfer.to + transfer.bytes;
          html += '<span class="region r-' + (t.color || 'free') + (row.wrote ? ' wrote' : '') +
            (src ? ' copy-source' : '') + (dst ? ' copy-target' : '') +
            '" style="--start:' + (dst ? (transfer.to - t.start) / t.size * 100 : 0) + '%;height:' + row.h + 'px" title="' +
            esc((t.label || t.name) + '  ' + addr(t.start, top) + '–' + addr(t.start + t.size - 1, top) + '  ' + t.size +
                'B  来源: ' + (t.from || '—')) + '">' +
            '<b>' + esc(t.name) + '</b><span class="sz">' + t.size + 'B</span>' +
            '</span>';
        }
      }
      this.grid.innerHTML = html;
      this.note.textContent = '视窗口 0–' + (top / 1048576) + 'MB · 标出 ' + regs.length + ' 个区域';
      [].forEach.call(this.winSeg.querySelectorAll('[data-win]'), function (s) {
        s.setAttribute('aria-pressed', s.dataset.win === win);
        s.className = 'seg' + (s.dataset.win === win ? ' on' : '');
      });

      var cur = this.grid.querySelector('.wrote');
      if (!sameFrame && !cur) this.grid.parentNode.scrollTop = 0;
      if (cur && !sameFrame) cur.scrollIntoView({ block: 'center' });
    },

    legend: function (state) {
      var top = topOf(this.windowOf(state, true));
      var clipped = this.clipped || L011.memoryWindow(state.phys, top);
      var rows = clipped.regions.slice().reverse().map(function (r) {
        return '<div><code>' + addr(r.start, top) + '</code> ' + esc(r.label || r.name) +
          ' · ' + r.size + ' B</div>';
      });
      return '<strong>物理内存 0–' + (top / 1048576) + 'MB</strong> · ' + clipped.regions.length +
        ' 个区域 · 合并重叠后 ' + clipped.bytes + ' B<br>' + rows.join('');
    }
  };
})();
