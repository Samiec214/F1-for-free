import { raceNamePl } from '../lib/pl'
import { useParams, useSearchParams } from 'react-router-dom'
import { getConstructorStandings, getDriverStandings, getSeasonResults } from '../api/f1'
import PointsChart from '../components/PointsChart'
import { DriverAvatar, DriverLink, Empty, ErrorBox, Flag, Loader, PageHeader, LogoCredits, PosBadge, Tabs, TeamBadge, TeamTag } from '../components/ui'
import { useAsync } from '../hooks/useAsync'
import { useCurrentSeason } from '../season'
import { pointsProgression } from '../lib/progression'
import { teamColor } from '../lib/teams'
import { CountUp } from '../components/Motion'

type Tab = 'kierowcy' | 'konstruktorzy'

export default function Standings() {
  const { season = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'kierowcy'
  // Obecne numery startowe pokazujemy tylko dla bieżącego sezonu.
  const isCurrent = season === useCurrentSeason()

  const drivers = useAsync(() => getDriverStandings(season), [season])
  const constructors = useAsync(() => getConstructorStandings(season), [season])
  const results = useAsync(() => getSeasonResults(season), [season])

  const list = drivers.data?.DriverStandings ?? []
  const leaderPts = Number(list[0]?.points ?? 0)
  const cList = constructors.data ?? []
  const cLeader = Number(cList[0]?.points ?? 0)

  const progression =
    results.data &&
    pointsProgression(results.data.races, results.data.sprints, tab === 'kierowcy' ? 'driver' : 'constructor', teamColor)

  return (
    <>
      <PageHeader kicker={`Sezon ${season}`} title="Klasyfikacje" banner="klasyfikacje">
        {drivers.data && <p className="muted">Po rundzie {drivers.data.round}</p>}
        {!!drivers.data?.provisional?.length && (
          <p className="notice small">
            Uwzględnia wstępne wyniki: {drivers.data.provisional.map(raceNamePl).join(', ')}. Oficjalne punkty pojawią się w
            ciągu kilku godzin.
          </p>
        )}
      </PageHeader>
      <Tabs<Tab>
        value={tab}
        onChange={(t) => setParams(t === 'kierowcy' ? {} : { tab: t })}
        tabs={[
          { id: 'kierowcy', label: 'Kierowcy' },
          { id: 'konstruktorzy', label: 'Konstruktorzy', disabled: Number(season) < 1958 },
        ]}
      />

      <section className="card">
        <div className="card-head">
          <h2>Punkty runda po rundzie</h2>
          <span className="muted small">Top 10 · najedź na nazwę, aby wyróżnić</span>
        </div>
        {results.loading ? (
          <Loader label="Liczę punkty z każdej rundy…" />
        ) : results.error ? (
          <ErrorBox error={results.error} />
        ) : progression && progression.rows.length ? (
          <PointsChart rows={progression.rows} series={progression.series} />
        ) : (
          <Empty>Wykres pojawi się po pierwszym wyścigu sezonu.</Empty>
        )}
      </section>

      <section className="card flush">
        {tab === 'kierowcy' ? (
          drivers.loading ? (
            <Loader />
          ) : drivers.error ? (
            <ErrorBox error={drivers.error} />
          ) : !list.length ? (
            <Empty>Klasyfikacja pojawi się po pierwszym wyścigu sezonu.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="results">
                <thead>
                  <tr>
                    <th>Poz.</th>
                    <th>Kierowca</th>
                    <th className="hide-sm">Zespół</th>
                    <th className="num">Wygrane</th>
                    <th className="num hide-sm">Strata</th>
                    <th className="num">Pkt</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => (
                    <tr key={d.Driver.driverId} style={{ ['--team' as string]: teamColor(d.Constructors.at(-1)?.constructorId) }}>
                      <td>
                        <PosBadge pos={d.positionText} />
                      </td>
                      <td className="driver-cell">
                        <DriverAvatar driver={d.Driver} team={d.Constructors.at(-1)} size={34} number={isCurrent ? d.Driver.permanentNumber : undefined} />
                        <Flag nationality={d.Driver.nationality} />
                        <DriverLink driver={d.Driver} />
                      </td>
                      <td className="hide-sm">
                        {d.Constructors.map((c) => (
                          <TeamTag key={c.constructorId} team={c} />
                        ))}
                      </td>
                      <td className="num">{d.wins}</td>
                      <td className="num hide-sm muted">{leaderPts - Number(d.points) > 0 ? `−${leaderPts - Number(d.points)}` : '–'}</td>
                      <td className="num">
                        <b><CountUp value={d.points} /></b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : constructors.loading ? (
          <Loader />
        ) : constructors.error ? (
          <ErrorBox error={constructors.error} />
        ) : !cList.length ? (
          <Empty>Klasyfikacja konstruktorów pojawi się po pierwszym wyścigu sezonu.</Empty>
        ) : (
          <>
          <div className="table-wrap">
            <table className="results">
              <thead>
                <tr>
                  <th>Poz.</th>
                  <th>Zespół</th>
                  <th className="num">Wygrane</th>
                  <th className="num hide-sm">Strata</th>
                  <th className="num">Pkt</th>
                </tr>
              </thead>
              <tbody>
                {cList.map((c) => (
                  <tr key={c.Constructor.constructorId} style={{ ['--team' as string]: teamColor(c.Constructor.constructorId) }}>
                    <td>
                      <PosBadge pos={c.positionText} />
                    </td>
                    <td>
                      <span className="team-cell">
                        <TeamBadge team={c.Constructor} />
                        <TeamTag team={c.Constructor} />
                        <Flag nationality={c.Constructor.nationality} />
                      </span>
                    </td>
                    <td className="num">{c.wins}</td>
                    <td className="num hide-sm muted">{cLeader - Number(c.points) > 0 ? `−${cLeader - Number(c.points)}` : '–'}</td>
                    <td className="num">
                      <b><CountUp value={c.points} /></b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LogoCredits ids={cList.map((c) => c.Constructor.constructorId)} />
          </>
        )}
      </section>
    </>
  )
}
