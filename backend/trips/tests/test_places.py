from unittest.mock import patch

import responses
from django.conf import settings
from django.core.cache import cache
from django.test import SimpleTestCase


def feature(lon, lat, **properties):
    return {
        "geometry": {"coordinates": [lon, lat]},
        "properties": {"countrycode": "US", "state": "Texas", **properties},
    }


class PlaceSearchTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def search(self, query):
        return self.client.get("/api/places/", {"q": query}).json()

    @responses.activate
    def test_labels_order_and_filtering(self):
        responses.get(
            settings.PHOTON_URL,
            json={
                "features": [
                    feature(-95.6, 30.2, osm_key="highway", name="Amarillo Drive", city="Magnolia"),
                    feature(-101.8, 35.2, osm_key="place", name="Amarillo", type="city"),
                    feature(-101.8, 35.2, osm_key="boundary", name="Amarillo", type="city"),
                    feature(-99.1, 19.4, osm_key="place", name="Amarillo", countrycode="MX"),
                    feature(-101.9, 35.1, housenumber="12", street="Main St", city="Amarillo"),
                ]
            },
        )
        places = self.search("amarillo")
        self.assertEqual(
            [place["label"] for place in places],
            ["Amarillo, TX", "Amarillo Drive, Magnolia, TX", "12 Main St, Amarillo, TX"],
        )
        self.assertEqual(places[0]["timezone"], "America/Chicago")

    @responses.activate
    def test_short_queries_do_not_reach_the_service(self):
        self.assertEqual(self.search(" a "), [])
        self.assertEqual(len(responses.calls), 0)

    @responses.activate
    @patch("trips.services.http.RETRY_DELAY", 0)
    def test_service_failure(self):
        responses.get(settings.PHOTON_URL, status=500, json={})
        response = self.client.get("/api/places/", {"q": "denver"})
        self.assertEqual(response.status_code, 503)
        self.assertIn("place search", response.json()["detail"])
