#!/usr/bin/env python3
"""Extract scanned PDF pages with Tesseract and write normalized ASCII text."""

from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import tempfile
import unicodedata
from pathlib import Path


PUNCTUATION = str.maketrans(
    {
        "“": '"',
        "”": '"',
        "‘": "'",
        "’": "'",
        "—": "--",
        "–": "-",
        "−": "-",
        "…": "...",
        "•": "*",
        "▪": "*",
        "■": "*",
        "●": "*",
    }
)


def require_program(name: str) -> str:
    found = shutil.which(name)
    if not found:
        raise SystemExit(f"Required command not found: {name}")
    return found


def page_count(pdfinfo: str, pdf_path: Path) -> int:
    result = subprocess.run(
        [pdfinfo, str(pdf_path)], check=True, capture_output=True, text=True
    )
    match = re.search(r"^Pages:\s+(\d+)\s*$", result.stdout, re.MULTILINE)
    if not match:
        raise SystemExit("Could not read the page count from pdfinfo.")
    return int(match.group(1))


def ascii_text(text: str) -> str:
    text = text.translate(PUNCTUATION)
    text = unicodedata.normalize("NFKD", text)
    return text.encode("ascii", errors="replace").decode("ascii")


def normalize_page(text: str) -> str:
    lines: list[str] = []
    for raw_line in text.splitlines():
        line = re.sub(r"[ \t]+", " ", raw_line).strip()
        if not line:
            continue
        lines.append(line)
    return "\n".join(lines).strip()


def extract(pdf_path: Path, output_path: Path, dpi: int, language: str) -> None:
    pdfinfo = require_program("pdfinfo")
    pdftoppm = require_program("pdftoppm")
    tesseract = require_program("tesseract")
    total_pages = page_count(pdfinfo, pdf_path)
    output_pages: list[str] = []

    with tempfile.TemporaryDirectory(prefix="dia-pdf-ocr-") as temp_dir:
        temp_path = Path(temp_dir)
        for page_number in range(1, total_pages + 1):
            prefix = temp_path / f"page-{page_number:04d}"
            subprocess.run(
                [
                    pdftoppm,
                    "-f",
                    str(page_number),
                    "-l",
                    str(page_number),
                    "-r",
                    str(dpi),
                    "-singlefile",
                    "-png",
                    str(pdf_path),
                    str(prefix),
                ],
                check=True,
                capture_output=True,
            )
            image_path = prefix.with_suffix(".png")
            image_bytes = image_path.read_bytes()
            result = subprocess.run(
                [tesseract, "stdin", "stdout", "--psm", "1", "-l", language],
                input=image_bytes,
                check=True,
                capture_output=True,
            )
            page_text = normalize_page(ascii_text(result.stdout.decode("utf-8", errors="replace")))
            if not page_text:
                page_text = f"[No extractable text on page {page_number}]"
            output_pages.append(page_text)
            print(f"OCR {page_number}/{total_pages}", flush=True)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n\f".join(output_pages) + "\n", encoding="ascii")
    print(f"Wrote {total_pages} pages to {output_path} as ASCII text.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input_pdf", type=Path)
    parser.add_argument("output_txt", type=Path)
    parser.add_argument("--dpi", type=int, default=300)
    parser.add_argument("--language", default="eng")
    args = parser.parse_args()
    if not args.input_pdf.is_file():
        raise SystemExit(f"Input PDF not found: {args.input_pdf}")
    if args.dpi < 150:
        raise SystemExit("Use at least 150 DPI for OCR.")
    extract(args.input_pdf, args.output_txt, args.dpi, args.language)


if __name__ == "__main__":
    main()
