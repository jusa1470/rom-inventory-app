"""Pure text helpers and keyword constants. Must not import anything from app.*"""
import re


_TIDY = lambda s: re.sub(r"(?i)^(?:with|and|plus)\s+|\s+(?:with|and|plus)$", "",
                         re.sub(r"\s+", " ", s).strip(" ,&-/+")).strip()
_KW_RE = lambda xs: re.compile(r"(?i)(?<!\w)(?:%s)(?!\w)" % "|".join(
    re.escape(x) for x in sorted(xs, key=len, reverse=True)))

_COLS = ("title", "artist", "vendor", "features", "product_type", "sku", "upc",
         "price", "your_price", "wmsid", "href", "description", "release_date", 
         "tracklist", "weight", "weight_unit", "image_url", "genres")

_EDITIONS = [
    "Indie Exclusive", "RSD Exclusive", "RSD Black Friday 2025", "RSD 2026", "RSD Essential",
    "Rhino Exclusive", "Target Exclusive", "Walmart Exclusive", "Amazon Exclusive",
    "Brick & Mortar Exclusive", "Limited Deluxe Edition", "Deluxe Limited Edition",
    "Expanded Limited Edition", "Limited Edition", "Ultimate Deluxe", "Japanese Deluxe",
    "Deluxe Edition", "Deluxe", "Expanded Edition", "Expanded", "Extended", "Complete",
    "Special Edition", "Legendary Edition", "Redux", "Unmixed",
    "Remastered Reissue", "Remastered", "Remaster", "Reissue", "Re-issue", "Revinyl",
    "Rhino Reserve", "Rhino High Fidelity", "Rocktober", "Original Jazz Classics Series",
    "Chess Acoustic Sounds Series", "Blue Note Tone Poet", "Blue Note Classic Vinyl",
    "Blue Note Essentials Series", "Verve Vault Series", "Verve By Request Series",
    "Metal Matters Series", "Fueled By Ramen", "Music On Vinyl", "MoFi",
    "Original Master Recording", "Master Recording", "Silver Collection", "One-Step",
]
_ATTRS = [
    "Gatefold LP Jacket", "Gatefold", "7in Box Set", "Box Set", "Boxed Set", "Booklet",
    "Digital Download Card", "Mask Cover", "Bonus Tracks", "Bonus Track", "Added Track",
    "Bonus LP", "Bonus CD", "Bonus 7-Inch", "Poster", "Lithograph", "Sticker", "Stickers",
    "Signed Polaroid", "Signed Postcard", "Signed", "Alternative Cover", "Alternate Artwork",
    "Import", "Extended Play", "Mono", "With Book", "With Booklet", "Photo", "Photo Card",
    "Photo Book","Calendar", "Die-Cut", "Photo Booklet", "45 RPM"
]
_COLOR_WORDS = [
    "black", "white", "red", "blue", "green", "yellow", "pink", "orange", "purple", "gold",
    "silver", "brown", "gray", "grey", "cream", "copper", "teal", "aqua", "turquoise",
    "magenta", "violet", "maroon", "navy", "rose", "lime", "olive", "mint", "lavender",
    "tangerine", "apricot", "raspberry", "grape", "rust", "amber", "jade", "ruby", "emerald",
    "cobalt", "iris", "hazel", "denim", "clear", "opaque", "translucent", "transparent",
    "metallic", "glitter", "glow in the dark", "marbled", "marble", "splatter", "swirl",
    "split", "half-half", "solid", "smoky", "smoke", "crystal clear", "crystal", "pearls", "pearl", "milky",
    "pastel", "neon", "bright", "dark", "light", "deep", "baby", "ultra", "electric",
    "multi-colored", "mixed", "colored", "tie dye", "galaxy", "rainbow", "coke bottle",
    "apple", "flame", "seablue", "sea", "sky", "canary", "bone", "bubblegum", "splash",
    "custard", "forest", "ice", "sand", "sunrise", "sunset", "sun", "sangria", "candy cane",
    "vanilla", "citrus", "seafoam", "royal", "blush", "ocean", "evergreen", "moonstone",
    "eggshell", "coffee", "audiophile", "heavyweight", "ecorecord", "recycled", "biovinyl", "organic earth",
    "blob", "glass", "hardwood", "fruit punch", "onyx", "opal", "wax", "beige", "burgundy"
]
_COLOR_RE = (r"(?:(?:%s)(?:\s+&\s+|\s+|/|-)?)+\s*(?:vinyl|picture\s+disc)?"
             % "|".join(re.escape(c) for c in sorted(_COLOR_WORDS, key=len, reverse=True)))


def _alt(items):
    return "|".join(re.escape(i) for i in sorted(items, key=len, reverse=True))


_FEAT = re.compile(
    r"(?<![\w])(?:extended\s+play|(?:\d+(?:st|nd|rd|th)\s+anniversary(?:\s+(?:deluxe|remaster|reissue))?)|"
    r"(?:\d{4}\s+(?:remaster|reissue|repress|stereo))|(?:\d+\s+year)|"
    r"(?:%s)|(?:%s)|(?:\d{3}[\s-]?g(?:rams?|m)?\s+(?:%s)|\d{3}[\s-]?g(?:rams?|m)?)|"
    r"(?:%s)|picture\s+disc|zoetrope)(?![\w])"
    % (_alt(_EDITIONS), _alt(_ATTRS), _COLOR_RE, _COLOR_RE), re.I)


def norm(s) -> str:
    s = re.sub(r"[\[\(]\s*explicit( content)?\s*[\]\)]", " ", s or "", flags=re.I)
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


_IGNORE_KW = {"black", "vinyl", "lp", "standard", "none", "explicit", "d2c"}
_COLOR_ONLY = re.compile(
    rf"^(?:{_COLOR_RE}|\d{{3}}[\s-]?g(?:rams?|m)?(?:\s+{_COLOR_RE})?|picture\s+disc|zoetrope)$", re.I)
_ATTR_SET = {norm(a) for a in _ATTRS}
_ED_SET = {norm(e) for e in _EDITIONS}


def simplify(t: str) -> str:
    """Title without (…)/[…] and without anything after ' - '."""
    t = re.sub(r"[\[\(].*?[\]\)]", " ", t or "")
    return re.split(r"\s+-\s+", t, maxsplit=1)[0].strip()


def tokens(s) -> set[str]:
    return {t for t in norm(s).split() if len(t) > 2}


def fingerprint(d: dict) -> str:
    return "|".join(norm(d.get(k)) for k in ("title", "artist", "vendor", "product_type"))


def format_ok(shopify_type: str | None, wfmt: str | None) -> bool:
    t, f = (shopify_type or "").lower(), (wfmt or "").lower()
    if not t or not f:
        return True
    if t == "vinyl":
        return any(k in f for k in ("lp", "vinyl", "single"))
    if t == "cd":
        return f == "cd"
    if t == "cassette":
        return "cassette" in f
    return True


SHOPIFY_TYPE = {"lp": "Vinyl", "cd": "CD", "cassette": "Cassette"}  # WebAMI format -> Shopify type
WEBAMI_FMT = {"Vinyl": "LP", "CD": "CD", "Cassette": "Cassette"}    # Shopify type -> search format
_LBS = {"lb": 1, "lbs": 1, "oz": 1 / 16, "kg": 2.20462, "g": 1 / 453.592}

def to_lbs(w, unit):
    return None if w is None else round(w * _LBS.get((unit or "").lower(), 1), 4)


def clean_genre(g: str) -> str:
    return re.sub(r"\s*,\s*(?:&\s*)?", "/", g).strip()


def inch_of(fmt):
    m = re.search(r'\b(\d+)\s*(?:"|”|in\b|-?inch)', fmt or "", re.I)
    return f"{m.group(1)}-inch" if m and "single" in (fmt or "").lower() else None


def with_inch(fmt, color):
    inch = inch_of(fmt)
    if not inch:
        return color
    pre = f"{inch} Single"
    c = (color or "").strip()
    return pre if not c or c.lower() == "none" else f"{pre}, {c}"


def _up(s: str) -> str:
    return re.sub(r"(^|\s)([a-z])", lambda m: m.group(1) + m.group(2).upper(), s or "")


def _cap(s: str) -> str:
    s = re.sub(r"(^|[\s\-])([A-Za-z])([A-Za-z]*)",
               lambda m: m.group(1) + m.group(2).upper() + m.group(3).lower(), s)
    return re.sub(r"(?i)\becorecord\b", "EcoRecord", s)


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
