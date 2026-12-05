import { findRaceSession, getDriverLaps, getLocations, type OF1Location } from '../api/openf1'

/** Dane z OpenF1 dociągamy kawałkami po 5 minut czasu wyścigu. */
const CHUNK_MS = 5 * 60 * 1000

interface Series {
  t: number[]
  x: number[]
  y: number[]
}

/** Prawdziwe pozycje bolidów (x, y) w czasie, wczytywane z OpenF1 na bieżąco podczas odtwarzania. */
export class LivePositions {
  private chunks = new Map<number, Map<number, Series> | 'loading' | 'error'>()
  private listeners = new Set<() => void>()
  readonly sessionKey: number
  readonly startMs: number

  constructor(sessionKey: number, startMs: number) {
    this.sessionKey = sessionKey
    this.startMs = startMs
  }

  onChange(fn: () => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private chunkIndex(ms: number) {
    return Math.floor((ms - this.startMs) / CHUNK_MS)
  }

  /** Upewnia się, że mamy dane dla chwili ms (i kolejnego kawałka, żeby nie było przerw). */
  ensure(ms: number) {
    const i = this.chunkIndex(ms)
    this.load(i)
    this.load(i + 1)
  }

  isLoaded(ms: number) {
    return this.chunks.get(this.chunkIndex(ms)) instanceof Map
  }

  private load(i: number) {
    if (i < -1 || this.chunks.has(i)) return
    this.chunks.set(i, 'loading')
    const from = this.startMs + i * CHUNK_MS
    getLocations(this.sessionKey, from, from + CHUNK_MS).then(
      (rows) => {
        this.chunks.set(i, group(rows))
        this.listeners.forEach((fn) => fn())
      },
      () => {
        this.chunks.delete(i) // spróbujemy ponownie przy następnym ensure()
        this.listeners.forEach((fn) => fn())
      },
    )
  }

  /** Interpolowana pozycja bolidu w chwili ms albo null, jeśli danych jeszcze nie ma. */
  positionAt(driverNumber: number, ms: number): [number, number] | null {
    const chunk = this.chunks.get(this.chunkIndex(ms))
    if (!(chunk instanceof Map)) return null
    const s = chunk.get(driverNumber)
    if (!s || !s.t.length) return null
    let lo = 0
    let hi = s.t.length - 1
    if (ms <= s.t[0]) return [s.x[0], s.y[0]]
    if (ms >= s.t[hi]) return [s.x[hi], s.y[hi]]
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (s.t[mid] <= ms) lo = mid
      else hi = mid
    }
    const k = (ms - s.t[lo]) / (s.t[hi] - s.t[lo] || 1)
    return [s.x[lo] + (s.x[hi] - s.x[lo]) * k, s.y[lo] + (s.y[hi] - s.y[lo]) * k]
  }
}

function group(rows: OF1Location[]): Map<number, Series> {
  const m = new Map<number, Series>()
  for (const r of rows) {
    if (r.x === 0 && r.y === 0) continue // brak sygnału
    let s = m.get(r.driver_number)
    if (!s) m.set(r.driver_number, (s = { t: [], x: [], y: [] }))
    s.t.push(new Date(r.date).getTime())
    s.x.push(r.x)
    s.y.push(r.y)
  }
  for (const s of m.values()) {
    // dane zwykle są posortowane, ale dla pewności
    const idx = s.t.map((_, i) => i).sort((a, b) => s.t[a] - s.t[b])
    s.t = idx.map((i) => s.t[i])
    s.x = idx.map((i) => s.x[i])
    s.y = idx.map((i) => s.y[i])
  }
  return m
}

export interface LiveOutline {
  d: string
  w: number
  h: number
  start: [number, number]
  next: [number, number]
  /** przelicza współrzędne OpenF1 na współrzędne SVG mapy */
  toSvg: (x: number, y: number) => [number, number]
}

/** Kształt toru narysowany z prawdziwego przejazdu zwycięzcy (jedno czyste okrążenie). */
export function buildOutline(points: OF1Location[]): LiveOutline | null {
  const pts = points.filter((p) => p.x !== 0 || p.y !== 0)
  if (pts.length < 50) return null
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const s = 1000 / Math.max(maxX - minX, maxY - minY)
  const toSvg = (x: number, y: number): [number, number] => [(x - minX) * s, (maxY - y) * s]
  const svg = pts.map((p) => toSvg(p.x, p.y))
  const d = svg.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ') + ' Z'
  return { d, w: (maxX - minX) * s, h: (maxY - minY) * s, start: svg[0], next: svg[Math.min(5, svg.length - 1)], toSvg }
}

export interface LiveSetup {
  live: LivePositions
  outline: LiveOutline
}

/**
 * Przygotowuje prawdziwe pozycje dla wyścigu: znajduje sesję w OpenF1, ustala moment startu
 * (początek 2. okrążenia zwycięzcy minus czas jego 1. okrążenia) i rysuje tor z 3. okrążenia.
 */
export async function setupLive(
  season: string,
  raceDate: string,
  winnerNumber: number,
  winnerLap1Seconds: number,
): Promise<LiveSetup | null> {
  const session = await findRaceSession(season, raceDate)
  if (!session) return null
  const laps = await getDriverLaps(session.session_key, winnerNumber)
  const lap2 = laps.find((l) => l.lap_number === 2 && l.date_start)
  if (!lap2?.date_start) return null
  const startMs = new Date(lap2.date_start).getTime() - winnerLap1Seconds * 1000
  const clean = laps.find((l) => l.lap_number >= 3 && l.date_start && l.lap_duration && !l.is_pit_out_lap)
  if (!clean?.date_start || !clean.lap_duration) return null
  const from = new Date(clean.date_start).getTime()
  const pts = await getLocations(session.session_key, from, from + clean.lap_duration * 1000, winnerNumber)
  const outline = buildOutline(pts)
  if (!outline) return null
  return { live: new LivePositions(session.session_key, startMs), outline }
}
