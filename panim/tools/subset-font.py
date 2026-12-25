#!/usr/bin/env python3
"""按 frames.h 里的 FRAME_CODEPOINTS 裁剪简体中文字体。

macOS 系统自带的 Hiragino Sans GB.ttc 是简体中文字库（NotoSansTC 是繁体，
缺"过/码/当/为"等简体字形），但 TTC 有 22MB、超仓库单文件 10MB 上限。
这里用 fontTools 按实际用到的 1112 个码点做子集，产物约几百 KB，
既支持简体、又能安全入库。

依赖（仅构建时需要，运行时不需要）:
    pip3 install --user fonttools brotli

usage: python3 panim/tools/subset-font.py
"""
import re
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont, TTCollection

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
HEADER = ROOT / "src" / "frames.h"
SRC_TTC = Path("/System/Library/Fonts/Hiragino Sans GB.ttc")
OUT_TTF = ROOT / "assets" / "fonts" / "NotoSansSC-subset.ttf"

# 从生成的头文件里读 FRAME_CODEPOINTS 数组
text = HEADER.read_text(encoding="utf-8")
m = re.search(r"FRAME_CODEPOINTS\[\]\s*=\s*\{(.*?)\};", text, re.S)
if not m:
    raise SystemExit("frames.h 中找不到 FRAME_CODEPOINTS，请先跑 gen-frames.mjs")
cps = [int(x) for x in re.findall(r"\d+", m.group(1))]
print(f"码点数: {len(cps)}")

if not SRC_TTC.exists():
    raise SystemExit(f"找不到源字体: {SRC_TTC}（仅 macOS 有；其他平台需自备简体中文字体）")

# 取 TTC 的 face 0（Hiragino Sans GB，简体中文字形）
coll = TTCollection(str(SRC_TTC))
font = coll.fonts[0]

options = subset.Options()
options.set(layout_features="*", name_IDs="*", notdef_glyph=True, recommended_glyphs=True)
subsetter = subset.Subsetter(options=options)
subsetter.populate(unicodes=cps)
subsetter.subset(font)

OUT_TTF.parent.mkdir(parents=True, exist_ok=True)
font.flavor = None  # 输出裸 TTF，raylib LoadFontEx 直接可读
font.save(str(OUT_TTF))
size = OUT_TTF.stat().st_size
print(f"生成 {OUT_TTF}: {size/1024:.0f} KiB")
if size > 10 * 1024 * 1024:
    print("警告: 超过仓库单文件 10MB 上限")
