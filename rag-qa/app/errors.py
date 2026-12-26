"""
Stable, machine-readable error codes (spec §7.3).

The browser gets a safe `code` + `message`; diagnostic detail stays in server
logs. The frontend branches on `code`, never on message text, so wording can
change without breaking the UI.
"""

from fastapi import HTTPException


class AppError(HTTPException):
    def __init__(self, status_code: int, code: str, message: str, **extra):
        super().__init__(status_code=status_code, detail={"code": code, "message": message, **extra})
        self.code = code
        self.message = message


# ── Auth / ownership ─────────────────────────────────────────────────────────
def auth_required(msg: str = "You need to sign in to continue.") -> AppError:
    return AppError(401, "AUTH_REQUIRED", msg)


def forbidden(msg: str = "You do not have access to this resource.") -> AppError:
    return AppError(403, "FORBIDDEN", msg)


# ── Documents ────────────────────────────────────────────────────────────────
def document_not_found(msg: str = "Document not found.") -> AppError:
    return AppError(404, "DOCUMENT_NOT_FOUND", msg)


def document_not_ready(status: str) -> AppError:
    return AppError(
        409, "DOCUMENT_NOT_READY",
        f"This document is not ready to be queried yet (status: {status}).",
        status=status,
    )


def document_limit_exceeded(limit: int) -> AppError:
    return AppError(
        400, "DOCUMENT_LIMIT_EXCEEDED",
        f"You can select at most {limit} documents for a single question.",
        limit=limit,
    )


def empty_document_text() -> AppError:
    return AppError(
        422, "EMPTY_DOCUMENT_TEXT",
        "No readable text found. Try a sharper photo of printed text or a text-based PDF.",
    )


def ocr_unavailable(detail: str = "") -> AppError:
    return AppError(
        503, "OCR_UNAVAILABLE",
        "This PDF appears to be scanned, but the OCR engine (Tesseract) is not "
        "available. Install Tesseract to process scanned documents.",
    )


def processing_failed(msg: str = "The document could not be processed.") -> AppError:
    return AppError(422, "PROCESSING_FAILED", msg)


# ── Generation / providers ───────────────────────────────────────────────────
def ollama_unavailable() -> AppError:
    return AppError(
        503, "OLLAMA_UNAVAILABLE",
        "The local AI service (Ollama) is not reachable. Start Ollama and try again.",
    )


def local_model_missing(model: str) -> AppError:
    return AppError(
        503, "LOCAL_MODEL_MISSING",
        f"The local model '{model}' is not installed. Run: ollama pull {model}",
        model=model,
    )


def openrouter_unavailable(msg: str = "The online AI provider is unavailable.") -> AppError:
    return AppError(503, "OPENROUTER_UNAVAILABLE", msg)


def rate_limited() -> AppError:
    return AppError(
        429, "RATE_LIMITED",
        "The AI provider is rate-limiting requests. Wait a moment and try again.",
    )


def no_relevant_evidence() -> AppError:
    return AppError(
        200, "NO_RELEVANT_EVIDENCE",
        "No passage in the selected documents was relevant enough to answer this question.",
    )


def generation_cancelled() -> AppError:
    return AppError(499, "GENERATION_CANCELLED", "Generation was cancelled.")
