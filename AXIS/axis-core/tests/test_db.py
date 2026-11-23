"""Real Postgres 16 + pgvector 0.8.1: schema, hybrid search, supersession, RLS."""
import pathlib
import uuid

import psycopg
import pytest

from app import db
from app.services import knowledge as K
from app.services import retrieval


@pytest.fixture()
def project(server):
    with db.conn() as c:
        uid = uuid.uuid4()
        c.execute("insert into auth.users (id, email) values (%s,%s)", (uid, f"{uid}@t.io"))
        org = c.execute("insert into organization (name) values ('T') returning id").fetchone()["id"]
        c.execute("insert into app_user (id, organization_id, name, email_address, role) values (%s,%s,'T',%s,'Technical Lead')", (uid, org, f"{uid}@t.io"))
        pid = c.execute("insert into project (organization_id, name) values (%s,%s) returning id", (org, f"p-{uid}")).fetchone()["id"]
    return {"pid": pid, "org": org, "uid": uid}


def mk(c, pid, title, body, **kw):
    return K.insert_node(c, pid, kind=kw.pop("kind", "decision"), title=title, body=body, severity="medium",
                         source_type="slack", source_label="#eng", **kw)


def test_refs_are_sequential_per_project(project):
    with db.conn() as c:
        a = mk(c, project["pid"], "One", "first rule body")
        b = mk(c, project["pid"], "Two", "second rule body", kind="constraint")
        assert (a["ref"], b["ref"]) == ("D-101", "C-102")
        x = mk(c, project["pid"], "Canvas", "cv", ref="CV-DB", origin_key="k1")
        y = mk(c, project["pid"], "Canvas2", "cv2", ref="CV-DB", origin_key="k2")
        assert (x["ref"], y["ref"]) == ("CV-DB", "CV-DB-2")        # name clash gets a suffix instead of an error


def test_hybrid_search_ranks_and_filters(project, server):
    pid = project["pid"]
    with db.conn() as c:
        r = mk(c, pid, "Use Redis for session caching", "All session caching goes through Redis with a one hour ttl.")
        mk(c, pid, "Databases only via the Auth Service", "Billing must not connect to the main database directly.", kind="constraint")
        mk(c, pid, "Public traffic enters through the gateway", "No service may bypass the API gateway.", kind="constraint")
        old = mk(c, pid, "Cache sessions in memory", "Sessions are cached in process memory using redis-like dict.")
        K.supersede(c, old["id"], r["id"])                         # old is now 'superseded'
        other = c.execute("insert into project (organization_id, name) values (%s,%s) returning id", (project["org"], "other")).fetchone()["id"]
        mk(c, other, "Redis is forbidden elsewhere", "Redis session cache in another project.")
    with db.conn() as c:
        res = retrieval.search(c, pid, "how should I cache user sessions with redis")
    refs = [n["title"] for n in res]
    assert refs[0] == "Use Redis for session caching"
    assert "Cache sessions in memory" not in refs                  # superseded rules are never returned
    assert "Redis is forbidden elsewhere" not in refs               # another project's rule never leaks
    top = res[0]
    assert top["similarity"] > 0.15 and top["score"] > 1 / 61       # both lists contributed (RRF > single list max 1/61)
    # keyword-only match: query shares a word but the vector side may rank it low; it must still appear
    with db.conn() as c:
        res2 = retrieval.search(c, pid, "gateway")
    assert res2[0]["title"].startswith("Public traffic")


def test_trace_links_and_expansion(project, server):
    pid = project["pid"]
    with db.conn() as c:
        old = mk(c, pid, "Use MySQL", "The database is MySQL for all services in production.")
        new = mk(c, pid, "Use PostgreSQL", "The database is PostgreSQL for all services in production.")
        K.supersede(c, old["id"], new["id"])
        res = retrieval.search(c, pid, "postgresql production database")
        assert res[0]["title"] == "Use PostgreSQL"
        assert {"link": "supersedes", "direction": "out", "ref": old["ref"], "title": "Use MySQL", "status": "superseded"} in res[0]["related"]
        rules = K.list_rules(c, pid)
        assert next(r for r in rules if r["id"] == str(new["id"]))["supersedes"] == old["ref"]
        with pytest.raises(psycopg.errors.CheckViolation):
            c.execute("insert into trace_link (source_node_id, target_node_id, link_type) values (%s,%s,'supersedes')", (new["id"], new["id"]))


def test_indexes_exist(server):
    with db.conn() as c:
        idx = {r["indexname"]: r["indexdef"] for r in c.execute("select indexname, indexdef from pg_indexes where tablename in ('knowledge_node','evidence')").fetchall()}
    assert "hnsw" in idx["knowledge_node_embedding_hnsw"] and "vector_cosine_ops" in idx["knowledge_node_embedding_hnsw"]
    assert "gin" in idx["knowledge_node_keyword_gin"]
    assert "hnsw" in idx["evidence_embedding_hnsw"]


def test_rls_isolates_organizations(project, dburl):
    # a second organization with its own project and a secret key row
    with db.conn() as c:
        uid2 = uuid.uuid4()
        c.execute("insert into auth.users (id, email) values (%s,%s)", (uid2, f"{uid2}@o.io"))
        org2 = c.execute("insert into organization (name) values ('O2') returning id").fetchone()["id"]
        c.execute("insert into app_user (id, organization_id, name, email_address, role) values (%s,%s,'B',%s,'Project Manager')", (uid2, org2, f"{uid2}@o.io"))
        p2 = c.execute("insert into project (organization_id, name) values (%s,'secret-proj') returning id", (org2,)).fetchone()["id"]
        mk(c, p2, "Org2 secret rule", "Only org two may read this rule body.")
        c.execute("insert into api_key (project_id, created_by, label, key_hash, last4) values (%s,%s,'k','h'||%s,'abcd')", (p2, uid2, str(uid2)))
        c.execute("grant select on all tables in schema public to authenticated")      # Supabase grants this by default
        c.execute("grant usage on schema auth to authenticated")
        c.execute("grant execute on function auth.uid() to authenticated")
    with psycopg.connect(dburl, autocommit=False) as raw:
        raw.execute("set local role authenticated")
        raw.execute("select set_config('request.jwt.claim.sub', %s, true)", (str(project["uid"]),))
        names = [r[0] for r in raw.execute("select name from project").fetchall()]
        assert all(n != "secret-proj" for n in names) and len(names) == 1
        assert raw.execute("select count(*) from knowledge_node where title='Org2 secret rule'").fetchone()[0] == 0
        assert raw.execute("select count(*) from api_key").fetchone()[0] == 0           # no policy => invisible
        assert raw.execute("select count(*) from integration_secret").fetchone()[0] == 0
        raw.rollback()
    with psycopg.connect(dburl) as raw:                       # the owner role (what Core uses) still sees everything
        assert raw.execute("select count(*) from project").fetchone()[0] >= 2


# ---------------------------------------------------------------- 0005: document sources
MIGRATION_0005 = (pathlib.Path(__file__).resolve().parents[1] / "supabase/migrations/0005_document_sources.sql").read_text()


def test_document_source_needs_no_integration(project):
    with db.conn() as c:
        row = c.execute(
            "insert into source (project_id, integration_id, source_type, external_id, name) values (%s,null,'document','doc-1','srs.pdf') returning *",
            (project["pid"],)).fetchone()
    assert row["integration_id"] is None and row["status"] == "queued" and row["error"] is None


def test_slack_source_without_integration_is_rejected(project):
    for stype in ("slack_channel", "github_repo"):
        with pytest.raises(psycopg.errors.CheckViolation) as e:
            with db.conn() as c:
                c.execute("insert into source (project_id, integration_id, source_type, external_id, name) values (%s,null,%s,'C1','#eng')",
                          (project["pid"], stype))
        assert e.value.diag.constraint_name == "source_integration_required"


def test_source_rules_that_were_already_there_still_hold(project):
    with pytest.raises(psycopg.errors.CheckViolation):             # unknown source_type
        with db.conn() as c:
            c.execute("insert into source (project_id, source_type, external_id, name) values (%s,'wiki','w1','wiki')", (project["pid"],))
    with pytest.raises(psycopg.errors.NotNullViolation):           # every source belongs to a project
        with db.conn() as c:
            c.execute("insert into source (source_type, external_id, name) values ('document','d1','a.md')")
    with db.conn() as c:                                           # a Slack source WITH an integration is fine
        integ = c.execute("insert into integration (project_id, platform, external_account_id) values (%s,'slack','T1') returning id",
                          (project["pid"],)).fetchone()["id"]
        c.execute("insert into source (project_id, integration_id, source_type, external_id, name) values (%s,%s,'slack_channel','C1','#eng')",
                  (project["pid"], integ))


def _source_shape(c):
    cols = c.execute("""select column_name, is_nullable, column_default from information_schema.columns
                        where table_name='source' order by column_name""").fetchall()
    cons = c.execute("select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid='source'::regclass order by conname").fetchall()
    return cols, cons


def test_migration_0005_can_run_twice(project, dburl):
    with db.conn() as c:
        before = _source_shape(c)
    with psycopg.connect(dburl, autocommit=True) as raw:
        raw.execute(MIGRATION_0005)
        raw.execute(MIGRATION_0005)
    with db.conn() as c:
        cols, cons = after = _source_shape(c)
    assert after == before
    types = [x["def"] for x in cons if "source_type" in x["def"] and "integration_id" not in x["def"]]
    assert len(types) == 1 and all(v in types[0] for v in ("slack_channel", "github_repo", "document"))
    assert {x["column_name"]: x["is_nullable"] for x in cols}["integration_id"] == "YES"
    assert {x["column_name"]: x["is_nullable"] for x in cols}["project_id"] == "NO"


def test_migration_0005_backfills_existing_sources(dburl):
    """A database that stopped at 0004 and already holds Slack sources: 0005 gives them their project."""
    root = pathlib.Path(__file__).resolve().parents[1]
    admin = dburl.replace("axis_pytest", "postgres")
    old = dburl.replace("axis_pytest", "axis_pytest_0004")
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute("drop database if exists axis_pytest_0004")
        c.execute("create database axis_pytest_0004 encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'")
    try:
        with psycopg.connect(old, autocommit=True) as c:
            for f in [root / "scripts/test_bootstrap.sql", *sorted((root / "supabase/migrations").glob("000[1-4]_*.sql"))]:
                c.execute(f.read_text())
            org = c.execute("insert into organization (name) values ('T') returning id").fetchone()[0]
            pid = c.execute("insert into project (organization_id, name) values (%s,'p') returning id", (org,)).fetchone()[0]
            integ = c.execute("insert into integration (project_id, platform, external_account_id) values (%s,'slack','T1') returning id", (pid,)).fetchone()[0]
            c.execute("insert into source (integration_id, source_type, external_id, name) values (%s,'slack_channel','C1','#eng')", (integ,))
            c.execute(MIGRATION_0005)
            c.execute(MIGRATION_0005)
            assert c.execute("select project_id, status, integration_id from source").fetchall() == [(pid, "done", integ)]
            c.execute("insert into source (project_id, source_type, external_id, name) values (%s,'document','d1','a.md')", (pid,))
            assert c.execute("select status from source where source_type='document'").fetchone()[0] == "queued"
            with pytest.raises(psycopg.errors.CheckViolation):
                c.execute("insert into source (project_id, source_type, external_id, name) values (%s,'slack_channel','C2','#ops')", (pid,))
    finally:
        with psycopg.connect(admin, autocommit=True) as c:
            c.execute("drop database if exists axis_pytest_0004")
