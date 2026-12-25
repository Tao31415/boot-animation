// VGA 80×25 文本面板（spec:ui §5.4）
//
// 2000 个 cell 建一次、只改 textContent：逐字打字时若整段重建 DOM 会抖。
// 状态里永远已经是最终文本，打字只是"把还没显示的格子按读序点亮"；
// 一旦发生滚屏或回退（序列不再是前缀），直接整屏落定，不做假动画。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  var ROWS = 25, COLS = 80;
  var CHAR_MS = 12;                       // 每字符 12ms；4× 速度时跳过动画
  var reduceMotion = typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;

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

    clearAll: function () {
      for (var i = 0; i < this.cells.length; i++) this.cells[i].textContent = '';
    },

    paint: function (state, upTo) {
      var list = cellsOf(state.vga.lines), i;
      this.clearAll();
      for (i = 0; i < (upTo === undefined ? list.length : upTo); i++) {
        this.at(list[i].row, list[i].col).textContent = list[i].ch;
      }
      this.shown = list.slice(0, upTo === undefined ? list.length : upTo);
      this.cursor(upTo === undefined || upTo >= list.length ? state.vga.cursor : list[upTo]);
      return list;
    },

    cursor: function (pos) {
      for (var i = 0; i < this.cells.length; i++) this.cells[i].className = 'c';
      var r = Math.min(ROWS - 1, pos.row), c = Math.min(COLS - 1, pos.col);
      this.at(r, c).className = 'c cur';
    },

    render: function (state, prev) {
      if (!this.cells.length) return;
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }

      var target = cellsOf(state.vga.lines);
      var old = this.shown;
      var animated = false;

      if (!reduceMotion && L011.player.speed < 4 && target.length > old.length && old.length > 0) {
        var isPrefix = true;
        for (var i = 0; i < old.length; i++) { if (!same(old, i, target)) { isPrefix = false; break; } }
        if (isPrefix) {
          var self = this, k = old.length;
          this.paint(state, k);
          animated = true;
          var step = function () {
            self.at(target[k].row, target[k].col).textContent = target[k].ch;
            self.shown = target.slice(0, k + 1);
            k++;
            if (k < target.length) { self.cursor(target[k]); self.timer = setTimeout(step, CHAR_MS); }
            else { self.cursor(state.vga.cursor); self.timer = null; }
          };
          this.timer = setTimeout(step, CHAR_MS);
        }
      }
      if (!animated) this.paint(state);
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
