from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app import db
from app.auth import get_creds, require_session
from app.routes.sync_api import sync_after_push
from app.routes.common import shopify, webami
from app.services.conflicts import check, gone, refresh


router = APIRouter(
    prefix="/api/prices", tags=["prices"], dependencies=[Depends(require_session)]
)


def _f(title: str | None = None, vendor: str | None = None, type: str | None = None,
       increase: bool = False, decrease: bool = False, review: bool = False) -> dict:
    return {"title": (title or "").strip(), "vendor": (vendor or "").strip(), "type": type or "",
            "increase": increase, "decrease": decrease, "review": review}


class Ids(BaseModel):
    variant_ids: list[str]


class PushIds(Ids):
    resolutions: dict[str, dict] = {}


class PriceIn(BaseModel):
    price: float


class Resolve(BaseModel):
    variant_id: str
    upc: str


@router.get("")
def list_changes(page: int = Query(1, ge=1), per_page: int = Query(50, ge=1, le=200),
                 f: dict = Depends(_f)):
    return {**db.list_price_changes(f, page, per_page), "page": page, "per_page": per_page}


@router.post("/resolve")
def resolve(body: Resolve, creds: dict = Depends(get_creds)):
    client = webami(creds)
    try:
        page = client.fetch_product(f"/{body.upc.strip()}")
    except Exception as e:
        raise HTTPException(502, str(e))
    if not page.get("title") or page.get("price") is None:
        raise HTTPException(404, "No valid WebAMI product or price for that UPC")
    db.resolve_price_check(body.variant_id, body.upc.strip(), page["title"], page["price"])
    return {"ok": True}


@router.get("/queue")
def get_queue():
    return {"items": db.list_price_queue()}


@router.post("/queue/add")
def queue_add(body: Ids):
    db.price_queue_add(body.variant_ids)
    return {"ok": True}


@router.post("/queue/remove")
def queue_remove(body: Ids):
    db.price_queue_remove(body.variant_ids)
    return {"ok": True}


@router.post("/queue/filtered")
def queue_filtered(action: str, f: dict = Depends(_f)):
    db.price_queue_filtered(f, action == "add")
    return {"ok": True}


@router.put("/queue/{variant_id}")
def queue_set(variant_id: str, body: PriceIn):
    if body.price <= 0:
        raise HTTPException(400, "Price must be positive")
    db.price_queue_set(variant_id, round(body.price, 2))
    return {"ok": True}


@router.post("/queue/push")
def queue_push(body: PushIds | None = None, sync: bool = True, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True, "pushed": 0, "errors": []}
    cfg = db.get_config()
    client = shopify(creds)
    by: dict[str, list[dict]] = {}
    for r in db.list_price_queue():
        if body is None or r["variant_id"] in body.variant_ids:
            by.setdefault(r["product_id"], []).append(r)
    res = body.resolutions if body else {}
    pushed, errors, conflicts, changes = 0, [], [], []
    for pid, items in by.items():
        try:
            found = refresh(client, cfg, pid, changes)
            live = {v["variant_id"]: v for v in db.get_product_detail(pid)["variants"]} if found else {}
            vs, done = [], []
            for r in items:
                vid = r["variant_id"]
                label = f"{r['title']} — {r['variant_title']}"
                if vid not in live:
                    act, c = gone(f"price|{vid}", label, res)
                    conflicts += [c] if c else []
                    done += [vid] if act == "drop" else []
                    continue
                u, hold = {"id": vid}, False
                for f in ("price", "cost"):
                    act, val, c = check(f"price|{vid}|{f}", f"{label}: {f}", r[f"base_{f}"],
                                        live[vid][f], f"{r['new_' + f]:.2f}", res)
                    conflicts += [c] if c else []
                    hold |= act == "skip"
                    if act == "write":
                        u[f] = val
                if not hold:
                    done.append(vid)
                    if len(u) > 1:
                        vs.append(u)
            if vs:
                client.update_variants(pid, vs, cfg)
                db.update_local(pid, {}, vs)
        except Exception as e:
            errors.append(f"{items[0]['title']}: {e}")
            continue
        db.price_queue_remove(done)
        pushed += len(vs)
    if sync and pushed:
        sync_after_push(creds)
    return {"ok": not errors, "pushed": pushed, "errors": errors, "conflicts": conflicts, "changes": changes}