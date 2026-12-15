from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app import db
from app.auth import get_creds, require_session
from app.routes.sync_api import sync_after_push
from app.routes.common import shopify
from app.services.conflicts import alias_plan, check, refresh

router = APIRouter(prefix="/api/artists", tags=["artists"],
                   dependencies=[Depends(require_session)])


class Ids(BaseModel):
    product_ids: list[str]
    resolutions: dict[str, dict] = {}


class AliasIn(BaseModel):
    alias: str
    canonical: str
    resolutions: dict[str, dict] = {}


@router.get("")
def list_artists():
    return {"items": db.list_aliases()}


@router.post("")
def add_artist(body: AliasIn):
    c, down, conflicts = alias_plan(body.alias, body.canonical, body.resolutions)
    if conflicts:
        return {"ok": False, "conflicts": conflicts}
    if c is None:
        return {"ok": True, "skipped": True}
    try:
        db.add_alias(body.alias, c)
        for k in down:
            if k != c:
                db.add_alias(k, c)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@router.delete("")
def remove_artist(alias: str):
    db.remove_alias(alias)
    return {"ok": True}


@router.get("/changes")
def changes():
    return {"items": db.vendor_changes()}


@router.post("/apply")
def apply(body: Ids, sync: bool = True, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True, "updated": 0, "errors": []}
    cfg = db.get_config()
    client = shopify(creds)
    updated, errors, conflicts, changes = 0, [], [], []
    for c in db.vendor_changes():
        if c["product_id"] not in body.product_ids:
            continue
        try:
            if not refresh(client, cfg, c["product_id"], changes):
                continue
            now = db.get_product_detail(c["product_id"])["vendor"]
            act, val, x = check(f"artist|{c['product_id']}", c["title"], c["vendor"], now, c["new_vendor"], body.resolutions)
            conflicts += [x] if x else []
            if act != "write":
                continue
            c["new_vendor"] = val
            client.update_product(c["product_id"], {"vendor": val}, cfg)
        except Exception as e:
            errors.append(f"{c['title']}: {e}")
            continue
        db.update_local(c["product_id"], {"vendor": c["new_vendor"]}, [])
        updated += 1
    if sync and updated:
        sync_after_push(creds)
    return {"ok": not errors, "updated": updated, "errors": errors, "conflicts": conflicts, "changes": changes}


@router.get("/mismatches")
def mismatches():
    return {"items": db.mismatches()}


@router.post("/mismatches/ignore")
def ignore_mm(vendor: str, artist: str):
    db.set_ignored(vendor, artist, True)
    return {"ok": True}


@router.delete("/mismatches/ignore")
def unignore_mm(vendor: str, artist: str):
    db.set_ignored(vendor, artist, False)
    return {"ok": True}