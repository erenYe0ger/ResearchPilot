from datetime import datetime, timedelta, timezone
import os
from typing import Optional

from fastapi import Header, HTTPException, Query, Request
import jwt

SESSION_COOKIE_NAME = "rp_session"
JWT_ALGORITHM = "HS256"
SESSION_TTL_DAYS = 7


def _get_jwt_secret() -> str:
    return os.getenv("JWT_SECRET", "dev-insecure-secret-change-in-production")


def create_session_token(user: dict) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user["user_id"],
        "email": user["email"],
        "name": user["name"],
        "picture": user.get("picture"),
        "iat": now,
        "exp": now + timedelta(days=SESSION_TTL_DAYS),
    }
    return jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_session_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, _get_jwt_secret(), algorithms=[JWT_ALGORITHM])
        return {
            "user_id": payload["sub"],
            "email": payload["email"],
            "name": payload["name"],
            "picture": payload.get("picture"),
        }
    except jwt.PyJWTError:
        return None


def get_current_user(request: Request) -> Optional[dict]:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        return None
    return decode_session_token(token)


def get_owner_id(
    request: Request,
    x_guest_id: Optional[str] = Header(default=None),
    guest_id: Optional[str] = Query(default=None),
) -> str:
    user = get_current_user(request)
    if user:
        return f"user:{user['user_id']}"

    resolved_guest = x_guest_id or guest_id
    if resolved_guest:
        return f"guest:{resolved_guest}"

    raise HTTPException(
        status_code=401,
        detail="Missing session cookie or X-Guest-Id header",
    )
