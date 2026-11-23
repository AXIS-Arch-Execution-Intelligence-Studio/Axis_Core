"""AES-256-GCM token vault. Ported from the frontend's dev-oauth/vault.mjs.

AAD (additional authenticated data) = the secret's row id, so a ciphertext copied to another
row will not decrypt.
"""
import base64
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .config import get_settings


def _key() -> bytes:
    raw = get_settings().token_vault_key
    if not raw:
        raise RuntimeError("TOKEN_VAULT_KEY is not set")
    k = base64.b64decode(raw)
    if len(k) != 32:
        raise RuntimeError("TOKEN_VAULT_KEY must decode to exactly 32 bytes")
    return k


def encrypt(plaintext: str, aad: str) -> tuple[bytes, bytes]:
    nonce = os.urandom(12)
    ct = AESGCM(_key()).encrypt(nonce, plaintext.encode(), aad.encode())
    return nonce, ct


def decrypt(nonce: bytes, ciphertext: bytes, aad: str) -> str:
    return AESGCM(_key()).decrypt(bytes(nonce), bytes(ciphertext), aad.encode()).decode()
