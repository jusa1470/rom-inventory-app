import threading
from time import sleep

import requests

from app.webami.webami_helper import clean_genre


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
            if self._remaining <= 1:
                sleep(1.1)
        r = self.session.get(url, params=params, timeout=30)
        self._remaining = int(r.headers.get("X-Discogs-Ratelimit-Remaining", 60))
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