"""One shared connection pool. Every request borrows a connection and returns it."""
from contextlib import contextmanager
from typing import Iterator

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb  # noqa: F401  (re-exported for routers)
from psycopg_pool import ConnectionPool

from .config import get_settings
from .errors import err

_pool: ConnectionPool | None = None


def init_pool() -> None:
    global _pool
    if _pool is not None:
        return
    s = get_settings()
    if not s.database_url:  # not configured yet: the frontend /setup page fills it in
        return
    # prepare_threshold=None: Supabase's transaction pooler (port 6543) does not support prepared statements.
    _pool = ConnectionPool(
        s.database_url,
        min_size=1,
        max_size=10,
        kwargs={"row_factory": dict_row, "prepare_threshold": None},
        open=True,
    )


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


@contextmanager
def conn() -> Iterator[psycopg.Connection]:
    """`with conn() as c:` -> commits on success, rolls back on error."""
    if _pool is None:
        raise err(503, "Database is not configured or not reachable. Check DATABASE_URL in .env (or use the /setup page).")
    with _pool.connection() as c:
        yield c


def vec(v: list[float]) -> str:
    """pgvector accepts the text form '[0.1,0.2,...]' - so we need no extra driver package."""
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"
