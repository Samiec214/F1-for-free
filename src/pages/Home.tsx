import { useState, type PointerEvent as RPointerEvent } from 'react'
import { Link } from 'react-router-dom'
import { getConstructorStandings, getDriverStandings, getLastRace, getSchedule } from '../api/f1'
import type { Race } from '../api/types'
import { DriverAvatar, DriverLink, ErrorBox, Flag, Loader, PosBadge, TeamBadge, TeamTag } from '../components/ui'
import { useAsync, useNow } from '../hooks/useAsync'
import { fmtSession, raceDate, raceSessions, statusPl, weekendRange } from '../lib/format'
import { teamColor } from '../lib/teams'
import { countN, raceNamePl } from '../lib/pl'
import { NewsTeaser } from '../components/NewsTeaser'
import { HeroBackdrop } from '../components/Backdrop'
import { CountUp, StartLights } from '../components/Motion'
import { getArticlePhoto, getCommonsFile, getCredit } from '../api/photos'
import { circuitInfo } from '../data/circuits'
import { findCircuit } from '../lib/circuits'

async function loadHome() {
  const schedule = await getSchedule('current')
  const season = schedule[0]?.season ?? String(new Date().getFullYear())
  const now = Date.now()
  let next: Race | undefined = schedule.find((r) => raceDate(r).getTime() + 3 * 3600e3 > now)
  if (!next) {
    const nextSeason = await getSchedule(String(Number(season) + 1)).catch(() => [])
    next = nextSeason.find((r) => raceDate(r).getTime() > now)
  }
  const [last, drivers, constructors] = await Promise.all([
    getLastRace().catch(() => null),
    getDriverStandings(season).catch(() => null),
    getConstructorStandings(season).catch(() => []),
  ])
  return { season, schedule, next, last, drivers: drivers?.DriverStandings ?? [], constructors }
}

function Countdown({ target }: { target: Date }) {
  const now = useNow(1000)
  const diff = Math.max(0, target.getTime() - now)
  const d = Math.floor(diff / 86400e3)
  const h = Math.floor((diff % 86400e3) / 3600e3)
  const m = Math.floor((diff % 3600e3) / 60e3)
  const s = Math.floor((diff % 60e3) / 1000)
  if (diff === 0) return <div className="countdown live">Trwa teraz</div>
  return (
    <div className="countdown">
      {[
        [d, 'dni'],
        [h, 'godz'],
        [m, 'min'],
        [s, 'sek'],
      ].map(([v, l]) => (
        <div key={l as string}>
          <b>{String(v).padStart(2, '0')}</b>
          <span>{l}</span>
        </div>
      ))}
    </div>
  )
}

const wiki = (title: string) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`

/** Zdjęcie toru z Wikipedii (wybrane ręcznie albo z artykułów) w szklanej ramce, z podpisem autora i licencji. */
function CircuitPhoto({ race }: { race: Race }) {
  const { data } = useAsync(async () => {
    const chosen = circuitInfo(race.Circuit.circuitId)?.photo
    if (chosen) {
      const f = await getCommonsFile(chosen).catch(() => null)
      if (f) return f
    }
    const series = race.url?.replace(/\/wiki\/\d{4}_/, '/wiki/')
    const photo = await getArticlePhoto([race.url, series, race.Circuit.url, wiki(race.Circuit.Location.locality)]).catch(() => null)
    if (!photo?.file || !photo.src) return null
    const credit = await getCredit(photo.file).catch(() => ({}) as Awaited<ReturnType<typeof getCredit>>)
    return { src: photo.src, file: photo.file, ...credit }
  }, [race.season, race.round])
  const [loaded, setLoaded] = useState(false)
  if (!data) return null
  return (
    <figure className={`hero-circuit v-a${loaded ? ' in' : ''}`}>
      <img key={data.src} src={data.src} alt={race.Circuit.circuitName} decoding="async" onLoad={() => setLoaded(true)} />
      <figcaption>
        <a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(data.file)}`} target="_blank" rel="noopener noreferrer">
          Fot. {data.artist ?? 'Wikimedia Commons'}
          {data.license ? `, ${data.license}` : ''}
        </a>
      </figcaption>
    </figure>
  )
}

/** Lekki efekt głębi: tło i zarys toru przesuwają się za kursorem (tylko mysz). */
function tilt(e: RPointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse') return
  const r = e.currentTarget.getBoundingClientRect()
  e.currentTarget.style.setProperty('--mx', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3))
  e.currentTarget.style.setProperty('--my', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3))
}
function untilt(e: RPointerEvent<HTMLElement>) {
  e.currentTarget.style.setProperty('--mx', '0')
  e.currentTarget.style.setProperty('--my', '0')
}

/** Zarys toru (mapy z projektu f1-circuits, MIT). */
function HeroTrack({ race }: { race: Race }) {
  const g = findCircuit(race.Circuit.Location.lat, race.Circuit.Location.long, race.season, race.raceName)
  if (!g) return null
  return (
    <svg className="hero-track" viewBox={`-40 -40 ${g.shape.w + 80} ${g.shape.h + 80}`} aria-hidden="true">
      <path d={g.d} pathLength={1} className="hero-track-glow" />
      <path d={g.d} pathLength={1} className="hero-track-line" />
      {/* „bolid” okrążający tor */}
      <g className="hero-track-car">
        <circle r="34" className="car-glow" />
        <circle r="15" className="car-dot" />
        <animateMotion dur="9s" begin="2.6s" repeatCount="indefinite" path={g.d} rotate="auto" />
      </g>
    </svg>
  )
}

export default function Home() {
  const { data, error, loading } = useAsync(loadHome, [])
  const now = useNow(30000)
  if (loading) return <Loader />
  if (error || !data) return <ErrorBox error={error} />
  const { season, schedule, next, last, drivers, constructors } = data
  const done = schedule.filter((r) => raceDate(r).getTime() < now).length
  const nextSession = next ? raceSessions(next).find((s) => s.date && s.date.getTime() > now) : undefined
  const maxPts = Number(drivers[0]?.points ?? 1) || 1
  const maxCPts = Number(constructors[0]?.points ?? 1) || 1

  return (
    <div className="home">
      <section className="hero has-photo hero-v-a" onPointerMove={tilt} onPointerLeave={untilt}>
        <HeroBackdrop />
        <div className="hero-bg" />
        {next && <CircuitPhoto race={next} />}
        {next && <HeroTrack race={next} />}
        <StartLights />
        {next ? (
          <div className="hero-content">
            <div className="kicker">
              Następny weekend · Runda {next.round} · Sezon {next.season}
            </div>
            <h1>{raceNamePl(next.raceName)}</h1>
            <p className="hero-sub">
              <Flag country={next.Circuit.Location.country} size={22} /> {next.Circuit.circuitName},{' '}
              {next.Circuit.Location.locality} · {weekendRange(next)}
            </p>
            {circuitInfo(next.Circuit.circuitId) && <p className="hero-about">{circuitInfo(next.Circuit.circuitId)!.about}</p>}
            <Countdown target={nextSession?.date ?? raceDate(next)} />
            <p className="muted small">
              {nextSession ? `Do: ${nextSession.label} · ${fmtSession(nextSession)}` : ''}
            </p>
            <div className="hero-actions">
              <Link className="btn primary" to={`/${next.season}/wyscig/${next.round}?tab=program`}>
                Program weekendu
              </Link>
              <Link className="btn" to={`/${next.season}/kalendarz`}>
                Cały kalendarz
              </Link>
            </div>
          </div>
        ) : (
          <div className="hero-content">
            <div className="kicker">Sezon {season}</div>
            <h1>Sezon zakończony</h1>
            <p className="hero-sub">Kalendarz kolejnego sezonu pojawi się, gdy zostanie opublikowany.</p>
            <div className="hero-actions">
              <Link className="btn primary" to={`/${season}/klasyfikacja`}>
                Końcowa klasyfikacja
              </Link>
            </div>
          </div>
        )}
        <div className="season-progress">
          <span>
            Sezon {season}: {done}/{countN(schedule.length, 'runda', 'rundy', 'rund')}
          </span>
          <div className="bar">
            <div style={{ width: `${(done / Math.max(1, schedule.length)) * 100}%` }} />
          </div>
        </div>
      </section>

      <NewsTeaser />

      <div className="grid-2">
        {last && last.Results && (
          <section className="card">
            <div className="card-head">
              <h2>Ostatni wyścig</h2>
              <Link to={`/${last.season}/wyscig/${last.round}`}>Pełne wyniki →</Link>
            </div>
            <p className="muted">
              <Flag country={last.Circuit.Location.country} /> {raceNamePl(last.raceName)} · {weekendRange(last)}
              {last.provisional && <span className="chip provisional">wyniki wstępne</span>}
            </p>
            <div className="podium">
              {[1, 0, 2].map((i) => {
                const r = last.Results![i]
                if (!r) return null
                return (
                  <div key={i} className={`podium-step p${i + 1}`} style={{ ['--team' as string]: teamColor(r.Constructor.constructorId) }}>
                    <DriverAvatar driver={r.Driver} team={r.Constructor} size={i === 0 ? 64 : 52} number={r.number} />
                    <DriverLink driver={r.Driver} short />
                    <span className="muted small">{r.Constructor.name}</span>
                    <span className="small">{r.Time?.time ?? statusPl(r.status)}</span>
                    <div className="step">{i + 1}</div>
                  </div>
                )
              })}
            </div>
            <div className="hero-actions">
              <Link className="btn" to={`/symulacja/${last.season}/${last.round}`}>
                ▶ Odtwórz ten wyścig
              </Link>
            </div>
          </section>
        )}

        <section className="card">
          <div className="card-head">
            <h2>Kierowcy</h2>
            <Link to={`/${season}/klasyfikacja`}>Klasyfikacja →</Link>
          </div>
          <ol className="mini-standings">
            {drivers.slice(0, 6).map((d) => (
              <li key={d.Driver.driverId} style={{ ['--team' as string]: teamColor(d.Constructors[0]?.constructorId) }}>
                <PosBadge pos={d.positionText} />
                <DriverLink driver={d.Driver} short />
                <div className="bar-wrap">
                  <div className="bar-fill" style={{ width: `${(Number(d.points) / maxPts) * 100}%` }} />
                </div>
                <b><CountUp value={d.points} /></b>
              </li>
            ))}
            {!drivers.length && <li className="muted">Brak klasyfikacji – sezon jeszcze się nie zaczął.</li>}
          </ol>

          <div className="card-head" style={{ marginTop: 24 }}>
            <h2>Konstruktorzy</h2>
          </div>
          <ol className="mini-standings">
            {constructors.slice(0, 5).map((c) => (
              <li key={c.Constructor.constructorId} style={{ ['--team' as string]: teamColor(c.Constructor.constructorId) }}>
                <PosBadge pos={c.positionText} />
                <span className="mini-team">
                  <TeamBadge team={c.Constructor} height={24} />
                  <TeamTag team={c.Constructor} />
                </span>
                <div className="bar-wrap">
                  <div className="bar-fill" style={{ width: `${(Number(c.points) / maxCPts) * 100}%` }} />
                </div>
                <b><CountUp value={c.points} /></b>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
