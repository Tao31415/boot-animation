// 左栏：代码窗口 + NOTE 区（spec:ui §四）
//
// 只吃 buildState() 给的 state.src，文本从生成物 L011_SOURCES 里按原始行号取，
// 所以行号永远和源码树一致；取不到就画红块并让 verify.js V2 报错。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  var WINDOW = 15;                       // 当前行上下各留 15 行

  function esc(t) {
    return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // 行注释起点：汇编（含 MBR/Shoelace 的 .asm）用 '!'（'#' 在 GAS 里是立即数前缀，不能用），C 用 '//' 或 '/*'。
  function splitComment(rel, text) {
    var marks = /(\.s|\.asm)$/.test(rel) ? ['!', '/*'] : ['//', '/*'];
    var cut = -1;
    for (var i = 0; i < marks.length; i++) {
      var at = text.indexOf(marks[i]);
      if (at >= 0 && (cut < 0 || at < cut)) cut = at;
    }
    return cut < 0 ? [text, ''] : [text.slice(0, cut), text.slice(cut)];
  }

  var KW = /^(movw?|mov[lb]|mov|jmp[lb]?|jmpi|call|ret|lret|pushl?|popl?|int|iret|lcall|ljmp|rep|repe|repnz|stos[bwl]?|lod[bwl]?|movs[bwl]?|cmp[bwl]?|test|setl?|cli|sti|nop|lea|lds|les|lss|lgdt|lidt|ltr|lldt|verw|clts|lgdt|lmsw|smsw|and[lb]?|or[lb]?|xor[lb]?|not|neg|shl|shr|sal|sar|rol|ror|add[lb]?|sub[lb]?|inc[lb]?|dec[lb]?|imul|mul|div|idiv|bsfs?|fninit|fstsw|fclex|in|out|jz|jnz|je|jne|jg|jge|jl|jle|jb|jbe|ja|jae|jc|jnc|jp|jnp|jo|jno|js|jns|loop|loope|if|else|while|for|do|return|break|continue|switch|case|default|goto)$/;
  var TY = /^(static|void|int|char|unsigned|signed|long|short|struct|union|enum|const|extern|sizeof|register|volatile|typedef|extern|define|include|ifdef|ifndef|endif|asm|__asm__|inline)$/;
  var TOK = /([A-Za-z_]\w*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)')|(0[xX][0-9a-fA-F]+|\d+)/g;

  function colorCode(text) {
    var out = '', last = 0, m;
    TOK.lastIndex = 0;
    while ((m = TOK.exec(text))) {
      out += esc(text.slice(last, m.index));
      if (m[1] !== undefined) {
        if (KW.test(m[1])) out += '<span class=kw>' + m[1] + '</span>';
        else if (TY.test(m[1])) out += '<span class=ty>' + m[1] + '</span>';
        else out += esc(m[1]);
      } else if (m[2] !== undefined) {
        out += '<span class=st>' + esc(m[2]) + '</span>';
      } else {
        out += '<span class=nu>' + m[3] + '</span>';
      }
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  function hi(rel, text) {
    var parts = splitComment(rel, text);
    var code = parts[0], cm = parts[1];
    var label = '';
    var lm = /^([A-Za-z_]\w*)(\s*:)/.exec(code);
    if (lm) { label = '<span class=pp>' + lm[1] + lm[2] + '</span>'; code = code.slice(lm[0].length); }
    return label + colorCode(code) + (cm ? '<span class=cm>' + esc(cm) + '</span>' : '');
  }

  function bodyOf(state) {
    var src = state.src || {};
    var S = (window.L011_SOURCES || {})[src.file];
    if (!S) return { error: '?? 源码缺失 ' + src.file + ':' + src.line };
    var first = S.firstLine, lines = S.lines;
    var from = Math.max(first, src.line - WINDOW);
    var to = Math.min(first + lines.length - 1, (src.endLine || src.line) + WINDOW);
    var rows = [];
    for (var n = from; n <= to; n++) {
      var text = lines[n - first];
      if (text === undefined) text = '';
      var cls = 'row';
      if (n === src.line) cls += ' cur';
      else if (src.endLine && n > src.line && n <= src.endLine) cls += ' range';
      rows.push({ n: n, html: '<span class=ln>' + n + '</span>' + hi(src.file, text), cls: cls });
    }
    return { rows: rows, total: lines.length, file: src.file };
  }

  function noteOf(state) {
    var h = [];
    h.push('<b>这一步做什么：</b>' + esc(state.what || '（帧未填 what）'));
    if (state.why) h.push('<b>为什么：</b>' + esc(state.why));
    if (state.cite) h.push('<span class=cite>出处 ' + esc(state.cite) + (state.tag === 'inferred' ? ' · <span class=tag-inferred>⚠ 推演值，非实测</span>' : '') + '</span>');
    return h.join('<br>');
  }

  L011.ui = L011.ui || {};
  L011.ui.code = {
    el: null, noteEl: null,
    mount: function (els) {
      this.el = els.code; this.noteEl = els.note;
    },
    // 帧数量级只有几十到几百，整段重画比维护增量 DOM 更便宜也更不容易错。
    render: function (state, prev) {
      var b = bodyOf(state);
      var s = '';
      if (b.error) {
        s = '<div class="row"><span class=err>' + esc(b.error) + '</span></div>';
      } else {
        if (state.jumpFrom) {
          s += '<div class="row jump">↓ 由步 ' + state.jumpFrom.step + ' 的 ' + esc(state.jumpFrom.stmt) + ' 跳入</div>';
        }
        for (var r = 0; r < b.rows.length; r++) {
          s += '<div class="' + b.rows[r].cls + '">' + b.rows[r].html + '</div>';
        }
      }
      this.el.innerHTML = s;                       // 内容已在上面逐段 esc()，不含任何外部输入
      this.noteEl.innerHTML = noteOf(state);
      var cur = this.el.querySelector('.row.cur');
      if (cur && (!prev || prev.no !== state.no)) cur.scrollIntoView({ block: 'center' });
    }
  };
})();
