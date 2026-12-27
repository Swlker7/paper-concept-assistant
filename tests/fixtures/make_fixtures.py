"""Generate small deterministic PDF fixtures for the Paper Concept Assistant tests.

The text-layer PDF is written directly (no reportlab dependency), and pypdf is used
only for the encrypted fixture. Run with: python make_fixtures.py
"""
from __future__ import annotations

import sys
from pathlib import Path

from pypdf import PdfReader, PdfWriter


def escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def content_stream(lines: list[str]) -> bytes:
    if not lines:
        return b""
    ops = ["BT", "/F1 12 Tf", "72 720 Td"]
    for index, line in enumerate(lines):
        if index:
            ops.append("0 -16 Td")
        ops.append(f"({escape(line)}) Tj")
    ops.append("ET")
    return ("\n".join(ops) + "\n").encode("latin-1")


def write_pdf(path: Path, pages: list[list[str]], title: str | None = None) -> None:
    page_count = len(pages)
    first_page_num = 4
    page_nums = [first_page_num + index * 2 for index in range(page_count)]
    content_nums = [first_page_num + index * 2 + 1 for index in range(page_count)]
    info_num = first_page_num + page_count * 2 if title is not None else None

    objects: dict[int, bytes] = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: (
            f"<< /Type /Pages /Kids [{' '.join(f'{num} 0 R' for num in page_nums)}] "
            f"/Count {page_count} >>"
        ).encode("latin-1"),
        3: b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    }
    for index in range(page_count):
        page_num = page_nums[index]
        content_num = content_nums[index]
        objects[page_num] = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_num} 0 R >>"
        ).encode("latin-1")
        content = content_stream(pages[index])
        objects[content_num] = (
            f"<< /Length {len(content)} >>\nstream\n".encode("latin-1")
            + content
            + b"endstream"
        )
    if info_num is not None:
        objects[info_num] = (
            f"<< /Title ({escape(title)}) /Producer (Paper Concept Assistant fixtures) >>"
        ).encode("latin-1")

    max_num = max(objects)
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: dict[int, int] = {}
    for num in range(1, max_num + 1):
        if num not in objects:
            continue
        offsets[num] = len(out)
        out += f"{num} 0 obj\n".encode("latin-1") + objects[num] + b"\nendobj\n"

    xref_position = len(out)
    out += f"xref\n0 {max_num + 1}\n".encode("latin-1")
    out += b"0000000000 65535 f \n"
    for num in range(1, max_num + 1):
        out += f"{offsets.get(num, 0):010d} 00000 n \n".encode("latin-1")
    trailer = f"trailer\n<< /Size {max_num + 1} /Root 1 0 R"
    if info_num is not None:
        trailer += f" /Info {info_num} 0 R"
    trailer += " >>\nstartxref\n" + str(xref_position) + "\n%%EOF\n"
    out += trailer.encode("latin-1")
    path.write_bytes(out)


def main() -> int:
    here = Path(__file__).resolve().parent
    here.mkdir(parents=True, exist_ok=True)

    text_pdf = here / "paper.pdf"
    write_pdf(
        text_pdf,
        [
            [
                "Fixture Paper: Distribution Shift",
                "Abstract",
                "We study distribution shift in image classifiers.",
            ],
            [
                "1 Introduction",
                "Distribution shift is a common problem.",
                "We define distribution shift as a change in the data distribution.",
            ],
            [
                "2 Experiments",
                "Distribution shift reduces accuracy.",
            ],
        ],
        title="Fixture Paper: Distribution Shift",
    )

    blank_pdf = here / "blank.pdf"
    write_pdf(blank_pdf, [[]], title=None)

    encrypted_pdf = here / "encrypted.pdf"
    reader = PdfReader(str(text_pdf))
    writer = PdfWriter()
    writer.append_pages_from_reader(reader)
    writer.add_metadata({"/Title": "Encrypted Fixture"})
    writer.encrypt("secret")
    with encrypted_pdf.open("wb") as handle:
        writer.write(handle)

    (here / "corrupt.pdf").write_bytes(b"this is not a pdf file\n")
    print(f"wrote fixtures to {here}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
