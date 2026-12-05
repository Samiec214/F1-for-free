import { Link, useParams } from 'react-router-dom'
import { getSchedule } from '../api/f1'
import { ErrorBox, Flag, Loader, PageHeader } from '../components/ui'
import { useAsync, useNow } from '../hooks/useAsync'
import { fmtDateTime, raceDate, raceSessions, weekendRange } from '../lib/format'

export default function Calendar() {
  const { season = '' } = useParams()
  const { data, error, loading } = useAsync(() => getSchedule(season), [season])
  const now = useNow(60000)
  if (loading) return <Loader />
  if (error || !data) return <ErrorBox error={error} />
  const nextIdx = data.findIndex((r) => raceDate(r).getTime() + 3 * 3600e3 > now)

  return (
    <>
      <PageHeader kicker={`Sezon ${season}`} title="Kalendarz">
        <p className="muted">
          {data.length} rund · {data.filter((r) => r.Sprint).length} weekendów ze sprintem
        </p>
      </PageHeader>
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
                <Flag country={r.Circuit.Location.country} size={22} /> {r.raceName.replace(' Grand Prix', '')}
              </h3>
              <p className="muted small">{r.Circuit.circuitName}</p>
              <p className="race-date">{weekendRange(r)}</p>
              {isNext && (
                <ul className="sessions">
                  {raceSessions(r).map((s) => (
                    <li key={s.key}>
                      <span>{s.label}</span>
                      <span>{fmtDateTime(s.date)}</span>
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
