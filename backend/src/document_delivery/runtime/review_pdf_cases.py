#!/usr/bin/env python3
"""Scheduled offline PDF acceptance. Requires PyMuPDF; no browser/provider use.

Render each page and emit text/geometry/font evidence. A successful automated
report does not replace visual inspection of the latest PNGs/cropped tiles.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys
import time
import unicodedata


def normalized(text):
    return " ".join(unicodedata.normalize("NFC", text).split())


def review(fixtures, evidence):
    import pymupdf
    started = time.monotonic()
    report = {"tool": "PyMuPDF", "version": pymupdf.VersionBind, "cases": []}
    manifest = json.loads((fixtures / "pdf-cases-manifest.json").read_text())
    pixels = evidence / "pages"
    pixels.mkdir(exist_ok=True)
    for entry in manifest["cases"]:
        case = json.loads((fixtures / entry["file"]).read_text())
        name = case["name"]
        source = evidence / (name + ".pdf")
        if source.is_symlink() or not source.is_file():
            raise ValueError("missing owned PDF: " + name)
        data = source.read_bytes()
        if len(data) > 10_000_000:
            raise ValueError("PDF too large: " + name)
        expected = case["expected"]
        faults = []
        rtl_glyph_evidence = []
        pages = []
        with pymupdf.open(stream=data, filetype="pdf") as document:
            text = "\n".join(page.get_text() for page in document)
            comparison = normalized(text)
            for phrase in expected["required_text"]:
                needle = normalized(phrase)
                # Arabic PDF glyph runs can be returned in visual RTL order.
                # Full normalized logical/visual phrase order is preferred.
                # Any recorded glyph fallback still requires latest PNG review.
                found = needle in comparison or needle[::-1] in comparison
                if not found and re.fullmatch(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+", needle):
                    # A printed identifier may wrap immediately after its
                    # actual hyphen; preserve every non-whitespace character.
                    found = needle in re.sub(r"(?<=-)\s+", "", comparison)
                if not found and any("\u0600" <= c <= "\u06ff" for c in needle):
                    # Skia ToUnicode can expose reshaped RTL runs out of order.
                    # Require EXACT glyph multiset in a small adjacent line
                    # block, record it and leave word order/shaping to PNG QA.
                    glyphs = lambda value: [c for c in value if c.isalpha() and "\u0600" <= c <= "\u06ff"]
                    expected_glyphs = Counter(glyphs(needle))
                    lines = text.splitlines()
                    for i in range(len(lines)):
                        for count in (1, 2, 3):
                            candidate = " ".join(lines[i:i+count])
                            if len(candidate) <= max(80, len(needle)*3) and Counter(glyphs(candidate)) == expected_glyphs:
                                rtl_glyph_evidence.append({"expected":phrase,"extracted":candidate,"visual_word_order_required":True})
                                found = True
                                break
                        if found:
                            break
                if not found:
                    faults.append("missing text: " + phrase)
            for phrase in expected["forbidden_text"]:
                if normalized(phrase) in comparison:
                    faults.append("forbidden text: " + phrase)
            for label,value in expected["financial_pairs"].items():
                if normalized(label+" "+value) not in comparison:
                    faults.append("missing exact label/value: " + label + " " + value)
            for fact in ["subtotal", "discount", "tax", "total", "quantity", "unit_price", "line_net", "original_on_account"]:
                if expected[fact] not in comparison:
                    faults.append("missing exact financial string: " + fact)
            if not expected["page_count_min"] <= len(document) <= expected["page_count_max"]:
                faults.append("page count outside fixture bounds: " + str(len(document)))
            for ordinal, page in enumerate(document, 1):
                width_mm = page.rect.width * 25.4 / 72
                height_mm = page.rect.height * 25.4 / 72
                if abs(width_mm - expected["width_mm"]) > .75:
                    faults.append("page width " + str(ordinal))
                if expected["height_mm"] is not None:
                    if abs(height_mm - expected["height_mm"]) > .75:
                        faults.append("page height " + str(ordinal))
                elif not expected["roll_height_min_mm"]-.75 <= height_mm <= expected["roll_height_max_mm"]+.75:
                    faults.append("roll height " + str(ordinal))
                margin = expected["content_margin_mm"] * 72 / 25.4
                tolerance = 2.2  # <0.8 mm glyph bounding box tolerance
                outside = []
                words = page.get_text("words")
                if not words:
                    faults.append("blank page " + str(ordinal))
                for word in words:
                    x0,y0,x1,y1 = word[:4]
                    if x0 < margin-tolerance or y0 < margin-tolerance or x1 > page.rect.width-margin+tolerance or y1 > page.rect.height-margin+tolerance:
                        outside.append({"text":word[4],"bbox":list(word[:4])})
                if outside:
                    faults.append("content outside printable margin " + str(ordinal))
                pixmap = page.get_pixmap(matrix=pymupdf.Matrix(96/72,96/72), alpha=False)
                png = pixels / f"{name}-page-{ordinal:02}.png"
                pixmap.save(png)
                tiles = []
                if pixmap.height > 1800:
                    for offset in range(0, pixmap.height, 1400):
                        clip = pymupdf.Rect(0, offset*72/96, page.rect.width, min(page.rect.height,(offset+1400)*72/96))
                        tile = pixels / f"{name}-page-{ordinal:02}-tile-{offset//1400+1:02}.png"
                        page.get_pixmap(matrix=pymupdf.Matrix(96/72,96/72), clip=clip, alpha=False).save(tile)
                        tiles.append(str(tile))
                pages.append({"page":ordinal,"width_mm":width_mm,"height_mm":height_mm,"outside_margin":outside,"png":str(png),"tiles":tiles,"fonts":[list(font) for font in page.get_fonts()]})
            (evidence / (name + ".txt")).write_text(text)
        report["cases"].append({"name":name,"pdf_sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data),"expected_canonical_sha256":expected["canonical_sha256"],"faults":faults,"rtl_glyph_evidence":rtl_glyph_evidence,"pages":pages})
    report["elapsed_seconds"] = time.monotonic() - started
    report["automated_pass"] = all(not case["faults"] for case in report["cases"])
    report["visual_acceptance"] = "pending latest PNG and tile inspection"
    (evidence / "pdf-review.json").write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n")
    print(json.dumps({"automated_pass":report["automated_pass"],"cases":[{"name":case["name"],"pages":len(case["pages"]),"faults":case["faults"]} for case in report["cases"]]},ensure_ascii=False))
    return 0 if report["automated_pass"] else 1


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--fixtures",type=Path,required=True)
    parser.add_argument("--evidence",type=Path,required=True)
    args=parser.parse_args()
    sys.exit(review(args.fixtures.resolve(),args.evidence.resolve()))
