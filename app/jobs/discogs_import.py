import gzip
import os
import re
import xml.etree.ElementTree as ET

import requests

from app import db
from app.db.connection import transaction
from app.jobs.tracker import final_status, is_cancelled, update
from app.webami.webami_helper import norm, simplify

_DIS = re.compile(r"\s*\(\d+\)$")
_BATCH = 50000

def _genre(g: str) -> str:
    return re.sub(r"\s*,\s*(?:&\s*)?", "/", g).strip()


def _latest_url() -> str:
    from datetime import date
    y, m = date.today().year, date.today().month
    tried = []
    for _ in range(4):
        url = f"https://data.discogs.com/?download=data/{y}/discogs_{y}{m:02d}01_masters.xml.gz"
        try:
            with requests.get(url, stream=True, timeout=30) as r:
                if r.status_code == 200:
                    return url
                tried.append(f"{r.status_code} {url}")
        except requests.RequestException as e:
            tried.append(f"{type(e).__name__} {url}")
        y, m = (y - 1, 12) if m == 1 else (y, m - 1)
    raise RuntimeError("No Discogs masters dump found: " + "; ".join(tried[:4]))


def _download(job_id: str, path: str) -> None:
    url = _latest_url()
    update(job_id, unit="bytes", message=f"Downloading {url.rsplit('/', 1)[-1]}…")
    with requests.get(url, stream=True, timeout=60) as r:
        r.raise_for_status()
        update(job_id, total=int(r.headers.get("Content-Length") or 0), progress=0)
        done = 0
        with open(path, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                if is_cancelled(job_id):
                    return
                f.write(chunk)
                done += len(chunk)
                update(job_id, progress=done)
    update(job_id, total=0, progress=0)


def run_discogs_import(job_id: str, path: str, download: bool = False) -> dict:
    try:
        if download:
            _download(job_id, path)
            if is_cancelled(job_id):
                return {"status": "cancelled", "synced": 0, "errors": 0}
        return _import(job_id, path)
    except Exception as exc:
        db.log_sync("discogs_dump", "error", str(exc))
        raise


def _flush(batch: list) -> None:
    with transaction() as c:
        c.executemany("INSERT INTO discogs_dump (master_id, title_norm, artist_norm, genres) "
                      "VALUES (?,?,?,?)", batch)


def _import(job_id: str, path: str) -> dict:
    update(job_id, unit="masters", message="Clearing old dump…")
    with transaction() as c:
        c.execute("DROP INDEX IF EXISTS idx_discogs_dump")
        c.execute("DELETE FROM discogs_dump")
    batch, n, root = [], 0, None
    size = os.path.getsize(path)
    with open(path, "rb") as raw, gzip.open(raw, "rb") as f:
        for ev, el in ET.iterparse(f, events=("start", "end")):
            if root is None:
                root = el
            if ev != "end" or el.tag != "master":
                continue
            n += 1
            genres = ",".join(_genre(g.text) for g in el.findall("genres/genre") if g.text)
            title = norm(simplify(el.findtext("title") or ""))
            if genres and title:
                names = set()
                for a in el.findall("artists/artist"):
                    for t in (a.findtext("name"), a.findtext("anv")):
                        if t and t.strip():
                            names.add(norm(_DIS.sub("", t.strip())))
                for nm in names - {""}:
                    batch.append((int(el.get("id")), title, nm, genres))
            root.clear()
            if len(batch) >= _BATCH:
                _flush(batch)
                batch = []
            if n % 5000 == 0:
                if is_cancelled(job_id):
                    break
                frac = raw.tell() / size if size else 0
                update(job_id, progress=n, total=int(n / frac) if frac > 0.01 else 0,
                       message=f"Imported {n:,} masters…")
    if batch:
        _flush(batch)
    if not is_cancelled(job_id):
        update(job_id, message="Building index…")
        with transaction() as c:
            c.execute("CREATE INDEX IF NOT EXISTS idx_discogs_dump "
                      "ON discogs_dump(title_norm, artist_norm)")
    status = final_status(job_id, 0)
    db.log_sync("discogs_dump", status, f"synced:{n}")
    update(job_id, progress=n, total=n, message=f"{status.capitalize()} - {n:,} masters")
    return {"status": status, "synced": n, "errors": 0}