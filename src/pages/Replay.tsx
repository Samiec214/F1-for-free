import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getLaps, getPitStops, getRaceResults, getSchedule } from '../api/f1'
import { Empty, ErrorBox, Flag, Loader, PageHeader } from '../components/ui'
import { useAsync } from '../hooks/useAsync'
import { fmtLap, raceDate, weekendRange } from '../lib/format'
import { OPENF1_FIRST_SEASON, findRaceSession, getRaceBundle, getRaceControl } from '../api/openf1'
import { fromOpenF1, of1Color } from '../lib/of1race'
import { findCircuit, pointAt, type TrackGeometry } from '../lib/circuits'
import { setupLive, type LiveSetup } from '../lib/livepos'
import { buildReplay, stateAt, type ReplayModel } from '../lib/replay'
import { teamColor } from '../lib/teams'
import { useCurrentSeason } from '../season'
import { raceNamePl, raceShortPl } from '../lib/pl'
import { neutralAt, neutralWindows } from '../lib/strategy'

const SPEEDS = [1, 10, 30, 60, 120]
const ROW_H = 38

/* ---------- wybór wyścigu ---------- */

export function ReplayPicker() {
  const current = useCurrentSeason()
  const [season, setSeason] = useState(current)
  useEffect(() => setSeason(current), [current])
  const { data, error, loading } = useAsync(() => getSchedule(season), [season])
  const years = useMemo(() => {
    const out: string[] = []
    for (let y = Number(current); y >= 1996; y--) out.push(String(y))
    return out
  }, [current])
  const now = Date.now()
  const past = (data ?? []).filter((r) => raceDate(r).getTime() + 3 * 3600e3 < now).reverse()

  return (
    <>
      <PageHeader kicker="Odtwarzanie okrążenie po okrążeniu" title="Symulacja wyścigu na żywo">
        <p className="muted">
          Wybierz wyścig, a odtworzymy jego przebieg z oficjalnych czasów okrążeń: pozycje, odstępy, pit stopy i
          najważniejsze momenty. Dane dostępne od sezonu 1996 (pit stopy od 2011).
        </p>
        <label className="season-picker inline">
          <span>Sezon</span>
          <select value={season} onChange={(e) => setSeason(e.target.value)}>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
      </PageHeader>
      {loading ? (
        <Loader />
      ) : error ? (
        <ErrorBox error={error} />
      ) : !past.length ? (
        <Empty>W tym sezonie nie odbył się jeszcze żaden wyścig.</Empty>
      ) : (
        <div className="calendar">
          {past.map((r) => (
            <Link key={r.round} to={`/symulacja/${season}/${r.round}`} className="race-card replay-card">
              <div className="race-card-top">
                <span className="round">R{r.round}</span>
                <span className="chip">▶ Odtwórz</span>
              </div>
              <h3>
                <Flag country={r.Circuit.Location.country} size={22} /> {raceShortPl(r.raceName)}
              </h3>
              <p className="muted small">{r.Circuit.circuitName}</p>
              <p className="race-date">{weekendRange(r)}</p>
            </Link>
          ))}
        </div>
      )}
    </>
  )
}

/* ---------- odtwarzacz ---------- */

function useReplayData(season: string, round: string) {
  const [progress, setProgress] = useState(0)
  const state = useAsync(async () => {
    setProgress(0)
    const race = await getRaceResults(season, round)
    if (race?.Results?.length) {
      const [laps, pits] = await Promise.all([
        getLaps(season, round, (done, total) => setProgress(done / Math.max(1, total))),
        getPitStops(season, round),
      ])
      if (laps.length) return { race, model: buildReplay(laps, pits, race.Results, colorOf), source: 'jolpica' as const }
    }
    // Świeży wyścig: Jolpica publikuje wyniki z opóźnieniem, OpenF1 ma je zaraz po mecie.
    const fresh = Number(season) >= OPENF1_FIRST_SEASON ? await fromOpenF1Race(season, round).catch(() => null) : null
    if (fresh) return fresh
    return race?.Results?.length ? { race, model: null, source: 'jolpica' as const } : null
  }, [season, round])
  return { ...state, progress }
}

const colorOf = (constructorId: string) => of1Color(constructorId) ?? teamColor(constructorId)

async function fromOpenF1Race(season: string, round: string) {
  const info = (await getSchedule(season)).find((r) => r.round === round)
  if (!info) return null
  const session = await findRaceSession(season, info.date)
  if (!session || new Date(session.date_start).getTime() > Date.now()) return null
  const data = fromOpenF1(await getRaceBundle(session.session_key))
  if (!data || !data.laps.length) return null
  return {
    race: { ...info, Results: data.results },
    model: buildReplay(data.laps, data.pits, data.results, colorOf),
    source: 'openf1' as const,
  }
}

type LiveState = { status: 'off' | 'loading' | 'error' } | { status: 'ready'; setup: LiveSetup }

/** Prawdziwe pozycje z OpenF1 (wyścigi od 2023). Gdy się nie uda – zostaje mapa/schemat. */
function useLive(season: string, raceDate: string | undefined, model: ReplayModel | null): LiveState {
  const [state, setState] = useState<LiveState>({ status: 'off' })
  const [, bump] = useState(0)
  useEffect(() => {
    if (!model || !raceDate || Number(season) < OPENF1_FIRST_SEASON) {
      setState({ status: 'off' })
      return
    }
    const winner = model.drivers.find((d) => d.finalPos === '1')
    if (!winner || !winner.number || winner.cum.length < 2) return
    let alive = true
    let off: (() => void) | undefined
    setState({ status: 'loading' })
    setupLive(season, raceDate, winner.number, winner.cum[1]).then(
      (setup) => {
        if (!alive) return
        if (!setup) return setState({ status: 'error' })
        off = setup.live.onChange(() => bump((n) => n + 1))
        setState({ status: 'ready', setup })
      },
      () => alive && setState({ status: 'error' }),
    )
    return () => {
      alive = false
      off?.()
    }
  }, [season, raceDate, model])
  return state
}

const NEUTRAL_LABEL = { SC: 'SAFETY CAR', VSC: 'WIRTUALNY SAFETY CAR', RED: 'CZERWONA FLAGA' } as const
/** Smuga za bolidem: tyle punktów co tyle ms czasu wyścigu wstecz. */
const TRAIL_STEPS = 6
const TRAIL_MS = 600

function LiveTrack({ model, t, setup }: { model: ReplayModel; t: number; setup: LiveSetup }) {
  const { live, outline } = setup
  const ms = live.startMs + t * 1000
  useEffect(() => live.ensure(ms), [live, Math.floor(ms / 10000)]) // eslint-disable-line react-hooks/exhaustive-deps
  const rc = useAsync(() => getRaceControl(live.sessionKey), [live.sessionKey])
  const windows = useMemo(() => (rc.data ? neutralWindows(rc.data) : []), [rc.data])
  const neutral = neutralAt(windows, ms)
  const cars = stateAt(model, t)
  const leader = cars[0]
  const lapNo = Math.min(model.totalLaps, (leader?.lap ?? 0) + (leader?.done ? 0 : 1))
  const pad = 70
  const [sx, sy] = outline.start
  const ang = (Math.atan2(outline.next[1] - sy, outline.next[0] - sx) * 180) / Math.PI
  const loading = !live.isLoaded(ms)
  const shown = [...cars]
    .reverse()
    .map((c) => {
      if (c.out || (c.done && t > c.d.cum[c.d.cum.length - 1] + 60)) return null
      const p = live.positionAt(c.d.number, ms)
      if (!p) return null
      const trail: [number, number][] = [outline.toSvg(p[0], p[1])]
      for (let k = 1; k <= TRAIL_STEPS; k++) {
        const q = live.positionAt(c.d.number, ms - k * TRAIL_MS)
        if (!q) break
        const pt = outline.toSvg(q[0], q[1])
        const prev = trail[trail.length - 1]
        if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 120) break // skok (np. aleja serwisowa)
        trail.push(pt)
      }
      return { c, idx: cars.indexOf(c), trail }
    })
    .filter((x) => x != null)
  return (
    <div className={`track-wrap${neutral ? ` neutral-${neutral.toLowerCase()}` : ''}`}>
      <svg viewBox={`${-pad} ${-pad} ${outline.w + pad * 2} ${outline.h + pad * 2}`} className="track real live-map">
        <defs>
          <linearGradient id="asphalt" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#3a3d4a" />
            <stop offset="1" stopColor="#262833" />
          </linearGradient>
        </defs>
        <path d={outline.d} className="track-glow" />
        <path d={outline.d} className="track-outline" />
        {outline.sectors?.map((d, i) => <path key={i} d={d} className={`track-sector s${i + 1}`} />)}
        <path d={outline.d} className="track-surface" />
        <path d={outline.d} className="track-center" />
        <g transform={`translate(${sx},${sy}) rotate(${ang + 90})`}>
          <rect x={-20} y={-6} width={40} height={12} className="finish-line" />
          <rect x={-20} y={-6} width={10} height={6} className="finish-check" />
          <rect x={0} y={-6} width={10} height={6} className="finish-check" />
          <rect x={-10} y={0} width={10} height={6} className="finish-check" />
          <rect x={10} y={0} width={10} height={6} className="finish-check" />
        </g>
        <g className="trails">
          {shown.map(({ c, trail }) =>
            trail.length > 1 ? (
              <polyline
                key={c.d.id}
                points={trail.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}
                stroke={c.d.color}
                className="car-trail"
              />
            ) : null,
          )}
        </g>
        {shown.map(({ c, idx, trail }) => {
          const [x, y] = trail[0]
          return (
            <g key={c.d.id} transform={`translate(${x},${y})`} className={`car live${idx === 0 ? ' leader' : ''}`}>
              {c.inPit && <circle r={26} className="pit-ring" />}
              <circle r={idx === 0 ? 18 : 14} fill={c.d.color} className="car-dot" />
              <text y={idx === 0 ? -27 : -22} textAnchor="middle" className={`car-label${idx < 3 ? '' : ' minor'}`}>
                {c.d.code}
              </text>
            </g>
          )
        })}
      </svg>
      <div className="track-info">
        <b>{lapNo}</b>
        <span>/ {model.totalLaps} okr.</span>
      </div>
      {neutral && <div className={`neutral-badge ${neutral.toLowerCase()}`}>{NEUTRAL_LABEL[neutral]}</div>}
      {outline.sectors && (
        <div className="sector-legend">
          <span className="s1">S1</span>
          <span className="s2">S2</span>
          <span className="s3">S3</span>
        </div>
      )}
      {loading && <div className="live-loading">Wczytuję pozycje z OpenF1…</div>}
    </div>
  )
}

function Track({ model, t, track }: { model: ReplayModel; t: number; track: TrackGeometry | null }) {
  const cars = stateAt(model, t)
  const leader = cars[0]
  const lapNo = Math.min(model.totalLaps, (leader?.lap ?? 0) + (leader?.done ? 0 : 1))
  const frac = (c: (typeof cars)[number]) => (c.done ? 0 : c.progress - Math.floor(c.progress))

  if (track) {
    const { shape } = track
    const pad = 70
    const [sx, sy] = shape.path[0]
    const [nx, ny] = shape.path[1]
    const ang = (Math.atan2(ny - sy, nx - sx) * 180) / Math.PI
    return (
      <div className="track-wrap">
        <svg viewBox={`${-pad} ${-pad} ${shape.w + pad * 2} ${shape.h + pad * 2}`} className="track real">
          <path d={track.d} className="track-outline" />
          <path d={track.d} className="track-surface" />
          <path d={track.d} className="track-center" />
          {/* linia start/meta */}
          <g transform={`translate(${sx},${sy}) rotate(${ang + 90})`}>
            <rect x={-22} y={-4} width={44} height={8} className="finish-line" />
          </g>
          {[...cars].reverse().map((c) => {
            if (c.out) return null
            const [x, y] = pointAt(track, frac(c))
            const idx = cars.indexOf(c)
            return (
              <g key={c.d.id} transform={`translate(${x},${y})`} className="car">
                {c.inPit && <circle r={26} className="pit-ring" />}
                <circle r={idx === 0 ? 19 : 15} fill={c.d.color} stroke="#0b0b0f" strokeWidth={5} />
                {idx < 3 && (
                  <text y={-28} textAnchor="middle" className="car-label">
                    {c.d.code}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
        <div className="track-info">
          <b>{lapNo}</b>
          <span>/ {model.totalLaps} okr.</span>
        </div>
      </div>
    )
  }

  // Zapas: schematyczny owal, gdy nie mamy mapy danego toru (np. tory historyczne).
  const R = 120
  return (
    <svg viewBox="-160 -160 320 320" className="track">
      <circle r={R} fill="none" stroke="#24262f" strokeWidth={26} />
      <circle r={R} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={1} strokeDasharray="4 8" />
      <line x1={0} y1={-R - 14} x2={0} y2={-R + 14} stroke="#fff" strokeWidth={3} strokeDasharray="3 3" />
      {[...cars].reverse().map((c) => {
        if (c.out) return null
        const a = frac(c) * Math.PI * 2 - Math.PI / 2
        const r = c.inPit ? R - 26 : R
        const idx = cars.indexOf(c)
        return (
          <g key={c.d.id} transform={`translate(${Math.cos(a) * r},${Math.sin(a) * r})`} className="car">
            <circle r={idx === 0 ? 8 : 6.5} fill={c.d.color} stroke="#0b0b0f" strokeWidth={2} />
            {idx < 3 && (
              <text y={-12} textAnchor="middle" className="car-label small-label">
                {c.d.code}
              </text>
            )}
          </g>
        )
      })}
      <text y={-6} textAnchor="middle" className="track-lap">
        {lapNo}
      </text>
      <text y={16} textAnchor="middle" className="track-lap-sub">
        / {model.totalLaps} okr.
      </text>
    </svg>
  )
}

function Tower({ model, t }: { model: ReplayModel; t: number }) {
  const cars = stateAt(model, t)
  const order = new Map(cars.map((c, i) => [c.d.id, i]))
  return (
    <div className="tower" style={{ height: model.drivers.length * ROW_H }}>
      {model.drivers.map((d) => {
        const i = order.get(d.id) ?? 0
        const c = cars[i]
        const gained = d.grid - (i + 1)
        return (
          <div
            key={d.id}
            className={`tower-row ${c.out ? 'out' : ''} ${c.inPit ? 'pit' : ''}`}
            style={{ transform: `translateY(${i * ROW_H}px)`, ['--team' as string]: d.color }}
          >
            <span className="t-pos">{c.out ? '–' : i + 1}</span>
            <span className="t-bar" />
            <span className="t-code">{d.code}</span>
            <span className="t-team muted small">{d.teamName}</span>
            <span className={`t-delta ${gained > 0 ? 'up' : gained < 0 ? 'down' : ''}`}>
              {!c.out && t > 0 && d.grid < 99 && gained !== 0 ? `${gained > 0 ? '▲' : '▼'}${Math.abs(gained)}` : ''}
            </span>
            <span className="t-last mono small">{c.inPit ? <b className="pit-badge">PIT</b> : fmtLap(c.lastLap)}</span>
            <span className="t-gap mono">{c.gap}</span>
          </div>
        )
      })}
    </div>
  )
}

function Feed({ model, t }: { model: ReplayModel; t: number }) {
  const shown = model.events.filter((e) => e.t <= t).slice(-14).reverse()
  return (
    <ul className="feed">
      {shown.map((e, i) => (
        <li key={`${e.t}-${i}`} className={`ev ${e.kind}`} style={{ ['--team' as string]: e.color }}>
          <span className="ev-lap">OKR {e.lap}</span>
          <span>{e.text}</span>
        </li>
      ))}
      {!shown.length && <li className="muted">Światła gasną… komentarz pojawi się po starcie.</li>}
    </ul>
  )
}

function PositionChart({ model, lap }: { model: ReplayModel; lap: number }) {
  const rows = useMemo(() => {
    const out: Record<string, number>[] = []
    for (let n = 0; n <= model.totalLaps; n++) {
      const row: Record<string, number> = { lap: n }
      for (const d of model.drivers) {
        if (n === 0 && d.grid < 99) row[d.id] = d.grid
        else if (d.lapPos[n] && n < d.cum.length) row[d.id] = d.lapPos[n]
      }
      out.push(row)
    }
    return out
  }, [model])
  return (
    <ResponsiveContainer width="100%" height={420}>
      <LineChart data={rows} margin={{ top: 8, right: 40, left: -20, bottom: 0 }}>
        <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
        <XAxis dataKey="lap" stroke="#7d828c" fontSize={12} tickLine={false} />
        <YAxis reversed domain={[1, model.drivers.length]} stroke="#7d828c" fontSize={12} tickLine={false} axisLine={false} interval={0} ticks={model.drivers.map((_, i) => i + 1)} />
        <Tooltip
          contentStyle={{ background: '#15161c', border: '1px solid #2a2c35', borderRadius: 10 }}
          labelFormatter={(l) => `Okrążenie ${l}`}
          itemSorter={(i) => Number(i.value)}
        />
        <ReferenceLine x={lap} stroke="#e10600" strokeDasharray="4 4" />
        {model.drivers.map((d) => (
          <Line key={d.id} dataKey={d.id} name={d.code} stroke={d.color} strokeWidth={1.8} dot={false} isAnimationActive={false} connectNulls={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  )
}

export default function Replay() {
  const { season = '', round = '' } = useParams()
  const navigate = useNavigate()
  const { data, error, loading, progress } = useReplayData(season, round)
  const model = data?.model ?? null
  const liveState = useLive(season, data?.race.date, model)

  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(30)
  const raf = useRef<number>(0)
  const last = useRef<number>(0)

  useEffect(() => {
    setT(0)
    setPlaying(false)
  }, [season, round])

  useEffect(() => {
    if (!playing || !model) return
    last.current = performance.now()
    const tick = (now: number) => {
      const dt = (now - last.current) / 1000
      last.current = now
      setT((prev) => {
        const next = prev + dt * speed
        if (next >= model.duration + 2) {
          setPlaying(false)
          return model.duration + 2
        }
        return next
      })
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [playing, speed, model])

  // Skróty klawiszowe: spacja = play/pauza, strzałki = ±1 okrążenie.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!model || (e.target as HTMLElement).tagName === 'SELECT') return
      if (e.code === 'Space') {
        e.preventDefault()
        setPlaying((p) => !p)
      }
      if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
        const leader = stateAt(model, t)[0]
        const lapNow = leader?.lap ?? 0
        const target = Math.max(0, Math.min(model.totalLaps, lapNow + (e.code === 'ArrowRight' ? 1 : -1)))
        setT(leader.d.cum[Math.min(target, leader.d.cum.length - 1)] + 0.01)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [model, t])

  if (loading) return <Loader label={`Pobieram czasy okrążeń… ${Math.round(progress * 100)}%`} progress={progress} />
  if (error) return <ErrorBox error={error} />
  if (!data) return <Empty>Ten wyścig jeszcze się nie odbył albo nie ma wyników.</Empty>
  const { race, source } = data
  const track = findCircuit(race.Circuit.Location.lat, race.Circuit.Location.long, season, race.raceName)
  if (!model)
    return (
      <Empty>
        Brak danych okrążenie po okrążeniu dla tego wyścigu (dostępne od 1996 r.).{' '}
        <Link to={`/${season}/wyscig/${round}`}>Zobacz wyniki →</Link>
      </Empty>
    )

  const leader = stateAt(model, t)[0]
  const currentLap = Math.min(model.totalLaps, (leader?.lap ?? 0) + (leader?.done ? 0 : 1))
  const leaderCum = leader?.d.cum ?? [0]

  function seekLap(lap: number) {
    const ref = model!.drivers.find((d) => d.finalPos === '1') ?? leader.d
    const i = Math.max(0, Math.min(lap, ref.cum.length - 1))
    setT(lap <= 0 ? 0 : ref.cum[i - 1] + 0.01)
  }

  return (
    <div className="replay">
      <div className="breadcrumbs">
        <Link to="/symulacja">← Wybierz inny wyścig</Link>
        <Link to={`/${season}/wyscig/${round}`}>Wyniki końcowe →</Link>
      </div>
      {source === 'openf1' && (
        <p className="notice small">
          Świeży wyścig: dane z OpenF1 zaraz po mecie. Oficjalne wyniki i punkty pojawią się w ciągu kilku godzin.
        </p>
      )}
      <PageHeader
        kicker={`Symulacja · Sezon ${season} · Runda ${round}`}
        title={
          <>
            <Flag country={race.Circuit.Location.country} size={34} /> {raceNamePl(race.raceName)}
          </>
        }
      >
        <p className="muted">
          {race.Circuit.circuitName} · odtworzenie z czasów okrążeń (bez wideo)
          <span className="hide-sm"> · Spacja: start/pauza, ←/→: okrążenie</span>
        </p>
      </PageHeader>

      <div className="controls card">
        <button className="btn primary play" aria-label={playing ? 'Pauza' : 'Start'} onClick={() => (t >= model.duration ? (setT(0), setPlaying(true)) : setPlaying((p) => !p))}>
          <span aria-hidden>{playing ? '❚❚' : t >= model.duration ? '↺' : '▶'}</span>
          <span className="play-label">{playing ? 'Pauza' : t >= model.duration ? 'Od nowa' : 'Start'}</span>
        </button>
        <div className="scrub">
          <input
            type="range"
            min={0}
            max={model.totalLaps}
            step={1}
            value={currentLap}
            onChange={(e) => seekLap(Number(e.target.value))}
            aria-label="Okrążenie"
          />
          <div className="scrub-labels small muted">
            <span>Start</span>
            <span>
              Okrążenie <b>{currentLap}</b> / {model.totalLaps}
            </span>
            <span>Meta</span>
          </div>
        </div>
        <div className="speeds">
          {SPEEDS.map((s) => (
            <button key={s} className={s === speed ? 'active' : ''} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
        <div className="race-clock mono">
          {new Date(Math.min(t, model.duration) * 1000).toISOString().slice(11, 19)}
          <span className="muted small"> czas wyścigu</span>
        </div>
      </div>

      <div className="replay-grid">
        <section className="card tower-card">
          <div className="card-head">
            <h2>Klasyfikacja na żywo</h2>
            <span className="muted small">odstęp do lidera</span>
          </div>
          <Tower model={model} t={t} />
        </section>
        <div className="replay-side">
          <section className="card track-card">
            {liveState.status === 'ready' ? (
              <LiveTrack model={model} t={t} setup={liveState.setup} />
            ) : (
              <Track model={model} t={t} track={track} />
            )}
            <p className="muted small center">
              {liveState.status === 'ready'
                ? 'Prawdziwe pozycje bolidów i kształt toru z OpenF1 (openf1.org)'
                : liveState.status === 'loading'
                  ? 'Łączę z OpenF1, żeby pokazać prawdziwe pozycje bolidów…'
                  : track
                    ? `${track.shape.name} · pozycje liczone z czasów okrążeń`
                    : 'Brak dokładnej mapy toru w układzie z tego roku – schemat. Pozycje liczone z czasów okrążeń.'}
            </p>
          </section>
          <section className="card">
            <div className="card-head">
              <h2>Komentarz</h2>
              {leaderCum.length > 1 && <span className="muted small">Lider: {leader.d.name}</span>}
            </div>
            <Feed model={model} t={t} />
          </section>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Pozycje okrążenie po okrążeniu</h2>
          <button className="btn small" onClick={() => navigate(`/${season}/wyscig/${round}`)}>
            Tabela wyników
          </button>
        </div>
        <PositionChart model={model} lap={currentLap} />
      </section>
    </div>
  )
}
