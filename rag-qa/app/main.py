import json
import uuid
import shutil
from pathlib import Path
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.config import CHUNK_SIZE, CHUNK_OVERLAP
from app.pdf_parser import extract_text, chunk_text
from app.vectorstore import index_chunks, delete_document, list_documents
from app.rag import answer

UPLOAD_DIR = Path("uploads")
UPLOAD_DIR.mkdir(exist_ok=True)

REGISTRY_PATH = Path("documents.json")

app = FastAPI(title="RAG Document Q&A")

# ── document registry, persisted to disk so upload history survives restarts ──
def _load_registry() -> dict[str, dict]:
    if REGISTRY_PATH.exists():
        return json.loads(REGISTRY_PATH.read_text())
    return {}


def _save_registry() -> None:
    REGISTRY_PATH.write_text(json.dumps(_docs, indent=2))


_docs: dict[str, dict] = _load_registry()  # doc_id -> {name, path, chunk_count}


class QuestionRequest(BaseModel):
    doc_id: str
    question: str


@app.post("/documents/upload")
async def upload_document(file: UploadFile = File(...)):
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Only PDF files are supported.")

    doc_id = str(uuid.uuid4())
    dest = UPLOAD_DIR / f"{doc_id}.pdf"

    with dest.open("wb") as f:
        shutil.copyfileobj(file.file, f)

    try:
        text = extract_text(dest)
        if not text.strip():
            raise HTTPException(422, "Could not extract text from this PDF (may be scanned).")

        chunks = chunk_text(text, CHUNK_SIZE, CHUNK_OVERLAP)
        n = index_chunks(doc_id, chunks)
    except HTTPException:
        dest.unlink(missing_ok=True)
        raise
    except Exception as e:
        dest.unlink(missing_ok=True)
        raise HTTPException(500, f"Processing failed: {e}")

    _docs[doc_id] = {"name": file.filename, "path": str(dest), "chunk_count": n}
    _save_registry()
    return {"doc_id": doc_id, "name": file.filename, "chunks": n}


@app.get("/documents")
def get_documents():
    return [{"doc_id": k, **v} for k, v in _docs.items()]


@app.get("/documents/{doc_id}/file")
def get_document_file(doc_id: str):
    if doc_id not in _docs:
        raise HTTPException(404, "Document not found.")
    return FileResponse(_docs[doc_id]["path"], media_type="application/pdf")


@app.delete("/documents/{doc_id}")
def remove_document(doc_id: str):
    if doc_id not in _docs:
        raise HTTPException(404, "Document not found.")
    info = _docs.pop(doc_id)
    delete_document(doc_id)
    Path(info["path"]).unlink(missing_ok=True)
    _save_registry()
    return {"deleted": doc_id}


@app.post("/ask")
def ask_question(req: QuestionRequest):
    if req.doc_id not in _docs:
        raise HTTPException(404, "Document not found.")
    if not req.question.strip():
        raise HTTPException(400, "Question cannot be empty.")
    result = answer(req.doc_id, req.question)
    return result


# Serve the frontend
app.mount("/static", StaticFiles(directory="static"), name="static")

@app.get("/")
def root():
    return FileResponse("static/index.html")
