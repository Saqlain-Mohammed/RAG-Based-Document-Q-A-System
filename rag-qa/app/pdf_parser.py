"""
Page-aware PDF text extraction.

Every downstream feature that promises "click a citation, jump to the page"
(F15), "find the deadline on page 4" (F16), or "compare page-by-page" (F10)
depends on text being tied to a page number. This module always returns text
grouped by page, never a single flattened blob.
"""

import hashlib
import io
import os
import shutil
from pathlib import Path

import fitz  # PyMuPDF
import pdfplumber
import pytesseract
from PIL import Image, ImageOps
from app import errors


def photo_pdf(source, dest: Path) -> None:
    """Keep the existing page viewer and evidence coordinates for photos."""
    try:
        with Image.open(source, formats=["JPEG", "PNG", "WEBP"]) as image:
            if image.width * image.height > 40_000_000:
                raise errors.processing_failed("Resize the photo to under 40 megapixels.")
            image.draft("RGB", (2000, 2000))
            image.thumbnail((2600, 2600))
            photo = ImageOps.exif_transpose(image).convert("RGBA")
            rgb = Image.new("RGB", photo.size, "white")
            rgb.paste(photo, mask=photo.getchannel("A"))
            # Bound the rendered page size even for high-resolution phone cameras.
            rgb.save(dest, "PDF", resolution=max(72, max(rgb.size) / 11), quality=93)
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        dest.unlink(missing_ok=True)
        raise errors.processing_failed("Cannot read this photo. Try a valid JPG, PNG or WebP.") from exc

_exe = shutil.which("tesseract") or r"C:\Program Files\Tesseract-OCR\tesseract.exe"
_tessdata = Path(os.getenv("TESSDATA_PREFIX", "./data"))


class PageText:
    __slots__ = ("page_number", "text", "via")

    def __init__(self, page_number: int, text: str, via: str):
        self.page_number = page_number
        self.text = text
        self.via = via  # 'text' | 'ocr'


class ExtractionResult:
    __slots__ = ("pages", "page_count", "char_count", "extracted_via")

    def __init__(self, pages: list[PageText]):
        self.pages = pages
        self.page_count = len(pages)
        self.char_count = sum(len(p.text) for p in pages)
        vias = {p.via for p in pages if p.text.strip()}
        if len(vias) == 0:
            self.extracted_via = "none"
        elif len(vias) == 1:
            self.extracted_via = next(iter(vias))
        else:
            self.extracted_via = "mixed"

    @property
    def full_text(self) -> str:
        return "\n\n".join(p.text for p in self.pages if p.text)

    @property
    def is_empty(self) -> bool:
        return self.char_count == 0


def _extract_pages_normal(pdf_path: str | Path) -> list[PageText]:
    with fitz.open(pdf_path) as doc:
        if doc.needs_pass:
            raise errors.processing_failed("Unlock the PDF before uploading it.")
        pages = [PageText(i, page.get_text("text", sort=True), "text")
                 for i, page in enumerate(doc, 1)]
    if all("\ufffd" not in page.text for page in pages):
        return pages
    pages = []
    with pdfplumber.open(pdf_path) as pdf:
        for i, page in enumerate(pdf.pages, start=1):
            text = page.extract_text() or ""
            pages.append(PageText(i, text, "text"))
    return pages


def _ocr_page(doc: "fitz.Document", index: int) -> str:
    page = doc[index]
    dpi = max(1, min(200, int(72 * 2400 / max(page.rect.width, page.rect.height))))
    if (_tessdata / "eng.traineddata").is_file():
        layer = page.get_textpage_ocr(full=True, dpi=dpi, tessdata=str(_tessdata.resolve()))
        return page.get_text(textpage=layer)
    if not Path(_exe).is_file():
        raise errors.ocr_unavailable()
    pytesseract.pytesseract.tesseract_cmd = _exe
    pix = page.get_pixmap(dpi=dpi)
    img = Image.open(io.BytesIO(pix.tobytes("png")))
    return pytesseract.image_to_string(img, timeout=45)


def extract_document(pdf_path: str | Path, progress=None) -> ExtractionResult:
    """Extract text per page. Pages with no extractable text (scanned pages,
    or pages with only images) fall back to OCR individually — a document with
    a mix of text and scanned pages is handled correctly rather than OCRing
    everything or nothing (edge case: 'PDF with mixed text and images')."""
    pages = _extract_pages_normal(pdf_path)

    needs_ocr = [i for i, p in enumerate(pages) if not p.text.strip()]
    if needs_ocr:
        doc = fitz.open(pdf_path)
        try:
            for number, idx in enumerate(needs_ocr, 1):
                if progress:
                    progress(f"Reading scan {number} of {len(needs_ocr)}")
                if idx >= doc.page_count:
                    continue
                ocr_text = _ocr_page(doc, idx)
                if ocr_text.strip():
                    pages[idx] = PageText(pages[idx].page_number, ocr_text, "ocr")
        finally:
            doc.close()

    return ExtractionResult(pages)


def file_sha256(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(65536), b""):
            h.update(block)
    return h.hexdigest()


def normalized_text_hash(text: str) -> str:
    """Hash of whitespace-collapsed, lowercased text — used for near-duplicate
    detection (F14) so re-saved / re-exported copies of the same PDF still
    match even though their raw bytes differ."""
    normalized = " ".join(text.lower().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


class Chunk:
    __slots__ = ("text", "page_number", "chunk_index")

    def __init__(self, text: str, page_number: int, chunk_index: int):
        self.text = text
        self.page_number = page_number
        self.chunk_index = chunk_index


def _split_one_page(text: str, chunk_size: int, overlap: int) -> list[str]:
    """Split a single page's text into overlapping pieces, preferring sentence
    or line boundaries."""
    n = len(text)
    if n <= chunk_size:
        stripped = text.strip()
        return [stripped] if stripped else []

    pieces: list[str] = []
    start = 0
    while start < n:
        end = min(start + chunk_size, n)
        piece = text[start:end]
        if end < n:
            window = max(len(piece) - 200, 0)
            break_at = max(piece.rfind(". ", window), piece.rfind("\n", window))
            if break_at != -1:
                piece = piece[: break_at + 1]
        stripped = piece.strip()
        if stripped:
            pieces.append(stripped)
        if end >= n:
            break
        next_start = start + len(piece) - overlap
        start = next_start if next_start > start else end
    return pieces


def chunk_pages(pages: list[PageText], chunk_size: int, overlap: int) -> list[Chunk]:
    """Chunk each page independently so that a chunk never spans a page break.

    This is deliberate: a citation must resolve to exactly one page for
    "click the citation, jump to the page" (F15) to be exact rather than
    approximate. The cost is that a sentence straddling a page boundary gets
    split — acceptable, since retrieval returns several neighbouring chunks and
    the model sees them together.
    """
    chunks: list[Chunk] = []
    index = 0
    for page in pages:
        if not page.text.strip():
            continue
        for piece in _split_one_page(page.text, chunk_size, overlap):
            chunks.append(Chunk(piece, page.page_number, index))
            index += 1
    return chunks


# ── Backward-compatible thin wrappers (used by scripts / tests that only need
#    flat text, e.g. the classifier which just wants a representative sample) ──

def extract_text(pdf_path: str | Path) -> str:
    return extract_document(pdf_path).full_text
