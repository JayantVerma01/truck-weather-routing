import type { HeatLayer } from '../api'

export const RISK_LEVELS = ['low', 'moderate', 'high', 'severe', 'no_travel'] as const
export type RiskLevel = (typeof RISK_LEVELS)[number]

export const RISK_LABEL: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  severe: 'Severe',
  no_travel: 'No Travel',
}

export const RISK_COLOR: Record<RiskLevel, string> = {
  low: '#4f9d8a',
  moderate: '#efc23b',
  high: '#dc5f1a',
  severe: '#b3202c',
  no_travel: '#43184a',
}

export type HeatView = 'risk' | HeatLayer

const RANGES: Record<HeatView, Record<RiskLevel, string>> = {
  risk: { low: '', moderate: '', high: '', severe: '', no_travel: '' },
  wind: {
    low: 'under 25',
    moderate: '25–34',
    high: '35–44',
    severe: '45–54',
    no_travel: '55+ mph',
  },
  rain: {
    low: 'under 0.10',
    moderate: '0.10–0.25',
    high: '0.25–0.50',
    severe: '0.50–1.00',
    no_travel: 'over 1.00 in/hr',
  },
  snow: {
    low: 'under 0.5',
    moderate: '0.5–1.0',
    high: '1.0–2.0',
    severe: '2.0–3.0',
    no_travel: 'over 3.0 in/hr',
  },
}

/** What each colour means in the current view, including the wind rules for heavy loads. */
export function legendRanges(view: HeatView, loadLb: number): Record<RiskLevel, string> {
  if (view !== 'wind' || loadLb <= 30_000) return RANGES[view]
  if (loadLb <= 40_000) return { ...RANGES.wind, severe: 'n/a', no_travel: '45+ mph' }
  return { ...RANGES.wind, high: 'n/a', severe: '35–44', no_travel: '45+ mph' }
}
