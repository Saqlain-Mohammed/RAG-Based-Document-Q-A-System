"""
Study Mode (F17).

Generates learning material from the selected documents and grades answers
against them. The grounding rule is stricter here than elsewhere: a quiz
question whose answer is not in the documents is worse than useless, because
the learner is then marked wrong for not knowing something the material never
taught. Every generated item must therefore cite the chunk it came from, and
uncitable items are dropped rather than shown.

Grading is likewise evidence-based: the model judges the learner's answer only
against the cited excerpt, not against its own knowledge.
"""

from __future__ import annotations

import json
import re
import uuid

from app import analysis, db, providers, rag

SUMMARY = "summary"
FLASHCARDS = "flashcards"
MCQ = "mcq"
SHORT_ANSWER = "short_answer"

KINDS = {SUMMARY, FLASHCARDS, MCQ, SHORT_ANSWER}


def _material(doc_ids: list[str], topic: str = "", per_doc: int = 12) -> list[dict]:
    """Chunks to study from. A topic narrows by similarity; otherwise take
    broad coverage so the material spans the whole document."""
    if topic.strip():
        chunks = rag.retrieve_for_documents(doc_ids, topic, top_k=per_doc * len(doc_ids))
        if chunks:
            return chunks
    out = []
    for d in doc_ids:
        out.extend(rag.retrieve_broad([d], per_document=per_doc))
    return out


_SUMMARY_SYSTEM = """You write concise study notes from document excerpts.

Rules:
- Use only the excerpts. Do not add outside knowledge or examples.
- Structure with short headings and bullet points.
- Cite excerpt markers like [1] after each substantive point.
- If the excerpts do not cover something, do not mention it.

Return Markdown, not JSON."""

_FLASHCARD_SYSTEM = """You write flashcards from document excerpts.

Each card: a question on the front, the answer on the back.

Rules:
- Answerable purely from the excerpts. No outside knowledge.
- The back must state the answer, not merely point at where to look.
- Keep the front under 25 words and the back under 60.
- Every card cites the [n] markers it came from.

Return JSON: {"cards": [{"front": "...", "back": "...", "citations": [n]}]}"""

_MCQ_SYSTEM = """You write multiple-choice questions from document excerpts.

Rules:
- Exactly 4 options per question, exactly one correct.
- The correct answer must be stated in the excerpts. No outside knowledge.
- Wrong options must be plausible but clearly wrong according to the excerpts.
  Never make a wrong option something the excerpts actually support.
- correct_option_index is 0-based.
- The explanation says why the answer is right, referencing the excerpt.
- Every question cites the [n] markers it came from.

Return JSON: {"questions": [{"question": "...", "options": ["...","...","...","..."],
"correct_option_index": 0, "explanation": "...", "citations": [n]}]}"""

_SHORT_ANSWER_SYSTEM = """You write short-answer study questions from document excerpts.

Rules:
- Each question must be answerable in 1-3 sentences using only the excerpts.
- Provide a model answer drawn strictly from the excerpts.
- List the key points a correct answer must contain, for grading.
- Every question cites the [n] markers it came from.

Return JSON: {"questions": [{"question": "...", "model_answer": "...",
"key_points": ["..."], "citations": [n]}]}"""


def generate(user_id: str, doc_ids: list[str], kind: str, *, count: int = 8,
             topic: str = "", privacy_mode: bool = False) -> dict:
    chunks = _material(doc_ids, topic)
    if not chunks:
        return {"kind": kind, "items": [], "error": "No study material found."}
    by_marker = analysis._chunk_index(chunks)
    context = analysis._numbered_context(chunks)
    scope = f"Focus on: {topic}\n\n" if topic.strip() else ""

    if kind == SUMMARY:
        gen = providers.generate(
            _SUMMARY_SYSTEM, f"{scope}Excerpts:\n\n{context}",
            privacy_mode=privacy_mode, max_tokens=1400,
        )
        payload = {"kind": SUMMARY, "markdown": gen.text,
                   "sources": rag.format_sources(chunks),
                   "provenance": gen.provenance}
        set_id = _save(user_id, doc_ids, SUMMARY, topic, payload)
        payload["study_set_id"] = set_id
        return payload

    system = {FLASHCARDS: _FLASHCARD_SYSTEM, MCQ: _MCQ_SYSTEM,
              SHORT_ANSWER: _SHORT_ANSWER_SYSTEM}[kind]
    parsed, gen = providers.generate_json(
        system,
        f"{scope}Produce {count} items.\n\nExcerpts:\n\n{context}",
        privacy_mode=privacy_mode, max_tokens=3000,
    )
    raw = (parsed or {})
    items = []

    if kind == FLASHCARDS:
        for c in raw.get("cards", []) or []:
            if not isinstance(c, dict):
                continue
            front = " ".join(str(c.get("front", "")).split())
            back = " ".join(str(c.get("back", "")).split())
            cites = analysis._cites(c.get("citations", []), by_marker)
            if front and back and cites:      # uncited cards are dropped
                items.append({"front": front, "back": back, "citations": cites})

    elif kind == MCQ:
        for q in raw.get("questions", []) or []:
            if not isinstance(q, dict):
                continue
            question = " ".join(str(q.get("question", "")).split())
            options = [" ".join(str(o).split()) for o in (q.get("options") or []) if str(o).strip()]
            try:
                idx = int(q.get("correct_option_index", -1))
            except (TypeError, ValueError):
                idx = -1
            cites = analysis._cites(q.get("citations", []), by_marker)
            # Reject anything malformed rather than showing a quiz item whose
            # "correct" answer is unmarked or out of range.
            if question and len(options) == 4 and 0 <= idx < 4 and cites:
                items.append({
                    "question": question, "options": options,
                    "correct_option_index": idx,
                    "explanation": " ".join(str(q.get("explanation", "")).split()),
                    "citations": cites,
                })

    else:  # SHORT_ANSWER
        for q in raw.get("questions", []) or []:
            if not isinstance(q, dict):
                continue
            question = " ".join(str(q.get("question", "")).split())
            model_answer = " ".join(str(q.get("model_answer", "")).split())
            points = [" ".join(str(p).split()) for p in (q.get("key_points") or []) if str(p).strip()]
            cites = analysis._cites(q.get("citations", []), by_marker)
            if question and model_answer and cites:
                items.append({"question": question, "model_answer": model_answer,
                              "key_points": points, "citations": cites})

    items = items[:count]
    payload = {"kind": kind, "items": items,
               "provenance": gen.provenance if gen else None}
    set_id = _save(user_id, doc_ids, kind, topic, payload)
    payload["study_set_id"] = set_id
    return payload


def _save(user_id: str, doc_ids: list[str], kind: str, topic: str, payload: dict) -> str:
    set_id = str(uuid.uuid4())
    db.execute(
        """INSERT INTO study_sets (id, user_id, title, kind, doc_ids, payload_json)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (set_id, user_id, topic[:120], kind, json.dumps(doc_ids), json.dumps(payload)),
    )
    return set_id


def get_set(user_id: str, set_id: str) -> dict | None:
    row = db.query_one("SELECT * FROM study_sets WHERE id = ? AND user_id = ?",
                       (set_id, user_id))
    if row is None:
        return None
    payload = json.loads(row["payload_json"] or "{}")
    payload["study_set_id"] = row["id"]
    payload["created_at"] = row["created_at"]
    payload["topic"] = row["title"]
    return payload


def list_sets(user_id: str) -> list[dict]:
    rows = db.query(
        "SELECT id, kind, title, created_at FROM study_sets WHERE user_id = ? "
        "ORDER BY created_at DESC LIMIT 50", (user_id,))
    return [{"study_set_id": r["id"], "kind": r["kind"], "topic": r["title"],
             "created_at": r["created_at"]} for r in rows]


# ── Grading (F17) ────────────────────────────────────────────────────────────

_GRADE_SYSTEM = """You grade a learner's answer against the source excerpt.

Return JSON: {"score": <0.0-1.0>, "verdict": "correct|partial|incorrect",
"feedback": "<2 sentences>", "missing": ["<key point they omitted>"]}

Rules:
- Judge ONLY against the excerpt provided, never against your own knowledge.
- If the learner is right but phrased differently, that is correct.
- If the excerpt does not settle the question, say so in feedback and score 0.5.
- Be specific about what was missing. Do not be harsh about wording."""


def grade_short_answer(user_id: str, set_id: str, item_index: int, user_answer: str,
                       *, privacy_mode: bool = False) -> dict:
    payload = get_set(user_id, set_id)
    if not payload:
        return {"error": "Study set not found."}
    items = payload.get("items", [])
    if not (0 <= item_index < len(items)):
        return {"error": "Question not found."}
    item = items[item_index]

    chunk_ids = [c["chunk_id"] for c in item.get("citations", [])]
    excerpt = ""
    if chunk_ids:
        placeholders = ",".join("?" for _ in chunk_ids)
        rows = db.query(f"SELECT text FROM chunks WHERE id IN ({placeholders})", tuple(chunk_ids))
        excerpt = "\n\n".join(r["text"] for r in rows)

    parsed, _gen = providers.generate_json(
        _GRADE_SYSTEM,
        f"Excerpt:\n{excerpt}\n\nQuestion: {item['question']}\n"
        f"Model answer: {item.get('model_answer','')}\n"
        f"Key points: {', '.join(item.get('key_points', []))}\n\n"
        f"Learner's answer: {user_answer}",
        privacy_mode=privacy_mode, max_tokens=400,
    )
    parsed = parsed or {}
    score = analysis._clamp(parsed.get("score"))
    verdict = str(parsed.get("verdict", "")).lower()
    if verdict not in ("correct", "partial", "incorrect"):
        verdict = "correct" if score >= 0.8 else "partial" if score >= 0.4 else "incorrect"

    topic = _topic_of(item)
    db.execute(
        """INSERT INTO study_attempts (id, study_set_id, user_id, item_index, topic,
                                       user_answer, score, feedback)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (str(uuid.uuid4()), set_id, user_id, item_index, topic, user_answer, score,
         " ".join(str(parsed.get("feedback", "")).split())[:800]),
    )
    return {
        "score": score, "verdict": verdict,
        "feedback": " ".join(str(parsed.get("feedback", "")).split()),
        "missing": [str(m) for m in (parsed.get("missing") or [])][:5],
        "model_answer": item.get("model_answer", ""),
        "citations": item.get("citations", []),
    }


def record_mcq_attempt(user_id: str, set_id: str, item_index: int, chosen: int) -> dict:
    payload = get_set(user_id, set_id)
    if not payload:
        return {"error": "Study set not found."}
    items = payload.get("items", [])
    if not (0 <= item_index < len(items)):
        return {"error": "Question not found."}
    item = items[item_index]
    correct = int(item["correct_option_index"])
    is_right = (chosen == correct)

    db.execute(
        """INSERT INTO study_attempts (id, study_set_id, user_id, item_index, topic,
                                       user_answer, score, feedback)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (str(uuid.uuid4()), set_id, user_id, item_index, _topic_of(item),
         str(chosen), 1.0 if is_right else 0.0, ""),
    )
    return {
        "correct": is_right,
        "correct_option_index": correct,
        "explanation": item.get("explanation", ""),
        "citations": item.get("citations", []),
    }


_STOPWORDS = {
    "what", "which", "when", "where", "who", "whom", "whose", "why", "how",
    "the", "a", "an", "is", "are", "was", "were", "of", "for", "to", "in", "on",
    "and", "or", "does", "do", "did", "this", "that", "these", "those", "with",
    "under", "according", "policy", "document", "following", "state", "states",
}


def _topic_of(item: dict) -> str:
    """Cheap topic label from the question text — enough to group repeated
    mistakes without requiring another model call."""
    text = item.get("question") or item.get("front") or ""
    words = [w for w in re.findall(r"[a-z]+", text.lower())
             if w not in _STOPWORDS and len(w) > 3]
    return " ".join(words[:3]) or "general"


def weak_topics(user_id: str, limit: int = 8) -> list[dict]:
    """Topics the learner repeatedly gets wrong, worst first. Only topics with
    at least two attempts count, so one bad guess isn't treated as a weakness."""
    rows = db.query(
        """SELECT topic, COUNT(*) AS attempts, AVG(score) AS avg_score
           FROM study_attempts WHERE user_id = ? AND topic != ''
           GROUP BY topic HAVING attempts >= 2 AND avg_score < 0.7
           ORDER BY avg_score ASC, attempts DESC LIMIT ?""",
        (user_id, limit),
    )
    return [{"topic": r["topic"], "attempts": r["attempts"],
             "average_score": round(r["avg_score"], 2)} for r in rows]


def progress(user_id: str) -> dict:
    row = db.query_one(
        "SELECT COUNT(*) AS n, AVG(score) AS avg FROM study_attempts WHERE user_id = ?",
        (user_id,))
    return {
        "attempts": row["n"] if row else 0,
        "average_score": round(row["avg"], 2) if row and row["avg"] is not None else None,
        "weak_topics": weak_topics(user_id),
    }
