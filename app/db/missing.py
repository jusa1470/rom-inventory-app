from app import config
from app.db.artists import canon
from app.db.connection import get_conn, rows, transaction
from app.db.prices import sell_price
from app.rules import is_used, media_sql, type_sql, used_sql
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
        "release_date": _E("v.release_date"), "upc": _E("v.upc"),
    },
}
OPTIONAL = {"products": {"genres", "image", "weight", "upc"}, "variants": {"image"}}


def _wm(c, upc):
    r = (c.execute("SELECT * FROM webami_products WHERE upc=? LIMIT 1", (upc,)).fetchone()
         or c.execute("SELECT w.* FROM webami_products w JOIN webami_product_ids i "
                      "ON i.product_id=w.id WHERE i.kind='upc' AND i.value=? LIMIT 1",
                      (upc,)).fetchone())
    return dict(r) if r else None


def _sug(kind, w):
    s = suggest_parts(w)
    fmt = (config.type_for_format(w.get("product_type"))
           or SHOPIFY_TYPE.get((w.get("product_type") or "").strip().lower(), ""))
    cat = config.category(fmt) or {}
    cost = w.get("price")
    if kind == "products":
        d = {"title": s["title"], "vendor": canon(w.get("artist") or w.get("vendor")),
             "product_type": cat.get("product_type"), "type": fmt, "category": cat.get("category"),
             "genres": ", ".join(g for g in (w.get("genres") or "").split(",") if g)}
    else:
        d = {"title": variant_title(s), "image": w.get("image_url"),
             "release_date": w.get("release_date"), "upc": w.get("upc"),
             "description": w.get("description"),
             "cost": None if cost is None else f"{cost:.2f}",
             "price": None if cost is None else f"{sell_price(cost):.2f}",
             "weight": to_lbs(w.get("weight"), w.get("weight_unit"))}
    return {k: str(v) for k, v in d.items() if v not in (None, "", 0)}


def _mm_sql():
    q = lambda s: "'" + str(s).replace("'", "''") + "'"
    vals = ",".join(f"({q(c['name'])},{q(c['product_type'])},{q(c['category'].split(' > ')[-1])})"
                    for c in config.PRODUCT_CATEGORIES)
    e = lambda c: f"COALESCE({c},'')"
    return (f"(({e('p.type')}!='' OR {e('p.product_type')}!='' OR {e('p.category_name')}!='') "
            f"AND NOT EXISTS (SELECT 1 FROM (SELECT column1 t, column2 pt, column3 c FROM (VALUES {vals})) m "
            f"WHERE ({e('p.type')}='' OR p.type=m.t) AND ({e('p.product_type')}='' OR p.product_type=m.pt) "
            f"AND ({e('p.category_name')}='' OR p.category_name=m.c)))")


def list_missing(kind: str, fields: list[str], q: str = "", page: int = 1,
                 per_page: int = 50, groups: list[str] | None = None) -> dict:
    conn = get_conn()
    flags = FIELDS[kind]
    media, used = media_sql("p."), used_sql("p.")
    nonmed = f"(NOT {media})"
    pv = "FROM shopify_variants x WHERE x.product_id=p.product_id"
    tg = "(','||REPLACE(LOWER(COALESCE(p.tags,'')),', ',',')||',')"
    um = f"({media} AND {used})"
    cost_for = f"({nonmed} OR {um})" if "cost" in fields else nonmed
    has = lambda cond: f"EXISTS (SELECT 1 {pv} AND {cond})"
    if kind == "products":
        flags = {**flags,
            "title": f"({_E('p.title')} OR ({um} AND p.title NOT LIKE '%- U'))",
            "genres": f"({media} AND NOT {used} AND {flags['genres']})",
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
    use = [f for f in fields if f in flags] or [f for f in flags if f not in OPTIONAL[kind]]
    sel = ", ".join(f"({flags[f]}) AS f_{f}" for f in flags)
    sel += f", {media} AS is_media, {used} AS is_used_row"
    where = "(" + " OR ".join(flags[f] for f in use) + ")"
    if kind == "variants":
        where += f" AND {media} AND NOT {used}"
    conds = {"media": media, "other": f"NOT {media}", "new": f"NOT {used}", "used": used}
    for pair in (("media", "other"), ("new", "used")):
        picked = [conds[g] for g in pair if g in (groups or [])]
        if picked:
            where += f" AND ({' OR '.join(picked)})"
    params: list = []
    if q:
        where += " AND (p.title LIKE ? OR p.vendor LIKE ?)"
        params = [f"%{q}%"] * 2
    if kind == "products":
        frm = "FROM shopify_products p"
        cols = ("p.product_id AS id, p.product_id, p.title, p.vendor, NULL AS variant_id, "
                "NULL AS variant_title, p.type AS ptype, p.product_type AS pptype, "
                "p.category_name AS pcat, p.tags AS ptags, "
                "(SELECT x.upc FROM shopify_variants x WHERE x.product_id=p.product_id "
                "AND COALESCE(x.upc,'')!='' LIMIT 1) AS u")
        order = "p.title COLLATE NOCASE"
    else:
        frm = "FROM shopify_variants v JOIN shopify_products p ON p.product_id=v.product_id"
        cols = ("v.variant_id AS id, p.product_id, p.title, p.vendor, v.variant_id, "
                "v.title AS variant_title, p.type AS ptype, p.product_type AS pptype, v.upc AS u")
        order = "p.title COLLATE NOCASE, v.rowid"
    total = conn.execute(f"SELECT COUNT(*) {frm} WHERE {where}", params).fetchone()[0]
    items = rows(conn.execute(
        f"SELECT {cols}, {sel} {frm} WHERE {where} ORDER BY {order} LIMIT ? OFFSET ?",
        [*params, per_page, (max(page, 1) - 1) * per_page]).fetchall())
    staged: dict = {}
    for r in conn.execute("SELECT id, field, value FROM missing_queue WHERE kind=?", (kind,)):
        staged.setdefault(r["id"], {})[r["field"]] = r["value"]
    idx = None
    for r in items:
        r["missing"] = [f for f in flags if r.pop(f"f_{f}")]
        ptype, pptype, u, pcat = r.pop("ptype"), r.pop("pptype"), r.pop("u"), r.pop("pcat", None)
        tags = r.pop("ptags", None)
        tags = r.pop("ptags", None)
        r["current"] = {"type": ptype, "product_type": pptype,
                        "category": (pcat or "")} if kind == "products" else {}
        c = None
        if kind == "products":
            c = next((x for n in (ptype, pptype, pcat) if n and (x := config.category(n))), None)
            if "mismatch" in r["missing"]:
                r["missing"].remove("mismatch")
                cur = {"type": ptype, "product_type": pptype, "category": pcat}
                exp = {"type": c["name"], "product_type": c["product_type"],
                       "category": c["category"].split(" > ")[-1]} if c else {}
                bad = [k for k, v in cur.items() if v and v != exp.get(k)] or [k for k, v in cur.items() if v]
                r["missing"] += [k for k in bad if k not in r["missing"]]
                r["_bad"] = bad
        keep = set(fields or use)
        if "mismatch" in keep:
            keep |= {"type", "product_type", "category"} & set(r.get("_bad", []))
        r["missing"] = [f for f in r["missing"] if f in keep]
        r.pop("_bad", None)
        w = _wm(conn, u) if u else None
        if w is None and kind == "variants":
            from app.db.webami_products import _index, suggest_local
            idx = idx or _index()
            c = suggest_local({"title": r["title"], "vendor": r["vendor"] or "", "type": ptype,
                               "product_type": pptype, "variant_title": r["variant_title"]}, idx)
            w = c[0] if c else None
        sug = {k: v for k, v in (_sug(kind, w) if w else {}).items() if k in r["missing"]}
        if c:
            fb = {"type": c["name"], "product_type": c["product_type"], "category": c["category"]}
            sug = {**{k: v for k, v in fb.items() if k in r["missing"]}, **sug}
        if kind == "products" and "tags" in r["missing"]:
            have = [x.strip() for x in (tags or "").split(",") if x.strip()]
            need = ["Used" if is_used(r["title"], tags) else "New", c["name"] if c else ptype]
            low = [h.lower() for h in have]
            sug["tags"] = ", ".join(have + [n for n in need if n and n.lower() not in low])
        if kind == "products" and "title" in r["missing"] and (r["title"] or "").strip():
            sug["title"] = f"{r['title']} - U"
        r["suggest"] = sug
        is_media, used_row = r.pop("is_media"), r.pop("is_used_row")
        if kind == "variants":
            opt = {"image"}
        elif not is_media:
            opt = {"image", "weight", "upc"}
        elif used_row:
            opt = {"image", "cost"}
        else:
            opt = {"image", "genres"}
        r["optional"] = list(opt)
        r["staged"] = staged.get(r["id"], {})
    return {"items": items, "total": total}


def mq_set(items: list[dict]) -> None:
    with transaction() as c:
        c.executemany(
            "INSERT INTO missing_queue (kind,id,field,value) VALUES (?,?,?,?) "
            "ON CONFLICT(kind,id,field) DO UPDATE SET value=excluded.value",
            [(i["kind"], i["id"], i["field"], i["value"]) for i in items])


def mq_remove(items: list[dict]) -> None:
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
        "SELECT q.kind, q.id, q.field, q.value, "
        "CASE q.kind WHEN 'products' THEN p.title ELSE pv.title END AS title, "
        "CASE q.kind WHEN 'products' THEN p.vendor ELSE pv.vendor END AS vendor, "
        "v.title AS variant_title, COALESCE(v.product_id, p.product_id) AS product_id "
        "FROM missing_queue q "
        "LEFT JOIN shopify_products p ON q.kind='products' AND p.product_id=q.id "
        "LEFT JOIN shopify_variants v ON q.kind='variants' AND v.variant_id=q.id "
        "LEFT JOIN shopify_products pv ON pv.product_id=v.product_id "
        "ORDER BY title COLLATE NOCASE, q.id").fetchall())