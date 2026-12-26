"""
LLM provider abstraction (spec §5, F18).

The rest of the application calls `generate()` / `generate_stream()` and never
talks to OpenRouter or Ollama directly — spec §3.1.3 requires exactly one
provider interface so that RAG orchestration contains no provider-specific
branching.

Selection rules (spec §5.2):
  ollama      -> local endpoint only, never falls back to cloud
  openrouter  -> cloud only, readable error if unavailable
  auto        -> OpenRouter first (only with a key configured); on network
                 failure / 429 / 5xx / unavailability, fall back to Ollama once
  Privacy Mode overrides all of the above and forces `ollama`, so document
  content never reaches an external service.

Every result carries the provider and model that actually served it, so the UI
can honestly state "Generated locally with Ollama" vs "Generated using
OpenRouter" (spec §5.2.4).
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field

import httpx
import openai
from openai import OpenAI

from app import errors
from app.config import (
    DEFAULT_CHAT_MODEL,
    FREE_CHAT_MODELS,
    LLM_PROVIDER,
    OLLAMA_BASE_URL,
    OLLAMA_MODEL,
    OPENROUTER_API_KEY,
    OPENROUTER_BASE_URL,
    OPENROUTER_MODEL,
)

OPENROUTER = "openrouter"
OLLAMA = "ollama"


@dataclass
class Generation:
    text: str
    provider: str
    model: str
    usage: dict = field(default_factory=dict)

    @property
    def provenance(self) -> str:
        return (
            "Generated locally with Ollama"
            if self.provider == OLLAMA
            else "Generated using OpenRouter"
        )


class ProviderError(Exception):
    """Internal signal that one provider failed; `retryable` marks the failures
    that justify an `auto`-mode fallback to the other provider."""

    def __init__(self, provider: str, code: str, message: str, *, retryable: bool):
        self.provider = provider
        self.code = code
        self.message = message
        self.retryable = retryable
        super().__init__(message)


_openrouter_client: OpenAI | None = None
_ollama_client: OpenAI | None = None


# The SDK retries 429/5xx twice with exponential backoff by default. That is
# the wrong behaviour here: in `auto` mode a rate-limited cloud provider should
# fail over to the local one immediately rather than stalling the request (and
# the user's stream) for tens of seconds first. Fallback is our retry strategy.
_REQUEST_TIMEOUT = 90.0
_CONNECT_TIMEOUT = 10.0
_MAX_RETRIES = 0


def _get_openrouter() -> OpenAI:
    global _openrouter_client
    if not OPENROUTER_API_KEY:
        raise ProviderError(
            OPENROUTER, "OPENROUTER_UNAVAILABLE",
            "No OpenRouter API key is configured.", retryable=True,
        )
    if _openrouter_client is None:
        _openrouter_client = OpenAI(
            api_key=OPENROUTER_API_KEY,
            base_url=OPENROUTER_BASE_URL,
            timeout=httpx.Timeout(_REQUEST_TIMEOUT, connect=_CONNECT_TIMEOUT),
            max_retries=_MAX_RETRIES,
        )
    return _openrouter_client


def _get_ollama() -> OpenAI:
    # Ollama exposes an OpenAI-compatible API, so the same SDK drives both and
    # the calling code stays identical. The api_key is ignored by Ollama but the
    # SDK requires a non-empty value.
    global _ollama_client
    if _ollama_client is None:
        _ollama_client = OpenAI(
            api_key="ollama",
            base_url=OLLAMA_BASE_URL,
            http_client=httpx.Client(trust_env=False, follow_redirects=False),
            # A local endpoint that isn't running must fail fast so the error
            # reaches the user promptly instead of hanging the request.
            timeout=httpx.Timeout(_REQUEST_TIMEOUT, connect=2.0),
            max_retries=_MAX_RETRIES,
        )
    return _ollama_client


def _translate(e: Exception, provider: str) -> ProviderError:
    if isinstance(e, openai.NotFoundError):
        if provider == OLLAMA:
            return ProviderError(provider, "LOCAL_MODEL_MISSING",
                                 f"Local model '{OLLAMA_MODEL}' is not installed.", retryable=False)
        return ProviderError(provider, "OPENROUTER_UNAVAILABLE",
                             f"Model '{OPENROUTER_MODEL}' is unavailable on your account.",
                             retryable=True)
    if isinstance(e, openai.RateLimitError):
        return ProviderError(provider, "RATE_LIMITED", "Provider is rate-limiting requests.",
                             retryable=True)
    if isinstance(e, openai.AuthenticationError):
        return ProviderError(provider, "OPENROUTER_UNAVAILABLE",
                             "The provider rejected the configured API key.", retryable=True)
    if isinstance(e, (openai.APIConnectionError, openai.APITimeoutError)):
        code = "OLLAMA_UNAVAILABLE" if provider == OLLAMA else "OPENROUTER_UNAVAILABLE"
        return ProviderError(provider, code, "Could not reach the provider.", retryable=True)
    if isinstance(e, openai.APIStatusError):
        code = "OLLAMA_UNAVAILABLE" if provider == OLLAMA else "OPENROUTER_UNAVAILABLE"
        return ProviderError(provider, code, "The provider returned an error.", retryable=True)
    code = "OLLAMA_UNAVAILABLE" if provider == OLLAMA else "OPENROUTER_UNAVAILABLE"
    return ProviderError(provider, code, "Unexpected provider failure.", retryable=True)


_PROVIDER_LABEL = {OPENROUTER: "OpenRouter (online)", OLLAMA: "Ollama (local)"}


def _to_app_error(failures: list[ProviderError]):
    """Turn provider failures into one user-facing error.

    In `auto` mode every provider can fail for a different reason. Reporting
    only the last one is actively misleading — the user gets told to start
    Ollama when the real problem was OpenRouter rate-limiting — so when more
    than one provider was attempted, both reasons are named along with the fix
    for each.
    """
    if not failures:
        return errors.openrouter_unavailable()

    if len(failures) == 1:
        pe = failures[0]
        if pe.code == "LOCAL_MODEL_MISSING":
            return errors.local_model_missing(OLLAMA_MODEL)
        if pe.code == "OLLAMA_UNAVAILABLE":
            return errors.ollama_unavailable()
        if pe.code == "RATE_LIMITED":
            return errors.rate_limited()
        return errors.openrouter_unavailable(pe.message)

    parts, fixes = [], []
    for pe in failures:
        parts.append(f"{_PROVIDER_LABEL.get(pe.provider, pe.provider)}: {pe.message}")
        if pe.provider == OLLAMA:
            fixes.append(
                f"install Ollama and run `ollama pull {OLLAMA_MODEL}`"
                if pe.code == "LOCAL_MODEL_MISSING"
                else "start Ollama for offline answers"
            )
        elif pe.code == "RATE_LIMITED":
            fixes.append("wait a moment for the online free tier to reset")
        else:
            fixes.append("check OPENROUTER_API_KEY and OPENROUTER_MODEL in your .env")

    message = ("No AI provider could answer. " + " ".join(parts)
               + " To fix: " + ", or ".join(dict.fromkeys(fixes)) + ".")
    retryable = any(f.retryable for f in failures)
    return errors.AppError(503, "NO_PROVIDER_AVAILABLE", message,
                           retryable=retryable,
                           attempts=[{"provider": f.provider, "code": f.code} for f in failures])


def resolve_provider_order(privacy_mode: bool, override: str | None = None) -> list[str]:
    """Return the providers to try, in order. Privacy Mode always yields
    [ollama] and never includes a cloud provider (spec §5.2.5)."""
    if privacy_mode:
        return [OLLAMA]
    mode = (override or LLM_PROVIDER or "auto").lower()
    if mode == OLLAMA:
        return [OLLAMA]
    if mode == OPENROUTER:
        return [OPENROUTER]
    # auto: cloud first only when a key exists, then local fallback
    return ([OPENROUTER] if OPENROUTER_API_KEY else []) + [OLLAMA]


def _model_for(provider: str) -> str:
    if provider != OLLAMA:
        return OPENROUTER_MODEL
    if ":" in OLLAMA_MODEL:
        return OLLAMA_MODEL
    return ollama_health()["model"]


def _client_for(provider: str) -> OpenAI:
    return _get_ollama() if provider == OLLAMA else _get_openrouter()


def _routing(provider: str, model: str) -> dict:
    # OpenRouter tries the ordered list before returning a provider error.
    if provider == OPENROUTER and model == DEFAULT_CHAT_MODEL:
        return {"extra_body": {"models": FREE_CHAT_MODELS}}
    return {}


def generate(
    system: str,
    user: str,
    *,
    privacy_mode: bool,
    provider_override: str | None = None,
    max_tokens: int = 1024,
    temperature: float = 0.2,
    json_mode: bool = False,
    local_user: str | None = None,
) -> Generation:
    order = resolve_provider_order(privacy_mode, provider_override)
    failures: list[ProviderError] = []

    for provider in order:
        model = _model_for(provider)
        try:
            client = _client_for(provider)
            response = client.chat.completions.create(
                **_routing(provider, model),
                **({"response_format": {"type": "json_object"}} if json_mode and provider == OLLAMA else {}),
                model=model,
                max_tokens=max_tokens,
                temperature=temperature,
                messages=[
                    {"role": "system", "content": system},
                    {"role": "user", "content": local_user if provider == OLLAMA and local_user else user},
                ],
            )
            text = (response.choices[0].message.content or "").strip()
            if not text:
                # An empty completion must never be stored as a valid answer (F03).
                raise ProviderError(provider, "EMPTY_RESPONSE",
                                    "The model returned an empty response.", retryable=True)
            usage = {
                "input_tokens": response.usage.prompt_tokens if response.usage else 0,
                "output_tokens": response.usage.completion_tokens if response.usage else 0,
            }
            return Generation(text=text, provider=provider, model=response.model or model, usage=usage)
        except ProviderError as pe:
            failures.append(pe)
            if not pe.retryable:
                break
        except Exception as e:
            pe = _translate(e, provider)
            failures.append(pe)
            if not pe.retryable:
                break

    raise _to_app_error(failures)


def generate_stream(
    system: str,
    user: str,
    *,
    privacy_mode: bool,
    provider_override: str | None = None,
    max_tokens: int = 1024,
    temperature: float = 0.2,
    local_user: str | None = None,
):
    """Yields ('meta', Generation-without-text) once the provider is settled,
    then ('delta', str) chunks. Emitting the provider up front lets the UI show
    'Generated locally with Ollama' while the answer is still streaming."""
    order = resolve_provider_order(privacy_mode, provider_override)
    failures: list[ProviderError] = []

    for provider in order:
        started = False
        model = _model_for(provider)
        try:
            client = _client_for(provider)
            stream = client.chat.completions.create(
                **_routing(provider, model),
                model=model,
                max_tokens=max_tokens,
                temperature=temperature,
                stream=True,
                messages=[
                    {"role": "system", "content": system},
                    {"role": "user", "content": local_user if provider == OLLAMA and local_user else user},
                ],
            )
            with stream:
                for event in stream:
                    delta = event.choices[0].delta.content if event.choices else None
                    if not delta:
                        continue
                    if not started:
                        started = True
                        yield ("meta", Generation(text="", provider=provider, model=event.model or model))
                    yield ("delta", delta)
            if not started:
                raise ProviderError(provider, "EMPTY_RESPONSE", "Empty stream.", retryable=True)
            return
        except Exception as e:
            pe = e if isinstance(e, ProviderError) else _translate(e, provider)
            failures.append(pe)
            if not pe.retryable or started:
                break

    raise _to_app_error(failures)


def generate_json(
    system: str,
    user: str,
    *,
    privacy_mode: bool,
    max_tokens: int = 1024,
) -> tuple[dict | None, Generation | None]:
    """Structured output. Returns (parsed_or_None, generation). A parse failure
    yields None rather than raising: callers must degrade to 'uncertain / not
    found' instead of inventing structure."""
    gen = generate(
        system + "\n\nRespond with ONLY valid JSON. No prose, no markdown fences.",
        user,
        privacy_mode=privacy_mode,
        max_tokens=max_tokens,
        temperature=0.0,
        json_mode=True,
    )
    text = gen.text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:]
    # Tolerate leading/trailing prose from chatty local models.
    start = min((i for i in (text.find("{"), text.find("[")) if i != -1), default=-1)
    if start > 0:
        text = text[start:]
    try:
        parsed = json.loads(text)
        return (parsed if isinstance(parsed, dict) else None), gen
    except (json.JSONDecodeError, ValueError):
        return None, gen


# ── Health (spec §5.3) ───────────────────────────────────────────────────────

def resolve_local_model(wanted: str, installed: list[str]) -> str | None:
    if ":" in wanted:
        return wanted if wanted in installed else None
    candidates = [wanted, wanted + ":latest", wanted + ":3b", wanted + ":1b"]
    return next((name for name in candidates if name in installed), None)


def ollama_health() -> dict:
    """Reports reachability and whether the configured model is pulled."""
    root = OLLAMA_BASE_URL.rstrip("/")
    if root.endswith("/v1"):
        root = root[:-3]
    try:
        r = httpx.get(f"{root}/api/tags", timeout=3.0, trust_env=False)
        r.raise_for_status()
        installed = [m.get("name", "") for m in r.json().get("models", [])]
        # Ollama reports "llama3.2:latest" for a plain "llama3.2" pull.
        resolved = resolve_local_model(OLLAMA_MODEL, installed)
        return {
            "reachable": True,
            "model": resolved or OLLAMA_MODEL,
            "model_installed": resolved is not None,
            "installed_models": installed,
        }
    except Exception:
        return {"reachable": False, "model": OLLAMA_MODEL, "model_installed": False,
                "installed_models": []}


def openrouter_health() -> dict:
    if not OPENROUTER_API_KEY:
        return {"reachable": False, "model": OPENROUTER_MODEL, "reason": "No API key configured."}
    try:
        # Verify connectivity and credentials without consuming the user's free
        # completions. Actual provider capacity is known only at generation time.
        if OPENROUTER_BASE_URL.rstrip("/") == "https://openrouter.ai/api/v1":
            response = httpx.get(
                OPENROUTER_BASE_URL.rstrip("/") + "/key",
                headers={"Authorization": f"Bearer {OPENROUTER_API_KEY}"},
                timeout=6.0,
            )
            response.raise_for_status()
        else:
            _get_openrouter().with_options(timeout=6.0).models.list()
        return {"reachable": True, "model": OPENROUTER_MODEL}
    except (httpx.HTTPError, openai.OpenAIError):
        return {"reachable": False, "model": OPENROUTER_MODEL,
                "reason": "Could not verify OpenRouter. Check the connection and API key."}
