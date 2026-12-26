from rest_framework import status
from rest_framework.exceptions import APIException


class ServiceUnavailable(APIException):
    """A third-party service failed or is refusing requests."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "A data service is not responding. Try again in a minute."


class RoutesChanged(APIException):
    """The forecast was downloaded for routes that have since been worked out again."""

    status_code = status.HTTP_409_CONFLICT
    default_detail = "The routes changed while the forecast was loading. Try again."


class NoRouteFound(APIException):
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    default_detail = "No truck route was found between these places."
