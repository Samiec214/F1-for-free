import { lazy, Suspense } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { OPENF1_FIRST_SEASON } from '../api/openf1'
import { getQualifying, getRaceResults, getSchedule, getSprint } from '../api/f1'
import type { QualifyingResult, Race, RaceResult } from '../api/types'
import { DriverAvatar, DriverLink, Empty, ErrorBox, Flag, Loader, PageHeader, PosBadge, Tabs, TeamTag } from '../components/ui'
import { useAsync } from '../hooks/useAsync'
import { fmtDate, fmtSession, raceDate, raceSessions, statusPl } from '../lib/format'
import { teamColor } from '../lib/teams'
import { raceNamePl } from '../lib/pl'

type Tab = 'wyscig' | 'kwalifikacje' | 'sprint' | 'strategia' | 'telemetria' | 'program'

// Wykresy z OpenF1 (recharts) ładujemy dopiero po wejściu w zakładkę.
const Strategy = lazy(() => import('./RaceInsights'))
const Telemetry = lazy(() => import('./RaceInsights').then((m) => ({ default: m.Telemetry })))

function ResultsTable({ results, sprint }: { results: RaceResult[]; sprint?: boolean }) {
  return (
    <div className="table-wrap">
      <table className="results">
        <thead>
          <tr>
            <th>Poz.</th>
            <th>Kierowca</th>
            <th className="hide-sm">Zespół</th>
            <th className="num">Start</th>
            <th className="num hide-sm">Okr.</th>
            <th>Czas / status</th>
            {!sprint && <th className="num hide-sm">Najszybsze okr.</th>}
            <th className="num">Pkt</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => {
            const grid = Number(r.grid)
            const pos = Number(r.position)
            const gained = grid > 0 && /^\d+$/.test(r.positionText) ? grid - pos : null
            const fastest = r.FastestLap?.rank === '1'
            return (
              <tr key={r.Driver.driverId} style={{ ['--team' as string]: teamColor(r.Constructor.constructorId) }}>
                <td>
                  <PosBadge pos={r.positionText} />
                </td>
                <td className="driver-cell">
                  <DriverAvatar driver={r.Driver} team={r.Constructor} size={34} number={r.number} />
                  <div>
                    <DriverLink driver={r.Driver} />
                    <div className="show-sm muted small">{r.Constructor.name}</div>
                  </div>
                </td>
                <td className="hide-sm">
                  <TeamTag team={r.Constructor} />
                </td>
                <td className="num">
                  {grid === 0 ? 'PL' : grid}
                  {gained != null && gained !== 0 && (
                    <span className={`delta ${gained > 0 ? 'up' : 'down'}`}>
                      {gained > 0 ? '▲' : '▼'}
                      {Math.abs(gained)}
                    </span>
                  )}
                </td>
                <td className="num hide-sm">{r.laps}</td>
                <td className="mono">{r.Time?.time ?? statusPl(r.status)}</td>
                {!sprint && (
                  <td className={`num mono hide-sm ${fastest ? 'fastest' : ''}`}>
                    {r.FastestLap?.Time?.time ?? '–'}
                    {fastest && <span title="Najszybsze okrążenie"> ⏱</span>}
                  </td>
                )}
                <td className="num">
                  <b>{r.points}</b>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function QualifyingTable({ results }: { results: QualifyingResult[] }) {
  const best = (k: 'Q1' | 'Q2' | 'Q3') => results.map((r) => r[k]).filter(Boolean).sort()[0]
  const bests = { Q1: best('Q1'), Q2: best('Q2'), Q3: best('Q3') }
  return (
    <div className="table-wrap">
      <table className="results">
        <thead>
          <tr>
            <th>Poz.</th>
            <th>Kierowca</th>
            <th className="hide-sm">Zespół</th>
            <th className="num">Q1</th>
            <th className="num">Q2</th>
            <th className="num">Q3</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => (
            <tr key={r.Driver.driverId} style={{ ['--team' as string]: teamColor(r.Constructor.constructorId) }}>
              <td>
                <PosBadge pos={r.position} />
              </td>
              <td className="driver-cell">
                <DriverAvatar driver={r.Driver} team={r.Constructor} size={34} number={r.number} />
                <DriverLink driver={r.Driver} />
              </td>
              <td className="hide-sm">
                <TeamTag team={r.Constructor} />
              </td>
              {(['Q1', 'Q2', 'Q3'] as const).map((k) => (
                <td key={k} className={`num mono ${r[k] && r[k] === bests[k] ? 'fastest' : ''}`}>
                  {r[k] || '–'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Schedule({ race }: { race: Race }) {
  const now = Date.now()
  return (
    <ul className="schedule">
      {raceSessions(race).map((s) => (
        <li key={s.key} className={s.date && s.date.getTime() < now ? 'past' : ''}>
          <span className="s-label">{s.label}</span>
          <span className="s-date">{fmtSession(s)}</span>
        </li>
      ))}
    </ul>
  )
}

export default function RaceDetail() {
  const { season = '', round = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'wyscig'

  const meta = useAsync(async () => (await getSchedule(season)).find((r) => r.round === round) ?? null, [season, round])
  const race = useAsync(() => getRaceResults(season, round), [season, round])
  const quali = useAsync(
    () => (tab === 'kwalifikacje' ? getQualifying(season, round) : Promise.resolve(null)),
    [season, round, tab],
  )
  const sprint = useAsync(
    () => (tab === 'sprint' ? getSprint(season, round) : Promise.resolve(null)),
    [season, round, tab],
  )

  if (meta.loading) return <Loader />
  if (meta.error) return <ErrorBox error={meta.error} />
  const info = meta.data
  if (!info) return <Empty>Nie znaleziono rundy {round} w sezonie {season}.</Empty>

  const hasSprint = !!info.Sprint || Number(season) >= 2021
  const results = race.data?.Results ?? []
  const winner = results[0]
  const hasOpenF1 = Number(season) >= OPENF1_FIRST_SEASON && results.length > 0
  const insight = tab === 'strategia' || tab === 'telemetria'

  return (
    <>
      <div className="breadcrumbs">
        <Link to={`/${season}/kalendarz`}>← Kalendarz {season}</Link>
        <span>
          {Number(round) > 1 && <Link to={`/${season}/wyscig/${Number(round) - 1}`}>‹ Poprzednia</Link>}
          <Link to={`/${season}/wyscig/${Number(round) + 1}`}>Następna ›</Link>
        </span>
      </div>
      <PageHeader
        kicker={
          <>
            Runda {round} · {fmtDate(raceDate(info), { day: 'numeric', month: 'long', year: 'numeric' })}
          </>
        }
        title={
          <>
            <Flag country={info.Circuit.Location.country} size={34} /> {raceNamePl(info.raceName)}
          </>
        }
      >
        <p className="muted">
          {info.Circuit.circuitName} · {info.Circuit.Location.locality}, {info.Circuit.Location.country}
        </p>
        {winner && (
          <div className="winner-banner" style={{ ['--team' as string]: teamColor(winner.Constructor.constructorId) }}>
            <DriverAvatar driver={winner.Driver} team={winner.Constructor} size={56} number={winner.number} />
            <div>
              <div className="muted small">Zwycięzca</div>
              <DriverLink driver={winner.Driver} />
              <div className="small">
                {winner.Constructor.name} · {winner.Time?.time} · {winner.laps} okr.
              </div>
            </div>
            {Number(season) >= 1996 && (
              <Link className="btn primary" to={`/symulacja/${season}/${round}`}>
                ▶ Symulacja wyścigu
              </Link>
            )}
          </div>
        )}
      </PageHeader>

      {race.data?.provisional && (
        <p className="notice small">
          Wyniki wstępne z OpenF1, zaraz po mecie. Oficjalne wyniki pojawią się w ciągu kilku godzin i zastąpią je
          automatycznie (np. po karach sędziów).
        </p>
      )}

      <Tabs<Tab>
        value={tab}
        onChange={(t) => setParams(t === 'wyscig' ? {} : { tab: t })}
        tabs={[
          { id: 'wyscig', label: 'Wyścig' },
          { id: 'kwalifikacje', label: 'Kwalifikacje' },
          ...(hasSprint && info.Sprint ? [{ id: 'sprint' as Tab, label: 'Sprint' }] : []),
          ...(hasOpenF1
            ? [
                { id: 'strategia' as Tab, label: 'Strategia' },
                { id: 'telemetria' as Tab, label: 'Telemetria' },
              ]
            : []),
          { id: 'program', label: 'Program weekendu' },
        ]}
      />

      {insight && hasOpenF1 && (
        <Suspense fallback={<Loader />}>
          {tab === 'strategia' ? (
            <Strategy season={season} race={info} results={results} />
          ) : (
            <Telemetry season={season} race={info} results={results} />
          )}
        </Suspense>
      )}
      {insight && !hasOpenF1 && !race.loading && (
        <section className="card">
          <Empty>Strategia i telemetria są dostępne dla wyścigów od sezonu {OPENF1_FIRST_SEASON}, po ich zakończeniu.</Empty>
        </section>
      )}

      {!insight && (
      <section className="card flush">
        {tab === 'wyscig' &&
          (race.loading ? (
            <Loader />
          ) : race.error ? (
            <ErrorBox error={race.error} />
          ) : results.length ? (
            <ResultsTable results={results} />
          ) : (
            <Empty>Wyniki pojawią się po wyścigu.</Empty>
          ))}
        {tab === 'kwalifikacje' &&
          (quali.loading ? (
            <Loader />
          ) : quali.error ? (
            <ErrorBox error={quali.error} />
          ) : quali.data?.QualifyingResults?.length ? (
            <QualifyingTable results={quali.data.QualifyingResults} />
          ) : (
            <Empty>Brak wyników kwalifikacji.</Empty>
          ))}
        {tab === 'sprint' &&
          (sprint.loading ? (
            <Loader />
          ) : sprint.error ? (
            <ErrorBox error={sprint.error} />
          ) : sprint.data?.SprintResults?.length ? (
            <ResultsTable results={sprint.data.SprintResults} sprint />
          ) : (
            <Empty>Brak wyników sprintu.</Empty>
          ))}
        {tab === 'program' && <Schedule race={info} />}
      </section>
      )}
    </>
  )
}
