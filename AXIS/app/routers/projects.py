"""Projects, canvases, rules, API keys, audit feed."""
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel

from ..config import get_settings
from ..db import Jsonb, conn
from ..errors import err
from ..security import current_user, new_api_key, require_project
from ..services import canvas as CV
from ..services import knowledge as K

router = APIRouter(tags=["projects"])


def _project(r: dict) -> dict:
    return {"id": str(r["id"]), "name": r["name"], "description": r["description"] or "", "updatedAt": K.iso(r["updated_at"])}


class ProjectIn(BaseModel):
    name: str
    description: str = ""


class ProjectPatch(BaseModel):
    name: str | None = None
    description: str | None = None


@router.get("/projects")
def list_projects(user: dict = Depends(current_user)):
    with conn() as c:
        rows = c.execute("select * from project where organization_id=%s order by updated_at desc", (user["organization_id"],)).fetchall()
    return [_project(r) for r in rows]


@router.post("/projects", status_code=201)
def create_project(body: ProjectIn, user: dict = Depends(current_user)):
    name = body.name.strip()
    if not name:
        raise err(422, "Project name is required.")
    with conn() as c:
        if c.execute("select 1 from project where organization_id=%s and lower(name)=lower(%s)", (user["organization_id"], name)).fetchone():
            raise err(409, "A project with this name already exists.")
        p = c.execute("insert into project (organization_id, name, description) values (%s,%s,%s) returning *",
                      (user["organization_id"], name, body.description.strip())).fetchone()
        c.execute("insert into project_member (project_id, user_id, role) values (%s,%s,'owner')", (p["id"], user["id"]))
    return _project(p)


@router.patch("/projects/{pid}")
def update_project(body: ProjectPatch, project: dict = Depends(require_project)):
    name = body.name.strip() if body.name is not None else project["name"]
    if not name:
        raise err(422, "Project name is required.")
    with conn() as c:
        if body.name is not None and c.execute(
            "select 1 from project where organization_id=%s and lower(name)=lower(%s) and id<>%s", (project["organization_id"], name, project["id"])
        ).fetchone():
            raise err(409, "Another project already uses this name.")
        desc = body.description.strip() if body.description is not None else project["description"]
        p = c.execute("update project set name=%s, description=%s where id=%s returning *", (name, desc, project["id"])).fetchone()
    return _project(p)


@router.delete("/projects/{pid}", status_code=204)
def delete_project(project: dict = Depends(require_project)):
    with conn() as c:
        c.execute("delete from project where id=%s", (project["id"],))
    return Response(status_code=204)


# ------------------------------------------------------------------ canvases
def _latest(c, pid, kind):
    return c.execute("select * from canvas_version where project_id=%s and kind=%s order by version desc limit 1", (pid, kind)).fetchone()


@router.get("/projects/{pid}/structural")
def get_structural(project: dict = Depends(require_project)):
    with conn() as c:
        cur = _latest(c, project["id"], "structural")
        hist = c.execute("select version, created_at, summary from canvas_version where project_id=%s and kind='structural' order by version desc",
                         (project["id"],)).fetchall()
    return {"nodes": cur["nodes"] if cur else [], "edges": cur["edges"] if cur else [], "version": cur["version"] if cur else 0,
            "history": [{"version": h["version"], "at": K.iso(h["created_at"]), "summary": h["summary"]} for h in hist]}


class CanvasIn(BaseModel):
    nodes: list[dict]
    edges: list[dict] = []


@router.put("/projects/{pid}/structural")
def save_structural(body: CanvasIn, project: dict = Depends(require_project), user: dict = Depends(current_user)):
    msg = CV.validate_structural(body.nodes)
    if msg:
        raise err(422, msg)
    nodes, edges = CV.clean_nodes(body.nodes), CV.clean_edges(body.edges)
    with conn() as c:                                       # one transaction: canvas version + rules + audit, all or nothing
        c.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"canvas:{project['id']}",))  # two saves cannot both become v5
        cur = _latest(c, project["id"], "structural")
        version = (cur["version"] if cur else 0) + 1
        added, superseded = CV.sync_structural_rules(c, project["id"], CV.constraints_from_canvas(nodes, edges, version))
        summary = f"{len(nodes)} nodes, {len(edges)} links — {added} new / {superseded} superseded rules"
        c.execute("insert into canvas_version (project_id, kind, version, nodes, edges, summary, created_by) values (%s,'structural',%s,%s,%s,%s,%s)",
                  (project["id"], version, Jsonb(nodes), Jsonb(edges), summary, user["id"]))
        K.audit(c, project["id"], "system", "A.X.I.S.", f"Structural canvas saved as v{version}", note=f"{added} rules generated, {superseded} superseded.")
        K.touch_project(c, project["id"])
    return {"version": version, "added": added, "superseded": superseded}


@router.get("/projects/{pid}/dev")
def get_dev(project: dict = Depends(require_project)):
    with conn() as c:
        cur = _latest(c, project["id"], "dev")
    return {"nodes": cur["nodes"] if cur else [], "edges": cur["edges"] if cur else []}


@router.put("/projects/{pid}/dev", status_code=204)
def save_dev(body: CanvasIn, project: dict = Depends(require_project), user: dict = Depends(current_user)):
    msg = CV.validate_dev(body.nodes, body.edges)
    if msg:
        raise err(422, msg)
    nodes, edges = CV.clean_nodes(body.nodes), CV.clean_edges(body.edges)
    with conn() as c:
        c.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"dev:{project['id']}",))
        cur = _latest(c, project["id"], "dev")
        c.execute("insert into canvas_version (project_id, kind, version, nodes, edges, created_by) values (%s,'dev',%s,%s,%s,%s)",
                  (project["id"], (cur["version"] if cur else 0) + 1, Jsonb(nodes), Jsonb(edges), user["id"]))
        K.audit(c, project["id"], "system", "A.X.I.S.", "Development flow saved", note=f"{len(nodes)} stages, {len(edges)} dependencies.")
        K.touch_project(c, project["id"])
    return Response(status_code=204)


# ------------------------------------------------------------------ rules
@router.get("/projects/{pid}/rules")
def list_rules(project: dict = Depends(require_project)):
    with conn() as c:
        return K.list_rules(c, project["id"])


# ------------------------------------------------------------------ API keys
def _key(r: dict) -> dict:
    return {"id": str(r["id"]), "label": r["label"], "prefix": r["prefix"], "last4": r["last4"], "lastUsed": K.iso(r["last_used_at"]),
            "createdAt": K.iso(r["created_at"]), "status": r["status"]}


@router.get("/projects/{pid}/keys")
def list_keys(project: dict = Depends(require_project)):
    with conn() as c:
        return [_key(r) for r in c.execute("select * from api_key where project_id=%s order by created_at desc", (project["id"],)).fetchall()]


class KeyIn(BaseModel):
    label: str


@router.post("/projects/{pid}/keys", status_code=201)
def create_key(body: KeyIn, project: dict = Depends(require_project), user: dict = Depends(current_user)):
    label = body.label.strip()
    if not label:
        raise err(422, "Enter a label for this key.")
    secret, key_hash, last4 = new_api_key()
    with conn() as c:
        c.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"keys:{project['id']}",))
        n = c.execute("select count(*) as n from api_key where project_id=%s and status='active'", (project["id"],)).fetchone()["n"]
        if n >= get_settings().max_active_keys:
            raise err(422, "Revoke an existing key before generating a new one.")
        row = c.execute("insert into api_key (project_id, created_by, label, key_hash, last4) values (%s,%s,%s,%s,%s) returning *",
                        (project["id"], user["id"], label[:255], key_hash, last4)).fetchone()
        K.audit(c, project["id"], "system", "A.X.I.S.", f"API key created for {label}", note=f"Key ending {last4}.")
    return {"key": _key(row), "secret": secret}      # the ONLY time the secret is ever returned


@router.post("/projects/{pid}/keys/{key_id}/revoke", status_code=204)
def revoke_key(key_id: str, project: dict = Depends(require_project)):
    with conn() as c:
        row = c.execute("update api_key set status='revoked', revoked_at=now() where id=%s and project_id=%s and status='active' returning label",
                        (key_id, project["id"])).fetchone()
        if not row:
            raise err(404, "Key not found.")
        K.audit(c, project["id"], "system", "A.X.I.S.", f"API key revoked for {row['label']}")
    return Response(status_code=204)


# ------------------------------------------------------------------ audit feed (all projects of the organization)
@router.get("/audit")
def audit_feed(user: dict = Depends(current_user)):
    with conn() as c:
        rows = c.execute(
            """select a.*, p.name as project_name from audit_event a join project p on p.id = a.project_id
               where p.organization_id=%s order by a.at desc limit 200""", (user["organization_id"],)).fetchall()
    out = []
    for r in rows:
        d = {"id": str(r["id"]), "at": K.iso(r["at"]), "kind": r["kind"], "agent": r["agent"], "request": r["request"],
             "projectId": str(r["project_id"]), "projectName": r["project_name"]}
        if r["constraint_ref"]:
            d["constraintRef"] = r["constraint_ref"]
        if r["approved"] is not None:
            d["approved"] = r["approved"]
        if r["note"]:
            d["note"] = r["note"]
        out.append(d)
    return out
