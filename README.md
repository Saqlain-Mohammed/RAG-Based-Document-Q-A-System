# RAG Document Q&A

A full-stack web application that lets you upload PDF documents and ask natural language questions about their content. Built on a Retrieval-Augmented Generation (RAG) pipeline — answers are grounded in the document, not hallucinated.

---

## Overview

Many workflows require extracting specific information from large PDFs — research papers, contracts, manuals, reports. Reading them manually is slow. Generic chatbots hallucinate. This project bridges the gap: upload a PDF, ask a question in plain English, and get a structured answer backed by actual excerpts from the document.

**How it works at a high level:**

1. User uploads a PDF through the web UI
2. The backend extracts the text (with OCR fallback for scanned documents)
3. The text is split into overlapping chunks and embedded into vectors
4. When a question is asked, the most relevant chunks are retrieved via cosine similarity
5. The retrieved context + question are sent to an LLM, which generates a grounded answer
6. The answer is rendered in the browser with full Markdown formatting

---

## Key Features

- **PDF Upload & Processing** — Supports text-based and scanned/image PDFs
- **OCR Fallback** — Automatically uses Tesseract OCR when standard text extraction yields nothing
- **Semantic Search** — Queries are matched to document chunks by meaning, not keywords
- **Grounded Answers** — The LLM answers only from retrieved context and cites which excerpts it used
- **Markdown Rendering** — Answers are rendered with tables, bold text, headers, and lists
- **Document History** — Uploaded documents persist in the sidebar across server restarts
- **PDF Preview** — Click a document in the sidebar to preview it inline before asking questions
- **Stop Generation** — Cancel an in-progress answer with a Stop button
- **Multi-Document Support** — Upload and switch between multiple PDFs independently

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Backend** | FastAPI 0.115, Uvicorn 0.30 |
| **Frontend** | Vanilla HTML / CSS / JavaScript (single-page) |
| **PDF Parsing** | pdfplumber 0.11 (primary), PyMuPDF 1.24 (OCR rendering) |
| **OCR** | Tesseract OCR via pytesseract 0.3 |
| **Embeddings** | fastembed 0.8 — `BAAI/bge-small-en-v1.5` (ONNX runtime, no C++ required) |
| **Vector Store** | Custom numpy + pickle store (cosine similarity) |
| **LLM API** | OpenRouter (OpenAI-compatible endpoint) |
| **LLM Model** | `openai/gpt-oss-20b:free` |
| **Markdown** | marked.js 12 + DOMPurify 3.1 (CDN) |
| **Environment** | python-dotenv |

> **No C++ compiler or Rust toolchain required.** The embedding model runs via ONNX Runtime, and the vector store is pure Python + numpy.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                     Browser (UI)                        │
│  Upload PDF ──► Ask Question ──► Rendered Answer        │
└──────────────────────┬──────────────────────────────────┘
                       │ HTTP (FastAPI)
┌──────────────────────▼──────────────────────────────────┐
│                   FastAPI Backend                       │
│                                                         │
│  POST /documents/upload                                 │
│    │                                                     │
│    ├─► pdf_parser.py                                    │
│    │     ├─ pdfplumber  (text PDFs)                     │
│    │     └─ PyMuPDF + Tesseract OCR  (scanned PDFs)    │
│    │                                                     │
│    └─► vectorstore.py                                   │
│          ├─ fastembed  (BAAI/bge-small-en-v1.5)        │
│          └─ numpy/pickle store  (chroma_db/*.pkl)       │
│                                                         │
│  POST /ask                                              │
│    ├─► vectorstore.py  (retrieve top-K chunks)          │
│    └─► rag.py  ──► OpenRouter API  ──► Answer          │
│                                                         │
│  documents.json  (persistent document registry)         │
└─────────────────────────────────────────────────────────┘
```

---

## Project Structure

```
rag-qa/
├── app/
│   ├── config.py        # API keys, model name, chunking parameters
│   ├── main.py          # FastAPI routes and document registry
│   ├── pdf_parser.py    # Text extraction (pdfplumber + OCR) and chunking
│   ├── vectorstore.py   # Embed, store, and retrieve chunks (numpy/pickle)
│   └── rag.py           # RAG pipeline: retrieve context → call LLM → return answer
├── static/
│   └── index.html       # Single-page web UI (upload, sidebar, chat)
├── uploads/             # Uploaded PDF files (auto-created)
├── chroma_db/           # Vector embeddings stored as .pkl files (auto-created)
├── documents.json       # Persistent document registry (auto-created)
├── run.py               # Uvicorn entrypoint
├── requirements.txt     # Python dependencies
├── .env                 # Environment variables (not committed)
└── .env.example         # Environment variable template
```

---

## How It Works

### Upload Flow

1. User selects a PDF in the browser
2. `POST /documents/upload` receives the file and saves it to `uploads/`
3. **Text extraction:**
   - `pdfplumber` attempts to extract text directly
   - If the result is empty (scanned PDF), PyMuPDF renders each page at 200 DPI and Tesseract OCR reads the image
4. Extracted text is split into overlapping chunks (`CHUNK_SIZE=800` chars, `CHUNK_OVERLAP=150` chars), with breaks snapped to sentence or line boundaries
5. All chunks are embedded using `BAAI/bge-small-en-v1.5` and stored as normalized vectors in `chroma_db/<doc_id>.pkl`
6. Document metadata is saved to `documents.json` so the history survives restarts

### Question-Answering Flow

1. User selects a document from the sidebar and types a question
2. `POST /ask` receives `{doc_id, question}`
3. The question is embedded with the same model
4. Cosine similarity (`embeddings @ q_vec.T`) ranks all chunks; top 6 are retrieved
5. Retrieved chunks are formatted into a context block and sent to the LLM along with the question
6. The LLM (via OpenRouter) generates an answer grounded in the provided context
7. The answer is returned as Markdown and rendered in the browser

---

## Prerequisites

- **Python 3.10+** (developed on Python 3.14)
- **Tesseract OCR** — required for scanned PDF support
  - **Windows:** Download installer from [UB Mannheim](https://github.com/UB-Mannheim/tesseract/wiki) and install to `C:\Program Files\Tesseract-OCR\`
  - **macOS:** `brew install tesseract`
  - **Linux:** `sudo apt install tesseract-ocr`
- **OpenRouter account** — free tier is sufficient. Sign up at [openrouter.ai](https://openrouter.ai)
- No C++ compiler or Rust toolchain required

---

## Installation

### 1. Clone the repository

```bash
git clone <your-repo-url>
cd rag-qa
```

### 2. Create and activate a virtual environment

```bash
python -m venv .venv
```

**Windows:**
```bash
.venv\Scripts\activate
```

**macOS / Linux:**
```bash
source .venv/bin/activate
```

### 3. Install dependencies

```bash
pip install -r requirements.txt
```

> The first run will download the `BAAI/bge-small-en-v1.5` ONNX embedding model (~130 MB). This is cached locally for all subsequent runs.

### 4. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` and add your OpenRouter API key (see [Environment Variables](#environment-variables)).

---

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `OPENROUTER_API_KEY` | Yes | Your OpenRouter API key (`sk-or-v1-...`) |
| `CHROMA_PATH` | No | Directory to store vector embeddings (default: `./chroma_db`) |

**`.env` example:**

```env
OPENROUTER_API_KEY=<your_openrouter_api_key>
CHROMA_PATH=./chroma_db
```

Never commit your `.env` file. It is excluded via `.gitignore`.

---

## Running the Project

```bash
python run.py
```

The server starts at `http://localhost:8000`. Open that URL in your browser.

Uvicorn runs with `--reload` watching only the `app/` and `static/` directories, so changes to application code hot-reload without interfering with files uploaded to `uploads/`.

---

## Usage

### Uploading a Document

1. Click **Choose File** in the left sidebar
2. Select a `.pdf` file and click **Upload**
3. Wait for processing (up to ~30 seconds for large or scanned PDFs — OCR is slow)
4. The document appears in the sidebar when ready

### Asking a Question

1. Click a document name in the sidebar to select it
2. A PDF preview appears in the main panel
3. Type your question in the input box at the bottom and press **Enter** or click **Ask**
4. The answer appears with Markdown formatting; source excerpts are shown below the answer
5. Click **Stop** in the header to cancel a slow response

### Managing Documents

- Click the **×** button next to any document in the sidebar to delete it
- Deleted documents are removed from the vector store, the upload directory, and the registry
- All other documents remain unaffected

---

## API Reference

### Upload a Document

```
POST /documents/upload
Content-Type: multipart/form-data

file: <pdf_file>
```

**Response:**
```json
{
  "doc_id": "550e8400-e29b-41d4-a716-446655440000",
  "name": "report.pdf",
  "chunks": 47
}
```

---

### Ask a Question

```
POST /ask
Content-Type: application/json

{
  "doc_id": "550e8400-e29b-41d4-a716-446655440000",
  "question": "What are the key findings?"
}
```

**Response:**
```json
{
  "answer": "The key findings are...",
  "sources": ["Excerpt 1 text...", "Excerpt 2 text..."],
  "usage": {
    "input_tokens": 812,
    "output_tokens": 203
  }
}
```

---

### List Documents

```
GET /documents
```

**Response:**
```json
[
  {
    "doc_id": "550e8400-e29b-41d4-a716-446655440000",
    "name": "report.pdf",
    "path": "uploads/550e8400-e29b-41d4-a716-446655440000.pdf",
    "chunk_count": 47
  }
]
```

---

### Delete a Document

```
DELETE /documents/{doc_id}
```

**Response:**
```json
{ "deleted": "550e8400-e29b-41d4-a716-446655440000" }
```

---

### Serve Raw PDF (for preview)

```
GET /documents/{doc_id}/file
```

Returns the raw PDF file with `Content-Type: application/pdf`.

---

## Configuration

Key parameters in [`app/config.py`](app/config.py):

| Parameter | Default | Description |
|---|---|---|
| `LLM_MODEL` | `openai/gpt-oss-20b:free` | OpenRouter model slug |
| `CHUNK_SIZE` | `800` | Characters per chunk |
| `CHUNK_OVERLAP` | `150` | Overlap between consecutive chunks |
| `TOP_K` | `6` | Number of chunks retrieved per question |

---

## Troubleshooting

**Upload hangs and never completes**
- Large or scanned PDFs can take 20–60 seconds. Wait for the "Processing PDF…" label to clear before assuming failure.
- Check the server console for exceptions.

**"Could not extract text from this PDF"**
- The PDF is image-based and OCR failed.
- Verify Tesseract is installed and the path in `pdf_parser.py` matches your system.

**`pytesseract.TesseractNotFoundError`**
- Tesseract is not on PATH or the path in `pdf_parser.py` is wrong.
- Update `tesseract_cmd` at the top of `app/pdf_parser.py` to match your installation path.

**`429 Too Many Requests` from OpenRouter**
- You have hit the free-tier rate limit. Wait a minute and retry.
- Consider switching to a different free model slug in `app/config.py`.

**Embedding model download hangs on first run**
- `BAAI/bge-small-en-v1.5` (~130 MB) is downloaded to a local cache on first use. Ensure you have an active internet connection and disk space.

**Server reloads unexpectedly after upload**
- Uvicorn is watching `uploads/`. This is fixed in `run.py` by setting `reload_dirs=["app", "static"]`.

---

## Limitations

- **File-based vector store:** Pickle files are not suitable for high-concurrency or large-scale production use. For production, replace `vectorstore.py` with a proper vector database (Qdrant, Weaviate, Pinecone).
- **Free LLM tier:** `openai/gpt-oss-20b:free` has rate limits and may return slower responses under load.
- **Single-user design:** The document registry is a shared in-memory dict. Multi-user support would require per-user namespacing.
- **English-only OCR:** Tesseract defaults to English. Multi-language PDFs require installing additional language packs and configuring `pytesseract.image_to_string(img, lang='...')`.
- **Tesseract path is hardcoded** for Windows in `pdf_parser.py`. Update this line for macOS/Linux deployments.

---

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/your-feature`
3. Make your changes
4. Commit: `git commit -m "Add your feature"`
5. Push: `git push origin feature/your-feature`
6. Open a pull request

---

## Acknowledgements

- [FastAPI](https://fastapi.tiangolo.com/) — backend framework
- [fastembed](https://github.com/qdrant/fastembed) by Qdrant — zero-dependency ONNX embeddings
- [BAAI/bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5) — embedding model
- [pdfplumber](https://github.com/jsvine/pdfplumber) — PDF text extraction
- [PyMuPDF](https://pymupdf.readthedocs.io/) — PDF rendering for OCR
- [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) — open-source OCR engine
- [OpenRouter](https://openrouter.ai/) — unified LLM API with free-tier access
- [marked.js](https://marked.js.org/) — Markdown rendering
- [DOMPurify](https://github.com/cure53/DOMPurify) — HTML sanitization
