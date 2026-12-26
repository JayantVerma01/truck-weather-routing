from rest_framework.decorators import api_view
from rest_framework.response import Response

from .planner import plan_trip
from .serializers import TripSerializer
from .services import places

MIN_QUERY_LENGTH = 2


@api_view(["GET"])
def health(request):
    return Response({"status": "ok"})


@api_view(["GET"])
def search_places(request):
    query = " ".join(request.query_params.get("q", "").split())[:120]
    if len(query) < MIN_QUERY_LENGTH:
        return Response([])
    return Response(places.search(query))


@api_view(["POST"])
def create_trip(request):
    serializer = TripSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(plan_trip(serializer.to_request()))
