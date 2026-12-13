import { lazy, Suspense } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getSchedule } from '../api/f1'
import { getMeta } from '../api/local'
import { Empty, ErrorBox, Flag, Loader, PageHeader } from '../components/ui'
import { useAsync, useNow } from '../hooks/useAsync'
import { fmtSession, raceDate, raceSessions, weekendRange } from '../lib/format'
import { countN, raceShortPl } from '../lib/pl'

// Globus (WebGL) to osobny plik JS – pobierany dopiero na tej stronie.
const CalendarGlobe = lazy(() => import('../components/CalendarGlobe'))

export default function Calendar() {
  const { season = '' } = useParams()
  const { data, error, loading } = useAsync(() => getSchedule(season), [season])
  const { data: meta } = useAsync(() => getMeta().catch(() => null), [])
  const note = meta?.upcoming?.[season]
  const sprints = data?.filter((r) => r.Sprint).length ?? 0
  const now = useNow(60000)
  if (loading) return <Loader />
  if (error || !data) return <ErrorBox error={error} />
  const nextIdx = data.findIndex((r) => raceDate(r).getTime() + 3 * 3600e3 > now)

  return (
    <>
      <PageHeader kicker={`Sezon ${season}`} title="Kalendarz" banner="kalendarz">
        <p className="muted">
          {data.length > 0 && countN(data.length, 'runda', 'rundy', 'rund')}
          {sprints > 0 && ` · ${countN(sprints, 'weekend', 'weekendy', 'weekendów')} ze sprintem`}
        </p>
        {note && <p className="notice small">{note}</p>}
        <Link to="/aplikacja" className="btn small cal-push">
          🔔 Przypomnienia 15 min przed sesją
        </Link>
      </PageHeader>
      {data.length > 0 && (
        <Suspense fallback={<div className="globe-panel globe-loading" aria-hidden="true" />}>
          <CalendarGlobe races={data} season={season} nextIdx={nextIdx} />
        </Suspense>
      )}
      {!data.length && <Empty>Kalendarz na ten sezon nie został jeszcze ogłoszony.</Empty>}
      <div className="calendar">
        {data.map((r, i) => {
          const done = nextIdx === -1 || i < nextIdx
          const isNext = i === nextIdx
          return (
            <Link
              to={`/${season}/wyscig/${r.round}${done ? '' : '?tab=program'}`}
              key={r.round}
              className={`race-card ${done ? 'done' : ''} ${isNext ? 'next' : ''}`}
            >
              <div className="race-card-top">
                <span className="round">R{r.round}</span>
                {isNext && <span className="chip live">Następny</span>}
                {r.Sprint && <span className="chip">Sprint</span>}
                {done && <span className="chip ghost">Wyniki</span>}
              </div>
              <h3>
                <Flag country={r.Circuit.Location.country} size={22} /> {raceShortPl(r.raceName)}
              </h3>
              <p className="muted small">
                {r.Circuit.circuitName}
                {r.tbc && ' · do potwierdzenia'}
              </p>
              <p className="race-date">{weekendRange(r)}</p>
              {isNext && (
                <ul className="sessions">
                  {raceSessions(r).map((s) => (
                    <li key={s.key}>
                      <span>{s.label}</span>
                      <span>{fmtSession(s)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Link>
          )
        })}
      </div>
    </>
  )
}
