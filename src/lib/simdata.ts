/**
 * Dane z OpenF1 dla dodatków symulacji, pobierane oszczędnie:
 * telemetria tylko wybranego kierowcy (paczkami po 5 minut czasu wyścigu)
 * i strefy DRS raz na wyścig (z najszybszego okrążenia pole position w kwalifikacjach).
 */
import { findSession, getCarData, getDriverLapsStored, getLocations, type OF1CarData } from '../api/openf1'
import type { TrackPath } from './livepos'
import { drsZonesFromLap, sampleAt, seasonHasDrs, type TelemetrySample } from './simextras'

const CHUNK_MS = 5 * 60 * 1000

/** Telemetria jednego kierowcy wczytywana kawałkami w miarę odtwarzania. */
export class CarTelemetry {
  private chunks = new Map<number, { t: number; d: OF1CarData }[] | 'loading' | 'error'>()
  private listeners = new Set<() => void>()
  readonly sessionKey: number
  readonly driverNumber: number
  readonly startMs: number
  readonly season: string

  constructor(sessionKey: number, driverNumber: number, startMs: number, season: string) {
    this.sessionKey = sessionKey
    this.driverNumber = driverNumber
    this.startMs = startMs
    this.season = season
  }

  onChange(fn: () => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private index(ms: number) {
    return Math.floor((ms - this.startMs) / CHUNK_MS)
  }

  /** Pobiera paczkę dla chwili ms (tylko tę – bez wyprzedzania, żeby nie zjadać limitu zapytań). */
  ensure(ms: number) {
    const i = this.index(ms)
    if (i < -1 || this.chunks.has(i)) return
    this.chunks.set(i, 'loading')
    const from = this.startMs + i * CHUNK_MS
    getCarData(this.sessionKey, this.driverNumber, from, from + CHUNK_MS).then(
      (rows) => {
        const list = rows.map((d) => ({ t: Date.parse(d.date), d })).sort((a, b) => a.t - b.t)
        this.chunks.set(i, list)
        this.listeners.forEach((f) => f())
      },
      () => {
        this.chunks.set(i, 'error')
        this.listeners.forEach((f) => f())
      },
    )
  }

  status(ms: number): 'ready' | 'loading' | 'error' | 'idle' {
    const c = this.chunks.get(this.index(ms))
    return c == null ? 'idle' : Array.isArray(c) ? 'ready' : c
  }

  at(ms: number): TelemetrySample | null {
    const c = this.chunks.get(this.index(ms))
    return Array.isArray(c) ? sampleAt(c, ms, this.season) : null
  }
}

/**
 * Strefy DRS: w kwalifikacjach kierowca otwiera DRS w każdej strefie, więc bierzemy najszybsze
 * okrążenie zdobywcy pole position. 3 zapytania na wyścig. Od 2026 r. (bez DRS) – pusta lista bez zapytań.
 * Mokre kwalifikacje (DRS wyłączony) dają pustą listę – wtedy stref po prostu nie rysujemy.
 */
export async function loadDrsZones(season: string, raceDate: string, poleNumber: number, track: TrackPath): Promise<[number, number][]> {
  if (!seasonHasDrs(season) || !poleNumber) return []
  const q = await findSession(season, raceDate, 'Qualifying')
  if (!q) return []
  const laps = await getDriverLapsStored(q.session_key, poleNumber)
  const best = laps
    .filter((l) => l.date_start && l.lap_duration && !l.is_pit_out_lap)
    .sort((a, b) => a.lap_duration! - b.lap_duration!)[0]
  if (!best?.date_start || !best.lap_duration) return []
  const from = Date.parse(best.date_start)
  const to = from + best.lap_duration * 1000
  const car = await getCarData(q.session_key, poleNumber, from, to)
  const loc = await getLocations(q.session_key, from, to, poleNumber)
  return drsZonesFromLap(car, loc, track)
}
