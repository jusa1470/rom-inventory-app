import re

HOLIDAYS = {"Christmas": r"christmas|xmas", "Halloween": r"halloween", "Hanukkah": r"c?hanukk?ah",
            "Thanksgiving": r"thanksgiving", "Valentine's Day": r"valentine'?s day"}
MEDIA = ("Vinyl", "CD", "Cassette")

def type_sql(a=""):
    return (f"COALESCE(NULLIF({a}type,''),CASE WHEN {a}product_type='Used' THEN "
            f"CASE {a}category_name WHEN 'Vinyl' THEN 'Vinyl' WHEN 'Music CDs' THEN 'CD' "
            f"WHEN 'Music Cassette Tapes' THEN 'Cassette' END ELSE {a}product_type END,'')")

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

def _split(v):
    return [t.strip() for t in (v.split(",") if isinstance(v, str) else v or []) if t.strip()]

def _merge(have, add):
    low = {t.lower() for t in have}
    return have + [t for t in add if t.lower() not in low]

def default_product_tags(p, typ=None):
    typ = typ or p.get("type") or p.get("product_type") or ""
    tags = _split(p.get("tags"))
    used = is_used(p.get("title"), tags)
    add = ["Used" if used else "New", typ] if typ in MEDIA else ["Used"] if used else []
    text = f"{p.get('title') or ''} {p.get('genres') or ''}"
    add += [h for h, rx in HOLIDAYS.items() if re.search(rf"\b(?:{rx})\b", text, re.I)]
    return _merge(tags, add)

def default_variant_tags(title, current=""):
    rules = (("RSD", r"\brsd\b|record store day"), ("IEX", r"\b(iex|ie|indie exclusive)\b"))
    add = [t for t, rx in rules if re.search(rx, title or "", re.I)]
    return ", ".join(_merge(_split(current), add))

def tag_variant(v):
    if t := default_variant_tags(v.get("title"), v.get("variant_tags")):
        v["variant_tags"] = t