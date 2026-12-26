from dotenv import load_dotenv
import os

load_dotenv()

# ── Provider modes (spec §5.1) ───────────────────────────────────────────────
# auto = prefer online, then fall back to Ollama; users can override in the UI.
# Privacy Mode always overrides this and forces 'ollama'.
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "auto").lower()

# Online mode. NOTE: OpenRouter's free-tier catalogue changes over time — slugs
# get promoted to paid or rate-limited without notice. `GET /health/providers`
# reports the current model's status.
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
DEFAULT_CHAT_MODEL = "nvidia/nemotron-3.5-super-vl:free"
OPENROUTER_MODEL = os.getenv("OPENROUTER_MODEL") or DEFAULT_CHAT_MODEL
FREE_CHAT_MODELS = [DEFAULT_CHAT_MODEL, "google/gemma-4-31b-it:free", "prime-intellect/intellect-4:free"]
OPENROUTER_BASE_URL = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")

# Offline mode (one-time setup: `ollama pull llama3.2`)
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")

# ── Storage ──────────────────────────────────────────────────────────────────
DATA_DIR = os.getenv("DATA_DIR", "./data")
DB_PATH = os.getenv("DB_PATH", os.path.join(DATA_DIR, "app.db"))
DOCUMENT_STORAGE_PATH = os.getenv("DOCUMENT_STORAGE_PATH", os.path.join(DATA_DIR, "uploads"))
VECTOR_STORAGE_PATH = os.getenv("VECTOR_STORAGE_PATH", os.path.join(DATA_DIR, "chroma_db"))

# ── RAG pipeline ─────────────────────────────────────────────────────────────
CHUNK_SIZE = 800
CHUNK_OVERLAP = 150
TOP_K = 6
TOP_K_PER_DOCUMENT = 4   # per-document cap in multi-doc Q&A (F01) so one long
                         # document cannot consume all the source slots

# Chunks sampled per document for whole-document intents (summary, timeline,
# comparison). Higher than TOP_K_PER_DOCUMENT because these need coverage of the
# document rather than the closest few passages.
BROAD_CHUNKS_PER_DOCUMENT = 12
MAX_SELECTED_DOCUMENTS = 10
# Below this cosine score the evidence is treated as too weak to answer from
# (spec §7.1.6). Calibrated against BAAI/bge-small-en-v1.5: on-topic questions
# score ~0.75-0.81, clearly off-topic ones ~0.39-0.42. 0.45 sits above the
# off-topic band with margin, and deliberately errs toward answering — the
# grounding prompt already makes the model say "not found" when excerpts are
# retrieved but unhelpful, which is a better user experience than a hard refusal.
MIN_RELEVANCE_SCORE = 0.45

# ── Duplicate detection thresholds (F14) ────────────────────────────────────
DUPLICATE_TEXT_THRESHOLD = 0.97
DUPLICATE_SEMANTIC_THRESHOLD = 0.92

# ── Classification confidence (F09) ─────────────────────────────────────────
CLASSIFICATION_MIN_CONFIDENCE = 0.55

# ── Auth (F04) ───────────────────────────────────────────────────────────────
SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "168"))  # 7 days
SESSION_COOKIE_NAME = "session_token"

# ── Google Sign-In (optional) ────────────────────────────────────────────────
# Off unless both are set. There is no way to ship these pre-filled: Google
# Sign-In requires an OAuth client registered under someone's own Google Cloud
# project at https://console.cloud.google.com/apis/credentials, with this
# deployment's exact origin listed as an authorised redirect URI. Until an
# operator does that and sets these two variables, `/auth/google/login`
# reports itself as unavailable instead of redirecting somewhere broken.
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "")
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "http://localhost:8000/auth/google/callback")
# Where the browser lands after a successful sign-in. Relative by default,
# which is correct once the frontend is built and served by this same FastAPI
# process (`npm start`); point it at the Vite dev server's origin instead
# (e.g. "http://localhost:5173/chat") if testing this against `npm run dev`.
GOOGLE_POST_LOGIN_REDIRECT = os.getenv("GOOGLE_POST_LOGIN_REDIRECT", "/")
# Where a failed/cancelled sign-in sends the browser back to, with `?error=`
# appended — the login page reads it and shows the reason instead of the
# raw JSON a mid-navigation API error would otherwise render as.
GOOGLE_LOGIN_ERROR_REDIRECT = os.getenv("GOOGLE_LOGIN_ERROR_REDIRECT", "/login")
GOOGLE_OAUTH_ENABLED = bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)
