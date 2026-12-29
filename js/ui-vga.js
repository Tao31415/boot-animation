// VGA 80×25 文本面板（spec:ui §5.4）
//
// 2000 个 cell 建一次、只改 textContent：逐字打字时若整段重建 DOM 会抖。
// 状态里永远已经是最终文本，打字只是"把还没显示的格子按读序点亮"；
// 一旦发生滚屏或回退（序列不再是前缀），直接整屏落定，不做假动画。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  var ROWS = 25, COLS = 80;
  var motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // 把 25 行文本展平成"非空格子"的读序列表
  function cellsOf(lines) {
    var out = [], r, c, t;
    for (r = 0; r < ROWS; r++) {
      t = lines[r] || '';
      for (c = 0; c < t.length; c++) {
        if (c < COLS) out.push({ row: r, col: c, ch: t.charAt(c) });
      }
    }
    return out;
  }

  function same(a, i, b) { return a[i].row === b[i].row && a[i].col === b[i].col && a[i].ch === b[i].ch; }

  L011.ui = L011.ui || {};
  L011.ui.vga = {
    box: null, cells: [], timer: null, shown: [],

    mount: function (box) {
      this.box = box;
      var self = this;
      motion.addEventListener('change', function () { if (motion.matches) self.finish(); });
      box.innerHTML = '';
      var grid = document.createElement('div');
      grid.className = 'vga-grid';
      this.cells = [];
      for (var i = 0; i < ROWS * COLS; i++) {
        var c = document.createElement('span');
        c.className = 'c';
        grid.appendChild(c);
        this.cells.push(c);
      }
      box.appendChild(grid);
      this.shown = [];
    },

    at: function (row, col) { return this.cells[row * COLS + col]; },

    cursor: function (pos) {
      var next = this.at(Math.min(ROWS - 1, pos.row), Math.min(COLS - 1, pos.col));
      if (next === this.cursorCell) return;
      if (this.cursorCell) this.cursorCell.classList.remove('cur');
      next.classList.add('cur');
      this.cursorCell = next;
    },

    reveal: function (count) {
      var target = this.target;
      for (var i = this.shown.length; i < count; i++) {
        var cell = target[i];
        this.at(cell.row, cell.col).textContent = cell.ch;
        this.shown.push(cell);
      }
      this.cursor(target[count] || this.finalCursor);
    },

    finish: function () {
      if (this.timer !== null) cancelAnimationFrame(this.timer);
      this.timer = null;
      if (this.target) this.reveal(this.target.length);
    },

    render: function (state, prev, budget) {
      if (!this.cells.length) return;
      this.finish();
      var target = this.target = cellsOf(state.vga.lines);
      this.finalCursor = state.vga.cursor;
      var start = 0;
      while (start < this.shown.length && start < target.length && same(this.shown, start, target)) start++;
      var append = start === this.shown.length;
      while (this.shown.length > start) {
        var cell = this.shown.pop();
        this.at(cell.row, cell.col).textContent = '';
      }
      var count = target.length - start;
      if (!count || !append || !budget || motion.matches || L011.player.speed >= 4 ||
          !prev || prev.no + 1 !== state.no || !L011.player.playing) {
        this.finish();
        return;
      }

      // Reserve the final quarter of the frame for reading the complete line.
      var duration = Math.min(count * 20, budget * 0.72);
      var began = performance.now(), self = this;
      function draw(now) {
        var elapsed = Math.max(0, now - began);
        var visible = Math.min(count, Math.ceil(count * elapsed / duration));
        self.reveal(start + visible);
        self.timer = visible < count ? requestAnimationFrame(draw) : null;
      }
      this.timer = requestAnimationFrame(draw);
    },

    legend: function (state) {
      var v = state.vga;
      var off = 0xB8000 + ((v.cursor.row * COLS) + v.cursor.col) * 2;
      return '光标 (' + v.cursor.row + ',' + v.cursor.col + ') · 已输出 ' + v.out + ' 字符 · ' +
        '本字符显存地址 0x' + off.toString(16).toUpperCase() +
        '（VGA 文本模式每字符占 2 字节：ASCII + 属性）';
    }
  };
})();
