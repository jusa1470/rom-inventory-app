

from fastapi import APIRouter, Depends, HTTPException, Path, Query

from app import config, db, jobs
from app.auth import get_creds, require_session
from app.discogs.discogs_client import DiscogsClient


router = APIRouter(
    prefix="/api/sync", tags=["sync"], dependencies=[Depends(require_session)]
)

_DATE = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
_WM = ("webami_username", "webami_password")


def _launch(creds, need, name, fn, *args, also=()):
    if not all(creds.get(k) for k in need):
        raise HTTPException(400, "Credentials not configured")
    if any(j["name"] in (name, *also) for j in jobs.get_running()):
        raise HTTPException(409, f"{name} job already running")
    return {"job_id": jobs.start(name, fn, *args)}


# Shopify

@router.post("/shopify")
def start_shopify_sync(full: bool = False, creds: dict = Depends(get_creds)):
    return _launch(creds, ("shopify_store", "shopify_token"), "Shopify Sync",
               jobs.run_shopify_sync, creds["shopify_store"], creds["shopify_token"], full)


# WebAMI

@router.post("/webami")
def start_webami_sync(creds: dict = Depends(get_creds)):
    return _launch(creds, _WM, "WebAMI Sync", jobs.run_webami_sync,
               config.WEBAMI_BASE_URL, creds["webami_username"], creds["webami_password"],
               _dc(creds), also=("WebAMI Products", "WebAMI Refresh"))


@router.get("/webami-stats")
def webami_stats():
    return db.get_webami_stats()


# Jobs

@router.get("/status/{job_id}")
def sync_status(job_id: str):
    job = jobs.get(job_id)
    if not job or job["status"] == "not_found":
       raise HTTPException(404, "Job not found")
    return job


@router.post("/cancel/{job_id}")
def cancel_job(job_id: str):
    return {"ok": jobs.cancel(job_id)}


@router.get("/running")
def running_jobs():
    return {"jobs": jobs.get_running()}


@router.get("/log")
def get_sync_log(limit: int = Query(15, ge=1, le=200)):
    return {"items": db.get_sync_log(limit)}


# Webami

@router.post("/webami-products")
def start_webami_resolve(rebuild: bool = False, since: str | None = _DATE,
                         creds: dict = Depends(get_creds)):
    return _launch(creds, _WM, "WebAMI Products", jobs.run_webami_resolve,
               config.WEBAMI_BASE_URL, creds["webami_username"], creds["webami_password"],
               rebuild, since, _dc(creds), also=("WebAMI Sync", "WebAMI Refresh"))


@router.post("/webami-refresh")
def start_webami_refresh(before: str | None = _DATE, creds: dict = Depends(get_creds)):
    return _launch(creds, _WM, "WebAMI Refresh", jobs.run_webami_refresh,
               config.WEBAMI_BASE_URL, creds["webami_username"], creds["webami_password"],
               before, None, also=("WebAMI Sync", "WebAMI Products"))


@router.post("/prices")
def start_price_check(creds: dict = Depends(get_creds)):
    return _launch(creds, _WM, "Price Check", jobs.run_price_check,
               config.WEBAMI_BASE_URL, creds["webami_username"], creds["webami_password"])


def sync_after_push(creds: dict) -> None:
    try:
        _launch(creds, ("shopify_store", "shopify_token"), "Shopify Sync",
                jobs.run_shopify_sync, creds["shopify_store"], creds["shopify_token"], False)
    except HTTPException:
        pass  # already running / no creds


# Discogs

@router.post("/discogs-dump")
def start_discogs_dump(download: bool = True, path: str | None = None):
    p = Path(path) if path else config.DISCOGS_DUMP_PATH
    if not download and not p.exists():
        raise HTTPException(400, f"File not found: {p}")
    return _launch({}, (), "Discogs Dump", jobs.run_discogs_import, str(p), download)

def _dc(creds):
    k, s = creds.get("discogs_consumer_key"), creds.get("discogs_consumer_secret")
    return DiscogsClient(config.DISCOGS_BASE_URL, k, s) if k and s else None