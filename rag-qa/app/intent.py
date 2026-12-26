"""
Question intent detection (F13).

Why this exists beyond routing: the relevance gate in rag.py is only meaningful
for *factual lookup* questions. A request like "summarise every section in
detail" is a legitimate question whose embedding matches document text poorly —
measured at 0.415 against this corpus, which sits between two genuinely
off-topic queries (0.381 and 0.426). No similarity threshold can separate those
cases, so intent has to.

Detection follows spec §F13:
  1. deterministic keyword/pattern hints first (free, instant, no provider call)
  2. low-cost classifier prompt only when the patterns are inconclusive
  3. confidence < 0.60 falls back to question_answer
  4. an explicit UI mode always wins over automatic detection
"""

from __future__ import annotations

import re

QUESTION_ANSWER = "question_answer"
SUMMARY = "summary"
COMPARE = "compare"
STRUCTURED_EXTRACTION = "structured_extraction"
TIMELINE = "timeline"
STUDY_GENERATE = "study_generate"
STUDY_GRADE = "study_grade"
UNKNOWN = "unknown"

VALID_INTENTS = {
    QUESTION_ANSWER, SUMMARY, COMPARE, STRUCTURED_EXTRACTION,
    TIMELINE, STUDY_GENERATE, STUDY_GRADE, UNKNOWN,
}

MIN_CONFIDENCE = 0.60

# Ordered: the first pattern that matches wins, so more specific intents are
# listed before broader ones.
_PATTERNS: list[tuple[str, re.Pattern]] = [
    (STUDY_GENERATE, re.compile(
        r"\b(mcqs?|multiple[- ]choice|flash ?cards?|quiz me|make a quiz|create a quiz|"
        r"practice questions?|test me|study questions?|revision questions?)\b", re.I)),
    (STUDY_GRADE, re.compile(
        r"\b(grade|mark|score|check) (my|these|this) (answers?|responses?|quiz|attempt)\b", re.I)),
    (TIMELINE, re.compile(
        r"\b(timelines?|chronolog\w*)\b"
        r"|\b(list|show|find|extract|what are)\b[^?]{0,40}\b(deadlines?|dates?|due dates?|"
        r"milestones?|key events?|important dates?)\b", re.I)),
    (COMPARE, re.compile(
        r"\b(compare|comparison|contrast|differences? between|versus|vs\.?|"
        r"what changed|diff between|side by side)\b", re.I)),
    (STRUCTURED_EXTRACTION, re.compile(
        r"\b(extract|pull out|structured (data|fields?)|as (json|a table)|"
        r"fill (in|out) the fields?|list all the fields?)\b", re.I)),
    (SUMMARY, re.compile(
        r"\b(summar(y|ise|ize|ising|izing)|tl;?dr|overview|"
        r"what(?:'s| is) (?:this|the) (?:document|file|pdf|paper|article|report|research|project) about|"
        r"(?:explain|describe|walk me through|tell me about|summarise|summarize) (?:this|the|each|these|my|entire|whole|uploaded|given) (?:whole |entire |research )?(?:documents?|files?|pdfs?|papers?|article|report|research|project)|"
        r"what (?:does|do) (?:this|the|these) (?:paper|document|pdf|report|files) (?:say|discuss|cover|contain)|"
        r"what is this about|page by page|section by section|"
        r"give me the gist|main points?|key (points?|takeaways?)|brief me)\b", re.I)),
]

# A plain interrogative sentence with no special-intent keywords is a factual
# lookup. Recognising these deterministically matters for latency: the classifier
# is an LLM round-trip, and for an ordinary question it can only ever return the
# default (question_answer), so calling it would add a blocking request before
# streaming can begin without changing the outcome.
_PLAIN_QUESTION = re.compile(
    r"^\s*(what|who|whom|whose|when|where|why|how|which|is|are|was|were|do|does|did|"
    r"can|could|should|would|will|has|have|had|list|tell me|explain|define)\b", re.I)


_CLASSIFIER_SYSTEM = """You classify what a user wants to do with their documents.

Return JSON: {"intent": "<intent>", "confidence": <0.0-1.0>}

Valid intents:
- question_answer: a specific factual question about the content
- summary: wants a condensed overview of the document or a section
- compare: wants similarities/differences between documents
- structured_extraction: wants specific fields pulled out as structured data
- timeline: wants dates, deadlines, or events in chronological order
- study_generate: wants quiz questions, flashcards, or practice material
- study_grade: wants their answers evaluated
- unknown: does not fit any of the above

Judge only the user's request. Do not answer it."""


def detect(question: str, *, explicit_mode: str | None = None,
           privacy_mode: bool = False, use_llm: bool = True) -> dict:
    """Returns {intent, confidence, source}.

    `source` is 'explicit' | 'pattern' | 'classifier' | 'fallback' so the UI can
    show how the mode was chosen and the caller can tell a confident detection
    from a default.
    """
    # 4. Explicit UI selection always wins.
    if explicit_mode and explicit_mode in VALID_INTENTS:
        return {"intent": explicit_mode, "confidence": 1.0, "source": "explicit"}

    text = (question or "").strip()
    if not text:
        return {"intent": QUESTION_ANSWER, "confidence": 0.0, "source": "fallback"}

    # 1. Deterministic patterns.
    for intent, pattern in _PATTERNS:
        if pattern.search(text):
            return {"intent": intent, "confidence": 0.9, "source": "pattern"}

    # 1b. No special-intent keyword and it reads as an ordinary question ->
    # question_answer without a provider call. The classifier could only agree,
    # so spending a round-trip here would delay every normal answer for nothing.
    if _PLAIN_QUESTION.search(text) or text.rstrip().endswith("?"):
        return {"intent": QUESTION_ANSWER, "confidence": 0.8, "source": "pattern"}

    # 2. Classifier fallback, only for genuinely ambiguous phrasing. Skipped
    # under Privacy Mode when no local provider is reachable — a failed
    # classification must never block a normal answer.
    if use_llm:
        try:
            from app import providers
            parsed, _gen = providers.generate_json(
                _CLASSIFIER_SYSTEM, f"User request: {text}",
                privacy_mode=privacy_mode, max_tokens=60,
            )
            if parsed and parsed.get("intent") in VALID_INTENTS:
                confidence = float(parsed.get("confidence", 0) or 0)
                # 3. Low confidence -> plain question answering.
                if confidence >= MIN_CONFIDENCE:
                    return {"intent": parsed["intent"], "confidence": confidence,
                            "source": "classifier"}
        except Exception:
            # Spec §F13: wrong or failed classification must not block an answer.
            pass

    return {"intent": QUESTION_ANSWER, "confidence": 0.5, "source": "fallback"}


# Intents that ask about the document as a whole rather than looking up a
# specific fact. For these, top-k similarity is the wrong retrieval strategy and
# the relevance gate does not apply.
BROAD_INTENTS = {SUMMARY, COMPARE, TIMELINE, STRUCTURED_EXTRACTION, STUDY_GENERATE}


def is_broad(intent: str) -> bool:
    return intent in BROAD_INTENTS
