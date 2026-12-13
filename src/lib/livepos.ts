import { hermite } from './simclock'
import { findRaceSession, getDriverLaps, getLocations, type OF1Location } from '../api/openf1'

/** Dane z OpenF1 dociągamy kawałkami po 5 minut czasu wyścigu. */
const CHUNK_MS = 5 * 60 * 1000

interface Series {
  t: number[]
  x: number[]
  y: number[]
  /** wysokość (OpenF1 podaje z; 0 gdy brak) */
  z: number[]
  /** położenie wzdłuż toru (rzut na linię toru) i odległość od niej – liczone, gdy znamy tor */
  s?: number[]
  off?: number[]
}

/** Dalej niż tyle (jednostki OpenF1, ok. dm) od linii toru = aleja serwisowa / garaż – bez przyciągania. */
const OFF_TRACK = 300
/** Wynik szukania w pobliżu przyjmujemy, gdy jest tak blisko linii (jednostki OpenF1). */
const NEAR_OK = 60

/** Linia toru w układzie OpenF1 z długością narastającą – pozwala przesuwać kropki wzdłuż toru. */
export class TrackPath {
  readonly x: number[]
  readonly y: number[]
  readonly z: number[]
  readonly cum: number[]
  readonly len: number

  constructor(points: { x: number; y: number; z?: number }[]) {
    this.x = points.map((p) => p.x)
    this.y = points.map((p) => p.y)
    this.z = points.map((p) => p.z ?? 0)
    this.cum = [0]
    for (let i = 1; i <= this.x.length; i++) {
      const j = i % this.x.length // zamknięta pętla
      this.cum.push(this.cum[i - 1] + Math.hypot(this.x[j] - this.x[i - 1], this.y[j] - this.y[i - 1]))
    }
    this.len = this.cum[this.cum.length - 1] || 1
  }

  /** Rzut punktu na linię toru: [położenie wzdłuż toru, odległość od linii]. */
  project(px: number, py: number): [number, number] {
    const n = this.x.length
    let best = Infinity
    let bestS = 0
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const ax = this.x[i]
      const ay = this.y[i]
      const dx = this.x[j] - ax
      const dy = this.y[j] - ay
      const l2 = dx * dx + dy * dy || 1
      const k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
      const qx = ax + dx * k
      const qy = ay + dy * k
      const d2 = (px - qx) ** 2 + (py - qy) ** 2
      if (d2 < best) {
        best = d2
        bestS = this.cum[i] + (this.cum[i + 1] - this.cum[i]) * k
      }
    }
    return [bestS, Math.sqrt(best)]
  }

  /**
   * Jak project, ale szuka tylko w pobliżu odcinka `hint` (poprzednia próbka tego samego bolidu).
   * Kolejne próbki leżą kilka odcinków dalej, więc to zamiast pełnego przeszukania toru
   * (tysiące razy szybciej przy wczytywaniu paczek pozycji). Gdy wynik jest daleko od linii –
   * pełne przeszukanie. Zwraca [położenie, odległość, odcinek].
   */
  projectNear(px: number, py: number, hint: number, window = 12): [number, number, number] {
    const n = this.x.length
    if (hint >= 0 && n > window * 2) {
      const r = this.scan(px, py, hint - window, hint + window)
      if (r[1] < NEAR_OK) return r
    }
    return this.scan(px, py, 0, n - 1)
  }

  private scan(px: number, py: number, from: number, to: number): [number, number, number] {
    const n = this.x.length
    let best = Infinity
    let bestS = 0
    let bestI = 0
    for (let q = from; q <= to; q++) {
      const i = ((q % n) + n) % n
      const j = (i + 1) % n
      const ax = this.x[i]
      const ay = this.y[i]
      const dx = this.x[j] - ax
      const dy = this.y[j] - ay
      const l2 = dx * dx + dy * dy || 1
      const k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
      const qx = ax + dx * k - px
      const qy = ay + dy * k - py
      const d2 = qx * qx + qy * qy
      if (d2 < best) {
        best = d2
        bestS = this.cum[i] + (this.cum[i + 1] - this.cum[i]) * k
        bestI = i
      }
    }
    return [bestS, Math.sqrt(best), bestI]
  }

  /** Punkt na torze w danym położeniu (z zawinięciem okrążenia). */
  pointAt(sPos: number): [number, number] {
    const s = ((sPos % this.len) + this.len) % this.len
    let lo = 0
    let hi = this.cum.length - 1
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (this.cum[mid] <= s) lo = mid
      else hi = mid
    }
    const j = (lo + 1) % this.x.length
    const k = (s - this.cum[lo]) / (this.cum[lo + 1] - this.cum[lo] || 1)
    return [this.x[lo] + (this.x[j] - this.x[lo]) * k, this.y[lo] + (this.y[j] - this.y[lo]) * k]
  }

  /** Wysokość toru w danym położeniu (interpolowana). */
  heightAt(sPos: number): number {
    const s = ((sPos % this.len) + this.len) % this.len
    let lo = 0
    let hi = this.cum.length - 1
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (this.cum[mid] <= s) lo = mid
      else hi = mid
    }
    const j = (lo + 1) % this.z.length
    const k = (s - this.cum[lo]) / (this.cum[lo + 1] - this.cum[lo] || 1)
    return this.z[lo] + (this.z[j] - this.z[lo]) * k
  }

  /** Najkrótsza różnica położeń na pętli (do przodu lub do tyłu). */
  delta(from: number, to: number) {
    let d = to - from
    if (d > this.len / 2) d -= this.len
    if (d < -this.len / 2) d += this.len
    return d
  }
}

/** Prawdziwe pozycje bolidów (x, y) w czasie, wczytywane z OpenF1 na bieżąco podczas odtwarzania. */
export class LivePositions {
  private chunks = new Map<number, Map<number, Series> | 'loading' | 'error'>()
  private listeners = new Set<() => void>()
  readonly sessionKey: number
  readonly startMs: number
  readonly track?: TrackPath

  constructor(sessionKey: number, startMs: number, track?: TrackPath) {
    this.sessionKey = sessionKey
    this.startMs = startMs
    this.track = track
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
    // przy szybkim odtwarzaniu paczka mija w kilka sekund – zawczasu bierzemy też następną
    if (ms - this.startMs - i * CHUNK_MS > CHUNK_MS / 2) this.load(i + 2)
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
        this.chunks.set(i, group(rows, this.track))
        this.listeners.forEach((fn) => fn())
      },
      () => {
        this.chunks.delete(i) // spróbujemy ponownie przy następnym ensure()
        this.listeners.forEach((fn) => fn())
      },
    )
  }

  private series(i: number, driverNumber: number): Series | undefined {
    const chunk = this.chunks.get(i)
    return chunk instanceof Map ? chunk.get(driverNumber) : undefined
  }

  /**
   * Interpolowana pozycja bolidu w chwili ms albo null, jeśli danych jeszcze nie ma.
   * Między próbkami kropka jedzie wzdłuż linii toru (nie na skróty przez środek),
   * a na granicy kawałków danych bierzemy próbkę z sąsiedniego kawałka.
   */
  positionAt(driverNumber: number, ms: number): [number, number] | null {
    const p = this.positionAt3(driverNumber, ms)
    return p ? [p[0], p[1]] : null
  }

  /** Jak positionAt, ale z wysokością (z) – dla widoku 3D. */
  positionAt3(driverNumber: number, ms: number): [number, number, number] | null {
    const i = this.chunkIndex(ms)
    const s = this.series(i, driverNumber)
    if (!s || !s.t.length) return null
    const last = s.t.length - 1
    let a: [Series, number]
    let b: [Series, number]
    let ca = i
    let cb = i
    if (ms <= s.t[0]) {
      const prev = this.series(i - 1, driverNumber)
      if (!prev?.t.length) return this.sample(s, 0)
      a = [prev, prev.t.length - 1]
      b = [s, 0]
      ca = i - 1
    } else if (ms >= s.t[last]) {
      const next = this.series(i + 1, driverNumber)
      if (!next?.t.length) return this.sample(s, last)
      a = [s, last]
      b = [next, 0]
      cb = i + 1
    } else {
      let lo = 0
      let hi = last
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1
        if (s.t[mid] <= ms) lo = mid
        else hi = mid
      }
      a = [s, lo]
      b = [s, hi]
    }
    const [sa, ia] = a
    const [sb, ib] = b
    const span = sb.t[ib] - sa.t[ia]
    // dłuższa przerwa w danych (np. postój w garażu) – nie zgadujemy trasy
    if (span > 8000) return this.sample(ms - sa.t[ia] < sb.t[ib] - ms ? sa : sb, ms - sa.t[ia] < sb.t[ib] - ms ? ia : ib)
    const k = (ms - sa.t[ia]) / (span || 1)
    const tr = this.track
    if (tr && sa.s && sb.s && sa.off![ia] < OFF_TRACK && sb.off![ib] < OFF_TRACK) {
      // gładko (Hermite) po linii toru: prędkość nie skacze co próbkę (~3,7 Hz)
      const t1 = sa.t[ia]
      const t2 = sb.t[ib]
      const p2 = tr.delta(sa.s[ia], sb.s[ib])
      let p0 = -p2
      let t0 = t1 - span
      let p3 = 2 * p2
      let t3 = t2 + span
      const before = this.neighbor(sa, ia, -1, driverNumber, ca)
      if (before && t1 - before[0].t[before[1]] > 0 && t1 - before[0].t[before[1]] < 8000 && before[0].off![before[1]] < OFF_TRACK) {
        p0 = tr.delta(sa.s[ia], before[0].s![before[1]])
        t0 = before[0].t[before[1]]
      }
      const after = this.neighbor(sb, ib, 1, driverNumber, cb)
      if (after && after[0].t[after[1]] - t2 > 0 && after[0].t[after[1]] - t2 < 8000 && after[0].off![after[1]] < OFF_TRACK) {
        p3 = p2 + tr.delta(sb.s[ib], after[0].s![after[1]])
        t3 = after[0].t[after[1]]
      }
      const at = sa.s[ia] + hermite(p0, 0, p2, p3, t0, t1, t2, t3, ms)
      return [...tr.pointAt(at), tr.heightAt(at)]
    }
    return [
      sa.x[ia] + (sb.x[ib] - sa.x[ia]) * k,
      sa.y[ia] + (sb.y[ib] - sa.y[ia]) * k,
      sa.z[ia] + (sb.z[ib] - sa.z[ia]) * k,
    ]
  }

  /** Sąsiednia próbka (krok -1 lub +1) serii z paczki `chunk`, także z sąsiedniej paczki. */
  private neighbor(se: Series, idx: number, step: -1 | 1, driverNumber: number, chunk: number): [Series, number] | null {
    const j = idx + step
    if (j >= 0 && j < se.t.length) return [se, j]
    const other = this.series(chunk + step, driverNumber)
    if (!other?.t.length || !other.s) return null
    return [other, step < 0 ? other.t.length - 1 : 0]
  }

  private sample(s: Series, i: number): [number, number, number] {
    if (this.track && s.s && s.off![i] < OFF_TRACK) return [...this.track.pointAt(s.s[i]), this.track.heightAt(s.s[i])]
    return [s.x[i], s.y[i], s.z[i]]
  }
}

function group(rows: OF1Location[], track?: TrackPath): Map<number, Series> {
  const m = new Map<number, Series>()
  for (const r of rows) {
    if (r.x === 0 && r.y === 0) continue // brak sygnału
    let s = m.get(r.driver_number)
    if (!s) m.set(r.driver_number, (s = { t: [], x: [], y: [], z: [] }))
    s.t.push(Date.parse(r.date))
    s.x.push(r.x)
    s.y.push(r.y)
    s.z.push(r.z ?? 0)
  }
  for (const s of m.values()) {
    // dane zwykle są posortowane, ale dla pewności
    const idx = s.t.map((_, i) => i).sort((a, b) => s.t[a] - s.t[b])
    s.t = idx.map((i) => s.t[i])
    s.x = idx.map((i) => s.x[i])
    s.y = idx.map((i) => s.y[i])
    s.z = idx.map((i) => s.z[i])
    if (track) {
      const n = s.x.length
      s.s = new Array<number>(n)
      s.off = new Array<number>(n)
      let hint = -1
      for (let i = 0; i < n; i++) {
        const [at, off, seg] = track.projectNear(s.x[i], s.y[i], hint)
        s.s[i] = at
        s.off[i] = off
        hint = off < OFF_TRACK ? seg : -1
      }
    }
  }
  return m
}

export interface LiveOutline {
  d: string
  w: number
  h: number
  start: [number, number]
  next: [number, number]
  /** trzy sektory toru jako osobne ścieżki SVG (gdy znamy czasy sektorów) */
  sectors?: string[]
  /** przelicza współrzędne OpenF1 na współrzędne SVG mapy */
  toSvg: (x: number, y: number) => [number, number]
  /** ile jednostek mapy SVG przypada na jednostkę OpenF1 (do przeliczenia wysokości) */
  scale: number
}

/** Kształt toru narysowany z prawdziwego przejazdu zwycięzcy (jedno czyste okrążenie). */
export function buildOutline(points: OF1Location[], sectorFrac?: [number, number]): LiveOutline | null {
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
  const line = (part: [number, number][]) => part.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  const d = line(svg) + ' Z'
  let sectors: string[] | undefined
  if (sectorFrac) {
    // granice sektorów wg czasu przejazdu (ułamek czasu okrążenia)
    const t0 = new Date(pts[0].date).getTime()
    const span = new Date(pts[pts.length - 1].date).getTime() - t0
    const cut = sectorFrac.map((f) => {
      const at = t0 + f * span
      const i = pts.findIndex((p) => new Date(p.date).getTime() >= at)
      return i < 0 ? pts.length - 1 : i
    })
    if (span > 0 && cut[0] > 0 && cut[1] > cut[0] && cut[1] < pts.length - 1) {
      sectors = [line(svg.slice(0, cut[0] + 1)), line(svg.slice(cut[0], cut[1] + 1)), line([...svg.slice(cut[1]), svg[0]])]
    }
  }
  return { d, w: (maxX - minX) * s, h: (maxY - minY) * s, start: svg[0], next: svg[Math.min(5, svg.length - 1)], sectors, toSvg, scale: s }
}

/** Ułamki czasu okrążenia, w których kończą się sektory 1 i 2. */
export function sectorFractions(lap: {
  duration_sector_1?: number | null
  duration_sector_2?: number | null
  duration_sector_3?: number | null
}): [number, number] | undefined {
  const a = lap.duration_sector_1
  const b = lap.duration_sector_2
  const c = lap.duration_sector_3
  if (!a || !b || !c) return undefined
  const all = a + b + c
  return [a / all, (a + b) / all]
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
  const outline = buildOutline(pts, sectorFractions(clean))
  if (!outline) return null
  const track = new TrackPath(pts.filter((p) => p.x !== 0 || p.y !== 0))
  return { live: new LivePositions(session.session_key, startMs, track), outline }
}

/**
 * Aleja serwisowa z przejazdu kierowcy przez boks: najdłuższy ciągły odcinek próbek leżących
 * z dala od linii toru (ale nie dalej niż garaże). Zwraca null, gdy nie da się jej wyznaczyć.
 */
export function extractPitLane(
  points: { x: number; y: number; z?: number }[],
  track: TrackPath,
  minOff = 60,
  maxOff = 1200,
): { x: number; y: number; z: number }[] | null {
  const pts = points.filter((p) => p.x !== 0 || p.y !== 0)
  let best: typeof pts = []
  let run: typeof pts = []
  for (const p of pts) {
    const off = track.project(p.x, p.y)[1]
    if (off > minOff && off < maxOff) run.push(p)
    else {
      if (run.length > best.length) best = run
      run = []
    }
  }
  if (run.length > best.length) best = run
  if (best.length < 15) return null
  // bez postoju w boksie: odrzucamy próbki stojące w miejscu
  const lane = best.filter((p, i) => i === 0 || Math.hypot(p.x - best[i - 1].x, p.y - best[i - 1].y) > 5)
  return lane.length >= 10 ? lane.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 })) : null
}

/** Ściąga przejazd kierowcy przez boks z OpenF1 i wyznacza z niego aleję serwisową. */
export async function loadPitLane(live: LivePositions, driverNumber: number, fromMs: number, toMs: number) {
  if (!live.track) return null
  const pts = await getLocations(live.sessionKey, fromMs, toMs, driverNumber)
  return extractPitLane(pts, live.track)
}
