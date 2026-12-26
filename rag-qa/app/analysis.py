"""
Document intelligence built on top of retrieval:
  F08 suggested questions
  F09 automatic classification
  F10 comparison
  F11 structured extraction
  F16 timeline generation

All five share one shape — sample chunks, ask the model for strict JSON, then
map every claim back to a real chunk so it carries a citation. `_cite` is the
piece that enforces the product's central rule: a value the model produced but
cannot be tied to retrieved text is downgraded to `uncertain` rather than
presented as fact.
"""

from __future__ import annotations

import json
import re
import uuid
from datetime import date

from app import db, providers, rag, schemas, vectorstore

# ── shared helpers ───────────────────────────────────────────────────────────

def _sample_chunks(doc_id: str, limit: int = 14) -> list[dict]:
    """Representative coverage: beginning, middle and end (spec §F08.1)."""
    return rag.retrieve_broad([doc_id], per_document=limit)


def _chunk_index(chunks: list[dict]) -> dict[int, dict]:
    return {i: c for i, c in enumerate(chunks, start=1)}


def _cite(marker, chunks_by_marker: dict[int, dict]) -> dict | None:
    """Resolve a model-supplied [n] marker to a real chunk.

    Returning None for an unknown marker is deliberate: it forces callers to
    treat an uncitable claim as unverified instead of inventing provenance.
    """
    try:
        m = int(str(marker).strip().strip("[]"))
    except (TypeError, ValueError):
        return None
    c = chunks_by_marker.get(m)
    if c is None:
        return None
    return {
        "document_id": c["doc_id"],
        "doc_id": c["doc_id"],
        "doc_name": c["doc_name"],
        "page_number": c["page_number"],
        "chunk_id": c["chunk_id"],
    }


def _cites(markers, chunks_by_marker: dict[int, dict]) -> list[dict]:
    if not isinstance(markers, list):
        markers = [markers]
    out = []
    seen = set()
    for m in markers:
        c = _cite(m, chunks_by_marker)
        if c and c["chunk_id"] not in seen:
            seen.add(c["chunk_id"])
            out.append(c)
    return out


def _numbered_context(chunks: list[dict]) -> str:
    return "\n\n---\n\n".join(
        f"[{i}] ({c['doc_name']}, page {c['page_number']})\n{c['text']}"
        for i, c in enumerate(chunks, start=1)
    )


def _clamp(v, lo=0.0, hi=1.0) -> float:
    try:
        return max(lo, min(hi, float(v)))
    except (TypeError, ValueError):
        return 0.0


# ── F09 classification ───────────────────────────────────────────────────────

_CLASSIFY_SYSTEM = """You identify what kind of document an excerpt comes from.

Choose exactly one type from this list:
""" + "\n".join(f"- {t}: {schemas.TYPE_HINTS[t]}" for t in schemas.TYPE_HINTS) + """
- unknown: it does not clearly fit any of the above

Return JSON: {"document_type": "<type>", "confidence": <0.0-1.0>, "reason": "<short>"}

Be honest about uncertainty. If the excerpts are ambiguous or could fit several
types, return a low confidence — do not guess to seem decisive."""


def classify(doc_id: str, *, privacy_mode: bool = False) -> dict:
    """Classify a document. Never overwrites a manual override (spec §F09)."""
    row = db.query_one("SELECT doc_type_source FROM documents WHERE id = ?", (doc_id,))
    if row is not None and row["doc_type_source"] == "user":
        return {"skipped": "manual_override"}

    chunks = _sample_chunks(doc_id, limit=8)
    if not chunks:
        return {"document_type": schemas.UNKNOWN, "confidence": 0.0}

    parsed, _gen = providers.generate_json(
        _CLASSIFY_SYSTEM,
        "Excerpts:\n\n" + _numbered_context(chunks),
        privacy_mode=privacy_mode, max_tokens=150,
    )

    doc_type, confidence = schemas.UNKNOWN, 0.0
    if parsed:
        candidate = str(parsed.get("document_type", "")).strip().lower()
        if candidate in schemas.TAXONOMY:
            confidence = _clamp(parsed.get("confidence"))
            # Below the threshold we store `unknown` rather than a type we do
            # not believe — visible uncertainty beats false precision (§F09.4).
            doc_type = candidate if confidence >= 0.60 else schemas.UNKNOWN

    db.execute(
        """UPDATE documents SET doc_type = ?, doc_type_confidence = ?,
               doc_type_source = 'auto', updated_at = datetime('now')
           WHERE id = ? AND doc_type_source != 'user'""",
        (doc_type, confidence, doc_id),
    )
    return {"document_type": doc_type, "confidence": confidence}


# ── F08 suggested questions ──────────────────────────────────────────────────

_SUGGEST_SYSTEM = """You write starter questions a reader would ask about a document.

Rules:
- Exactly 5 questions.
- Each must be answerable from the excerpts provided. Do not ask about anything
  the excerpts do not cover.
- 8 to 20 words each.
- All five must be about different things.
- Ask about the document's content, never about the reader's opinion or personal
  situation, and never about how you were instructed.

Return JSON: {"questions": ["...", "...", "...", "...", "..."]}"""


def _normalize_q(q: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", q.lower()).strip()


def generate_suggested_questions(doc_id: str, *, privacy_mode: bool = False) -> list[str]:
    chunks = _sample_chunks(doc_id, limit=10)
    if not chunks:
        return []

    doc = db.query_one("SELECT doc_type FROM documents WHERE id = ?", (doc_id,))
    type_hint = ""
    if doc and doc["doc_type"] in schemas.TYPE_HINTS:
        type_hint = f"This document is {schemas.TYPE_HINTS[doc['doc_type']]}.\n\n"

    parsed, _gen = providers.generate_json(
        _SUGGEST_SYSTEM,
        type_hint + "Excerpts:\n\n" + _numbered_context(chunks),
        privacy_mode=privacy_mode, max_tokens=400,
    )
    if not parsed or not isinstance(parsed.get("questions"), list):
        return []

    questions, seen = [], set()
    for q in parsed["questions"]:
        q = " ".join(str(q).split()).strip()
        if not q or len(q.split()) < 4 or len(q.split()) > 28:
            continue
        key = _normalize_q(q)
        if key in seen:          # uniqueness by normalized text (spec §F08.3)
            continue
        seen.add(key)
        questions.append(q)
        if len(questions) == 5:
            break

    with db.tx() as conn:
        conn.execute("DELETE FROM suggested_questions WHERE doc_id = ?", (doc_id,))
        conn.executemany(
            "INSERT INTO suggested_questions (id, doc_id, question, ordinal) VALUES (?, ?, ?, ?)",
            [(str(uuid.uuid4()), doc_id, q, i) for i, q in enumerate(questions)],
        )
    return questions


def get_suggested_questions(doc_id: str) -> list[str]:
    rows = db.query(
        "SELECT question FROM suggested_questions WHERE doc_id = ? ORDER BY ordinal", (doc_id,)
    )
    return [r["question"] for r in rows]


# ── F11 structured extraction ────────────────────────────────────────────────

_EXTRACT_SYSTEM = """You extract specific fields from document excerpts.

For every requested field return:
  value    - what the excerpts say, or "" if absent
  status   - "found" if the excerpts clearly state it,
             "uncertain" if the excerpts only hint at it,
             "not_found" if the excerpts do not contain it
  citations- the [n] markers of the excerpts supporting the value
  confidence - 0.0 to 1.0

Rules:
- NEVER guess. A field absent from the excerpts is "not_found" with value "".
- Never infer a value from general knowledge or from what is typical.
- Every "found" field must cite at least one marker.
- Copy values as the document states them; do not rephrase or normalise.

Return JSON: {"fields": {"<field_name>": {"value": ..., "status": ..., "citations": [n], "confidence": x}}}"""

_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DATE_PATTERNS = [
    (re.compile(r"\b(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})\b", re.I), "dmy"),
    (re.compile(r"\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})\b", re.I), "mdy"),
    (re.compile(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b"), "ymd"),
    (re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b"), "dmy_slash"),
]
_MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"], start=1)}


def normalize_date(text: str) -> str | None:
    """Best-effort ISO normalisation. Returns None when the text cannot be
    resolved confidently — the original wording is always kept alongside
    (spec §F11: retain the original cited wording)."""
    if not text:
        return None
    t = text.strip()
    if _ISO_DATE.match(t):
        return t
    for pattern, kind in _DATE_PATTERNS:
        m = pattern.search(t)
        if not m:
            continue
        try:
            if kind == "dmy":
                d, mon, y = int(m.group(1)), _MONTHS[m.group(2).lower()], int(m.group(3))
            elif kind == "mdy":
                mon, d, y = _MONTHS[m.group(1).lower()], int(m.group(2)), int(m.group(3))
            elif kind == "ymd":
                y, mon, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
            else:
                # Ambiguous between d/m/y and m/d/y; only accept when the first
                # number cannot be a month, otherwise refuse rather than guess.
                a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
                if a > 12:
                    d, mon = a, b
                else:
                    return None
            return date(y, mon, d).isoformat()
        except (ValueError, KeyError):
            return None
    return None


def extract(doc_id: str, *, privacy_mode: bool = False, schema_key: str = "") -> dict:
    doc = db.query_one("SELECT doc_type FROM documents WHERE id = ?", (doc_id,))
    doc_type = (doc["doc_type"] if doc else schemas.UNKNOWN)
    schema = schemas.schema_for(doc_type)
    key = schema_key or schemas.schema_key_for(doc_type)

    chunks = _sample_chunks(doc_id, limit=16)
    if not chunks:
        return {"schema": key, "fields": []}
    by_marker = _chunk_index(chunks)

    field_spec = "\n".join(
        f"- {f['field']}: {f['desc']}" + (" (a list of short strings)" if f.get("list") else "")
        for f in schema
    )
    parsed, _gen = providers.generate_json(
        _EXTRACT_SYSTEM,
        f"Fields to extract:\n{field_spec}\n\nExcerpts:\n\n{_numbered_context(chunks)}",
        privacy_mode=privacy_mode, max_tokens=1800,
    )
    raw = (parsed or {}).get("fields", {}) or {}
    if not isinstance(raw, dict):
        raw = {}

    results = []
    for f in schema:
        item = raw.get(f["field"]) or {}
        if not isinstance(item, dict):
            item = {}
        value = item.get("value", "")
        if isinstance(value, list):
            value = "\n".join(str(v).strip() for v in value if str(v).strip())
        value = str(value or "").strip()

        status = str(item.get("status", "")).lower()
        if status not in ("found", "not_found", "uncertain"):
            status = "found" if value else "not_found"
        if not value:
            status = "not_found"

        citations = _cites(item.get("citations", []), by_marker)
        # A value with no resolvable citation is not evidence — downgrade it
        # rather than presenting an uncited claim as found.
        if status == "found" and not citations:
            status = "uncertain"

        confidence = _clamp(item.get("confidence"))
        if status == "not_found":
            confidence = 0.0

        iso = normalize_date(value) if "date" in f["field"] or "deadline" in f["field"] else None

        results.append({
            "field": f["field"],
            "label": f["label"],
            "value": value,
            "value_iso": iso,
            "status": status,
            "confidence": confidence,
            "citations": citations,
        })

    with db.tx() as conn:
        conn.execute("DELETE FROM extractions WHERE doc_id = ? AND schema_key = ?", (doc_id, key))
        conn.executemany(
            """INSERT INTO extractions (id, doc_id, schema_key, field, value, found,
                                        confidence, chunk_id, page_start, quote)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            [(str(uuid.uuid4()), doc_id, key, r["field"], r["value"], r["status"],
              r["confidence"],
              r["citations"][0]["chunk_id"] if r["citations"] else "",
              r["citations"][0]["page_number"] if r["citations"] else 0,
              r["value"][:500])
             for r in results],
        )
    return {"schema": key, "document_type": doc_type, "fields": results}


def get_extractions(doc_id: str) -> dict:
    rows = db.query(
        "SELECT * FROM extractions WHERE doc_id = ? ORDER BY rowid", (doc_id,)
    )
    if not rows:
        return {"schema": None, "fields": []}
    labels = {f["field"]: f["label"] for s in schemas.EXTRACTION_SCHEMAS.values() for f in s}
    labels.update({f["field"]: f["label"] for f in schemas.GENERIC_SCHEMA})
    return {
        "schema": rows[0]["schema_key"],
        "fields": [{
            "field": r["field"],
            "label": labels.get(r["field"], r["field"].replace("_", " ").title()),
            "value": r["value"],
            "user_value": r["user_value"],
            # The user's correction wins for display, but the model's original
            # value is preserved beside it and never overwritten (spec §F11).
            "effective_value": r["user_value"] if r["user_value"] is not None else r["value"],
            "edited": r["user_value"] is not None,
            "status": r["found"],
            "confidence": r["confidence"],
            "citations": ([{"chunk_id": r["chunk_id"], "page_number": r["page_start"]}]
                          if r["chunk_id"] else []),
        } for r in rows],
    }


def edit_extraction(doc_id: str, field: str, user_value: str | None) -> None:
    db.execute(
        "UPDATE extractions SET user_value = ? WHERE doc_id = ? AND field = ?",
        (user_value, doc_id, field),
    )


# ── F16 timeline ─────────────────────────────────────────────────────────────

# Chunks are pre-filtered by regex before semantic search, so pages containing
# dates are never missed just because they embed poorly (spec §F16.1).
_DATE_HINT = re.compile(
    r"\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\b"
    r"|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b"
    r"|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}/\d{1,2}/\d{4}\b"
    r"|\bwithin\s+\d+\s+(?:days?|weeks?|months?)\b"
    r"|\b(?:deadline|due|expires?|effective|valid until|no later than|by the end of)\b",
    re.I)

_TIMELINE_SYSTEM = """You extract dated events from document excerpts.

For each event return:
  date_text   - the date exactly as written in the document
  date        - ISO YYYY-MM-DD if the date is explicit and unambiguous, else ""
  title       - a short name for the event
  description - one sentence on what happens
  status      - "dated" if an explicit calendar date,
                "relative" if expressed relative to something ("within 30 days"),
                "ambiguous" if a date is implied but cannot be pinned down
  citations   - the [n] markers supporting it

Rules:
- Only include events actually stated in the excerpts.
- Never convert a relative date into a calendar date. Keep it as "relative".
- Never guess a year that is not written.
- Every event must cite at least one marker.

Return JSON: {"events": [ ... ]}"""


def generate_timeline(doc_ids: list[str], *, privacy_mode: bool = False) -> list[dict]:
    candidates: list[dict] = []
    for doc_id in doc_ids:
        rows = db.query(
            """SELECT c.id, c.doc_id, c.page_number, c.chunk_index, c.text, d.name AS doc_name
               FROM chunks c JOIN documents d ON d.id = c.doc_id
               WHERE c.doc_id = ? ORDER BY c.chunk_index""",
            (doc_id,),
        )
        hits = [{
            "chunk_id": r["id"], "doc_id": r["doc_id"], "doc_name": r["doc_name"],
            "page_number": r["page_number"], "text": r["text"], "score": 1.0,
        } for r in rows if _DATE_HINT.search(r["text"])]
        # Fall back to broad coverage when no chunk matches the regex, so a
        # document phrasing dates unusually still gets a chance.
        candidates.extend(hits or rag.retrieve_broad([doc_id], per_document=8))

    if not candidates:
        return []
    candidates = candidates[:24]
    by_marker = _chunk_index(candidates)

    parsed, _gen = providers.generate_json(
        _TIMELINE_SYSTEM, "Excerpts:\n\n" + _numbered_context(candidates),
        privacy_mode=privacy_mode, max_tokens=2000,
    )
    raw = (parsed or {}).get("events", []) or []

    events, seen = [], set()
    for e in raw:
        if not isinstance(e, dict):
            continue
        title = " ".join(str(e.get("title", "")).split())[:200]
        date_text = " ".join(str(e.get("date_text", "")).split())[:120]
        if not title:
            continue

        citations = _cites(e.get("citations", []), by_marker)
        if not citations:          # every event must be traceable (spec §F16)
            continue

        status = str(e.get("status", "")).lower()
        if status not in ("dated", "relative", "ambiguous"):
            status = "dated" if e.get("date") else "ambiguous"

        iso = ""
        if status == "dated":
            iso = str(e.get("date") or "").strip()
            if not _ISO_DATE.match(iso):
                iso = normalize_date(date_text) or ""
            if not iso:
                status = "ambiguous"   # claimed dated but unresolvable

        key = (_normalize_q(title), iso or _normalize_q(date_text))
        if key in seen:                 # deduplicate equivalent events (§F16.5)
            continue
        seen.add(key)

        events.append({
            "date": iso,
            "date_text": date_text,
            "title": title,
            "description": " ".join(str(e.get("description", "")).split())[:400],
            "status": status,
            "citations": citations,
        })

    # Dated events chronologically; undated ones kept separate, after them.
    dated = sorted([e for e in events if e["status"] == "dated"], key=lambda x: x["date"])
    undated = [e for e in events if e["status"] != "dated"]

    doc_key = doc_ids[0] if len(doc_ids) == 1 else None
    if doc_key:
        with db.tx() as conn:
            conn.execute("DELETE FROM timeline_events WHERE doc_id = ?", (doc_key,))
            conn.executemany(
                """INSERT INTO timeline_events (id, doc_id, date_iso, raw_text, title,
                                                description, kind, chunk_id, page_start)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [(str(uuid.uuid4()), doc_key, e["date"], e["date_text"], e["title"],
                  e["description"], e["status"], e["citations"][0]["chunk_id"],
                  e["citations"][0]["page_number"]) for e in dated + undated],
            )
    return dated + undated


# ── F10 comparison ───────────────────────────────────────────────────────────

_COMPARE_SYSTEM = """You compare documents using only the excerpts provided.

For each topic return:
  topic            - what is being compared
  status           - "same" if the documents agree,
                     "different" if they state different things,
                     "only_in_one" if only some documents cover it
  document_values  - one entry per document: its id, what it says, and citations

Rules:
- If a document does not cover a topic, its value must be exactly "not found".
  Never infer what it would probably say.
- Every non-"not found" value must cite at least one marker from THAT document.
- Do not invent topics the excerpts do not support.
- Prefer topics where the documents genuinely differ; those are most useful.

Return JSON:
{"summary": "...", "items": [{"topic": "...", "status": "...",
 "document_values": [{"document_id": "...", "value": "...", "citations": [n]}]}]}"""


def compare(doc_ids: list[str], *, comparison_type: str = "general",
            criteria: list[str] | None = None, privacy_mode: bool = False) -> dict:
    chunks: list[dict] = []
    for doc_id in doc_ids:
        chunks.extend(rag.retrieve_broad([doc_id], per_document=10))
    if not chunks:
        return {"summary": "", "items": []}
    by_marker = _chunk_index(chunks)

    names = {}
    for c in chunks:
        names[c["doc_id"]] = c["doc_name"]
    roster = "\n".join(f"- {did}: {name}" for did, name in names.items())

    # Each mode is a genuinely different question to ask of the same excerpts —
    # the UI offers them as distinct options, so they must not collapse back
    # into the same prompt.
    _INSTRUCTIONS = {
        "differences": (
            "Report only topics where the documents differ. Skip anything they "
            "agree on — a topic with identical values across documents is not "
            "worth listing here."
        ),
        "similarities": (
            "Report only topics where the documents agree. Skip anything they "
            "disagree on. Agreement must be substantive, not both merely "
            "mentioning the same word."
        ),
        "contradictions": (
            "Report only direct contradictions: topics where the documents make "
            "claims that cannot both be true (conflicting figures, dates, "
            "obligations or conclusions). A topic one document simply omits is "
            "not a contradiction — leave it out."
        ),
        "version": (
            "These are versions of the same content. Identify what changed in "
            "meaning between them, not formatting differences."
        ),
        "gaps": (
            "Report only coverage gaps: topics that some documents address "
            "substantively and at least one other does not cover at all. The "
            "point is to show what is missing from which document."
        ),
    }

    if comparison_type == "criteria" and criteria:
        instruction = ("Compare the documents on exactly these criteria:\n"
                       + "\n".join(f"- {c}" for c in criteria))
    else:
        instruction = _INSTRUCTIONS.get(
            comparison_type,
            "Identify the most important similarities, differences and contradictions.",
        )

    parsed, gen = providers.generate_json(
        _COMPARE_SYSTEM,
        f"{instruction}\n\nDocuments:\n{roster}\n\nExcerpts:\n\n{_numbered_context(chunks)}",
        privacy_mode=privacy_mode, max_tokens=2500,
    )
    raw = parsed or {}

    items = []
    for it in raw.get("items", []) or []:
        if not isinstance(it, dict):
            continue
        topic = " ".join(str(it.get("topic", "")).split())[:200]
        if not topic:
            continue

        values = []
        for dv in it.get("document_values", []) or []:
            if not isinstance(dv, dict):
                continue
            did = str(dv.get("document_id", "")).strip()
            if did not in names:
                continue
            value = " ".join(str(dv.get("value", "")).split())[:600]
            found = bool(value) and value.strip().lower() not in ("not found", "n/a", "none")
            cites = [c for c in _cites(dv.get("citations", []), by_marker) if c["doc_id"] == did]
            if found and not cites:
                # A claim about a document that cites nothing from that document
                # is not evidence — report it as not found rather than assert it.
                found, value = False, "not found"
            values.append({
                "document_id": did,
                "doc_name": names[did],
                "value": value if found else "not found",
                "found": found,
                "citations": cites,
            })

        # Ensure every selected document appears, so an absence is visible.
        for did, name in names.items():
            if not any(v["document_id"] == did for v in values):
                values.append({"document_id": did, "doc_name": name,
                               "value": "not found", "found": False, "citations": []})

        status = str(it.get("status", "")).lower()
        found_count = sum(1 for v in values if v["found"])
        if found_count == 0:
            continue
        if status not in ("same", "different", "only_in_one"):
            status = "only_in_one" if found_count < len(names) else "different"
        elif found_count < len(names):
            status = "only_in_one"

        items.append({"topic": topic, "status": status, "document_values": values})

    return {
        "summary": " ".join(str(raw.get("summary", "")).split())[:1500],
        "items": items,
        "documents": [{"document_id": d, "name": n} for d, n in names.items()],
        "comparison_type": comparison_type,
        "criteria": criteria or [],
        "provider": gen.provider if gen else None,
        "provenance": gen.provenance if gen else None,
    }


def save_comparison(user_id: str, doc_ids: list[str], result: dict) -> str:
    cid = str(uuid.uuid4())
    db.execute(
        """INSERT INTO comparisons (id, user_id, mode, criteria, doc_ids, doc_names, result_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (cid, user_id, result.get("comparison_type", "general"),
         json.dumps(result.get("criteria", [])), json.dumps(doc_ids),
         json.dumps([d["name"] for d in result.get("documents", [])]),
         json.dumps(result)),
    )
    return cid
