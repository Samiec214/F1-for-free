import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getConstructorStandingsAt, getDriverStandings, getLaps, getPitStops, getRaceResults, getSchedule, getSprint } from '../api/f1'
import { Empty, ErrorBox, Flag, Loader, PageHeader } from '../components/ui'
import { useAsync } from '../hooks/useAsync'
import { fmtLap, raceDate, weekendRange } from '../lib/format'
import { OPENF1_FIRST_SEASON, getRaceControl, getStints, type OF1Stint } from '../api/openf1'
import { freshBundle } from '../api/fresh'
import type { Lap, PitStop, Race } from '../api/types'
import { of1Color } from '../lib/of1race'
import { findCircuit, pointAt, type TrackGeometry } from '../lib/circuits'
import { setupLive, type LiveSetup } from '../lib/livepos'
import { buildReplay, stateAt, type ReplayModel } from '../lib/replay'
import { teamColor } from '../lib/teams'
import { useCurrentSeason } from '../season'
import { raceNamePl, raceShortPl } from '../lib/pl'
import { compoundInfo, neutralAt, neutralWindows, type NeutralWindow } from '../lib/strategy'
import { compoundAt, fastestLapBonus, liveChampionship, racePointsNow, safetyCarPoint, seasonHasDrs, stintIndex, zonePoints, type ChampInput } from '../lib/simextras'
import { CarTelemetry, loadDrsZones } from '../lib/simdata'
import type { SimExtras } from '../components/Track3D'
import { canRun3D, youtubeHighlightsUrl } from '../lib/broadcast'
import { liveSource, mapSource, ovalSource, type P3 } from '../lib/scene3d'
import { UI_INTERVAL_MS, advanceClock } from '../lib/simclock'

// three.js trafia do osobnego chunku – ładowany dopiero, gdy ktoś włączy widok 3D
const Track3D = memo(lazy(() => import('../components/Track3D')))
const VIEW_KEY = 'pitwall:sim-view'

function hasWebGL() {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') ?? c.getContext('webgl'))
  } catch {
    return false
  }
}

/** Domyślnie 3D, chyba że brak WebGL albo słabe urządzenie (wtedy mapa 2D). Wybór użytkownika zapamiętujemy. */
function initialView(): '3d' | '2d' {
  const webgl = hasWebGL()
  if (!webgl) return '2d'
  try {
    const saved = localStorage.getItem(VIEW_KEY)
    if (saved === '3d' || saved === '2d') return saved
  } catch {
    /* tryb prywatny */
  }
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  return canRun3D({ webgl, cores: nav.hardwareConcurrency, memoryGb: nav.deviceMemory, saveData: nav.connection?.saveData }) ? '3d' : '2d'
}

function ViewToggle({ view, setView, webgl }: { view: '3d' | '2d'; setView: (v: '3d' | '2d') => void; webgl: boolean }) {
  return (
    <div className="seg view-toggle" role="group" aria-label="Widok">
      <button className={view === '3d' ? 'active' : ''} aria-pressed={view === '3d'} disabled={!webgl} onClick={() => setView('3d')} title={webgl ? '' : 'Brak WebGL'}>
        3D
      </button>
      <button className={view === '2d' ? 'active' : ''} aria-pressed={view === '2d'} onClick={() => setView('2d')}>
        Mapa 2D
      </button>
    </div>
  )
}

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
      <PageHeader kicker="Odtwarzanie okrążenie po okrążeniu" title="Symulacja wyścigu na żywo" banner="symulacja">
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
    // getRaceResults sam sięga po wstępny wynik z OpenF1, gdy Jolpica jeszcze go nie ma
    const race = await getRaceResults(season, round)
    if (!race?.Results?.length) return null
    const source = race.provisional ? ('openf1' as const) : ('jolpica' as const)
    let laps: Lap[] = []
    let pits: PitStop[] = []
    if (!race.provisional) {
      ;[laps, pits] = await Promise.all([
        getLaps(season, round, (done, total) => setProgress(done / Math.max(1, total))),
        getPitStops(season, round),
      ])
    }
    // okrążeń w Jolpica jeszcze nie ma (zdarza się kilka godzin po wynikach) – bierzemy je z OpenF1
    if (!laps.length) {
      const fresh = await freshBundle(season, round).catch(() => null)
      if (fresh?.laps.length) {
        laps = fresh.laps
        pits = fresh.pits
      }
    }
    if (!laps.length) return { race, model: null, source }
    return { race, model: buildReplay(laps, pits, race.Results, colorOf), source }
  }, [season, round])
  return { ...state, progress }
}

const colorOf = (constructorId: string) => of1Color(constructorId) ?? teamColor(constructorId)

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

interface RaceExtras {
  /** okresy SC / VSC / czerwonej flagi (OpenF1, od 2023) */
  windows: NeutralWindow[]
  /** strefy DRS – położenie wzdłuż linii toru (puste: brak danych albo sezon bez DRS) */
  zones: [number, number][]
  /** opony wg numeru kierowcy (null: brak danych) */
  stints: Map<number, OF1Stint[]> | null
  selected: string | null
}

/** Komunikaty sędziów, opony i strefy DRS – raz na wyścig, tylko gdy OpenF1 ma ten wyścig. */
function useRaceExtras(season: string, raceDate: string | undefined, model: ReplayModel | null, liveState: LiveState) {
  const setup = liveState.status === 'ready' ? liveState.setup : null
  const key = setup?.live.sessionKey
  const rc = useAsync(() => (key ? getRaceControl(key) : Promise.resolve(null)), [key])
  const st = useAsync(() => (key ? getStints(key) : Promise.resolve(null)), [key])
  const [zoneState, setZones] = useState<{ setup: LiveSetup; zones: [number, number][] } | null>(null)
  const zones = useMemo(() => (zoneState && zoneState.setup === setup ? zoneState.zones : []), [zoneState, setup])
  useEffect(() => {
    const track = setup?.live.track
    const pole = model?.drivers.find((d) => d.grid === 1)
    if (!setup || !track || !raceDate || !pole || !seasonHasDrs(season)) return
    let alive = true
    // po pierwszej paczce pozycji – żeby strefy nie opóźniały startu ruchu bolidów
    const go = () => {
      off()
      loadDrsZones(season, raceDate, pole.number, track).then(
        (z) => alive && setZones({ setup, zones: z }),
        () => {},
      )
    }
    const off = setup.live.onChange(go)
    return () => {
      alive = false
      off()
    }
  }, [setup, season, raceDate, model])
  const windows = useMemo(() => (rc.data ? neutralWindows(rc.data) : []), [rc.data])
  const stints = useMemo(() => (st.data?.length ? stintIndex(st.data) : null), [st.data])
  return useMemo(() => ({ windows, zones, stints }), [windows, zones, stints])
}

/** Telemetria wybranego kierowcy z OpenF1 – pobierana dopiero po wybraniu kierowcy. */
function useTelemetry(season: string, setup: LiveSetup | null, driverNumber: number | undefined) {
  const tel = useMemo(
    () => (setup && driverNumber ? new CarTelemetry(setup.live.sessionKey, driverNumber, setup.live.startMs, season) : null),
    [setup, driverNumber, season],
  )
  const [, bump] = useState(0)
  useEffect(() => {
    if (!tel) return
    const off = tel.onChange(() => bump((n) => n + 1))
    return () => {
      off()
    }
  }, [tel])
  return tel
}

function Bar({ v, kind }: { v: number; kind: 'gas' | 'brake' }) {
  return (
    <span className={`tel-bar ${kind}`} aria-hidden>
      <i style={{ width: `${Math.round(v)}%` }} />
    </span>
  )
}

function TelemetryPanel({ model, t, selected, setup, tel, onClose }: {
  model: ReplayModel
  t: number
  selected: string
  setup: LiveSetup | null
  tel: CarTelemetry | null
  onClose: () => void
}) {
  const d = model.drivers.find((x) => x.id === selected)
  const ms = setup ? setup.live.startMs + t * 1000 : 0
  useEffect(() => {
    if (tel && t > 0) tel.ensure(ms)
  }, [tel, Math.floor(ms / 30000)]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null
  const s = tel && t > 0 ? tel.at(ms) : null
  const status = tel ? tel.status(ms) : 'idle'
  return (
    <section className="card telemetry-card" style={{ ['--team' as string]: d.color }}>
      <div className="card-head">
        <h2>
          <span className="tel-dot" /> {d.code} · dane bolidu
        </h2>
        <button className="btn small" onClick={onClose} aria-label="Zamknij dane bolidu">
          ✕
        </button>
      </div>
      {!setup ? (
        <p className="muted small">Brak telemetrii dla tego wyścigu – OpenF1 ma dane od sezonu {OPENF1_FIRST_SEASON}.</p>
      ) : t <= 0 ? (
        <p className="muted small">Telemetria pojawi się po starcie.</p>
      ) : !s ? (
        <p className="muted small">
          {status === 'loading' || status === 'idle'
            ? 'Wczytuję telemetrię z OpenF1…'
            : status === 'error'
              ? 'Nie udało się pobrać telemetrii (limit zapytań OpenF1?). Spróbuj za chwilę.'
              : 'Brak danych w tej chwili wyścigu.'}
        </p>
      ) : (
        <div className="tel-grid">
          <div className="tel-big">
            <b className="mono">{s.speed}</b>
            <span className="muted small">km/h</span>
          </div>
          <div className="tel-big">
            <b className="mono">{s.gear === 0 ? 'N' : s.gear}</b>
            <span className="muted small">bieg</span>
          </div>
          {s.drs && (
            <div className={`tel-drs ${s.drs}`}>
              DRS <b>{s.drs === 'open' ? 'otwarty' : s.drs === 'eligible' ? 'gotowy' : 'zamknięty'}</b>
            </div>
          )}
          <div className="tel-row">
            <span className="small">Gaz</span>
            <Bar v={s.throttle} kind="gas" />
            <span className="mono small">{Math.round(s.throttle)}%</span>
          </div>
          <div className="tel-row">
            <span className="small">Hamulec</span>
            <Bar v={s.brake > 0 ? 100 : 0} kind="brake" />
            <span className="mono small">{s.brake > 0 ? 'wciśnięty' : '–'}</span>
          </div>
        </div>
      )}
      {setup && <p className="muted small tel-src">Telemetria z OpenF1 (ok. 4 próbki/s)</p>}
    </section>
  )
}

/** Klasyfikacja przed weekendem + sprint – podstawa do liczenia punktów w trakcie odtwarzania. */
function useChampInput(season: string, round: string, race: Race | undefined) {
  return useAsync(async (): Promise<ChampInput | null> => {
    if (!race?.Results?.length) return null
    const prev = String(Number(round) - 1)
    const [drv, cons, sprint] = await Promise.all([
      prev !== '0' ? getDriverStandings(season, prev).then((l) => l?.DriverStandings ?? null) : Promise.resolve([]),
      prev !== '0' ? getConstructorStandingsAt(season, prev) : Promise.resolve([]),
      Number(season) >= 2021 ? getSprint(season, round).catch(() => null) : Promise.resolve(null),
    ])
    // bez klasyfikacji po poprzedniej rundzie nie pokazujemy zmyślonej tabeli
    if (drv == null || (prev !== '0' && !drv.length)) return null
    return { season, drivers: drv, constructors: cons, sprint: sprint?.SprintResults ?? [], race: race.Results }
  }, [season, round, race])
}

const Championship = memo(function Championship({ model, t, input }: { model: ReplayModel; t: number; input: ChampInput }) {
  const [tab, setTab] = useState<'drivers' | 'teams'>('drivers')
  const [all, setAll] = useState(false)
  const cars = stateAt(model, t)
  const final = t >= model.duration
  const started = t > 0
  // kolejność w wyścigu wg identyfikatorów z wyników (mogą się różnić od Jolpica – dopasowanie po numerze)
  const byNumber = new Map(input.race.map((r) => [Number(r.number), r.Driver.driverId]))
  const order = started ? cars.filter((c) => !c.out).map((c) => byNumber.get(c.d.number) ?? c.d.id) : []
  let fastest: string | null = null
  let best = Infinity
  for (const c of cars) {
    for (let k = 1; k <= c.lap; k++) {
      const lt = c.d.lapTimes[k]
      if (lt != null && lt < best) {
        best = lt
        fastest = byNumber.get(c.d.number) ?? c.d.id
      }
    }
  }
  const pts = racePointsNow(input, order, fastest, final)
  const { drivers, constructors } = liveChampionship(input, pts, colorOf)
  const rows = tab === 'drivers' ? drivers : constructors
  const shown = all ? rows : rows.slice(0, 10)
  return (
    <section className="card champ-card">
      <div className="card-head">
        <h2>Mistrzostwa na żywo</h2>
        <div className="seg" role="group" aria-label="Klasyfikacja">
          <button className={tab === 'drivers' ? 'active' : ''} aria-pressed={tab === 'drivers'} onClick={() => setTab('drivers')}>
            Kierowcy
          </button>
          <button className={tab === 'teams' ? 'active' : ''} aria-pressed={tab === 'teams'} onClick={() => setTab('teams')}>
            Konstruktorzy
          </button>
        </div>
      </div>
      <ol className="champ-list">
        {shown.map((r, i) => {
          const moved = r.before ? r.before - (i + 1) : 0
          return (
            <li key={r.id} style={{ ['--team' as string]: r.color }}>
              <span className="c-pos mono">{i + 1}</span>
              <span className="t-bar" />
              <span className="c-name">{r.name}</span>
              <span className={`c-move small ${moved > 0 ? 'up' : moved < 0 ? 'down' : ''}`}>
                {moved ? `${moved > 0 ? '▲' : '▼'}${Math.abs(moved)}` : ''}
              </span>
              <span className="c-gain mono small">{r.gained ? `+${r.gained}` : ''}</span>
              <span className="c-pts mono">{r.points}</span>
            </li>
          )
        })}
      </ol>
      {rows.length > 10 && (
        <button className="btn small" onClick={() => setAll((a) => !a)}>
          {all ? 'Pokaż czołówkę' : `Pokaż wszystkich (${rows.length})`}
        </button>
      )}
      <p className="muted small">
        {final
          ? 'Po mecie: oficjalne punkty z wyników wyścigu.'
          : `Na żywo wg bieżącej kolejności i punktacji sezonu ${input.season}${input.sprint.length ? ' · sprint doliczony' : ''}${
              fastestLapBonus(input.season) ? ' · +1 za najszybsze okrążenie w TOP 10' : ''
            }. Ostateczne punkty mogą się różnić (kary po wyścigu).`}
      </p>
    </section>
  )
})

function LiveTrack({ model, t, setup, extras }: { model: ReplayModel; t: number; setup: LiveSetup; extras: RaceExtras }) {
  const { live, outline } = setup
  const ms = live.startMs + t * 1000
  useEffect(() => live.ensure(ms), [live, Math.floor(ms / 10000)]) // eslint-disable-line react-hooks/exhaustive-deps
  const neutral = neutralAt(extras.windows, ms)
  const cars = stateAt(model, t)
  const zonePaths = useMemo(
    () =>
      live.track
        ? extras.zones.map((z) => zonePoints(live.track!, z).map(([x, y]) => outline.toSvg(x, y)).map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' '))
        : [],
    [extras.zones, live.track, outline],
  )
  const scLeader = cars.find((c) => !c.out && !c.done)
  const scRaw = neutral === 'SC' && live.track && scLeader ? live.positionAt(scLeader.d.number, ms) : null
  const sc = scRaw ? outline.toSvg(...(safetyCarPoint(live.track!, scRaw).slice(0, 2) as [number, number])) : null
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
        {zonePaths.map((d, i) => (
          <path key={i} d={d} className="drs-zone" />
        ))}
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
            <g key={c.d.id} transform={`translate(${x},${y})`} className={`car live${idx === 0 ? ' leader' : ''}${c.d.id === extras.selected ? ' selected' : ''}`}>
              {c.d.id === extras.selected && <circle r={24} className="sel-ring" />}
              {c.inPit && <circle r={26} className="pit-ring" />}
              <circle r={idx === 0 ? 18 : 14} fill={c.d.color} className="car-dot" />
              <text y={idx === 0 ? -27 : -22} textAnchor="middle" className={`car-label${idx < 3 ? '' : ' minor'}`}>
                {c.d.code}
              </text>
            </g>
          )
        })}
        {sc && (
          <g transform={`translate(${sc[0]},${sc[1]})`} className="safety-car">
            <title>Samochód bezpieczeństwa – pozycja przybliżona</title>
            <rect x={-17} y={-11} width={34} height={22} rx={5} />
            <text y={5} textAnchor="middle">SC</text>
          </g>
        )}
      </svg>
      <div className="track-info">
        <b>{lapNo}</b>
        <span>/ {model.totalLaps} okr.</span>
      </div>
      {neutral && <div className={`neutral-badge ${neutral.toLowerCase()}`}>{NEUTRAL_LABEL[neutral]}</div>}
      {sc && <div className="sc-note">SC ≈ pozycja przybliżona</div>}
      {zonePaths.length > 0 && <div className="drs-legend">▬ strefy DRS</div>}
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

/** Mapa 2D w czasie ciągłym: podczas odtwarzania przerysowuje się co klatkę tylko ona, nie cała strona. */
function SmoothMap(props: {
  model: ReplayModel
  t: number
  tRef: RefObject<number>
  playing: boolean
  setup: LiveSetup | null
  track: TrackGeometry | null
  extras: RaceExtras
}) {
  const { model, tRef, playing, setup, track, extras } = props
  const [ft, setFt] = useState(props.t)
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const f = () => {
      setFt(tRef.current)
      raf = requestAnimationFrame(f)
    }
    raf = requestAnimationFrame(f)
    return () => cancelAnimationFrame(raf)
  }, [playing, tRef])
  const t = playing ? ft : props.t
  return setup ? <LiveTrack model={model} t={t} setup={setup} extras={extras} /> : <Track model={model} t={t} track={track} />
}

const Tower = memo(function Tower(props: {
  model: ReplayModel
  t: number
  stints: Map<number, OF1Stint[]> | null
  selected: string | null
  onSelect: (id: string | null) => void
}) {
  const { model, t, stints, selected, onSelect } = props
  const cars = stateAt(model, t)
  const order = new Map(cars.map((c, i) => [c.d.id, i]))
  return (
    <div className={`tower${stints ? ' with-tyres' : ''}`} style={{ height: model.drivers.length * ROW_H }}>
      {model.drivers.map((d) => {
        const i = order.get(d.id) ?? 0
        const c = cars[i]
        const gained = d.grid - (i + 1)
        const tyre = stints && !c.out ? compoundAt(stints.get(d.number), Math.min(model.totalLaps, c.lap + 1)) : null
        const ti = tyre ? compoundInfo(tyre) : null
        return (
          <button
            type="button"
            key={d.id}
            className={`tower-row ${c.out ? 'out' : ''} ${c.inPit ? 'pit' : ''} ${selected === d.id ? 'selected' : ''}`}
            style={{ transform: `translateY(${i * ROW_H}px)`, ['--team' as string]: d.color }}
            aria-pressed={selected === d.id}
            title="Pokaż dane bolidu"
            onClick={() => onSelect(selected === d.id ? null : d.id)}
          >
            <span className="t-pos">{c.out ? '–' : i + 1}</span>
            <span className="t-bar" />
            <span className="t-code">{d.code}</span>
            <span className="t-team muted small">{d.teamName}</span>
            {stints && (
              <span className="t-tyre" title={ti ? `Opony: ${ti.label}` : 'Brak danych o oponach'}>
                {ti ? <i style={{ ['--tyre' as string]: ti.color }}>{ti.short}</i> : <i className="none">–</i>}
              </span>
            )}
            <span className={`t-delta ${gained > 0 ? 'up' : gained < 0 ? 'down' : ''}`}>
              {!c.out && t > 0 && d.grid < 99 && gained !== 0 ? `${gained > 0 ? '▲' : '▼'}${Math.abs(gained)}` : ''}
            </span>
            <span className="t-last mono small">{c.inPit ? <b className="pit-badge">PIT</b> : fmtLap(c.lastLap)}</span>
            <span className="t-gap mono">{c.gap}</span>
          </button>
        )
      })}
    </div>
  )
})

const Feed = memo(function Feed({ model, t }: { model: ReplayModel; t: number }) {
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
})

const PositionChart = memo(function PositionChart({ model, lap }: { model: ReplayModel; lap: number }) {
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
        <ReferenceLine x={lap} stroke="#4ff0ff" strokeDasharray="4 4" />
        {model.drivers.map((d) => (
          <Line key={d.id} dataKey={d.id} name={d.code} stroke={d.color} strokeWidth={1.8} dot={false} isAnimationActive={false} connectNulls={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  )
})

export default function Replay() {
  const { season = '', round = '' } = useParams()
  const navigate = useNavigate()
  const { data, error, loading, progress } = useReplayData(season, round)
  const model = data?.model ?? null
  const liveState = useLive(season, data?.race.date, model)
  const liveSetup = liveState.status === 'ready' ? liveState.setup : null
  const raceExtras = useRaceExtras(season, data?.race.date, model, liveState)
  const champ = useChampInput(season, round, data?.race)
  const [pick, setPick] = useState<{ race: string; id: string | null }>({ race: '', id: null })
  const selected = pick.race === `${season}/${round}` ? pick.id : null
  const setSelected = useCallback((id: string | null) => setPick({ race: `${season}/${round}`, id }), [season, round])
  const selectedNumber = model?.drivers.find((d) => d.id === selected)?.number
  const tel = useTelemetry(season, liveSetup, selectedNumber)
  const extras: RaceExtras = useMemo(() => ({ ...raceExtras, selected }), [raceExtras, selected])

  // t – migawka czasu dla Reacta (~10 Hz); tRef – czas ciągły, z którego co klatkę czytają mapa i 3D
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(30)
  const tRef = useRef(0)
  const seek = useCallback((v: number) => {
    tRef.current = v
    setT(v)
  }, [])
  const onPlay = useCallback(() => setPlaying(true), [])
  const [webgl] = useState(hasWebGL)
  const [view, setViewState] = useState(initialView)
  const setView = (v: '3d' | '2d') => {
    setViewState(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* tryb prywatny */
    }
  }
  const race0 = data?.race
  const track0 = race0 ? findCircuit(race0.Circuit.Location.lat, race0.Circuit.Location.long, season, race0.raceName) : null
  const trackId = track0?.shape.id
  const scene = useMemo(() => {
    if (!model) return null
    if (liveState.status === 'ready') {
      const src = liveSource(liveState.setup, model.totalLaps)
      if (src) return src
    }
    if (liveState.status === 'loading') return null // poczekajmy na prawdziwy tor, zamiast budować scenę dwa razy
    return track0 ? mapSource(track0, model.totalLaps) : ovalSource(model.totalLaps)
  }, [model, liveState, trackId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    seek(0)
    setPlaying(false)
  }, [season, round, seek])

  // dodatki dla widoku 3D (czytane w pętli rysowania – bez przebudowy sceny)
  const extras3d = useRef<SimExtras>({})
  useEffect(() => {
    const fromRaw = scene?.kind === 'live' ? scene.fromRaw : undefined
    const track = liveSetup?.live.track
    if (!fromRaw || !track || !liveSetup || !model) {
      extras3d.current = {}
      return
    }
    const live = liveSetup.live
    const windows = raceExtras.windows
    const raw = (p: [number, number, number]): P3 => fromRaw({ x: p[0], y: p[1], z: p[2] })
    extras3d.current = {
      drsZones: raceExtras.zones.map((z) => zonePoints(track, z).map(raw)),
      scAt: (time) => {
        const ms = live.startMs + time * 1000
        if (neutralAt(windows, ms) !== 'SC') return null
        const lead = stateAt(model, time).find((c) => !c.out && !c.done)
        const p = lead && live.positionAt(lead.d.number, ms)
        return p ? raw(safetyCarPoint(track, p)) : null
      },
    }
  }, [scene, liveSetup, model, raceExtras])

  // Zegar w requestAnimationFrame poza Reactem: czas płynie ciągle (performance.now × prędkość),
  // a cała strona przerysowuje się tylko co UI_INTERVAL_MS, nie w każdej klatce.
  useEffect(() => {
    if (!playing || !model) return
    let last = performance.now()
    let published = last
    let raf = 0
    const tick = (now: number) => {
      const r = advanceClock(tRef.current, now - last, speed, model.duration + 2)
      last = now
      tRef.current = r.t
      if (r.ended) {
        setT(r.t)
        setPlaying(false)
        return
      }
      if (now - published >= UI_INTERVAL_MS) {
        published = now
        setT(r.t)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      setT(tRef.current) // po pauzie pokazujemy dokładny czas
    }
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
        const leader = stateAt(model, tRef.current)[0]
        const lapNow = leader?.lap ?? 0
        const target = Math.max(0, Math.min(model.totalLaps, lapNow + (e.code === 'ArrowRight' ? 1 : -1)))
        seek(leader.d.cum[Math.min(target, leader.d.cum.length - 1)] + 0.01)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [model, seek])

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
  const neutralNow = liveSetup ? neutralAt(raceExtras.windows, liveSetup.live.startMs + t * 1000) : null
  const currentLap = Math.min(model.totalLaps, (leader?.lap ?? 0) + (leader?.done ? 0 : 1))
  const leaderCum = leader?.d.cum ?? [0]

  function seekLap(lap: number) {
    const ref = model!.drivers.find((d) => d.finalPos === '1') ?? leader.d
    const i = Math.max(0, Math.min(lap, ref.cum.length - 1))
    seek(lap <= 0 ? 0 : ref.cum[i - 1] + 0.01)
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
        <a className="btn small yt-btn" href={youtubeHighlightsUrl(season, race.raceName)} target="_blank" rel="noopener noreferrer">
          ▶ Zobacz skrót wyścigu na YouTube
        </a>
      </PageHeader>

      <div className="controls card">
        <button className="btn primary play" aria-label={playing ? 'Pauza' : 'Start'} onClick={() => (t >= model.duration ? (seek(0), setPlaying(true)) : setPlaying((p) => !p))}>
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

      {view === '3d' && (
        <section className="card sim3d-card">
          <div className="card-head">
            <h2>Symulacja 3D</h2>
            <ViewToggle view={view} setView={setView} webgl={webgl} />
          </div>
          {scene ? (
            <Suspense fallback={<div className="sim3d-wait muted small">Wczytuję widok 3D…</div>}>
              <Track3D
                model={model}
                source={scene}
                tRef={tRef}
                live={liveState.status === 'ready' ? liveState.setup : undefined}
                season={season}
                raceTitle={`${season} ${raceNamePl(race.raceName)}`}
                raceName={race.raceName}
                playing={playing}
                onPlay={onPlay}
                extras={extras3d}
              />
              {neutralNow && (
                <div className={`neutral-badge sim3d-neutral ${neutralNow.toLowerCase()}`}>
                  {NEUTRAL_LABEL[neutralNow]}
                  {neutralNow === 'SC' && <small> · pozycja SC przybliżona</small>}
                </div>
              )}
            </Suspense>
          ) : (
            <div className="sim3d-wait muted small">Łączę z OpenF1, żeby zbudować tor w 3D z prawdziwymi wysokościami…</div>
          )}
          <p className="muted small center">
            {scene?.kind === 'live'
              ? 'Kształt i wysokości toru oraz pozycje bolidów z OpenF1 (openf1.org)'
              : scene?.kind === 'map'
                ? `${track!.shape.name} · tor płaski (brak wysokości przed 2023 r.) · pozycje z czasów okrążeń`
                : 'Brak mapy toru z tego roku – schemat. Pozycje liczone z czasów okrążeń.'}
          </p>
        </section>
      )}

      <div className="replay-grid">
        <section className="card tower-card">
          <div className="card-head">
            <h2>Klasyfikacja na żywo</h2>
            <span className="muted small">odstęp do lidera</span>
          </div>
          <Tower model={model} t={t} stints={raceExtras.stints} selected={selected} onSelect={setSelected} />
          <p className="muted small tower-hint">
            {raceExtras.stints ? 'Opony z OpenF1. ' : liveSetup ? '' : 'Opony i telemetria: wyścigi od 2023 r. (OpenF1). '}
            Kliknij kierowcę, by zobaczyć dane bolidu.
          </p>
        </section>
        <div className="replay-side">
          {view === '2d' && (
          <section className="card track-card">
            <div className="track-card-head">
              <ViewToggle view={view} setView={setView} webgl={webgl} />
            </div>
            <SmoothMap model={model} t={t} tRef={tRef} playing={playing} setup={liveState.status === 'ready' ? liveState.setup : null} track={track} extras={extras} />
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
          )}
          {selected && <TelemetryPanel model={model} t={t} selected={selected} setup={liveSetup} tel={tel} onClose={() => setSelected(null)} />}
          <section className="card">
            <div className="card-head">
              <h2>Komentarz</h2>
              {leaderCum.length > 1 && <span className="muted small">Lider: {leader.d.name}</span>}
            </div>
            <Feed model={model} t={t} />
          </section>
        </div>
      </div>

      {champ.data && <Championship model={model} t={t} input={champ.data} />}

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
