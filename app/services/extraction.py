"""Raw text -> candidate rules, using Gemini. Cheap filter first, so we do not pay for small talk.
extract_rules() retries 3 times, then raises LLMError - the caller decides what that means."""
import re
import time
from typing import Literal

from pydantic import BaseModel, Field

from ..llm import LLMError, generate_json


class Candidate(BaseModel):
    source_index: int = Field(ge=0)
    kind: Literal["requirement", "decision", "constraint"]
    title: str = Field(min_length=3, max_length=200)
    body: str = Field(min_length=3, max_length=1500)
    severity: Literal["high", "medium", "low"] = "medium"
    confidence: float = Field(default=0.8, ge=0, le=1)
    forbidden_terms: list[str] = []
    quote: str = ""          # the exact sentence of the source text the rule comes from


class ExtractionResult(BaseModel):
    items: list[Candidate] = []


# words that usually signal a team decision or rule
_SIGNAL = re.compile(
    r"\b(must|must not|should not|shouldn'?t|never|always|decid(?:ed|e)|agreed?|we(?:'ll| will| are going to)|going forward|"
    r"from now on|do not|don'?t|forbidden|required?|requirement|policy|standard|constraint|instead of|deprecat\w+|"
    r"no longer|migrate|use [A-Za-z0-9_.-]+ (?:for|instead)|banned|only)\b",
    re.I,
)


def _squash(t: str) -> str:
    return re.sub(r"\s+", " ", t).strip().lower()


def quote_in(text: str, quote: str) -> bool:
    """True when `quote` really appears in `text` (ignoring case and line breaks)."""
    q = _squash(quote)
    return len(q) >= 8 and q in _squash(text)


def looks_like_a_rule(text: str, evidence_type: str = "message") -> bool:
    long_form = evidence_type in ("pull_request", "issue")   # PR / issue titles + descriptions are worth a look
    if len(text.strip()) < (10 if long_form else 30):
        return False
    return True if long_form else bool(_SIGNAL.search(text))


SYSTEM = (
    "You read engineering team conversations, pull requests and documents. "
    "Extract ONLY explicit, durable rules the team has adopted: requirements, decisions, constraints. "
    "Ignore chit-chat, questions, status updates, and anything tentative. "
    "Never invent rules. If nothing qualifies return {\"items\": []}."
)


def extract_rules(texts: list[str]) -> list[Candidate]:
    """texts[i] is numbered i. Returns candidates that point back at their text with source_index."""
    if not texts:
        return []
    numbered = "\n\n".join(f"[{i}] {t[:1800]}" for i, t in enumerate(texts))
    prompt = (
        "Return JSON: {\"items\":[{\"source_index\":int,\"kind\":\"requirement|decision|constraint\","
        "\"title\":\"short imperative title\",\"body\":\"one or two sentences\",\"severity\":\"high|medium|low\","
        "\"confidence\":0-1,\"quote\":\"the exact sentence copied from the text\",\"forbidden_terms\":[\"lowercase phrases whose presence in a code request would break the rule\"]}]}\n\n"
        f"TEXTS:\n{numbered}"
    )
    last: LLMError | None = None
    for attempt in range(3):  # report: ingestion retries up to 3 times
        try:
            res = generate_json(prompt, ExtractionResult, system=SYSTEM, timeout=45)
            # a rule must quote its source: drop any whose quote is not found in the text it points at
            return [c for c in res.items if c.source_index < len(texts) and quote_in(texts[c.source_index], c.quote)]
        except LLMError as e:
            last = e
            time.sleep(0.5 * (attempt + 1))
    raise last  # type: ignore[misc]
