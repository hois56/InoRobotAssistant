"""Rebuild the three small embedded font subsets when the report vocabulary changes.

Use fonttools (4.69 or later). In a temporary directory, save the variable files
from https://github.com/google/fonts/tree/main/ofl/{notosans,notosanskr,notosanssc}
as NotoSans.ttf, NotoSansKR.ttf and NotoSansSC.ttf, and each OFL.txt with the
same prefix, e.g. NotoSans-OFL.txt. Run this script with that directory as argv[1].
The app needs neither Python nor web fonts at runtime.
"""
import base64
import io
import json
from pathlib import Path
import sys
import zlib

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "3_ToolSelector" / "report-fonts"


def make_font(source, region, languages):
    name = "NotoSans" + region
    font = TTFont(source / f"{name}.ttf", recalcTimestamp=False)
    # Keep the whole tool vocabulary, including the verdicts and curve notes
    # from the calculator, so a translated warning never drops individual words.
    chars = set("".join(map(chr, range(32, 127))) + "×·²³–−")
    for lang in languages:
        data = (ROOT / "Language" / lang / "tool-selector.json").read_text(encoding="utf8")
        chars.update("".join(json.loads(data)["legacy"].values()))
    missing = chars.difference(map(chr, font.getBestCmap()))
    if missing - set("→≈≤≥"):
        raise ValueError(f"{name} lacks {missing}")
    options = subset.Options()
    options.hinting = False
    options.layout_features = []
    options.drop_tables += ["GPOS", "GSUB", "GDEF", "BASE", "vhea", "vmtx"]
    sub = subset.Subsetter(options=options)
    sub.populate(text="".join(sorted(chars - missing)))
    sub.subset(font)
    axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
    instantiateVariableFont(font, {**axes, "wght": 500}, inplace=True)
    for table in ["STAT", "DSIG"]:
        if table in font:
            del font[table]
    assert font["head"].unitsPerEm == 1000
    internal = f"InoTool{region or 'Latin'}-Medium"
    for ident in (1, 3, 4, 6):
        font["name"].setName(internal, ident, 3, 1, 0x409)
    stream = io.BytesIO()
    font.save(stream)
    data = stream.getvalue()
    # CID = glyph ID. Store advances and the Unicode cross-reference so the
    # browser can both measure text and write a searchable PDF without a parser.
    widths = [font["hmtx"][glyph][0] for glyph in font.getGlyphOrder()]
    codes = ["\0"] * len(widths)
    for code, glyph in font.getBestCmap().items():
        codes[font.getGlyphID(glyph)] = chr(code)
    if chars - missing - set(codes):
        raise ValueError("Font maps multiple code points to one glyph.")
    bundle = {
        "name": internal,
        "codes": "".join(codes),
        "widths": widths,
        "bounds": [getattr(font["head"], key) for key in ("xMin", "yMin", "xMax", "yMax")],
        "ascent": font["hhea"].ascent,
        "descent": font["hhea"].descent,
        "length": len(data),
        "deflated": base64.b64encode(zlib.compress(data, 9)).decode("ascii"),
    }
    path = DEST / f"{region.lower() or 'latin'}.json"
    path.write_text(json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf8")
    print(path.name, path.stat().st_size)


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    DEST.mkdir(exist_ok=True)
    licenses = [(directory / f"NotoSans{region}-OFL.txt").read_text(encoding="utf8")
                for region in ["", "KR", "SC"]]
    assert len({license.partition("\n")[2] for license in licenses}) == 1
    copyright_lines = sorted({license.partition("\n")[0] for license in licenses})
    (DEST / "OFL.txt").write_text("\n".join(copyright_lines) + "\n" + licenses[0].partition("\n")[2], encoding="utf8")
    make_font(directory, "KR", ["ko"])
    make_font(directory, "SC", ["zh-CN"])
    make_font(directory, "", ["en", "vi", "tr", "ru"])
