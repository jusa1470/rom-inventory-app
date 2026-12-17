"""Keyword matching and edition/color/attribute suggestions from WebAMI product data.
Pure functions; imports only the helper."""
import re
from types import SimpleNamespace

from app.webami.webami_helper import (
    _ATTR_SET, _ATTRS, _COLOR_ONLY, _COLOR_WORDS, _ED_SET, _EDITIONS, _FEAT, _IGNORE_KW, norm, with_inch)


# ── keyword matching (Shopify variant vs WebAMI product) ─────────────

_kw_re = lambda xs: re.compile(r"(?i)(?<!\w)(?:%s)(?!\w)" % "|".join(
    re.escape(x) for x in sorted(xs, key=len, reverse=True)))

_A_RE, _E_RE = _kw_re(_ATTRS), _kw_re(_EDITIONS)

_tidy = lambda s: re.sub(r"(?i)^(?:with|and|plus)\s+|\s+(?:with|and|plus)$", "",
                         re.sub(r"\s+", " ", s).strip(" ,&-/+")).strip()

def _kn(f: str) -> str:
    return re.sub(r"\s+vinyl$", "", norm(f))


def kws(text) -> set[str]:
    return {k for k in (_kn(f) for f in _FEAT.findall(text or "")) if k and k not in _IGNORE_KW}


def variant_kws(vtitle) -> set[str]:
    out: set[str] = set()
    for part in re.split(r"\s*\|\s*|\s+/\s+", vtitle or ""):
        found = _FEAT.findall(part)
        out |= {_kn(f) for f in found} if found else {_kn(part)}
    return out - _IGNORE_KW - {""}


def kw_eval(p: dict, w: dict) -> tuple[list[str], list[str]]:
    """(missing, extra): variant keywords absent from WebAMI; WebAMI title/features keywords not in variant."""
    if p.get("variant_title") is None:
        return [], []
    need = variant_kws(p["variant_title"])
    strict = kws(w.get("title")) | kws(w.get("features"))
    have = strict | kws(w.get("description"))
    if "rsd exclusive" in have:
        have |= {k for k in need if k.startswith("rsd")}
        strict -= {"rsd exclusive"} if any(k.startswith("rsd") for k in need) else set()
    return sorted(need - have), sorted(strict - need)


# ── edition / color / attributes suggestion ──────────────────────────

_ORD = re.compile(r"\b(\d+(?:st|nd|rd|th)|\d+\s+year)\s+anniversary(\s+edition)?\b", re.I)
_FINISH = {"audiophile", "galaxy", "splatter", "marble", "marbled", "swirl", "smoke", "smoky", 
           "glitter", "metallic", "opaque", "translucent", "transparent", "milky", "neon", 
           "pastel", "crystal", "coke bottle"}
_CV = {x for c in _COLOR_WORDS for x in c.split()} | {"&", "and", "half"}
_COUNTRY = {
    "united kingdom": "UK", "uk": "UK", "great britain": "UK", "england": "UK",
    "united states": "US", "usa": "US", "us": "US",
    "europe": "EU", "european union": "EU", "eu": "EU",
    "japan": "Japan", "germany": "Germany", "france": "France", "italy": "Italy",
    "spain": "Spain", "netherlands": "Netherlands", "holland": "Netherlands",
    "sweden": "Sweden", "norway": "Norway", "denmark": "Denmark", "finland": "Finland",
    "canada": "Canada", "australia": "Australia", "new zealand": "New Zealand",
    "mexico": "Mexico", "brazil": "Brazil", "argentina": "Argentina",
    "korea": "Korea", "south korea": "Korea", "china": "China", "russia": "Russia",
    "ireland": "Ireland", "poland": "Poland", "portugal": "Portugal",
    "belgium": "Belgium", "austria": "Austria", "switzerland": "Switzerland",
    "india": "India", "south africa": "South Africa", "jamaica": "Jamaica",
}
_ALIAS = {"iex": "Indie Exclusive", "ie": "Indie Exclusive"}
_SKIP_BR = re.compile(r"explicit|soundtrack|\bost\b|\bvol\b|\bpart\b|\bfeat|^\s*rsd\s*$|colou?r[- ]in[- ]colou?r|\b(?:songs|music|selections) from\b|\btv series\b", re.I)
_KEEP = re.compile(r"original\s+(?:\w+\s+){0,3}?(?:score|soundtrack|cast recording)|live\b(?!\s+edition)", re.I)
_HALF = re.compile(r"half\s+(\w+)\s*/\s*half\s+(\w+)", re.I)
_XP = re.compile(r"explicit\s+(?:content|cover|lyrics|version|artwork)"
                 r"(?:\s*/\s*(?:content|cover|lyrics|version|artwork))*", re.I)
_EXP = re.compile(r"[\[\(]?\s*explicit(?:\s+(?:content|cover|lyrics|version|artwork))*\s*[\]\)]?", re.I)
_D2C = re.compile(r"(?i)[\[\(]\s*d2c[^\]\)]*[\]\)]|\s+-\s+d2c\b(?:\s+exclusive)?|\bd2c\b(?:\s+exclusive)?")
_GENERIC = re.compile(
    r"^(?:the\s+)?(?:very\s+|ultimate\s+|absolute\s+|essential\s+|definitive\s+)?"
    r"(?:best(?:\s+of)?|greatest(?:\s+hits)?|(?:#?\d+\s+)?(?:number\s+(?:ones?|1)(?:\s+hits)?|hits)|"
    r"essential|definitive|collection|anthology|singles|gold|live)"
    r"(?:\s+(?:vol(?:ume)?\.?\s*)?\d+)?$", re.I)


def _cap(s: str) -> str:
    s = re.sub(r"(^|[\s\-])([A-Za-z])([A-Za-z]*)",
               lambda m: m.group(1) + m.group(2).upper() + m.group(3).lower(), s)
    return re.sub(r"(?i)\becorecord\b", "EcoRecord", s)


def _up(s: str) -> str:
    return re.sub(r"(^|\s)([a-z])", lambda m: m.group(1) + m.group(2).upper(), s or "")


def _suffix(words: list[str]) -> list[str]:
    out: list[str] = []
    for x in reversed(words):
        if x.lower() not in _CV:
            break
        out.insert(0, x)
    while out and out[0].lower() in ("and", "&"):
        out.pop(0)
    return out


def _desc_color(d: str):
    """(color phrase, is_bio) from the description. Quoted marketing names are ignored."""
    m = re.search(r"bio-?vinyl\s+((?:[A-Za-z&]+\s*)+)", d, re.I)
    if m:
        ws = []
        for x in m.group(1).split():
            if x.lower() not in _CV:
                break
            ws.append(x)
        if ws:
            return " ".join(ws), True
    m = re.search(r"colou?rs?:\s*([^.;]{1,80})", d, re.I)
    if m:
        ws = _suffix(re.sub(r"(?i)\s+and\s+", " & ", m.group(1)).split())
        if ws:
            return " ".join(ws), False
    m = re.search(r"((?:[A-Za-z&\-]+\s+){1,8})(?:double[- ]|triple[- ])?(?:lp|vinyl)\b[^.]*?pressing", d, re.I)
    if m:
        ws = _suffix([x for x in m.group(1).split() if x.lower() != "colored"])
        if ws:
            return " ".join(ws), False
    m = re.search(r"((?:[A-Za-z&\-]+\s+){1,8})(?:variant|colou?r)\b", d, re.I)
    if m:
        ws = _suffix(m.group(1).split())
        if ws:
            return " ".join(ws), False
    for m in re.finditer(r"((?:[A-Za-z&\-]+\s+){1,8})vinyl\b", d, re.I):
        ws = _suffix([x for x in m.group(1).split() if x.lower() not in ("colored", "coloured", "color", "colour")])
        if ws:
            return " ".join(ws), False
    return None, False


def _join(cols: list[str], hint: str = ""):
    eco = any("ecorecord" in x.lower() for x in cols)
    toks = [re.sub(r"(?i)\s*vinyl$", "", re.sub(r"(?i)\s*ecorecord\s*", " ", x)).strip() for x in cols]
    toks = [x for x in toks if x]
    hw = [w for w in re.split(r"[\s+&/]+", re.sub(r"(?i)\bvinyl\b", "", hint)) if w]
    fin = [x for x in toks if x.lower() in _FINISH]
    have = {x.lower() for x in fin}
    fin += [w for w in hw if w.lower() in _FINISH and w.lower() not in have]
    fin.sort(key=lambda x: next((i for i, w in enumerate(hw) if w.lower() == x.lower()), 99))
    base = [x for x in toks if x.lower() not in _FINISH]
    ws = lambda x: set(x.lower().split())
    base = [x for i, x in enumerate(base) if not any(
        ws(x) < ws(y) or (ws(x) == ws(y) and j < i) for j, y in enumerate(base) if j != i)]
    jb = ", ".join(base[:-1]) + " & " + base[-1] if len(base) > 2 else " & ".join(base)
    res = " ".join(x for x in (jb, *fin) if x)
    if eco:
        return (res + " EcoRecord").strip()
    return res or None


def _clean(s):
    return _HALF.sub(r"Half \1 & Half \2", _EXP.sub(" ", _XP.sub(" ", _D2C.sub(" ", s or ""))))


def _state(w):
    t = _clean(w.get("title"))
    parts = re.split(r"\s+-\s+", re.sub(r"[\[\(][^\]\)]*[\]\)]", " ", t), maxsplit=1)
    tail = parts[1].strip() if len(parts) > 1 else ""
    if re.fullmatch(r"(?i)various(\s+artists?)?|v/?a\.?", tail):
        tail = ""
    return SimpleNamespace(
        w=w, t=t, d=_clean(w.get("description")), ft=_clean(w.get("features")),
        base=re.sub(r"\s+", " ", parts[0]).strip(), tail=tail, hint="", tc=None, cn=[],
        ed=[], unk=[], keeps=[], at=[], cols=[],
        st={"imp": False, "cc": None, "col": False, "cv": False, "pic": False, "wt": None,
            "anniv": None, "gen": None, "inch": None, "lps": None})


def _addat(S, x):
    at = S.at
    sg = lambda s: re.sub(r"s$", "", norm(s))
    if not x:
        return
    x = _up(x)
    if norm(x) in ("boxed set", "box set"):
        x = "Box Set"
    gf = lambda s: sg(s) in ("gatefold", "gatefold lp jacket")
    if gf(x):
        i = next((k for k, y in enumerate(at) if gf(y)), None)
        if i is None:
            at.append(x)
        elif sg(x) == "gatefold lp jacket":
            at[i] = x
        return
    if sg(x) not in {sg(y) for y in at}:
        at.append(x)


def _setann(S, m):
    st = S.st
    if not st["anniv"]:
        st["anniv"] = (re.sub(r"(?i)year", "Year", m.group(1)) + " Anniversary"
                        + (" Edition" if m.group(2) else ""))


def _take_spec(S, f, n):
    """Simple one-off tokens. True if consumed."""
    st = S.st
    if n in ("colored vinyl", "coloured vinyl"):
        st["col"] = st["cv"] = True
        return True
    if re.search(r"picture disc|zoetrope", f, re.I):
        st["pic"] = True
        return True
    if re.fullmatch(r"\d+\s*rpm", f, re.I) or re.fullmatch(r"(?i)various(\s+artists?)?|v/?a\.?", f):
        return True
    m = re.match(r'(?i)^(?<!bonus )(\d+)\s*(?:"|”|-?\s*inch|in)\s*(?:vinyl|single|ep)?$', f)
    if m and not re.search(r"(?i)bonus", f):
        st["inch"] = f"{m.group(1)}-inch"
        return True
    m = re.fullmatch(r"(?i)(\d+)\s*x?\s*lp'?s?", f)
    if m:
        st["lps"] = int(m.group(1))
        return True
    if re.search(r"(?i)\b(poster|booklet|sticker|lithograph|insert|calendar|photo\s*card)s?\b", f):
        _addat(S, _cap(f))
        return True
    if re.search(r"(?i)\bimport\b", f) and len(f.split()) <= 4:
        st["imp"] = True
        cc = re.sub(r"\s+", " ", re.sub(r"(?i)\bimport\b|[()\-:]", " ", f)).strip()
        if cc:
            st["cc"] = _COUNTRY.get(norm(cc), cc)
        return True
    if re.search(r"\d+\s*lp\s*\+\s*7\b", f, re.I):
        _addat(S, "Bonus 7-inch Vinyl")
        return True
    return False


def _strip_weight(S, f, n):
    m = re.match(r"(\d{3})[\s-]?(?:g|gm|grams?)\b\s*", f, re.I)
    if m:
        S.st["wt"] = S.st["wt"] or f"{m.group(1)}g"
        f = f[m.end():].strip()
        n = norm(f)
    return f, n


def _take_named(S, f, n, raw):
    st = S.st
    if re.match(r"(with\s+)?bonus\s+7", f, re.I):
        _addat(S, "Bonus 7-inch Vinyl")
        return
    if n == "bonus lp":
        return
    f = _ALIAS.get(n, f)
    n = norm(f)
    m = _ORD.search(f)
    if m:
        _setann(S, m)
    elif n in ("anniversary", "anniversary edition"):
        st["gen"] = f
    elif n in ("ep", "extended play"):
        _addat(S, "Extended Play")
    elif n in _ED_SET or n.endswith("exclusive"):
        S.ed.append(_up(f))
    elif n in _ATTR_SET or n == "boxed set":
        _addat(S, f)
    elif _COLOR_ONLY.match(f):
        S.cols.append(f)
    else:
        S.unk.append((f, raw))


def _take(S, f, raw=False):
    f = f.strip()
    n = norm(f)
    if not n or re.search(r"explicit|parental|oversize|recyclable|^content$|^cover$", f, re.I):
        return
    if _take_spec(S, f, n):
        return
    f, n = _strip_weight(S, f, n)
    if n:
        _take_named(S, f, n, raw)


def _parse_title(S):
    t, base, tail, hint = S.t, S.base, S.tail, S.hint
    ed, keeps, st = S.ed, S.keeps, S.st
    if re.search(r"(?i)\s+(?:ep|extended play)$", base):
        base = re.sub(r"(?i)\s+(?:ep|extended play)$", "", base)
        _addat(S, "Extended Play")
    for b in re.findall(r"[\[\(]([^\]\)]+)[\]\)]", t):
        if _KEEP.match(b.strip()):
            keeps.append(f"({b.strip()})")
            continue
        if re.search(r"(?i)\bversion\b", b):
            ed.append(b.strip())
            continue
        if re.fullmatch(r"(?i)\s*(continued|part\s*\w+|pt\.?\s*\w+)\s*", b):
            base = f"{base} ({b.strip()})"
            continue
        if _SKIP_BR.search(b):
            continue
        if re.fullmatch(r"\s*\d+\s*rpm\s*", b, re.I):
            continue
        m = re.match(r'(?i)^\s*(.*?)\s*(\d+)\s*(?:"|”|-?inch|in)\s*(?:ep|single|lp)?\s*$', b)
        if m:
            if m.group(1):
                hint += " " + m.group(1)
            st["inch"] = f"{m.group(2)}-inch"
            if re.search(r"(?i)\bep\b", b):
                _addat(S, "Extended Play")
            continue
        if re.search(r"(?i)picture\s*disc|zoetrope", b):
            st["pic"] = True
            continue
        b2 = re.sub(r"(?i)\b(vinyl|lp)\b", "", b).strip()
        if b2 != b.strip():
            if b2 and all(x.lower() in _CV for x in re.split(r"[\s+/]+", b2) if x):
                hint += " " + b2
            continue
        _take(S, b, True)
    tc = None
    if tail:
        tw = re.sub(r"(?i)\b(colored|coloured|vinyl|lp)\b", " ", tail).split()
        if norm(tail) in _ED_SET or norm(tail) in _ATTR_SET or _ORD.search(tail):
            _take(S, tail)
        elif not tw:
            st["col"] = True
            st["cv"] = st["cv"] or bool(re.search(r"(?i)colou?red", tail))
        elif re.search(r"(?i)\b(vinyl|lp)$", tail) or all(x.lower() in _CV for x in tw):
            tc = " ".join(tw)
        else:
            base = f"{base} - {tail}"
    if not tc and re.search(r"\svinyl(\s+lp)?$", base, re.I):
        ws = re.sub(r"\s+(colored\s+)?vinyl(\s+lp)?$", "", base, flags=re.I).split()
        k = 0
        while k < len(ws) - 1 and ws[-1 - k].lower() in _CV:
            k += 1
        tc = " ".join(ws[-k:]) if k else None
        base = " ".join(ws[:-k] if k else ws)
    if keeps:
        base = f"{base} {' '.join(keeps)}"
    S.base, S.hint, S.tc = base, hint, tc


def _parse_features(S):
    d, ft, st, ed, cols, unk = S.d, S.ft, S.st, S.ed, S.cols, S.unk
    for c in re.split(r"[;,/]", re.sub(r"^\(|\)$", "", ft.strip())):
        _take(S, c)
    for c in dict.fromkeys(_FEAT.findall(d)):
        if not _COLOR_ONLY.match(c) and not re.match(r"\d{3}[\s-]?g", c, re.I):
            _take(S, c)
    cn = []
    for x, raw in unk:
        if (cols or st["col"]) and norm(x) != "vinyl" and len(x.split()) <= 3 and not re.search(
                r"\d|edition|remaster|reissue|series|version|\blps?\b|lp's|poster|booklet|sticker|lithograph|book\b|photo|card|calendar|signed|insert|bonus|gatefold|download", x, re.I):
            cn.append(x)
        elif raw:
            ed.append(x)

    for i, x in enumerate(ed):
        for a in _A_RE.findall(x):
            _addat(S, a)
        ed[i] = _tidy(_A_RE.sub(" ", x))
    cols += [x for x in ed if x and _COLOR_ONLY.match(x)]
    ed[:] = [x for x in ed if x and not _COLOR_ONLY.match(x)]
    S.cn = cn


def _parse_description(S):
    d, st, ed, cols, base = S.d, S.st, S.ed, S.cols, S.base
    if not st["anniv"]:
        m = _ORD.search(d)
        if m:
            _setann(S, m)
    if st["gen"] and not st["anniv"]:
        ed.insert(0, st["gen"])
    if re.match(r"\s*limited\b", d, re.I):
        ed.append("Limited Edition")
    for c in cols:
        if st["col"] and c.lower() != "black" and base.lower().endswith(" " + c.lower()):
            base = base[: -len(c)].strip()
    S.base = base


def _color(S):
    t, ft, d, tc, hint, cn = S.t, S.ft, S.d, S.tc, S.hint, S.cn
    st, ed, cols = S.st, S.ed, S.cols
    zoe = re.search(r"zoetrope", f"{t} {ft} {d}", re.I)
    if zoe or re.search(r"picture\s+disc", f"{t} {ft}", re.I):
        st["pic"] = True
    nb = lambda x: None if not x or x.lower() == "black" else x
    fcol = nb(_join(cols, hint))
    dcol, bio = _desc_color(d)
    dcol = nb(dcol)
    use_d = False
    if tc:
        c = nb(tc)
    elif fcol and dcol and {x.lower() for x in fcol.split()} <= {x.lower() for x in dcol.split()}:
        c, use_d = dcol, True
    elif fcol:
        have = {x.lower() for x in fcol.split()}
        new = [x for x in (dcol or "").split() if x.lower() not in have and x.lower() not in ("&", "and")]
        c = " ".join([fcol, *new])
    else:
        c, use_d = dcol, True
    hc = nb(re.sub(r"\s+", " ", re.sub(r"\s*\+\s*", " & ", hint)).strip())
    if hc:
        cw = {x.lower() for x in (c or "").split() if x != "&"}
        if not cw or cw <= {x.lower() for x in hc.split() if x != "&"}:
            c = hc
    if cn:
        eco = [x for x in cn if re.match(r"(?i)^eco[- ]?(vinyl|record)?$", x.strip())]
        cn = [x for x in cn if x not in eco]
        c = " ".join(cn + ([c] if c else []))
        if eco:
            c = f"{c} Eco".strip()
    if c:
        ed += [_up(x) for x in _E_RE.findall(c)]
        for a in _A_RE.findall(c):
            _addat(S, a)
        if re.search(r"(?i)\blimited\b", c):
            ed.append("Limited Edition")
        m = re.search(r"(?i)\b(\d{3})[\s-]?(?:g|gm|grams?)\b", c)
        if m:
            st["wt"] = st["wt"] or f"{m.group(1)}g"
        c = re.sub(r"(?i)\blimited\b|\b\d{3}[\s-]?(?:g|gm|grams?)\b", " ", c)
        c = _tidy(_E_RE.sub(" ", _A_RE.sub(" ", c))) or None
    if c:
        c = re.sub(r"(?i)^((the|a|an|in|on|with|of|and)\s+)+", "", c).strip() or None
    if c:
        c = re.sub(r"(?i)\s+and\s+", " & ", c)
        c = re.sub(r"(?i)\b(limited|exclusive|edition)\b\s*", "", c).strip()
        c = re.sub(r"(?i)^.*\bon\s+(?=\S)", "", c).strip()
        c = re.sub(r"(?i)^\d+\s*-?\s*(lp|cd)s?(\s+set)?\s*", "", c).strip()
    if st["pic"]:
        color = "Zoetrope Picture Disc Vinyl" if zoe else "Picture Disc Vinyl"
    elif c:
        color = _cap(c) + (" Bio-Vinyl" if bio and use_d else " Vinyl")
    else:
        color = "Colored Vinyl" if st["cv"] else "None"
    return color, c


def _edition(S, c):
    st, ed = S.st, S.ed
    ann = st["anniv"]
    seen: set[str] = set()
    if c:
        ed = [re.sub(rf"(?i)\s+{re.escape(c)}$", "", x) or x for x in ed]
    ed = [x for x in ed if not (norm(x) in seen or seen.add(norm(x)))]
    if ann or len(ed) > 1:
        ed = [x for x in ed if norm(x) != "special edition"]
    k = lambda x: norm(x).replace("remastered", "remaster")
    ed = [x for x in ed if not any(x is not y and f" {k(x)} " in f" {k(y)} " for y in ed)]
    ex = [x for x in ed if re.search(r"exclusive|^rsd", x, re.I)]
    rest = [x for x in ed if x not in ex]
    nr = [norm(x) for x in rest]
    if "deluxe edition" in nr and "limited edition" in nr:
        rest = [x for x in rest if norm(x) not in ("deluxe edition", "limited edition")]
        rest.insert(0, "Deluxe Limited Edition")
    lim = any(norm(x) == "limited edition" for x in rest) and (ann or len(rest) > 1)
    if lim:
        rest = [x for x in rest if norm(x) != "limited edition"]
    if ann and [norm(x) for x in rest] == ["deluxe edition"]:
        head = [re.sub(r" Edition$", "", ann) + " Deluxe Edition"]
    else:
        if ann and (rest or ex):
            ann = re.sub(r" Edition$", "", ann)
        head = ([ann] if ann else []) + rest
    if lim and head and not re.match(r"(?i)limited\b", head[0]):
        head[0] = "Limited " + head[0] + (
            "" if re.search(r"(?i)\b(edition|series|version|exclusive)$", head[0]) else " Edition")
    edition = " - ".join(head + ex) or "Standard"
    return edition


def _attributes(S):
    w, d, st, at, base = S.w, S.d, S.st, S.at, S.base
    m = re.search(r"\b(\d{3})[\s-]?(?:g|gm|grams?)\b", d, re.I)
    vin = (w.get("product_type") or "").lower() not in ("cd", "cassette")
    wt = (st["wt"] or (f"{m.group(1)}g" if m else None)) if vin else None
    m = re.search(r"\b(\d)\s*-?\s*x?\s*lp\b|\b(double|triple)\b(?:\s+\w+){0,3}?\s+(?:vinyl|lp)\b",
                d, re.I)
    n = 0
    if m and vin:
        n = int(m.group(1)) if m.group(1) else {"double": 2, "triple": 3}[m.group(2).lower()]
    if vin and st["lps"]:
        n = max(n, st["lps"])
    extra: list[str] = []
    if re.search(r"digital download with bonus tracks", d, re.I):
        extra.append("Digital Download with Bonus Tracks")
    m = re.search(r"bonus tracks?", d, re.I)
    if m and not any("bonus track" in norm(y) for y in at + extra):
        extra.append(_cap(m.group(0).lower()))
    if re.search(r"laser[- ]etch(?:ing|ed)", d, re.I):
        extra.append("Laser Etched")
    imp = ([f"Import ({st['cc']})" if st["cc"] else "Import"] if st["imp"] else [])
    at.sort(key=lambda y: 0 if norm(y) in ("gatefold lp jacket", "gatefold") else 1)
    attrs = ([wt] if wt else []) + ([f"{n}Lp's"] if n >= 2 else []) + at + extra + imp
    base = re.sub(r"(?i)\s*[-–—]\s*(limited\s+)?\d*\s*(lp|cd|cassette)s?(\s+set)?\s*$", "", base).strip()
    art = (w.get("artist") or "").strip()
    if art and _GENERIC.match(base.strip()) and norm(art) not in norm(base):
        base = f"{base} - {art}"
    S.base = base
    return attrs


def suggest_parts(w: dict) -> dict:
    """Suggested product title, edition, color, attributes from a WebAMI product."""
    S = _state(w)
    _parse_title(S)
    _parse_features(S)
    _parse_description(S)
    color, c = _color(S)
    edition = _edition(S, c)
    attrs = _attributes(S)
    color = with_inch(w.get("product_type"), color)
    inch = S.st["inch"]
    if inch and not color.lower().startswith(inch):
        col = "" if color == "None" else color
        color = f"{inch}, {col}" if col else inch
    return {"title": S.base, "edition": edition, "color": color,
            "attributes": ", ".join(attrs) or "None"}


def variant_title(s: dict) -> str:
    none = lambda x: not x or x.lower() == "none"
    return " | ".join(x for x in (
        s.get("edition") or "Standard",
        None if none(s.get("color")) else s["color"],
        None if none(s.get("attributes")) else s["attributes"]) if x)