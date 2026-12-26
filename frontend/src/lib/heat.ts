import type { Heatmap } from '../api'
import { RISK_COLOR, RISK_LEVELS, type HeatView } from './risk'
import type { LngLat } from './track'

const CANVAS_SIZE = 640
const PALETTE_STEPS = 256
const MAX_HEAT = 5
const MILES_PER_DEGREE = 69

/** Web Mercator, scaled so the world is 1 unit wide. */
const mercatorX = (lng: number) => (lng + 180) / 360
const mercatorY = (lat: number) =>
  0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)
const latitudeAt = (y: number) =>
  (Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360) / Math.PI - 90

type Stop = [heat: number, rgb: [number, number, number], alpha: number]

function rgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16)
  return [value >> 16, (value >> 8) & 255, value & 255]
}

/**
 * Each risk band shows its legend colour at its midpoint and blends into the next.
 * Calm weather fades out so the basemap stays readable.
 */
const STOPS: Stop[] = [
  [0, [226, 238, 233], 0.35],
  [0.5, [150, 199, 184], 0.55],
  [0.95, rgb(RISK_COLOR.low), 0.68],
  ...RISK_LEVELS.slice(1).map((level, i): Stop => [i + 1.5, rgb(RISK_COLOR[level]), 0.78]),
]

/** Colours as 0xAABBGGRR, the byte order canvas pixels use on little-endian machines. */
function buildPalette(): Uint32Array {
  const palette = new Uint32Array(PALETTE_STEPS)
  for (let i = 0; i < PALETTE_STEPS; i++) {
    const heat = (i / (PALETTE_STEPS - 1)) * MAX_HEAT
    const next = STOPS.findIndex(([at]) => at >= heat)
    const [to, from] =
      next === -1 ? [STOPS.at(-1)!, STOPS.at(-1)!] : [STOPS[next], STOPS[Math.max(0, next - 1)]]
    const span = to[0] - from[0]
    const share = span ? (heat - from[0]) / span : 0
    const mix = (a: number, b: number) => Math.round(a + (b - a) * share)
    const [r, g, b] = [0, 1, 2].map((c) => mix(from[1][c], to[1][c]))
    const alpha = Math.round((from[2] + (to[2] - from[2]) * share) * 255)
    palette[i] = ((alpha << 24) | (b << 16) | (g << 8) | r) >>> 0
  }
  return palette
}

/** Heat at every grid node for a moment between two forecast hours. */
export function nodeHeat(heatmap: Heatmap, view: HeatView, hour: number, out: Float32Array) {
  const layers =
    view === 'risk'
      ? [heatmap.layers.wind, heatmap.layers.rain, heatmap.layers.snow]
      : [heatmap.layers[view]]
  const before = Math.min(Math.floor(hour), layers[0].length - 1)
  const after = Math.min(before + 1, layers[0].length - 1)
  const share = hour - before
  out.fill(0)
  for (const layer of layers) {
    const [a, b] = [layer[before], layer[after]]
    for (let i = 0; i < out.length; i++) {
      const heat = (a[i] + (b[i] - a[i]) * share) / heatmap.scale
      if (heat > out[i]) out[i] = heat
    }
  }
}

/**
 * Paints the corridor onto a canvas that the map stretches into place.
 *
 * Everything that depends only on geography (which grid nodes affect a pixel, how much,
 * and how close the pixel is to a route) is worked out once here. Moving the slider then
 * costs four multiplications per pixel, so it can run on every animation frame.
 */
export class HeatPainter {
  readonly canvas = document.createElement('canvas')
  readonly corners: [LngLat, LngLat, LngLat, LngLat]

  private readonly heatmap: Heatmap
  private readonly context: CanvasRenderingContext2D
  private readonly image: ImageData
  private readonly pixels: Uint32Array
  private readonly heat: Float32Array
  private readonly palette = buildPalette()

  private readonly targets: Uint32Array
  private readonly opacity: Uint8Array
  private readonly nodes: Uint16Array
  private readonly weights: Float32Array

  constructor(heatmap: Heatmap, paths: LngLat[][]) {
    this.heatmap = heatmap
    this.heat = new Float32Array(heatmap.nodes.length)

    const rows = Math.max(...heatmap.nodes.map(([row]) => row))
    const columns = Math.max(...heatmap.nodes.map(([, column]) => column))
    const north = heatmap.south + rows * heatmap.lat_step
    const east = heatmap.west + columns * heatmap.lon_step
    const [left, right] = [mercatorX(heatmap.west), mercatorX(east)]
    const [top, bottom] = [mercatorY(north), mercatorY(heatmap.south)]

    const scale = CANVAS_SIZE / Math.max(right - left, bottom - top)
    const width = Math.max(1, Math.round((right - left) * scale))
    const height = Math.max(1, Math.round((bottom - top) * scale))
    this.canvas.width = width
    this.canvas.height = height
    this.context = this.canvas.getContext('2d', { willReadFrequently: true })!
    this.corners = [
      [heatmap.west, north],
      [east, north],
      [east, heatmap.south],
      [heatmap.west, heatmap.south],
    ]

    const project = ([lng, lat]: LngLat): [number, number] => [
      (mercatorX(lng) - left) * scale,
      (mercatorY(lat) - top) * scale,
    ]
    const middle = Math.cos((((north + heatmap.south) / 2) * Math.PI) / 180)
    const pixelsPerMile = scale / (360 * MILES_PER_DEGREE * middle)
    const mask = this.corridorMask(
      paths.map((path) => path.map(project)),
      heatmap.radius_miles * pixelsPerMile,
    )

    const nodeAt = new Map(heatmap.nodes.map(([row, column], i) => [row * 4096 + column, i]))
    const targets: number[] = []
    const opacity: number[] = []
    const nodes: number[] = []
    const weights: number[] = []
    for (let y = 0; y < height; y++) {
      const row = (latitudeAt(top + (y + 0.5) / scale) - heatmap.south) / heatmap.lat_step
      const r = Math.floor(row)
      for (let x = 0; x < width; x++) {
        const alpha = mask[(y * width + x) * 4 + 3]
        if (!alpha) continue
        const column = ((x + 0.5) / width) * columns
        const c = Math.floor(column)
        const [fy, fx] = [row - r, column - c]
        const corners = [
          [nodeAt.get(r * 4096 + c), (1 - fy) * (1 - fx)],
          [nodeAt.get(r * 4096 + c + 1), (1 - fy) * fx],
          [nodeAt.get((r + 1) * 4096 + c), fy * (1 - fx)],
          [nodeAt.get((r + 1) * 4096 + c + 1), fy * fx],
        ] as const
        const total = corners.reduce((sum, [node, w]) => sum + (node === undefined ? 0 : w), 0)
        if (total < 0.01) continue
        targets.push(y * width + x)
        opacity.push(alpha)
        for (const [node, weight] of corners) {
          nodes.push(node ?? 0)
          weights.push(node === undefined ? 0 : weight / total)
        }
      }
    }
    this.targets = Uint32Array.from(targets)
    this.opacity = Uint8Array.from(opacity)
    this.nodes = Uint16Array.from(nodes)
    this.weights = Float32Array.from(weights)
    this.image = this.context.createImageData(width, height)
    this.pixels = new Uint32Array(this.image.data.buffer)
  }

  paint(view: HeatView, hour: number) {
    const { heat, nodes, weights, palette, pixels, targets, opacity } = this
    nodeHeat(this.heatmap, view, hour, heat)
    const toStep = (PALETTE_STEPS - 1) / MAX_HEAT
    for (let i = 0, n = 0; i < targets.length; i++, n += 4) {
      const value =
        heat[nodes[n]] * weights[n] +
        heat[nodes[n + 1]] * weights[n + 1] +
        heat[nodes[n + 2]] * weights[n + 2] +
        heat[nodes[n + 3]] * weights[n + 3]
      const color = palette[Math.min(PALETTE_STEPS - 1, (value * toStep) | 0)]
      const alpha = ((color >>> 24) * opacity[i]) >> 8
      pixels[targets[i]] = ((color & 0xffffff) | (alpha << 24)) >>> 0
    }
    this.context.putImageData(this.image, 0, 0)
  }

  /** Alpha values that are solid near a route and fade out at the corridor's edge. */
  private corridorMask(paths: [number, number][][], radius: number): Uint8ClampedArray {
    const { context, canvas } = this
    context.lineJoin = context.lineCap = 'round'
    context.strokeStyle = 'rgba(0, 0, 0, 0.22)'
    const outline = new Path2D()
    for (const path of paths) {
      let [lastX, lastY] = path[0]
      outline.moveTo(lastX, lastY)
      for (const [x, y] of path) {
        if (Math.hypot(x - lastX, y - lastY) < 2) continue
        outline.lineTo(x, y)
        ;[lastX, lastY] = [x, y]
      }
      outline.lineTo(...path.at(-1)!)
    }
    const layers = 14
    for (let i = 0; i < layers; i++) {
      context.lineWidth = 2 * radius * (1 - (0.5 * i) / layers)
      context.stroke(outline)
    }
    const mask = context.getImageData(0, 0, canvas.width, canvas.height).data
    context.clearRect(0, 0, canvas.width, canvas.height)
    return mask
  }
}
