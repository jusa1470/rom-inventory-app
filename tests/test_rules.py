from app.rules import is_used, check_new


def test_is_used():
    assert is_used("Album - U", "")
    assert is_used("Album", "Used,Vinyl")
    assert not is_used("Album", "New,Vinyl")


def test_check_new_media_missing():
    p = {"title": "A", "vendor": "B", "product_type": "Vinyl", "category": "c",
         "type": "Vinyl", "tags": ["New", "Vinyl"]}
    assert set(check_new(p, [{}])) == {"title", "price", "cost", "weight", "release_date", "tracklist", "upc"}


def test_check_new_used_needs_price_only():
    p = {"title": "A - U", "vendor": "B", "product_type": "Vinyl", "category": "c",
         "type": "Vinyl", "tags": ["Used", "Vinyl"]}
    assert check_new(p, [{"price": "5"}]) == []