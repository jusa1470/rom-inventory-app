"""Keyword matching and edition/color/attribute suggestions from WebAMI product data.
Pure functions; imports only the helper."""
import re
from types import SimpleNamespace

from app.webami.classify_parse import _parse_description, _parse_features, _parse_title
from app.webami.classify_parts import _attributes, _color, _edition
from app.webami.webami_helper import _COLOR_WORDS, _FEAT, _IGNORE_KW, norm, with_inch


# ── keyword matching (Shopify variant vs WebAMI product) ─────────────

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
_HALF = re.compile(r"half\s+(\w+)\s*/\s*half\s+(\w+)", re.I)
_XP = re.compile(r"explicit\s+(?:content|cover|lyrics|version|artwork)"
                 r"(?:\s*/\s*(?:content|cover|lyrics|version|artwork))*", re.I)
_EXP = re.compile(r"[\[\(]?\s*explicit(?:\s+(?:content|cover|lyrics|version|artwork))*\s*[\]\)]?", re.I)
_D2C = re.compile(r"(?i)[\[\(]\s*d2c[^\]\)]*[\]\)]|\s+-\s+d2c\b(?:\s+exclusive)?|\bd2c\b(?:\s+exclusive)?")
_WSLASH = re.compile(r"(?i)\s*\bw/\s*(?=(?:%s)\b)" % "|".join(_COLOR_WORDS))


def _clean(s):
    s = _WSLASH.sub(" & ", s or "")
    return _HALF.sub(r"Half \1 & Half \2", _EXP.sub(" ", _XP.sub(" ", _D2C.sub(" ", s))))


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