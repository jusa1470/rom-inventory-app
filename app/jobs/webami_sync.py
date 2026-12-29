import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
import time

from app import config, db
from app.db.discogs_links import link_discogs
from app.jobs.tracker import final_status, is_cancelled, update
from app.webami import WebamiClient
from app.webami.webami_client import find_match

logger = logging.getLogger(__name__)


def run_webami_sync(job_id: str, base_url: str, username: str, password: str,
                    discogs=None) -> dict:
    try:
        return _sync(job_id, base_url, username, password, discogs)
    except Exception as exc:
        db.log_sync("webami_sync", "error", str(exc))
        raise


def _resolve(client: WebamiClient, job_id: str, since: str | None = None) -> int:
    pending = db.get_unresolved_items(since)
    update(job_id, total=len(pending), progress=0, unit="order items", message=f"Resolving {len(pending)} order items…")
    errors = done = 0

    def _try(fn):
        try:
            return fn()
        except Exception:
            logger.warning("WebAMI lookup failed", exc_info=True)
            return None

    def _page(href):
        p = _try(lambda: client.fetch_product(href)) if href else None
        return p if p and p.get("title") else None

    def fetch(i):
        if i["upc"]:
            href = f"/{i['upc']}"
            page = _page(href)
            if page:
                return page, href
        page = _page(i["href"])
        if page:
            return page, i["href"]
        searches = []
        if i["upc"]:
            searches.append(lambda: client.search_upc(i["upc"]))
        searches.append(lambda: client.search_site(i["title"], i["artist"], i["format"]))
        for search in searches:
            res = _try(search)
            upc = res and find_match(res, i["title"], i["artist"], i["format"])
            if upc:
                href = f"/{upc}"
                page = _page(href)
                if page:
                    return page, href
        return None, None

    start = time.monotonic()
    with ThreadPoolExecutor(config.WEBAMI_WORKERS_MAX) as pool:
        futs = {pool.submit(fetch, i): i for i in pending}
        for fut in as_completed(futs):
            if is_cancelled(job_id):
                for f in futs:
                    f.cancel()
                break
            i = futs[fut]
            extra = [("upc", i["upc"]), ("sku", i["sku"])]
            try:
                page, href = fut.result()
                if page:
                    ids = extra if href != i["href"] else [
                        (k, v) for k, v in extra if k == "upc" or v == page.get("sku")]
                    db.save_webami_product({**page, "href": href}, ids)
                else:  # page gone: build from the order line
                    db.save_webami_product({
                        "title": i["title"], "artist": i["artist"],
                        "product_type": i["format"], "upc": i["upc"],
                        "sku": i["sku"], "price": i["price"], "href": i["href"],
                    }, extra, update=False)
            except Exception:
                errors += 1
                logger.exception("Error resolving WebAMI product %s", i["upc"])
            done += 1
            update(job_id, progress=done, workers=client.limiter.limit,
                   message=f"Resolved {done} of {len(pending)} order items…")
    return errors


def _sync(job_id, base_url, username, password, discogs=None) -> dict:
    client = WebamiClient(base_url, username, password, discogs)
    update(job_id, message="Listing WebAMI orders…")
    new = client.list_new_orders(db.get_known_order_guids(), db.get_incomplete_order_guids())
    update(job_id, total=len(new), unit="orders", message=f"Fetching {len(new)} new orders…")
    synced = errors = 0

    with ThreadPoolExecutor(config.WEBAMI_WORKERS_MAX) as pool:
        futs = {pool.submit(client.get_order_items, o["guid"]): o for o in new}
        for fut in as_completed(futs):
            if is_cancelled(job_id):
                for f in futs:
                    f.cancel()
                break
            order = futs[fut]
            try:
                db.save_order(order, fut.result())
                synced += 1
            except Exception:
                errors += 1
                logger.exception("Error saving WebAMI order %s", order["guid"])
            update(job_id, progress=synced + errors, workers=client.limiter.limit,
                   message=f"Synced {synced + errors} of {len(new)} orders…")

    if not is_cancelled(job_id):
        errors += _resolve(client, job_id)
        update(job_id, message="Linking Discogs…")
        link_discogs(discogs, lambda: is_cancelled(job_id))
    status = final_status(job_id, errors)
    db.log_sync("webami_sync", status, f"synced:{synced} errors:{errors}")
    update(job_id, progress=synced + errors,
           message=f"{status.capitalize()} - {synced} orders synced, {errors} errors")
    return {"status": status, "synced": synced, "errors": errors}


def run_webami_resolve(job_id: str, base_url: str, username: str, password: str,
                       rebuild: bool = False, since: str | None = None,
                       discogs=None) -> dict:
    try:
        client = WebamiClient(base_url, username, password, discogs)
        if rebuild:
            update(job_id, message="Clearing WebAMI products…")
            db.reset_webami_products()
        errors = _resolve(client, job_id, None if rebuild else since)
        link_discogs(discogs, lambda: is_cancelled(job_id))
    except Exception as exc:
        db.log_sync("webami_resolve", "error", str(exc))
        raise
    status = final_status(job_id, errors)
    db.log_sync("webami_resolve", status, f"errors:{errors}")
    update(job_id, message=f"{status.capitalize()} - {errors} errors")
    return {"status": status, "synced": db.get_webami_stats()["products"], "errors": errors}


def run_webami_refresh(job_id: str, base_url: str, username: str, password: str,
                       before: str | None = None, discogs=None) -> dict:
    try:
        client = WebamiClient(base_url, username, password, discogs)
        targets = db.get_refresh_targets(before)
        total = len(targets)
        update(job_id, total=total, progress=0, unit="products",
               message=f"Refreshing {total} products…")
        st = {"done": 0, "found": 0, "merged": 0, "missing": 0, "errors": 0}

        def page(href):
            try:
                p = client.fetch_product(href)
                return p if p.get("title") else None
            except Exception:
                logger.warning("WebAMI refresh fetch failed: %s", href, exc_info=True)
                return None

        def direct(t):
            for href in dict.fromkeys(h for h in (f"/{t['upc']}" if t["upc"] else None, t["href"]) if h):
                p = page(href)
                if p:
                    return p, href
            return None, None

        def search(t):
            art = t["artist"] or ""
            for fn in (lambda: client.search_upc(t["upc"]) if t["upc"] else [],
                       lambda: client.search_site(t["title"], art, t["format"])):
                try:
                    res = fn()
                except Exception:
                    continue
                u = find_match(res, t["title"], art, t["format"])
                if u and (p := page(f"/{u}")):
                    return p, f"/{u}"
            return None, None

        def run(fn, items, last):
            missed = []
            with ThreadPoolExecutor(config.WEBAMI_WORKERS_MAX) as pool:
                futs = {pool.submit(fn, t): t for t in items}
                for fut in as_completed(futs):
                    if is_cancelled(job_id):
                        for f in futs:
                            f.cancel()
                        return None
                    t = futs[fut]
                    try:
                        p, href = fut.result()
                        if p:
                            st["merged"] += db.refresh_webami_product(t["id"], {**p, "href": href})
                            st["found"] += 1
                            st["done"] += 1
                        elif last:
                            st["missing"] += 1
                            st["done"] += 1
                        else:
                            missed.append(t)
                    except Exception:
                        st["errors"] += 1
                        st["done"] += 1
                        logger.exception("Error refreshing WebAMI product %s", t["id"])
                    update(job_id, progress=st["done"], workers=client.limiter.limit,
                           message=f"Refreshed {st['done']} of {total}…")
            return missed

        missed = run(direct, targets, False)
        if missed and not is_cancelled(job_id):
            update(job_id, message=f"Searching for {len(missed)} not found…")
            run(search, missed, True)
    except Exception as exc:
        db.log_sync("webami_refresh", "error", str(exc))
        raise
    status = final_status(job_id, st["errors"])
    db.log_sync("webami_refresh", status,
                f"synced:{st['found']} merged:{st['merged']} notfound:{st['missing']} errors:{st['errors']}")
    update(job_id, message=f"{status.capitalize()} - {st['found']} updated, "
                           f"{st['merged']} merged, {st['missing']} not found")
    return {"status": status, "synced": st["found"], "errors": st["errors"]}