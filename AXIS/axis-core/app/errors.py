"""The frontend reads `detail` (or `message`) from error bodies - FastAPI's HTTPException already does."""
from fastapi import HTTPException


def err(status: int, detail: str) -> HTTPException:
    return HTTPException(status_code=status, detail=detail)
