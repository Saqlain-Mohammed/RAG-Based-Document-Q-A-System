# RAG Document Q&A - Feature Implementation Specification

**Status:** implementation blueprint  
**Audience:** developers or coding agents extending the existing RAG Document Q&A application  
**Scope:** eighteen selected feature modules, including a free offline/online operating model  

---

## 1. Purpose

This document is the source of truth for implementing the next version of the RAG Document Q&A application. It converts the selected feature ideas into explicit requirements, API contracts, storage requirements, user-interface behavior, error handling, and acceptance criteria.

The application lets people upload PDF documents and ask grounded questions. The target system must support both:

- **Offline mode:** every document-processing and answer-generation operation runs on the user's computer after one-time model installation.
- **Online mode:** answer generation uses an internet-hosted provider while retaining the same PDF, retrieval, citation, and chat workflow.

The project must remain usable without paid APIs. Online mode may use OpenRouter free models when available; offline mode must use a locally installed Ollama model.

## 2. Existing Baseline

The following behavior already exists and must not regress:

- FastAPI backend and vanilla HTML/CSS/JavaScript single-page frontend.
- PDF upload and local file storage.
- Text extraction with `pdfplumber` and OCR fallback using PyMuPDF, Pillow, and Tesseract.
- Text split into overlapping chunks (default: 800 characters, 150-character overlap).
- Local embeddings using FastEmbed with `BAAI/bge-small-en-v1.5`.
- Cosine-similarity retrieval through a NumPy/pickle vector store.
- OpenRouter-compatible answer generation through the OpenAI Python SDK.
- Persistent document registry in `documents.json`.
- PDF preview, source excerpts, delete document action, and upload history.
- Markdown rendering for assistant answers using `marked.js` and DOMPurify.

Current local files:

```text
app/
  main.py          FastAPI endpoints and document registry
  pdf_parser.py    PDF text extraction, OCR, chunking
  vectorstore.py   FastEmbed embeddings + NumPy cosine search
  rag.py           Retrieval and LLM answer generation
  config.py        Environment/configuration values
static/index.html  Frontend
uploads/           Uploaded PDFs (runtime data; do not commit)
chroma_db/         Per-document embedding pickle files (runtime data; do not commit)
documents.json     Current document registry (runtime data; do not commit)
```

## 3. Target Architecture

```mermaid
flowchart LR
    UI[Browser UI] --> API[FastAPI]
    API --> INGEST[PDF ingestion]
    INGEST --> TEXT[pdfplumber / OCR]
    TEXT --> CHUNK[Chunking + page metadata]
    CHUNK --> EMBED[FastEmbed local embeddings]
    EMBED --> VDB[(Vector store)]
    API --> DB[(SQLite/PostgreSQL metadata DB)]
    API --> RAG[Retrieval + reranking + prompt orchestration]
    RAG --> VDB
    RAG --> ROUTER{LLM provider}
    ROUTER -->|Offline| OLLAMA[Ollama local model]
    ROUTER -->|Online| OR[OpenRouter]
    RAG --> UI
```

### 3.1 Required implementation principles

1. **Grounded answers only.** Every factual response must be based on retrieved document chunks. When evidence is insufficient, the assistant must say so rather than invent an answer.
2. **Metadata travels with text.** A chunk must include `document_id`, `page_number`, `chunk_index`, and text. Do not store bare strings only.
3. **Provider abstraction.** UI and RAG orchestration must call one provider interface; they must not contain separate OpenRouter/Ollama business logic.
4. **Progressive migration.** Keep the present file-based store working until database-backed persistence is fully implemented.
5. **Privacy by default.** Uploaded documents must never be sent to a cloud LLM unless the user explicitly selects an online mode and understands that retrieved excerpts are sent for answer generation.

## 4. Shared Data Model

Use SQLite for local development and single-machine offline operation. Use PostgreSQL for a deployed multi-user environment. SQLAlchemy/Alembic are recommended, but any equivalent migration-safe solution is acceptable.

### 4.1 Core entities

#### User

```text
id: UUID, primary key
email: string, unique, normalized
password_hash: string
display_name: string, nullable
created_at: datetime
updated_at: datetime
is_active: boolean
```

#### Document

```text
id: UUID, primary key
owner_id: UUID, nullable only before authentication is enabled
original_name: string
storage_path: string
mime_type: string
byte_size: integer
page_count: integer
text_hash: SHA-256 string
file_hash: SHA-256 string
document_type: enum
classification_confidence: float (0 to 1)
status: enum(uploading, processing, ready, failed, deleted)
error_message: string, nullable
chunk_count: integer
uploaded_at: datetime
updated_at: datetime
```

#### Chunk

```text
id: UUID, primary key
document_id: UUID, foreign key
page_number: integer, 1-based
chunk_index: integer, 0-based within a document
text: text
text_hash: SHA-256 string
embedding_ref: string
created_at: datetime
```

#### Conversation

```text
id: UUID, primary key
owner_id: UUID
title: string
mode: enum(document_qa, compare, study)
selected_document_ids: JSON array of UUIDs
created_at: datetime
updated_at: datetime
```

#### Message

```text
id: UUID, primary key
conversation_id: UUID, foreign key
role: enum(user, assistant, system)
content_markdown: text
intent: enum(question_answer, summary, compare, extraction, timeline, quiz, unknown)
provider: enum(ollama, openrouter)
model: string
created_at: datetime
```

#### Citation

```text
id: UUID, primary key
message_id: UUID, foreign key
document_id: UUID, foreign key
chunk_id: UUID, foreign key
page_number: integer
relevance_score: float
claim_span_start: integer, nullable
claim_span_end: integer, nullable
```

#### ExtractionJob

```text
id: UUID, primary key
document_id: UUID
schema_name: string
schema_version: integer
result_json: JSON
validation_status: enum(valid, needs_review, failed)
created_at: datetime
```

#### DuplicateGroup

```text
id: UUID, primary key
canonical_document_id: UUID
similarity_score: float
created_at: datetime
```

### 4.2 Required indexes

- `Document(owner_id, status, uploaded_at DESC)`
- `Chunk(document_id, page_number, chunk_index)`
- `Message(conversation_id, created_at)`
- `Citation(message_id)`
- unique `Document(file_hash)` only if cross-user deduplication is intentionally enabled; otherwise scope it to `owner_id`.

## 5. Provider Modes: Free Offline and Free Online

### 5.1 Configuration

```env
# auto = prefer online, then fall back to Ollama; users can override it in the UI
LLM_PROVIDER=auto

# Online mode
OPENROUTER_API_KEY=<your_openrouter_api_key>
OPENROUTER_MODEL=openai/gpt-oss-20b:free
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1

# Offline mode
OLLAMA_BASE_URL=http://localhost:11434/v1
OLLAMA_MODEL=llama3.2

# Storage and application settings
DATABASE_URL=sqlite:///./rag_qa.db
DOCUMENT_STORAGE_PATH=./uploads
VECTOR_STORAGE_PATH=./chroma_db
```

### 5.2 Provider selection rules

1. `ollama`: use only the local Ollama endpoint; do not attempt cloud fallback.
2. `openrouter`: use only OpenRouter; return a readable error if unavailable.
3. `auto`: try OpenRouter first only if an API key is configured and a network check succeeds. If the request fails due to network failure, 429, 5xx, or provider unavailability, try Ollama once.
4. Every answer must disclose the actual provider in its metadata, for example `Generated locally with Ollama` or `Generated using OpenRouter`.
5. Never silently switch modes when the user selected Privacy Mode; Privacy Mode forces Ollama.

### 5.3 Local prerequisite

For offline generation, the user installs Ollama and downloads a model one time:

```powershell
ollama pull llama3.2
```

The application must expose `GET /health/providers` and report whether Ollama is reachable and whether the configured local model is installed.

---

# 6. Feature Specifications

## F01. Multi-Document Q&A

### Goal

Allow users to select one or more ready documents and ask a single question across all selected documents.

### Behavior

- Sidebar document rows have a checkbox and a primary-selection state.
- The user may select 1 to 10 ready documents. Documents in `processing`, `failed`, or `deleted` state cannot be selected.
- Retrieval searches chunks from all selected documents.
- Every citation shows document name and page number.
- The answer must distinguish agreement, uncertainty, and contradictions between documents.

### API

`POST /ask`

```json
{
  "conversation_id": "<uuid>",
  "document_ids": ["<uuid>", "<uuid>"],
  "question": "Which eligibility requirements are common to both documents?",
  "mode": "document_qa"
}
```

### Retrieval rule

Retrieve `TOP_K_PER_DOCUMENT = 4` chunks per selected document, then merge and rerank the candidate set. Do not let one long document consume all sources.

### Acceptance criteria

- A question across two documents returns citations from both when evidence exists.
- A question referring to only one selected document does not fabricate comparisons.
- Clicking a citation opens the right document at the cited page.

## F02. Persistent Chat History per Conversation

### Goal

Persist questions, answers, selected documents, citations, provider, and timestamps.

### Behavior

- Opening a document creates no conversation automatically. The user chooses `New chat` or reopens an existing chat.
- Conversations retain selected document IDs and mode.
- Default title: first 60 characters of the first user message; user can rename it.
- `Delete chat` must delete messages and citations but not documents.

### APIs

```text
POST   /conversations
GET    /conversations?document_id=<uuid>
GET    /conversations/{conversation_id}
PATCH  /conversations/{conversation_id}
DELETE /conversations/{conversation_id}
GET    /conversations/{conversation_id}/messages
```

### Acceptance criteria

- Restarting the server does not remove chats.
- Reopening a conversation restores the message list and selected document set.
- A user cannot read another user's conversations.

## F03. Streaming Answers and Cancellation

### Goal

Render answers incrementally instead of waiting for the full generation.

### Protocol

Use Server-Sent Events (SSE) for browser compatibility.

`POST /ask/stream` returns `text/event-stream` with these event types:

```text
event: status
data: {"stage":"retrieving"}

event: sources
data: {"sources":[{"document_id":"...","page_number":2,"chunk_id":"..."}]}

event: token
data: {"text":"Eligibility "}

event: done
data: {"message_id":"...","provider":"ollama","model":"llama3.2"}

event: error
data: {"code":"PROVIDER_UNAVAILABLE","message":"..."}
```

### UI behavior

- Show retrieval status first, then `Generating...`.
- Replace the temporary assistant bubble with streamed Markdown text.
- The Stop button must call `POST /generations/{generation_id}/cancel` and close the browser stream.
- On cancellation, save the partial response only if it has at least 30 non-whitespace characters and mark it `interrupted`; otherwise discard it.

### Acceptance criteria

- First visible token appears before final completion where the provider supports streaming.
- Stop ends local browser updates and prevents further persistence after cancellation.
- Non-streaming providers use the same UI but emit one `token` event followed by `done`.

## F04. User Authentication and Data Isolation

### Goal

Support separate accounts so documents, chats, and extracted data remain private.

### Requirements

- Email/password registration and login.
- Passwords use Argon2 or bcrypt; never store plaintext passwords.
- Access token: short-lived JWT in an HttpOnly, Secure, SameSite=Lax cookie.
- Refresh token: separate HttpOnly cookie, rotation enabled, server-side revocation record.
- Protect all document, conversation, extraction, and comparison endpoints.
- On every ownership-sensitive request, filter by `owner_id` in the database query; never trust a client-supplied owner ID.

### APIs

```text
POST /auth/register
POST /auth/login
POST /auth/logout
POST /auth/refresh
GET  /auth/me
```

### Acceptance criteria

- User A receives `404` rather than information disclosure when requesting User B's document ID.
- Logout invalidates the refresh token.
- Passwords and OpenRouter keys never appear in logs or API responses.

## F05. Production-Ready Persistence

### Goal

Replace the current in-memory registry and JSON-only state with database-backed persistence and migration support.

### Required changes

- Use SQLite as local default and PostgreSQL when `DATABASE_URL` is PostgreSQL.
- Use migrations for schema changes; do not create/alter production tables ad hoc at runtime.
- Store document metadata, chats, messages, citations, jobs, extraction results, and duplicate records in the database.
- Store PDFs outside the database (local storage path locally; object storage only if deployment later requires it).
- Keep embeddings in a persistent vector store keyed by `chunk_id`.

### Data integrity rules

- File upload writes to a temporary path first.
- Create the database document record with `status=processing` only after basic file validation.
- Commit `status=ready` only after chunks and embeddings are fully stored.
- On failure, record `status=failed` and a safe user-facing error; clean temporary files.

### Acceptance criteria

- An interrupted upload never appears as `ready`.
- A database restart preserves documents, chats, citations, and status.
- Deleting a document removes its file, embeddings, chunks, and related references in one controlled transaction/workflow.

## F06. Document Management

### Goal

Provide a reliable library for uploaded documents.

### UI requirements

- Search by filename.
- Filter by document type and processing status.
- Sort by newest, oldest, name, and size.
- Show filename, size, pages, type, upload time, status, chunk count, and selected state.
- Actions: preview, rename, download original, delete, retry processing, and view extracted facts.
- Confirm deletion with document name.

### APIs

```text
GET    /documents?query=&type=&status=&sort=&page=&page_size=
PATCH  /documents/{document_id}              {"original_name":"..."}
GET    /documents/{document_id}/file
POST   /documents/{document_id}/retry
DELETE /documents/{document_id}
```

### Acceptance criteria

- Deleting a file immediately removes it from the current UI and it remains absent after refresh.
- Rename does not change the storage file path or invalidate citations.
- Failed documents display a readable reason and a retry action.

## F07. Query Rewriting

### Goal

Improve retrieval for vague, short, conversational, or follow-up questions.

### Algorithm

1. Receive the original question and the last six conversation messages.
2. Create one concise standalone search query without adding facts.
3. Retain the original question for answer generation and display.
4. Embed and retrieve using the rewritten query.

### Prompt constraints

The rewriting model must output JSON only:

```json
{
  "search_query": "What are the eligibility requirements for the TCS NQT application?",
  "reason": "Resolved the follow-up reference 'eligibility'."
}
```

If JSON validation fails, use the original question.

### Privacy rule

In Privacy Mode, query rewriting must use Ollama. In online mode, it may use the selected provider.

### Acceptance criteria

- The original user message is never overwritten.
- A follow-up such as `What about the deadline?` becomes a standalone query when prior context identifies the subject.
- If rewriting fails, the normal question still completes.

## F08. Smart Suggested Questions

### Goal

Help users begin useful conversations immediately after a document becomes ready.

### Output

Generate exactly 5 questions per document. Each question must be answerable from the document, unique, short (8 to 20 words), and not ask for personal inference.

### Workflow

1. After ingesting a document, sample representative chunks across beginning, middle, and end.
2. Generate five questions in structured JSON.
3. Validate uniqueness with normalized text comparison.
4. Store the questions with a document-version/hash marker.
5. Render them as clickable chips under the PDF preview.

### API

```text
GET  /documents/{document_id}/suggested-questions
POST /documents/{document_id}/suggested-questions/regenerate
```

### Acceptance criteria

- Clicking a chip sends it as a regular question.
- Questions are regenerated if the document is reprocessed or content hash changes.
- Questions do not expose raw prompt text or unsupported assumptions.

## F09. Automatic Document Classification

### Goal

Identify the document type and tailor downstream actions.

### Initial taxonomy

```text
resume
job_description
research_paper
invoice
agreement_or_policy
notice_or_circular
study_material
report
unknown
```

### Workflow

1. Use first-page text plus a diversified sample of remaining chunks.
2. Use LLM classification with a strict JSON schema.
3. Validate type against the taxonomy and clamp confidence to 0-1.
4. If confidence < 0.60, store `unknown`.
5. Classification changes suggested questions, extraction templates, and action shortcuts; it must not change source documents.

### Acceptance criteria

- An uncertain result is visibly marked `Unknown` rather than pretending certainty.
- A user can manually override classification; manual value is never overwritten automatically.
- Reprocessing preserves a manual override unless the user clears it.

## F10. Document Comparison

### Goal

Compare two to five documents and provide evidence-backed similarities, differences, and contradictions.

### Modes

- **General comparison:** key similarities and differences.
- **Change analysis:** compare two versions of the same content and identify semantic changes.
- **Criteria comparison:** compare documents against user-provided criteria, such as skills, deadlines, eligibility, or clauses.

### Request

```json
{
  "document_ids": ["<uuid-a>", "<uuid-b>"],
  "comparison_type": "general",
  "criteria": ["eligibility", "deadline", "application process"]
}
```

### Output contract

```json
{
  "summary": "...",
  "items": [
    {
      "topic": "Eligibility",
      "status": "different",
      "document_values": [
        {"document_id":"...","value":"...","citations":[...]},
        {"document_id":"...","value":"...","citations":[...]}
      ]
    }
  ]
}
```

### Acceptance criteria

- Each comparison claim has at least one citation per referenced document.
- If a criterion is absent from one document, output `not found`, not an inferred value.
- Comparison supports a Markdown table and an accessible card view.

## F11. Structured Extraction

### Goal

Turn document content into reviewable structured JSON and editable fact cards.

### Schema policy

Use document-type-specific schemas. Every field supports:

```json
{
  "value": "...",
  "confidence": 0.0,
  "citations": [{"document_id":"...","page_number":1,"chunk_id":"..."}],
  "status": "found | not_found | uncertain"
}
```

### Initial schemas

- Resume: candidate name, contact details, education, experience, skills, projects, certifications.
- Job description: role, company, location, required skills, preferred skills, experience, responsibilities, deadline.
- Invoice: vendor, invoice number, date, due date, currency, total, line items.
- Notice/circular: issuer, audience, dates, deadlines, requirements, action items.

### Rules

- Never use `null` silently for missing data; use `status=not_found`.
- Validate dates as ISO `YYYY-MM-DD` when possible, while retaining the original cited wording.
- Validate amounts as decimal + currency when possible.
- User edits create a separate `user_override` value; never overwrite raw extraction.

### Acceptance criteria

- Extracted field cards always show a citation.
- Incorrect data can be edited without editing PDF text.
- Export supports JSON and CSV for tabular schema fields.

## F12. Conversation-Aware RAG

### Goal

Make follow-up questions work without losing grounding.

### Context policy

- Use at most the last six messages or 4,000 characters of prior conversation, whichever is smaller.
- Use prior messages only to resolve references and user intent; do not treat prior assistant answers as factual evidence.
- Retrieve fresh document chunks for every new question.
- The answer prompt contains: system policy, selected document context, current question, concise conversation context, and citations metadata.

### Example

```text
Q1: What is the application deadline?
Q2: Who is eligible?
```

Q2 must resolve to the selected document/application, then retrieve relevant eligibility chunks independently.

### Acceptance criteria

- Follow-ups resolve references correctly when context is clear.
- If context is ambiguous, ask one brief clarifying question.
- Prior unsupported answers never become sources.

## F13. Question Intent Detection

### Goal

Route questions to the best answer format and workflow.

### Supported intents

```text
question_answer
summary
compare
structured_extraction
timeline
study_generate
study_grade
unknown
```

### Detection rules

- First use deterministic keyword/pattern hints.
- If uncertain, call a low-cost classifier prompt returning `{intent, confidence}`.
- If confidence < 0.60, use `question_answer`.
- Explicit UI mode always overrides automatic classification.

### Examples

- `Summarize page 3` -> `summary`
- `Compare these two resumes` -> `compare`
- `List every deadline` -> `timeline`
- `Create ten MCQs` -> `study_generate`

### Acceptance criteria

- Intent is stored with the message.
- The UI shows the chosen mode subtly and lets users change it before submission.
- Wrong classification does not block a normal answer.

## F14. Semantic Duplicate Detection

### Goal

Avoid needless duplicate storage and repeated embedding work while preserving user control.

### Detection layers

1. **Exact duplicate:** compare SHA-256 of uploaded file bytes.
2. **Near duplicate:** compare normalized extracted-text SHA-256.
3. **Semantic near duplicate:** embed a document-level summary/vector and compare cosine similarity.

### Thresholds

- `1.0`: exact content duplicate.
- `>= 0.97`: likely same document/version.
- `0.90 to 0.969`: possible related version; show comparison option, do not block upload.
- `< 0.90`: treat as distinct.

### UI behavior

- Exact duplicate: show `This document is already in your library` with options `Open existing` and `Upload anyway`.
- Likely duplicate: show similarity percentage and `Compare versions`.
- Do not compare documents across accounts.

### Acceptance criteria

- Same file uploaded twice is detected before re-embedding.
- Users can intentionally retain a separate copy.
- Original file bytes and text hash are not exposed to other users.

## F15. Evidence Heatmap and Citation Navigation

### Goal

Show exactly where the answer is supported in the PDF.

### Data requirements

During extraction, preserve page-level text. For each chunk store its page number and character range within the page. For high-precision highlights, add word bounding boxes during PDF parsing where the PDF text layer supports it.

### UI behavior

- Every answer includes numbered citations, for example `[1] TCS Notice, p. 2`.
- Clicking a citation opens the document preview at the page and highlights the cited region.
- Show a page heatmap strip where stronger color indicates more cited/relevant text.
- When bounding boxes are unavailable (OCR or malformed PDFs), highlight the nearest matching text block and label it `approximate highlight`.

### API

`GET /documents/{document_id}/pages/{page_number}/evidence?message_id=<uuid>`

### Acceptance criteria

- At least one visible citation is attached to every factual assistant paragraph.
- Navigation never claims pixel-exact highlighting for OCR-only pages.
- A user can turn heatmap overlays off.

## F16. Document Timeline Generator

### Goal

Extract dates, deadlines, and date-associated actions into an evidence-backed timeline.

### Workflow

1. Retrieve all chunks likely to contain dates using regex plus semantic search.
2. Extract event objects with an LLM using strict JSON.
3. Normalize explicit dates to ISO dates.
4. Keep relative dates (`within 30 days`) as unresolved text unless a reference date is clearly cited.
5. Deduplicate semantically equivalent events.
6. Sort dated events ascending; display undated/relative events in a separate section.

### Event schema

```json
{
  "date": "2026-08-30",
  "date_text": "30 August 2026",
  "title": "Application deadline",
  "description": "Submit the completed application.",
  "status": "dated | relative | ambiguous",
  "citations": [{"document_id":"...","page_number":2,"chunk_id":"..."}]
}
```

### Acceptance criteria

- All timeline events show citations.
- Ambiguous date formats retain original text and are marked ambiguous.
- Users can export the timeline as JSON and CSV.

## F17. Study Mode (including optional voice input and spoken answers)

### Goal

Turn study material into grounded learning activities.

### Supported activities

- Chapter/topic summary.
- Flashcards.
- Multiple-choice questions (MCQs).
- Short-answer questions.
- Quiz grading against cited document evidence.
- Weak-topic tracking based on incorrect responses.

### Output contracts

Flashcard:

```json
{
  "front": "What is retrieval-augmented generation?",
  "back": "...",
  "citations": [{"page_number": 4, "chunk_id": "..."}]
}
```

MCQ:

```json
{
  "question": "...",
  "options": ["A", "B", "C", "D"],
  "correct_option_index": 2,
  "explanation": "...",
  "citations": [{"page_number": 4, "chunk_id": "..."}]
}
```

### Voice subfeature (optional)

- Use browser Web Speech API for voice input where supported.
- Use browser `speechSynthesis` for spoken answers; do not send voice audio to a server in Privacy Mode.
- Show browser-support status and always provide normal text controls.

### Acceptance criteria

- Quiz answers and explanations are grounded in cited chunks.
- Generated questions do not require knowledge outside the selected study documents.
- A user can stop speech output immediately.

## F18. Privacy Mode

### Goal

Give users a hard guarantee that their document content and questions remain on their computer.

### Privacy Mode rules

- Force `LLM_PROVIDER=ollama`.
- Disable OpenRouter requests entirely.
- Do not send telemetry, uploads, chunks, prompts, embeddings, or audio to external services.
- Disable any CDN dependencies in the production offline build. Bundle `marked.js` and DOMPurify locally, or implement equivalent local dependencies.
- All PDFs, metadata, embeddings, chats, and extraction results reside in local storage/database.
- Show a persistent `Local-only / Privacy Mode` indicator in the UI.

### Verification endpoint

`GET /privacy/status` returns:

```json
{
  "privacy_mode": true,
  "provider": "ollama",
  "external_network_features_disabled": true
}
```

### Acceptance criteria

- With network disconnected, previously installed local models can upload, OCR, embed, retrieve, and answer questions.
- Static frontend assets required for Markdown rendering work without internet.
- Integration tests confirm no requests are issued to `openrouter.ai` when Privacy Mode is active.

---

## 7. Common RAG Quality Rules

### 7.1 Retrieval pipeline

For normal questions:

1. Validate user access and selected ready documents.
2. Determine intent.
3. Rewrite query if needed.
4. Retrieve a balanced candidate set per document.
5. Optionally rerank candidates before generation.
6. Reject weak evidence when the best similarity score is below a configured threshold.
7. Generate only from the final citations.
8. Persist answer, sources, provider, model, and intent.

### 7.2 Grounding prompt policy

Every answer-generation system prompt must communicate:

```text
Use only the supplied source excerpts for factual claims.
If the excerpts do not contain the answer, say that it was not found.
Do not invent dates, names, numbers, or requirements.
Use concise Markdown and cite source numbers after factual statements.
```

### 7.3 Error codes

Use stable machine-readable codes:

```text
AUTH_REQUIRED
FORBIDDEN
DOCUMENT_NOT_FOUND
DOCUMENT_NOT_READY
DOCUMENT_LIMIT_EXCEEDED
EMPTY_DOCUMENT_TEXT
OCR_UNAVAILABLE
OLLAMA_UNAVAILABLE
LOCAL_MODEL_MISSING
OPENROUTER_UNAVAILABLE
RATE_LIMITED
NO_RELEVANT_EVIDENCE
GENERATION_CANCELLED
PROCESSING_FAILED
```

Return safe messages to the browser; keep diagnostic details only in server logs.

## 8. Required API Additions Summary

```text
GET    /health/providers
GET    /privacy/status

POST   /auth/register
POST   /auth/login
POST   /auth/logout
POST   /auth/refresh
GET    /auth/me

POST   /conversations
GET    /conversations
GET    /conversations/{id}
PATCH  /conversations/{id}
DELETE /conversations/{id}
GET    /conversations/{id}/messages

POST   /ask
POST   /ask/stream
POST   /generations/{id}/cancel

GET    /documents
PATCH  /documents/{id}
POST   /documents/{id}/retry
GET    /documents/{id}/suggested-questions
POST   /documents/{id}/suggested-questions/regenerate
GET    /documents/{id}/pages/{page_number}/evidence

POST   /comparisons
POST   /documents/{id}/extract
GET    /documents/{id}/extractions
POST   /documents/{id}/timeline
```

## 9. Implementation Order

Implement in this order to minimize rework:

1. **F05 persistence:** introduce database models, migrations, chunk metadata, and document status.
2. **F04 authentication:** attach ownership checks before exposing richer user features.
3. **F06 document management:** build library APIs/UI on the persistent document model.
4. **F01 multi-document Q&A:** modify retrieval/citations for multiple sources.
5. **F02 and F12:** persistent chats and conversation-aware RAG.
6. **F03:** SSE streaming/cancellation.
7. **F18:** provider abstraction and Privacy Mode; bundle frontend dependencies locally.
8. **F07, F08, F09, F13:** query intelligence, suggestions, classification, and intent routing.
9. **F11 and F16:** structured extraction and timelines.
10. **F10 and F14:** comparison and duplicate detection.
11. **F15:** evidence heatmap/navigation.
12. **F17:** study experience and optional voice layer.

## 10. Testing Requirements

### Unit tests

- Chunking always advances and terminates, including tails shorter than the overlap.
- Hashing, duplicate threshold rules, date normalization, intent validation, and ownership filters.
- Provider router behavior for `ollama`, `openrouter`, and `auto` modes.

### Integration tests

- Upload text PDF, scanned PDF, invalid file, empty PDF, and OCR failure.
- Multi-document retrieval returns balanced source coverage.
- Offline answer works with a mocked/local Ollama endpoint.
- Online rate limit in `auto` falls back to Ollama exactly once.
- Privacy Mode sends no request to OpenRouter.
- Authentication prevents cross-user access.
- Cancellation stops persistence correctly.

### End-to-end tests

1. Register user.
2. Upload two PDFs.
3. Wait for `ready` status.
4. Select both and ask a comparison question.
5. Verify streaming text, document/page citations, and saved chat.
6. Reopen browser/session and verify history.
7. Turn on Privacy Mode, disconnect network, and verify an Ollama-backed answer.

## 11. Definition of Done

A feature is complete only when:

- Its acceptance criteria in this document pass.
- The API is authenticated where applicable and returns documented errors.
- UI loading, empty, failure, retry, and success states exist.
- Database migration exists for new durable data.
- Unit and integration tests cover normal and failure paths.
- No API key, password, document content, or private prompt is logged or committed.
- Privacy Mode behavior has been tested with network unavailable.

## 12. Non-Goals for the First Implementation

Do not add these until the core specification is stable:

- Payments or subscriptions.
- Collaboration/shared workspaces.
- Public document links.
- Training/fine-tuning models on user documents.
- Claiming legal, medical, financial, or compliance accuracy.

---

## Appendix A. Existing Dependency Baseline

```text
fastapi==0.115.0
uvicorn[standard]==0.30.6
python-multipart==0.0.12
pdfplumber==0.11.4
pytesseract==0.3.13
pymupdf==1.24.14
Pillow>=12.0.0
fastembed==0.8.0
numpy>=1.26
openai==1.58.1
python-dotenv==1.0.1
```

Expected additions during the production-persistence/authentication work include a database ORM/migration tool, password hashing library, JWT library, and test framework. Choose versions at implementation time and pin them in `requirements.txt`; do not expose secret values in source control.
