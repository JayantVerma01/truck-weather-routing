import type { FeatureCollection } from 'geojson'
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
  type CanvasSource,
  type ExpressionSpecification,
  type GeoJSONSource,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TripPlan } from '../api'
import { formatDayTime, formatDuration, formatMiles, zoneName } from '../lib/format'
import { HeatPainter } from '../lib/heat'
import { RISK_COLOR, RISK_LABEL, RISK_LEVELS, type HeatView } from '../lib/risk'
import { decodePolyline, labelSpots, type Track } from '../lib/track'

setWorkerUrl(workerUrl)

const STYLE_URL = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
const LOWER_48: [number, number, number, number] = [-122, 26, -70, 48]
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

const LINE_LAYERS = ['other-casing', 'other-line', 'chosen-casing', 'chosen-line']
const DOT_LAYERS = ['other-dots', 'chosen-dots']

const riskColor = [
  'match',
  ['get', 'level'],
  ...RISK_LEVELS.flatMap((level) => [level, RISK_COLOR[level]]),
  '#888888',
] as unknown as ExpressionSpecification

type Props = {
  plan: TripPlan | null
  tracks: Track[]
  routeId: string
  checkpoint: number | null
  hour: number
  view: HeatView
  onSelectRoute: (id: string) => void
  onSelectCheckpoint: (index: number | null) => void
}

export function RouteMap(props: Props) {
  const { plan, tracks, routeId, checkpoint, hour, view } = props
  const container = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  const trucks = useRef<Marker[]>([])
  const [map, setMap] = useState<MapLibreMap | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    const created = new MapLibreMap({
      container: container.current!,
      style: STYLE_URL,
      bounds: LOWER_48,
      fitBoundsOptions: { padding: 24 },
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    })
    created.touchZoomRotate.disableRotation()
    created.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    created.addControl(new ScaleControl({ unit: 'imperial' }), 'top-left')

    let loaded = false
    // 'load' would wait for every map tile. Routes can be drawn as soon as the style is in.
    created.once('style.load', () => {
      loaded = true
      addRouteLayers(created)
      setFailed(false)
      setMap(created)
    })
    created.on('error', ({ error }) => {
      console.error('Map error:', error)
      if (!loaded) setFailed(true)
    })

    const pick = (layers: string[], x: number, y: number, reach: number) =>
      created.queryRenderedFeatures(
        [
          [x - reach, y - reach],
          [x + reach, y + reach],
        ],
        { layers },
      )[0]
    created.on('click', ({ point }) => {
      if (!loaded) return
      const { onSelectRoute, onSelectCheckpoint } = latest.current
      const dot = pick(['chosen-dots'], point.x, point.y, 6) ?? pick(['other-dots'], point.x, point.y, 5)
      if (dot) {
        onSelectRoute(dot.properties.route)
        onSelectCheckpoint(dot.properties.index)
        return
      }
      const line = pick(LINE_LAYERS, point.x, point.y, 6)
      if (line) onSelectRoute(line.properties.route)
      onSelectCheckpoint(null)
    })
    created.on('mousemove', ({ point }) => {
      if (!loaded) return
      const over = pick([...DOT_LAYERS, ...LINE_LAYERS], point.x, point.y, 5)
      created.getCanvas().style.cursor = over ? 'pointer' : ''
    })
    return () => {
      setMap(null)
      created.remove()
    }
  }, [])

  const painter = useMemo(
    () => plan && new HeatPainter(plan.heatmap, tracks.map((track) => track.path)),
    [plan, tracks],
  )

  // A new trip: replace the routes, checkpoints and heatmap, then frame them.
  useEffect(() => {
    if (!map || !plan || !painter) return
    const routes = map.getSource<GeoJSONSource>('routes')
    const checkpoints = map.getSource<GeoJSONSource>('checkpoints')
    routes?.setData(routeFeatures(plan))
    checkpoints?.setData(checkpointFeatures(plan))

    map.addSource('heat', {
      type: 'canvas',
      canvas: painter.canvas,
      coordinates: painter.corners,
      animate: false,
    })
    // Under the roads, so highways and place names stay readable.
    const firstRoad = map.getStyle().layers.find((layer) => /^(tunnel|road)_/.test(layer.id))
    map.addLayer(
      { id: 'heat', type: 'raster', source: 'heat', paint: { 'raster-fade-duration': 0 } },
      firstRoad?.id ?? 'other-casing',
    )

    const spots = labelSpots(tracks)
    const labels = plan.routes.map((route, index) => {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = 'route-label'
      element.dataset.route = route.id
      element.append(Object.assign(document.createElement('b'), { textContent: route.id }))
      element.append(` ${formatDuration(route.seconds)}`)
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        latest.current.onSelectRoute(route.id)
      })
      const { at, below } = spots[index]
      return new Marker({ element, anchor: below ? 'top' : 'bottom', offset: [0, below ? 8 : -8] })
        .setLngLat(at)
        .addTo(map)
    })
    const ends = [tracks[0].path[0], tracks[0].path.at(-1)!].map((point, index) => {
      const element = document.createElement('div')
      element.className = index ? 'end-marker finish' : 'end-marker'
      return new Marker({ element }).setLngLat(point).addTo(map)
    })
    trucks.current = plan.routes.map((route) => {
      const element = document.createElement('div')
      element.className = 'truck'
      element.dataset.route = route.id
      return new Marker({ element }).setLngLat(tracks[0].path[0]).addTo(map)
    })

    const bounds = new LngLatBounds()
    for (const track of tracks) for (const point of track.path) bounds.extend(point)
    map.fitBounds(bounds, { padding: { top: 60, right: 56, bottom: 40, left: 40 }, duration: 700 })

    return () => {
      for (const marker of [...labels, ...ends, ...trucks.current]) marker.remove()
      trucks.current = []
      // The map may already be gone when the page is closing.
      if (!map.style) return
      map.removeLayer('heat')
      map.removeSource('heat')
      routes?.setData(EMPTY)
      checkpoints?.setData(EMPTY)
    }
  }, [map, plan, painter, tracks])

  useEffect(() => {
    if (!map || !plan) return
    for (const [prefix, operator] of [['chosen', '=='], ['other', '!=']] as const) {
      for (const layer of [...LINE_LAYERS, ...DOT_LAYERS]) {
        if (layer.startsWith(prefix)) map.setFilter(layer, [operator, ['get', 'route'], routeId])
      }
    }
    for (const element of container.current!.querySelectorAll<HTMLElement>('[data-route]')) {
      element.classList.toggle('chosen', element.dataset.route === routeId)
    }
  }, [map, plan, routeId])

  // Runs on every step of the slider. It must stay cheap: no React state, no worker round trip.
  useEffect(() => {
    if (!map || !painter) return
    painter.paint(view, hour)
    const source = map.getSource<CanvasSource>('heat')
    source?.play()
    source?.pause()
    trucks.current.forEach((marker, index) => {
      marker.setLngLat(tracks[index].pointAt(tracks[index].at(hour).mile))
    })
  }, [map, painter, tracks, view, hour])

  useEffect(() => {
    const route = plan?.routes.find((option) => option.id === routeId)
    const stop = checkpoint === null ? null : route?.checkpoints[checkpoint]
    if (!map || !stop) return

    const popup = new Popup({ closeButton: true, offset: 10, maxWidth: '260px', focusAfterOpen: false })
      .setLngLat([stop.lon, stop.lat])
      .setDOMContent(popupContent(stop))
      .addTo(map)
    const deselect = () => latest.current.onSelectCheckpoint(null)
    popup.on('close', deselect)
    if (!map.getBounds().contains([stop.lon, stop.lat])) map.panTo([stop.lon, stop.lat])
    return () => {
      popup.off('close', deselect)
      popup.remove()
    }
  }, [map, plan, routeId, checkpoint])

  return (
    <div className="map">
      <div ref={container} className="map-canvas" />
      {failed && !map && <p className="map-note">The background map could not be loaded.</p>}
    </div>
  )
}

function addRouteLayers(map: MapLibreMap) {
  map.addSource('routes', { type: 'geojson', data: EMPTY })
  map.addSource('checkpoints', { type: 'geojson', data: EMPTY })
  // Place names are the block of symbol layers at the top of the basemap.
  const base = map.getStyle().layers
  const firstLabel = base[base.findLastIndex((layer) => layer.type !== 'symbol') + 1]?.id
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const

  const line = (id: string, color: string | ExpressionSpecification, width: number) =>
    map.addLayer(
      {
        id,
        type: 'line',
        source: 'routes',
        layout,
        paint: { 'line-color': color, 'line-width': width },
      },
      firstLabel,
    )
  line('other-casing', '#ffffff', 5.5)
  line('other-line', riskColor, 2.5)
  line('chosen-casing', '#0b2a32', 8.5)
  line('chosen-line', riskColor, 5)

  const dots = (id: string, radius: number, stroke: string) =>
    map.addLayer({
      id,
      type: 'circle',
      source: 'checkpoints',
      paint: {
        'circle-color': riskColor,
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          ...[3, radius * 0.35, 5, radius * 0.6, 8, radius],
        ] as unknown as ExpressionSpecification,
        'circle-stroke-color': stroke,
        'circle-stroke-width': 1.5,
      },
    })
  dots('other-dots', 4, '#ffffff')
  dots('chosen-dots', 6, '#0b2a32')
}

function routeFeatures(plan: TripPlan): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: plan.routes.flatMap((route) =>
      route.sections.map((section) => ({
        type: 'Feature' as const,
        properties: { route: route.id, level: section.level },
        geometry: { type: 'LineString' as const, coordinates: decodePolyline(section.path) },
      })),
    ),
  }
}

function checkpointFeatures(plan: TripPlan): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: plan.routes.flatMap((route) =>
      route.checkpoints.map((checkpoint, index) => ({
        type: 'Feature' as const,
        properties: { route: route.id, index, level: checkpoint.level },
        geometry: { type: 'Point' as const, coordinates: [checkpoint.lon, checkpoint.lat] },
      })),
    ),
  }
}

function popupContent(stop: TripPlan['routes'][number]['checkpoints'][number]): HTMLElement {
  const root = document.createElement('div')
  const add = (tag: string, text: string, className = '') => {
    const element = Object.assign(document.createElement(tag), { textContent: text, className })
    root.append(element)
    return element
  }
  const eta = new Date(stop.eta)
  add('h4', `Mile ${formatMiles(stop.mile)}${stop.road ? `, ${stop.road}` : ''}`)
  add('p', `${formatDayTime(eta, stop.timezone)} ${zoneName(eta, stop.timezone)}`)
  const risk = add('p', `${RISK_LABEL[stop.level]} risk`, 'popup-risk')
  risk.style.setProperty('--risk', RISK_COLOR[stop.level])
  add('p', `Wind ${Math.round(stop.wind_mph)} mph, gusts ${Math.round(stop.gust_mph)}`)
  add('p', `Rain ${stop.rain_in.toFixed(2)} in/hr, snow ${stop.snow_in.toFixed(1)} in/hr`)
  if (stop.raised_by_load) add('p', 'Wind rating raised because of the load weight.')
  return root
}
