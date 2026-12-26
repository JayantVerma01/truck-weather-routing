# Truck weather routing

Compares three truck routes by the weather the truck will meet on each one, and recommends the
safest. React and MapLibre on the front, Django on the back.

- Live app: _add link_
- Walkthrough: _add link_

## Run it locally

You need Python 3.13 and Node 22 or newer. No API keys.

**API**, in PowerShell

```
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
$env:DJANGO_DEBUG = "true"
python manage.py runserver
```

or on macOS and Linux

```
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
export DJANGO_DEBUG=true
python manage.py runserver
```

**Web app**, in a second terminal

```
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

**Tests**

- `backend`: `python manage.py test` and `ruff check .`
- `frontend`: `npm test`, `npm run lint` and `npm run build`

## How a trip is planned

1. **Routes.** Valhalla returns up to three routes using its truck profile, with the load plus
   35,000 lb for the tractor and trailer as the gross weight. If fewer than three come back, or two
   share more than 80% of their length, the app detours through a highway beside the direct route.
2. **Checkpoints.** One every 10, 25 or 50 miles, plus the destination. Arrival times follow the
   speed of each road segment, not one average speed for the trip.
3. **Weather.** Open-Meteo's hourly forecast is read for each checkpoint at the truck's arrival
   time. Wind is interpolated between hours. Rain and snow use the hour that contains the arrival.
4. **Risk.** Each checkpoint gets the worst of its wind, rain and snow levels, after the load rules.
5. **Recommendation.** Each checkpoint stands for the road halfway to its neighbours, which gives
   miles at each level. Routes are ranked by those miles.

A search takes two calls. `POST /api/trips/points/` finds the routes and lists the places and hours
that need weather. The browser downloads that forecast, then `POST /api/trips/` sends it back to be
rated and ranked. Open-Meteo limits free use by address, and a hosted server shares its address with
other apps, so requests from the server were refused. Place search runs in the browser for the same
reason. Cities come from Open-Meteo. Photon is only asked for street addresses, because its free
server is meant for occasional use and is sometimes down.

The API refuses a forecast that is missing any point or hour. It never saves one, so a wrong forecast
can only affect the browser that sent it.

| Code | What it does |
|---|---|
| `backend/trips/risk.py` | Thresholds and load rules |
| `backend/trips/ranking.py` | Route totals, ranking and the reason shown |
| `backend/trips/planner.py` | Puts a trip together |
| `backend/trips/weather.py` | Reads the forecast at a given moment |
| `backend/trips/corridor.py` | Forecast grid for the heatmap |
| `backend/trips/services/routing.py` | Finds three different truck routes |
| `frontend/src/lib/forecast.ts` | Downloads forecasts within the free limit |
| `frontend/src/lib/places.ts` | Place search |
| `frontend/src/lib/heat.ts` | Heatmap painter |
| `frontend/src/components/` | Form, results, map and timeline |

## The heatmap

The server sends a grid of forecast points around the routes, with all 49 hours included, so moving
the slider never waits on the network. In the browser, the link between each pixel and its nearest
grid points is worked out once per trip. Each slider step then only blends numbers and uploads one
small texture.

Hour 0 is the departure time. The colours use the same rules as the checkpoints, load rules included.

## Decisions where the brief left room

- **Shared edges.** The ranges overlap (0.25 in/hr of rain is both Moderate and High), so an edge
  value takes the higher level. Rain of exactly 1.00 and snow of exactly 3.0 stay Severe, because
  No Travel is written as "greater than".
- **No Travel in the ranking.** Fewest No Travel miles comes first, ahead of the four listed
  preferences. If every route has some, the app says not to leave.
- **Small differences count.** The preferences are applied strictly in order, so a slower route wins
  if it has any less risk. The table rounds its numbers; the ranking does not.
- **Average risk** runs from 0 (Low) to 4 (No Travel), weighted by miles.
- **Wind** means sustained wind. Gusts are shown but do not change the level.
- **Departure** is local time at the origin. Arrival times use the time zone of each checkpoint.

## Limits

- Drive times have no fuel, rest or hours-of-service stops.
- Trips stay within the lower 48 states and leave within 12 days, which is as far as the forecast
  can cover a long trip.
- The public Valhalla server refuses trips over 1,500 km. Longer ones take their shape from OSRM and
  are routed through Valhalla in legs, so a first coast-to-coast search takes about 30 seconds.
- Open-Meteo allows 600 forecast points a minute. The browser waits when it gets close, so 10-mile
  checkpoints on a very long trip can take over a minute.
- The free services are meant for light, non-commercial use. The routing addresses are
  Django settings. The weather and place search addresses are in `frontend/src/lib/`.

## Deploying

**API on Render:** create a Blueprint from this repository (`render.yaml`). Set
`DJANGO_ALLOWED_HOSTS` to the API's host name and `CORS_ALLOWED_ORIGINS` to the web app's address.

**Web app on Vercel:** import the repository with `frontend` as the root directory, and set
`VITE_API_URL` to the API's address.

Data: OpenStreetMap contributors, Valhalla, OSRM, Photon, Open-Meteo. Basemap by CARTO.
