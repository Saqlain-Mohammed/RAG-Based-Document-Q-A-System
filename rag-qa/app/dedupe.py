"""
Semantic duplicate detection (F14).

Three layers, cheapest first (spec §F14):
  1. exact      — SHA-256 of the raw file bytes
  2. near       — SHA-256 of whitespace-normalized, lowercased text
  3. semantic   — cosine similarity of the mean-pooled document vector

Thresholds (spec §F14):
  1.0            exact content duplicate
  >= 0.97        likely the same document/version
  0.90 – 0.969   possible related version — offer comparison, never block
  < 0.90         distinct

Two rules are absolute:
  - a duplicate is never silently discarded; the upload always completes and the
    user decides what to do about it
  - documents belonging to different accounts are never compared, so one user
    can never learn that another holds the same file
"""

from __future__ import annotations

import uuid

import numpy as np

from app import db, vectorstore
from app.config import DUPLICATE_SEMANTIC_THRESHOLD, DUPLICATE_TEXT_THRESHOLD

EXACT = "exact"
NEAR = "near"
SEMANTIC = "semantic"


def _record(user_id: str, new_doc_id: str, existing_doc_id: str,
            level: str, similarity: float) -> None:
    db.execute(
        """INSERT INTO duplicate_flags (id, user_id, new_doc_id, existing_doc_id,
                                        level, similarity, resolution)
           VALUES (?, ?, ?, ?, ?, ?, 'pending')""",
        (str(uuid.uuid4()), user_id, new_doc_id, existing_doc_id, level, similarity),
    )


def find_exact(user_id: str, file_hash: str, exclude_doc_id: str = "") -> dict | None:
    """Layer 1. Runs before any processing so an identical re-upload is caught
    before re-embedding (spec acceptance criterion)."""
    row = db.query_one(
        """SELECT id, name FROM documents
           WHERE user_id = ? AND content_hash = ? AND id != ? AND status = 'ready'
           ORDER BY created_at LIMIT 1""",
        (user_id, file_hash, exclude_doc_id),
    )
    if row is None:
        return None
    return {"doc_id": row["id"], "name": row["name"], "level": EXACT, "similarity": 1.0}


def find_near(user_id: str, text_hash: str, exclude_doc_id: str) -> dict | None:
    """Layer 2. Catches the same document re-exported or re-saved, where the
    bytes differ but the extracted text is identical."""
    row = db.query_one(
        """SELECT id, name FROM documents
           WHERE user_id = ? AND text_hash = ? AND id != ? AND status = 'ready'
           ORDER BY created_at LIMIT 1""",
        (user_id, text_hash, exclude_doc_id),
    )
    if row is None:
        return None
    return {"doc_id": row["id"], "name": row["name"], "level": NEAR,
            "similarity": DUPLICATE_TEXT_THRESHOLD}


def find_semantic(user_id: str, doc_vector: np.ndarray, exclude_doc_id: str) -> dict | None:
    """Layer 3. Catches edited versions of the same document — an updated policy,
    a revised draft — which share meaning but neither bytes nor exact text."""
    if doc_vector is None or doc_vector.size == 0:
        return None

    rows = db.query(
        """SELECT id, name, doc_vector FROM documents
           WHERE user_id = ? AND id != ? AND status = 'ready' AND doc_vector IS NOT NULL""",
        (user_id, exclude_doc_id),
    )

    best, best_score = None, 0.0
    for r in rows:
        try:
            other = vectorstore.blob_to_vector(r["doc_vector"])
        except Exception:
            continue
        score = vectorstore.cosine(doc_vector, other)
        if score > best_score:
            best, best_score = r, score

    if best is None or best_score < DUPLICATE_SEMANTIC_THRESHOLD:
        return None
    return {"doc_id": best["id"], "name": best["name"], "level": SEMANTIC,
            "similarity": round(best_score, 4)}


def check(user_id: str, doc_id: str, *, file_hash: str, text_hash: str,
          doc_vector: np.ndarray | None) -> dict | None:
    """Run all layers and return the strongest match, or None.

    The result carries an `action` describing what the UI should offer, which
    differs by layer: an exact duplicate is worth offering to open instead,
    while a merely similar document is worth offering to compare.
    """
    hit = find_exact(user_id, file_hash, doc_id)
    if hit is None:
        hit = find_near(user_id, text_hash, doc_id)
    if hit is None and doc_vector is not None:
        hit = find_semantic(user_id, doc_vector, doc_id)
    if hit is None:
        return None

    _record(user_id, doc_id, hit["doc_id"], hit["level"], hit["similarity"])

    if hit["level"] == EXACT:
        hit["message"] = "This document is already in your library."
        hit["actions"] = ["open_existing", "keep_both"]
    elif hit["level"] == NEAR:
        hit["message"] = ("This document's text is identical to one you already "
                          "uploaded, though the file differs.")
        hit["actions"] = ["open_existing", "compare", "keep_both"]
    else:
        pct = round(hit["similarity"] * 100)
        hit["message"] = (f"This looks like another version of a document you already "
                          f"have ({pct}% similar).")
        hit["actions"] = ["compare", "keep_both"]
    return hit


def resolve(user_id: str, new_doc_id: str, resolution: str) -> None:
    """Record what the user chose. Purely informational — nothing is deleted on
    the strength of a duplicate flag."""
    db.execute(
        """UPDATE duplicate_flags SET resolution = ?
           WHERE user_id = ? AND new_doc_id = ? AND resolution = 'pending'""",
        (resolution, user_id, new_doc_id),
    )


def pending_for(user_id: str, doc_id: str) -> dict | None:
    row = db.query_one(
        """SELECT f.*, d.name AS existing_name FROM duplicate_flags f
           LEFT JOIN documents d ON d.id = f.existing_doc_id
           WHERE f.user_id = ? AND f.new_doc_id = ? AND f.resolution = 'pending'
           ORDER BY f.created_at DESC LIMIT 1""",
        (user_id, doc_id),
    )
    if row is None:
        return None
    return {
        "doc_id": row["existing_doc_id"],
        "name": row["existing_name"] or "(deleted document)",
        "level": row["level"],
        "similarity": row["similarity"],
    }
