// 磁盘面板（spec:ui §5.3）：全盘 block 布局条 + 本帧读盘 + inode 字段
//
// 所有数字都来自 js/data/facts.js（由 tools/extract-disk-facts.mjs 从 hdc-0.11.img
// 按 MINIX V1 布局推导并断言过），这里只做查表与排版，不做任何文件系统运算。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function hx(v, w) { return v === undefined || v === null ? '—' : '0x' + Number(v).toString(16).toUpperCase().padStart(w || 4, '0'); }
  function dec(v) { return v === undefined || v === null ? '—' : Number(v).toLocaleString('en-US'); }

  function kv(k, v, hint) {
    return '<span class=k>' + esc(k) + '</span><span class=v' + (hint ? ' dimv' : '') + '>' + v + '</span>';
  }

  L011.ui = L011.ui || {};
  L011.ui.disk = {
    box: null,

    mount: function (box) {
      this.box = box;
      box.innerHTML = '<div class="dk-wrap"></div>';
    },

    // 落在哪个段：帧给了 block 就用它；只给了 LBA（引导期按绝对扇区号读盘）就换成字节偏移去找。
    segOf: function (d) {
      if (d.dev === 0 || d.dev === 0x81) return null;
      var layout = L011.FACTS.disk.layout, i, seg;
      if (d.block != null) {
        for (i = 0; i < layout.length; i++) {
          seg = layout[i];
          if (seg.blockFrom !== null && d.block >= seg.blockFrom && d.block <= seg.blockTo) return seg;
        }
        return null;
      }
      if (d.lba === undefined) return null;
      var off = d.lba * L011.FACTS.disk.sectorSize;
      for (i = layout.length - 1; i >= 0; i--) {
        seg = layout[i];
        if (off >= seg.off && off < seg.off + seg.bytes) return seg;
      }
      return null;
    },

    // 布局条：块数当 flex 权重，但每段有最小可见宽度（见 panels.css .seg-dk），排不下就换行
    bar: function (state) {
      var F = L011.FACTS;
      if (!F) return '';
      var cur = state.disk ? this.segOf(state.disk) : null;
      var h = '';
      for (var i = 0; i < F.disk.layout.length; i++) {
        var seg = F.disk.layout[i];
        var blocks = seg.blockFrom === null ? 0
          : Math.max(1, (seg.blockTo - seg.blockFrom) + 1);
        h += '<span class="seg-dk' + (cur && cur === seg ? ' cur' : '') + '" style="flex-grow:' + blocks +
          '" title="' + esc(seg.name + (seg.blockFrom === null ? '' : '  block ' + seg.blockFrom + '–' + seg.blockTo) +
            '  @hdc 0x' + seg.off.toString(16) + '  ' + seg.bytes + 'B') + '">' +
            '<b>' + esc(seg.name) + '</b><em>' + esc(seg.note) + '</em></span>';
      }
      return '<div class="dk-bar">' + h + '</div>';
    },

    readRow: function (state) {
      var d = state.disk;
      if (!d) return '<div class="dk-note">当前没有磁盘操作</div>';
      var kind = d.op === 'buffer' ? '内核缓冲区访问' : d.op === 'image' ? '镜像定位'
        : d.ah === null ? 'BIOS 引导' : 'INT 13h · ' +
          (d.ah == null ? '功能未知' : 'AH=' + hx(d.ah, 2) + ' ' +
          ({ 0: '复位', 2: '读取扇区', 8: '读取参数', 21: '查询类型' })[d.ah]);
      var dev = d.kernelDev != null ? 'inode-&gt;i_dev = ' + hx(d.kernelDev) :
        hx(d.dev, 2) + (d.dev === 0 ? '（软驱 A）' : d.dev === 0x80 ? '（硬盘 hdc）' : '（第二块硬盘）');
      return '<div class="dk-h">' + (state.changed.disk || state.changed.first ? '当前操作' : '上次操作') + '</div>' +
        '<div class="dk-kv">' + kv('设备', dev) + kv('操作', kind) +
        (d.count != null ? kv(d.ah === 2 ? '扇区数 AL' : '对应扇区数', d.count) : '') +
        (d.chs ? kv('CHS', '(' + d.chs.join(', ') + ')') : '') +
        (d.sector != null ? kv('软盘扇区序号', d.sector) : '') +
        (d.block != null ? kv('分区块', d.block) : '') +
        (d.lba != null || d.op === 'image' ? kv('LBA（从 0 起）', d.lba ?? '未知') : '') +
        (d.to != null ? kv('目标地址', hx(d.to, 5)) : '') + '</div>' +
        (d.note ? '<div class="dk-note">' + esc(d.note) + '</div>' : '');
    },

    inodePanel: function (state) {
      var F = L011.FACTS, d = state.disk;
      if (!d || !d.inode) return '';
      // 有完整 32B 表项实测记录的三个：/Image、/bin/sh、/usr/root/hello
      var full = [F.imageInode, F.shInode, F.helloExec && F.helloExec.inode].filter(Boolean)
        .filter(function (it) { return it.ino === d.inode; })[0];
      if (!full) return this.compactInode(d);
      var nm = full.ino === F.imageInode.ino ? '/Image'
        : (F.helloExec && full.ino === F.helloExec.inode.ino ? (F.helloPath || '/usr/root/hello') : '/bin/sh');
      var zones = '';
      for (var i = 0; i < 7; i++) {
        zones += '<i class="' + (d.zoneIdx === i ? 'cur' : '') + '">' + full.zones[i] + '</i>';
      }
      return '<div class="dk-inode"><div class="dk-h">inode ' + full.ino + '  "' + nm + '"  表项 @ hdc ' + hx(full.off, 5) + '</div>' +
        '<div class="dk-kv">' +
        kv('i_mode', hx(full.mode) + ' <span class="perm">' + esc(full.modeStr) + '</span>') +
        kv('i_size', dec(full.size) + ' B' + (full.sectors ? ' = ' + full.sectors + ' 扇区' : '') +
          (full.totalZones ? ' = ' + full.totalZones + ' 个 zone' : '')) +
        kv('i_uid / i_gid', full.uid + ' / ' + full.gid) +
        kv('i_nlinks', full.nlinks) +
        kv('i_mtime', hx(full.mtime, 8)) +
        kv('i_ind / i_dbl', (full.ind ? '间接块 zone ' + full.ind +
          (full.inIndirect ? '（' + full.inIndirect + ' 个 zone 走这里）' : '') : '0') + ' / ' + (full.dbl || 0)) +
        '</div>' +
        '<div class="dk-zones"><span class=k>i_zone[0..6]</span>' + zones + '</div>' +
        (full.indZones ? '<div class="dk-note">zone ' + dec(full.zones[0]) + '、' + dec(full.zones[6]) +
          ' 为直接区首尾编号（中间未必连续）；第 8 个 zone 起从间接块 ' + full.ind + ' 取，实测前 8 项 ' + full.indZones.join(', ') + '…</div>' : '') +
        '</div>';
    },

    // 其余 inode：facts.tree 是实测的全树摘要（430 条 path/ino/i_mode/i_size/i_zone[0]），够报身份与首块
    compactInode: function (d) {
      var F = L011.FACTS || {};
      var t = (F.tree || []).filter(function (e) { return e.ino === d.inode; })[0];
      if (!t) {
        return '<div class="dk-inode grayed"><div class="dk-h">inode ' + d.inode + '</div>' +
          '<div class="dk-note">facts.js 的全树遍历（深度 6、430 条）里没有 inode ' + d.inode +
          ' 这一号。' + esc(d.note || '') + '</div></div>';
      }
      return '<div class="dk-inode"><div class="dk-h">inode ' + t.ino + '  "' + esc(t.path) +
        '"  表项 @ hdc ' + hx(0x3800 + (t.ino - 1) * 32, 5) + '</div>' +
        '<div class="dk-kv">' +
        kv('i_mode', hx(t.mode)) +
        kv('i_size', dec(t.size) + ' B') +
        kv('i_zone[0]', t.zone0 + '（镜像偏移 ' + hx(0x400 + t.zone0 * 1024, 6) + '）') +
        '</div>' +
        '<div class="dk-note">tree 是遍历摘要，只解到 i_zone[0]；八字段全的实测记录只有 /Image、/bin/sh、' +
        esc(F.helloPath || '/usr/root/hello') + ' 三个。</div></div>';
    },

    render: function (state) {
      if (!this.box) return;
      var wrap = this.box.querySelector('.dk-wrap');
      var d = state.disk;
      var key = JSON.stringify(d);
      var heading = wrap.querySelector('.dk-h');
      if (heading && d) heading.textContent = state.changed.disk || state.changed.first ? '当前操作' : '上次操作';
      if (key === this.key) return;
      this.key = key;
      wrap.scrollTop = 0;
      if (d && (d.dev === 0 || d.dev === 0x81)) {
        wrap.innerHTML = '<div class="dk-top">' + (d.dev === 0 ? '软盘 Image · 512 B / 扇区' : 'BIOS 第二块硬盘') +
          '</div>' + this.readRow(state);
        return;
      }
      wrap.innerHTML =
        '<div class="dk-top">hdc-0.11.img · ' + (L011.FACTS ? dec(Math.round(L011.FACTS.disk.bytes / 1048576 * 10) / 10) + ' MB' : '') +
        ' · 扇区 512B / block 1KB · MINIX V1 magic ' + (L011.FACTS ? hx(L011.FACTS.superblock.s_magic) : '') + '</div>' +
        this.bar(state) + this.readRow(state) + this.inodePanel(state);
    },

    legend: function (state) {
      var d = state.disk;
      if (d && d.dev === 0) return '软驱 A · CHS 扇区从 1 起，LBA 从 0 起。每道 18 扇区为示例。';
      if (d && d.dev === 0x81) return '查询第二块硬盘的类型，不传输扇区。';
      return 'block↔偏移：<code>0x400 + N×1024</code>　inode 表项：<code>0x3800 + (N-1)×32</code>　zone：<code>0xA5000 + (z-659)×1024</code>' +
        (d && d.block !== undefined ? '<br>本帧 block ' + d.block + ' → 镜像偏移 0x' + (0x400 + d.block * 1024).toString(16) : '');
    }
  };
})();
