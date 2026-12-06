"""First-run setup: lets the frontend fill in the backend's .env.

Safety rules (this endpoint writes secrets to disk, so it is deliberately narrow):
  * only the keys listed in FIELDS can be written - nothing else in the file is touched;
  * only requests from this machine (loopback, no proxy headers) are accepted;
  * secret values are never sent back - the status only says whether they are set;
  * AXIS_SETUP_ENABLED=false turns the whole thing off (do that in production).
"""
import base64
import os
import re
import secrets
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .. import db
from ..config import reset_settings
from ..errors import err
from ..security import reset_jwks_cache

router = APIRouter(prefix="/setup", tags=["setup"])
ENV_PATH = Path(__file__).resolve().parents[2] / ".env"

# key, label, group, secret?, required?, hint
FIELDS = [
    ("SUPABASE_URL", "Project URL", "Supabase", False, True, "Dashboard > Project Settings > API"),
    ("SUPABASE_ANON_KEY", "Anon / publishable key", "Supabase", True, False, "Used for password login"),
    ("SUPABASE_SECRET_KEY", "Secret / service_role key", "Supabase", True, True, "Server only"),
    ("DATABASE_URL", "Database connection string", "Supabase", True, True, "Dashboard > Connect > Session pooler"),
    ("CORS_ORIGINS", "Allowed frontend origins", "Core", False, False, "Comma separated. Changing it needs a backend restart"),
    ("PUBLIC_BASE_URL", "Backend public URL", "Core", False, False, "Used to build OAuth redirect URLs"),
    ("TOKEN_VAULT_KEY", "Token encryption key", "Core", True, True, "32 random bytes, base64 - can be generated"),
    ("GEMINI_API_KEY", "Gemini API key", "AI", True, True, "Google AI Studio"),
    ("GEMINI_MODEL", "Gemini model", "AI", False, False, "Check the current id in AI Studio"),
    ("SLACK_CLIENT_ID", "Slack client ID", "Slack", False, False, ""),
    ("SLACK_CLIENT_SECRET", "Slack client secret", "Slack", True, False, ""),
    ("GITHUB_CLIENT_ID", "GitHub client ID", "GitHub", False, False, ""),
    ("GITHUB_CLIENT_SECRET", "GitHub client secret", "GitHub", True, False, ""),
]
BY_KEY = {f[0]: f for f in FIELDS}
LINE = re.compile(r"^\s*([A-Z][A-Z0-9_]*)\s*=")


def _guard(request: Request) -> None:
    if os.environ.get("AXIS_SETUP_ENABLED", "true").lower() in ("0", "false", "no"):
        raise err(404, "Not found.")
    host = request.client.host if request.client else ""
    proxied = any(h in request.headers for h in ("x-forwarded-for", "forwarded", "x-real-ip"))
    if host not in ("127.0.0.1", "::1", "localhost") or proxied:
        raise err(403, "Setup is only available from the machine that runs the backend.")


def _read_env() -> dict[str, str]:
    out: dict[str, str] = {}
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text().splitlines():
            m = LINE.match(line)
            if m:
                v = line.split("=", 1)[1]
                v = v.split(" #")[0].strip() if not v.strip().startswith(("'", '"')) else v.strip().strip("'\"")
                out[m.group(1)] = v
    return out


def _write_env(updates: dict[str, str]) -> None:
    """Replace values in place, keep comments/other lines, append keys that are missing."""
    lines = ENV_PATH.read_text().splitlines() if ENV_PATH.exists() else []
    seen: set[str] = set()
    for i, line in enumerate(lines):
        m = LINE.match(line)
        if m and m.group(1) in updates:
            lines[i] = f"{m.group(1)}={updates[m.group(1)]}"
            seen.add(m.group(1))
    lines += [f"{k}={v}" for k, v in updates.items() if k not in seen]
    tmp = ENV_PATH.with_suffix(".tmp")
    tmp.write_text("\n".join(lines) + "\n")
    os.chmod(tmp, 0o600)
    tmp.replace(ENV_PATH)


def _status() -> dict:
    env = _read_env()
    fields = []
    for key, label, group, secret, required, hint in FIELDS:
        val = env.get(key, "") or os.environ.get(key, "")
        fields.append({"key": key, "label": label, "group": group, "secret": secret, "required": required,
                       "hint": hint, "isSet": bool(val), "value": None if secret else val})
    missing = [f["key"] for f in fields if f["required"] and not f["isSet"]]
    return {"fields": fields, "missingRequired": missing, "ready": not missing}


class Save(BaseModel):
    values: dict[str, str]


@router.get("/status")
def status(request: Request):
    _guard(request)
    return _status()


@router.post("/generate-vault-key")
def generate_vault_key(request: Request):
    _guard(request)
    if _read_env().get("TOKEN_VAULT_KEY"):
        raise err(409, "A token encryption key already exists. Replacing it would make stored tokens unreadable.")
    _apply({"TOKEN_VAULT_KEY": base64.b64encode(secrets.token_bytes(32)).decode()})
    return _status()


def _apply(updates: dict[str, str]) -> None:
    _write_env(updates)
    os.environ.update(updates)
    reset_settings()
    reset_jwks_cache()
    if "DATABASE_URL" in updates:  # reconnect with the new string
        db.close_pool()
        try:
            db.init_pool()
        except Exception:
            pass


@router.put("/env")
def save(body: Save, request: Request):
    _guard(request)
    updates: dict[str, str] = {}
    for k, v in body.values.items():
        if k not in BY_KEY:
            raise err(422, f"Unknown setting {k}.")
        v = v.strip()
        if "\n" in v or "\r" in v:
            raise err(422, f"{BY_KEY[k][1]} must be a single line.")
        if v == "":
            continue  # blank = leave as is (secrets are never echoed back, so blank must not erase them)
        updates[k] = v
    if "TOKEN_VAULT_KEY" in updates:
        try:
            if len(base64.b64decode(updates["TOKEN_VAULT_KEY"], validate=True)) != 32:
                raise ValueError
        except Exception:
            raise err(422, "The token encryption key must be 32 random bytes, base64 encoded.")
    if "SUPABASE_URL" in updates and not updates["SUPABASE_URL"].startswith(("http://", "https://")):
        raise err(422, "Project URL must start with https://")
    if updates:
        _apply(updates)
    out = _status()
    out["restartRequired"] = any(k in updates for k in ("CORS_ORIGINS",))
    out["saved"] = sorted(updates)
    return out


@router.get("/health")
def check(request: Request):
    """Quick connectivity test of the saved database string."""
    _guard(request)
    try:
        db.init_pool()
        with db.conn() as c:
            c.execute("select 1")
        return {"database": True}
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001
        raise err(502, f"Could not connect to the database: {type(e).__name__}")
