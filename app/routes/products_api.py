from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app import config, db, rules
from app.auth import get_creds, require_session
from app.db.connection import strip_gid
from app.db.discogs_links import prefer_discogs
from app.db.webami_products import match_score
from app.routes.common import discogs, shopify, webami
from app.routes.sync_api import sync_after_push
from app.services.conflicts import diff, dup_handle, dup_new, dup_variant, guard_edit, refresh
from app.webami.webami_helper import WEBAMI_FMT, inch_of, norm, to_lbs

router = APIRouter(
    prefix="/api/products", tags=["products"], dependencies=[Depends(require_session)]
)
_pool = ThreadPoolExecutor(8)


class ProductIn(BaseModel):
    title: str | None = None
    vendor: str | None = None
    status: Literal["ACTIVE", "DRAFT", "ARCHIVED"] | None = None
    product_type: str | None = None
    tags: list[str] | None = None
    handle: str | None = None
    category: str | None = None
    genres: list[str] | None = None
    type: str | None = None
    upc: str | None = None
    release_date: str | None = None
    tracklist: str | None = None


class VariantIn(BaseModel):
    id: str | None = None
    inventory_item_id: str | None = None
    title: str | None = None
    upc: str | None = None
    description: str | None = None
    release_date: str | None = None
    tracklist: str | None = None
    variant_tags: str | None = None
    media_id: str | None = None
    price: str | None = None
    cost: str | None = None
    inventory_quantity: int | None = None
    weight: float | None = None
    barcode: str | None = None
    image_url: str | None = None
    channels: list[str] | None = None


class ProductUpdate(BaseModel):
    product: ProductIn = ProductIn()
    variants: list[VariantIn] = []
    base: dict | None = None
    resolutions: dict[str, dict] = {}


def _defaults(typ: str) -> dict:
    c = config.category(typ) if typ else None
    if not c:
        return {}
    return {"type": c["name"], "product_type": c["product_type"],
            "category": c["category"], **({"tags": f"New, {c['name']}"} if c["media"] else {})}


def _cat(client, name: str):
    c = config.category(name)
    if c:
        return c["category_id"], c["category"].split(" > ")[-1]
    c = client.find_category(name)
    return strip_gid(c["id"]), c["name"]


def _prefill(w: dict, upc: str, dc=None) -> dict:
    w = prefer_discogs(w, upc)
    s = db.suggest_parts(w)
    vendor = db.canon(w.get("artist") or w.get("vendor"))
    inch = inch_of(w.get("product_type"))
    typ = "Vinyl" if inch else config.type_for_format(w.get("product_type")) or ""
    cost = w.get("price")
    var = {
        "edition": s["edition"], "color": s["color"], "attributes": s["attributes"],
        "upc": upc, "description": w.get("description"),
        "release_date": w.get("release_date"),
        "tracklist": w.get("tracklist"),
        "cost": f"{cost:.2f}" if cost is not None else None,
        "price": f"{db.sell_price(cost):.2f}" if cost is not None else None,
        "weight": to_lbs(w.get("weight"), w.get("weight_unit")),
        "image_url": w.get("image_url"),
    }
    var = {k: str(v) for k, v in var.items() if v not in (None, "", "None")}
    prod = {"title": s["title"], "vendor": vendor, **_defaults(typ),
            "genres": ", ".join(g for g in db.genres_for(w, dc).split(",") if g)}
    prod = {k: v for k, v in prod.items() if v}
    ve = db.find_variant_by_upc(upc)
    pe = ({"product_id": ve["product_id"], "title": ve["product_title"]} if ve
          else db.find_product(prod["title"], vendor, prod.get("type", typ)))
    return {"image_url": w.get("image_url"), "webami_title": w["title"],
            "prefill": {"product": prod, "variant": var},
            "variant_exists": ve, "product_exists": pe}


@router.get("")
def list_products(
    q: str | None = None,
    page: int = Query(1, ge=1),
    per_page: int | None = Query(None, ge=1, le=200),
    sort: str = "title",
    direction: Literal["asc", "desc"] = Query("asc", alias="dir"),
    title: str | None = None,
    vendor: str | None = None,
    status: list[str] | None = Query(None),
    category: list[str] | None = Query(None),
    product_type: list[str] | None = Query(None, alias="type"),
    genres: list[str] | None = Query(None),
    tags: list[str] | None = Query(None),
    created: int | None = None,
    updated: int | None = None,
    default_variant: bool = False,
):
    per_page = per_page or db.get_config().get("page_size", 100)
    candidates = {
        "title": [title.strip()] if title and title.strip() else None,
        "vendor": [vendor.strip()] if vendor and vendor.strip() else None,
        "status": status,
        "category": category,
        "type": product_type,
        "genres": genres,
        "tags": tags,
        "created": [created] if created else None,
        "updated": [updated] if updated else None,
        "default_variant": [True] if default_variant else None,
    }
    filters = {k: v for k, v in candidates.items() if v}
    result = db.list_products(
        q.strip() if q else "", page, per_page, sort, direction, filters
    )
    return {
        "items": result["items"],
        "total": result["total"],
        "page": page,
        "per_page": per_page,
    }


@router.get("/filter-options")
def filter_options():
    return db.get_filter_options()


@router.get("/new-options")
def new_options():
    cats = config.PRODUCT_CATEGORIES
    return {**db.get_filter_options(), "categories": cats,
            "type": [c["name"] for c in cats],
            "product_type": list(dict.fromkeys([*(c["product_type"] for c in cats), "Used"]))}


@router.get("/fuzzy")
def fuzzy(title: str = "", vendor: str = "", type: str = "", used: bool = False,
          creds: dict = Depends(get_creds)):
    wm = [] if used else db.fuzzy_webami(title, vendor, type)
    dc = discogs(creds)
    for w in wm:
        w["prefill"] = _prefill(w, w["upc"], dc)["prefill"]
    return {"items": db.fuzzy_shopify(title, vendor, type, used), "webami": wm}


@router.get("/by-upc/{upc}")
def by_upc(upc: str, creds: dict = Depends(get_creds)):
    upc = upc.strip()
    try:
        client = webami(creds)
        w = client.fetch_product(f"/{upc}")
    except Exception as e:
        raise HTTPException(502, str(e))
    if not w.get("title"):
        raise HTTPException(404, "UPC not found in WebAMI")
    return _prefill(w, upc, discogs(creds))


@router.get("/channels")
def channels(creds: dict = Depends(get_creds)):
    try:
        return {"items": shopify(creds).list_channels()}
    except RuntimeError as e:
        raise HTTPException(502, str(e))


@router.get("/{product_id}/variant-channels")
def variant_channels(product_id: str, creds: dict = Depends(get_creds)):
    p = db.get_product_detail(product_id)
    if not p:
        raise HTTPException(404, "Product not found")
    client = shopify(creds)
    try:
        vs = p["variants"]
        with ThreadPoolExecutor(4) as pool:
            res = list(pool.map(lambda v: client.variant_channels(v["variant_id"]), vs))
        return {"items": {v["variant_id"]: r for v, r in zip(vs, res)}}
    except RuntimeError as e:
        raise HTTPException(502, str(e))


@router.post("")
def create_product(body: ProductUpdate, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True}
    p = body.product.model_dump(exclude_unset=True)
    vs = [v.model_dump(exclude_unset=True) for v in body.variants]
    p["tags"] = rules.default_product_tags(p)
    for v in vs:
        rules.tag_variant(v)
    miss = rules.check_new(p, vs)
    if miss:
        raise HTTPException(400, f"Missing: {', '.join(miss)}")
    ok, c = dup_handle(p, body.resolutions)
    if not ok:
        return {"ok": not c, "skipped": not c, "conflicts": [c] if c else []}
    act, ex, c = dup_new(p, vs, body.resolutions)
    if c:
        return {"ok": False, "conflicts": [c]}
    if act == "skip":
        return {"ok": True, "skipped": True}
    if act == "merge":
        return update_product_fields(ex, ProductUpdate(
            variants=body.variants, resolutions=body.resolutions), creds)
    client = shopify(creds)
    cfg = db.get_config()
    try:
        cat = p.pop("category", "")
        if cat:
            p["category_id"], p["category_name"] = _cat(client, cat)
        pid = client.create_product(p, cfg)
        created = client.create_variants(pid, vs, cfg) if vs else []
        all_ids = [c["id"] for c in client.list_channels()]
        client.publish_product(pid, all_ids)
        for v, c in zip(vs, created):
            client.set_variant_channels(
                c["id"], v["channels"] if v.get("channels") is not None else all_ids)
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    db.add_local_product(pid, p)
    if vs:
        db.add_local_variants(pid, vs, created)
    sync_after_push(creds)
    return {"ok": True, "product_id": pid}


def _guard_delete(client, product_id, seen):
    """None if safe to delete, else the response to return."""
    if not refresh(client, db.get_config(), product_id):
        return {"ok": True}
    now = db.get_product_detail(product_id)["updated_at"]
    return {"ok": False, "changed": now} if seen and now != seen else None


@router.delete("/{product_id}")
def delete_product(product_id: str, seen: str | None = None, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True}
    client = shopify(creds)
    if (r := _guard_delete(client, product_id, seen)) is not None:
        return r
    try:
        client.delete_product(product_id)
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    db.delete_local_product(product_id)
    sync_after_push(creds)
    return {"ok": True}


@router.delete("/{product_id}/variants/{variant_id}")
def delete_variant(product_id: str, variant_id: str, seen: str | None = None, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True}
    client = shopify(creds)
    if (r := _guard_delete(client, product_id, seen)) is not None:
        return r
    try:
        client.delete_variant(product_id, variant_id)
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    db.delete_local_variant(variant_id)
    sync_after_push(creds)
    return {"ok": True}


def _search_results(client, p, v, fmt, seen):
    kw = " ".join(sorted(db.variant_kws(p["variant_title"]))) if v else ""
    upcs = list(dict.fromkeys(u for u in [(v or {}).get("upc"), p.get("upc"),
                *(x.get("upc") for x in p["variants"])] if u))
    results = [{"upc": u, "title": "", "artist": "", "format": ""} for u in upcs if u not in seen]
    results += client.search_site(p["title"], p["vendor"] or "", fmt, kw) if kw else []
    got = {x["upc"] for x in results}
    results += [x for x in client.search_site(p["title"], p["vendor"] or "", fmt)
                if x["upc"] not in got]
    return results, set(upcs)


def _verify(client, p, r, direct):
    try:
        page = client.fetch_product(f"/{r['upc']}")
    except Exception:
        return None
    if not page.get("title"):
        return None
    artist = page.get("artist") or r["artist"]
    extra = []
    if r["upc"] not in direct:
        if not db.good_match(p["title"], p["vendor"], page["title"], artist):
            return None
        missing, extra = db.kw_eval(p, {"title": page["title"], "features": page.get("features"),
                                        "description": page.get("description")})
        if missing:
            return None
    sc, hit = match_score(p, {"upc": r["upc"], "title": page["title"]})
    canon = db.canon(artist)
    return prefer_discogs({"id": None, "score": sc, "upc_match": hit, "title": page["title"], "artist": artist,
            "features": page.get("features"), "description": page.get("description"),
            "release_date": page.get("release_date"), "tracklist": page.get("tracklist"),
            "image_url": page.get("image_url"), "genres": page.get("genres"), 
            "weight": page.get("weight"), "weight_unit": page.get("weight_unit"),
            "product_type": page.get("product_type") or r["format"],
            "upc": r["upc"], "price": page.get("price"), "canon_artist": canon,
            "tier": 2, "source": "search (page verified)", "kw_extra": extra,
            "artist_match": norm(canon) == norm(db.canon(p["vendor"]))})


def _search_webami(client, p, v, seen):
    stype = p.get("type") or p.get("product_type") or ""
    results, direct = _search_results(client, p, v, WEBAMI_FMT.get(stype, ""), seen)
    todo = [r for r in results[:8] if r["upc"] not in seen and db.format_ok(stype, r["format"])]
    return [c for c in _pool.map(lambda r: _verify(client, p, r, direct), todo) if c]


@router.get("/{product_id}/webami-suggestions")
def webami_suggestions(product_id: str, search: bool = False, variant_id: str | None = None,
                       upc: str | None = None, creds: dict = Depends(get_creds)):
    p = db.get_product_detail(product_id)
    if not p:
        raise HTTPException(404, "Product not found")
    if rules.is_used(p["title"], p.get("tags")):
        return {"items": []}
    v = next((x for x in p["variants"] if x["variant_id"] == variant_id), None)
    p["variant_title"] = v["title"] if v else None
    upc = (upc or "").strip()
    if upc:
        p["upc"] = upc
        v = {**(v or {}), "upc": upc}
    cands = db.suggest_local(p)
    if search or not any(c["tier"] == 1 and (not upc or c["upc"] == upc) for c in cands):
        try:
            cands += _search_webami(webami(creds), p, v, {c["upc"] for c in cands})
        except Exception as e:
            raise HTTPException(502, str(e))
    db.decorate_candidates(variant_id, cands)
    cands.sort(key=lambda c: (-c["score"], c["tier"]))
    cands = cands[:15]
    dc = discogs(creds)
    for i, c in enumerate(cands):
        c["suggested"] = db.suggest_parts(c)
        c["defaults"] = _defaults(config.type_for_format(c.get("product_type")) or "")
        c["genres"] = db.genres_for(c, dc if i == 0 else None)
        d = c["defaults"]
        d["tags"] = ", ".join(rules.default_product_tags(
            {"title": p["title"], "tags": p.get("tags"), "genres": c["genres"]},
            d.get("type") or p.get("type")))
        c["suggested"]["variant_tags"] = rules.default_variant_tags(c["suggested"]["edition"])
    out = {"items": cands, "genres": db.genres_for(
        {"title": p["title"], "artist": p["vendor"],
         "genres": (cands[0].get("genres") if cands else "")}, dc)}
    if not cands:
        out["parts"] = db.suggest_parts({"title": p["title"]})
    return out


@router.get("/{product_id}/receipts")
def product_receipts(product_id: str):
    return {"items": db.list_product_receipts(product_id)}


@router.get("/by-handle/{handle}")
def by_handle(handle: str):
    return {"product": db.get_product_by_handle(handle)}


@router.get("/{product_id}")
def get_shopify_product_route(product_id: str):
    product = db.get_product_detail(product_id)
    if not product:
        raise HTTPException(404, "Product not found")
    return product


@router.put("/{product_id}")
def update_product_fields(product_id: str, body: ProductUpdate, creds: dict = Depends(get_creds)):
    if db.is_dry_run():
        return {"ok": True, "dry_run": True}
    p = body.product.model_dump(exclude_unset=True)
    all_vs = [v.model_dump(exclude_unset=True) for v in body.variants]
    new_vs = [v for v in all_vs if not v.get("id")]
    vs = [v for v in all_vs if v.get("id")]
    for v in new_vs:
        rules.tag_variant(v)
    client, cfg = shopify(creds), db.get_config()
    changes: list = []
    old = db.get_product_detail(product_id)
    found = refresh(client, cfg, product_id)
    if found:
        changes = diff(old, db.get_product_detail(product_id))
    exists, conflicts = guard_edit(product_id, body.base or old or {}, p, vs, body.resolutions)
    if exists:
        for v in list(new_vs):
            ok, c = dup_variant(product_id, v, body.resolutions)
            conflicts += [c] if c else []
            if not ok or v.get("id"):
                new_vs.remove(v)
            if ok and v.get("id"):
                vs.append(v)
    if conflicts or not exists:
        return {"ok": not conflicts, "skipped": not conflicts, "conflicts": conflicts, "changes": changes}
    try:
        if "category" in p:
            p["category_id"], p["category_name"] = _cat(client, p.pop("category"))
        if p:
            client.update_product(product_id, p, cfg)
        if vs:
            client.update_variants(product_id, vs, cfg)
        for v in vs:
            if v.get("image_url"):
                with suppress(Exception):
                    client.set_variant_image(product_id, v["id"], v["image_url"])
        existing = (db.get_product_detail(product_id) or {}).get("variants", [])
        only_default = len(existing) == 1 and (
            not existing[0]["title"] or existing[0]["title"] == "Default Title")
        created = (client.create_variants(product_id, new_vs, cfg, only_default)
                   if new_vs else [])
        all_ids = None
        for v in vs:
            if v.get("channels") is not None:
                client.set_variant_channels(v["id"], v["channels"])
        for v, c in zip(new_vs, created):
            if v.get("channels") is None:
                all_ids = all_ids or [x["id"] for x in client.list_channels()]
            client.set_variant_channels(
                c["id"], v["channels"] if v.get("channels") is not None else all_ids)
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    db.update_local(product_id, p, vs)
    if new_vs:
        db.add_local_variants(product_id, new_vs, created)
    for v in vs:
        if v.get("upc"):
            db.drop_from_match_cache(v["id"])
    sync_after_push(creds)
    return {"ok": True, "changes": changes}