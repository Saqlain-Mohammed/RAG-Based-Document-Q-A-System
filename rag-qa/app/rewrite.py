"""
Query rewriting for retrieval (F07).

The rewritten query is used ONLY to search. The user's original question is
what gets displayed, stored in history, and sent to the answer prompt — spec
§F07 is explicit that rewriting must improve retrieval without changing what
the user asked.

Two hard rules follow from that:
  - the rewrite may only use nouns/subjects already present in the conversation;
    it must not introduce facts, and the prompt says so explicitly
  - any failure (provider down, unparseable output, suspicious expansion) falls
    back to the original question rather than erroring
"""

from __future__ import annotations

import re

# Short, context-dependent questions are the ones worth rewriting. A long,
# self-contained question already retrieves well and rewriting risks drift.
_MAX_WORDS_FOR_REWRITE = 12

_FOLLOWUP_MARKERS = re.compile(
    r"^\s*(and|what about|how about|why|who|when|where|which|is it|does it|do they|"
    r"are they|that|those|these|it|they|them|the same|also|then)\b", re.I)

_PRONOUNS = re.compile(r"\b(it|its|they|them|their|that|those|these|this|the same|there)\b", re.I)

_SYSTEM = """You rewrite a user's follow-up question into a standalone search query.

Strict rules:
- Use ONLY information already present in the conversation and the question.
- Do NOT add facts, names, dates, numbers, or requirements that were not stated.
- Do NOT answer the question.
- Resolve pronouns and implicit references using the conversation.
- Keep it short: one line, ideally under 20 words.
- If the question is already self-contained, return it unchanged.

Return JSON: {"query": "<rewritten search query>"}"""


def needs_rewrite(question: str, conversation_context: str) -> bool:
    """Only rewrite when there is context to resolve against AND the question
    looks dependent on it."""
    if not conversation_context.strip():
        return False
    text = (question or "").strip()
    if not text:
        return False
    if len(text.split()) > _MAX_WORDS_FOR_REWRITE:
        return False
    return bool(_FOLLOWUP_MARKERS.search(text) or _PRONOUNS.search(text))


def _is_plausible(rewritten: str, original: str) -> bool:
    """Guard against a model that ignored the instructions and answered the
    question or invented detail. A rewrite that balloons in length is treated as
    drift and rejected."""
    if not rewritten or len(rewritten) > 300:
        return False
    words = rewritten.split()
    if not (1 <= len(words) <= 40):
        return False
    # A rewrite far longer than the original plus its context cue is suspicious.
    if len(words) > max(len(original.split()) * 6, 25):
        return False
    return True


def rewrite(question: str, conversation_context: str, *, privacy_mode: bool = False) -> str:
    """Returns a search query. Always safe to call: returns the original
    question when rewriting is unnecessary, fails, or looks untrustworthy."""
    if not needs_rewrite(question, conversation_context):
        return question

    try:
        from app import providers
        parsed, _gen = providers.generate_json(
            _SYSTEM,
            f"Conversation so far:\n{conversation_context}\n\nFollow-up question: {question}",
            privacy_mode=privacy_mode,
            max_tokens=120,
        )
        if not parsed:
            return question
        candidate = str(parsed.get("query", "") or "").strip()
        return candidate if _is_plausible(candidate, question) else question
    except Exception:
        # Spec §F07: if rewriting fails, the original question must still work.
        return question
