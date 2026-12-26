from rest_framework.decorators import api_view
from rest_framework.response import Response

from .geo import timezone_at
from .planner import TripRequest, forecast_needed, plan_trip
from .serializers import PointSerializer, TripSerializer
from .weather import parse_forecasts


@api_view(["GET"])
def health(request):
    return Response({"status": "ok"})


@api_view(["GET"])
def find_timezone(request):
    serializer = PointSerializer(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    return Response({"timezone": timezone_at(**serializer.validated_data)})


@api_view(["POST"])
def list_forecast_points(request):
    """First half of a search: finds the routes and says what weather is needed."""
    return Response(forecast_needed(_read_trip(request)))


@api_view(["POST"])
def create_trip(request):
    """Second half: the same trip again, with that weather."""
    trip = _read_trip(request)
    return Response(plan_trip(trip, parse_forecasts(request.data.get("forecasts"))))


def _read_trip(request) -> TripRequest:
    serializer = TripSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    return serializer.to_request()
