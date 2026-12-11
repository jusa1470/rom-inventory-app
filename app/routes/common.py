from app import config
from app.discogs.discogs_client import DiscogsClient
from app.shopify.shopify_client import ShopifyClient
from app.webami.webami_client import WebamiClient


def shopify(creds: dict) -> ShopifyClient:
    return ShopifyClient(creds["shopify_store"], creds["shopify_token"])


def webami(creds: dict) -> WebamiClient:
    return WebamiClient(config.WEBAMI_BASE_URL,
                        creds.get("webami_username"), creds.get("webami_password"))


def discogs(creds: dict) -> DiscogsClient:
    return DiscogsClient(config.DISCOGS_BASE_URL,
        creds["discogs_consumer_key"], creds["discogs_consumer_secret"])