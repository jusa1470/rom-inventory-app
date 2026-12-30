import re

from app.webami.webami_helper import _ATTR_SET, _ATTRS, _COLOR_ONLY, _COLOR_WORDS, _ED_SET, _EDITIONS, _FEAT, _KW_RE, _TIDY, _addat, _cap, _up, norm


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
_ORD = re.compile(r"\b(\d+(?:st|nd|rd|th)|\d+\s+year)\s+anniversary(\s+edition)?\b", re.I)
_SKIP_BR = re.compile(r"explicit|soundtrack|\bost\b|\bvol\b|\bpart\b|\bfeat|^\s*rsd\s*$|colou?r[- ]in[- ]colou?r|\b(?:songs|music|selections) from\b|\btv series\b", re.I)
_KEEP = re.compile(r"original\s+(?:\w+\s+){0,3}?(?:score|soundtrack|cast recording)|live\b(?!\s+edition)", re.I)
_CV = {x for c in _COLOR_WORDS for x in c.split()} | {"&", "and", "half"}
_A_RE = _KW_RE(_ATTRS)
_NOT_TITLE = _KW_RE(_EDITIONS + _ATTRS)
_MARK = re.compile(r"(?i)\b(edition|version|series|remaster(ed)?|reissue|anniversary|exclusive|pressing|splatter|marbled?|swirl|smoke)\b")
_ANN = re.compile(r"(?i)[\s:\-–—(]*\b(?:\d+(?:st|nd|rd|th)|\d+\s+year)\s+anniversary(?:\s+(?P<x>deluxe|expanded))?(?:\s+edition)?\)?\s*$")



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


def _setann(S, m):
    st = S.st
    if not st["anniv"]:
        st["anniv"] = (re.sub(r"(?i)year", "Year", m.group(1)) + " Anniversary"
                        + (" Edition" if m.group(2) else ""))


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
        if len(b.split()) >= 4 and not (_NOT_TITLE.search(b) or _MARK.search(b) or _COLOR_ONLY.match(b)):
            keeps.append(f"({b.strip()})")
            continue
        _take(S, b, True)
    tc = None
    for seg in re.split(r"\s+-\s+", tail) if tail else []:
        tw = re.sub(r"(?i)\b(colored|coloured|vinyl|lp)\b", " ", seg).split()
        if norm(seg) in _ED_SET or norm(seg) in _ATTR_SET or _ORD.search(seg):
            _take(S, seg)
        elif not tw:
            st["col"] = True
            st["cv"] = st["cv"] or bool(re.search(r"(?i)colou?red", seg))
        elif re.search(r"(?i)\b(vinyl|lp)$", seg) or all(x.lower() in _CV for x in tw):
            tc = " ".join(filter(None, [tc, *tw]))
        else:
            base = f"{base} - {seg}"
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
        ed[i] = _TIDY(_A_RE.sub(" ", x))
    cols += [x for x in ed if x and _COLOR_ONLY.match(x)]
    ed[:] = [x for x in ed if x and not _COLOR_ONLY.match(x)]
    S.cn = cn


def _parse_description(S):
    m = _ANN.search(S.base)
    if m and m.start():
        _setann(S, _ORD.search(m[0]))
        if m["x"]:
            S.ed.append(f"{_up(m['x'])} Edition")
        S.base = S.base[:m.start()]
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