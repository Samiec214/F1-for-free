/**
 * Dodatki do symulacji wyścigu (bez Reacta i three.js – łatwe do testowania):
 * samochód bezpieczeństwa, opony, telemetria wybranego kierowcy, strefy DRS
 * i klasyfikacja mistrzostw zmieniająca się w trakcie odtwarzania.
 *
 * Zasada: gdy danych brakuje – zwracamy null / pustą listę, nigdy nie zgadujemy wartości.
 */
import type { Compound, OF1CarData, OF1Location, OF1Stint } from '../api/openf1'
import type { ConstructorStanding, DriverStanding, RaceResult } from '../api/types'
import type { TrackPath } from './livepos'

/* ---------- samochód bezpieczeństwa ---------- */

/**
 * O ile (jednostki OpenF1, ok. 10 cm) samochód bezpieczeństwa jedzie przed liderem – ok. 120 m.
 * Prawdziwej pozycji SC OpenF1 nie podaje, więc to przybliżenie (oznaczone w interfejsie).
 */
export const SC_AHEAD = 1200

/** Przybliżone położenie SC: punkt na linii toru o `ahead` przed liderem. */
export function safetyCarPoint(track: TrackPath, leader: [number, number], ahead = SC_AHEAD): [number, number, number] {
  const [s] = track.project(leader[0], leader[1])
  const at = s + ahead
  return [...track.pointAt(at), track.heightAt(at)]
}

/* ---------- opony ---------- */

/** Stinty pogrupowane po numerze kierowcy, posortowane od pierwszego. */
export function stintIndex(stints: OF1Stint[]): Map<number, OF1Stint[]> {
  const m = new Map<number, OF1Stint[]>()
  for (const s of stints) {
    let list = m.get(s.driver_number)
    if (!list) m.set(s.driver_number, (list = []))
    list.push(s)
  }
  for (const list of m.values()) list.sort((a, b) => a.stint_number - b.stint_number)
  return m
}

/**
 * Mieszanka na danym okrążeniu (numer okrążenia, które kierowca właśnie jedzie).
 * Po zjeździe do boksu nowy stint zaczyna się od kolejnego okrążenia. Brak danych / nieznana mieszanka → null.
 */
export function compoundAt(stints: OF1Stint[] | undefined, lap: number): Compound | null {
  if (!stints?.length) return null
  let hit: OF1Stint | undefined
  for (const s of stints) {
    if (s.lap_start == null) continue
    if (s.lap_start <= Math.max(1, lap)) hit = s
  }
  if (hit && hit.lap_end != null && lap > hit.lap_end) {
    // okrążenie za końcem znanego stintu – nie wiemy, co założył
    const next = stints.find((s) => s.lap_start != null && s.lap_start > hit!.lap_end!)
    if (!next || next.lap_start! > lap) return null
  }
  const c = hit?.compound
  return c && c !== 'UNKNOWN' && c !== 'TEST_UNKNOWN' ? c : null
}

/* ---------- DRS ---------- */

/** Od 2026 r. DRS nie istnieje (zastąpił go tryb wyprzedzania) – nie pokazujemy go wcale. */
export const DRS_LAST_SEASON = 2025

export function seasonHasDrs(season: string | number) {
  return Number(season) <= DRS_LAST_SEASON
}

/** Wartości pola `drs` z OpenF1: 10, 12, 14 = klapa otwarta; 8 = kierowca może otworzyć w strefie. */
export function drsState(v: number | null | undefined): 'open' | 'eligible' | 'closed' | null {
  if (v == null) return null
  if (v >= 10) return 'open'
  if (v === 8) return 'eligible'
  return 'closed'
}

/**
 * Strefy DRS wyznaczone z okrążenia, na którym kierowca miał otwartą klapę wszędzie, gdzie mógł
 * (najszybsze okrążenie kwalifikacji). Zwraca odcinki [od, do] jako położenie wzdłuż linii toru.
 */
export function drsZonesFromLap(car: OF1CarData[], loc: OF1Location[], track: TrackPath, minLen = 800): [number, number][] {
  const pts = loc.filter((p) => p.x !== 0 || p.y !== 0).sort((a, b) => a.date.localeCompare(b.date))
  if (pts.length < 20 || car.length < 20) return []
  const pt = pts.map((p) => Date.parse(p.date))
  const where = (ms: number): number | null => {
    let lo = 0
    let hi = pt.length - 1
    if (ms < pt[0] || ms > pt[hi]) return null
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (pt[mid] <= ms) lo = mid
      else hi = mid
    }
    const k = (ms - pt[lo]) / (pt[hi] - pt[lo] || 1)
    return track.project(pts[lo].x + (pts[hi].x - pts[lo].x) * k, pts[lo].y + (pts[hi].y - pts[lo].y) * k)[0]
  }
  const sorted = [...car].sort((a, b) => a.date.localeCompare(b.date))
  const runs: [number, number][] = []
  let start: number | null = null
  let lastOpen: number | null = null
  for (const c of sorted) {
    const ms = Date.parse(c.date)
    if (drsState(c.drs) === 'open') {
      start ??= ms
      lastOpen = ms
    } else if (start != null) {
      runs.push([start, lastOpen!])
      start = null
    }
  }
  if (start != null) runs.push([start, lastOpen!])
  const zones: [number, number][] = []
  for (const [a, b] of runs) {
    const sa = where(a)
    const sb = where(b)
    if (sa == null || sb == null) continue
    const len = track.delta(sa, sb)
    if (len >= minLen) zones.push([sa, sa + len])
  }
  return zones
}

/** Punkty strefy DRS wzdłuż toru (do narysowania), co `step` jednostek. */
export function zonePoints(track: TrackPath, zone: [number, number], step = 150): [number, number, number][] {
  const out: [number, number, number][] = []
  for (let s = zone[0]; s < zone[1]; s += step) out.push([...track.pointAt(s), track.heightAt(s)])
  out.push([...track.pointAt(zone[1]), track.heightAt(zone[1])])
  return out
}

/* ---------- telemetria wybranego kierowcy ---------- */

export interface TelemetrySample {
  speed: number
  gear: number
  throttle: number
  brake: number
  /** null, gdy w danym sezonie DRS nie było (np. 2026) */
  drs: 'open' | 'eligible' | 'closed' | null
}

/** Najbliższa wcześniejsza próbka (najwyżej `maxAgeMs` starsza). Dane muszą być posortowane po czasie. */
export function sampleAt(rows: { t: number; d: OF1CarData }[], ms: number, season: string | number, maxAgeMs = 2000): TelemetrySample | null {
  if (!rows.length || ms < rows[0].t) return null
  let lo = 0
  let hi = rows.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (rows[mid].t <= ms) lo = mid
    else hi = mid - 1
  }
  const r = rows[lo]
  if (ms - r.t > maxAgeMs) return null
  return {
    speed: r.d.speed,
    gear: r.d.n_gear,
    throttle: Math.max(0, Math.min(100, r.d.throttle)),
    brake: Math.max(0, Math.min(100, r.d.brake)),
    drs: seasonHasDrs(season) ? drsState(r.d.drs) : null,
  }
}

/* ---------- mistrzostwa ---------- */

/** Punkty za miejsca w wyścigu (bez bonusów) w danym sezonie – od 1991 r. */
export function racePointsTable(season: string | number): number[] {
  const y = Number(season)
  if (y >= 2010) return [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]
  if (y >= 2003) return [10, 8, 6, 5, 4, 3, 2, 1]
  return [10, 6, 4, 3, 2, 1]
}

/** Punkt za najszybsze okrążenie (dla kierowcy w pierwszej dziesiątce) przyznawano w latach 2019–2024. */
export function fastestLapBonus(season: string | number) {
  const y = Number(season)
  return y >= 2019 && y <= 2024
}

/**
 * Mnożnik punktów wyścigu (np. podwójne punkty w Abu Zabi 2014, połowa w Spa 2021):
 * z oficjalnych punktów zwycięzcy względem tabeli. Brak danych → 1.
 */
export function pointsMultiplier(results: RaceResult[], season: string | number): number {
  const win = results.find((r) => r.positionText === '1')
  if (!win) return 1
  const base = racePointsTable(season)[0]
  let p = Number(win.points) || 0
  if (fastestLapBonus(season) && win.FastestLap?.rank === '1') p -= 1
  const m = p / base
  return m > 0 ? m : 1
}

export interface LiveRow {
  id: string
  name: string
  color?: string
  points: number
  /** punkty zdobyte w tym weekendzie (sprint + bieżące miejsce w wyścigu) */
  gained: number
  /** pozycja przed weekendem (0 = nowy w klasyfikacji) */
  before: number
}

export interface ChampInput {
  season: string
  drivers: DriverStanding[]
  constructors: ConstructorStanding[]
  sprint: RaceResult[]
  race: RaceResult[]
}

/**
 * Punkty kierowców w bieżącym wyścigu, przy kolejności `order` (id kierowców od lidera, bez odpadniętych).
 * `fastestId` – aktualny autor najszybszego okrążenia (sezony z bonusem). `final` – oficjalne punkty z wyników.
 */
export function racePointsNow(input: ChampInput, order: string[], fastestId: string | null, final: boolean): Map<string, number> {
  const out = new Map<string, number>()
  if (final) {
    for (const r of input.race) out.set(r.Driver.driverId, Number(r.points) || 0)
    return out
  }
  const table = racePointsTable(input.season)
  const mul = pointsMultiplier(input.race, input.season)
  order.forEach((id, i) => {
    if (i < table.length) out.set(id, table[i] * mul)
  })
  if (fastestId && fastestLapBonus(input.season) && order.indexOf(fastestId) >= 0 && order.indexOf(fastestId) < 10) {
    out.set(fastestId, (out.get(fastestId) ?? 0) + 1)
  }
  return out
}

const round1 = (n: number) => Math.round(n * 10) / 10

function sortRows(rows: LiveRow[]) {
  return rows.sort((a, b) => b.points - a.points || (a.before || 999) - (b.before || 999))
}

/** Klasyfikacja kierowców i konstruktorów „na żywo”: stan przed weekendem + sprint + bieżące punkty z wyścigu. */
export function liveChampionship(input: ChampInput, racePts: Map<string, number>, colorOf: (constructorId: string) => string) {
  const drivers = new Map<string, LiveRow>()
  input.drivers.forEach((d) => {
    const c = d.Constructors[d.Constructors.length - 1]
    drivers.set(d.Driver.driverId, {
      id: d.Driver.driverId,
      name: d.Driver.code ?? d.Driver.familyName,
      color: c ? colorOf(c.constructorId) : undefined,
      points: Number(d.points) || 0,
      gained: 0,
      before: Number(d.position) || 0,
    })
  })
  const teams = new Map<string, LiveRow>()
  input.constructors.forEach((c) => {
    teams.set(c.Constructor.constructorId, {
      id: c.Constructor.constructorId,
      name: c.Constructor.name,
      color: colorOf(c.Constructor.constructorId),
      points: Number(c.points) || 0,
      gained: 0,
      before: Number(c.position) || 0,
    })
  })
  const addPts = (r: RaceResult, p: number) => {
    if (!p) return
    const id = r.Driver.driverId
    const d = drivers.get(id) ?? { id, name: r.Driver.code ?? r.Driver.familyName, color: colorOf(r.Constructor.constructorId), points: 0, gained: 0, before: 0 }
    d.points += p
    d.gained += p
    drivers.set(id, d)
    const cid = r.Constructor.constructorId
    const t = teams.get(cid) ?? { id: cid, name: r.Constructor.name, color: colorOf(cid), points: 0, gained: 0, before: 0 }
    t.points += p
    t.gained += p
    teams.set(cid, t)
  }
  for (const r of input.sprint) addPts(r, Number(r.points) || 0)
  for (const r of input.race) addPts(r, racePts.get(r.Driver.driverId) ?? 0)
  const fix = (rows: LiveRow[]) => rows.map((r) => ({ ...r, points: round1(r.points), gained: round1(r.gained) }))
  return { drivers: sortRows(fix([...drivers.values()])), constructors: sortRows(fix([...teams.values()])) }
}
