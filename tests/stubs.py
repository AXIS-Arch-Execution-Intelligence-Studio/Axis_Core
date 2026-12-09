"""Fake Supabase Auth + fake Gemini + fake Slack token endpoint, served from one local HTTP server.
They let us run the REAL Core code end to end without internet access or real accounts."""
import json
import re
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import jwt
import psycopg
from cryptography.hazmat.primitives.asymmetric import ec
from jwt.algorithms import ECAlgorithm

PRIV = ec.generate_private_key(ec.SECP256R1())
KID = "test-kid-1"
USERS: dict[str, dict] = {}       # email -> {id, password}
REFRESH: dict[str, str] = {}      # refresh token -> email
CALLS: list[tuple[str, str, dict]] = []   # (method, path, headers) so tests can assert on what Core sent
LLM_FAIL = {"on": False}
SECRET_KEY = "sb_secret_test"
BASE = {"url": ""}
DB_URL = {"url": ""}


def issue(email: str, ttl: int = 3600, **over) -> dict:
    u = USERS[email]
    now = int(time.time())
    claims = {"sub": u["id"], "email": email, "aud": "authenticated", "iss": f"{BASE['url']}/auth/v1", "iat": now, "exp": now + ttl, **over}
    tok = jwt.encode(claims, PRIV, algorithm="ES256", headers={"kid": KID})
    rt = uuid.uuid4().hex
    REFRESH[rt] = email
    return {"access_token": tok, "refresh_token": rt, "token_type": "bearer", "expires_in": ttl}


def make_token(sub: str, **over) -> str:
    now = int(time.time())
    claims = {"sub": sub, "aud": "authenticated", "iss": f"{BASE['url']}/auth/v1", "iat": now, "exp": now + 3600, **over}
    return jwt.encode(claims, PRIV, algorithm="ES256", headers={"kid": KID})


def _gemini_reply(prompt: str) -> dict:
    if LLM_FAIL["on"]:
        raise RuntimeError("down")
    if "TEXTS:" in prompt:
        items = []
        for m in re.finditer(r"\[(\d+)\] (.+?)(?=\n\n\[\d+\]|\Z)", prompt.split("TEXTS:", 1)[1], re.S):
            i, raw = int(m.group(1)), m.group(2)
            txt, quote = raw.lower(), raw.strip()[:150]
            if "redis" in txt and "instead" in txt:
                items.append({"source_index": i, "kind": "decision", "title": "Use Memcached for caching instead of Redis",
                              "body": "We switched session caching from Redis to Memcached.", "severity": "medium", "confidence": 0.9, "forbidden_terms": ["redis"], "quote": quote})
            elif "redis" in txt:
                items.append({"source_index": i, "kind": "decision", "title": "Use Redis for session caching",
                              "body": "All session caching goes through Redis.", "severity": "high", "confidence": 0.9, "forbidden_terms": ["mongodb"], "quote": quote})
            elif "must" in txt or "never" in txt:
                items.append({"source_index": i, "kind": "constraint", "title": "Rule from text " + str(i), "body": txt[:120], "severity": "low", "confidence": 0.7, "quote": quote})
        return {"items": items}
    if "EXISTING RULE" in prompt:
        return {"relation": "replaces" if "memcached" in prompt.lower() else "unrelated"}
    if "REQUEST:" in prompt:
        req = prompt.split("REQUEST:", 1)[1].split("\n\n", 1)[0].lower()
        m = re.search(r"- ([A-Z]+-[0-9A-Z-]+) \[", prompt)
        return {"violates": "sqlite" in req and bool(m), "constraint_ref": m.group(1) if m else None, "reason": "It introduces SQLite."}
    return {}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):  # silence
        pass

    def _send(self, code, body=None, ctype="application/json"):
        data = b"" if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        ct = self.headers.get("Content-Type", "")
        if "json" in ct:
            return json.loads(raw or b"{}")
        return {k: v[0] for k, v in parse_qs(raw.decode()).items()}

    def do_GET(self):
        u = urlparse(self.path)
        CALLS.append(("GET", u.path, dict(self.headers)))
        if u.path == "/auth/v1/.well-known/jwks.json":
            jwk = json.loads(ECAlgorithm.to_jwk(PRIV.public_key()))
            jwk.update({"kid": KID, "alg": "ES256", "use": "sig"})
            return self._send(200, {"keys": [jwk]})
        self._send(404, {"error": "nf"})

    def do_DELETE(self):
        CALLS.append(("DELETE", self.path, dict(self.headers)))
        m = re.match(r"/auth/v1/admin/users/(.+)", self.path)
        if m:
            for e, u in list(USERS.items()):
                if u["id"] == m.group(1):
                    USERS.pop(e)
            return self._send(200, {})
        self._send(404, {})

    def do_POST(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        body = self._body()
        CALLS.append(("POST", u.path, dict(self.headers)))
        if u.path == "/auth/v1/admin/users":
            if self.headers.get("apikey") != SECRET_KEY:
                return self._send(401, {"msg": "bad key"})
            email = body["email"].lower()
            if email in USERS:
                return self._send(422, {"msg": "A user with this email address has already been registered", "error_code": "email_exists"})
            if len(body.get("password", "")) < 6:
                return self._send(422, {"msg": "Password should be at least 6 characters", "error_code": "weak_password"})
            uid = str(uuid.uuid4())
            USERS[email] = {"id": uid, "password": body["password"]}
            with psycopg.connect(DB_URL["url"], autocommit=True) as c:        # same as Supabase: user row lives in auth.users
                c.execute("insert into auth.users (id, email) values (%s,%s)", (uid, email))
            return self._send(200, {"id": uid, "email": email, "user_metadata": body.get("user_metadata")})
        if u.path == "/auth/v1/token":
            grant = q.get("grant_type", [""])[0]
            if grant == "password":
                usr = USERS.get(body.get("email", "").lower())
                if not usr or usr["password"] != body.get("password"):
                    return self._send(400, {"error": "invalid_grant", "error_description": "Invalid login credentials"})
                return self._send(200, issue(body["email"].lower()))
            if grant == "refresh_token":
                email = REFRESH.pop(body.get("refresh_token", ""), None)
                if not email:
                    return self._send(400, {"error": "invalid_grant"})
                return self._send(200, issue(email))
        if u.path == "/auth/v1/logout":
            return self._send(204)
        if u.path == "/slack/token":     # fake oauth.v2.access
            return self._send(200, {"ok": body.get("code") == "good-code", "error": "invalid_code", "authed_user": {"access_token": "xoxp-test-token", "scope": "channels:read"},
                                    "team": {"name": "Acme Workspace"}})
        m = re.match(r"/v1beta/models/[^:]+:generateContent", u.path)
        if m:
            try:
                prompt = body["contents"][0]["parts"][0]["text"]
                out = _gemini_reply(prompt)
            except Exception:
                return self._send(500, {"error": "down"})
            return self._send(200, {"candidates": [{"content": {"parts": [{"text": json.dumps(out)}]}}]})
        self._send(404, {})


def start() -> tuple[ThreadingHTTPServer, str]:
    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    url = f"http://127.0.0.1:{srv.server_address[1]}"
    BASE["url"] = url
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, url
