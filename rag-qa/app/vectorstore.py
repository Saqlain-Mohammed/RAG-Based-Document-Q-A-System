"""
Local vector store — no C++ / Rust, no external network call.

Embeddings run through fastembed (ONNX runtime, fully local), which is what
makes it safe to keep this module active even under Privacy Mode (F18): no
document content or vector ever leaves the machine at this stage. The only
network call in the whole pipeline is the LLM completion in llm.py, which is
the thing Privacy Mode actually gates.

Storage: one pickle file per document under CHROMA_PATH containing
{chunk_ids, embeddings}. The chunk text/page metadata itself lives in the
`chunks` SQL table (app/db.py) — this store only needs to answer "given a
query vector, which chunk_ids are most relevant."
"""

import pickle
import tempfile
from threading import Lock
from pathlib import Path

import numpy as np
from fastembed import TextEmbedding

from app.config import VECTOR_STORAGE_PATH

STORE_DIR = Path(VECTOR_STORAGE_PATH)
STORE_DIR.mkdir(parents=True, exist_ok=True)

EMBED_MODEL = "BAAI/bge-small-en-v1.5"

_embedder: TextEmbedding | None = None
_load_lock = Lock()


def warm_cached_model():
    """Overlap local ONNX startup with sign-in without triggering downloads."""
    global _embedder
    with _load_lock:
        if _embedder is None:
            try:
                _embedder = TextEmbedding(model_name=EMBED_MODEL, local_files_only=True, threads=4)
            except Exception:
                # A missing cache is handled on demand by _get_embedder.
                return


def _get_embedder() -> TextEmbedding:
    global _embedder
    with _load_lock:
        if _embedder is None:
            try:
                _embedder = TextEmbedding(model_name=EMBED_MODEL, local_files_only=True, threads=4)
            except ValueError:
                _embedder = TextEmbedding(model_name=EMBED_MODEL, threads=4)
    return _embedder


def embed(texts: list[str]) -> np.ndarray:
    if not texts:
        return np.zeros((0, 384), dtype=np.float32)
    embedder = _get_embedder()
    vecs = list(embedder.embed(texts))
    arr = np.array(vecs, dtype=np.float32)
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    return arr / np.clip(norms, 1e-10, None)


def _store_path(doc_id: str) -> Path:
    return STORE_DIR / f"{doc_id}.pkl"


# ── Public API ────────────────────────────────────────────────────────────────

def index_chunks(doc_id: str, chunk_ids: list[str], texts: list[str], progress=None,
                 reuse_id: str | None = None) -> np.ndarray:
    """Embed and persist chunk vectors for a document. Returns the normalized
    embedding matrix (also used by callers to compute a mean-pooled document
    vector for semantic duplicate detection)."""
    cache = {}
    if reuse_id:
        from app import db
        try:
            with _store_path(reuse_id).open("rb") as f:
                previous = pickle.load(f)
            lookup = dict(zip(previous["chunk_ids"], previous["embeddings"]))
            for row in db.query("SELECT id,text FROM chunks WHERE doc_id=?", (reuse_id,)):
                if row["id"] in lookup:
                    cache[row["text"]] = lookup[row["id"]]
        except (OSError, EOFError, KeyError, pickle.UnpicklingError):
            cache.clear()
    # Group similar lengths to reduce padding, then restore page order by text.
    missing = sorted(set(texts).difference(cache), key=len)
    for start in range(0, len(missing), 4):
        batch = missing[start:start+4]
        cache.update(zip(batch, embed(batch)))
        if progress:
            progress(sum(text in cache for text in texts))
    embeddings = np.stack([cache[text] for text in texts])
    with tempfile.NamedTemporaryFile(dir=STORE_DIR, delete=False) as f:
        tmp = Path(f.name)
        try:
            pickle.dump({"chunk_ids": chunk_ids, "embeddings": embeddings}, f)
        except Exception:
            f.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        tmp.replace(_store_path(doc_id))
    finally:
        tmp.unlink(missing_ok=True)
    return embeddings


def has_index(doc_id: str) -> bool:
    return _store_path(doc_id).is_file()


def retrieve(doc_id: str, query_vec: np.ndarray, top_k: int) -> list[tuple[str, float]]:
    """Return [(chunk_id, score), ...] sorted by descending cosine similarity."""
    path = _store_path(doc_id)
    if not path.exists():
        return []

    with open(path, "rb") as f:
        data = pickle.load(f)

    chunk_ids: list[str] = data["chunk_ids"]
    embeddings: np.ndarray = data["embeddings"]
    if len(chunk_ids) == 0:
        return []

    scores = (embeddings @ query_vec.T).reshape(-1)
    top_idx = np.argsort(scores)[::-1][: min(top_k, len(chunk_ids))]
    return [(chunk_ids[i], float(scores[i])) for i in top_idx]


def mean_vector(embeddings: np.ndarray) -> np.ndarray:
    """Mean-pooled, re-normalized document vector — a cheap whole-document
    fingerprint used for semantic duplicate detection (F14)."""
    if embeddings.shape[0] == 0:
        return np.zeros((384,), dtype=np.float32)
    v = embeddings.mean(axis=0)
    norm = np.linalg.norm(v)
    return v / norm if norm > 1e-10 else v


def delete_document(doc_id: str) -> None:
    _store_path(doc_id).unlink(missing_ok=True)


def vector_to_blob(v: np.ndarray) -> bytes:
    return v.astype(np.float32).tobytes()


def blob_to_vector(b: bytes) -> np.ndarray:
    return np.frombuffer(b, dtype=np.float32)


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    if a.size == 0 or b.size == 0:
        return 0.0
    denom = (np.linalg.norm(a) * np.linalg.norm(b))
    if denom < 1e-10:
        return 0.0
    return float(np.dot(a, b) / denom)
