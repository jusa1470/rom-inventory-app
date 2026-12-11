import requests


def _parse_discogs_product(data):
    """Parse the Discogs product data into a dictionary."""
    if not data:
        return None
    return {
        "master_id": data.get("id", ""),
        "title": data.get("title", ""),
        "artist": ", ".join([artist["name"] for artist in data.get("artists", [])]),
        "anv": data.get("anv", ""),
        "genres": ", ".join(data.get("genres", [])),
        "resource_url": data.get("resource_url", ""),
    }

class DiscogsClient:
    def __init__(self, base_url, consumer_key, consumer_secret):
        self.base_url = base_url
        self.session = requests.Session()
        self.session.headers.update(
            {
                "Authorization": f"Discogs key={consumer_key}, secret={consumer_secret}"
            }
        )

    def get_product_by_master_id(self, master_id):
        """Get a product from Discogs by master ID."""
        url = f"{self.base_url}/masters/{master_id}"
        response = self.session.get(url)
        response.raise_for_status()
        return _parse_discogs_product(response.json())

    def get_master_id_by_title_artist(self, title, artist):
        """Get the master ID from Discogs by title and artist."""
        url = f"{self.base_url}/database/search"
        params = {
            "type": "master",
            "title": title,
            "artist": artist,
        }
        response = self.session.get(url, params=params)
        response.raise_for_status()
        results = response.json().get("results", [])
        if results:
            return results[0].get("id")  # Return the ID of the first matching result
        return None