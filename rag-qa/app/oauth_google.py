"""
Google Sign-In (OAuth 2.0 authorization-code flow), for the online deployment.

This needs operator-provided credentials — `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` from an OAuth client registered at
https://console.cloud.google.com/apis/credentials, with this deployment's
public origin (e.g. `https://your-app.example.com/auth/google/callback`)
listed as an authorised redirect URI there. There is no way to ship this
pre-configured: it is tied to whoever owns the Google Cloud project this app
runs under. `config.GOOGLE_OAUTH_ENABLED` is False until both are set, and the
`/auth/google/login` route in `main.py` reports that clearly instead of
redirecting somewhere broken.

Three documented REST endpoints, called directly via `httpx` rather than
pulling in an OAuth client library for a flow this small.
"""

import httpx

from app.config import GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"

_TIMEOUT = httpx.Timeout(10.0, connect=5.0)


def build_auth_url(state: str) -> str:
    """The URL to send the browser to. `state` is an opaque CSRF token the
    caller generates and later checks against the callback's `state` param."""
    query = httpx.QueryParams(
        {
            "client_id": GOOGLE_CLIENT_ID,
            "redirect_uri": GOOGLE_REDIRECT_URI,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    return f"{AUTH_URL}?{query}"


def exchange_code(code: str) -> dict:
    """Trades the authorization code from the callback for an access token."""
    response = httpx.post(
        TOKEN_URL,
        data={
            "client_id": GOOGLE_CLIENT_ID,
            "client_secret": GOOGLE_CLIENT_SECRET,
            "code": code,
            "grant_type": "authorization_code",
            "redirect_uri": GOOGLE_REDIRECT_URI,
        },
        timeout=_TIMEOUT,
    )
    response.raise_for_status()
    return response.json()


def fetch_userinfo(access_token: str) -> dict:
    """Returns the signed-in Google account's `sub`, `email`, and `name`."""
    response = httpx.get(
        USERINFO_URL,
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=_TIMEOUT,
    )
    response.raise_for_status()
    return response.json()
