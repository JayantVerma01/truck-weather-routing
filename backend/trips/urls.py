from django.urls import path

from . import views

urlpatterns = [
    path("health/", views.health),
    path("places/", views.search_places),
    path("trips/", views.create_trip),
]
