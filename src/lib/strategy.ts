import type { Compound, OF1CarData, OF1LapFull, OF1RaceControl, OF1Stint, OF1Weather } from '../api/openf1'

export const COMPOUND: Record<string, { label: string; on: string; short: string; color: string }> = {
  SOFT: { label: 'Miękkie', on: 'miękkich', short: 'S', color: '#ff3b3b' },
  MEDIUM: { label: 'Pośrednie', on: 'pośrednich', short: 'M', color: '#ffd12e' },
  HARD: { label: 'Twarde', on: 'twardych', short: 'H', color: '#f0f0f0' },
  INTERMEDIATE: { label: 'Przejściowe', on: 'przejściowych', short: 'I', color: '#3bc45a' },
  WET: { label: 'Deszczowe', on: 'deszczowych', short: 'W', color: '#2f7cff' },
}
export const compoundInfo = (c: Compound | null) =>
  COMPOUND[c ?? ''] ?? { label: 'Nieznane', on: 'nieznanych', short: '?', color: '#666' }

export interface StintFull {
  driver_number: number
  stint_number: number
  lap_start: number
  lap_end: number
  compound: Compound
  tyre_age_at_start: number
}

/** Stinty pogrupowane po numerze kierowcy, posortowane, z uzupełnionymi okrążeniami. */
export function stintsByDriver(stints: OF1Stint[], totalLaps: number): Map<number, StintFull[]> {
  const map = new Map<number, OF1Stint[]>()
  for (const s of stints) {
    if (!map.has(s.driver_number)) map.set(s.driver_number, [])
    map.get(s.driver_number)!.push(s)
  }
  const out = new Map<number, StintFull[]>()
  for (const [n, list] of map) {
    list.sort((a, b) => a.stint_number - b.stint_number)
    const fixed = list.map((s, i) => ({
      ...s,
      lap_start: s.lap_start ?? (i ? (list[i - 1].lap_end ?? 0) + 1 : 1),
      lap_end: s.lap_end ?? list[i + 1]?.lap_start ?? totalLaps,
      compound: s.compound ?? 'UNKNOWN',
      tyre_age_at_start: s.tyre_age_at_start ?? 0,
    })) as StintFull[]
    out.set(n, fixed)
  }
  return out
}

export type NeutralKind = 'SC' | 'VSC' | 'RED'
export interface Neutral {
  kind: NeutralKind
  from: number
  to: number
}

/** Okresy neutralizacji (safety car, VSC, czerwona flaga) w okrążeniach. */
export function neutralPeriods(rc: OF1RaceControl[], totalLaps: number): Neutral[] {
  const sorted = [...rc].sort((a, b) => a.date.localeCompare(b.date))
  const out: Neutral[] = []
  const open: Partial<Record<NeutralKind, number>> = {}
  let lap = 1
  const close = (k: NeutralKind, at: number) => {
    if (open[k] != null) {
      out.push({ kind: k, from: open[k]!, to: Math.max(open[k]!, at) })
      delete open[k]
    }
  }
  for (const m of sorted) {
    if (m.lap_number) lap = m.lap_number
    const msg = m.message.toUpperCase()
    if (msg.startsWith('VIRTUAL SAFETY CAR DEPLOYED')) open.VSC ??= lap
    else if (msg.startsWith('VIRTUAL SAFETY CAR ENDING')) close('VSC', lap)
    else if (msg.startsWith('SAFETY CAR DEPLOYED')) open.SC ??= lap
    else if (msg.startsWith('SAFETY CAR IN THIS LAP')) close('SC', lap)
    else if (m.flag === 'RED' && m.scope === 'Track') open.RED ??= lap
    else if ((m.flag === 'GREEN' || m.flag === 'CLEAR') && m.scope === 'Track') close('RED', lap)
  }
  for (const k of Object.keys(open) as NeutralKind[]) close(k, totalLaps)
  return out.sort((a, b) => a.from - b.from)
}

/** Neutralizacje w czasie rzeczywistym (ms) – do kolorowania toru w symulacji. */
export interface NeutralWindow {
  kind: NeutralKind
  from: number
  to: number
}

export function neutralWindows(rc: OF1RaceControl[], endMs = Infinity): NeutralWindow[] {
  const sorted = [...rc].sort((a, b) => a.date.localeCompare(b.date))
  const out: NeutralWindow[] = []
  const open: Partial<Record<NeutralKind, number>> = {}
  const close = (k: NeutralKind, at: number) => {
    if (open[k] != null) {
      out.push({ kind: k, from: open[k]!, to: at })
      delete open[k]
    }
  }
  for (const m of sorted) {
    const at = new Date(m.date).getTime()
    const msg = m.message.toUpperCase()
    if (msg.startsWith('VIRTUAL SAFETY CAR DEPLOYED')) open.VSC ??= at
    else if (msg.startsWith('VIRTUAL SAFETY CAR ENDING')) close('VSC', at)
    else if (msg.startsWith('SAFETY CAR DEPLOYED')) open.SC ??= at
    else if (msg.startsWith('SAFETY CAR IN THIS LAP')) close('SC', at)
    else if (m.flag === 'RED' && m.scope === 'Track') open.RED ??= at
    else if ((m.flag === 'GREEN' || m.flag === 'CLEAR') && m.scope === 'Track') {
      close('RED', at)
      // zielona flaga po SC/VSC też kończy neutralizację
      close('SC', at)
      close('VSC', at)
    }
  }
  for (const k of Object.keys(open) as NeutralKind[]) close(k, endMs)
  return out.sort((a, b) => a.from - b.from)
}

/** Która neutralizacja trwa w danej chwili (czerwona flaga ma pierwszeństwo). */
export function neutralAt(w: NeutralWindow[], ms: number): NeutralKind | null {
  const now = w.filter((x) => ms >= x.from && ms < x.to).map((x) => x.kind)
  return now.includes('RED') ? 'RED' : now.includes('SC') ? 'SC' : now.includes('VSC') ? 'VSC' : null
}

export interface KeyEvent {
  lap: number | null
  date: string
  kind: 'sc' | 'vsc' | 'red' | 'finish' | 'penalty' | 'dsq'
  label: string
  text: string
  driver: number | null
}

/** Najważniejsze komunikaty dyrekcji wyścigu, z polskim opisem. */
export function keyEvents(rc: OF1RaceControl[]): KeyEvent[] {
  const out: KeyEvent[] = []
  for (const m of [...rc].sort((a, b) => a.date.localeCompare(b.date))) {
    const msg = m.message.toUpperCase()
    const base = { lap: m.lap_number, date: m.date, driver: m.driver_number, text: m.message }
    if (msg.startsWith('VIRTUAL SAFETY CAR DEPLOYED')) out.push({ ...base, kind: 'vsc', label: 'Wirtualny samochód bezpieczeństwa' })
    else if (msg.startsWith('VIRTUAL SAFETY CAR ENDING')) out.push({ ...base, kind: 'vsc', label: 'Koniec VSC' })
    else if (msg.startsWith('SAFETY CAR DEPLOYED')) out.push({ ...base, kind: 'sc', label: 'Samochód bezpieczeństwa na torze' })
    else if (msg.startsWith('SAFETY CAR IN THIS LAP')) out.push({ ...base, kind: 'sc', label: 'Samochód bezpieczeństwa zjeżdża' })
    else if (m.flag === 'RED' && m.scope === 'Track') out.push({ ...base, kind: 'red', label: 'Czerwona flaga – wyścig przerwany' })
    else if (m.flag === 'CHEQUERED') out.push({ ...base, kind: 'finish', label: 'Flaga w szachownicę' })
    else if (/DISQUALIFIED/.test(msg)) out.push({ ...base, kind: 'dsq', label: 'Dyskwalifikacja' })
    else if (/PENALTY/.test(msg) && !/NO FURTHER|NO PENALTY|SERVED/.test(msg)) out.push({ ...base, kind: 'penalty', label: 'Kara' })
  }
  // tylko pierwsza flaga w szachownicę
  const fin = out.findIndex((e) => e.kind === 'finish')
  return out.filter((e, i) => e.kind !== 'finish' || i === fin)
}

export interface WeatherSummary {
  air: [number, number]
  track: [number, number]
  humidity: number
  wind: number
  rain: boolean
  points: { t: number; air: number; track: number; rain: number }[]
}

export function weatherSummary(w: OF1Weather[], fromMs?: number, toMs?: number): WeatherSummary | null {
  const list = w.filter((x) => {
    // czujniki czasem zwracają 0 – pomijamy takie próbki
    if (!(x.air_temperature > 0) || !(x.track_temperature > 0)) return false
    const t = new Date(x.date).getTime()
    return (fromMs == null || t >= fromMs) && (toMs == null || t <= toMs)
  })
  const src = list.length ? list : w.filter((x) => x.air_temperature > 0 && x.track_temperature > 0)
  if (!src.length) return null
  const range = (k: 'air_temperature' | 'track_temperature'): [number, number] => [
    Math.min(...src.map((x) => x[k])),
    Math.max(...src.map((x) => x[k])),
  ]
  const t0 = new Date(src[0].date).getTime()
  return {
    air: range('air_temperature'),
    track: range('track_temperature'),
    humidity: Math.round(src.reduce((a, x) => a + x.humidity, 0) / src.length),
    wind: Math.max(...src.map((x) => x.wind_speed)),
    rain: src.some((x) => x.rainfall > 0),
    points: src.map((x) => ({
      t: Math.round((new Date(x.date).getTime() - t0) / 60000),
      air: x.air_temperature,
      track: x.track_temperature,
      rain: x.rainfall,
    })),
  }
}

/** Najszybsze pełne okrążenie (bez okrążenia wyjazdowego z boksu). */
export function fastestLap(laps: OF1LapFull[]): OF1LapFull | null {
  let best: OF1LapFull | null = null
  for (const l of laps) {
    if (!l.lap_duration || !l.date_start || l.is_pit_out_lap) continue
    if (!best || l.lap_duration < best.lap_duration!) best = l
  }
  return best
}

export interface TracePoint {
  d: number // metry od początku okrążenia
  t: number // sekundy od początku okrążenia
  speed: number
  throttle: number
  brake: number
  gear: number
  drs: boolean
}

/** Zamienia próbki telemetrii na przebieg w funkcji przejechanego dystansu. */
export function toTrace(data: OF1CarData[]): TracePoint[] {
  const sorted = [...data].sort((a, b) => a.date.localeCompare(b.date))
  const out: TracePoint[] = []
  let d = 0
  let prevT = 0
  let prevV = 0
  const t0 = sorted.length ? new Date(sorted[0].date).getTime() : 0
  sorted.forEach((s, i) => {
    const t = new Date(s.date).getTime()
    if (i) d += (((prevV + s.speed) / 2) * (t - prevT)) / 3600 // km/h * ms → m
    prevT = t
    prevV = s.speed
    out.push({
      d: Math.round(d),
      t: (t - t0) / 1000,
      speed: s.speed,
      throttle: Math.min(100, Math.max(0, s.throttle)),
      brake: s.brake > 0 ? 100 : 0,
      gear: s.n_gear,
      drs: (s.drs ?? 0) >= 10,
    })
  })
  return out
}

/** Łączy dwa przebiegi na wspólnej siatce dystansu (do wykresu porównawczego). */
export function mergeTraces(a: TracePoint[], b: TracePoint[] | null, step = 10) {
  const len = Math.max(a.at(-1)?.d ?? 0, b?.at(-1)?.d ?? 0)
  const at = (tr: TracePoint[], d: number) => {
    let lo = 0
    let hi = tr.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (tr[mid].d < d) lo = mid + 1
      else hi = mid
    }
    return tr[lo]
  }
  /** czas w danym miejscu okrążenia – interpolacja między próbkami (gładsza różnica czasu) */
  const timeAt = (tr: TracePoint[], d: number) => {
    const i = tr.indexOf(at(tr, d))
    if (i <= 0) return tr[0].t
    const p = tr[i - 1]
    const q = tr[i]
    return q.d === p.d ? q.t : p.t + ((q.t - p.t) * (d - p.d)) / (q.d - p.d)
  }
  const rows: Record<string, number>[] = []
  for (let d = 0; d <= len; d += step) {
    const row: Record<string, number> = { d }
    const pa = a.length && d <= a.at(-1)!.d ? at(a, d) : null
    if (pa) Object.assign(row, { aSpeed: pa.speed, aThrottle: pa.throttle, aBrake: pa.brake, aGear: pa.gear })
    const pb = b?.length && d <= b.at(-1)!.d ? at(b, d) : null
    if (pb) Object.assign(row, { bSpeed: pb.speed, bThrottle: pb.throttle, bBrake: pb.brake, bGear: pb.gear })
    // dodatnia wartość = kierowca A traci do B w tym miejscu okrążenia
    if (pa && pb) row.delta = Math.round((timeAt(a, d) - timeAt(b!, d)) * 1000) / 1000
    rows.push(row)
  }
  return rows
}

export function fmtLap(sec: number | null | undefined) {
  if (sec == null) return '–'
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return m ? `${m}:${s.toFixed(3).padStart(6, '0')}` : s.toFixed(3)
}
