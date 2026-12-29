// 顶栏的寄存器 chip 集合与取名规则（spec:ui §3.2）。渲染顺序 = 这里的顺序。

(function () {
  'use strict';
  var L011 = window.L011 = window.L011 || {};

  // 实模式：16 位名，值渲染 4 位 hex
  L011.REAL_REGS = ['CS', 'IP', 'DS', 'ES', 'SS', 'SP', 'BP', 'AX', 'BX', 'CX', 'DX', 'SI', 'DI'];
  // 保护模式（含开分页）：32 位名，值渲染 8 位 hex
  L011.PROT_REGS = ['CS', 'EIP', 'DS', 'ES', 'FS', 'GS', 'SS', 'ESP', 'EBP',
                    'EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EFLAGS', 'CR0', 'CR3'];

  // 切到保护模式的那一帧只写了 IP/SP/AX 时，EIP/ESP/EAX 也算同一个寄存器的低 16 位，
  // 不该在 chip 上显示成"未知"。帧表因此只需要按当前 mode 该写的名字写，缺的自动回落。
  L011.REG_ALIAS = { EIP: 'IP', ESP: 'SP', EBP: 'BP', EAX: 'AX', EBX: 'BX', ECX: 'CX', EDX: 'DX',
                     ESI: 'SI', EDI: 'DI' };

  L011.REG_WIDTH = { real: 4, prot: 8, 'prot+pg': 8 };

  // Keep web and native register order, aliases and unknown values identical.
  L011.displayRegisters = function (state) {
    var names = state.mode === 'real' ? L011.REAL_REGS : L011.PROT_REGS;
    if (state.regs.CR2 != null) names = names.concat('CR2');
    return names.map(function (name) {
      var value = state.regs[name], alias = L011.REG_ALIAS[name];
      if (value === undefined && alias) value = state.regs[alias];
      var text = value == null ? '—' :
        '0x' + (value >>> 0).toString(16).toUpperCase().padStart(L011.REG_WIDTH[state.mode], '0');
      var changed = state.changed.regs;
      return { name: name, value: value, text: text,
        changed: changed.includes(name) || (value !== undefined && !!alias && changed.includes(alias)) };
    });
  };
  L011.EVIDENCE_LABELS = { record: '运行记录', bytes: '镜像字节', source: '源码推导', example: '示意' };
})();
