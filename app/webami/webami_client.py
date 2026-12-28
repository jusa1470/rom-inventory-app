import html
import json
import logging
import re
import threading
import time
from datetime import datetime

import requests
from selectolax.lexbor import LexborHTMLParser

from app import config
from app.webami.webami_helper import norm, simplify
from app.webami.limiter import AdaptiveLimiter

logger = logging.getLogger(__name__)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
FORMATS = {
    "LP": "LP Vinyl",
    "CD": "CD",
    "Cassette": "Cassette",
}  # order-line format -> search format; add others as found


def _txt(el) -> str:
    return el.text(separator=" ", strip=True).replace("\xa0", " ").strip() if el else ""


def _attr(el, name, default=None):
    return (el.attributes.get(name) or default) if el else default


def _kids(el, tag):
    """Return only direct child elements with the requested tag."""
    if not el:
        return []
    out = []
    child = el.child
    while child:
        if child.tag == tag:
            out.append(child)
        child = child.next
    return out


def _money(s: str):
    try:
        return float(s.replace("$", "").replace(",", "").strip())
    except (AttributeError, ValueError):
        return None


def _weight(s):
    m = re.search(r"([\d.]+)\s*(lbs?|oz|kg|g)\b", s or "", re.I)
    return (float(m.group(1)), m.group(2).lower()) if m else (None, None)


def parse_order_list(page: str) -> list[dict]:
    soup = LexborHTMLParser(page)
    out = []
    for tr in soup.css("#Grid tbody tr"):
        a = tr.css_first("a.aec-showorder-a")
        tds = _kids(tr, "td")
        if not a or len(tds) < 6:
            continue
        try:
            dt = datetime.strptime(_txt(tds[4]), "%m/%d/%Y %H:%M").strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            dt = None
        out.append({
            "guid": _attr(a, "href", "").rstrip("/").rsplit("/", 1)[-1],
            "number": _txt(a),
            "name": _txt(tds[2]) or None,
            "submitted_at": dt,
            "sku_count": int(_txt(tds[5]) or 0),
        })
    return out


def parse_order_items(page: str) -> list[dict]:
    soup = LexborHTMLParser(page)
    items = []
    for tr in soup.css("#ItemsGrid .k-grid-content tbody tr"):
        tds = _kids(tr, "td")
        if len(tds) < 6:
            continue
        lines = [line.replace("\xa0", " ").strip() for line in tds[0].text(separator="\n").split("\n")]
        lines = [line for line in lines if line]
        if len(lines) < 2:
            continue
        a = tds[0].css_first("a")
        items.append({
            "position": len(items),
            "title": html.unescape(lines[0]),
            "artist": html.unescape(lines[1]) if len(lines) >= 3 else "",
            "sku": lines[-1].rsplit("/", 1)[0] if "/" in lines[-1] else None,
            "href": _attr(a, "href"),
            "format": _txt(tds[4]),
            "upc": lines[-1].rsplit("/", 1)[-1],
            "quantity": int(_txt(tds[1]) or 0),
            "price": _money(_txt(tds[5])),
        })
    return items


def _info(soup, label):
    for li in soup.css("#product-primaryinfo li"):
        sp = li.css_first("span")
        if sp:
            st = sp.text(strip=True)
            if st.rstrip(":").lower() == label.lower():
                return li.text(separator=" ", strip=True)[len(st):].strip() or None
    return None


def _genres(soup):
    for li in soup.css("#product-primaryinfo li"):
        sp = li.css_first("span")
        if sp and sp.text(strip=True).rstrip(":").lower() == "genre":
            skip = {"box sets", "enhanced cd", "misc product"}
            out = {}
            for a in li.css("a"):
                genre = a.text(strip=True)
                if genre and genre.lower() not in skip:
                    out.setdefault(genre.lower(), genre)
            return ",".join(out.values()) or None
    return None


def _val(page, id_):
    m = re.search(rf'<input[^>]*id="{re.escape(id_)}"[^>]*value="([^"]*)"', page)
    return html.unescape(m.group(1)) if m else None


def _description(page: str):
    m = re.search(r'class="aec-desc-review[^\"]*"[^>]*>(.*?)</div>', page, re.S)
    if not m:
        return None
    fragment = LexborHTMLParser(m.group(1))
    return re.sub(r"\s+", " ", fragment.text(separator=" ", strip=True)).strip() or None


def _abs(u):
    if not u:
        return None
    return u if u.startswith("http") else (
        "https:" + u if u.startswith("//") else config.WEBAMI_BASE_URL.rstrip("/") + "/" + u.lstrip("/"))


def _page_image(page: str):
    full = LexborHTMLParser(page)
    for selector in ('meta[property="og:image"]', 'meta[name="og:image"]', 'link[rel="image_src"]'):
        el = full.css_first(selector)
        if el and (_attr(el, "content") or _attr(el, "href")):
            return _attr(el, "content") or _attr(el, "href")
    for img in full.css("img"):
        src = (_attr(img, "src") or _attr(img, "data-src") or _attr(img, "data-original") or "")
        if src and not re.search(r"logo|icon|sprite|blank|spacer|\.svg", src, re.I) \
                and re.search(r"cover|product|image|upc|\d{8,}", src, re.I):
            return src
    return None


def parse_product(page: str) -> dict:
    head = page.find('class="main-title')
    end = page.find('id="aec-product-description"')
    soup = LexborHTMLParser(page[max(head, 0):end if end > 0 else len(page)])
    ld = {}
    script = soup.css_first("script.ProductPageStrData")
    if script:
        try:
            ld = json.loads(script.text(strip=False))
        except (TypeError, ValueError):
            pass

    fmt = None
    for li in soup.css(".aec-product-title li"):
        sp = li.css_first("span")
        if sp and sp.text(strip=True) == "Format:":
            fmt = li.text(separator=" ", strip=True)[len("Format:"):].strip()
            break

    music = (fmt or "").strip().lower() in ("lp", "cd", "cassette")
    artist = None
    if music:
        for li in soup.css("li"):
            sp = li.css_first("span")
            if sp and sp.text(strip=True).rstrip(":").lower() == "artist":
                a = li.css_first("a")
                artist = _txt(a) if a else li.text(separator=" ", strip=True)[len(sp.text(strip=True)):].strip()
                break
        artist = artist or _val(page, "artist")

    wt, wu = _weight(_info(soup, "Weight"))
    ld_image = ld.get("image")
    if isinstance(ld_image, list):
        ld_image = ld_image[0] if ld_image else None

    return {
        "title": _txt(soup.css_first("h2.title-h2")) or _val(page, "album"),
        "artist": artist,
        "vendor": artist if music else ld.get("brand"),
        "features": _txt(soup.css_first(".aec-main-desc")) or None,
        "product_type": fmt,
        "upc": _info(soup, "UPC") or _val(page, "upc_cd"),
        "sku": _info(soup, "Product ID"),
        "price": None,
        "your_price": None,
        "wmsid": _val(page, "wmsid"),
        "description": _description(page),
        "release_date": _info(soup, "Release Date"),
        "tracklist": None,
        "genres": _genres(soup),
        "weight": wt,
        "weight_unit": wu,
        "image_url": _abs(
            _attr(soup.css_first(".main-cover img"), "src")
            or ld_image
            or _page_image(page)),
    }


def parse_search_grid(page: str) -> list[dict]:
    out = []
    for li in LexborHTMLParser(page).css("li[data-upc]"):
        out.append({
            "upc": _attr(li, "data-upc"),
            "title": _txt(li.css_first("a.aec-listlink")),
            "artist": _txt(li.css_first("li.aec-grid-artist a")),
            "format": _txt(li.css_first("span.aec-salescat")),
        })
    return out


def parse_search(page: str) -> list[dict]:
    return [{
        "upc": _attr(a, "href", "").strip("/").rsplit("/", 1)[-1],
        "title": _txt(a.css_first(".aec-gstitle")),
        "artist": _txt(a.css_first(".aec-gspersonname")),
        "format": _txt(a.css_first(".aec-gsformat")),
    } for a in LexborHTMLParser(page).css("a.aec-gsitemsearch")]


def find_match(results: list[dict], title: str, artist: str, fmt: str) -> str | None:
    t, a, f = norm(simplify(title)), norm(artist), norm(FORMATS.get(fmt, fmt))
    hits = [r for r in results
            if norm(simplify(r["title"])) == t and norm(r["artist"]) == a
            and (not f or f in norm(r["format"]) or norm(r["format"]) in f)]
    return hits[0]["upc"] if len(hits) == 1 else None  # ambiguous = no match


class WebamiClient:
    def __init__(self, base_url: str, username: str, password: str):
        self.base = base_url.rstrip("/")
        self._user, self._pw = username, password
        self._local = threading.local()
        self._pace = threading.Lock()
        self._next = 0.0
        self.limiter = AdaptiveLimiter(
            config.WEBAMI_WORKERS_START, config.WEBAMI_WORKERS_MIN, config.WEBAMI_WORKERS_MAX)

    def _login(self) -> requests.Session:
        session = requests.Session()
        session.headers["User-Agent"] = UA
        response = session.get(f"{self.base}/webami/logon", timeout=30)
        token = LexborHTMLParser(response.text).css_first('input[name="__RequestVerificationToken"]')
        if not token:
            raise RuntimeError("WebAMI: no verification token on logon page")
        response = session.post(
            f"{self.base}/api/authentication/authenticate",
            json={"EmailAddress": self._user, "Password": self._pw, "ConsumerMode": False},
            headers={"__RequestVerificationToken": _attr(token, "value")},
            timeout=30,
        )
        if response.status_code not in (200, 201):
            raise RuntimeError(f"WebAMI login failed: HTTP {response.status_code}")
        return session

    def _session(self) -> requests.Session:
        if not getattr(self._local, "s", None):
            self._local.s = self._login()
        return self._local.s

    def _request(self, method: str, url: str, **kw) -> requests.Response:
        for _ in range(4):
            with self.limiter:
                with self._pace:
                    wait = max(0, self._next - time.monotonic())
                    self._next = time.monotonic() + wait + config.WEBAMI_MIN_INTERVAL
                time.sleep(wait)
                try:
                    response = self._session().request(method, url, timeout=30, **kw)
                except requests.Timeout:
                    logger.warning("timeout %s", url)
                    self.limiter.throttled()
                    continue
            if response.status_code in (429, 503):
                logger.warning("throttled %s %s", response.status_code, url)
                self.limiter.throttled(float(response.headers.get("Retry-After", 0) or 0))
                continue
            secs = response.elapsed.total_seconds()
            if "logon" in response.url.lower():
                logger.warning("re-login %s", url)
                self._local.s = None
                continue
            response.raise_for_status()
            self.limiter.success()
            return response
        raise RuntimeError("WebAMI: throttled or session rejected")

    def _get(self, path: str, params: dict | None = None) -> str:
        url = path if path.startswith("http") else f"{self.base}{path}"
        return self._request("GET", url, params=params).content.decode("utf-8", errors="replace")

    def list_new_orders(self, known: set[str], redo: set[str] = frozenset()) -> list[dict]:
        """Newest-first pages; stops once a page has nothing new."""
        size, page, out = config.WEBAMI_PAGE_SIZE, 1, []
        while True:
            rows = parse_order_list(self._get(
                "/webami/submittedorders", {"Grid-page": page, "Grid-pageSize": size}))
            out += [row for row in rows if row["guid"] not in known or row["guid"] in redo]
            if len(rows) < size or all(row["guid"] in known for row in rows):
                return out
            page += 1

    def get_order_items(self, guid: str) -> list[dict]:
        return parse_order_items(self._get(f"/webami/vieworder/{guid}"))

    def fetch_product(self, href: str) -> dict:
        if "getproducttabs" in href:
            return {}
        data = parse_product(self._get(href))
        if data.get("upc"):
            try:
                data["price"] = data["your_price"] = self.fetch_price(data["upc"])
            except Exception:
                logger.warning("priceavail failed for %s", data["upc"], exc_info=True)
            try:
                data["tracklist"] = self.fetch_tracks(data["upc"])
            except Exception:
                logger.warning("tracks failed for %s", data["upc"], exc_info=True)
        return data

    def fetch_tracks(self, upc: str) -> str | None:
        page = self._request(
            "GET", f"{self.base}/music/getproducttabs",
            params={"id": upc, "type": "MusicTracks"},
            headers={"X-Requested-With": "XMLHttpRequest"},
        ).content.decode("utf-8", errors="replace")
        return "\n".join(
            re.sub(r"^(\d+) ", r"\1. ", " ".join(li.text().split()))
            for li in LexborHTMLParser(page).css("#aec-jukebox .jp-playlist li")) or None

    def fetch_price(self, upc: str) -> float | None:
        data = self._request(
            "POST", f"{self.base}/ajax/priceavail",
            data={"ids": upc},
            headers={
                "Accept": "application/json, text/javascript, */*; q=0.01",
                "Content-Type": "application/x-www-form-urlencoded",
                "X-Requested-With": "XMLHttpRequest",
                "Origin": self.base,
            }).json()
        if data and data[0].get("Price"):
            return _money(str(data[0]["Price"]))
        return None
    
    def search_upc(self, upc: str) -> list[dict]:
        return parse_search(self._get(
            "https://ac.aent-m.com/api/s24ac", {"q": upc, "mod": "AP", "tid": 1}))
        
    def search_site(self, title: str, artist: str, fmt: str, extra: str = "") -> list[dict]:
        query = simplify(title)
        fmt_search = FORMATS.get(fmt, fmt)
        seen, out = set(), []
        for params in ({"q": f"{query} {artist}".strip(), "ft": fmt_search},
                       {"q": query, "ft": fmt_search},
                       {"q": query}):
            if not fmt_search:
                params.pop("ft", None)
            for result in parse_search_grid(self._get("/search", {"mod": "AP", **params})):
                if result["upc"] not in seen:
                    seen.add(result["upc"])
                    out.append(result)
            if find_match(out, title, artist, fmt):
                break
        return out
