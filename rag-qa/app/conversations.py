"""
Conversations, messages, and citations (F02) plus conversation context
assembly for follow-up questions (F12).

The key discipline enforced here is the separation the spec calls for:

    conversation context  ->  helps understand *what the question means*
    document evidence     ->  provides *the facts in the answer*

Prior assistant answers are therefore passed to the model only as dialogue
context for resolving references ("it", "that deadline", "what about
eligibility?"), never as retrievable evidence. Every question triggers a fresh
retrieval against the documents.
"""

from __future__ import annotations

import json
import uuid

from app import db
from app.auth import AuthUser
from app import errors

# Spec §F12: at most the last 6 messages or 4,000 characters, whichever is smaller.
MAX_CONTEXT_MESSAGES = 6
MAX_CONTEXT_CHARS = 4000
TITLE_MAX_CHARS = 60


# ── Conversation CRUD ─────────────────────────────────────────────────────────

def create(user: AuthUser, document_ids: list[str], title: str = "", mode: str = "document_qa") -> dict:
    # Only documents the user owns may be attached; silently dropping someone
    # else's id would hide an error, so validate explicitly.
    verified = _verify_documents(user, document_ids)

    conv_id = str(uuid.uuid4())
    with db.tx() as conn:
        conn.execute(
            "INSERT INTO conversations (id, user_id, title, title_source, mode) "
            "VALUES (?, ?, ?, ?, ?)",
            (conv_id, user.id, title or "New conversation", "user" if title else "auto", mode),
        )
        conn.executemany(
            "INSERT INTO conversation_documents (conversation_id, doc_id) VALUES (?, ?)",
            [(conv_id, d) for d in verified],
        )
    return get(user, conv_id)


def _verify_documents(user: AuthUser, document_ids: list[str]) -> list[str]:
    verified = []
    for doc_id in document_ids or []:
        row = db.query_one("SELECT id, user_id FROM documents WHERE id = ?", (doc_id,))
        if row is None or row["user_id"] != user.id:
            raise errors.document_not_found()
        verified.append(doc_id)
    return verified


def get(user: AuthUser, conv_id: str) -> dict:
    row = db.query_one("SELECT * FROM conversations WHERE id = ?", (conv_id,))
    if row is None or row["user_id"] != user.id:
        # Same 404 for "not yours" as "doesn't exist" (F04).
        raise errors.AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.")

    doc_rows = db.query(
        """SELECT cd.doc_id, d.name, d.status
           FROM conversation_documents cd
           LEFT JOIN documents d ON d.id = cd.doc_id
           WHERE cd.conversation_id = ?""",
        (conv_id,),
    )
    return {
        "conversation_id": row["id"],
        "title": row["title"],
        "mode": row["mode"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        # A document deleted after the fact leaves a row with NULL name — the
        # conversation stays readable, the document is reported as missing
        # rather than the whole conversation breaking.
        "documents": [
            {
                "doc_id": r["doc_id"],
                "name": r["name"] or "(deleted document)",
                "status": r["status"] or "deleted",
                "available": r["name"] is not None,
            }
            for r in doc_rows
        ],
    }


def list_for_user(user: AuthUser, document_id: str | None = None) -> list[dict]:
    if document_id:
        rows = db.query(
            """SELECT c.* FROM conversations c
               JOIN conversation_documents cd ON cd.conversation_id = c.id
               WHERE c.user_id = ? AND cd.doc_id = ?
               ORDER BY c.updated_at DESC""",
            (user.id, document_id),
        )
    else:
        rows = db.query(
            "SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC",
            (user.id,),
        )

    out = []
    for r in rows:
        count = db.query_one(
            "SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?", (r["id"],)
        )
        out.append({
            "conversation_id": r["id"],
            "title": r["title"],
            "mode": r["mode"],
            "message_count": count["n"] if count else 0,
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        })
    return out


def update(user: AuthUser, conv_id: str, *, title: str | None = None,
           document_ids: list[str] | None = None) -> dict:
    get(user, conv_id)  # ownership check

    if title is not None:
        clean = title.strip()
        if not clean:
            raise errors.AppError(400, "INVALID_TITLE", "Title cannot be empty.")
        db.execute(
            "UPDATE conversations SET title = ?, title_source = 'user', "
            "updated_at = datetime('now') WHERE id = ?",
            (clean[:200], conv_id),
        )

    if document_ids is not None:
        verified = _verify_documents(user, document_ids)
        with db.tx() as conn:
            conn.execute("DELETE FROM conversation_documents WHERE conversation_id = ?", (conv_id,))
            conn.executemany(
                "INSERT INTO conversation_documents (conversation_id, doc_id) VALUES (?, ?)",
                [(conv_id, d) for d in verified],
            )
            conn.execute("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?",
                         (conv_id,))

    return get(user, conv_id)


def delete(user: AuthUser, conv_id: str) -> dict:
    get(user, conv_id)  # ownership check
    # Cascades to messages and citations. Documents are a separate entity and
    # are deliberately untouched (F02).
    db.execute("DELETE FROM conversations WHERE id = ?", (conv_id,))
    return {"deleted": conv_id}


# ── Messages ─────────────────────────────────────────────────────────────────

def add_user_message(conv_id: str, question: str) -> str:
    msg_id = str(uuid.uuid4())
    db.execute(
        "INSERT INTO messages (id, conversation_id, role, content, status) "
        "VALUES (?, ?, 'user', ?, 'complete')",
        (msg_id, conv_id, question),
    )
    _maybe_autotitle(conv_id, question)
    db.execute("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?", (conv_id,))
    return msg_id


def _maybe_autotitle(conv_id: str, question: str) -> None:
    """Default title = first 60 chars of the first user message. Never
    overwrites a title the user set themselves."""
    row = db.query_one("SELECT title_source FROM conversations WHERE id = ?", (conv_id,))
    if row is None or row["title_source"] != "auto":
        return
    count = db.query_one(
        "SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND role = 'user'",
        (conv_id,),
    )
    if count and count["n"] == 1:
        title = " ".join(question.split())[:TITLE_MAX_CHARS]
        db.execute("UPDATE conversations SET title = ? WHERE id = ?", (title or "New conversation", conv_id))


def add_assistant_message(
    conv_id: str,
    content: str,
    *,
    status: str = "complete",
    intent: str = "",
    rewritten_query: str = "",
    grounding: str = "",
    provider: str = "",
    model: str = "",
    usage: dict | None = None,
    error_message: str = "",
    sources: list[dict] | None = None,
    message_id: str | None = None,
) -> str:
    msg_id = message_id or str(uuid.uuid4())
    with db.tx() as conn:
        conn.execute(
            """INSERT INTO messages (id, conversation_id, role, content, status, intent,
                                     rewritten_query, grounding, provider, model,
                                     error_message, usage_json)
               VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (msg_id, conv_id, content, status, intent, rewritten_query, grounding,
             provider, model, error_message, json.dumps(usage or {})),
        )
        if sources:
            conn.executemany(
                """INSERT INTO citations (id, message_id, doc_id, doc_name, chunk_id,
                                          page_number, score, marker, quote, retrieval)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [
                    (str(uuid.uuid4()), msg_id, s["doc_id"], s.get("doc_name", ""),
                     s.get("chunk_id", ""), s.get("page_number", 0), s.get("score", 0.0),
                     s.get("marker", i + 1), s.get("text", "") or "", s.get("retrieval", "similarity"))
                    for i, s in enumerate(sources)
                ],
            )
        conn.execute("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?", (conv_id,))
    return msg_id


def get_messages(user: AuthUser, conv_id: str) -> list[dict]:
    get(user, conv_id)  # ownership check
    rows = db.query(
        "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid",
        (conv_id,),
    )
    out = []
    for r in rows:
        item = {
            "message_id": r["id"],
            "role": r["role"],
            "content": r["content"],
            "status": r["status"],
            "created_at": r["created_at"],
        }
        if r["role"] == "assistant":
            cites = db.query(
                "SELECT * FROM citations WHERE message_id = ? ORDER BY marker", (r["id"],)
            )
            item.update({
                "intent": r["intent"],
                "grounding": r["grounding"],
                "provider": r["provider"],
                "model": r["model"],
                "provenance": _provenance(r["provider"]),
                "error_message": r["error_message"],
                "sources": [
                    {
                        "marker": c["marker"],
                        "doc_id": c["doc_id"],
                        "doc_name": c["doc_name"],
                        "chunk_id": c["chunk_id"],
                        "page_number": c["page_number"],
                        "score": c["score"],
                        "retrieval": c["retrieval"],
                        "text": c["quote"],
                    }
                    for c in cites
                ],
            })
        out.append(item)
    return out


def _provenance(provider: str) -> str:
    if provider == "ollama":
        return "Generated locally with Ollama"
    if provider == "openrouter":
        return "Generated using OpenRouter"
    return ""


# ── Conversation context for follow-ups (F12) ────────────────────────────────

def build_context(conv_id: str, *, exclude_message_id: str | None = None) -> str:
    """Return a compact transcript of recent turns, used ONLY to resolve
    references in the current question.

    Assistant turns are truncated hard: they are here to remind the model what
    was being discussed, not to be re-used as facts. Retrieval runs fresh for
    every question, so anything the assistant previously said that wasn't
    grounded cannot leak into a new answer as evidence.
    """
    rows = db.query(
        """SELECT id, role, content, status FROM messages
           WHERE conversation_id = ? AND status IN ('complete', 'interrupted')
           ORDER BY created_at DESC, rowid DESC LIMIT ?""",
        (conv_id, MAX_CONTEXT_MESSAGES + 1),
    )
    rows = [r for r in rows if r["id"] != exclude_message_id][:MAX_CONTEXT_MESSAGES]
    rows = list(reversed(rows))
    if not rows:
        return ""

    parts = []
    for r in rows:
        text = " ".join((r["content"] or "").split())
        if r["role"] == "assistant":
            text = text[:400]
            parts.append(f"Assistant (summary of what was discussed): {text}")
        else:
            parts.append(f"User: {text[:600]}")

    context = "\n".join(parts)
    if len(context) > MAX_CONTEXT_CHARS:
        context = context[-MAX_CONTEXT_CHARS:]
        context = context[context.find("\n") + 1:] if "\n" in context else context
    return context


def documents_for(conv_id: str) -> list[str]:
    rows = db.query(
        """SELECT cd.doc_id FROM conversation_documents cd
           JOIN documents d ON d.id = cd.doc_id
           WHERE cd.conversation_id = ? AND d.status = 'ready'""",
        (conv_id,),
    )
    return [r["doc_id"] for r in rows]
