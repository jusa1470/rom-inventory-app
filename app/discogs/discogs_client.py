import threading
from time import sleep

import requests

from app.webami.webami_helper import clean_genre, norm, simplify


class DiscogsRateLimit(Exception):
    def __init__(self, retry_after):
        self.retry_after = retry_after

class DiscogsClient:
    def __init__(self, base_url, consumer_key, consumer_secret):
        self.base_url = base_url
        self.session = requests.Session()
        self.session.headers.update({"Authorization": f"Discogs key={consumer_key}, secret={consumer_secret}"})
        self._lock = threading.Lock()
        self._remaining = 60
    
    def _get(self, url, params=None):
        with self._lock:
            sleep(1.05)
            r = self.session.get(url, params=params, timeout=30)
        if r.status_code == 429:
            raise DiscogsRateLimit(float(r.headers.get("Retry-After") or 60))
        r.raise_for_status()
        return r
    
    def find_master(self, title, artist):
        r = self._get(f"{self.base_url}/database/search", {
            "type": "master", "title": title, "artist": artist, "per_page": 1})
        res = r.json().get("results", [])
        if not res:
            return None
        x = res[0]
        a, _, t = x.get("title", "").partition(" - ")
        return {"master_id": x["id"], "title": t or a, "artist": a if t else artist,
                "anv": "", "resource_url": x.get("resource_url", ""),
                "genres": ",".join(clean_genre(g) for g in x.get("genre", []))}
        
    def release(self, upc):
        def get(path, params=None):
            for _ in range(3):
                try:
                    return self._get(f"{self.base_url}{path}", params).json()
                except DiscogsRateLimit as e:
                    sleep(e.retry_after)
            return self._get(f"{self.base_url}{path}", params).json()

        res = get("/database/search", {"barcode": upc, "type": "release", "per_page": 1})["results"]
        if not res:
            return {}
        return self.details(res[0]["id"])

    def details(self, rid):
        full = self._get(f"{self.base_url}/releases/{rid}").json()
        tracks = [t for t in full["tracklist"] if t["type_"] != "heading"]
        return {"release_id": rid,
                "master_id": full.get("master_id"),
                "tracklist": "\n".join(f"{i}. {t['title']}" for i, t in enumerate(tracks, 1)) or None,
                "genres": ",".join(clean_genre(g) for g in full.get("genres", []))}
        
    def match_release(self, title, artist, fmt, variant):
        res = self._get(f"{self.base_url}/database/search", {
            "type": "release", "release_title": simplify(title), "artist": artist,
            "format": fmt, "per_page": 100}).json()["results"]
        skip = {"standard", "default", "title", "vinyl", "lp", "edition", "exclusive"}
        words = lambda s: set(norm(s).split()) - skip
        text = lambda x: words(" ".join(
            [*x.get("format", []), *(f.get("text", "") for f in x.get("formats", []))]))
        hits = [x for x in res if words(variant) <= text(x)]
        return hits[0]["id"] if len(hits) == 1 else None