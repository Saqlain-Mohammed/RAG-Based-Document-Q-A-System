"""
One-off migration: import pre-database uploads into a user account.

The old app kept documents in `documents.json` + `chroma_db/*.pkl` with no
concept of users or pages. The new schema needs both, and the old pickles have
no page provenance to recover, so the PDFs are re-processed from scratch rather
than translated. The original files in `uploads/` are the source of truth.

Usage:
    python scripts/migrate_legacy.py --email you@example.com

The target account must already exist (register through the UI first). Nothing
in the legacy directories is deleted — verify the result, then remove
`documents.json`, `uploads/`, and `chroma_db/` by hand if you want to.
"""

import argparse
import json
import shutil
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import db, vectorstore  # noqa: E402
from app.config import CHUNK_OVERLAP, CHUNK_SIZE, DOCUMENT_STORAGE_PATH  # noqa: E402
from app.pdf_parser import (  # noqa: E402
    chunk_pages,
    extract_document,
    file_sha256,
    normalized_text_hash,
)

LEGACY_REGISTRY = ROOT / "documents.json"
LEGACY_UPLOADS = ROOT / "uploads"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--email", required=True, help="Email of the account to import into")
    parser.add_argument(
        "--all-files",
        action="store_true",
        help="Import every PDF in uploads/, not just those listed in documents.json",
    )
    args = parser.parse_args()

    db.init_db()

    user = db.query_one("SELECT id, email FROM users WHERE email = ?", (args.email.lower(),))
    if user is None:
        print(f"No account found for {args.email}. Register through the app first.")
        return 1

    # Work out which legacy files to import and what to call them.
    names: dict[str, str] = {}
    if LEGACY_REGISTRY.exists():
        registry = json.loads(LEGACY_REGISTRY.read_text())
        for old_id, info in registry.items():
            names[old_id] = info.get("name", f"{old_id}.pdf")

    candidates: list[tuple[Path, str]] = []
    if LEGACY_UPLOADS.exists():
        for pdf in sorted(LEGACY_UPLOADS.glob("*.pdf")):
            old_id = pdf.stem
            if old_id in names:
                candidates.append((pdf, names[old_id]))
            elif args.all_files:
                candidates.append((pdf, pdf.name))

    if not candidates:
        print("Nothing to migrate.")
        return 0

    dest_dir = Path(DOCUMENT_STORAGE_PATH)
    dest_dir.mkdir(parents=True, exist_ok=True)

    imported = skipped = failed = 0
    for src, display_name in candidates:
        content_hash = file_sha256(src)
        already = db.query_one(
            "SELECT id FROM documents WHERE user_id = ? AND content_hash = ?",
            (user["id"], content_hash),
        )
        if already:
            print(f"  skip   {display_name} (already imported)")
            skipped += 1
            continue

        doc_id = str(uuid.uuid4())
        dest = dest_dir / f"{doc_id}.pdf"
        shutil.copy2(src, dest)

        db.execute(
            """INSERT INTO documents
               (id, user_id, name, original_name, path, size_bytes, status, content_hash)
               VALUES (?, ?, ?, ?, ?, ?, 'processing', ?)""",
            (doc_id, user["id"], display_name, display_name, str(dest),
             dest.stat().st_size, content_hash),
        )

        try:
            extraction = extract_document(dest)
            if extraction.is_empty:
                raise ValueError("No extractable text.")
            chunks = chunk_pages(extraction.pages, CHUNK_SIZE, CHUNK_OVERLAP)
            if not chunks:
                raise ValueError("No usable text content.")

            chunk_ids, chunk_texts, rows = [], [], []
            for c in chunks:
                cid = str(uuid.uuid4())
                chunk_ids.append(cid)
                chunk_texts.append(c.text)
                rows.append((cid, doc_id, c.page_number, c.chunk_index, c.text,
                             normalized_text_hash(c.text)))

            with db.tx() as conn:
                conn.executemany(
                    "INSERT INTO pages (doc_id, page_number, text, via) VALUES (?, ?, ?, ?)",
                    [(doc_id, p.page_number, p.text, p.via) for p in extraction.pages],
                )
                conn.executemany(
                    "INSERT INTO chunks (id, doc_id, page_number, chunk_index, text, text_hash) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    rows,
                )

            embeddings = vectorstore.index_chunks(doc_id, chunk_ids, chunk_texts)
            db.execute(
                """UPDATE documents SET status='ready', page_count=?, char_count=?,
                       chunk_count=?, extracted_via=?, text_hash=?, doc_vector=?,
                       updated_at=datetime('now')
                   WHERE id = ?""",
                (extraction.page_count, extraction.char_count, len(chunks),
                 extraction.extracted_via, normalized_text_hash(extraction.full_text),
                 vectorstore.vector_to_blob(vectorstore.mean_vector(embeddings)), doc_id),
            )
            print(f"  ok     {display_name}  ({extraction.page_count} pages, {len(chunks)} chunks)")
            imported += 1
        except Exception as e:
            db.execute(
                "UPDATE documents SET status='failed', error_message=? WHERE id = ?",
                (str(e), doc_id),
            )
            print(f"  FAILED {display_name}: {e}")
            failed += 1

    print(f"\nimported={imported} skipped={skipped} failed={failed}")
    print("Legacy files were left in place. Delete documents.json / uploads/ / chroma_db/ "
          "once you've confirmed the import.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
