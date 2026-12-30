from app import config, db, rules
from app.webami.webami_helper import to_lbs


def _wp(guid: str, upc: str):
    o = db.get_webami_order(guid)
    it = next((i for i in (o or {}).get("items", []) if i["upc"] == upc), None)
    return it and it.get("product_id") and db.get_webami_product_by_id(it["product_id"])


def _left(guid: str, upc: str) -> int:
    o = db.get_webami_order(guid)
    ls = [i for i in (o or {}).get("items", []) if i["upc"] == upc]
    return max(0, sum(i["quantity"] for i in ls) - ls[0]["received"]) if ls else 0


def _build(wp: dict, upc: str, qty: int = 0, dc = None):
    s = db.suggest_parts(wp)
    fmt = config.type_for_format(wp.get("product_type")) or wp.get("product_type")
    cat = config.category(fmt) or {}
    genres = [g.strip() for g in db.genres_for(wp, dc).split(",") if g.strip()]
    p = {"title": s["title"], "vendor": db.canon(wp.get("artist") or wp.get("vendor")),
         "status": "ACTIVE", "type": fmt, "tags": ["New", fmt], "genres": genres,
         "category_id": cat.get("category_id"), "product_type": cat.get("product_type"),}
    v = {"title": db.variant_title(s), "upc": upc, "inventory_quantity": qty,
         "description": wp.get("description") or "",
         "release_date": wp.get("release_date") or "",
         "tracklist": wp.get("tracklist") or ""}
    if wp.get("image_url"):
        v["image_url"] = wp["image_url"]
    if wp.get("price") is not None:
        v |= {"cost": f"{wp['price']:.2f}", "price": f"{db.sell_price(wp['price']):.2f}"}
    if wp.get("weight") is not None:
        v["weight"] = to_lbs(wp["weight"], wp.get("weight_unit"))
    p["tags"] = rules.default_product_tags(p)
    rules.tag_variant(v)
    return p, v


def _plan(r: dict) -> dict:
    a, tv, tp = r["t_action"], r["t_variant"], r["t_product"]
    if a in ("update", "map") and tv:
        return {"action": a, "basis": "manual", "variant_id": tv}
    if a == "variant" and tp:
        return {"action": "variant", "basis": "manual", "product_id": tp}
    if a == "new":
        return {"action": "new", "basis": "manual"}
    v = db.get_variant_by_upc(r["upc"])
    if v:
        return {"action": "update", "basis": "upc", "variant_id": v["variant_id"]}
    wp = db.get_webami_product_by_id(r["wp_id"]) if r["wp_id"] else None
    if wp:
        c = next(iter(db.shopify_candidates(wp, 1)), None)
        if c:
            vt = db.variant_title(db.suggest_parts(wp)).lower()
            m = next((x for x in c["variants"]
                      if not x["upc"] and (x["title"] or "").lower() == vt), None)
            if m:
                return {"action": "map", "basis": "closest", "variant_id": m["variant_id"]}
            return {"action": "variant", "basis": "closest", "product_id": c["product_id"]}
    return {"action": "new", "basis": "none"}


def _view(r: dict) -> dict:
    pl = _plan(r)
    if pl.get("variant_id"):
        v = db.get_variant(pl["variant_id"])
        if v:
            pl |= {"product_id": v["product_id"], "product_title": v["product_title"],
                   "variant_title": v["variant_title"], "stock": v["inventory_quantity"],
                   "cost": v["cost"]}
    elif pl.get("product_id"):
        p = db.get_product_detail(pl["product_id"])
        pl["product_title"] = p["title"] if p else None
    if r["wp_id"]:
        wp = db.get_webami_product_by_id(r["wp_id"])
        if wp:
            s = db.suggest_parts(wp)
            pl |= {"new_title": s["title"], "new_vtitle": db.variant_title(s)}
    return pl


def _apply(client, cfg, r: dict, pl: dict, cost: float | None, titles: bool = False, dc=None, wc=None):
    guid, upc, qty = r["order_guid"], r["upc"], r["qty"]
    if pl["action"] in ("update", "map"):
        v = db.get_variant(pl["variant_id"])
        if not v:
            raise RuntimeError("Target variant no longer exists")
        vs = [{"id": v["variant_id"], "inventory_item_id": v["inventory_item_id"],
               "inventory_quantity": (v["inventory_quantity"] or 0) + qty}]
        if pl["action"] == "map":
            vs[0]["upc"] = upc
        wp = _wp(guid, upc)
        if titles and wp:
            s = db.suggest_parts(wp)
            vs[0]["title"] = db.variant_title(s)
            client.update_product(v["product_id"], {"title": s["title"]}, cfg)
            db.update_local(v["product_id"], {"title": s["title"]}, [])
        if cost is not None:
            vs[0] |= {"cost": f"{cost:.2f}", "price": f"{db.sell_price(cost):.2f}"}
        client.update_variants(v["product_id"], vs, cfg)
        db.update_local(v["product_id"], {}, vs)
        db.drop_from_match_cache(v["variant_id"])
        db.log_receipt(guid, upc, qty, v["variant_id"])
        return pl["action"]
    wp = _fresh(_wp(guid, upc), wc)
    if not wp:
        raise RuntimeError("No synced WebAMI product for this item (run Fetch products)")
    p, variant = _build(wp, upc, qty, dc)
    if pl["action"] == "variant":
        pid = pl["product_id"]
    else:
        pid = client.create_product(p, cfg)
        client.publish_product(pid, [c["id"] for c in client.list_channels()])
        db.add_local_product(pid, p)
    try:
        made = client.create_variants(pid, [variant], cfg)
    except Exception:
        if pl["action"] == "new":
            client.delete_product(pid)
            db.delete_local_product(pid)
        raise
    db.add_local_variants(pid, [variant], made)
    db.log_receipt(guid, upc, qty, made[0]["id"])
    return pl["action"]


def _fresh(wp, wc):
    if wc and wp and wp.get("stale"):
        href = wp.get("href") or f"/{wp['upc']}"
        try:
            p = wc.fetch_product(href)
            if p.get("title"):
                db.save_webami_product({**p, "href": href}, [("upc", wp["upc"])])
                return db.get_webami_product_by_id(wp["id"])
        except Exception:
            pass
        return {**wp, "image_url": None}
    return wp