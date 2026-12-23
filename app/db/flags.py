from app.db.connection import get_conn, rows, transaction


def insert_flag(c, kind, ref, detail, product_id=None, replace=False):
    c.execute(f"INSERT OR {'REPLACE' if replace else 'IGNORE'} INTO conflict_flags "
              "(kind, ref, product_id, detail) VALUES (?,?,?,?)", (kind, ref, product_id, detail))


def flag(*a, **k):
    with transaction() as c:
        insert_flag(c, *a, **k)


def list_flags() -> list[dict]:
    return rows(get_conn().execute(
        "SELECT kind, ref, product_id, detail, created_at FROM conflict_flags "
        "WHERE dismissed=0 ORDER BY created_at DESC").fetchall())


def dismiss_flag(kind, ref):
    with transaction() as c:
        c.execute("UPDATE conflict_flags SET dismissed=1 WHERE kind=? AND ref=?", (kind, ref))


def queued(pid) -> bool:
    return get_conn().execute(
        "SELECT 1 FROM price_queue q JOIN shopify_variants v ON v.variant_id=q.variant_id WHERE v.product_id=:p "
        "UNION ALL SELECT 1 FROM missing_queue WHERE kind='products' AND id=:p "
        "UNION ALL SELECT 1 FROM missing_queue m JOIN shopify_variants v ON v.variant_id=m.id "
        "WHERE m.kind='variants' AND v.product_id=:p "
        "UNION ALL SELECT 1 FROM receipt_queue WHERE product_id=:p "
        "OR variant_id IN (SELECT variant_id FROM shopify_variants WHERE product_id=:p) "
        "OR upc IN (SELECT upc FROM shopify_variants WHERE product_id=:p AND COALESCE(upc,'')!='') LIMIT 1",
        {"p": pid}).fetchone() is not None