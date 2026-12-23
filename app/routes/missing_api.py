from concurrent.futures import ThreadPoolExecutor
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from app import db
from app.auth import get_creds, require_session
from app.db.connection import strip_gid
from app.db.missing import current
from app.routes.common import dry_response, push_result, shopify
from app.services.conflicts import check, gone, refresh

router = APIRouter(prefix="/api/missing", tags=["missing"], dependencies=[Depends(require_session)])
Kind = Literal["products", "variants"]


class Item(BaseModel):
    kind: Kind
    id: str
    field: str | None = None
    value: str | None = None


class Items(BaseModel):
    items: list[Item]


class Push(BaseModel):
    keys: list[str] | None = None
    resolutions: dict[str, dict] = {}


class StageAll(BaseModel):
    kind: Kind
    q: str = ""
    fields: list[str] = []
    groups: list[str] = []
    exclude: list[str] = []


@router.get("")
def missing(kind: Kind = "products", q: str | None = None,
            fields: list[str] | None = Query(None), page: int = Query(1, ge=1),
            per_page: int = Query(50, ge=1, le=200),
            groups: list[str] | None = Query(None), suggested: bool = False):
    if "genres" in (fields or []) and not db.dump_ready():
        raise HTTPException(400, "No Discogs masters imported. Import first (Dashboard).")
    res = db.list_missing(kind, fields or [], q.strip() if q else "", page, per_page,
                          groups or [], None, suggested)
    return {**res, "page": page, "per_page": per_page}


@router.post("/stage")
def stage(body: Items):
    db.mq_set([i.model_dump() for i in body.items if i.field and (i.value or "").strip()])
    return {"ok": True}


@router.get("/queue")
def queue():
    return {"items": db.mq_list()}


@router.post("/queue/remove")
def queue_remove(body: Items):
    db.mq_remove([i.model_dump() for i in body.items])
    return {"ok": True}


def _do_product(client, cfg, cats, pid, f, force=()):
    f = {k: v.strip() for k, v in f.items() if (v or "").strip()}
    price, cost, weight, image = (f.pop(k, None) for k in ("price", "cost", "weight", "image"))
    vs = []
    for v in db.get_product_detail(pid)["variants"]:
        d = {}
        if price and ("price" in force or float(v["price"] or 0) <= 0):
            d["price"] = price
        if cost and ("cost" in force or float(v["cost"] or 0) <= 0):
            d["cost"] = cost
        if weight and ("weight" in force or float(v["weight"] or 0) <= 0 or not v["weight_unit"]):
            d["weight"] = float(weight)
        if d:
            vs.append({"id": v["variant_id"], **d})
    if vs:
        client.update_variants(pid, vs, cfg)
    if "tags" in f:
        f["tags"] = [t.strip() for t in f["tags"].split(",") if t.strip()]
    if image:
        client.upload_image(pid, image)
    if "genres" in f:
        f["genres"] = [g.strip() for g in f["genres"].split(",") if g.strip()]
    if "category" in f:
        name = f.pop("category")
        if name not in cats:
            cats[name] = client.find_category(name)
        f["category_id"], f["category_name"] = strip_gid(cats[name]["id"]), cats[name]["name"]
    client.update_product(pid, f, cfg)
    return f


def _do_variants(client, cfg, pid, items):
    vs, imgs = [], []
    for id_, f in items:
        f = {k: v.strip() for k, v in f.items() if (v or "").strip()}
        img = f.pop("image", None)
        if "weight" in f:
            f["weight"] = float(f["weight"])
        if f:
            vs.append({"id": id_, **f})
        if img:
            imgs.append((id_, img))
    if vs:
        client.update_variants(pid, vs, cfg)
    errs = {}
    for id_, img in imgs:
        try:
            client.set_variant_image(pid, id_, img)
        except Exception as e:
            errs[id_] = str(e)
    return vs, errs


def _collect(client, cfg, body):
    conflicts, live, force, early, changes = [], {}, {}, [], []
    pg, vby = {}, {}
    for r in db.mq_list():
        if body.keys is not None and f"{r['kind']}|{r['id']}" not in body.keys:
            continue
        pid, key = r["product_id"], {k: r[k] for k in ("kind", "id", "field")}
        cid = f"missing|{r['kind']}|{r['id']}|{r['field']}"
        label = f"{r['title']}: {r['field']}"
        try:
            if pid and pid not in live:
                live[pid] = refresh(client, cfg, pid, changes)
        except Exception as e:
            early.append(f"{label}: {e}")
            continue
        now = current(r["kind"], r["id"], r["field"]) if live.get(pid) else None
        if now is None:
            act, c = gone(cid, label, body.resolutions)
        else:
            act, val, c = check(cid, label, r["base"], now, r["value"], body.resolutions,
                                r["field"] in ("tags", "genres"))
        conflicts += [c] if c else []
        if act == "drop":
            db.mq_remove([key])
        if act != "write":
            continue
        if body.resolutions.get(cid, {}).get("choice") in ("mine", "edit"):
            force.setdefault(r["id"], set()).add(r["field"])
        if r["kind"] == "products":
            pg.setdefault(r["id"], {})[r["field"]] = val
        else:
            vby.setdefault(r["product_id"], {}).setdefault(r["id"], {})[r["field"]] = val
    return pg, vby, force, conflicts, changes, early


def _run(client, cfg, pg, vby, force):
    cats: dict = {}
    gen = {i: [g.strip() for g in f["genres"].split(",") if g.strip()]
           for i, f in pg.items() if set(f) == {"genres"}}
    gen = {i: g for i, g in gen.items() if g}
    pg = {i: f for i, f in pg.items() if i not in gen}
    tasks = [("p", i, f) for i, f in pg.items()]
    tasks += [("v", pid, list(d.items())) for pid, d in vby.items()]

    def run(t):
        try:
            if t[0] == "p":
                return t, _do_product(client, cfg, cats, t[1], t[2], force.get(t[1], ())), None
            return t, _do_variants(client, cfg, t[1], t[2]), None
        except Exception as e:
            return t, None, e

    pushed, errors = 0, []
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(run, tasks))
    for t, res, err in results:
        if err:
            errors.append(f"{t[1]}: {err}")
        elif t[0] == "p":
            db.update_local(t[1], res, [])
            db.mq_remove([{"kind": "products", "id": t[1], "field": x} for x in t[2]])
            pushed += 1
        else:
            vs, errs = res
            if vs:
                db.update_local(t[1], {}, vs)
            errors += [f"{i}: {e}" for i, e in errs.items()]
            for id_, fields in t[2]:
                if id_ in errs:
                    continue
                db.mq_remove([{"kind": "variants", "id": id_, "field": x} for x in fields])
                pushed += 1
    if gen:
        try:
            client.set_product_genres(gen, cfg)
            for i, g in gen.items():
                db.update_local(i, {"genres": g}, [])
                db.mq_remove([{"kind": "products", "id": i, "field": "genres"}])
            pushed += len(gen)
        except Exception as e:
            errors.append(f"genres batch: {e}")
    return pushed, errors


@router.post("/queue/push")
def queue_push(body: Push = Push(), sync: bool = True, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return dry_response(pushed=0)
    cfg, client = db.get_config(), shopify(creds)
    pg, vby, force, conflicts, changes, early = _collect(client, cfg, body)
    pushed, errors = _run(client, cfg, pg, vby, force)
    return push_result(creds, sync, pushed, early + errors, conflicts, changes, pushed=pushed)


@router.post("/stage-all")
def stage_all(body: StageAll):
    if "genres" in body.fields and not db.dump_ready():
        raise HTTPException(400, "No Discogs masters imported. Import first (Dashboard).")
    res = db.list_missing(body.kind, body.fields, body.q.strip(), 1, None,
                          body.groups, None, True)
    ex, items = set(body.exclude), []
    for r in res["items"]:
        if f"{body.kind}|{r['id']}" in ex:
            continue
        for f in r["missing"]:
            v = (r["suggest"].get(f) or "").strip()
            if v and f not in r["staged"]:
                items.append({"kind": body.kind, "id": r["id"], "field": f, "value": v})
    db.mq_set(items)
    return {"ok": True, "staged": len(items)}