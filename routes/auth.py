from datetime import datetime, timezone
import logging
import os
from typing import Optional
from urllib.parse import urlencode

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
import httpx

from auth import SESSION_COOKIE_NAME, SESSION_TTL_DAYS, create_session_token, get_current_user
from db import get_db
from models import UserInfo

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"


def _get_google_config(request: Request) -> tuple[str, str, str]:
    client_id = os.getenv("GOOGLE_CLIENT_ID")
    client_secret = os.getenv("GOOGLE_CLIENT_SECRET")
    if not client_id or not client_secret:
        raise HTTPException(
            status_code=503,
            detail="Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.",
        )

    redirect_uri = os.getenv(
        "GOOGLE_REDIRECT_URI",
        str(request.url_for("google_callback")),
    )
    return client_id, client_secret, redirect_uri


@router.get("/google/login")
async def google_login(request: Request):
    client_id, _, redirect_uri = _get_google_config(request)
    params = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "access_type": "offline",
            "prompt": "select_account",
        }
    )
    return RedirectResponse(url=f"{GOOGLE_AUTH_URL}?{params}")


@router.get("/google/callback", name="google_callback")
async def google_callback(request: Request, code: Optional[str] = None, error: Optional[str] = None):
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000")

    if error or not code:
        return RedirectResponse(url=f"{frontend_url}?auth_error={error or 'missing_code'}")

    client_id, client_secret, redirect_uri = _get_google_config(request)

    async with httpx.AsyncClient(timeout=15) as client:
        token_res = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if token_res.status_code != 200:
            logger.error("Google token exchange failed: %s", token_res.text)
            return RedirectResponse(url=f"{frontend_url}?auth_error=token_exchange_failed")

        access_token = token_res.json().get("access_token")
        user_res = await client.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if user_res.status_code != 200:
            logger.error("Google userinfo failed: %s", user_res.text)
            return RedirectResponse(url=f"{frontend_url}?auth_error=userinfo_failed")

        profile = user_res.json()

    user_doc = {
        "user_id": profile["id"],
        "email": profile["email"],
        "name": profile.get("name") or profile["email"],
        "picture": profile.get("picture"),
        "last_login_at": datetime.now(timezone.utc),
    }

    await get_db()["users"].update_one(
        {"user_id": user_doc["user_id"]},
        {"$set": user_doc, "$setOnInsert": {"created_at": datetime.now(timezone.utc)}},
        upsert=True,
    )

    session_token = create_session_token(user_doc)
    is_prod = os.getenv("ENVIRONMENT", "development") == "production"

    response = RedirectResponse(url=frontend_url)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_token,
        httponly=True,
        secure=is_prod,
        samesite="none" if is_prod else "lax",
        max_age=SESSION_TTL_DAYS * 24 * 60 * 60,
        path="/",
    )
    return response


@router.get("/me", response_model=Optional[UserInfo])
async def get_me(request: Request):
    user = get_current_user(request)
    if not user:
        return None
    return UserInfo(**user)


@router.post("/logout")
async def logout():
    is_prod = os.getenv("ENVIRONMENT", "development") == "production"
    response = RedirectResponse(url=os.getenv("FRONTEND_URL", "http://localhost:3000"), status_code=200)
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        samesite="none" if is_prod else "lax",
        secure=is_prod,
    )
    return {"ok": True}
