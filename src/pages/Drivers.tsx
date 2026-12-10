import { Link, useParams } from 'react-router-dom'
import { getDriverStandings, getSeasonDrivers } from '../api/f1'
import type { Constructor, Driver } from '../api/types'
import { DriverAvatar, Empty, ErrorBox, Flag, Loader, PageHeader } from '../components/ui'
import { useAsync } from '../hooks/useAsync'
import { teamColor } from '../lib/teams'
import { useCurrentSeason } from '../season'
import { countN, nationalityPl } from '../lib/pl'

interface Row {
  driver: Driver
  team?: Constructor
  points?: string
  position?: string
}

async function load(season: string): Promise<Row[]> {
  const standings = await getDriverStandings(season).catch(() => null)
  if (standings?.DriverStandings?.length) {
    return standings.DriverStandings.map((d) => ({
      driver: d.Driver,
      team: d.Constructors.at(-1),
      points: d.points,
      position: d.positionText,
    }))
  }
  return (await getSeasonDrivers(season)).map((driver) => ({ driver }))
}

export default function Drivers() {
  const { season = '' } = useParams()
  const { data, error, loading } = useAsync(() => load(season), [season])
  const isCurrent = season === useCurrentSeason()
  if (loading) return <Loader />
  if (error || !data) return <ErrorBox error={error} />

  // Grupujemy po zespołach, żeby siatka wyglądała jak skład stawki.
  return (
    <>
      <PageHeader kicker={`Sezon ${season}`} title="Kierowcy" banner="kierowcy">
        {data.length > 0 && (
          <p className="muted">{countN(data.length, 'kierowca', 'kierowców', 'kierowców')} · kliknij, aby zobaczyć profil i statystyki kariery</p>
        )}
      </PageHeader>
      {!data.length && <Empty>Skład stawki pojawi się po pierwszym wyścigu sezonu.</Empty>}
      <div className="driver-grid">
        {data.map(({ driver, team, points, position }) => (
          <Link
            key={driver.driverId}
            to={`/kierowca/${driver.driverId}`}
            className="driver-card"
            style={{ ['--team' as string]: teamColor(team?.constructorId) }}
          >
            <div className="driver-card-num">{isCurrent ? driver.permanentNumber ?? '' : ''}</div>
            <DriverAvatar driver={driver} team={team} size={64} number={isCurrent ? driver.permanentNumber : undefined} />
            <div className="driver-card-body">
              <span className="muted small">{driver.givenName}</span>
              <h3>{driver.familyName}</h3>
              <div className="small">
                <Flag nationality={driver.nationality} /> {team?.name ?? nationalityPl(driver.nationality)}
              </div>
            </div>
            {points != null && (
              <div className="driver-card-pts">
                <b>{points}</b>
                <span>pkt · P{position}</span>
              </div>
            )}
          </Link>
        ))}
      </div>
    </>
  )
}
