from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework import serializers

from .geo import miles_between
from .planner import TripRequest
from .services.places import SERVICE_AREA, timezone_at

WEST, SOUTH, EAST, NORTH = SERVICE_AREA
MAX_LOAD_LB = 80_000
MAX_DAYS_AHEAD = 12


class PointSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=SOUTH, max_value=NORTH)
    lon = serializers.FloatField(min_value=WEST, max_value=EAST)


class TripSerializer(serializers.Serializer):
    origin = PointSerializer()
    destination = PointSerializer()
    departure = serializers.CharField(help_text="Local time at the origin: YYYY-MM-DDTHH:MM")
    load_lb = serializers.FloatField(min_value=1, max_value=MAX_LOAD_LB)
    interval_miles = serializers.ChoiceField(choices=[10, 25, 50], default=25)

    def validate_departure(self, value: str) -> datetime:
        try:
            departure = datetime.fromisoformat(value)
        except ValueError:
            raise serializers.ValidationError("Enter a valid date and time.") from None
        if departure.tzinfo is not None:
            raise serializers.ValidationError("Send local time at the origin, without an offset.")
        return departure

    def validate(self, data: dict) -> dict:
        origin = data["origin"]["lat"], data["origin"]["lon"]
        destination = data["destination"]["lat"], data["destination"]["lon"]
        if miles_between(origin, destination) < 1:
            raise serializers.ValidationError(
                {"destination": "Origin and destination are the same place."}
            )

        departure = data["departure"].replace(tzinfo=ZoneInfo(timezone_at(*origin)))
        now = timezone.now()
        if departure < now - timedelta(hours=1):
            raise serializers.ValidationError({"departure": "Departure time has already passed."})
        if departure > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(
                {"departure": f"Forecasts cover departures up to {MAX_DAYS_AHEAD} days from now."}
            )
        return {**data, "origin": origin, "destination": destination, "departure": departure}

    def to_request(self) -> TripRequest:
        return TripRequest(**self.validated_data)
