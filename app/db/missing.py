from app import config
from app.db.artists import alias_map, canon
from app.db.connection import get_conn, rows, transaction
from app.db.discogs_links import prefer_discogs, variant_release
from app.db.discogs_products import genres_for
from app.db.prices import sell_price
from app.db.shopify_products import get_product_detail
from app.db.webami_products import _index, cached_index, suggest_local
from app.rules import MEDIA, default_product_tags, default_variant_tags, is_used, media_sql, type_sql, used_sql
from app.webami.webami_classify import suggest_parts, variant_title
from app.webami.webami_helper import SHOPIFY_TYPE, to_lbs

_E = lambda c: f"COALESCE(TRIM({c}),'')=''"
_NUM = lambda c: f"COALESCE(CAST({c} AS REAL),0)<=0"
FIELDS = {
    "products": {
        "title": _E("p.title"), "vendor": _E("p.vendor"), "product_type": _E("p.product_type"),
        "type": _E("p.type"), "genres": _E("p.genres"), "category": _E("p.category_id"),
    },
    "variants": {
        "title": "COALESCE(TRIM(v.title),'') IN ('','Default Title')",
        "image": "NOT EXISTS (SELECT 1 FROM shopify_images i WHERE i.product_id=v.product_id "
                 "AND i.media_id=v.media_id AND COALESCE(i.url,'')!='')",
        "price": _NUM("v.price"), "cost": _NUM("v.cost"), "weight": f"({_NUM('v.weight')} OR {_E('v.weight_unit')})",
        "release_date": _E("v.release_date"), "tracklist": _E("v.tracklist"), "upc": _E("v.upc"),
        "description": _E("v.description"), "variant_tags": _E("v.variant_tags"),
    },
}
OPTIONAL = {"products": {"genres", "image", "weight", "upc"},
            "variants": {"image", "description", "tracklist", "variant_tags"}}
_IDX: dict = {"key": None, "data": None}
_cache: dict = {"key": None, "items": None}


def _wm(c, upc):
    r = (c.execute("SELECT * FROM webami_products WHERE upc=? LIMIT 1", (upc,)).fetchone()
         or c.execute("SELECT w.* FROM webami_products w JOIN webami_product_ids i "
                      "ON i.product_id=w.id WHERE i.kind='upc' AND i.value=? LIMIT 1",
                      (upc,)).fetchone())
    return prefer_discogs(dict(r), upc) if r else None


def _sug(kind, w, dc=None, genres=False, need=None):
    t = need is None or bool({"title", "variant_tags"} & need)
    s = suggest_parts(w) if t else {}
    fmt = (config.type_for_format(w.get("product_type"))
           or SHOPIFY_TYPE.get((w.get("product_type") or "").strip().lower(), ""))
    cat = config.category(fmt) or {}
    cost = w.get("price")
    if kind == "products":
        d = {"title": s["title"] if t else None, "vendor": canon(w.get("artist") or w.get("vendor")),
             "product_type": cat.get("product_type"), "type": fmt, "category": cat.get("category"),
             "genres": ", ".join(g for g in genres_for(w, dc).split(",") if g) if genres else ""}
    else:
        d = {"title": variant_title(s) if t else None, "image": w.get("image_url"),
             "release_date": w.get("release_date"), "tracklist": w.get("tracklist"),
             "upc": w.get("upc"), "description": w.get("description"),
             "cost": None if cost is None else f"{cost:.2f}",
             "price": None if cost is None else f"{sell_price(cost):.2f}",
             "weight": to_lbs(w.get("weight"), w.get("weight_unit"))}
    if kind == "variants" and t:
        d["variant_tags"] = default_variant_tags(d["title"])
    return {k: str(v) for k, v in d.items() if v not in (None, "", 0)}


def _mm_sql():
    q = lambda s: "'" + str(s).replace("'", "''") + "'"
    vals = ",".join(f"({q(c['name'])},{q(c['product_type'])},{q(c['category'].split(' > ')[-1])})"
                    for c in config.PRODUCT_CATEGORIES)
    e = lambda c: f"COALESCE({c},'')"
    return (f"(({e('p.type')}!='' OR {e('p.product_type')}!='' OR {e('p.category_name')}!='') "
            f"AND NOT EXISTS (SELECT 1 FROM (SELECT column1 t, column2 pt, column3 c FROM (VALUES {vals})) m "
            f"WHERE ({e('p.type')}='' OR p.type=m.t) AND ({e('p.product_type')}='' OR p.product_type="
            f"CASE WHEN {used_sql('p.')} AND m.t IN {MEDIA} THEN 'Used' ELSE m.pt END) "
            f"AND ({e('p.category_name')}='' OR p.category_name=m.c)))")


def _product_flags(base: dict, media: str, used: str, fields: list[str]) -> dict:
    nonmed = f"(NOT {media})"
    pv = "FROM shopify_variants x WHERE x.product_id=p.product_id"
    tg = "(','||REPLACE(LOWER(COALESCE(p.tags,'')),', ',',')||',')"
    um = f"({media} AND {used})"
    cost_for = f"({nonmed} OR {um})" if "cost" in fields else nonmed
    has = lambda cond: f"EXISTS (SELECT 1 {pv} AND {cond})"
    return {**base,
        "title": f"({_E('p.title')} OR ({um} AND p.title NOT LIKE '%- U'))",
            "genres": f"({media} AND NOT {used} AND {base['genres']})",
            "tags": f"({media} AND (instr({tg}, ','||LOWER({type_sql('p.')})||',')=0 "
                    f"OR (NOT {used} AND instr({tg}, ',new,')=0) "
                    f"OR ({used} AND COALESCE(p.tags,'') NOT LIKE '%used%')))",
            "mismatch": _mm_sql(),
            "price": f"(({um} OR {nonmed}) AND {has(_NUM('x.price'))})",
            "cost": f"({cost_for} AND {has(_NUM('x.cost'))})",
            "weight": f"({nonmed} AND {has('(' + _NUM('x.weight') + ' OR ' + _E('x.weight_unit') + ')')})",
            "image": f"(({um} OR {nonmed}) AND NOT EXISTS (SELECT 1 FROM shopify_images i "
                    "WHERE i.product_id=p.product_id AND COALESCE(i.url,'')!=''))",
            "upc": f"({nonmed} AND COALESCE(TRIM(p.upc),'')='' AND NOT {has('COALESCE(x.upc,' + chr(39)*2 + ')!=' + chr(39)*2)})",
    }


def _where(kind, flags, use, media, used, groups, q):
    where = "(" + " OR ".join(flags[f] for f in use) + ")"
    if kind == "variants":
        where += f" AND {media} AND NOT {used}"
    conds = {"media": media, "other": f"NOT {media}", "new": f"NOT {used}", "used": used}
    for pair in (("media", "other"), ("new", "used")):
        picked = [conds[g] for g in pair if g in groups]
        if picked:
            where += f" AND ({' OR '.join(picked)})"
    params = [f"%{q}%"] * 2 if q else []
    if q:
        where += " AND (p.title LIKE ? OR p.vendor LIKE ?)"
    return where, params


def _source(kind: str) -> tuple[str, str, str]:
    if kind == "products":
        return ("FROM shopify_products p",
                "p.product_id AS id, p.product_id, p.title, p.vendor, NULL AS variant_id, "
                    "NULL AS variant_title, p.type AS ptype, p.product_type AS pptype, "
                    "p.category_name AS pcat, p.tags AS ptags, "
                    "(SELECT x.upc FROM shopify_variants x WHERE x.product_id=p.product_id "
                    "AND COALESCE(x.upc,'')!='' LIMIT 1) AS u",
                "p.title COLLATE NOCASE")
    return ("FROM shopify_variants v JOIN shopify_products p ON p.product_id=v.product_id",
            "v.variant_id AS id, p.product_id, p.title, p.vendor, v.variant_id, "
                "v.title AS variant_title, p.type AS ptype, p.product_type AS pptype, v.upc AS u",
            "p.title COLLATE NOCASE, v.rowid")


def _staged(conn, kind: str) -> dict:
    out: dict = {}
    for r in conn.execute("SELECT id, field, value FROM missing_queue WHERE kind=?", (kind,)):
        out.setdefault(r["id"], {})[r["field"]] = r["value"]
    return out


def _category(r, ptype, pptype, pcat):
    c = next((x for n in (ptype, pptype, pcat) if n and (x := config.category(n))), None)
    if c and c["media"] and r["is_used_row"]:
        c = {**c, "product_type": "Used"}
    if "mismatch" in r["missing"]:
        r["missing"].remove("mismatch")
        cur = {"type": ptype, "product_type": pptype, "category": pcat}
        exp = {"type": c["name"], "product_type": c["product_type"],
               "category": c["category"].split(" > ")[-1]} if c else {}
        bad = [k for k, v in cur.items() if v and v != exp.get(k)] or [k for k, v in cur.items() if v]
        r["missing"] += [k for k in bad if k not in r["missing"]]
        r["_bad"] = bad
    return c


def _get_idx(conn):
    k = tuple(conn.execute("SELECT COUNT(*), MAX(last_synced) FROM webami_products").fetchone())
    if _IDX["key"] != k:
        _IDX["data"], _IDX["key"] = _index(), k
    return _IDX["data"]


def _local_match(r, ptype, pptype, cache):
    idx = cached_index()
    amap = cache.get("amap") or cache.setdefault("amap", alias_map())
    cands = suggest_local({"title": r["title"], "vendor": r["vendor"] or "", "type": ptype,
                           "product_type": pptype, "variant_title": r["variant_title"]}, idx, amap)
    return cands[0] if cands else None


def _product_sug(r, sug, tags, cat, ptype):
    if "tags" in r["missing"]:
        sug["tags"] = ", ".join(default_product_tags(
            {"title": r["title"], "tags": tags}, cat["name"] if cat else ptype))
    if "title" in r["missing"] and (r["title"] or "").strip():
        sug["title"] = f"{r['title']} - U"
    typ = cat["name"] if cat else sug.get("type") or ptype
    if "product_type" in r["missing"] and is_used(r["title"], tags) and typ in MEDIA:
        sug["product_type"] = "Used"


def _optional(kind, is_media, used_row) -> list[str]:
    if kind == "variants":
        return ["image", "description", "tracklist", "variant_tags"]
    if not is_media:
        return ["image", "weight", "upc"]
    return ["image", "cost"] if used_row else ["image", "genres"]


def _enrich(conn, kind, r, flags, fields, use, staged, cache, dc=None):
    r["missing"] = [f for f in flags if r.pop(f"f_{f}")]
    ptype, pptype, u, pcat = r.pop("ptype"), r.pop("pptype"), r.pop("u"), r.pop("pcat", None)
    tags = r.pop("ptags", None)
    products = kind == "products"
    cat = _category(r, ptype, pptype, pcat) if products else None
    r["current"] = {"type": ptype, "product_type": pptype, "category": pcat or ""} if products else {}
    keep = set(fields or use)
    if "mismatch" in keep:
        keep |= {"type", "product_type", "category"} & set(r.get("_bad", []))
    r.pop("_bad", None)
    r["missing"] = [f for f in r["missing"] if f in keep]
    w = _wm(conn, u) if u else None
    if w is None and not products and r["missing"]:
        w = _local_match(r, ptype, pptype, cache)
    sug = {k: v for k, v in (_sug(kind, w, dc, "genres" in r["missing"], set(r["missing"]))
                             if w else {}).items() if k in r["missing"]}
    if cat:
        fb = {"type": cat["name"], "product_type": cat["product_type"], "category": cat["category"]}
        sug = {**{k: v for k, v in fb.items() if k in r["missing"]}, **sug}
    for k, val in variant_release(r["product_id"], r["variant_id"]).items():
        if val and k in r["missing"]:
            sug[k] = val.replace(",", ", ") if k == "genres" else val
    if products:
        _product_sug(r, sug, tags, cat, ptype)
    r["suggest"] = sug
    r["optional"] = _optional(kind, r.pop("is_media"), r.pop("is_used_row"))
    r["staged"] = staged.get(r["id"], {})


def _ver(conn) -> tuple:
    one = lambda t: tuple(conn.execute(f"SELECT COUNT(*), MAX(last_synced) FROM {t}").fetchone())
    return (one("webami_products"), one("shopify_products"))


def list_missing(kind: str, fields: list[str], q: str = "", page: int = 1,
                 per_page: int | None = 50, groups: list[str] | None = None,
                 dc=None, suggested: bool = False) -> dict:
    conn = get_conn()
    media, used = media_sql("p."), used_sql("p.")
    flags = FIELDS[kind]
    if kind == "products":
        flags = _product_flags(flags, media, used, fields)
    use = [f for f in fields if f in flags] or [
        f for f in flags if suggested or f not in OPTIONAL[kind]]
    sel = ", ".join(f"({flags[f]}) AS f_{f}" for f in flags)
    sel += f", {media} AS is_media, {used} AS is_used_row"
    where, params = _where(kind, flags, use, media, used, groups or [], q)
    frm, cols, order = _source(kind)
    base = f"SELECT {cols}, {sel} {frm} WHERE {where} ORDER BY {order}"
    everything = suggested or per_page is None
    if everything:
        ck = (kind, q, tuple(fields), tuple(groups or []), suggested, _ver(conn))
        staged = _staged(conn, kind)
        if _cache["key"] == ck:
            items = _cache["items"]
        else:
            items = rows(conn.execute(base, params).fetchall())
            cache = {}
            for r in items:
                _enrich(conn, kind, r, flags, fields, use, staged, cache, dc)
            if suggested:
                only = set(fields) if fields else None
                items = [r for r in items if any(
                    str(r["suggest"].get(f) or "").strip() not in ("", "None")
                    for f in r["missing"] if only is None or f in only)]
            if dc is None:
                _cache["key"], _cache["items"] = ck, items
        for r in items:
            r["staged"] = staged.get(r["id"], {})
        total = len(items)
        if per_page is not None:
            s = (max(page, 1) - 1) * per_page
            items = items[s:s + per_page]
        return {"items": items, "total": total}
    total = conn.execute(f"SELECT COUNT(*) {frm} WHERE {where}", params).fetchone()[0]
    items = rows(conn.execute(
        f"{base} LIMIT ? OFFSET ?",
        [*params, per_page, (max(page, 1) - 1) * per_page]).fetchall())
    staged, cache = _staged(conn, kind), {}
    for r in items:
        _enrich(conn, kind, r, flags, fields, use, staged, cache, dc)
    return {"items": items, "total": total}


def mq_set(items: list[dict]) -> None:
    with transaction() as c:
        c.executemany(
            "INSERT INTO missing_queue (kind,id,field,value,base) VALUES (?,?,?,?,?) "
            "ON CONFLICT(kind,id,field) DO UPDATE SET value=excluded.value",
            [(i["kind"], i["id"], i["field"], i["value"],
                current(i["kind"], i["id"], i["field"])) for i in items])


def mq_remove(items: list[dict]) -> None:
    _cache["key"] = None
    with transaction() as c:
        for i in items:
            if i.get("field"):
                c.execute("DELETE FROM missing_queue WHERE kind=? AND id=? AND field=?",
                          (i["kind"], i["id"], i["field"]))
            else:
                c.execute("DELETE FROM missing_queue WHERE kind=? AND id=?", (i["kind"], i["id"]))


def mq_review(kind: str, ids: list[str], on: bool) -> None:
    with transaction() as c:
        for i in ids:
            if on:
                c.execute("INSERT OR IGNORE INTO missing_review (kind,id) VALUES (?,?)", (kind, i))
            else:
                c.execute("DELETE FROM missing_review WHERE kind=? AND id=?", (kind, i))


def mq_list() -> list[dict]:
    return rows(get_conn().execute(
        "SELECT q.kind, q.id, q.field, q.value, q.base, "
        "CASE q.kind WHEN 'products' THEN p.title ELSE pv.title END AS title, "
        "CASE q.kind WHEN 'products' THEN p.vendor ELSE pv.vendor END AS vendor, "
        "v.title AS variant_title, COALESCE(v.product_id, p.product_id) AS product_id "
        "FROM missing_queue q "
        "LEFT JOIN shopify_products p ON q.kind='products' AND p.product_id=q.id "
        "LEFT JOIN shopify_variants v ON q.kind='variants' AND v.variant_id=q.id "
        "LEFT JOIN shopify_products pv ON pv.product_id=v.product_id "
        "ORDER BY title COLLATE NOCASE, q.id").fetchall())


def current(kind, id_, field):
    if kind == "variants":
        r = get_conn().execute("SELECT * FROM shopify_variants WHERE variant_id=?", (id_,)).fetchone()
        return None if not r else str(dict(r).get("media_id" if field == "image" else field) or "")
    p = get_product_detail(id_)
    if not p:
        return None
    if field == "image":
        return ",".join(i["media_id"] for i in p["images"])
    if field in ("price", "cost", "weight"):
        return "|".join(str(v[field] or "") for v in p["variants"])
    return str(p.get("category_name" if field == "category" else field) or "")