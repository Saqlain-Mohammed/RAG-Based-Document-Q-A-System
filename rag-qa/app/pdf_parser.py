from pathlib import Path

import pdfplumber
import fitz  # PyMuPDF
import pytesseract
from PIL import Image
import io

pytesseract.pytesseract.tesseract_cmd = r"C:\Program Files\Tesseract-OCR\tesseract.exe"


def _extract_text_normal(pdf_path: str | Path) -> str:
    text_parts = []
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text()
            if page_text:
                text_parts.append(page_text)
    return "\n\n".join(text_parts)


def _extract_text_ocr(pdf_path: str | Path) -> str:
    """Render each page to an image and run Tesseract OCR on it."""
    text_parts = []
    doc = fitz.open(pdf_path)
    for page in doc:
        pix = page.get_pixmap(dpi=200)
        img = Image.open(io.BytesIO(pix.tobytes("png")))
        page_text = pytesseract.image_to_string(img)
        if page_text.strip():
            text_parts.append(page_text)
    doc.close()
    return "\n\n".join(text_parts)


def extract_text(pdf_path: str | Path) -> str:
    text = _extract_text_normal(pdf_path)
    if text.strip():
        return text
    # Fall back to OCR for scanned/image-based PDFs
    return _extract_text_ocr(pdf_path)


def chunk_text(text: str, chunk_size: int, overlap: int) -> list[str]:
    """Split text into overlapping chunks by character count."""
    chunks = []
    start = 0
    n = len(text)
    while start < n:
        end = min(start + chunk_size, n)
        chunk = text[start:end]
        if end < n:
            break_at = max(
                chunk.rfind(". ", len(chunk) - 200),
                chunk.rfind("\n", len(chunk) - 200),
            )
            if break_at != -1:
                chunk = chunk[: break_at + 1]
        chunks.append(chunk.strip())
        if end >= n:
            break
        next_start = start + len(chunk) - overlap
        start = next_start if next_start > start else end
    return [c for c in chunks if c]
