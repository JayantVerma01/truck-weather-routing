import { describe, expect, it } from 'vitest'
import type { Heatmap } from '../api'
import { nodeHeat } from './heat'
import { legendRanges } from './risk'

const heatmap = {
  nodes: [
    [0, 0],
    [0, 1],
  ],
  scale: 50,
  layers: {
    wind: [
      [50, 0],
      [100, 0],
    ],
    rain: [
      [0, 150],
      [0, 50],
    ],
    snow: [
      [0, 0],
      [0, 0],
    ],
  },
} as unknown as Heatmap

function heatAt(view: Parameters<typeof nodeHeat>[1], hour: number) {
  const out = new Float32Array(2)
  nodeHeat(heatmap, view, hour, out)
  return [...out]
}

describe('nodeHeat', () => {
  it('blends between forecast hours', () => {
    expect(heatAt('wind', 0.5)).toEqual([1.5, 0])
  })

  it('shows the worst condition for overall risk', () => {
    expect(heatAt('risk', 0)).toEqual([1, 3])
  })

  it('holds the last hour at the end of the slider', () => {
    expect(heatAt('wind', 1)).toEqual([2, 0])
  })
})

describe('legendRanges', () => {
  it('follows the wind rules for heavy loads', () => {
    expect(legendRanges('wind', 30_000)).toMatchObject({ high: '35–44', no_travel: '55+ mph' })
    expect(legendRanges('wind', 30_001)).toMatchObject({ high: '35–44', no_travel: '45+ mph' })
    expect(legendRanges('wind', 40_001)).toMatchObject({ severe: '35–44', no_travel: '45+ mph' })
  })

  it('leaves rain and snow alone', () => {
    expect(legendRanges('snow', 60_000).high).toBe('1.0–2.0')
  })
})
