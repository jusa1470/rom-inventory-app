from app import config
from app.discogs.discogs_client import DiscogsClient
from app.routes.sync_api import sync_after_push
from app.shopify.shopify_client import ShopifyClient
from app.webami.webami_client import WebamiClient


_wm: dict = {}


def shopify(creds: dict) -> ShopifyClient:
    return ShopifyClient(creds["shopify_store"], creds["shopify_token"])


def webami(creds: dict) -> WebamiClient:
    key = (creds.get("webami_username"), creds.get("webami_password"))
    if key not in _wm:
        _wm[key] = WebamiClient(config.WEBAMI_BASE_URL, *key, discogs(creds))
    return _wm[key]


def discogs(creds: dict) -> DiscogsClient:
    return DiscogsClient(config.DISCOGS_BASE_URL,
        creds["discogs_consumer_key"], creds["discogs_consumer_secret"])


def dry_response(**extra) -> dict:
    return {"ok": True, "dry_run": True, "errors": [], **extra}


def push_result(creds, sync, count, errors, conflicts, changes, **extra) -> dict:
    if sync and count:
        sync_after_push(creds)
    return {"ok": not errors, "errors": errors, "conflicts": conflicts,
            "changes": changes, **extra}