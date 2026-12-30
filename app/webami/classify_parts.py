import re

from app.webami.classify_parse import _A_RE, _CV, _addat, _cap, _up
from app.webami.webami_helper import _EDITIONS, _KW_RE, norm


_FINISH = {"audiophile", "galaxy", "splatter", "marble", "marbled", "swirl", "smoke", "smoky", 
           "glitter", "metallic", "opaque", "translucent", "transparent", "milky", "neon", 
           "pastel", "crystal", "coke bottle"}
_GENERIC = re.compile(
    r"^(?:the\s+)?(?:very\s+|ultimate\s+|absolute\s+|essential\s+|definitive\s+)?"
    r"(?:best(?:\s+of)?|greatest(?:\s+hits)?|(?:#?\d+\s+)?(?:number\s+(?:ones?|1)(?:\s+hits)?|hits)|"
    r"essential|definitive|collection|anthology|singles|gold|live)"
    r"(?:\s+(?:vol(?:ume)?\.?\s*)?\d+)?$", re.I)
_E_RE = _KW_RE(_EDITIONS)

_tidy = lambda s: re.sub(r"(?i)^(?:with|and|plus)\s+|\s+(?:with|and|plus)$", "",
                         re.sub(r"\s+", " ", s).strip(" ,&-/+")).strip()


def _suffix(words: list[str]) -> list[str]:
    out: list[str] = []
    for x in reversed(words):
        if x.lower() not in _CV:
            break
        out.insert(0, x)
    while out and out[0].lower() in ("and", "&"):
        out.pop(0)
    return out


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
    if c:
        c = re.sub(r"(?i)\bmarbled\b", "Marble", c)
        c = re.sub(r"(?i)\bmarble\b(?=.*\bmarble\b)", "", c)
        c = _tidy(re.sub(r"(?i)(?<!-)\bcolou?red\b", "", c)) or c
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
    if any(norm(a) == "extended play" for a in S.at):
        ed = [x for x in ed if norm(x) != "extended"]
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