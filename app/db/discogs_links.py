from app.db.artists import canon
from app.db.connection import get_conn, transaction
from app.rules import media_sql, used_sql


def link_discogs(client, stop=lambda: False):
    if not client:
        return
    todo = get_conn().execute(
        "SELECT DISTINCT upc FROM product_links "
        "WHERE upc NOT IN (SELECT upc FROM upc_discogs)").fetchall()
    for (upc,) in todo:
        if stop():
            return
        try:
            d = client.release(upc)
        except Exception as e:
            print(upc, e)
            continue
        with transaction() as c:
            if d:
                c.execute("INSERT OR REPLACE INTO discogs_releases VALUES (?,?,?,?)",
                          (d["release_id"], d["master_id"], d["tracklist"], d["genres"]))
            c.execute("INSERT OR REPLACE INTO upc_discogs VALUES (?,?)", (upc, d.get("release_id")))
    link_variants(client, stop)


def prefer_discogs(w, upc=None):
    r = get_conn().execute(
        "SELECT r.tracklist, r.genres FROM upc_discogs u "
        "JOIN discogs_releases r ON r.release_id=u.release_id WHERE u.upc=?",
        (upc or w.get("upc"),)).fetchone()
    if r:
        if r["tracklist"]:
            w["tracklist"] = r["tracklist"]
        if r["genres"]:
            w["discogs_genres"] = r["genres"]
    return w


def link_variants(client, stop):
    todo = get_conn().execute(
        "SELECT v.variant_id, v.title AS vtitle, p.title, p.vendor, "
        "COALESCE(NULLIF(p.type,''), p.product_type) AS type "
        "FROM shopify_variants v JOIN shopify_products p ON p.product_id=v.product_id "
        "LEFT JOIN upc_discogs u ON u.upc=v.upc "
        f"WHERE u.release_id IS NULL AND {media_sql('p.')} AND NOT {used_sql('p.')} "
        "AND v.variant_id NOT IN (SELECT variant_id FROM variant_discogs)").fetchall()
    for v in todo:
        if stop():
            return
        try:
            rid = client.match_release(v["title"], canon(v["vendor"]), v["type"], v["vtitle"])
            d = client.details(rid) if rid else None
        except Exception as e:
            print(v["title"], e)
            continue
        with transaction() as c:
            if d:
                c.execute("INSERT OR REPLACE INTO discogs_releases VALUES (?,?,?,?)",
                          (rid, d["master_id"], d["tracklist"], d["genres"]))
            c.execute("INSERT OR REPLACE INTO variant_discogs VALUES (?,?)", (v["variant_id"], rid))


def variant_release(product_id, variant_id=None):
    r = get_conn().execute(
        "SELECT r.tracklist, r.genres FROM shopify_variants v "
        "JOIN variant_discogs x ON x.variant_id=v.variant_id "
        "JOIN discogs_releases r ON r.release_id=x.release_id "
        "WHERE v.product_id=? AND v.variant_id=COALESCE(?, v.variant_id) LIMIT 1",
        (product_id, variant_id)).fetchone()
    return dict(r) if r else {}