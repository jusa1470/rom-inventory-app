from app.db.connection import transaction


_COLS = ["master_id", "title", "artist", "anv", "genres", "resource_url"]

def save_discogs_product(product):
    """Save a discogs product to the database."""
    with transaction() as conn:
        conn.execute(
            f"INSERT INTO discogs_products ({', '.join(_COLS)}) "
            f"VALUES ({', '.join(['?'] * len(_COLS))}) "
            "ON CONFLICT(master_id) DO UPDATE SET "
            f"{', '.join([f'{col}=excluded.{col}' for col in _COLS[1:]])}",
            tuple(product[col] for col in _COLS),
        )
        
def get_discogs_product(title, artist):
    """Retrieve a discogs product from the database by title and artist."""
    with transaction() as conn:
        row = conn.execute(
            "SELECT * FROM discogs_products WHERE title=? AND (artist=? OR anv=?)",
            (title, artist, artist),
        ).fetchone()
        return dict(zip(_COLS, row)) if row else None
    
def get_discogs_genres(title, artist):
    """Retrieve the genres of a discogs product from the database by title and artist."""
    with transaction() as conn:
        row = conn.execute(
            "SELECT genres FROM discogs_products WHERE title=? AND (artist=? OR anv=?)",
            (title, artist, artist),
        ).fetchone()
        return row["genres"] if row and row["genres"] else None