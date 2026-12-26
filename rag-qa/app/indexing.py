"""One bounded CPU worker. SQLite holds the durable queue across restarts."""
import logging
from threading import Event
from concurrent.futures import ThreadPoolExecutor

from app import db, dedupe, vectorstore

logger = logging.getLogger("rag.index")
_stopping = Event()


def start():
    global _worker
    _stopping.clear()
    _worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="embedding")
    db.execute("UPDATE documents SET status='failed',error_message='Upload interrupted. Retry processing.' WHERE status='processing'")
    db.execute("""UPDATE documents SET status='failed', error_message='No indexed text. Retry or upload the original again.'
                  WHERE status='ready' AND NOT EXISTS (SELECT 1 FROM chunks WHERE doc_id=documents.id)""")
    for row in db.query("SELECT id,index_state FROM documents WHERE status='ready'"):
        if row["index_state"] == "queued" or not vectorstore.has_index(row["id"]):
            enqueue(row["id"])


def stop():
    _stopping.set()
    _worker.shutdown(wait=True, cancel_futures=True)


def enqueue(doc_id):
    db.execute("UPDATE documents SET index_state='queued',indexed_count=0 WHERE id=?", (doc_id,))
    _worker.submit(_build, doc_id)


def _build(doc_id):
    def progress(count):
        if _stopping.is_set():
            raise InterruptedError("Resume indexing on next startup")
        with db.tx() as conn:
            if not conn.execute("UPDATE documents SET indexed_count=? WHERE id=?", (count, doc_id)).rowcount:
                raise InterruptedError("Document removed")

    try:
        doc = db.query_one("SELECT * FROM documents WHERE id=?", (doc_id,))
        if not doc:
            return
        rows = db.query("SELECT id,text FROM chunks WHERE doc_id=? ORDER BY chunk_index", (doc_id,))
        if not rows:
            db.execute("UPDATE documents SET index_state='failed' WHERE id=?", (doc_id,))
            return
        prior = db.query_one(
            """SELECT id FROM documents WHERE user_id=? AND id!=? AND text_hash=?
               AND status='ready' AND index_state='complete' LIMIT 1""",
            (doc["user_id"], doc_id, doc["text_hash"]))
        vectors = vectorstore.index_chunks(
            doc_id, [r["id"] for r in rows], [r["text"] for r in rows],
            progress, prior["id"] if prior else None)
        mean = vectorstore.mean_vector(vectors)
        with db.tx() as conn:
            saved = conn.execute(
                """UPDATE documents SET doc_vector=?,index_state='complete',indexed_count=chunk_count
                   WHERE id=?""", (vectorstore.vector_to_blob(mean), doc_id)).rowcount
        if not saved:
            vectorstore.delete_document(doc_id)
            return
    except InterruptedError:
        return
    except Exception:
        logger.exception("Semantic indexing failed for %s", doc_id)
        db.execute("UPDATE documents SET index_state='failed' WHERE id=?", (doc_id,))
        return
    try:
        if not db.query_one("SELECT 1 FROM duplicate_flags WHERE new_doc_id=?", (doc_id,)):
            dedupe.check(doc["user_id"], doc_id, file_hash=doc["content_hash"],
                         text_hash=doc["text_hash"], doc_vector=mean)
    except Exception:
        logger.exception("Duplicate check failed for %s", doc_id)
