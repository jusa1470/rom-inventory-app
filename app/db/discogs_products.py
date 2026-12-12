from time import monotonic

from app.db.artists import canon
from app.db.connection import transaction
from app.discogs.discogs_client import DiscogsRateLimit
from app.webami.webami_helper import norm, simplify

import logging

logger = logging.getLogger(__name__)
_blocked_until = 0.0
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

def discogs_wait() -> int:
    return max(0, int(_blocked_until - monotonic()) + 1) if _blocked_until > monotonic() else 0

def _recent_miss(title, artist) -> bool:
    with transaction() as conn:
        return conn.execute(
            "SELECT 1 FROM discogs_misses WHERE title_norm=? AND artist_norm=? "
            "AND checked_at > datetime('now','-30 days')",
            (norm(title), norm(artist))).fetchone() is not None


def _mark_miss(title, artist) -> None:
    with transaction() as conn:
        conn.execute(
            "INSERT INTO discogs_misses (title_norm, artist_norm) VALUES (?,?) "
            "ON CONFLICT(title_norm, artist_norm) DO UPDATE SET checked_at=datetime('now')",
            (norm(title), norm(artist)))

def _dump_genres(title, artist):
    with transaction() as conn:
        r = conn.execute(
            "SELECT genres FROM discogs_dump WHERE title_norm=? AND artist_norm=? "
            "ORDER BY length(genres) DESC LIMIT 1",
            (norm(title), norm(artist))).fetchone()
    return r[0] if r else None

def dump_ready() -> bool:
    with transaction() as conn:
        return conn.execute("SELECT 1 FROM discogs_dump LIMIT 1").fetchone() is not None

def genres_for(w: dict, client=None) -> str:
    title = simplify(w.get("title"))
    artist = canon(w.get("artist") or w.get("vendor"))
    g = get_discogs_genres(title, artist) or _dump_genres(title, artist)
    global _blocked_until
    if not g and client and title and artist and not _recent_miss(title, artist) and not discogs_wait():
        try:
            p = client.find_master(title, artist)
            if not p:
                _mark_miss(title, artist)
            else:
                save_discogs_product(p)
                g = p["genres"]
        except DiscogsRateLimit as e:
            _blocked_until = monotonic() + e.retry_after
        except Exception:
            logger.warning("Discogs lookup failed: %s / %s", title, artist, exc_info=True)
    wg = w.get("genres") or ""
    g = g or wg
    if "xmas vocal" in wg.lower() and "xmas vocal" not in g.lower():
        g = f"{g},Xmas Vocal" if g else "Xmas Vocal"
    return g