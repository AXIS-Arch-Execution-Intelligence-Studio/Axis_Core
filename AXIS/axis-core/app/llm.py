"""Tiny Gemini REST client. We ask for JSON and validate it with pydantic.

If the model answers with garbage we raise LLMError - callers decide whether to retry or degrade.
"""
import json
from typing import Type, TypeVar

import requests
from pydantic import BaseModel, ValidationError

from .config import get_settings

T = TypeVar("T", bound=BaseModel)


class LLMError(Exception):
    pass


def generate_json(prompt: str, model: Type[T], *, timeout: float = 30.0, system: str | None = None) -> T:
    s = get_settings()
    if not s.gemini_api_key:
        raise LLMError("GEMINI_API_KEY is not set")
    url = f"{s.gemini_base_url}/v1beta/models/{s.gemini_model}:generateContent"
    body: dict = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
    }
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    try:
        r = requests.post(url, json=body, headers={"x-goog-api-key": s.gemini_api_key}, timeout=timeout)
        r.raise_for_status()
        text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
        return model.model_validate(json.loads(text))
    except (requests.RequestException, KeyError, IndexError, ValueError, ValidationError) as e:
        raise LLMError(str(e)[:300]) from e
