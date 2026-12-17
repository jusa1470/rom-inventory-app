from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app import db
from app.auth import get_creds, require_session
from app.routes.sync_api import sync_after_push
from app.services.conflicts import ask, dup_variant, guard_receipt, refresh
from app.services.conflicts import dup_new
from app.services.receiving import _apply, _build, _left, _plan, _view, _wp
from app.routes.common import discogs, shopify, webami


router = APIRouter(
    prefix="/api/orders", tags=["orders"], dependencies=[Depends(require_session)]
)


class Line(BaseModel):
    upc: str
    qty: int


class Stage(BaseModel):
    lines: list[Line]


class QtyIn(BaseModel):
    qty: int


class Push(BaseModel):
    cost_keys: list[str] = []
    title_keys: list[str] = []
    keys: list[str] | None = None
    resolutions: dict[str, dict] = {}
    bases: dict[str, dict] = {}


class Keys(BaseModel):
    keys: list[str]


class Target(BaseModel):
    action: Literal["auto", "use", "variant", "new"]
    variant_id: str | None = None
    product_id: str | None = None


@router.get("")
def list_orders(
    q: str | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    status: str = "",
):
    res = db.list_webami_orders(q.strip() if q else "", page, per_page, status)
    return {**res, "page": page, "per_page": per_page}


# fixed paths must stay above /{guid}
@router.get("/outstanding")
def outstanding():
    return {"items": db.outstanding_items()}


@router.get("/queue/count")
def queue_count():
    return {"count": len(db.rq_list())}


@router.get("/queue")
def get_queue():
    return {"items": [{**r, "plan": _view(r)} for r in db.rq_list()]}


@router.get("/queue/{guid}/{upc}/options")
def options(guid: str, upc: str, q: str = ""):
    if q.strip():
        return {"items": db.search_shopify(q.strip())}
    wp = _wp(guid, upc)
    return {"items": db.shopify_candidates(wp, 8) if wp else []}


@router.put("/queue/{guid}/{upc}/target")
def queue_target(guid: str, upc: str, body: Target):
    a = v = p = None
    if body.action == "use":
        x = db.get_variant(body.variant_id or "")
        if not x:
            raise HTTPException(404, "Variant not found")
        a, v = ("update" if x["upc"] == upc else "map"), x["variant_id"]
    elif body.action == "variant":
        if not body.product_id:
            raise HTTPException(400, "product_id required")
        a, p = "variant", body.product_id
    elif body.action == "new":
        a = "new"
    db.rq_target(guid, upc, a, v, p)
    return {"ok": True}


@router.put("/queue/{guid}/{upc}")
def queue_set(guid: str, upc: str, body: QtyIn):
    qty = min(body.qty, _left(guid, upc))
    db.rq_set(guid, upc, qty)
    return {"ok": True, "qty": qty}


@router.delete("/queue/{guid}/{upc}")
def queue_remove(guid: str, upc: str):
    db.rq_set(guid, upc, 0)
    return {"ok": True}


@router.post("/queue/remove")
def queue_remove_many(body: Keys):
    for k in body.keys:
        g, u = k.split("|", 1)
        db.rq_set(g, u, 0)
    return {"ok": True}


@router.delete("/queue")
def queue_clear():
    for r in db.rq_list():
        db.rq_set(r["order_guid"], r["upc"], 0)
    return {"ok": True}


@router.post("/queue/push")
def queue_push(body: Push = Push(), sync: bool = True, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True, "errors": []}
    client, cfg, dc, wc = shopify(creds), db.get_config(), discogs(creds), webami(creds)
    updated = variants = created = 0
    errors, conflicts, changes, res_ = [], [], [], body.resolutions
    for r in db.rq_list():
        key = f"{r['order_guid']}|{r['upc']}"
        if body.keys is not None and key not in body.keys:
            continue
        try:
            pl = _plan(r)
            cost = (r["wm_cost"] if key in body.cost_keys and r["wm_cost"] is not None
                    and pl["action"] in ("update", "map") else None)
            state, pl, cost, titles, found = guard_receipt(
                client, cfg, r, pl, body.bases.get(key, {}), cost, key in body.title_keys, res_, changes)
            conflicts += found
            if state == "push" and pl["action"] in ("new", "variant"):
                wp = _wp(r["order_guid"], r["upc"])
                if wp:
                    p, nv = _build(wp, r["upc"], r["qty"], dc)
                    pid = pl.get("product_id")
                    if pl["action"] == "new":
                        act, pid, c = dup_new(p, [nv], res_)
                        conflicts += [c] if c else []
                        state = "hold" if act == "skip" else state
                        if act == "merge":
                            pl = {"action": "variant", "product_id": pid}
                    if state == "push" and pl["action"] == "variant":
                        ok, c = dup_variant(pid, nv, res_)
                        conflicts += [c] if c else []
                        state = "push" if ok else "hold"
                        if nv.get("id"):
                            pl = {"action": "update", "variant_id": nv["id"]}
            if state == "drop":
                db.rq_set(r["order_guid"], r["upc"], 0)
            if state != "push":
                continue
            res = _apply(client, cfg, r, pl, cost, titles, dc, wc)
        except Exception as e:
            errors.append(f"{r['upc']}: {e}")
            continue
        db.rq_set(r["order_guid"], r["upc"], 0)
        updated += res in ("update", "map")
        variants += res == "variant"
        created += res == "new"
    if sync and (updated or variants or created):
        sync_after_push(creds)
    return {"ok": not errors, "updated": updated, "variants": variants,
            "created": created, "errors": errors, "conflicts": conflicts, "changes": changes}


@router.post("/receipts/{rid}/undo")
def undo_receipt(rid: int, body: dict | None = None, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True}
    r = db.get_receipt(rid)
    if not r or r["reversed_at"]:
        raise HTTPException(404, "Receipt not found or already undone")
    v = db.get_variant(r["variant_id"]) if r["variant_id"] else None
    if v:
        client, cfg = shopify(creds), db.get_config()
        refresh(client, cfg, v["product_id"])
        v = db.get_variant(r["variant_id"])
    if v and (v["inventory_quantity"] or 0) < r["qty"]:
        cid, res = f"undo|{rid}", (body or {}).get("resolutions", {})
        if cid not in res:
            return {"ok": False, "conflicts": [ask(cid, "Stock below receipt qty; set to 0?", ["skip", "mine"], str(v["inventory_quantity"]), "0")]}
        if res[cid]["choice"] != "mine":
            return {"ok": True, "skipped": True}
    if v:
        client, cfg = shopify(creds), db.get_config()
        vs = [{"id": v["variant_id"], "inventory_item_id": v["inventory_item_id"],
               "inventory_quantity": max(0, (v["inventory_quantity"] or 0) - r["qty"])}]
        try:
            client.update_variants(v["product_id"], vs, cfg)
        except RuntimeError as e:
            raise HTTPException(502, str(e))
        db.update_local(v["product_id"], {}, vs)
    db.reverse_receipt(rid)
    if v:
        sync_after_push(creds)
    return {"ok": True}


@router.post("/{guid}/stage")
def stage(guid: str, body: Stage):
    items = (db.get_webami_order(guid) or {}).get("items", [])
    for ln in body.lines:
        rs = [i for i in items if i["upc"] == ln.upc]
        if ln.qty <= 0 or not rs:
            continue
        left = max(0, sum(i["quantity"] for i in rs) - rs[0]["received"])
        db.rq_set(guid, ln.upc, min(rs[0]["queued"] + ln.qty, left))
    return {"ok": True}


@router.get("/{guid}/receipts")
def order_receipts(guid: str):
    return {"items": db.list_order_receipts(guid)}


@router.get("/{guid}")
def get_order(guid: str, q: str = "", sort: str = "position",
              direction: str = Query("asc", alias="dir"), only: str = ""):
    order = db.get_webami_order(guid, q, sort, direction, only)
    if not order:
        raise HTTPException(404, "Order not found")
    return order


@router.get("/products/{product_id}")
def get_webami_product_route(product_id: int):
    p = db.get_webami_product_by_id(product_id)
    if not p:
        raise HTTPException(404, "Product not found")
    return p