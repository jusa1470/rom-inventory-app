import sqlite3

MIGRATIONS: list[str] = [
    """
    CREATE TABLE IF NOT EXISTS app_config (
        id                       INTEGER PRIMARY KEY CHECK (id = 1),
        shopify_api_version      TEXT,
        shopify_location_id      TEXT,
        shopify_upc_ns           TEXT    DEFAULT 'custom',
        shopify_upc_key          TEXT    DEFAULT 'upc',
        shopify_genres_ns        TEXT    DEFAULT 'custom',
        shopify_genres_key       TEXT    DEFAULT 'genres',
        shopify_type_ns          TEXT    DEFAULT 'custom',
        shopify_type_key         TEXT    DEFAULT 'type',
        shopify_description_ns   TEXT    DEFAULT 'custom',
        shopify_description_key  TEXT    DEFAULT 'description',
        shopify_release_date_ns  TEXT    DEFAULT 'custom',
        shopify_release_date_key TEXT    DEFAULT 'release_date',
        shopify_tracklist_ns     TEXT    DEFAULT 'custom',
        shopify_tracklist_key    TEXT    DEFAULT 'tracklist',
        shopify_variant_tags_ns  TEXT    DEFAULT 'custom',
        shopify_variant_tags_key TEXT    DEFAULT 'variant_tags',
        last_shopify_sync        TEXT,
        dry_run                  INTEGER DEFAULT 0,
        page_size                INTEGER DEFAULT 50,
        created_at               TEXT    DEFAULT (datetime('now')),
        updated_at               TEXT    DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shopify_products (
        product_id    TEXT PRIMARY KEY,
        title         TEXT,
        vendor        TEXT,
        status        TEXT,
        product_type  TEXT,
        tags          TEXT,
        handle        TEXT,
        category_id   TEXT,
        category_name TEXT,
        genres        TEXT,
        type          TEXT,
        upc           TEXT,
        release_date  TEXT,
        tracklist     TEXT,
        created_at    TEXT DEFAULT (datetime('now')),
        updated_at    TEXT DEFAULT (datetime('now')),
        last_synced   TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shopify_variants (
        variant_id          TEXT PRIMARY KEY,
        product_id          TEXT NOT NULL REFERENCES shopify_products(product_id) ON DELETE CASCADE,
        title               TEXT,
        barcode             TEXT,
        upc                 TEXT,
        description         TEXT,
        release_date        TEXT,
        tracklist           TEXT,
        variant_tags        TEXT,
        price               TEXT,
        cost                TEXT,
        media_id            TEXT,
        taxable             INTEGER DEFAULT 1,
        inventory_item_id   TEXT,
        inventory_quantity  INTEGER DEFAULT 0,
        weight              REAL,
        weight_unit         TEXT
    );

    CREATE TABLE IF NOT EXISTS shopify_images (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id  TEXT NOT NULL REFERENCES shopify_products(product_id) ON DELETE CASCADE,
        media_id    TEXT NOT NULL,
        url         TEXT,
        position    INTEGER DEFAULT 0,
        UNIQUE(product_id, media_id)
    );

    CREATE TABLE IF NOT EXISTS sync_log (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        action     TEXT NOT NULL,
        status     TEXT NOT NULL,
        details    TEXT,
        seconds    REAL,
        created_at TEXT DEFAULT (datetime('now'))
    );
    
    CREATE TABLE IF NOT EXISTS webami_orders (
        guid         TEXT PRIMARY KEY,
        number       TEXT NOT NULL,
        name         TEXT,
        submitted_at TEXT,
        sku_count    INTEGER DEFAULT 0,
        last_synced  TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS webami_order_items (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        order_guid TEXT NOT NULL REFERENCES webami_orders(guid) ON DELETE CASCADE,
        position   INTEGER NOT NULL,
        sku        TEXT,
        href       TEXT,
        format     TEXT,
        product_id INTEGER REFERENCES webami_products(id) ON DELETE SET NULL,
        upc        TEXT,
        title      TEXT,
        artist     TEXT,
        quantity   INTEGER DEFAULT 0,
        price      REAL,
        UNIQUE(order_guid, position)
    );
    CREATE TABLE IF NOT EXISTS webami_products (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        fingerprint  TEXT,
        title        TEXT,
        artist       TEXT,
        vendor       TEXT,
        features     TEXT,
        product_type TEXT,
        sku          TEXT,
        upc          TEXT,
        release_date TEXT,
        tracklist    TEXT,
        genres       TEXT,
        weight       REAL,
        weight_unit  TEXT,
        image_url    TEXT,
        price        REAL,
        your_price   REAL,
        wmsid        TEXT,
        href         TEXT,
        description  TEXT,
        stale        INTEGER DEFAULT 0,
        created_at   TEXT DEFAULT (datetime('now')),
        last_synced  TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS webami_product_ids (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES webami_products(id) ON DELETE CASCADE,
        kind       TEXT NOT NULL,
        value      TEXT NOT NULL,
        first_seen TEXT DEFAULT (datetime('now')),
        last_seen  TEXT DEFAULT (datetime('now')),
        UNIQUE(kind, value)
    );
    CREATE TABLE IF NOT EXISTS discogs_products (
        master_id    INTEGER PRIMARY KEY,
        title        TEXT,
        artist       TEXT,
        anv          TEXT,
        genres       TEXT,
        resource_url TEXT
    );
    CREATE TABLE IF NOT EXISTS discogs_releases (
        release_id      INTEGER PRIMARY KEY, 
        master_id       INTEGER, 
        tracklist       TEXT, 
        genres          TEXT
    );
    CREATE TABLE IF NOT EXISTS upc_discogs (
        upc             TEXT PRIMARY KEY, 
        release_id      INTEGER
    );
    CREATE TABLE variant_discogs (
        variant_id      TEXT PRIMARY KEY, 
        release_id      INTEGER
    );
    CREATE TABLE IF NOT EXISTS discogs_misses (
        title_norm TEXT NOT NULL,
        artist_norm TEXT NOT NULL,
        checked_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (title_norm, artist_norm)
    );
    CREATE TABLE IF NOT EXISTS discogs_dump (
        master_id   INTEGER NOT NULL,
        title_norm  TEXT NOT NULL,
        artist_norm TEXT NOT NULL,
        genres      TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS upc_ignored (
        product_id TEXT PRIMARY KEY,
        created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS price_checks (
        variant_id    TEXT PRIMARY KEY,
        upc           TEXT,
        wm_upc        TEXT,
        wm_title      TEXT,
        new_cost      REAL,
        status        TEXT NOT NULL,
        suggest_upc   TEXT,
        suggest_title TEXT,
        checked_at    TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS price_queue (
        variant_id TEXT PRIMARY KEY,
        new_price  REAL NOT NULL,
        base_price TEXT,
        base_cost  TEXT
    );
    CREATE TABLE IF NOT EXISTS artist_aliases (
        alias_norm TEXT PRIMARY KEY,
        alias      TEXT NOT NULL,
        canonical  TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mismatch_ignored (
        vendor_key TEXT NOT NULL,
        artist_key TEXT NOT NULL,
        PRIMARY KEY (vendor_key, artist_key)
    );
    CREATE TABLE IF NOT EXISTS receipts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_guid TEXT NOT NULL, 
        upc TEXT NOT NULL, 
        qty INTEGER NOT NULL,
        variant_id TEXT, 
        created_at TEXT DEFAULT (datetime('now')),
        reversed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS receipt_queue (
        order_guid TEXT NOT NULL,
        upc        TEXT NOT NULL,
        qty        INTEGER NOT NULL,
        action     TEXT,
        variant_id TEXT,
        product_id TEXT,
        PRIMARY KEY (order_guid, upc)
    );
    CREATE TABLE IF NOT EXISTS missing_queue (
        kind TEXT NOT NULL, id TEXT NOT NULL, field TEXT NOT NULL, value TEXT,
        PRIMARY KEY (kind, id, field),
        base TEXT
    );
    CREATE TABLE IF NOT EXISTS missing_review (
        kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (kind, id)
    );
    CREATE TABLE IF NOT EXISTS conflict_flags (
        kind TEXT NOT NULL, 
        ref TEXT NOT NULL, 
        product_id TEXT, 
        detail TEXT,
        dismissed INTEGER DEFAULT 0, 
        created_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (kind, ref)
    );

    CREATE INDEX IF NOT EXISTS idx_products_title           ON shopify_products(title);
    CREATE INDEX IF NOT EXISTS idx_products_upc             ON shopify_products(upc);
    CREATE INDEX IF NOT EXISTS idx_variants_product         ON shopify_variants(product_id);
    CREATE INDEX IF NOT EXISTS idx_variants_upc             ON shopify_variants(upc);
    CREATE INDEX IF NOT EXISTS idx_images_product           ON shopify_images(product_id);
    CREATE INDEX IF NOT EXISTS idx_webami_items_order       ON webami_order_items(order_guid);
    CREATE INDEX IF NOT EXISTS idx_webami_items_upc         ON webami_order_items(upc);
    CREATE INDEX IF NOT EXISTS idx_webami_products_fp       ON webami_products(fingerprint);
    CREATE INDEX IF NOT EXISTS idx_webami_products_upc      ON webami_products(upc);
    CREATE INDEX IF NOT EXISTS idx_webami_ids_product       ON webami_product_ids(product_id);
    CREATE INDEX IF NOT EXISTS idx_webami_items_prod        ON webami_order_items(product_id);
    CREATE INDEX IF NOT EXISTS idx_webami_items_sku         ON webami_order_items(sku);
    CREATE INDEX IF NOT EXISTS idx_webami_items_pid_null    ON webami_order_items(product_id) WHERE product_id IS NULL;
    CREATE INDEX IF NOT EXISTS idx_price_checks_status      ON price_checks(status);
    CREATE INDEX IF NOT EXISTS idx_receipts_order           ON receipts(order_guid, upc);
    CREATE INDEX IF NOT EXISTS idx_products_vendor          ON shopify_products(LOWER(TRIM(COALESCE(vendor,''))));
    CREATE INDEX IF NOT EXISTS idx_receipts_active          ON receipts(order_guid, upc) WHERE reversed_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_items_order_upc          ON webami_order_items(order_guid, upc);
    CREATE INDEX IF NOT EXISTS idx_missing_queue_kind       ON missing_queue(kind, id);

    CREATE VIEW IF NOT EXISTS shopify_upcs AS
        SELECT upc, product_id, NULL AS variant_id, 'product' AS source
          FROM shopify_products WHERE upc IS NOT NULL AND upc != ''
        UNION ALL
        SELECT upc, product_id, variant_id, 'variant'
          FROM shopify_variants WHERE upc IS NOT NULL AND upc != '';
    CREATE VIEW IF NOT EXISTS product_links AS
        SELECT k.upc, v.product_id AS shopify_product_id, v.variant_id,
               i.product_id AS webami_id, r.release_id, r.master_id
        FROM (SELECT upc FROM shopify_variants UNION
              SELECT value FROM webami_product_ids WHERE kind='upc' UNION
              SELECT upc FROM upc_discogs) k
        LEFT JOIN shopify_variants v ON v.upc=k.upc
        LEFT JOIN webami_product_ids i ON i.kind='upc' AND i.value=k.upc
        LEFT JOIN upc_discogs u ON u.upc=k.upc
        LEFT JOIN discogs_releases r ON r.release_id=u.release_id
        WHERE COALESCE(k.upc,'')!='';
    """,
]


def init_db(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA journal_mode=WAL")
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    for n, sql in enumerate(MIGRATIONS, start=1):
        if n <= version:
            continue
        try:
            conn.executescript(f"BEGIN;\n{sql}\nPRAGMA user_version={n};\nCOMMIT;")
        except Exception:
            if conn.in_transaction:
                conn.rollback()
            raise
    conn.execute("INSERT INTO app_config (id) VALUES (1) ON CONFLICT(id) DO NOTHING")
    conn.commit()