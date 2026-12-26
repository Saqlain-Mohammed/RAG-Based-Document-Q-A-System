# RAG Document Q&A

A document intelligence platform that lets you upload PDFs and ask natural-language questions, with every answer grounded in — and traceable back to — the source document. Runs fully offline with a local model, or online through a free API tier.

---

## Overview

Reading a long PDF to find one clause is slow. Generic chatbots hallucinate. This project bridges the gap: upload a PDF, ask a question in plain English, and get a structured answer with citations pointing at the exact page each fact came from.

The system is built around one principle: **evidence over assumption.** When the documents do not contain an answer, the app says so rather than inventing one.

**High-level flow:**

1. Upload a PDF → text extracted per page (OCR fallback for scans)
2. Text chunked per page and embedded locally into vectors
3. A question is embedded and matched against chunks by cosine similarity
4. Weak matches are rejected outright; strong ones become the answer's evidence
5. An LLM answers **only** from those excerpts, citing them by number
6. The UI renders the answer as Markdown with page-numbered citations

---

## Key Features

- **Grounded answers** — the model is constrained to the retrieved excerpts and instructed to say when something isn't found
- **Page-exact citations** — chunks never span a page boundary, so every citation resolves to exactly one page
- **Weak-evidence rejection** — if the best match scores below a calibrated threshold, the app refuses instead of guessing
- **Multi-document Q&A** — ask across several documents at once; retrieval is balanced per document so one long file can't crowd out the others, and contradictions between documents are surfaced rather than silently resolved
- **Intent-aware retrieval** — "summarise this" and "who signs it?" need different evidence, so they get different retrieval strategies (see [Architecture](#architecture))
- **Streaming with real cancellation** — answers render as they arrive; Stop halts server-side generation, and a partial answer is either kept and clearly marked *interrupted* or discarded if too short to be useful
- **Persistent conversations** — chats keep their questions, answers, citations, document selection, and provider; deleting a chat never deletes documents
- **Conversation-aware follow-ups** — "and who is eligible?" resolves against earlier turns, but prior answers are never reused as evidence; every question re-retrieves from the documents
- **Document library** — search, filter by type/status, sort, paginate, preview, rename, download, delete, and retry failed processing
- **Automatic classification** — documents are typed on upload (resume, invoice, policy, notice…); an uncertain result shows as *Unknown* rather than a guess, and a type you set yourself is never overwritten
- **Suggested questions** — five starter questions per document, each answerable from it, shown as clickable chips
- **Structured extraction** — type-specific fields pulled into fact cards, each with a status (`found` / `uncertain` / `not_found`), a confidence, and a page citation. Your corrections are stored *beside* the model's value, never over it. Exports to CSV
- **Timeline** — dates, deadlines and events with page citations. Relative dates ("within 30 days") stay as written rather than being invented into calendar dates. Exports to CSV
- **Document comparison** — general, version/change, or criteria-based, across 2–5 documents. A topic absent from one document reads *not found*, never an inferred value
- **Study mode** — MCQs, flashcards, short-answer questions and study notes generated from your documents, with answer grading against the cited text, weak-topic tracking, and optional browser speech
- **Duplicate detection** — exact, near (same text), and semantic (same meaning) layers; always informs and offers a choice, never blocks or discards an upload
- **Evidence heatmap** — a per-page strip under each answer showing where its support came from; click any page to jump there. Labelled *approximate* on OCR'd documents rather than implying pixel precision
- **Offline / online providers** — OpenRouter (free tier) or a local Ollama model, behind one interface; every answer discloses which one served it
- **Privacy Mode** — forces local-only generation; no document content, chunk, or prompt leaves the machine. Frontend dependencies are bundled locally so the app works with no internet at all
- **User accounts with data isolation** — every document, chunk, conversation, and answer is scoped to its owner
- **OCR fallback** — pages with no extractable text are individually OCR'd, so mixed text/scanned PDFs work correctly
- **Durable persistence** — SQLite; documents, chats, and sessions survive restarts. Failed processing is a visible state, not a silent disappearance

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 18 + TypeScript, built with Vite |
| **Routing** | React Router 6 |
| **Frontend state** | React Context + hooks (no external store) |
| **Backend** | FastAPI, Uvicorn |
| **Database** | SQLite (WAL mode) |
| **PDF parsing** | pdfplumber (text), PyMuPDF (page rendering) |
| **OCR** | Tesseract via pytesseract |
| **Embeddings** | fastembed — `BAAI/bge-small-en-v1.5` (ONNX, local) |
| **Vector store** | numpy + pickle, cosine similarity |
| **LLM (online)** | OpenRouter, via the OpenAI SDK |
| **LLM (offline)** | Ollama, via its OpenAI-compatible API |
| **Auth** | PBKDF2-HMAC-SHA256, opaque server-side session tokens |
| **Markdown** | marked + DOMPurify (bundled, no CDN) |

> No C++ compiler or Rust toolchain required. Embeddings run on ONNX Runtime and the vector store is pure Python.

### Why React + Vite rather than Next.js

Next.js was considered and rejected on the merits, not on popularity:

| Next.js benefit | Applies here? |
|---|---|
| SEO / prerendering | No — every page is behind a login wall |
| Server components | No — all data is per-user and auth-gated |
| API routes | No — 46 endpoints already exist in FastAPI |
| Server/client split | Already present — FastAPI *is* the server |
| Routing | Yes, but React Router covers it |

Next.js would add a second runtime (Node) to deploy alongside FastAPI for no benefit. Vite compiles to static assets that FastAPI serves directly, so the whole product still ships as **one process**.

---

## Architecture

```mermaid
flowchart TB
    UI[Browser UI] --> API[FastAPI]

    subgraph Ingestion
        API --> EXTRACT[pdfplumber → OCR fallback]
        EXTRACT --> CHUNK[Per-page chunking]
        CHUNK --> EMBED[fastembed - local]
        EMBED --> VDB[(Vector store)]
    end

    subgraph Retrieval
        API --> RAG[Balanced retrieval + rerank]
        RAG --> VDB
        RAG --> GATE{Evidence strong enough?}
        GATE -->|no| REFUSE[NO_RELEVANT_EVIDENCE]
        GATE -->|yes| PROV
    end

    PROV{Provider} -->|Privacy Mode / offline| OLLAMA[Ollama - local]
    PROV -->|online| OR[OpenRouter]

    API --> DB[(SQLite)]
```

**Design decisions worth knowing:**

- **`app/providers.py` is the only module that talks to an LLM.** That is what makes Privacy Mode an enforced system behavior rather than a UI label — there is no code path that reaches OpenRouter without passing the privacy check.
- **Embeddings are local in every mode.** Only answer generation is ever remote, which is why retrieval still works with the network off.
- **Ownership is enforced in SQL, never trusted from the client.** "Exists but isn't yours" returns the same 404 as "doesn't exist", so document IDs can't be probed.
- **Provider fallback is the retry strategy.** SDK-level retries are disabled: in `auto` mode a rate-limited cloud provider should fail over to the local one in seconds, not stall the request with exponential backoff. When every provider fails, the error names each one and its fix rather than reporting only the last.

### Why intent changes retrieval

Similarity search alone cannot tell a broad request from an irrelevant one. Measured on the sample corpus:

| Query | Top similarity | |
|---|---|---|
| "How many annual leave days do employees get?" | 0.85 | on-topic |
| "Summarise every section in detail" | **0.42** | on-topic, but scores like noise |
| "How do I bake sourdough bread?" | **0.43** | genuinely irrelevant |
| "What is the capital of Mongolia?" | 0.38 | genuinely irrelevant |

A summary request and an off-topic question land in the same band, so no threshold separates them. Intent detection does:

- **`question_answer`** → top-k similarity, **relevance gate applied**. Below `MIN_RELEVANCE_SCORE` the app refuses rather than inventing an answer.
- **`summary` / `compare` / `timeline` / `structured_extraction`** → an evenly spaced sample across every page, **no relevance gate**. These need coverage of the document, not its closest passages. Such sources are labelled *document coverage* in the UI rather than shown with a misleading match percentage.

Detection is deterministic first (keyword patterns plus a plain-interrogative check) and only consults the LLM for genuinely ambiguous phrasing — so ordinary questions never pay a round-trip for a classification that could only return the default.

---

## Project Structure

```
rag-qa/
├── app/
│   ├── config.py         Settings, provider modes, thresholds
│   ├── db.py             SQLite schema and connection handling
│   ├── auth.py           Password hashing, sessions, ownership guards
│   ├── errors.py         Stable machine-readable error codes
│   ├── providers.py      LLM abstraction (OpenRouter / Ollama)
│   ├── pdf_parser.py     Per-page extraction, OCR, chunking
│   ├── vectorstore.py    Local embeddings and cosine retrieval
│   ├── rag.py            Retrieval strategies + grounded generation
│   ├── intent.py         Intent detection and retrieval routing
│   ├── rewrite.py        Follow-up query rewriting (search only)
│   ├── conversations.py  Chats, messages, citations, context
│   ├── streaming.py      SSE protocol and cancellation
│   ├── analysis.py       Classification, suggestions, extraction,
│   │                     comparison, timeline
│   ├── schemas.py        Document taxonomy + extraction field schemas
│   ├── study.py          Study material generation and grading
│   ├── dedupe.py         Exact / near / semantic duplicate detection
│   └── main.py           FastAPI routes
├── frontend/                 React + TypeScript application
│   ├── src/
│   │   ├── types/            Domain types mirroring the API contract
│   │   ├── lib/              apiClient, SSE reader, markdown, formatters
│   │   ├── services/         One module per API area — the only network layer
│   │   ├── hooks/            Auth, workspace, conversations, streaming, toast
│   │   ├── components/
│   │   │   ├── ui/           Button, Field, Modal, Badge, Icon, states…
│   │   │   ├── layout/       AppLayout, AppHeader, PrimaryNav, WorkspaceShell
│   │   │   └── common/       ProtectedRoute, ErrorBoundary, FeaturePage…
│   │   ├── features/         auth · documents · chat · conversations
│   │   │                     facts · timeline · compare · study
│   │   ├── routes/           Route table and providers
│   │   ├── constants/        Routes, nav, limits, labels
│   │   └── styles/           Design tokens + global styles
│   ├── vite.config.ts        Build + dev API proxy
│   └── package.json
├── static/dist/              Built frontend, served by FastAPI (gitignored)
├── scripts/
│   └── migrate_legacy.py     Import pre-database uploads into an account
├── docs/
│   └── FEATURE_IMPLEMENTATION_SPEC.md
├── data/                     Runtime: SQLite DB, uploads, vectors (gitignored)
├── run.py
└── requirements.txt
```

### Frontend data flow

Nothing above the service layer knows `fetch` exists, and nothing below it knows React exists:

```
components  →  hooks  →  services  →  apiClient  →  FastAPI
 (render)     (state)    (per-area)   (transport)
```

`apiClient` is the single network choke point: it normalises every backend error into a typed `ApiError` carrying a stable `code`, and broadcasts 401s so an expired session signs the user out from wherever they happen to be. Swapping the backend — including to Supabase — is a change to `src/services/` and `apiClient.ts` only; no component would need to change.

---

## Prerequisites

- **Node.js 18+** (developed on Node 24) — `npm install` drives the whole setup, including the Python side
- **Python 3.10+** (developed on 3.14), on PATH
- **Tesseract OCR** — needed only for scanned PDFs
  - Windows: [UB Mannheim installer](https://github.com/UB-Mannheim/tesseract/wiki) → `C:\Program Files\Tesseract-OCR\`
  - macOS: `brew install tesseract` · Linux: `sudo apt install tesseract-ocr`
- **One LLM provider** — set up during install, below:
  - *Online:* a free [OpenRouter](https://openrouter.ai) API key
  - *Offline:* [Ollama](https://ollama.com), installed and run entirely by the setup script

---

## Installation

One command drives everything — Python virtualenv, Python dependencies, frontend dependencies, and `.env` scaffolding:

```bash
git clone <your-repo-url>
cd rag-qa
npm install
```

`npm install` triggers `scripts/setup.mjs`, which:

1. Creates a self-contained virtualenv at `.venv/` (not a system-wide install)
2. Installs the Python dependencies from `requirements.txt` into it
3. Installs the frontend's dependencies (`frontend/node_modules`)
4. Copies `.env.example` → `.env` if you don't have one yet

> First run downloads the `BAAI/bge-small-en-v1.5` ONNX embedding model (~130 MB) the first time a document is uploaded — cached locally afterwards.

Nothing in this step touches system-level software or asks for admin rights — that's deliberately kept separate, in offline setup below.

### Online mode

Add your key to `.env`:

```env
OPENROUTER_API_KEY=<your_openrouter_api_key>
```

That's it — `npm run dev` can now answer questions.

### Offline mode

```bash
npm run setup:offline
```

This is the one step that *does* touch your system, so it always asks first. It will:

1. Detect whether [Ollama](https://ollama.com) is installed; if not, ask permission, then install it via `winget` (Windows), `brew` (macOS), or the official install script (Linux)
2. Start the Ollama service if it isn't already running
3. Ask permission, then download the default model (`llama3.2`, a few GB)
4. Set `LLM_PROVIDER=ollama` in `.env` if `.env` didn't exist yet

Run it non-interactively (CI, scripted installs) with `npm run setup:offline -- --yes`, which answers yes to both prompts automatically.

You can enable both providers at once — the app tries OpenRouter first and falls back to Ollama automatically in `auto` mode (the default), or you can force one with `LLM_PROVIDER` in `.env`. Privacy Mode (in the app itself) always forces Ollama, regardless of this setting.

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `LLM_PROVIDER` | `auto` | `auto`, `openrouter`, or `ollama`. Privacy Mode always overrides to `ollama`. |
| `OPENROUTER_API_KEY` | — | Required for online mode |
| `OPENROUTER_MODEL` | `nvidia/nemotron-3.5-super-vl:free` | Default requests allow free Gemma 4 31B and Intellect 4 as alternatives. Setting a different model pins that model. |
| `OLLAMA_BASE_URL` | `http://localhost:11434/v1` | Local Ollama endpoint |
| `OLLAMA_MODEL` | `llama3.2` | Set by `npm run setup:offline`, or pull manually: `ollama pull llama3.2` |
| `DB_PATH` | `./data/app.db` | SQLite database |
| `DOCUMENT_STORAGE_PATH` | `./data/uploads` | Uploaded PDFs |
| `VECTOR_STORAGE_PATH` | `./data/chroma_db` | Embedding files |
| `SESSION_TTL_HOURS` | `168` | Session lifetime |

`npm install` creates `.env` from `.env.example` automatically — you only need to add your own key or run the offline setup. Never commit `.env`; it is gitignored.

---

## Running the Project

### Development (recommended)

```bash
npm run dev
```

Starts the FastAPI backend and the Vite frontend together, in one terminal, with output from both interleaved and clearly labelled (`[api]` / `[web]`). Ctrl-C stops both cleanly — on Windows this uses `taskkill /t` internally, since killing only the top-level process would leave the actual dev server running and the port stuck.

Open `http://localhost:5173`. Vite proxies API calls to FastAPI on port 8000, so the browser sees one origin and the session cookie works with no CORS exceptions.

### Production (single process)

```bash
npm start
```

Builds the frontend once (skipped if a build already exists — pass `--rebuild` to force one), then serves everything from FastAPI on one port. This is the mode to run offline: one process, no second dev server, no network access required once a local model is downloaded.

Open `http://localhost:8000`.

### Diagnostics

```bash
npm run doctor
```

Checks Node, Python, the virtualenv, dependencies, `.env`, both providers, and whether the expected ports are free — each failed check prints the exact command that fixes it. Run this first whenever something doesn't start.

### Frontend checks

```bash
npm run typecheck
npm run lint
```

### Advanced: running the pieces by hand

Useful for debugging one side in isolation. Requires the setup above to have run at least once.

```bash
# Backend only
.venv/Scripts/python run.py        # Windows
.venv/bin/python run.py            # macOS/Linux

# Frontend only (in another terminal)
cd frontend && npm run dev
```

The backend binds to `127.0.0.1` by default. It has accounts and session cookies but serves plain HTTP, so exposing it on `0.0.0.0` would put those cookies on your local network in cleartext. Override deliberately, and only behind HTTPS:

```bash
HOST=0.0.0.0 PORT=8000 RELOAD=0 npm start
```

---

## API Reference

All endpoints except `/auth/register`, `/auth/login`, and `/health/providers` require an authenticated session (cookie or `Authorization: Bearer <token>`).

### Health

```
GET /health/providers   → reachability of Ollama and OpenRouter
GET /privacy/status     → { privacy_mode, provider, external_network_features_disabled }
```

### Auth

```
POST /auth/register     { email, password, display_name? }
POST /auth/login        { email, password }
POST /auth/logout
GET  /auth/me
PUT  /auth/me/privacy-mode   { enabled: bool }
```

### Documents

```
POST   /documents/upload                        multipart: file
GET    /documents
GET    /documents/{id}
PATCH  /documents/{id}                          { name?, doc_type? }
POST   /documents/{id}/retry
DELETE /documents/{id}
GET    /documents/{id}/file                     raw PDF
GET    /documents/{id}/pages/{n}/evidence       chunks on a page
```

### Conversations

```
POST   /conversations                      { document_ids, title?, mode? }
GET    /conversations?document_id=<uuid>
GET    /conversations/{id}
PATCH  /conversations/{id}                 { title?, document_ids? }
DELETE /conversations/{id}                 removes messages + citations only
GET    /conversations/{id}/messages
```

### Ask

```
POST /ask
{
  "document_ids": ["<uuid>", "<uuid>"],
  "question": "Which eligibility rules differ between these policies?",
  "conversation_id": "<uuid>",   // optional; enables follow-up context
  "mode": "summary"              // optional; overrides intent detection
}
```

Response:

```json
{
  "answer": "## Eligibility\n\nAcme requires 90 days of service [2]...",
  "grounding": "supported",
  "provider": "openrouter",
  "provenance": "Generated using OpenRouter",
  "sources": [
    {
      "marker": 1,
      "doc_id": "…",
      "doc_name": "policy_beta.pdf",
      "page_number": 2,
      "score": 0.77,
      "text": "Employees accrue 15 days…"
    }
  ],
  "usage": { "input_tokens": 648, "output_tokens": 210 }
}
```

When no passage is relevant enough, `grounding` is `not_found`, `sources` is empty, and `code` is `NO_RELEVANT_EVIDENCE`.

### Streaming (SSE)

```
POST /ask/stream                       same body as /ask
POST /generations/{generation_id}/cancel
```

`/ask/stream` returns `text/event-stream` and sets `X-Generation-Id` and `X-Conversation-Id` response headers. Events:

```
event: status    {"stage": "understanding" | "retrieving" | "generating", "intent": "..."}
event: sources   {"sources": [{document_id, doc_name, page_number, chunk_id, score, retrieval}]}
event: token     {"text": "..."}
event: done      {"message_id", "provider", "model", "provenance", "status"}
event: error     {"code", "message"}
```

Cancelling keeps a partial answer only if it has at least 30 non-whitespace characters, storing it with status `interrupted`; anything shorter is discarded rather than saved as if complete.

### Document intelligence

```
GET    /document-types
POST   /documents/{id}/classify
GET    /documents/{id}/suggested-questions
POST   /documents/{id}/suggested-questions/regenerate

POST   /documents/{id}/extract              run extraction
GET    /documents/{id}/extractions          stored results
PATCH  /documents/{id}/extractions          { field, value }  — null clears the edit
GET    /documents/{id}/extractions.csv

POST   /documents/{id}/timeline
GET    /documents/{id}/timeline.csv

POST   /comparisons                         { document_ids, comparison_type, criteria }
GET    /comparisons
GET    /comparisons/{id}

POST   /documents/{id}/duplicate-resolution { resolution }
GET    /documents/{id}/heatmap?message_id=  per-page evidence intensity
GET    /documents/{id}/pages/{n}/evidence?message_id=
```

### Study mode

```
POST /study/generate            { document_ids, kind, count, topic }
GET  /study/sets
GET  /study/sets/{id}
POST /study/sets/{id}/answer    { item_index, answer | chosen_index }
GET  /study/progress
```

`kind` is one of `mcq`, `flashcards`, `short_answer`, `summary`.

**Every generated item must cite a real chunk.** Flashcards, MCQs and questions the model produced without a resolvable citation are dropped rather than shown — a quiz question whose answer isn't in the material would mark the learner wrong for something it never taught. The same rule downgrades an uncited extraction field from `found` to `uncertain`, and drops an uncited timeline event entirely.

### Error format

Errors return a stable code so clients branch on `code`, not on message text:

```json
{ "error": { "code": "DOCUMENT_NOT_READY", "message": "This document is not ready yet." } }
```

Codes: `AUTH_REQUIRED`, `FORBIDDEN`, `DOCUMENT_NOT_FOUND`, `DOCUMENT_NOT_READY`, `DOCUMENT_LIMIT_EXCEEDED`, `EMPTY_DOCUMENT_TEXT`, `OCR_UNAVAILABLE`, `OLLAMA_UNAVAILABLE`, `LOCAL_MODEL_MISSING`, `OPENROUTER_UNAVAILABLE`, `NO_PROVIDER_AVAILABLE`, `RATE_LIMITED`, `NO_RELEVANT_EVIDENCE`, `CONVERSATION_NOT_FOUND`, `GENERATION_NOT_FOUND`, `STUDY_SET_NOT_FOUND`, `COMPARISON_NOT_FOUND`, `COMPARISON_DOCUMENT_COUNT`, `INVALID_STUDY_KIND`, `PROCESSING_FAILED`.

---

## Database

SQLite in WAL mode. Core tables:

| Table | Purpose |
|---|---|
| `users`, `sessions` | Accounts and login sessions |
| `documents` | Metadata, processing status, hashes, document vector |
| `pages` | Per-page text and extraction method |
| `chunks` | Chunk text with `page_number` + `chunk_index` |
| `conversations`, `messages`, `citations` | Chat history and evidence links |
| `extractions`, `timeline_events`, `comparisons` | Structured analysis output |
| `study_sets`, `study_attempts` | Study mode |
| `duplicate_flags` | Duplicate detection results |

The schema is created automatically on startup. Deleting a document cascades to its pages and chunks; citations deliberately do **not** cascade, so old conversations stay readable after a document is removed.

---

## Authentication & Security

- Passwords: PBKDF2-HMAC-SHA256, 260,000 iterations, unique per-user salt
- Sessions: opaque random tokens verified server-side on every request; `httponly` + `samesite=lax` cookies
- Ownership checked in SQL on every resource; unauthorized access returns 404, not 403, to prevent ID probing
- Login and registration return deliberately generic errors to prevent account enumeration
- Provider errors are translated into safe user-facing messages; stack traces stay in server logs
- Sort and filter parameters resolve through a fixed allow-list, never interpolated into SQL
- Binds to localhost by default — session cookies are not `Secure`, so plain-HTTP exposure on a network is opt-in and should sit behind HTTPS

---

## Migrating Legacy Data

If you have documents from the pre-database version:

```bash
python scripts/migrate_legacy.py --email you@example.com
```

Register the account first. PDFs are re-processed from `uploads/` (the old pickles have no page data to recover). Nothing is deleted — verify, then remove `documents.json`, `uploads/`, and `chroma_db/` yourself.

---

## Troubleshooting

Start here for anything setup-related:

```bash
npm run doctor
```

It checks Node, Python, the virtualenv, both providers, and port availability, and prints the exact command to fix whatever's wrong — faster than working through the list below by hand.

**`RATE_LIMITED` — "Rate limit exceeded: free-models-per-day"**
OpenRouter's free tier has an **account-wide daily request cap** shared across *all* `:free` models, so switching model slugs will not help. Either wait for the daily reset, add credit to the OpenRouter account to raise the cap, or install Ollama and use offline mode — which has no cap at all.

**`NO_PROVIDER_AVAILABLE`**
Both providers were tried and both failed; the message names each reason and its fix. `GET /health/providers` shows current status for each.

**`OPENROUTER_UNAVAILABLE` / model 404**
OpenRouter's free catalogue changes; slugs get promoted to paid without notice. Check `GET /health/providers`, then pick a current `:free` model and set `OPENROUTER_MODEL` in `.env`.

**`OLLAMA_UNAVAILABLE`**
Ollama isn't installed or isn't running. Run `npm run setup:offline` to install and start it, or start it manually with `ollama serve`.

**`LOCAL_MODEL_MISSING`**
Run `ollama pull llama3.2` (or whatever `OLLAMA_MODEL` is set to), or re-run `npm run setup:offline`, which offers to do this for you.

**A port is already in use when running `npm run dev`**
Something from a previous run is still listening — usually because the process was killed in a way that didn't reach its children. `npm run doctor` shows which port is busy. Stop the process holding it, or set `PORT` / `FRONTEND_PORT` to something free:

```bash
PORT=8001 FRONTEND_PORT=5174 npm run dev
```

**`EMPTY_DOCUMENT_TEXT`**
The PDF is image-based and OCR found nothing. Verify Tesseract is installed and that the path at the top of `app/pdf_parser.py` matches your system.

**Upload seems to hang**
Large or scanned PDFs take 20–60s; OCR is slow. Watch the progress label rather than assuming failure.

**Answers say "not found" too often**
`MIN_RELEVANCE_SCORE` in `app/config.py` may be too strict for your documents. It is calibrated for `bge-small-en-v1.5`, where on-topic queries score ~0.75+ and off-topic ~0.40.

---

## Testing

```bash
.venv/Scripts/python -m uvicorn app.main:app --port 8001    # Windows
.venv/bin/python -m uvicorn app.main:app --port 8001         # macOS/Linux
```

Then run the suites in `scripts/` or your scratch directory. The test strategy has two halves, because most features depend on an LLM:

- **Live suites** exercise the real pipeline end to end (auth, isolation, retrieval, streaming, cancellation) and need a working provider.
- **Stubbed suites** replace the provider with canned responses — including deliberately malformed ones — to verify the parts that are ours: schema validation, citation resolution, uncited-claim downgrading, deduplication, date normalisation. These run with no provider at all.

The stubbed half matters most: guarantees like "never invent" and "always cite" have to hold when the model misbehaves, not only when it cooperates. Adversarial cases covered include unparseable JSON, citations pointing at chunks that don't exist, citations pointing at the *wrong document*, MCQs with three options or an out-of-range answer index, confidence scores above 1.0, document types outside the taxonomy, and relative dates the model tried to pass off as calendar dates.

## Limitations

- **Vector store is file-based.** Fine for single-machine use; swap `vectorstore.py` for Qdrant/Weaviate/pgvector for scale.
- **Free LLM tiers are rate-limited** and slower under load. OpenRouter's free cap is account-wide per day.
- **Cancellation state is in-process.** `streaming.py` keeps active generations in a module-level set, which is correct for a single worker but would need Redis or a DB table across multiple workers, so a cancel request reaches the worker holding the stream.
- **No migration framework.** The schema is created with `CREATE TABLE IF NOT EXISTS` at startup; adding a column to an existing install needs a manual `ALTER TABLE`. Alembic before production.
- **Sessions are opaque server-side tokens**, not JWT with refresh rotation as the spec suggests. Revocation is inherent, but there is no `/auth/refresh`.
- **Highlighting is page-level, not region-level.** Citations resolve to an exact page; word bounding boxes are not extracted, so the heatmap marks pages rather than highlighting the precise sentence.
- **Tesseract path is hardcoded for Windows** in `pdf_parser.py`; edit it for macOS/Linux.
- **OCR is English-only** by default; other languages need language packs and a `lang=` argument.
- **Uploads are processed synchronously**, so a very large scanned PDF holds its request open.

---

## Acknowledgements

[FastAPI](https://fastapi.tiangolo.com/) ·
[fastembed](https://github.com/qdrant/fastembed) ·
[BAAI/bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5) ·
[pdfplumber](https://github.com/jsvine/pdfplumber) ·
[PyMuPDF](https://pymupdf.readthedocs.io/) ·
[Tesseract](https://github.com/tesseract-ocr/tesseract) ·
[OpenRouter](https://openrouter.ai/) ·
[Ollama](https://ollama.com/) ·
[marked.js](https://marked.js.org/) ·
[DOMPurify](https://github.com/cure53/DOMPurify)
