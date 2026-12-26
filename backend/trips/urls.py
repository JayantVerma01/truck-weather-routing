from django.urls import path

from . import views

urlpatterns = [
    path("health/", views.health),
    path("timezone/", views.find_timezone),
    path("trips/points/", views.list_forecast_points),
    path("trips/", views.create_trip),
]
