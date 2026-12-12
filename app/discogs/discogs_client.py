import re
import threading
from time import monotonic, sleep

import requests


def _parse_discogs_product(data):
    """Parse the Discogs product data into a dictionary."""
    if not data:
        return None
    return {
        "master_id": data.get("id", ""),
        "title": data.get("title", ""),
        "artist": ", ".join([artist["name"] for artist in data.get("artists", [])]),
        "anv": data.get("anv", ""),
        "genres": ",".join(re.sub(r"\s*,\s*(?:&\s*)?", "/", g).strip()
                           for g in data.get("genres", [])),
        "resource_url": data.get("resource_url", ""),
    }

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

    def get_product_by_master_id(self, master_id):
        """Get a product from Discogs by master ID."""
        url = f"{self.base_url}/masters/{master_id}"
        response = self._get(url)
        return _parse_discogs_product(response.json())

    def get_master_id_by_title_artist(self, title, artist):
        """Get the master ID from Discogs by title and artist."""
        url = f"{self.base_url}/database/search"
        params = {
            "type": "master",
            "title": title,
            "artist": artist,
        }
        response = self._get(url, params)
        results = response.json().get("results", [])
        if results:
            return results[0].get("id")  # Return the ID of the first matching result
        return None
    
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
                "genres": ",".join(re.sub(r"\s*,\s*(?:&\s*)?", "/", g).strip()
                                   for g in x.get("genre", []))}