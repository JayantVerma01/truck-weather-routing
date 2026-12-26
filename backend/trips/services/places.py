"""Place search through Photon (OpenStreetMap data)."""

from dataclasses import asdict, dataclass

from django.conf import settings
from django.core.cache import cache
from tzfpy import get_tz

from .http import request_json

# Lower 48 states: west, south, east, north.
SERVICE_AREA = (-125.0, 24.4, -66.9, 49.4)

STATE_CODES = {
    "Alabama": "AL", "Arizona": "AZ", "Arkansas": "AR", "California": "CA", "Colorado": "CO",
    "Connecticut": "CT", "Delaware": "DE", "District of Columbia": "DC", "Florida": "FL",
    "Georgia": "GA", "Idaho": "ID", "Illinois": "IL", "Indiana": "IN", "Iowa": "IA",
    "Kansas": "KS", "Kentucky": "KY", "Louisiana": "LA", "Maine": "ME", "Maryland": "MD",
    "Massachusetts": "MA", "Michigan": "MI", "Minnesota": "MN", "Mississippi": "MS",
    "Missouri": "MO", "Montana": "MT", "Nebraska": "NE", "Nevada": "NV", "New Hampshire": "NH",
    "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC",
    "North Dakota": "ND", "Ohio": "OH", "Oklahoma": "OK", "Oregon": "OR", "Pennsylvania": "PA",
    "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", "Tennessee": "TN",
    "Texas": "TX", "Utah": "UT", "Vermont": "VT", "Virginia": "VA", "Washington": "WA",
    "West Virginia": "WV", "Wisconsin": "WI", "Wyoming": "WY",
}  # fmt: skip

DAY = 24 * 60 * 60


@dataclass(frozen=True)
class Place:
    label: str
    lat: float
    lon: float
    timezone: str


def timezone_at(lat: float, lon: float) -> str:
    return get_tz(lon, lat) or "UTC"


def search(query: str, limit: int = 6) -> list[dict]:
    key = f"places:{query.casefold()}".replace(" ", "_")
    results = cache.get(key)
    if results is None:
        _, body = request_json(
            "place search",
            "GET",
            settings.PHOTON_URL,
            timeout=8,
            params={
                "q": query,
                "limit": 15,
                "lang": "en",
                "bbox": ",".join(map(str, SERVICE_AREA)),
            },
        )
        results = _unique_places(body.get("features", []))[:limit]
        cache.set(key, results, DAY)
    return results


def _unique_places(features: list[dict]) -> list[dict]:
    # Cities and towns come before streets and businesses that share their name.
    features = sorted(features, key=lambda f: f["properties"].get("osm_key") != "place")
    places: dict[str, dict] = {}
    for feature in features:
        properties = feature["properties"]
        if properties.get("countrycode") != "US":
            continue
        label = _label(properties)
        if label and label not in places:
            lon, lat = feature["geometry"]["coordinates"]
            places[label] = asdict(Place(label, lat, lon, timezone_at(lat, lon)))
    return list(places.values())


def _label(properties: dict) -> str:
    state = properties.get("state", "")
    state = STATE_CODES.get(state, state)
    street = " ".join(filter(None, (properties.get("housenumber"), properties.get("street"))))
    name = properties.get("name") or street
    parts = [name]
    if properties.get("name") and properties.get("housenumber"):
        parts.append(street)
    if properties.get("type") == "county":
        return ", ".join(filter(None, (name, state)))
    city = properties.get("city")
    if city and city != name:
        parts.append(city)
    if state != name:
        parts.append(state)
    return ", ".join(filter(None, parts))
