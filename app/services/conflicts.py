from app import db, rules
from app.db.artists import alias_map, key
from app.db.connection import strip_gid

FIELDS = ("title", "upc", "description", "release_date", "variant_tags", "price", "cost",
          "inventory_quantity", "weight", "barcode")

def _dups(node, pid):
    t = (node.get("type") or {}).get("value") or node.get("productType") or ""
    out = []
    if not rules.is_used(node.get("title"), ",".join(node.get("tags") or [])):
        hit = db.find_product(node.get("title"), node.get("vendor"), t)
        if hit:
            out.append((hit["product_id"], f"Same title/vendor/type as {hit['title']}"))
    for v in (node.get("variants") or {}).get("nodes", []):
        upc = (v.get("upc") or {}).get("value")
        x = upc and db.find_variant_by_upc(upc)
        if x and x["product_id"] != pid:
            out.append((x["product_id"], f"UPC {upc} already on {x['product_title']}"))
    return out


def save_synced(node):
    pid = strip_gid(node["id"])
    old = db.get_product_detail(pid)
    dups = [] if old else _dups(node, pid)
    db.save_shopify_product(node)
    if old and db.queued(pid):
        ch = diff(old, db.get_product_detail(pid))
        if ch:
            db.flag("changed", pid, "; ".join(f"{c['label']}: {c['old']} → {c['now']}" for c in ch),
                    pid, True)
    for other, why in dups:
        db.flag("shopify_dup", f"{pid}|{other}", why, pid)


def flag_deleted(ts):
    for r in db.get_conn().execute(
            "SELECT product_id, title FROM shopify_products WHERE last_synced < ?", (ts,)).fetchall():
        if db.queued(r["product_id"]):
            db.flag("deleted", r["product_id"], f"{r['title']}: deleted in Shopify", None, True)


def alias_plan(alias, canonical, res):
    """-> (canonical|None=skip, repoint, conflicts)"""
    amap, a, c, out = alias_map(), key(alias), (canonical or "").strip(), []
    cid = f"alias|{a}"
    if not a or not c or a == key(c):
        return c, [], []
    def pick(sfx, label, opts, now="", mine=""):
        r = res.get(f"{cid}|{sfx}")
        if not r:
            out.append(ask(f"{cid}|{sfx}", label, opts, now, mine))
        return r
    cur, up = amap.get(a), amap.get(key(c))
    down = [k for k, v in amap.items() if v == a]
    r = pick("replace", f"{alias} already maps to {cur}", ["skip", "mine"], cur, c) if cur and cur != c else {"choice": "mine"}
    s = pick("chain", f"{c} is itself an alias of {up}", ["skip", "edit"], up, up) if up else None
    d = pick("down", f"{len(down)} aliases point to {alias}", ["skip", "merge", "mine"], ", ".join(down), c) if down else None
    if out or any(x and x["choice"] == "skip" for x in (r, s, d)):
        return None, [], out
    if s:
        c = key(s["value"])
    if key(c) == a:
        return None, [], []
    return c, (down if d and d["choice"] == "merge" else []), []

def ask(cid, label, options, now="", mine=""):
    return {"id": cid, "label": label, "old": "", "now": now, "mine": mine, "options": options}

def guard_edit(pid, base, p, vs, res):
    now = db.get_product_detail(pid)
    if not now:
        _, c = gone(f"edit|{pid}", base.get("title") or pid, res)
        return False, [c] if c else []
    out = []
    def one(cid, label, b, n, data, k):
        is_list = k in ("tags", "genres")
        mine = ",".join(data[k]) if is_list else data[k]
        act, val, c = check(cid, label, b, n, mine, res, is_list, k == "inventory_quantity")
        if c:
            out.append(c)
        if act != "write":
            del data[k]
        else:
            data[k] = [x for x in val.split(",") if x] if is_list else type(data[k])(val)
    for k in list(p):
        bk = "category_name" if k == "category" else k
        if bk in base:
            one(f"edit|{pid}|{k}", k, base[bk], now.get(bk), p, k)
    live = {v["variant_id"]: v for v in now["variants"]}
    old = {v["variant_id"]: v for v in base.get("variants", [])}
    for v in list(vs):
        vid = v["id"]
        if vid not in live:
            _, c = gone(f"edit|{vid}", f"Variant {vid}", res)
            out += [c] if c else []
            vs.remove(v)
            continue
        for k in FIELDS:
            if k in v and k in old.get(vid, {}):
                one(f"edit|{vid}|{k}", f"{live[vid]['title']}: {k}", old[vid][k], live[vid][k], v, k)
    return True, out

def _list(p):
    return " · ".join(f"{v['title']} ({v['upc'] or 'no UPC'})" for v in p["variants"])

def dup_new(p, vs, res):
    """-> (create|merge|skip, product_id, conflict)"""
    upc = next((v["upc"] for v in vs if v.get("upc")), None)
    hit = (upc and db.find_variant_by_upc(upc)) or db.find_product(
        p.get("title"), p.get("vendor"), p.get("type", ""))
    if not hit:
        return "create", None, None
    pid, cid = hit["product_id"], f"dup|{upc or p.get('title')}"
    if r := res.get(cid):
        return r["choice"], pid, None
    ex = db.get_product_detail(pid)
    return "skip", pid, ask(cid, f"Already exists: {ex['title']}", ["skip", "merge", "create"],
                            _list(ex), " · ".join(v.get("title") or "" for v in vs))

def dup_variant(pid, v, res):
    """-> (push?, conflict); merge turns v into an update"""
    ex = db.get_product_detail(pid)
    title = (v.get("title") or "").lower()
    same = next((x for x in ex["variants"] if title != "default title"
                 and (x["title"] or "").lower() == title), None)
    other = v.get("upc") and db.find_variant_by_upc(v["upc"])
    if not same and not other:
        return True, None
    cid = f"dupv|{pid}|{v.get('upc') or title}"
    r = res.get(cid)
    if not r:
        return False, ask(cid, f"Variant conflict: {ex['title']}",
                          ["skip", "merge" if same else "create"], _list(ex), v.get("title"))
    if r["choice"] == "merge" and same:
        v.update(id=same["variant_id"], inventory_item_id=same["inventory_item_id"])
        if "inventory_quantity" in v:
            v["inventory_quantity"] += same["inventory_quantity"] or 0
    return r["choice"] in ("merge", "create"), None

def dup_handle(p, res):
    while h := p.get("handle"):
        if not db.get_conn().execute("SELECT 1 FROM shopify_products WHERE handle=?", (h,)).fetchone():
            break
        r = res.get(f"handle|{h}")
        if not r:
            return False, ask(f"handle|{h}", "Handle in use", ["skip", "edit"], h, h)
        if r["choice"] != "edit" or r["value"] == h:
            return False, None
        p["handle"] = r["value"]
    return True, None

def guard_receipt(client, cfg, r, pl, base, cost, titles, res, changes):
    """-> (push|hold|drop, plan, cost, titles, conflicts)"""
    key, label = f"recv|{r['order_guid']}|{r['upc']}", f"{r['title']} ({r['upc']})"
    v = db.get_variant(pl["variant_id"]) if pl.get("variant_id") else None
    pid = v["product_id"] if v else pl.get("product_id")
    found = refresh(client, cfg, pid, changes) if pid else True
    v = db.get_variant(pl["variant_id"]) if pl.get("variant_id") else None
    if not found or (pl.get("variant_id") and not v):
        c = (res.get(key) or {}).get("choice")
        if not c:
            return "hold", pl, cost, titles, [ask(key, f"{label}: target deleted", ["skip", "auto", "create", "drop"])]
        if c == "auto":
            db.rq_target(r["order_guid"], r["upc"], None, None, None)
        if c != "create":
            return ("drop" if c == "drop" else "hold"), pl, cost, titles, []
        pl, v = {"action": "new"}, None
    out, state = [], "push"
    def chk(field, b, now, mine):
        nonlocal state
        act, val, c = check(f"{key}|{field}", f"{label}: {field}", b, now, mine, res)
        if c:
            out.append(c)
        if act == "skip":
            state = "hold"
        return act, val
    if v:
        if pl["action"] == "map" and v["upc"] and v["upc"] != r["upc"]:
            if chk("upc", "", v["upc"], r["upc"])[0] == "drop":
                state = "drop"
        if cost is not None:
            act, val = chk("cost", base.get("cost"), v["cost"], cost)
            cost = float(val) if act == "write" else None
        if titles:
            for f in ("product_title", "variant_title"):
                if chk(f, base.get(f), v[f], base.get("new_title" if f == "product_title" else "new_vtitle"))[0] == "drop":
                    titles = False
    return state, pl, cost, titles, out

def diff(a, b):
    if not a or not b:
        return []
    def cmp(label, x, y, keys):
        return [{"label": f"{label}: {k}", "old": x[k], "now": y[k]} for k in keys if x[k] != y[k]]
    out = cmp(a["title"], a, b, ("title", "vendor", "status", "tags", "genres", "product_type", "type", "category_name", "handle"))
    old = {v["variant_id"]: v for v in a["variants"]}
    for v in b["variants"]:
        if o := old.get(v["variant_id"]):
            out += cmp(f"{a['title']} / {o['title']}", o, v, ("title", "upc", "price", "cost", "inventory_quantity"))
    return out

def refresh(client, cfg, pid, changes=None) -> bool:
    old = db.get_product_detail(pid)
    node = client.get_product(pid, cfg)
    if not node:
        db.delete_local_product(pid)
        return False
    db.save_shopify_product(node)
    if changes is not None:
        changes += diff(old, db.get_product_detail(pid))
    return True

def _norm(v, is_list):
    if is_list:
        return sorted({x.strip().lower() for x in str(v or "").split(",") if x.strip()})
    try:
        return round(float(v), 4)
    except (TypeError, ValueError):
        return str(v or "").strip()

def check(cid, label, base, now, mine, res, is_list=False, stock=False):
    """-> (write|drop|skip, value, conflict)"""
    eq = lambda a, b: _norm(a, is_list) == _norm(b, is_list)
    if eq(now, base) or eq(now, mine):
        return "write", mine, None
    r = res.get(cid)
    if r and r["now"] == str(now):
        c = r["choice"]
        if c == "add":
            return "write", int(now) + int(mine) - int(base or 0), None
        if c == "mine":
            return "write", mine, None
        if c == "edit":
            return "write", r["value"], None
        if c == "merge":
            parts = f"{now},{mine}".split(",")
            return "write", ",".join(dict.fromkeys(x.strip() for x in parts if x.strip())), None
        return ("drop" if c == "shopify" else "skip"), None, None
    opts = ["skip", "add", "mine", "shopify"] if stock else ["skip", "mine", "shopify", "edit"] + (["merge"] if is_list else [])
    return "skip", None, {"id": cid, "label": label, "old": base, "now": str(now),
                          "mine": mine, "options": opts}

def gone(cid, label, res):
    r = res.get(cid)
    if r:
        return ("drop" if r["choice"] == "drop" else "skip"), None
    return "skip", {"id": cid, "label": f"{label} (deleted in Shopify)", "old": "",
                    "now": "", "mine": "", "options": ["skip", "drop"]}