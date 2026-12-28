MEDIA = ("Vinyl", "CD", "Cassette")

def type_sql(a=""):
    return f"COALESCE(NULLIF({a}type,''),{a}product_type,'')"

def media_sql(a=""):
    return f"({type_sql(a)} IN ('Vinyl','CD','Cassette'))"

def used_sql(a=""):
    return f"(COALESCE({a}title,'') LIKE '%- U' OR COALESCE({a}tags,'') LIKE '%used%')"

def is_used(title, tags):
    return (title or "").strip().upper().endswith("- U") or "used" in str(tags or "").lower()

def check_new(p, vs):
    typ = p.get("type") or p.get("product_type") or ""
    used, media = is_used(p.get("title"), p.get("tags")), typ in MEDIA
    miss = [k for k in ("title", "vendor", "product_type", "category", "type") if not p.get(k)]
    if media:
        tags = {t.lower() for t in p.get("tags") or []}
        miss += [f"tag {t}" for t in ("used" if used else "new", typ.lower()) if t not in tags]
        if used and not p.get("title", "").upper().endswith("- U"):
            miss.append("title '- U'")
    need = (["price"] if media and used else
            ["title", "price", "cost", "weight", "release_date", "tracklist", "upc"] if media else
            ["price", "cost"])
    v = vs[0] if vs else {}
    return miss + [k for k in need if v.get(k) in (None, "")]