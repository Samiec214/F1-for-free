import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  findRaceSession,
  getCarData,
  getLapsFull,
  getRaceControl,
  getStints,
  getWeather,
  type OF1Session,
} from '../api/openf1'
import type { Race, RaceResult } from '../api/types'
import { Empty, ErrorBox, Loader, Stat } from '../components/ui'
import { useAsync } from '../hooks/useAsync'
import { plural } from '../lib/format'
import {
  COMPOUND,
  compoundInfo,
  fastestLap,
  fmtLap,
  keyEvents,
  mergeTraces,
  neutralPeriods,
  stintsByDriver,
  toTrace,
  weatherSummary,
} from '../lib/strategy'
import { teamColor } from '../lib/teams'

interface Props {
  season: string
  race: Race
  results: RaceResult[]
  sprint?: boolean
}

interface DriverInfo {
  num: number
  code: string
  name: string
  color: string
  team: string
}

function useDrivers(results: RaceResult[]) {
  return useMemo(() => {
    const map = new Map<number, DriverInfo>()
    for (const r of results) {
      const num = Number(r.number)
      map.set(num, {
        num,
        code: r.Driver.code ?? r.Driver.familyName.slice(0, 3).toUpperCase(),
        name: `${r.Driver.givenName} ${r.Driver.familyName}`,
        color: teamColor(r.Constructor.constructorId),
        team: r.Constructor.name,
      })
    }
    return map
  }, [results])
}

function useSession(season: string, race: Race, sprint = false) {
  return useAsync(() => findRaceSession(season, race.date, sprint), [season, race.date, sprint])
}

const SOURCE = (
  <p className="muted small source-note">
    Dane: <a href="https://openf1.org" target="_blank" rel="noreferrer">OpenF1</a> (nieoficjalne, dostępne po zakończeniu sesji).
  </p>
)

// ───────────────────────────── Strategia ─────────────────────────────

export default function Strategy({ season, race, results, sprint }: Props) {
  const session = useSession(season, race, sprint)
  if (session.loading) return <Loader label="Łączę z OpenF1…" />
  if (session.error) return <ErrorBox error={session.error} />
  if (!session.data) return <Empty>OpenF1 nie ma jeszcze danych tej sesji.</Empty>
  return <StrategyBody session={session.data} results={results} />
}

function StrategyBody({ session, results }: { session: OF1Session; results: RaceResult[] }) {
  const key = session.session_key
  const drivers = useDrivers(results)
  const totalLaps = Math.max(1, ...results.map((r) => Number(r.laps) || 0))
  const stints = useAsync(() => getStints(key), [key])
  const rc = useAsync(() => getRaceControl(key), [key])
  const weather = useAsync(() => getWeather(key), [key])

  const neutral = rc.data ? neutralPeriods(rc.data, totalLaps) : []

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Strategia opon</h2>
          <span className="muted small">każdy pasek to jeden komplet opon</span>
        </div>
        {stints.loading ? (
          <Loader label="Pobieram stinty opon…" />
        ) : stints.error ? (
          <ErrorBox error={stints.error} />
        ) : !stints.data?.length ? (
          <Empty>Brak danych o oponach dla tej sesji.</Empty>
        ) : (
          <TyreChart stints={stints.data} results={results} drivers={drivers} totalLaps={totalLaps} neutral={neutral} />
        )}
      </section>

      <div className="insight-grid">
        <section className="card">
          <div className="card-head">
            <h2>Przebieg wyścigu</h2>
            <span className="muted small">dyrekcja wyścigu</span>
          </div>
          {rc.loading ? (
            <Loader label="Pobieram komunikaty…" />
          ) : rc.error ? (
            <ErrorBox error={rc.error} />
          ) : (
            <Timeline events={keyEvents(rc.data ?? [])} drivers={drivers} />
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Pogoda</h2>
            <span className="muted small">w trakcie sesji</span>
          </div>
          {weather.loading ? (
            <Loader label="Pobieram pogodę…" />
          ) : weather.error ? (
            <ErrorBox error={weather.error} />
          ) : (
            <Weather
              summary={weatherSummary(
                weather.data ?? [],
                new Date(session.date_start).getTime(),
                new Date(session.date_end).getTime(),
              )}
            />
          )}
        </section>
      </div>
      {SOURCE}
    </>
  )
}

function TyreChart({
  stints,
  results,
  drivers,
  totalLaps,
  neutral,
}: {
  stints: Parameters<typeof stintsByDriver>[0]
  results: RaceResult[]
  drivers: Map<number, DriverInfo>
  totalLaps: number
  neutral: ReturnType<typeof neutralPeriods>
}) {
  const byDriver = stintsByDriver(stints, totalLaps)
  const order = results.map((r) => Number(r.number)).filter((n) => byDriver.has(n))
  const pct = (lap: number) => `${((lap - 1) / totalLaps) * 100}%`
  const width = (from: number, to: number) => `${((to - from + 1) / totalLaps) * 100}%`

  // Ciekawostki
  const stops = order.map((n) => (byDriver.get(n)?.length ?? 1) - 1)
  const counts = new Map<number, number>()
  stops.forEach((s) => counts.set(s, (counts.get(s) ?? 0) + 1))
  const popular = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  let longest = { n: 0, laps: 0, compound: '' }
  for (const [n, list] of byDriver)
    for (const s of list) {
      const laps = s.lap_end - s.lap_start + 1
      if (laps > longest.laps) longest = { n, laps, compound: s.compound }
    }
  const ticks = Array.from({ length: Math.floor(totalLaps / 10) + 1 }, (_, i) => Math.max(1, i * 10))
  const used = new Set<string>(stints.map((s) => s.compound ?? ''))

  return (
    <>
      <div className="chips-row">
        {popular && (
          <span className="info-chip">
            Najczęstsza strategia: <b>{popular[0] === 0 ? 'bez postoju' : `${popular[0]} ${plural(popular[0], 'postój', 'postoje', 'postojów')}`}</b>{' '}
            ({popular[1]} {plural(popular[1], 'kierowca', 'kierowców', 'kierowców')})
          </span>
        )}
        {longest.laps > 0 && (
          <span className="info-chip">
            Najdłuższy stint: <b>{drivers.get(longest.n)?.code ?? `#${longest.n}`}</b> – {longest.laps} okr. na{' '}
            {compoundInfo(longest.compound as never).on} oponach
          </span>
        )}
        {neutral.length > 0 && (
          <span className="info-chip">
            Neutralizacje:{' '}
            <b>
              {neutral
                .map((p) => `${p.kind === 'RED' ? 'czerwona flaga' : p.kind} (okr. ${p.from}${p.to > p.from ? `–${p.to}` : ''})`)
                .join(', ')}
            </b>
          </span>
        )}
      </div>

      <div className="tyre-chart">
        <div className="tyre-axis">
          <span />
          <div className="tyre-track">
            {ticks.map((t) => (
              <span key={t} style={{ left: pct(t) }}>
                {t}
              </span>
            ))}
          </div>
          <span />
        </div>
        <div className="tyre-rows">
          <div className="tyre-neutral-layer">
            {neutral.map((p, i) => (
              <span
                key={i}
                className={`neutral ${p.kind.toLowerCase()}`}
                style={{ left: pct(p.from), width: width(p.from, p.to) }}
                title={`${p.kind === 'RED' ? 'Czerwona flaga' : p.kind === 'SC' ? 'Samochód bezpieczeństwa' : 'Wirtualny samochód bezpieczeństwa'}: okr. ${p.from}–${p.to}`}
              >
                {p.kind === 'RED' ? '🟥' : p.kind}
              </span>
            ))}
          </div>
          {order.map((n, i) => {
            const d = drivers.get(n)
            const list = byDriver.get(n) ?? []
            return (
              <div className="tyre-row" key={n} style={{ ['--team' as string]: d?.color }}>
                <span className="tyre-code" title={d?.name}>
                  <small>{i + 1}</small> {d?.code ?? `#${n}`}
                </span>
                <div className="tyre-track">
                  {list.map((s) => {
                    const c = compoundInfo(s.compound)
                    const laps = s.lap_end - s.lap_start + 1
                    return (
                      <span
                        key={s.stint_number}
                        className={`stint ${s.tyre_age_at_start > 0 ? 'used' : ''}`}
                        style={{ left: pct(s.lap_start), width: width(s.lap_start, s.lap_end), ['--c' as string]: c.color }}
                        title={`${d?.code ?? n}: ${c.label}, okr. ${s.lap_start}–${s.lap_end} (${laps} okr.)${s.tyre_age_at_start > 0 ? `, używane – ${s.tyre_age_at_start} okr. wcześniej` : ', nowe'}`}
                      >
                        {laps >= totalLaps * 0.06 ? c.short : ''}
                      </span>
                    )
                  })}
                </div>
                <span className="tyre-stops">{list.length - 1}×</span>
              </div>
            )
          })}
        </div>
      </div>
      <div className="tyre-legend">
        {Object.entries(COMPOUND)
          .filter(([k]) => used.has(k))
          .map(([k, c]) => (
            <span key={k}>
              <i style={{ background: c.color }} /> {c.label}
            </span>
          ))}
        <span>
          <i className="used-swatch" /> używane wcześniej
        </span>
        <span className="muted">kolumna po prawej: liczba postojów</span>
      </div>
    </>
  )
}

const EVENT_ICON: Record<string, string> = { sc: '🚗', vsc: '🟡', red: '🟥', finish: '🏁', penalty: '⚖️', dsq: '⛔' }

function Timeline({ events, drivers }: { events: ReturnType<typeof keyEvents>; drivers: Map<number, DriverInfo> }) {
  if (!events.length) return <Empty>Spokojny wyścig – bez neutralizacji i kar.</Empty>
  return (
    <ol className="race-timeline">
      {events.map((e, i) => {
        const d = e.driver != null ? drivers.get(e.driver) : undefined
        return (
          <li key={i} className={`ev ${e.kind}`}>
            <span className="ev-lap">{e.lap ? `okr. ${e.lap}` : '–'}</span>
            <span className="ev-icon">{EVENT_ICON[e.kind]}</span>
            <div>
              <strong>
                {e.label}
                {d && (
                  <span className="ev-driver" style={{ ['--team' as string]: d.color }}>
                    {d.code}
                  </span>
                )}
              </strong>
              {(e.kind === 'penalty' || e.kind === 'dsq') && <div className="muted small">{e.text}</div>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function Weather({ summary }: { summary: ReturnType<typeof weatherSummary> }) {
  if (!summary) return <Empty>Brak danych pogodowych.</Empty>
  const r = (x: [number, number]) => (Math.round(x[0]) === Math.round(x[1]) ? `${Math.round(x[0])}°` : `${Math.round(x[0])}–${Math.round(x[1])}°`)
  return (
    <>
      <div className="stats-row weather-stats">
        <Stat label="Powietrze" value={r(summary.air)} />
        <Stat label="Asfalt" value={r(summary.track)} />
        <Stat label="Wilgotność" value={`${summary.humidity}%`} />
        <Stat label="Wiatr (maks.)" value={`${summary.wind.toFixed(1)} m/s`} />
        <Stat label="Opady" value={summary.rain ? '🌧️ Tak' : '☀️ Nie'} accent={summary.rain} />
      </div>
      {summary.points.length > 2 && (
        <div className="chart">
          <ResponsiveContainer width="100%" height={170}>
            <LineChart data={summary.points} margin={{ top: 14, right: 12, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis dataKey="t" stroke="#7d828c" tickLine={false} fontSize={11} tickFormatter={(t) => `${t}′`} />
              <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={11} domain={[(m: number) => Math.floor(m - 2), (m: number) => Math.ceil(m + 2)]} unit="°" />
              <Tooltip
                contentStyle={{ background: '#15161c', border: '1px solid #2a2c35', borderRadius: 10 }}
                labelFormatter={(t) => `${t}. minuta sesji`}
                formatter={(v) => `${Number(v).toFixed(1)}°C`}
              />
              <Line dataKey="track" name="Asfalt" stroke="#ff8a3d" dot={false} strokeWidth={2} />
              <Line dataKey="air" name="Powietrze" stroke="#5ab0ff" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </>
  )
}

// ───────────────────────────── Telemetria ─────────────────────────────

export function Telemetry({ season, race, results, sprint }: Props) {
  const session = useSession(season, race, sprint)
  const drivers = useDrivers(results)
  const fastestHolder = results.find((r) => r.FastestLap?.rank === '1') ?? results[0]
  const [a, setA] = useState<number>(Number(fastestHolder?.number))
  const [b, setB] = useState<number | 0>(Number(results.find((r) => r !== fastestHolder)?.number ?? 0))

  if (session.loading) return <Loader label="Łączę z OpenF1…" />
  if (session.error) return <ErrorBox error={session.error} />
  if (!session.data) return <Empty>OpenF1 nie ma jeszcze danych tej sesji.</Empty>

  const options = results.map((r) => drivers.get(Number(r.number))!).filter(Boolean)
  return (
    <section className="card">
      <div className="card-head telemetry-head">
        <h2>Telemetria najszybszego okrążenia</h2>
        <div className="telemetry-pickers">
          <DriverSelect value={a} onChange={setA} options={options} />
          <span className="muted">vs</span>
          <DriverSelect value={b} onChange={setB} options={options} allowNone />
        </div>
      </div>
      <TelemetryBody key={`${a}-${b}`} sessionKey={session.data.session_key} a={drivers.get(a)} b={b ? drivers.get(b) : undefined} />
      {SOURCE}
    </section>
  )
}

function DriverSelect({
  value,
  onChange,
  options,
  allowNone,
}: {
  value: number
  onChange: (n: number) => void
  options: DriverInfo[]
  allowNone?: boolean
}) {
  const cur = options.find((o) => o.num === value)
  return (
    <select className="driver-select" value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ ['--team' as string]: cur?.color ?? '#555' }}>
      {allowNone && <option value={0}>— bez porównania —</option>}
      {options.map((o) => (
        <option key={o.num} value={o.num}>
          {o.code} · {o.name}
        </option>
      ))}
    </select>
  )
}

async function loadLap(sessionKey: number, num: number) {
  const laps = await getLapsFull(sessionKey, num)
  const lap = fastestLap(laps)
  if (!lap) return null
  const start = new Date(lap.date_start!).getTime()
  const data = await getCarData(sessionKey, num, start, start + lap.lap_duration! * 1000 + 300)
  return { lap, trace: toTrace(data) }
}

function TelemetryBody({ sessionKey, a, b }: { sessionKey: number; a?: DriverInfo; b?: DriverInfo }) {
  const state = useAsync(async () => {
    const la = a ? await loadLap(sessionKey, a.num) : null
    const lb = b ? await loadLap(sessionKey, b.num) : null
    return { la, lb }
  }, [sessionKey, a?.num, b?.num])

  if (state.loading) return <Loader label="Pobieram telemetrię (to chwilę trwa – darmowe API ma limit zapytań)…" />
  if (state.error) return <ErrorBox error={state.error} />
  const { la, lb } = state.data!
  if (!la?.trace.length) return <Empty>Brak telemetrii dla tego kierowcy.</Empty>

  const colorB = b && a && b.color === a.color ? '#ffffff' : (b?.color ?? '#fff')
  const rows = mergeTraces(la.trace, lb?.trace.length ? lb.trace : null)
  const hasB = !!lb?.trace.length
  const delta = hasB ? la.lap.lap_duration! - lb!.lap.lap_duration! : 0
  const maxA = Math.max(...la.trace.map((p) => p.speed))
  const maxB = hasB ? Math.max(...lb!.trace.map((p) => p.speed)) : 0
  const fullThrottle = (t: typeof la.trace) => Math.round((t.filter((p) => p.throttle >= 98).length / t.length) * 100)

  const common = {
    data: rows,
    syncId: 'tele',
    margin: { top: 6, right: 12, bottom: 0, left: -12 },
  }
  const xAxis = (show: boolean) => (
    <XAxis
      dataKey="d"
      type="number"
      domain={[0, 'dataMax']}
      stroke="#7d828c"
      tickLine={false}
      fontSize={11}
      hide={!show}
      tickFormatter={(d) => `${(d / 1000).toFixed(1)} km`}
    />
  )
  const tip = (
    <Tooltip
      contentStyle={{ background: '#15161c', border: '1px solid #2a2c35', borderRadius: 10 }}
      labelFormatter={(d) => `${(Number(d) / 1000).toFixed(2)} km`}
    />
  )

  return (
    <>
      <div className="lap-compare">
        <LapCard d={a!} lap={la.lap} color={a!.color} max={maxA} full={fullThrottle(la.trace)} line="linia ciągła" />
        {hasB && <LapCard d={b!} lap={lb!.lap} color={colorB} max={maxB} full={fullThrottle(lb!.trace)} line="linia przerywana" />}
        {hasB && (
          <div className="lap-delta">
            <span className="muted small">Różnica</span>
            <b>{delta === 0 ? 'równo' : `${delta < 0 ? a!.code : b!.code} szybszy o ${Math.abs(delta).toFixed(3)} s`}</b>
          </div>
        )}
      </div>

      <div className="tele-charts">
        <h3>Prędkość (km/h)</h3>
        <ResponsiveContainer width="100%" height={240}>
          <LineChart {...common}>
            <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
            {xAxis(false)}
            <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={11} domain={[50, 'dataMax + 10']} />
            {tip}
            <Line dataKey="aSpeed" name={a!.code} stroke={a!.color} dot={false} strokeWidth={2} isAnimationActive={false} />
            {hasB && <Line dataKey="bSpeed" name={b!.code} stroke={colorB} dot={false} strokeWidth={2} strokeDasharray="5 3" isAnimationActive={false} />}
          </LineChart>
        </ResponsiveContainer>
        {hasB && (
          <>
            <h3>
              Różnica czasu (s) · nad zerem: {a!.code} traci, pod zerem: {a!.code} zyskuje do {b!.code}
            </h3>
            <ResponsiveContainer width="100%" height={130}>
              <LineChart {...common}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                {xAxis(false)}
                <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={11} tickFormatter={(v) => Number(v).toFixed(1)} />
                <ReferenceLine y={0} stroke="#7d828c" />
                {tip}
                <Line dataKey="delta" name={`${a!.code} vs ${b!.code} (s)`} stroke="#c9a7ff" dot={false} strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </>
        )}
        <h3>Gaz (%)</h3>
        <ResponsiveContainer width="100%" height={110}>
          <LineChart {...common}>
            {xAxis(false)}
            <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={11} domain={[0, 100]} ticks={[0, 50, 100]} />
            {tip}
            <Line dataKey="aThrottle" name={`${a!.code} gaz`} stroke={a!.color} dot={false} strokeWidth={1.6} isAnimationActive={false} />
            {hasB && <Line dataKey="bThrottle" name={`${b!.code} gaz`} stroke={colorB} dot={false} strokeWidth={1.6} strokeDasharray="5 3" isAnimationActive={false} />}
          </LineChart>
        </ResponsiveContainer>
        <h3>Hamulec</h3>
        <ResponsiveContainer width="100%" height={70}>
          <LineChart {...common}>
            {xAxis(false)}
            <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={11} domain={[0, 100]} ticks={[]} />
            {tip}
            <Line type="stepAfter" dataKey="aBrake" name={`${a!.code} hamulec`} stroke={a!.color} dot={false} strokeWidth={1.6} isAnimationActive={false} />
            {hasB && <Line type="stepAfter" dataKey="bBrake" name={`${b!.code} hamulec`} stroke={colorB} dot={false} strokeWidth={1.6} strokeDasharray="5 3" isAnimationActive={false} />}
          </LineChart>
        </ResponsiveContainer>
        <h3>Bieg</h3>
        <ResponsiveContainer width="100%" height={120}>
          <LineChart {...common}>
            {xAxis(true)}
            <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={11} domain={[1, 8]} ticks={[2, 4, 6, 8]} />
            {tip}
            <Line type="stepAfter" dataKey="aGear" name={`${a!.code} bieg`} stroke={a!.color} dot={false} strokeWidth={1.6} isAnimationActive={false} />
            {hasB && <Line type="stepAfter" dataKey="bGear" name={`${b!.code} bieg`} stroke={colorB} dot={false} strokeWidth={1.6} strokeDasharray="5 3" isAnimationActive={false} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="muted small">
        Dystans liczony z prędkości, więc może się nieco różnić od długości toru. Próbki co ok. 0,27 s.
      </p>
    </>
  )
}

function LapCard({
  d,
  lap,
  color,
  max,
  full,
  line,
}: {
  d: DriverInfo
  lap: Awaited<ReturnType<typeof getLapsFull>>[number]
  color: string
  max: number
  full: number
  line: string
}) {
  return (
    <div className="lap-card" style={{ ['--team' as string]: color }}>
      <div className="lap-card-top">
        <b>{d.code}</b> <span className="muted small">{d.team} · okr. {lap.lap_number} · {line}</span>
      </div>
      <div className="lap-time">{fmtLap(lap.lap_duration)}</div>
      <div className="lap-sectors">
        <span>S1 {fmtLap(lap.duration_sector_1)}</span>
        <span>S2 {fmtLap(lap.duration_sector_2)}</span>
        <span>S3 {fmtLap(lap.duration_sector_3)}</span>
      </div>
      <div className="lap-sectors muted">
        <span>V-max {Math.round(max)} km/h</span>
        {lap.st_speed && <span>pułapka {lap.st_speed} km/h</span>}
        <span>pełny gaz {full}%</span>
      </div>
    </div>
  )
}
