from app.db.connection import get_conn, transaction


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