from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.log import logger


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status, self.code, self.message = status, code, message


def body(code: str, message: str) -> dict:
    return {"error": {"code": code, "message": message}}


def install(app) -> None:
    """오류 형식 { error: { code, message } } (docs/api.md)"""

    @app.exception_handler(ApiError)
    async def _api(_: Request, e: ApiError):
        return JSONResponse(body(e.code, e.message), status_code=e.status)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, e: StarletteHTTPException):
        code = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 405: "NOT_FOUND"}.get(e.status_code, "INTERNAL")
        return JSONResponse(
            body(code, "찾을 수 없어요." if code == "NOT_FOUND" else "요청을 처리할 수 없어요."),
            status_code=404 if e.status_code == 405 else e.status_code,
        )

    @app.exception_handler(RequestValidationError)
    async def _val(_: Request, e: RequestValidationError):
        return JSONResponse(body("VALIDATION_FAILED", "입력값을 확인해 주세요."), status_code=400)

    @app.exception_handler(Exception)
    async def _any(_: Request, e: Exception):
        logger.error("unhandled error", exc_info=e)
        return JSONResponse(body("INTERNAL", "잠시 문제가 생겼어요."), status_code=500)
