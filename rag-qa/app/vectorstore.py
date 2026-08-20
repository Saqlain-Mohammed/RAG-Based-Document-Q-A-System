"""
Lightweight vector store — no C++ / Rust required.
Embeddings are stored as numpy arrays in .npz files.
Retrieval uses cosine similarity via numpy.
"""

import pickle
from pathlib import Path

import numpy as np
from fastembed import TextEmbedding

from app.config import CHROMA_PATH  # reuse the storage path setting

STORE_DIR = Path(CHROMA_PATH)
STORE_DIR.mkdir(parents=True, exist_ok=True)

EMBED_MODEL = "BAAI/bge-small-en-v1.5"

_embedder: TextEmbedding | None = None


def _get_embedder() -> TextEmbedding:
    global _embedder
    if _embedder is None:
        _embedder = TextEmbedding(model_name=EMBED_MODEL)
    return _embedder


def _embed(texts: list[str]) -> np.ndarray:
    embedder = _get_embedder()
    vecs = list(embedder.embed(texts))
    return np.array(vecs, dtype=np.float32)


def _store_path(doc_id: str) -> Path:
    return STORE_DIR / f"{doc_id}.pkl"


# ── Public API ────────────────────────────────────────────────────────────────

def index_chunks(doc_id: str, chunks: list[str]) -> int:
    embeddings = _embed(chunks)
    # Normalize for cosine similarity
    norms = np.linalg.norm(embeddings, axis=1, keepdims=True)
    embeddings = embeddings / np.clip(norms, 1e-10, None)

    data = {"chunks": chunks, "embeddings": embeddings}
    with open(_store_path(doc_id), "wb") as f:
        pickle.dump(data, f)
    return len(chunks)


def retrieve(doc_id: str, query: str, top_k: int) -> list[str]:
    path = _store_path(doc_id)
    if not path.exists():
        return []

    with open(path, "rb") as f:
        data = pickle.load(f)

    chunks: list[str] = data["chunks"]
    embeddings: np.ndarray = data["embeddings"]   # (N, D) normalized

    q_vec = _embed([query])
    q_norm = np.linalg.norm(q_vec, axis=1, keepdims=True)
    q_vec = q_vec / np.clip(q_norm, 1e-10, None)

    scores = embeddings @ q_vec.T   # (N, 1)
    scores = scores[:, 0]

    top_idx = np.argsort(scores)[::-1][: min(top_k, len(chunks))]
    return [chunks[i] for i in top_idx]


def delete_document(doc_id: str) -> None:
    _store_path(doc_id).unlink(missing_ok=True)


def list_documents() -> list[str]:
    return [p.stem for p in STORE_DIR.glob("*.pkl")]
