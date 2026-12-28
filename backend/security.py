import hashlib
import hmac
import os
import secrets
import time
from pwdlib import PasswordHash

from backend.db import get_connection

SECRET_KEY = os.getenv("SECRET_KEY", "dev-secret-change-in-env")
AUTH_TOKEN_TTL_SECONDS = int(os.getenv("AUTH_TOKEN_TTL_SECONDS", "86400"))

password_hasher = PasswordHash.recommended()


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    return password_hasher.verify(plain_password, password_hash)


def _sign_session_id(session_id: str) -> str:
    return hmac.new(
        SECRET_KEY.encode("utf-8"),
        session_id.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def create_session_token(user_id: int) -> str:
    session_id = secrets.token_urlsafe(24)
    expires_at = time.time() + max(1, AUTH_TOKEN_TTL_SECONDS)

    with get_connection() as conn:
        conn.execute(
            "DELETE FROM sessions WHERE expires_at <= ?",
            (time.time(),),
        )
        conn.execute(
            """
            INSERT INTO sessions (token_id, user_id, expires_at)
            VALUES (?, ?, ?)
            """,
            (session_id, user_id, expires_at),
        )
        conn.commit()

    signature = _sign_session_id(session_id)
    return f"{session_id}.{signature}"


def _parse_and_verify_token(token: str | None) -> str | None:
    if not token or "." not in token:
        return None
    session_id, signature = token.rsplit(".", 1)
    if not session_id or not signature:
        return None
    expected_sig = _sign_session_id(session_id)
    if not hmac.compare_digest(signature, expected_sig):
        return None
    return session_id


def get_user_id_by_token(token: str | None) -> int | None:
    session_id = _parse_and_verify_token(token)
    if session_id is None:
        return None

    now = time.time()
    with get_connection() as conn:
        row = conn.execute(
            "SELECT user_id, expires_at FROM sessions WHERE token_id = ?",
            (session_id,),
        ).fetchone()
        if row is None:
            return None

        if now >= row["expires_at"]:
            conn.execute("DELETE FROM sessions WHERE token_id = ?", (session_id,))
            conn.commit()
            return None

        return int(row["user_id"])


def revoke_session_token(token: str | None) -> None:
    session_id = _parse_and_verify_token(token)
    if not session_id:
        return

    with get_connection() as conn:
        conn.execute("DELETE FROM sessions WHERE token_id = ?", (session_id,))
        conn.commit()