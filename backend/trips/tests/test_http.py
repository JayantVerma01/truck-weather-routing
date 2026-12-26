from unittest.mock import patch

import requests
import responses
from django.test import SimpleTestCase

from trips.errors import ServiceUnavailable
from trips.services.http import request_json

URL = "https://service.test/"


@patch("trips.services.http.RETRY_DELAY", 0)
class RequestJsonTests(SimpleTestCase):
    @responses.activate
    def test_recovers_from_one_stall(self):
        responses.get(URL, body=requests.ReadTimeout())
        responses.get(URL, json={"ok": True})
        self.assertEqual(request_json("weather", "GET", URL), (200, {"ok": True}))

    @responses.activate
    def test_gives_up_after_two_failures(self):
        responses.get(URL, json={}, status=502)
        with self.assertRaisesMessage(ServiceUnavailable, "weather service is not responding"):
            request_json("weather", "GET", URL)
        self.assertEqual(len(responses.calls), 2)

    @responses.activate
    def test_does_not_retry_a_refusal(self):
        for status in (400, 429):
            with self.subTest(status=status):
                responses.reset()
                responses.get(URL, json={}, status=status)
                with self.assertRaises(ServiceUnavailable):
                    request_json("weather", "GET", URL)
                self.assertEqual(len(responses.calls), 1)
