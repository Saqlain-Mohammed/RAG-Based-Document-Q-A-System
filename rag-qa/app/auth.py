"""
Authentication & data isolation (F04).

Security principles applied here:
- Passwords are never stored or logged in plain text — PBKDF2-HMAC-SHA256 with a
  random per-user salt and a high iteration count.
- Session tokens are opaque random values (secrets.token_urlsafe), not JWTs with
  guessable claims, and are looked up server-side on every request.
- No endpoint trusts a user_id supplied by the client. Every resource lookup is
  scoped to `current_user.id` at the SQL level (see queries in main.py /
  documents.py etc. — always `WHERE user_id = ?`).
- Errors returned to the client never leak whether an email exists ("invalid
  email or password" for both cases) to avoid user enumeration.
"""

import hashlib
import hmac
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import Cookie, Header, HTTPException, status

from app import db
from app.config import SESSION_TTL_HOURS

PBKDF2_ITERATIONS = 260_000
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _hash_password(password: str, salt: str) -> str:
    dk = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), bytes.fromhex(salt), PBKDF2_ITERATIONS
    )
    return dk.hex()


def _verify_password(password: str, salt: str, expected_hash: str) -> bool:
    computed = _hash_password(password, salt)
    return hmac.compare_digest(computed, expected_hash)


class AuthUser:
    __slots__ = ("id", "email", "display_name", "privacy_mode")

    def __init__(self, row):
        self.id = row["id"]
        self.email = row["email"]
        self.display_name = row["display_name"]
        self.privacy_mode = bool(row["privacy_mode"])


def register_user(email: str, password: str, display_name: str = "") -> tuple[AuthUser, str]:
    email = email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(400, "Please provide a valid email address.")
    if len(password) < 8:
        raise HTTPException(400, "Password must be at least 8 characters.")

    existing = db.query_one("SELECT id FROM users WHERE email = ?", (email,))
    if existing:
        # Deliberately generic — do not confirm the email is taken to avoid
        # account enumeration.
        raise HTTPException(400, "Could not create account with these details.")

    user_id = str(uuid.uuid4())
    salt = secrets.token_hex(16)
    password_hash = _hash_password(password, salt)

    db.execute(
        "INSERT INTO users (id, email, display_name, password_hash, salt) "
        "VALUES (?, ?, ?, ?, ?)",
        (user_id, email, display_name or email.split("@")[0], password_hash, salt),
    )
    row = db.query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    token = _create_session(user_id)
    return AuthUser(row), token


def login_user(email: str, password: str) -> tuple[AuthUser, str]:
    email = email.strip().lower()
    row = db.query_one("SELECT * FROM users WHERE email = ?", (email,))
    if row is None or not _verify_password(password, row["salt"], row["password_hash"]):
        raise HTTPException(401, "Invalid email or password.")
    token = _create_session(row["id"])
    return AuthUser(row), token


def find_or_create_google_user(google_sub: str, email: str, display_name: str) -> tuple[AuthUser, str]:
    """Resolves a verified Google identity to a local account, creating one on
    first sign-in. An existing password account with the same email is linked
    rather than duplicated — otherwise the same person ends up with two
    disconnected accounts depending on which way they sign in.
    """
    email = email.strip().lower()

    row = db.query_one("SELECT * FROM users WHERE google_sub = ?", (google_sub,))
    if row is None:
        row = db.query_one("SELECT * FROM users WHERE email = ?", (email,))
        if row is not None:
            db.execute(
                "UPDATE users SET google_sub = ?, auth_provider = 'google' WHERE id = ?",
                (google_sub, row["id"]),
            )
            row = db.query_one("SELECT * FROM users WHERE id = ?", (row["id"],))

    if row is None:
        user_id = str(uuid.uuid4())
        # Random and never handed to the user — password login can never
        # succeed against it, which is exactly right for a Google-only account.
        salt = secrets.token_hex(16)
        password_hash = secrets.token_hex(32)
        db.execute(
            "INSERT INTO users (id, email, display_name, password_hash, salt, "
            "auth_provider, google_sub) VALUES (?, ?, ?, ?, ?, 'google', ?)",
            (user_id, email, display_name or email.split("@")[0], password_hash, salt, google_sub),
        )
        row = db.query_one("SELECT * FROM users WHERE id = ?", (user_id,))

    token = _create_session(row["id"])
    return AuthUser(row), token


def _create_session(user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(hours=SESSION_TTL_HOURS)).isoformat()
    db.execute(
        "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
        (token, user_id, expires_at),
    )
    return token


def logout(token: str) -> None:
    db.execute("DELETE FROM sessions WHERE token = ?", (token,))


def _resolve_session(token: str) -> AuthUser | None:
    row = db.query_one(
        """
        SELECT u.* FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ? AND s.expires_at > datetime('now')
        """,
        (token,),
    )
    return AuthUser(row) if row else None


def get_current_user(
    session_token: str | None = Cookie(default=None),
    authorization: str | None = Header(default=None),
) -> AuthUser:
    """FastAPI dependency. Accepts either the session cookie (browser UI) or a
    Bearer token (API clients). Raises 401 if neither resolves to a live session."""
    token = session_token
    if not token and authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()

    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated.")

    user = _resolve_session(token)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired or invalid.")
    return user


def require_owned(row, user: AuthUser, not_found_msg: str = "Resource not found."):
    """Common ownership guard: treat 'exists but not yours' identically to
    'does not exist' so resource IDs can't be probed to confirm existence."""
    if row is None or row["user_id"] != user.id:
        raise HTTPException(404, not_found_msg)
    return row
