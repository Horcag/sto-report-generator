"""Inspect rendered PDF table cells for clipping, mid-word breaks, and harsh header wraps."""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import pymupdf

WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
MATH_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math"
LETTER_END = re.compile(r"([A-Za-z\u0410-\u042f\u0430-\u044f\u0401\u0451]{2,})$")
LETTER_START = re.compile(r"^([a-z\u0430-\u044f\u0451]+)")
MATH_OP_CHARS = set("=+-\u2264\u2265<>\u00d7\u00b7\u00b1\u2248\u2192")
BORDER_STRADDLE_PT = 0.45


def normalize_word(text: str) -> str:
    return unicodedata.normalize("NFKC", text).lower()


def extract_docx_table_words(docx_path: Path | None) -> set[str]:
    """Collect all contiguous letter words inside DOCX tables for exact mid-word break verification."""
    if docx_path is None or not docx_path.exists():
        return set()
    with zipfile.ZipFile(docx_path) as archive:
        if "word/document.xml" not in archive.namelist():
            return set()
        root = ET.fromstring(archive.read("word/document.xml"))
    words: set[str] = set()
    word_re = re.compile(r"[A-Za-z\u0410-\u042f\u0430-\u044f\u0401\u0451]{3,}")
    for table in root.iter(f"{{{WORD_NS}}}tbl"):
        for paragraph in table.iter(f"{{{WORD_NS}}}p"):
            chunks: list[str] = []
            for node in paragraph.iter():
                if node.tag in (f"{{{WORD_NS}}}t", f"{{{MATH_NS}}}t") and node.text:
                    chunks.append(node.text)
                elif node.tag in (f"{{{WORD_NS}}}br", f"{{{WORD_NS}}}tab"):
                    chunks.append(" ")
            full_text = unicodedata.normalize("NFKC", "".join(chunks))
            for match in word_re.finditer(full_text):
                words.add(match.group(0).lower())
    return words


def collect_page_chars(page: pymupdf.Page) -> list[tuple[str, float, float, float, float]]:
    """Return non-whitespace glyph tuples (char, x0, y0, x1, y1) without clipping."""
    chars: list[tuple[str, float, float, float, float]] = []
    raw = page.get_text("rawdict", flags=0)
    for block in raw.get("blocks", []):
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                for ch in span.get("chars", []):
                    glyph = ch.get("c", "")
                    if not glyph or glyph.isspace():
                        continue
                    x0, y0, x1, y1 = ch["bbox"]
                    chars.append((glyph, float(x0), float(y0), float(x1), float(y1)))
    return chars


def check_cell_clipping(
    chars: list[tuple[str, float, float, float, float]],
    cell_rect: tuple[float, float, float, float],
) -> tuple[str, float] | None:
    """Detect any glyph that crosses the cell's left or right vertical grid border."""
    cx0, cy0, cx1, cy1 = cell_rect
    worst_glyph = ""
    worst_overflow = 0.0
    for glyph, x0, y0, x1, y1 in chars:
        cy = 0.5 * (y0 + y1)
        if not (cy0 + 1.0 <= cy <= cy1 - 1.0):
            continue
        # Right border collision: glyph starts inside cell and extends past right border.
        if x0 < cx1 - BORDER_STRADDLE_PT and x1 > cx1 + BORDER_STRADDLE_PT:
            overflow = x1 - cx1
            if overflow > worst_overflow:
                worst_overflow = overflow
                worst_glyph = glyph
        # Left border collision: glyph starts left of border and enters cell.
        elif x0 < cx0 - BORDER_STRADDLE_PT and x1 > cx0 + BORDER_STRADDLE_PT:
            overflow = cx0 - x0
            if overflow > worst_overflow:
                worst_overflow = overflow
                worst_glyph = glyph
    if worst_overflow > 0:
        return worst_glyph, round(worst_overflow, 2)
    return None


def inspect_pdf_tables(pdf_path: Path, docx_path: Path | None = None) -> dict:
    docx_words = extract_docx_table_words(docx_path)
    document = pymupdf.open(pdf_path)
    errors: list[dict] = []
    warnings: list[dict] = []
    tables_checked = 0
    cells_checked = 0

    try:
        for page_index, page in enumerate(document, start=1):
            found = page.find_tables()
            if not found.tables:
                continue
            page_chars = collect_page_chars(page)
            for table_index, table in enumerate(found.tables, start=1):
                if len(table.rows) < 2 or table.col_count < 2:
                    continue
                tables_checked += 1
                seen_rects: set[tuple[int, int, int, int]] = set()
                for row_index, row in enumerate(table.rows):
                    is_header = row_index == 0
                    for col_index, cell in enumerate(row.cells):
                        if cell is None:
                            continue
                        rect_key = tuple(round(v * 10) for v in cell)
                        if rect_key in seen_rects:
                            continue
                        seen_rects.add(rect_key)
                        cells_checked += 1

                        cx0, cy0, cx1, cy1 = cell
                        clip = pymupdf.Rect(cx0 + 0.4, cy0 + 0.4, cx1 - 0.4, cy1 - 0.4)
                        cell_text = page.get_text("text", clip=clip)
                        lines = [ln.strip() for ln in cell_text.splitlines() if ln.strip()]
                        snippet = " / ".join(lines)[:80]

                        # 1. Check horizontal border straddling / text clipping.
                        clip_hit = check_cell_clipping(page_chars, cell)
                        if clip_hit is not None:
                            glyph, overflow_pt = clip_hit
                            errors.append(
                                {
                                    "code": "pdf-table-cell-clipping",
                                    "severity": "error",
                                    "page": page_index,
                                    "table": table_index,
                                    "row": row_index + 1,
                                    "column": col_index + 1,
                                    "snippet": snippet,
                                    "message": (
                                        f"Page {page_index}, table {table_index}, row {row_index + 1} col {col_index + 1}: "
                                        f'text "{snippet}" collides with cell border (glyph "{glyph}" overflows by {overflow_pt} pt). '
                                        "Widen column or reduce table font size (<!-- font-size: header=12 -->)."
                                    ),
                                }
                            )

                        # 2. Check mid-word letter breaks without hyphen.
                        for line_idx in range(len(lines) - 1):
                            prev_line = lines[line_idx]
                            next_line = lines[line_idx + 1]
                            if prev_line.endswith(("-", "\u2013", "\u2014")):
                                continue
                            m_end = LETTER_END.search(prev_line)
                            m_start = LETTER_START.match(next_line)
                            if not m_end or not m_start:
                                continue
                            left_part = m_end.group(1)
                            right_part = m_start.group(1)
                            joined = normalize_word(left_part + right_part)
                            is_confirmed = (
                                joined in docx_words
                                if docx_words
                                else (len(right_part) <= 2 and len(left_part) >= 3)
                            )
                            if is_confirmed:
                                errors.append(
                                    {
                                        "code": "pdf-table-word-break",
                                        "severity": "error",
                                        "page": page_index,
                                        "table": table_index,
                                        "row": row_index + 1,
                                        "column": col_index + 1,
                                        "snippet": f"{left_part} / {right_part}",
                                        "message": (
                                            f"Page {page_index}, table {table_index}, row {row_index + 1} col {col_index + 1}: "
                                            f'word "{left_part}{right_part}" broke mid-word across lines ("{left_part}" / "{right_part}"). '
                                            "Widen column or reduce table font size (<!-- font-size: header=12 -->)."
                                        ),
                                    }
                                )
                                break

                        # 3. Check formula splits in table header cells (e.g. "N =" / "= 6 000 000").
                        if is_header and len(lines) >= 2:
                            for line_idx in range(len(lines) - 1):
                                prev_nfkc = unicodedata.normalize("NFKC", lines[line_idx]).strip()
                                next_nfkc = unicodedata.normalize(
                                    "NFKC", lines[line_idx + 1]
                                ).strip()
                                if (
                                    prev_nfkc
                                    and next_nfkc
                                    and prev_nfkc[-1] in MATH_OP_CHARS
                                    and next_nfkc[0] == prev_nfkc[-1]
                                ):
                                    warnings.append(
                                        {
                                            "code": "pdf-table-header-formula-split",
                                            "severity": "warning",
                                            "page": page_index,
                                            "table": table_index,
                                            "row": row_index + 1,
                                            "column": col_index + 1,
                                            "snippet": snippet,
                                            "message": (
                                                f"Page {page_index}, table {table_index}, header col {col_index + 1}: "
                                                f'formula split across two lines ("{snippet}"). '
                                                "Widen column or add <!-- font-size: header=12 -->."
                                            ),
                                        }
                                    )
                                    break
    finally:
        document.close()

    status = "failed" if errors else ("warning" if warnings else "passed")
    return {
        "status": status,
        "tablesChecked": tables_checked,
        "cellsChecked": cells_checked,
        "errors": errors,
        "warnings": warnings,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Inspect rendered PDF tables for clipping, mid-word breaks, and header formula splits."
    )
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--docx", type=Path, default=None)
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()

    result = inspect_pdf_tables(args.pdf, args.docx)
    payload = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(f"{payload}\n", encoding="utf-8")

    for err in result["errors"]:
        print(f"ERROR [{err['code']}]: {err['message']}", file=sys.stderr)
    for warn in result["warnings"]:
        print(f"WARN [{warn['code']}]: {warn['message']}")
    if not result["errors"] and not result["warnings"]:
        print(
            f"PDF table layout verified: {result['tablesChecked']} table(s), {result['cellsChecked']} cell(s), 0 issues."
        )
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
