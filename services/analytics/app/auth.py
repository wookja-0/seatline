"""관리자 API: 사용자 JWT(RS256, JWKS 5분 캐시) + role=admin. 없거나 무효 401, admin 아님 403."""

import jwt
from fastapi import HTTPException, Request

from app.errors import ApiError


class Admin:
    def __init__(self, jwks_url: str, client: jwt.PyJWKClient | None = None):
        self.jwks = client or jwt.PyJWKClient(jwks_url, cache_keys=True, lifespan=300)

    def claims(self, token: str) -> dict:
        key = self.jwks.get_signing_key_from_jwt(token).key
        return jwt.decode(token, key, algorithms=["RS256"], audience="seatline", issuer="seatline-user")

    async def __call__(self, request: Request) -> dict:
        h = request.headers.get("authorization", "")
        if not h.startswith("Bearer "):
            raise ApiError(401, "UNAUTHENTICATED", "로그인이 필요해요.")
        try:
            c = self.claims(h[7:])
        except (jwt.PyJWTError, HTTPException, Exception):
            raise ApiError(401, "UNAUTHENTICATED", "로그인이 필요해요.") from None
        if c.get("role") != "admin":
            raise ApiError(403, "FORBIDDEN", "권한이 없어요.")
        return c
