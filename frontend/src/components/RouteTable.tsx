import type { TruckRoute } from '../api'
import { formatDuration, formatMiles } from '../lib/format'
import { RISK_COLOR, RISK_LABEL } from '../lib/risk'

type Props = {
  routes: TruckRoute[]
  recommendedId: string | null
  selectedId: string
  onSelect: (id: string) => void
}

export function RouteTable({ routes, recommendedId, selectedId, onSelect }: Props) {
  const showNoTravel = routes.some((route) => !route.passable)
  const columns = showNoTravel ? 6 : 5

  return (
    <table className="routes">
      <caption className="visually-hidden">Route comparison</caption>
      <thead>
        <tr>
          <th scope="col">Drive time</th>
          <th scope="col">Miles</th>
          {showNoTravel && <th scope="col">No Travel mi</th>}
          <th scope="col">Severe mi</th>
          <th scope="col">High mi</th>
          <th scope="col">Avg risk</th>
        </tr>
      </thead>
      {routes.map((route) => (
        <tbody
          key={route.id}
          className={route.id === selectedId ? 'selected' : undefined}
          onClick={() => onSelect(route.id)}
        >
          <tr className="route-name">
            <th scope="rowgroup" colSpan={columns}>
              <button type="button" aria-pressed={route.id === selectedId}>
                <span className="letter">{route.id}</span>
                {route.name}
              </button>
              {route.id === recommendedId && <span className="pick">Recommended</span>}
            </th>
          </tr>
          <tr>
            <td>{formatDuration(route.seconds)}</td>
            <td>{formatMiles(route.miles)}</td>
            {showNoTravel && <Miles value={route.miles_by_level.no_travel} />}
            <Miles value={route.miles_by_level.severe} />
            <Miles value={route.miles_by_level.high} />
            <td>{route.average_risk.toFixed(2)}</td>
          </tr>
          <tr className="strip-row">
            <td colSpan={columns}>
              <RiskStrip route={route} />
            </td>
          </tr>
        </tbody>
      ))}
    </table>
  )
}

function Miles({ value }: { value: number }) {
  return <td className={value ? 'bad' : 'none'}>{formatMiles(value)}</td>
}

/** The whole route from start to finish, coloured by risk. */
function RiskStrip({ route }: { route: TruckRoute }) {
  const summary = route.sections
    .map((s) => `${RISK_LABEL[s.level]} from mile ${s.start_mile} to ${s.end_mile}`)
    .join(', ')
  return (
    <div className="strip" role="img" aria-label={summary}>
      {route.sections.map((section) => (
        <span
          key={section.start_mile}
          title={`${RISK_LABEL[section.level]}, mile ${formatMiles(section.start_mile)} to ${formatMiles(section.end_mile)}`}
          style={{
            flexGrow: section.end_mile - section.start_mile,
            background: RISK_COLOR[section.level],
          }}
        />
      ))}
    </div>
  )
}
