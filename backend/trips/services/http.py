import logging
import threading
import time
from collections import deque

import requests

from trips.errors import ServiceUnavailable

logger = logging.getLogger(__name__)

USER_AGENT = "truck-weather-routing/1.0"
ATTEMPTS = 2
RETRY_DELAY = 1.0


class Throttle:
    """Keeps a minimum gap between requests, shared by all threads."""

    def __init__(self, seconds: float):
        self._gap = seconds
        self._next = 0.0
        self._lock = threading.Lock()

    def wait(self) -> None:
        with self._lock:
            now = time.monotonic()
            start = max(now, self._next)
            self._next = start + self._gap
        time.sleep(start - now)


class Allowance:
    """Spreads usage so that no 60-second window goes over a limit."""

    WINDOW = 60

    def __init__(self, per_minute: int):
        self._limit = per_minute
        self._used: deque[tuple[float, int]] = deque()
        self._lock = threading.Lock()

    def spend(self, amount: int) -> None:
        """Wait until `amount` fits in the window, then record it."""
        with self._lock:
            while True:
                now = time.monotonic()
                while self._used and self._used[0][0] <= now - self.WINDOW:
                    self._used.popleft()
                if not self._used or sum(n for _, n in self._used) + amount <= self._limit:
                    self._used.append((now, amount))
                    return
                time.sleep(self._used[0][0] + self.WINDOW - now)


def request_json(service: str, method: str, url: str, *, accept=(200,), timeout=15, **kwargs):
    """Call a service and return (status, body). Raises ServiceUnavailable on failure.

    Free public servers stall now and then, so a request that times out or gets a
    server error is tried once more.
    """
    for attempt in range(ATTEMPTS):
        if attempt:
            time.sleep(RETRY_DELAY)
        try:
            response = requests.request(
                method, url, timeout=timeout, headers={"User-Agent": USER_AGENT}, **kwargs
            )
            body = response.json()
        except (requests.RequestException, ValueError) as error:
            logger.warning("%s request failed: %s", service, error)
            continue
        if response.status_code in accept:
            return response.status_code, body
        logger.warning("%s returned %s: %s", service, response.status_code, body)
        if response.status_code == 429:
            raise ServiceUnavailable(f"The {service} service is busy. Wait a minute and try again.")
        if response.status_code < 500:
            break
    raise ServiceUnavailable(f"The {service} service is not responding. Try again in a minute.")
