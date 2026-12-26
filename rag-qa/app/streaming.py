"""
Server-Sent Events streaming and cancellation (F03).

Event protocol (spec §F03):
    status  {"stage": "retrieving" | "generating"}
    sources {"sources": [...]}
    token   {"text": "..."}
    done    {"message_id": "...", "provider": "...", "model": "..."}
    error   {"code": "...", "message": "..."}

Cancellation is cooperative: `POST /generations/{id}/cancel` sets a flag that
the generator loop checks between tokens. The flag lives in-process, which is
correct for the single-worker deployment this app targets; a multi-worker
deployment would need to move `_CANCELLED` into shared storage (Redis or a DB
table) so the cancel request reaches the worker holding the stream.
"""

from __future__ import annotations

import json
import threading
import uuid

from app import conversations, intent as intent_mod, providers, rag, rewrite

# Partial answers shorter than this are discarded rather than saved as an
# interrupted message — spec §F03 UI behavior.
MIN_PARTIAL_CHARS = 30

_CANCELLED: set[str] = set()
_ACTIVE: dict[str, str] = {}  # generation_id -> user_id
_lock = threading.Lock()


def register(user_id: str) -> str:
    generation_id = str(uuid.uuid4())
    with _lock:
        _ACTIVE[generation_id] = user_id
    return generation_id


def cancel(generation_id: str, user_id: str) -> bool:
    """Returns True if the generation existed and belonged to this user."""
    with _lock:
        owner = _ACTIVE.get(generation_id)
        if owner is None or owner != user_id:
            return False
        _CANCELLED.add(generation_id)
    return True


def is_cancelled(generation_id: str) -> bool:
    with _lock:
        return generation_id in _CANCELLED


def release(generation_id: str) -> None:
    with _lock:
        _ACTIVE.pop(generation_id, None)
        _CANCELLED.discard(generation_id)


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def stream_answer(
    *,
    generation_id: str,
    conversation_id: str,
    doc_ids: list[str],
    question: str,
    privacy_mode: bool,
    conversation_context: str = "",
    explicit_mode: str | None = None,
):
    """Generator yielding SSE frames. Persists the assistant message on
    completion, on cancellation (if long enough), or as failed on error."""
    # Bound before the try block: the error handler records these on the failed
    # message, and detection itself is inside the try.
    intent = explicit_mode or intent_mod.QUESTION_ANSWER
    rewritten_query = ""
    try:
        # Emitted before any provider work so the UI can show progress
        # immediately (F03: "show retrieval status first").
        yield _sse("status", {"stage": "understanding"})

        detected = intent_mod.detect(
            question, explicit_mode=explicit_mode, privacy_mode=privacy_mode
        )
        intent = detected["intent"]
        search_query = rewrite.rewrite(question, conversation_context,
                                       privacy_mode=privacy_mode)
        rewritten_query = search_query if search_query != question else ""

        yield _sse("status", {"stage": "retrieving", "intent": intent,
                              "intent_source": detected["source"]})

        # Intent decides both the retrieval strategy and whether the relevance
        # gate applies — a summary request legitimately scores low against body
        # text and must not be refused for it (see rag.retrieve_for_intent).
        chunks, gate = rag.retrieve_for_intent(
            doc_ids, search_query or rewritten_query or question, intent, privacy_mode=privacy_mode
        )

        if (gate and rag.has_weak_evidence(chunks)) or not chunks:
            # Persist the refusal so reopening the conversation shows it.
            refusal = rag.missing_evidence(doc_ids)
            msg_id = conversations.add_assistant_message(
                conversation_id, refusal,
                grounding="not_found", intent=intent, rewritten_query=rewritten_query,
            )
            yield _sse("sources", {"sources": []})
            yield _sse("token", {"text": refusal})
            yield _sse("done", {"message_id": msg_id, "provider": None, "model": None,
                                "grounding": "not_found", "code": "NO_RELEVANT_EVIDENCE"})
            return

        sources = rag.format_sources(chunks)
        yield _sse("sources", {"sources": sources})

        if is_cancelled(generation_id):
            yield _sse("done", {"message_id": None, "cancelled": True})
            return

        yield _sse("status", {"stage": "generating"})

        user_message = rag.build_prompt(chunks, question, conversation_context, intent)

        buffer: list[str] = []
        provider = model = None
        cancelled = False

        for kind, payload in providers.generate_stream(
            rag.SYSTEM_PROMPT, user_message,
            **rag.generation_options(chunks, question, conversation_context, intent, privacy_mode),
        ):
            if kind == "meta":
                provider, model = payload.provider, payload.model
                yield _sse("status", {"stage": "generating", "provider": provider, "model": model})
                continue

            if is_cancelled(generation_id):
                cancelled = True
                break

            buffer.append(payload)
            yield _sse("token", {"text": payload})

        text = "".join(buffer)

        if cancelled:
            stripped = "".join(text.split())
            if len(stripped) >= MIN_PARTIAL_CHARS:
                msg_id = conversations.add_assistant_message(
                    conversation_id, text, status="interrupted", intent=intent,
                    rewritten_query=rewritten_query, grounding="partial",
                    provider=provider or "", model=model or "", sources=sources,
                )
            else:
                # Too short to be useful — discard rather than persist a stub.
                msg_id = None
            yield _sse("done", {"message_id": msg_id, "cancelled": True,
                                "status": "interrupted" if msg_id else "discarded",
                                "provider": provider, "model": model})
            return

        msg_id = conversations.add_assistant_message(
            conversation_id, text, status="complete", intent=intent,
            rewritten_query=rewritten_query, grounding="supported",
            provider=provider or "", model=model or "", sources=sources,
        )
        yield _sse("done", {
            "message_id": msg_id, "provider": provider, "model": model,
            "provenance": conversations._provenance(provider or ""),
            "grounding": "supported",
        })

    except Exception as e:
        detail = getattr(e, "detail", None)
        if isinstance(detail, dict):
            code, message = detail.get("code", "GENERATION_FAILED"), detail.get("message", "")
        else:
            code, message = "GENERATION_FAILED", "Could not generate an answer. Please try again."
        conversations.add_assistant_message(
            conversation_id, "", status="failed", error_message=message, intent=intent,
        )
        yield _sse("error", {"code": code, "message": message})
    finally:
        release(generation_id)
