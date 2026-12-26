"""
SQLite persistence layer (F05 — Production-Ready Persistence).

Replaces the previous documents.json registry. A single connection-per-request
model is used; SQLite handles our concurrency level fine with WAL enabled.

Every user-owned table carries user_id so that ownership can be enforced at the
query level rather than trusted from the client (F04 — Data Isolation).
"""

import sqlite3
import threading
from pathlib import Path
from contextlib import contextmanager

from app.config import DB_PATH

_local = threading.local()

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

-- ── Users & sessions (F04) ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    salt          TEXT NOT NULL,
    privacy_mode  INTEGER NOT NULL DEFAULT 0,
    -- 'password' | 'google'. A Google-created row still gets a password_hash/
    -- salt (random, never handed to anyone) so the column can stay NOT NULL
    -- for both account types rather than forking the schema per provider.
    auth_provider TEXT NOT NULL DEFAULT 'password',
    google_sub    TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
-- The uniqueness constraint on google_sub is created in `_migrate()`, not
-- here — see that function for why.

CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- ── Documents (F05, F06, F09, F14) ───────────────────────────────────────────
-- status lifecycle: uploading -> processing -> ready | failed
CREATE TABLE IF NOT EXISTS documents (
    id                  TEXT PRIMARY KEY,
    user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name                TEXT NOT NULL,          -- display name, user-renameable
    original_name       TEXT NOT NULL,          -- as uploaded, never changes
    path                TEXT NOT NULL,
    size_bytes          INTEGER NOT NULL DEFAULT 0,
    page_count          INTEGER NOT NULL DEFAULT 0,
    char_count          INTEGER NOT NULL DEFAULT 0,
    chunk_count         INTEGER NOT NULL DEFAULT 0,
    extracted_via       TEXT NOT NULL DEFAULT '',   -- 'text' | 'ocr' | 'mixed'
    status              TEXT NOT NULL DEFAULT 'uploading',
    error_message       TEXT NOT NULL DEFAULT '',
    doc_type            TEXT NOT NULL DEFAULT 'unknown',
    doc_type_confidence REAL NOT NULL DEFAULT 0.0,
    doc_type_source     TEXT NOT NULL DEFAULT 'auto',  -- 'auto' | 'user'
    content_hash        TEXT NOT NULL DEFAULT '',      -- sha256 of raw file (F14 exact)
    text_hash           TEXT NOT NULL DEFAULT '',      -- sha256 of normalized text (F14 near)
    doc_vector          BLOB,                          -- mean-pooled embedding (F14 semantic)
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_user   ON documents(user_id, status);
CREATE INDEX IF NOT EXISTS idx_documents_chash  ON documents(user_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_documents_thash  ON documents(user_id, text_hash);

-- Page-level text, required for citation navigation (F15) and timelines (F16)
CREATE TABLE IF NOT EXISTS pages (
    doc_id      TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,               -- 1-indexed
    text        TEXT NOT NULL,
    via         TEXT NOT NULL DEFAULT 'text',   -- 'text' | 'ocr'
    PRIMARY KEY (doc_id, page_number)
);

-- Chunks never span a page boundary, so every retrieved passage maps to exactly
-- one page number. That is what makes "click a citation, jump to the page"
-- (F15) exact rather than approximate.
CREATE TABLE IF NOT EXISTS chunks (
    id          TEXT PRIMARY KEY,
    doc_id      TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,          -- 1-based
    chunk_index INTEGER NOT NULL,          -- 0-based within the document
    text        TEXT NOT NULL,
    text_hash   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id, page_number, chunk_index);

-- ── Conversations (F02) ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS conversations (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      TEXT NOT NULL DEFAULT 'New conversation',
    title_source TEXT NOT NULL DEFAULT 'auto',   -- 'auto' | 'user'
    mode       TEXT NOT NULL DEFAULT 'document_qa',  -- document_qa|compare|study
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);

-- Document selection is per-conversation (F01). Deleting a conversation must not
-- delete documents, hence the join table rather than a column.
CREATE TABLE IF NOT EXISTS conversation_documents (
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    doc_id          TEXT NOT NULL,
    PRIMARY KEY (conversation_id, doc_id)
);

CREATE TABLE IF NOT EXISTS messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL,              -- 'user' | 'assistant'
    content         TEXT NOT NULL DEFAULT '',   -- markdown
    status          TEXT NOT NULL DEFAULT 'complete',  -- complete|streaming|interrupted|failed
    intent          TEXT NOT NULL DEFAULT '',   -- F13
    rewritten_query TEXT NOT NULL DEFAULT '',   -- F07, kept separate from content
    grounding       TEXT NOT NULL DEFAULT '',   -- supported|partial|conflicting|not_found
    provider        TEXT NOT NULL DEFAULT '',   -- ollama|openrouter (spec §5.2.4)
    model           TEXT NOT NULL DEFAULT '',
    error_message   TEXT NOT NULL DEFAULT '',
    usage_json      TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);

-- ── Citations (F15) ──────────────────────────────────────────────────────────
-- doc_id is intentionally NOT a foreign key: a citation must survive the deletion
-- of its document so old conversations stay readable (degraded, not broken).
CREATE TABLE IF NOT EXISTS citations (
    id          TEXT PRIMARY KEY,
    message_id  TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    doc_id      TEXT NOT NULL,
    doc_name    TEXT NOT NULL DEFAULT '',       -- snapshot, survives doc deletion
    chunk_id    TEXT NOT NULL DEFAULT '',
    page_number INTEGER NOT NULL DEFAULT 0,
    score       REAL NOT NULL DEFAULT 0.0,
    marker      INTEGER NOT NULL DEFAULT 0,     -- the [n] shown in the answer
    quote       TEXT NOT NULL DEFAULT '',
    -- Character span of the claim inside the answer text, when it can be
    -- located; enables highlighting the specific sentence a citation supports.
    claim_span_start INTEGER,
    claim_span_end   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_citations_msg ON citations(message_id, marker);

-- ── Suggested questions (F08) ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS suggested_questions (
    id       TEXT PRIMARY KEY,
    doc_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    ordinal  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_suggested_doc ON suggested_questions(doc_id, ordinal);

-- ── Structured extraction (F11) ──────────────────────────────────────────────
-- original value and user correction are stored side by side so the AI result is
-- never destroyed by an edit.
CREATE TABLE IF NOT EXISTS extractions (
    id            TEXT PRIMARY KEY,
    doc_id        TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    schema_key    TEXT NOT NULL,                 -- e.g. 'resume', 'invoice'
    field         TEXT NOT NULL,
    value         TEXT NOT NULL DEFAULT '',
    user_value    TEXT,                          -- NULL = not corrected
    found         TEXT NOT NULL DEFAULT 'not_found',  -- found|not_found|uncertain
    confidence    REAL NOT NULL DEFAULT 0.0,
    chunk_id      TEXT NOT NULL DEFAULT '',
    page_start    INTEGER NOT NULL DEFAULT 0,
    quote         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (doc_id, schema_key, field)
);

-- ── Timeline events (F16) ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS timeline_events (
    id          TEXT PRIMARY KEY,
    doc_id      TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    date_iso    TEXT NOT NULL DEFAULT '',       -- '' when relative/ambiguous
    raw_text    TEXT NOT NULL,                  -- original wording, always preserved
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    kind        TEXT NOT NULL DEFAULT 'explicit',  -- explicit|relative|ambiguous
    chunk_id    TEXT NOT NULL DEFAULT '',
    page_start  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_timeline_doc ON timeline_events(doc_id, date_iso);

-- ── Comparisons (F10) ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS comparisons (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode        TEXT NOT NULL,                  -- general|version|criteria
    criteria    TEXT NOT NULL DEFAULT '',
    doc_ids     TEXT NOT NULL,                  -- json array, snapshot
    doc_names   TEXT NOT NULL DEFAULT '[]',
    result_json TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comparisons_user ON comparisons(user_id, created_at DESC);

-- ── Study mode (F17) ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS study_sets (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL DEFAULT '',
    kind        TEXT NOT NULL,                  -- summary|flashcards|mcq|short_answer
    doc_ids     TEXT NOT NULL,                  -- json array
    payload_json TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_studysets_user ON study_sets(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS study_attempts (
    id           TEXT PRIMARY KEY,
    study_set_id TEXT NOT NULL REFERENCES study_sets(id) ON DELETE CASCADE,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_index   INTEGER NOT NULL DEFAULT 0,
    topic        TEXT NOT NULL DEFAULT '',
    user_answer  TEXT NOT NULL DEFAULT '',
    score        REAL NOT NULL DEFAULT 0.0,     -- 0.0 .. 1.0
    feedback     TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_attempts_topic ON study_attempts(user_id, topic);

-- ── Duplicate detection (F14) ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS duplicate_flags (
    id             TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    new_doc_id     TEXT NOT NULL,
    existing_doc_id TEXT NOT NULL,
    level          TEXT NOT NULL,               -- exact|near|semantic
    similarity     REAL NOT NULL DEFAULT 0.0,
    resolution     TEXT NOT NULL DEFAULT 'pending',  -- pending|kept|discarded|opened_existing
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_dupes_user ON duplicate_flags(user_id, resolution);
"""


def _connect() -> sqlite3.Connection:
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def get_conn() -> sqlite3.Connection:
    """One connection per thread. Uvicorn's threadpool reuses threads, so this
    amortises connection setup without sharing a connection across threads."""
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = _connect()
        _local.conn = conn
    return conn


@contextmanager
def tx():
    """Transaction scope. Rolls back on any exception so a failed operation never
    leaves half-written rows behind (cross-feature requirement: data integrity)."""
    conn = get_conn()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def _migrate(conn: sqlite3.Connection) -> None:
    """Additive schema changes for databases created before a given column
    existed. `CREATE TABLE IF NOT EXISTS` only helps on a fresh database — an
    existing `users` table from before Google Sign-In was added needs these
    columns added explicitly, or every login on an upgraded install would fail
    with 'no such column'.
    """
    if "index_state" not in {r["name"] for r in conn.execute("PRAGMA table_info(documents)")}:
        conn.execute("ALTER TABLE documents ADD COLUMN index_state TEXT NOT NULL DEFAULT 'complete'")
        conn.execute("ALTER TABLE documents ADD COLUMN indexed_count INTEGER NOT NULL DEFAULT 0")
    if "retrieval" not in {r["name"] for r in conn.execute("PRAGMA table_info(citations)")}:
        conn.execute("ALTER TABLE citations ADD COLUMN retrieval TEXT NOT NULL DEFAULT 'similarity'")
    existing = {row["name"] for row in conn.execute("PRAGMA table_info(users)")}
    if "auth_provider" not in existing:
        conn.execute("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'")
    if "google_sub" not in existing:
        # SQLite cannot add a UNIQUE column via ALTER TABLE, so the column is
        # added plain here and the uniqueness constraint follows as a separate
        # index below — run only now that the column is guaranteed to exist,
        # whether it just got added or came from a fresh CREATE TABLE.
        conn.execute("ALTER TABLE users ADD COLUMN google_sub TEXT")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub)")


def init_db() -> None:
    conn = get_conn()
    conn.executescript(SCHEMA)
    _migrate(conn)
    conn.commit()


# ── small query helpers ───────────────────────────────────────────────────────

def query(sql: str, params: tuple = ()) -> list[sqlite3.Row]:
    return get_conn().execute(sql, params).fetchall()


def query_one(sql: str, params: tuple = ()) -> sqlite3.Row | None:
    return get_conn().execute(sql, params).fetchone()


def execute(sql: str, params: tuple = ()) -> None:
    with tx() as conn:
        conn.execute(sql, params)


def execute_many(sql: str, seq: list[tuple]) -> None:
    with tx() as conn:
        conn.executemany(sql, seq)
