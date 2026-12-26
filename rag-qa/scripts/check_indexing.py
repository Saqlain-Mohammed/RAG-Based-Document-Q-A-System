"""Exercise fast upload, retrieval during indexing, and completed vector search."""
import gc
import os
import tempfile
import time
from threading import Event
from unittest.mock import patch

import fitz
from fastapi.testclient import TestClient


def main():
    with tempfile.TemporaryDirectory() as root:
        os.environ.update(DATA_DIR=root, DB_PATH=root + "/test.db",
                          VECTOR_STORAGE_PATH=root + "/vectors",
                          DOCUMENT_STORAGE_PATH=root + "/files",
                          HF_HUB_OFFLINE="1", OPENROUTER_API_KEY="")
        from app.main import app
        from app import db, rag, vectorstore
        gate = Event()
        original = vectorstore.index_chunks

        def delayed(*args, **kwargs):
            assert gate.wait(15)
            return original(*args, **kwargs)

        with TestClient(app) as client, patch("app.main._enrich_document"), patch.object(
                vectorstore, "index_chunks", delayed):
            client.post("/auth/register", json=dict(email="check@example.test", password="TempPass-12345")).raise_for_status()
            with fitz.open() as pdf:
                for i in range(1, 50):
                    page = pdf.new_page()
                    text = "The Neptune fellowship deadline is 12 July." if i == 39 else f"Department {i} budgets."
                    page.insert_textbox((36, 40, 550, 800), text + " The team meets to discuss accounting and prepare the annual budget." * 10)
                data = pdf.tobytes()
            start = time.perf_counter()
            def upload():
                response = client.post("/documents/upload", files={"file": ("guide.pdf", data)})
                response.raise_for_status()
                return response.json()
            doc = upload()
            print("Upload seconds", round(time.perf_counter()-start, 3), flush=True)
            assert doc["chunk_count"] == 49 and doc["index_state"] == "queued"
            doc_id = doc["doc_id"]
            def check(kind):
                matches = rag.retrieve_for_documents([doc_id], "What is the Neptune fellowship deadline?")
                assert matches[0]["page_number"] == 39 and matches[0]["retrieval"] == kind
                assert not rag.has_weak_evidence(matches)
                print(kind, "retrieved page 39", flush=True)
            check("keyword")
            assert not rag.retrieve_for_documents([doc_id], "What is the temperature in Antarctica?")
            gate.set()
            def wait_for_index(key):
                deadline = time.monotonic() + 180
                while time.monotonic() < deadline:
                    state = client.get("/documents/"+key).json()
                    if state["index_state"] != "queued":
                        assert state["index_state"] == "complete"
                        return
                    time.sleep(.25)
                raise TimeoutError("Indexing did not complete")
            wait_for_index(doc_id)
            print("Fully indexed seconds", round(time.perf_counter()-start, 3), flush=True)
            check("hybrid")
            with patch.object(vectorstore, "embed", side_effect=AssertionError("Re-embedded duplicate")):
                copy = upload()
                assert copy["duplicate_of"]["doc_id"] == doc_id
                wait_for_index(copy["doc_id"])
            print("Duplicate reuse passed")
        db.get_conn().close()
        gc.collect()


if __name__ == "__main__":
    main()
