#!/usr/bin/env python3
"""Build or verify the offline Noto Sans SC subset used by the native player."""
import argparse
from hashlib import sha256
from pathlib import Path
import re
from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
HEADER = ROOT / "src" / "frames.h"
OUT = ROOT / "assets" / "fonts" / "NotoSansSC-subset.ttf"
# @expo-google-fonts/noto-sans-sc@0.4.4, package/400Regular/NotoSansSC_400Regular.ttf
SOURCE_HASH = "d45f67f0a7c0ca3f256950777ce6a61cc7ce5f9696d02900cbbaac25f8aa7d16"


def verify(font, wanted):
    missing = sorted(wanted.difference(font.getBestCmap()))
    if missing:
        raise SystemExit("缺少字形 " + " ".join(f"U+{c:04X}" for c in missing))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--check", action="store_true")
    source.add_argument("--source", type=Path, help="NotoSansSC_400Regular.ttf")
    args = parser.parse_args()
    match = re.search(r"FRAME_CODEPOINTS\[\]\s*=\s*\{(.*?)\};", HEADER.read_text(encoding="utf-8"), re.S)
    if not match:
        raise SystemExit("请先生成 frames.h")
    wanted = {int(x) for x in re.findall(r"\d+", match.group(1))}
    if args.source:
        if sha256(args.source.read_bytes()).hexdigest() != SOURCE_HASH:
            raise SystemExit("源字体与记录版本不符，未修改子集")
        font = TTFont(args.source, recalcTimestamp=False)
        verify(font, wanted)
        options = subset.Options()
        options.set(layout_features=[], notdef_glyph=True, recommended_glyphs=True)
        subsetter = subset.Subsetter(options=options)
        subsetter.populate(unicodes=wanted)
        subsetter.subset(font)
        verify(font, wanted)
        font.save(OUT)
    with TTFont(OUT) as font:
        verify(font, wanted)
        print(f"{font['name'].getDebugName(1)} · {len(wanted)} 个码点完整 · {OUT.stat().st_size / 1024:.0f} KiB")


if __name__ == "__main__":
    main()
