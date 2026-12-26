import logging
from threading import Thread
import secrets
import shutil
import uuid
from pathlib import Path
from urllib.parse import urlencode

logger = logging.getLogger("rag")

from fastapi import (
    BackgroundTasks, Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, Response,
)
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from pydantic import BaseModel

from app import analysis, dedupe, schemas, study, indexing
from app import conversations as convs
from app import db, errors, intent as intent_mod, oauth_google, providers, rewrite, streaming, vectorstore
from app.auth import AuthUser, find_or_create_google_user, get_current_user, login_user, register_user
from app.config import (
    CHUNK_OVERLAP,
    CHUNK_SIZE,
    DOCUMENT_STORAGE_PATH,
    GOOGLE_LOGIN_ERROR_REDIRECT,
    GOOGLE_OAUTH_ENABLED,
    GOOGLE_POST_LOGIN_REDIRECT,
    LLM_PROVIDER,
    MAX_SELECTED_DOCUMENTS,
    SESSION_COOKIE_NAME,
    SESSION_TTL_HOURS,
)
# Imported under a distinct name: a route handler called `extract_document`
# would otherwise silently shadow this and be called in its place.
from app.pdf_parser import chunk_pages, file_sha256, normalized_text_hash, photo_pdf
from app.pdf_parser import extract_document as parse_pdf
from app.rag import answer as rag_answer

UPLOAD_PATH = Path(DOCUMENT_STORAGE_PATH)
UPLOAD_PATH.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="RAG Document Intelligence")


@app.on_event("startup")
def _startup() -> None:
    db.init_db()
    indexing.start()
    Thread(target=vectorstore.warm_cached_model, daemon=True).start()


@app.on_event("shutdown")
def shutdown_indexer():
    indexing.stop()


@app.exception_handler(HTTPException)
def _http_exception_handler(request: Request, exc: HTTPException):
    """Normalise every error into {code, message} so the frontend can branch on
    a stable code (spec §7.3) instead of parsing prose."""
    detail = exc.detail
    if isinstance(detail, dict) and "code" in detail:
        return JSONResponse(status_code=exc.status_code, content={"error": detail})
    generic = {401: "AUTH_REQUIRED", 403: "FORBIDDEN", 404: "DOCUMENT_NOT_FOUND",
               429: "RATE_LIMITED"}.get(exc.status_code, "REQUEST_FAILED")
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": generic, "message": str(detail)}},
    )


# ── Health & privacy (spec §5.3, F18) ────────────────────────────────────────

@app.get("/health/providers")
def health_providers(user: AuthUser = Depends(get_current_user)):
    """Reports whether each provider is usable, so offline setup problems are
    diagnosable from the UI instead of from server logs."""
    return {
        "configured_mode": LLM_PROVIDER,
        "ollama": providers.ollama_health(),
        "openrouter": (providers.openrouter_health()
                       if providers.OPENROUTER in providers.resolve_provider_order(user.privacy_mode)
                       else {"reachable": False, "model": providers.OPENROUTER_MODEL,
                             "reason": "Disabled by settings"}),
    }


@app.get("/privacy/status")
def privacy_status(user: AuthUser = Depends(get_current_user)):
    order = providers.resolve_provider_order(user.privacy_mode)
    return {
        "privacy_mode": user.privacy_mode,
        "provider": order[0] if order else None,
        "external_network_features_disabled": user.privacy_mode,
    }


# ── Auth (F04) ───────────────────────────────────────────────────────────────

class RegisterRequest(BaseModel):
    email: str
    password: str
    display_name: str = ""


class LoginRequest(BaseModel):
    email: str
    password: str


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE_NAME, token,
        max_age=SESSION_TTL_HOURS * 3600, httponly=True, samesite="lax",
    )


@app.post("/auth/register")
def auth_register(req: RegisterRequest, response: Response):
    user, token = register_user(req.email, req.password, req.display_name)
    _set_session_cookie(response, token)
    return {"id": user.id, "email": user.email, "display_name": user.display_name}


@app.post("/auth/login")
def auth_login(req: LoginRequest, response: Response):
    user, token = login_user(req.email, req.password)
    _set_session_cookie(response, token)
    return {"id": user.id, "email": user.email, "display_name": user.display_name}


@app.post("/auth/logout")
def auth_logout(response: Response):
    response.delete_cookie(SESSION_COOKIE_NAME)
    return {"ok": True}


@app.get("/auth/google/status")
def google_status():
    """Lets the login page decide whether to show the button at all — a
    button that redirects to a 400 is worse than no button."""
    return {"enabled": GOOGLE_OAUTH_ENABLED}


def _login_error_redirect(message: str) -> RedirectResponse:
    query = urlencode({"error": message})
    return RedirectResponse(f"{GOOGLE_LOGIN_ERROR_REDIRECT}?{query}")


@app.get("/auth/google/login")
def google_login():
    if not GOOGLE_OAUTH_ENABLED:
        return _login_error_redirect(
            "Google Sign-In isn't configured on this server yet."
        )
    state = secrets.token_urlsafe(24)
    response = RedirectResponse(oauth_google.build_auth_url(state))
    # Round-trips through the user's own browser rather than server-side
    # storage — Google's redirect back is a top-level GET, which `samesite=lax`
    # still allows the cookie on, so this is enough to prove the callback
    # belongs to the request that started it (CSRF protection).
    response.set_cookie(
        "oauth_state", state, max_age=600, httponly=True, samesite="lax",
    )
    return response


@app.get("/auth/google/callback")
def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
):
    if not GOOGLE_OAUTH_ENABLED:
        return _login_error_redirect("Google Sign-In isn't configured on this server.")
    if error:
        return _login_error_redirect("Google sign-in was cancelled.")

    expected_state = request.cookies.get("oauth_state")
    if not code or not state or not expected_state or not secrets.compare_digest(state, expected_state):
        return _login_error_redirect("This sign-in link expired or is invalid. Please try again.")

    try:
        tokens = oauth_google.exchange_code(code)
        userinfo = oauth_google.fetch_userinfo(tokens["access_token"])
    except Exception:
        logger.exception("Google OAuth exchange failed")
        return _login_error_redirect("Could not complete Google sign-in. Please try again.")

    if not userinfo.get("email_verified", True):
        return _login_error_redirect("Your Google account's email address isn't verified.")

    user, token = find_or_create_google_user(
        google_sub=userinfo["sub"], email=userinfo["email"], display_name=userinfo.get("name", ""),
    )
    redirect = RedirectResponse(GOOGLE_POST_LOGIN_REDIRECT)
    redirect.delete_cookie("oauth_state")
    _set_session_cookie(redirect, token)
    return redirect


@app.get("/auth/me")
def auth_me(user: AuthUser = Depends(get_current_user)):
    return {
        "id": user.id, "email": user.email, "display_name": user.display_name,
        "privacy_mode": user.privacy_mode,
    }


class PrivacyModeRequest(BaseModel):
    enabled: bool


@app.put("/auth/me/privacy-mode")
def set_privacy_mode(req: PrivacyModeRequest, user: AuthUser = Depends(get_current_user)):
    db.execute("UPDATE users SET privacy_mode = ? WHERE id = ?", (1 if req.enabled else 0, user.id))
    order = providers.resolve_provider_order(req.enabled)
    return {"privacy_mode": req.enabled, "provider": order[0] if order else None}


# ── Documents ────────────────────────────────────────────────────────────────

def _doc_to_dict(row) -> dict:
    return {
        "doc_id": row["id"],
        "name": row["name"],
        "original_name": row["original_name"],
        "size_bytes": row["size_bytes"],
        "page_count": row["page_count"],
        "chunk_count": row["chunk_count"],
        "index_state": row["index_state"],
        "indexed_count": row["indexed_count"],
        "similar_to": row["similar_to"] if "similar_to" in row.keys() else None,
        "extracted_via": row["extracted_via"],
        "status": row["status"],
        "error_message": row["error_message"],
        "doc_type": row["doc_type"],
        "doc_type_confidence": row["doc_type_confidence"],
        "doc_type_source": row["doc_type_source"],
        "created_at": row["created_at"],
    }


def _owned_document(doc_id: str, user: AuthUser):
    row = db.query_one("SELECT * FROM documents WHERE id = ?", (doc_id,))
    # 'exists but not yours' is reported identically to 'does not exist' so
    # document ids cannot be probed for existence.
    if row is None or row["user_id"] != user.id:
        raise errors.document_not_found()
    return row


def _process_document(doc_id: str, dest: Path, progress=None) -> dict:
    """Publish searchable text atomically. Dense indexing runs separately."""
    extraction = parse_pdf(dest, progress)
    if extraction.is_empty:
        raise errors.empty_document_text()

    chunks = chunk_pages(extraction.pages, CHUNK_SIZE, CHUNK_OVERLAP)
    if not chunks:
        raise errors.empty_document_text()

    rows = []
    for c in chunks:
        cid = str(uuid.uuid4())
        rows.append((cid, doc_id, c.page_number, c.chunk_index, c.text,
                     normalized_text_hash(c.text)))

    with db.tx() as conn:
        conn.execute("DELETE FROM pages WHERE doc_id = ?", (doc_id,))
        conn.execute("DELETE FROM chunks WHERE doc_id = ?", (doc_id,))
        conn.executemany(
            "INSERT INTO pages (doc_id, page_number, text, via) VALUES (?, ?, ?, ?)",
            [(doc_id, p.page_number, p.text, p.via) for p in extraction.pages],
        )
        conn.executemany(
            "INSERT INTO chunks (id, doc_id, page_number, chunk_index, text, text_hash) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            rows,
        )

        text_hash = normalized_text_hash(extraction.full_text)
        conn.execute(
            """UPDATE documents SET status='ready', page_count=?, char_count=?, chunk_count=?,
                   extracted_via=?, text_hash=?, index_state='queued', error_message='',
                   updated_at=datetime('now') WHERE id=?""",
            (extraction.page_count, extraction.char_count, len(chunks),
             extraction.extracted_via, text_hash, doc_id))
    return {"text_hash": text_hash}


def _enrich_document(doc_id: str, privacy_mode: bool) -> None:
    """Classification (F09) and suggested questions (F08), run after the
    document is already `ready`.

    Deliberately best-effort: these need a provider, and a provider outage must
    not turn a perfectly good upload into a failure. The document remains fully
    usable with `doc_type=unknown` and no suggestions, and both can be produced
    later on demand.
    """
    try:
        analysis.classify(doc_id, privacy_mode=privacy_mode)
    except Exception:
        pass
    try:
        analysis.generate_suggested_questions(doc_id, privacy_mode=privacy_mode)
    except Exception:
        pass


_progress: dict[tuple[str, str], str] = {}


@app.get("/documents/upload-progress/{upload_id}")
def upload_progress(upload_id: str, user: AuthUser = Depends(get_current_user)):
    return {"stage": _progress.get((user.id, upload_id), "Uploading file")}


@app.post("/documents/upload")
def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    user: AuthUser = Depends(get_current_user),
    upload_id: str = Query("", max_length=64),
):
    key = (user.id, upload_id)
    try:
        return _ingest(background_tasks, file, user, lambda stage: _progress.update({key: stage}))
    finally:
        _progress.pop(key, None)


def _ingest(background_tasks, file, user, progress):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".pdf", ".jpg", ".jpeg", ".png", ".webp"}:
        raise errors.processing_failed("Choose a PDF, JPG, PNG or WebP file.")

    doc_id = str(uuid.uuid4())
    dest = UPLOAD_PATH / f"{doc_id}.pdf"
    if suffix == ".pdf":
        with dest.open("wb") as f:
            shutil.copyfileobj(file.file, f)
        file_hash = file_sha256(dest)
    else:
        import hashlib
        progress("Preparing photo")
        file_hash = hashlib.file_digest(file.file, "sha256").hexdigest()
        file.file.seek(0)
        photo_pdf(file.file, dest)
    progress("Reading document")
    # F14 layer 1 runs before any processing, so an identical re-upload is
    # detected before the cost of re-embedding it. Scoped to this user —
    # documents belonging to other accounts are never compared.
    exact = dedupe.find_exact(user.id, file_hash, doc_id)

    db.execute(
        """INSERT INTO documents (id, user_id, name, original_name, path, size_bytes,
                                  status, content_hash)
           VALUES (?, ?, ?, ?, ?, ?, 'processing', ?)""",
        (doc_id, user.id, file.filename, file.filename, str(dest),
         dest.stat().st_size, file_hash),
    )

    try:
        processed = _process_document(doc_id, dest, progress)
    except HTTPException as e:
        msg = e.detail.get("message") if isinstance(e.detail, dict) else str(e.detail)
        db.execute(
            "UPDATE documents SET status='failed', error_message=?, updated_at=datetime('now') "
            "WHERE id = ?", (msg, doc_id),
        )
        raise
    except Exception as e:
        # The user gets a safe message; the actual cause goes to the server log
        # so a failure is diagnosable without leaking internals (spec §7.3).
        logger.exception("Document processing failed for %s", doc_id)
        db.execute(
            "UPDATE documents SET status='failed', error_message=?, updated_at=datetime('now') "
            "WHERE id = ?", ("Processing failed. Check the file and retry.", doc_id),
        )
        raise errors.processing_failed("The document could not be processed.")

    # F14 layers 2 and 3 need the extracted text and document vector, so they
    # run after processing. The upload is never blocked or discarded — the user
    # is told and chooses (spec §F14 UI behavior).
    duplicate = exact
    if duplicate:
        dedupe._record(user.id, doc_id, exact["doc_id"], dedupe.EXACT, 1.0)
        duplicate = dict(exact)
        duplicate["message"] = "This document is already in your library."
        duplicate["actions"] = ["open_existing", "keep_both"]
    else:
        duplicate = dedupe.check(
            user.id, doc_id,
            file_hash=file_hash,
            text_hash=processed["text_hash"],
            doc_vector=None,
        )

    indexing.enqueue(doc_id)
    # Classification and suggested questions each need an LLM round trip; doing
    # them before responding was the actual cause of "upload takes forever" —
    # the document is fully usable the moment it's `ready`; the type badge and
    # starter questions can fill in a few seconds later without the user
    # having waited on the upload request for them.
    background_tasks.add_task(_enrich_document, doc_id, user.privacy_mode)

    row = db.query_one("SELECT * FROM documents WHERE id = ?", (doc_id,))
    result = _doc_to_dict(row)
    if duplicate:
        result["duplicate_of"] = duplicate
    return result


_SORT_COLUMNS = {
    "newest": "created_at DESC",
    "oldest": "created_at ASC",
    "name": "name COLLATE NOCASE ASC",
    "size": "size_bytes DESC",
}


@app.get("/documents")
def list_documents(
    user: AuthUser = Depends(get_current_user),
    query: str = Query("", description="Filename search"),
    type: str = Query("", description="Filter by document type"),
    status: str = Query("", description="Filter by processing status"),
    sort: str = Query("newest"),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    """Document library with search, filter, sort and pagination (F06).

    Sort is resolved through a fixed allow-list rather than interpolated from
    user input, so the parameter can never become SQL injection.
    """
    where = ["user_id = ?"]
    params: list = [user.id]

    if query.strip():
        where.append("name LIKE ? COLLATE NOCASE")
        params.append(f"%{query.strip()}%")
    if type.strip():
        where.append("doc_type = ?")
        params.append(type.strip())
    if status.strip():
        where.append("status = ?")
        params.append(status.strip())

    where_sql = " AND ".join(where)
    order_sql = _SORT_COLUMNS.get(sort, _SORT_COLUMNS["newest"])

    total_row = db.query_one(f"SELECT COUNT(*) AS n FROM documents WHERE {where_sql}", tuple(params))
    total = total_row["n"] if total_row else 0

    offset = (page - 1) * page_size
    rows = db.query(
        f"""SELECT *, (SELECT d.name FROM duplicate_flags f JOIN documents d ON d.id=f.existing_doc_id
                       WHERE f.new_doc_id=documents.id AND f.user_id=documents.user_id
                       AND f.level='semantic' AND f.resolution='pending' LIMIT 1) AS similar_to
            FROM documents WHERE {where_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?""",
        tuple(params + [page_size, offset]),
    )

    return {
        "documents": [_doc_to_dict(r) for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": offset + len(rows) < total,
    }


@app.get("/documents/facets")
def document_facets(user: AuthUser = Depends(get_current_user)):
    """Distinct types and statuses present in this user's library, so the UI
    can populate filter dropdowns without hardcoding values."""
    types = db.query(
        "SELECT doc_type AS v, COUNT(*) AS n FROM documents WHERE user_id = ? "
        "GROUP BY doc_type ORDER BY n DESC", (user.id,),
    )
    statuses = db.query(
        "SELECT status AS v, COUNT(*) AS n FROM documents WHERE user_id = ? "
        "GROUP BY status ORDER BY n DESC", (user.id,),
    )
    return {
        "types": [{"value": r["v"], "count": r["n"]} for r in types],
        "statuses": [{"value": r["v"], "count": r["n"]} for r in statuses],
    }


@app.get("/documents/{doc_id}")
def get_document(doc_id: str, user: AuthUser = Depends(get_current_user)):
    return _doc_to_dict(_owned_document(doc_id, user))


@app.get("/documents/{doc_id}/file")
def get_document_file(doc_id: str, user: AuthUser = Depends(get_current_user)):
    row = _owned_document(doc_id, user)
    if not Path(row["path"]).is_file():
        raise errors.document_not_found("Original file missing. Upload it again to restore preview.")
    return FileResponse(row["path"], media_type="application/pdf")


class PatchDocumentRequest(BaseModel):
    name: str | None = None
    doc_type: str | None = None


@app.patch("/documents/{doc_id}")
def patch_document(doc_id: str, req: PatchDocumentRequest,
                   user: AuthUser = Depends(get_current_user)):
    _owned_document(doc_id, user)
    if req.name is not None:
        name = req.name.strip()
        if not name:
            raise errors.processing_failed("Name cannot be empty.")
        db.execute("UPDATE documents SET name=?, updated_at=datetime('now') WHERE id=?",
                   (name, doc_id))
    if req.doc_type is not None:
        # A manual override must not be silently replaced by later automatic
        # classification (F09), hence doc_type_source='user'.
        db.execute(
            "UPDATE documents SET doc_type=?, doc_type_source='user', "
            "doc_type_confidence=1.0, updated_at=datetime('now') WHERE id=?",
            (req.doc_type, doc_id),
        )
    return _doc_to_dict(db.query_one("SELECT * FROM documents WHERE id = ?", (doc_id,)))


@app.post("/documents/{doc_id}/retry")
def retry_document(
    doc_id: str, background_tasks: BackgroundTasks, user: AuthUser = Depends(get_current_user),
):
    row = _owned_document(doc_id, user)
    if row["status"] == "ready":
        if row["index_state"] == "failed":
            indexing.enqueue(doc_id)
        return _doc_to_dict(_owned_document(doc_id, user))
    if row["status"] == "processing":
        raise errors.document_not_ready("processing")
    dest = Path(row["path"])
    if not dest.exists():
        raise errors.processing_failed("The original file is no longer available.")

    db.execute("UPDATE documents SET status='processing', error_message='' WHERE id=?", (doc_id,))
    try:
        _process_document(doc_id, dest)
        indexing.enqueue(doc_id)
    except HTTPException as e:
        msg = e.detail.get("message") if isinstance(e.detail, dict) else str(e.detail)
        db.execute("UPDATE documents SET status='failed', error_message=? WHERE id=?",
                   (msg, doc_id))
        raise

    except Exception:
        logger.exception("Retry failed for %s", doc_id)
        db.execute("UPDATE documents SET status='failed', error_message=? WHERE id=?",
                   ("Could not read this document.", doc_id))
        raise errors.processing_failed()

    # Reprocessing regenerates suggestions and re-classifies, but a manual type
    # override survives it — analysis.classify refuses to touch doc_type_source
    # = 'user' (spec §F09: reprocessing preserves a manual override). Deferred
    # to a background task for the same reason as upload: the document is
    # usable again as soon as it's `ready`, without waiting on two LLM calls.
    background_tasks.add_task(_enrich_document, doc_id, user.privacy_mode)

    return _doc_to_dict(db.query_one("SELECT * FROM documents WHERE id = ?", (doc_id,)))


@app.delete("/documents/{doc_id}")
def delete_document(doc_id: str, user: AuthUser = Depends(get_current_user)):
    row = _owned_document(doc_id, user)
    Path(row["path"]).unlink(missing_ok=True)
    db.execute("DELETE FROM documents WHERE id = ?", (doc_id,))  # cascades pages/chunks
    vectorstore.delete_document(doc_id)
    return {"deleted": doc_id}


@app.get("/documents/{doc_id}/pages/{page_number}/evidence")
def page_evidence(doc_id: str, page_number: int, message_id: str = Query(""),
                  user: AuthUser = Depends(get_current_user)):
    """Chunks on a given page, optionally annotated with how strongly each was
    cited by a specific answer — the data behind citation navigation and the
    evidence heatmap (F15)."""
    row = _owned_document(doc_id, user)
    rows = db.query(
        "SELECT id, chunk_index, text FROM chunks WHERE doc_id=? AND page_number=? "
        "ORDER BY chunk_index", (doc_id, page_number),
    )

    cited: dict[str, dict] = {}
    if message_id:
        # Ownership of the message is enforced through its conversation.
        owns = db.query_one(
            """SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
               WHERE m.id = ? AND c.user_id = ?""",
            (message_id, user.id),
        )
        if owns:
            for c in db.query(
                "SELECT chunk_id, score, marker FROM citations WHERE message_id = ? AND doc_id = ?",
                (message_id, doc_id),
            ):
                cited[c["chunk_id"]] = {"score": c["score"], "marker": c["marker"]}

    return {
        "doc_id": doc_id,
        "page_number": page_number,
        # OCR pages have no text-layer geometry, so any highlight drawn from
        # this data is positional-by-text, not pixel-exact. Saying so lets the
        # UI label it "approximate" instead of implying precision (spec §F15).
        "highlight_precision": "approximate" if row["extracted_via"] in ("ocr", "mixed") else "text",
        "chunks": [{
            "chunk_id": r["id"],
            "chunk_index": r["chunk_index"],
            "text": r["text"],
            "cited": r["id"] in cited,
            "score": cited.get(r["id"], {}).get("score", 0.0),
            "marker": cited.get(r["id"], {}).get("marker"),
        } for r in rows],
    }


@app.get("/documents/{doc_id}/heatmap")
def document_heatmap(doc_id: str, message_id: str = Query(""),
                     user: AuthUser = Depends(get_current_user)):
    """Per-page citation intensity for the evidence heatmap strip (F15).

    `intensity` is normalized against the strongest-cited page so the strip is
    readable regardless of the absolute similarity scores involved.
    """
    row = _owned_document(doc_id, user)
    page_count = row["page_count"] or 0

    scores: dict[int, float] = {}
    if message_id:
        owns = db.query_one(
            """SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
               WHERE m.id = ? AND c.user_id = ?""",
            (message_id, user.id),
        )
        if owns:
            for c in db.query(
                "SELECT page_number, score FROM citations WHERE message_id = ? AND doc_id = ?",
                (message_id, doc_id),
            ):
                p = c["page_number"]
                scores[p] = max(scores.get(p, 0.0), float(c["score"] or 0.0))

    peak = max(scores.values(), default=0.0)
    return {
        "doc_id": doc_id,
        "page_count": page_count,
        "highlight_precision": "approximate" if row["extracted_via"] in ("ocr", "mixed") else "text",
        "pages": [{
            "page_number": p,
            "score": round(scores.get(p, 0.0), 4),
            "intensity": round(scores.get(p, 0.0) / peak, 3) if peak > 0 else 0.0,
        } for p in range(1, page_count + 1)],
    }


# ── F08 suggested questions ──────────────────────────────────────────────────

@app.get("/documents/{doc_id}/suggested-questions")
def suggested_questions(doc_id: str, user: AuthUser = Depends(get_current_user)):
    _owned_document(doc_id, user)
    return {"doc_id": doc_id, "questions": analysis.get_suggested_questions(doc_id)}


@app.post("/documents/{doc_id}/suggested-questions/regenerate")
def regenerate_suggested_questions(doc_id: str, user: AuthUser = Depends(get_current_user)):
    row = _owned_document(doc_id, user)
    if row["status"] != "ready":
        raise errors.document_not_ready(row["status"])
    return {"doc_id": doc_id,
            "questions": analysis.generate_suggested_questions(doc_id,
                                                               privacy_mode=user.privacy_mode)}


# ── F09 classification ───────────────────────────────────────────────────────

@app.get("/document-types")
def document_types():
    return {"types": [{"value": t, "label": schemas.TYPE_LABELS[t]} for t in schemas.TAXONOMY]}


@app.post("/documents/{doc_id}/classify")
def classify_document(doc_id: str, user: AuthUser = Depends(get_current_user)):
    row = _owned_document(doc_id, user)
    if row["status"] != "ready":
        raise errors.document_not_ready(row["status"])
    result = analysis.classify(doc_id, privacy_mode=user.privacy_mode)
    return {**result, **_doc_to_dict(db.query_one("SELECT * FROM documents WHERE id=?", (doc_id,)))}


# ── F11 structured extraction ────────────────────────────────────────────────

@app.post("/documents/{doc_id}/extract")
def run_extraction(doc_id: str, user: AuthUser = Depends(get_current_user)):
    row = _owned_document(doc_id, user)
    if row["status"] != "ready":
        raise errors.document_not_ready(row["status"])
    return analysis.extract(doc_id, privacy_mode=user.privacy_mode)


@app.get("/documents/{doc_id}/extractions")
def get_extractions(doc_id: str, user: AuthUser = Depends(get_current_user)):
    _owned_document(doc_id, user)
    return analysis.get_extractions(doc_id)


class EditExtractionRequest(BaseModel):
    field: str
    value: str | None = None   # null clears the correction, restoring the original


@app.patch("/documents/{doc_id}/extractions")
def edit_extraction(doc_id: str, req: EditExtractionRequest,
                    user: AuthUser = Depends(get_current_user)):
    _owned_document(doc_id, user)
    # Stores alongside the model's value; the original extraction is never
    # overwritten (spec §F11).
    analysis.edit_extraction(doc_id, req.field, req.value)
    return analysis.get_extractions(doc_id)


@app.get("/documents/{doc_id}/extractions.csv")
def export_extractions_csv(doc_id: str, user: AuthUser = Depends(get_current_user)):
    _owned_document(doc_id, user)
    data = analysis.get_extractions(doc_id)
    rows = ["field,value,status,confidence,page"]
    for f in data["fields"]:
        value = (f["effective_value"] or "").replace('"', '""').replace("\n", " ")
        page = f["citations"][0]["page_number"] if f["citations"] else ""
        rows.append(f'"{f["label"]}","{value}","{f["status"]}",{f["confidence"]},{page}')
    return Response("\n".join(rows), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="extractions.csv"'})


# ── F16 timeline ─────────────────────────────────────────────────────────────

@app.post("/documents/{doc_id}/timeline")
def document_timeline(doc_id: str, user: AuthUser = Depends(get_current_user)):
    row = _owned_document(doc_id, user)
    if row["status"] != "ready":
        raise errors.document_not_ready(row["status"])
    events = analysis.generate_timeline([doc_id], privacy_mode=user.privacy_mode)
    return {
        "doc_id": doc_id,
        "dated": [e for e in events if e["status"] == "dated"],
        "undated": [e for e in events if e["status"] != "dated"],
    }


@app.get("/documents/{doc_id}/timeline.csv")
def export_timeline_csv(doc_id: str, user: AuthUser = Depends(get_current_user)):
    _owned_document(doc_id, user)
    rows_db = db.query(
        "SELECT * FROM timeline_events WHERE doc_id = ? ORDER BY "
        "CASE WHEN date_iso = '' THEN 1 ELSE 0 END, date_iso", (doc_id,))
    out = ["date,date_text,title,description,status,page"]
    for r in rows_db:
        def q(v):
            return '"' + str(v or "").replace('"', '""').replace("\n", " ") + '"'
        out.append(",".join([q(r["date_iso"]), q(r["raw_text"]), q(r["title"]),
                             q(r["description"]), q(r["kind"]), str(r["page_start"])]))
    return Response("\n".join(out), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="timeline.csv"'})


# ── F10 comparison ───────────────────────────────────────────────────────────

class ComparisonRequest(BaseModel):
    document_ids: list[str]
    # general | differences | similarities | contradictions | version | gaps |
    # criteria — see analysis.compare, which maps each to its own instruction
    # and falls back to `general` for anything unrecognised.
    comparison_type: str = "general"
    criteria: list[str] = []


@app.post("/comparisons")
def create_comparison(req: ComparisonRequest, user: AuthUser = Depends(get_current_user)):
    if not (2 <= len(req.document_ids) <= 5):
        raise errors.AppError(400, "COMPARISON_DOCUMENT_COUNT",
                              "Select between 2 and 5 documents to compare.")
    for doc_id in req.document_ids:
        row = _owned_document(doc_id, user)
        if row["status"] != "ready":
            raise errors.document_not_ready(row["status"])

    result = analysis.compare(
        req.document_ids, comparison_type=req.comparison_type,
        criteria=req.criteria, privacy_mode=user.privacy_mode,
    )
    result["comparison_id"] = analysis.save_comparison(user.id, req.document_ids, result)
    return result


@app.get("/comparisons")
def list_comparisons(user: AuthUser = Depends(get_current_user)):
    rows = db.query(
        "SELECT id, mode, doc_names, created_at FROM comparisons WHERE user_id = ? "
        "ORDER BY created_at DESC LIMIT 50", (user.id,))
    import json as _json
    return [{"comparison_id": r["id"], "mode": r["mode"],
             "documents": _json.loads(r["doc_names"] or "[]"),
             "created_at": r["created_at"]} for r in rows]


@app.get("/comparisons/{comparison_id}")
def get_comparison(comparison_id: str, user: AuthUser = Depends(get_current_user)):
    import json as _json
    row = db.query_one("SELECT * FROM comparisons WHERE id = ?", (comparison_id,))
    if row is None or row["user_id"] != user.id:
        raise errors.AppError(404, "COMPARISON_NOT_FOUND", "Comparison not found.")
    result = _json.loads(row["result_json"] or "{}")
    result["comparison_id"] = row["id"]
    return result


# ── F14 duplicate resolution ─────────────────────────────────────────────────

class DuplicateResolutionRequest(BaseModel):
    resolution: str   # open_existing | keep_both | compare


@app.post("/documents/{doc_id}/duplicate-resolution")
def resolve_duplicate(doc_id: str, req: DuplicateResolutionRequest,
                      user: AuthUser = Depends(get_current_user)):
    _owned_document(doc_id, user)
    # Purely a record of the user's choice — nothing is ever deleted on the
    # strength of a duplicate flag (spec §F14).
    dedupe.resolve(user.id, doc_id, req.resolution)
    return {"doc_id": doc_id, "resolution": req.resolution}


# ── F17 study mode ───────────────────────────────────────────────────────────

class StudyGenerateRequest(BaseModel):
    document_ids: list[str]
    kind: str                # summary | flashcards | mcq | short_answer
    count: int = 8
    topic: str = ""


@app.post("/study/generate")
def study_generate(req: StudyGenerateRequest, user: AuthUser = Depends(get_current_user)):
    if req.kind not in study.KINDS:
        raise errors.AppError(400, "INVALID_STUDY_KIND",
                              f"kind must be one of: {', '.join(sorted(study.KINDS))}")
    if not req.document_ids:
        raise errors.document_not_found("Select at least one document to study.")
    for doc_id in req.document_ids:
        row = _owned_document(doc_id, user)
        if row["status"] != "ready":
            raise errors.document_not_ready(row["status"])
    return study.generate(user.id, req.document_ids, req.kind,
                          count=max(1, min(req.count, 20)), topic=req.topic,
                          privacy_mode=user.privacy_mode)


@app.get("/study/sets")
def study_sets(user: AuthUser = Depends(get_current_user)):
    return study.list_sets(user.id)


@app.get("/study/sets/{set_id}")
def study_set(set_id: str, user: AuthUser = Depends(get_current_user)):
    payload = study.get_set(user.id, set_id)
    if payload is None:
        raise errors.AppError(404, "STUDY_SET_NOT_FOUND", "Study set not found.")
    return payload


class StudyAnswerRequest(BaseModel):
    item_index: int
    answer: str | None = None      # short answer text
    chosen_index: int | None = None  # MCQ selection


@app.post("/study/sets/{set_id}/answer")
def study_answer(set_id: str, req: StudyAnswerRequest,
                 user: AuthUser = Depends(get_current_user)):
    payload = study.get_set(user.id, set_id)
    if payload is None:
        raise errors.AppError(404, "STUDY_SET_NOT_FOUND", "Study set not found.")

    if payload.get("kind") == study.MCQ:
        if req.chosen_index is None:
            raise errors.AppError(400, "MISSING_ANSWER", "chosen_index is required for MCQs.")
        return study.record_mcq_attempt(user.id, set_id, req.item_index, req.chosen_index)

    if not (req.answer or "").strip():
        raise errors.AppError(400, "MISSING_ANSWER", "An answer is required.")
    return study.grade_short_answer(user.id, set_id, req.item_index, req.answer,
                                    privacy_mode=user.privacy_mode)


@app.get("/study/progress")
def study_progress(user: AuthUser = Depends(get_current_user)):
    return study.progress(user.id)


# ── Ask ──────────────────────────────────────────────────────────────────────

class QuestionRequest(BaseModel):
    question: str
    document_ids: list[str] | None = None
    doc_id: str | None = None       # backward-compatible single-document form
    conversation_id: str | None = None
    mode: str = "document_qa"


def _resolve_ask(req: QuestionRequest, user: AuthUser) -> tuple[list[str], str | None]:
    """Shared validation for /ask and /ask/stream. Returns (doc_ids, conversation_id)."""
    if not req.question.strip():
        raise errors.processing_failed("Question cannot be empty.")

    doc_ids = req.document_ids or ([req.doc_id] if req.doc_id else [])

    # A conversation carries its own document selection; if the caller didn't
    # pass one explicitly, inherit it from the conversation (F02).
    if req.conversation_id:
        convs.get(user, req.conversation_id)  # ownership check
        if not doc_ids:
            doc_ids = convs.documents_for(req.conversation_id)

    if not doc_ids:
        raise errors.document_not_found("Select at least one document to ask about.")
    if len(doc_ids) > MAX_SELECTED_DOCUMENTS:
        raise errors.document_limit_exceeded(MAX_SELECTED_DOCUMENTS)

    for doc_id in doc_ids:
        row = _owned_document(doc_id, user)
        if row["status"] != "ready":
            raise errors.document_not_ready(row["status"])

    return doc_ids, req.conversation_id


def _plan_query(req: QuestionRequest, conv_id: str | None, privacy_mode: bool) -> dict:
    """Shared pre-retrieval planning: conversation context (F12), intent
    detection (F13), and query rewriting (F07).

    Order matters. Context is gathered first because both rewriting and
    reference resolution depend on it; intent is detected from the user's
    original wording, not the rewrite, so a rewrite can never change what the
    user was understood to be asking.
    """
    context = convs.build_context(conv_id) if conv_id else ""

    explicit = req.mode if req.mode in intent_mod.VALID_INTENTS else None
    detected = intent_mod.detect(
        req.question, explicit_mode=explicit, privacy_mode=privacy_mode,
    )

    search_query = rewrite.rewrite(req.question, context, privacy_mode=privacy_mode)

    return {
        "context": context,
        "intent": detected["intent"],
        "intent_confidence": detected["confidence"],
        "intent_source": detected["source"],
        # Stored and returned separately from the question itself — the user's
        # original wording is never replaced (F07).
        "search_query": search_query,
        "rewritten": search_query if search_query != req.question else "",
    }


@app.post("/ask")
def ask_question(req: QuestionRequest, user: AuthUser = Depends(get_current_user)):
    doc_ids, conv_id = _resolve_ask(req, user)
    plan = _plan_query(req, conv_id, user.privacy_mode)

    if conv_id:
        convs.add_user_message(conv_id, req.question)

    result = rag_answer(
        doc_ids, req.question,
        privacy_mode=user.privacy_mode,
        conversation_context=plan["context"],
        detected_intent=plan["intent"],
        search_query=plan["search_query"],
    )
    result["intent_source"] = plan["intent_source"]
    if plan["rewritten"]:
        result["rewritten_query"] = plan["rewritten"]

    if conv_id:
        msg_id = convs.add_assistant_message(
            conv_id, result["answer"],
            intent=plan["intent"],
            rewritten_query=plan["rewritten"],
            grounding=result.get("grounding", ""),
            provider=result.get("provider") or "",
            model=result.get("model") or "",
            usage=result.get("usage"),
            sources=result.get("sources"),
        )
        result["message_id"] = msg_id
        result["conversation_id"] = conv_id

    return result


@app.post("/ask/stream")
def ask_stream(req: QuestionRequest, user: AuthUser = Depends(get_current_user)):
    """SSE streaming answer (F03). The generation id is returned in a header so
    the client can cancel before the first event arrives."""
    doc_ids, conv_id = _resolve_ask(req, user)

    # Streaming always needs a conversation to persist into; create one on the
    # fly when the caller didn't supply one.
    if not conv_id:
        conv_id = convs.create(user, doc_ids)["conversation_id"]

    # Context and the user message are cheap and must be recorded before the
    # response starts. Intent detection and query rewriting may each cost a
    # provider round-trip, so they run inside the generator instead — that way
    # the client sees a status event immediately rather than waiting on them.
    context = convs.build_context(conv_id)
    convs.add_user_message(conv_id, req.question)

    generation_id = streaming.register(user.id)

    return StreamingResponse(
        streaming.stream_answer(
            generation_id=generation_id,
            conversation_id=conv_id,
            doc_ids=doc_ids,
            question=req.question,
            privacy_mode=user.privacy_mode,
            conversation_context=context,
            explicit_mode=req.mode if req.mode in intent_mod.VALID_INTENTS else None,
        ),
        media_type="text/event-stream",
        headers={
            "X-Generation-Id": generation_id,
            "X-Conversation-Id": conv_id,
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # prevents proxy buffering from defeating SSE
        },
    )


@app.post("/generations/{generation_id}/cancel")
def cancel_generation(generation_id: str, user: AuthUser = Depends(get_current_user)):
    ok = streaming.cancel(generation_id, user.id)
    if not ok:
        raise errors.AppError(404, "GENERATION_NOT_FOUND",
                              "That generation is no longer running.")
    return {"cancelled": generation_id}


# ── Conversations (F02) ──────────────────────────────────────────────────────

class CreateConversationRequest(BaseModel):
    document_ids: list[str] = []
    title: str = ""
    mode: str = "document_qa"


class PatchConversationRequest(BaseModel):
    title: str | None = None
    document_ids: list[str] | None = None


@app.post("/conversations")
def create_conversation(req: CreateConversationRequest,
                        user: AuthUser = Depends(get_current_user)):
    return convs.create(user, req.document_ids, req.title, req.mode)


@app.get("/conversations")
def list_conversations(document_id: str = Query(""),
                       user: AuthUser = Depends(get_current_user)):
    return convs.list_for_user(user, document_id or None)


@app.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: str, user: AuthUser = Depends(get_current_user)):
    return convs.get(user, conversation_id)


@app.patch("/conversations/{conversation_id}")
def patch_conversation(conversation_id: str, req: PatchConversationRequest,
                       user: AuthUser = Depends(get_current_user)):
    return convs.update(user, conversation_id, title=req.title, document_ids=req.document_ids)


@app.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, user: AuthUser = Depends(get_current_user)):
    # Deletes messages and citations; documents are untouched (F02).
    return convs.delete(user, conversation_id)


@app.get("/conversations/{conversation_id}/messages")
def get_conversation_messages(conversation_id: str,
                              user: AuthUser = Depends(get_current_user)):
    return convs.get_messages(user, conversation_id)


# ── Frontend ─────────────────────────────────────────────────────────────────
#
# The React app is built by Vite into static/dist and served from here, so the
# whole product ships as one process. In development the frontend runs on the
# Vite dev server instead and proxies API calls back to this app.

SPA_DIR = Path("static/dist")
SPA_INDEX = SPA_DIR / "index.html"

if (SPA_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=SPA_DIR / "assets"), name="assets")


@app.get("/")
def root():
    if SPA_INDEX.is_file():
        return FileResponse(SPA_INDEX)
    return JSONResponse(
        status_code=503,
        content={
            "error": {
                "code": "FRONTEND_NOT_BUILT",
                "message": "The frontend has not been built. Run `npm install && npm run build` "
                           "in the frontend/ directory, or use the Vite dev server.",
            }
        },
    )


# Client-side routing means /chat, /facts, /timeline, … are real URLs the user
# can reload or bookmark, but only the SPA knows about them. Anything that is
# not an API route and not a file falls through to index.html so the router can
# resolve it. Declared last so every real route above wins first.
@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    candidate = (SPA_DIR / full_path).resolve()
    if not candidate.is_relative_to(SPA_DIR.resolve()):
        raise errors.document_not_found("Not found.")
    if candidate.is_file():
        return FileResponse(candidate)
    if SPA_INDEX.is_file():
        return FileResponse(SPA_INDEX)
    raise errors.document_not_found("Not found.")
