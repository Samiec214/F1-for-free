/**
 * OpenF1 (https://openf1.org) – darmowe, nieoficjalne API z danymi F1 od sezonu 2023,
 * m.in. pozycje bolidów na torze (x, y) ok. 3,7 razy na sekundę.
 * Darmowy limit: 3 zapytania/s i 30/min – zapytania idą w kolejce z odstępem.
 */
import type { OF1Driver, OF1Pit, OF1RaceLap, OF1Result } from '../lib/of1race'

export const OPENF1_BASE = 'https://api.openf1.org/v1'
export const OPENF1_FIRST_SEASON = 2023

const MIN_GAP_MS = 2100 // ~28 zapytań na minutę
let last = 0
let chain: Promise<unknown> = Promise.resolve()
const memory = new Map<string, Promise<unknown>>()

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function schedule<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = last + MIN_GAP_MS - Date.now()
    if (wait > 0) await sleep(wait)
    last = Date.now()
    return task()
  })
  chain = run.catch(() => undefined)
  return run
}

async function get<T>(query: string, attempt = 0): Promise<T> {
  let res: Response
  try {
    res = await schedule(() => fetch(`${OPENF1_BASE}/${query}`))
  } catch (e) {
    if (attempt < 3) {
      await sleep(5000 * (attempt + 1))
      return get(query, attempt + 1)
    }
    throw new Error('OpenF1 nie odpowiada', { cause: e })
  }
  if (res.status === 429 && attempt < 3) {
    await sleep(8000 * (attempt + 1))
    return get(query, attempt + 1)
  }
  if (!res.ok) throw new Error(`OpenF1: błąd ${res.status}`)
  return res.json() as Promise<T>
}

function cached<T>(query: string): Promise<T> {
  const hit = memory.get(query)
  if (hit) return hit as Promise<T>
  const p = get<T>(query)
  memory.set(query, p)
  p.catch(() => memory.delete(query))
  return p
}

export interface OF1Session {
  session_key: number
  session_name: string
  session_type: string
  date_start: string
  date_end: string
  country_name: string
  circuit_short_name: string
  year: number
  is_cancelled?: boolean
}

export interface OF1Lap {
  driver_number: number
  lap_number: number
  date_start: string | null
  lap_duration: number | null
  is_pit_out_lap: boolean | null
  duration_sector_1?: number | null
  duration_sector_2?: number | null
  duration_sector_3?: number | null
}

export interface OF1Location {
  date: string
  driver_number: number
  x: number
  y: number
  z: number
}

/** Sesja wyścigu (albo sprintu) odpowiadająca dacie z Jolpica. */
export async function findRaceSession(season: string, raceDate: string, sprint = false): Promise<OF1Session | null> {
  return findSession(season, raceDate, sprint ? 'Sprint' : 'Race')
}

/** Sesja o danej nazwie (Race, Sprint, Qualifying) najbliższa dacie wyścigu. */
export async function findSession(season: string, raceDate: string, name: 'Race' | 'Sprint' | 'Qualifying'): Promise<OF1Session | null> {
  const sessions = await cached<OF1Session[]>(`sessions?year=${season}&session_name=${name}`)
  const target = new Date(`${raceDate}T12:00:00Z`).getTime()
  let best: OF1Session | null = null
  let bestD = 2.5 * 86400e3
  for (const s of sessions) {
    const d = Math.abs(new Date(s.date_start).getTime() - target)
    if (d < bestD) {
      bestD = d
      best = s
    }
  }
  return best
}

export function getDriverLaps(sessionKey: number, driverNumber: number) {
  return cached<OF1Lap[]>(`laps?session_key=${sessionKey}&driver_number=${driverNumber}`)
}

function iso(ms: number) {
  return new Date(ms).toISOString().replace('Z', '')
}

/** Pozycje wszystkich bolidów (lub jednego) w przedziale czasu [fromMs, toMs). */
export function getLocations(sessionKey: number, fromMs: number, toMs: number, driverNumber?: number) {
  const d = driverNumber != null ? `&driver_number=${driverNumber}` : ''
  return cached<OF1Location[]>(`location?session_key=${sessionKey}${d}&date>=${iso(fromMs)}&date<${iso(toMs)}`)
}

// ---- Strategia i telemetria (zakładki na stronie wyścigu) ----

const STORE_PREFIX = 'f1of1:v1:'

/** Dane zakończonej sesji się nie zmieniają – trzymamy je w localStorage, żeby nie zużywać limitu. */
function stored<T>(query: string): Promise<T> {
  const key = STORE_PREFIX + query
  try {
    const raw = localStorage.getItem(key)
    if (raw) return Promise.resolve(JSON.parse(raw) as T)
  } catch {
    /* brak localStorage – zwykłe pobranie */
  }
  return cached<T>(query).then((data) => {
    try {
      localStorage.setItem(key, JSON.stringify(data))
    } catch {
      /* pełny localStorage – trudno, zostaje cache w pamięci */
    }
    return data
  })
}

export type Compound = 'SOFT' | 'MEDIUM' | 'HARD' | 'INTERMEDIATE' | 'WET' | 'UNKNOWN' | 'TEST_UNKNOWN'

export interface OF1Stint {
  driver_number: number
  stint_number: number
  lap_start: number | null
  lap_end: number | null
  compound: Compound | null
  tyre_age_at_start: number | null
}

export interface OF1RaceControl {
  date: string
  lap_number: number | null
  category: string
  flag: string | null
  scope: string | null
  sector: number | null
  driver_number: number | null
  message: string
}

export interface OF1Weather {
  date: string
  air_temperature: number
  track_temperature: number
  humidity: number
  rainfall: number
  wind_speed: number
  wind_direction: number
}

export interface OF1LapFull extends OF1Lap {
  duration_sector_1: number | null
  duration_sector_2: number | null
  duration_sector_3: number | null
  i1_speed: number | null
  i2_speed: number | null
  st_speed: number | null
}

export interface OF1CarData {
  date: string
  driver_number: number
  speed: number
  rpm: number
  n_gear: number
  throttle: number
  brake: number
  drs: number | null
}

/** Okrążenia jednego kierowcy (zapisywane w localStorage – dane zakończonej sesji się nie zmieniają). */
export const getDriverLapsStored = (sessionKey: number, driverNumber: number) =>
  stored<OF1Lap[]>(`laps?session_key=${sessionKey}&driver_number=${driverNumber}`)

export const getStints = (sessionKey: number) => stored<OF1Stint[]>(`stints?session_key=${sessionKey}`)
export const getRaceControl = (sessionKey: number) => stored<OF1RaceControl[]>(`race_control?session_key=${sessionKey}`)
export const getWeather = (sessionKey: number) => stored<OF1Weather[]>(`weather?session_key=${sessionKey}`)
export const getLapsFull = (sessionKey: number, driverNumber: number) =>
  stored<OF1LapFull[]>(`laps?session_key=${sessionKey}&driver_number=${driverNumber}`)

/** Telemetria jednego kierowcy w przedziale czasu (np. jednego okrążenia). */
export function getCarData(sessionKey: number, driverNumber: number, fromMs: number, toMs: number) {
  return cached<OF1CarData[]>(
    `car_data?session_key=${sessionKey}&driver_number=${driverNumber}&date>=${iso(fromMs)}&date<${iso(toMs)}`,
  )
}

/** Sam wynik sesji i lista kierowców – lekkie sprawdzenie decyzji sędziów po wyścigu. */
export const getSessionResult = (sessionKey: number) => cached<OF1Result[]>(`session_result?session_key=${sessionKey}`)
export const getSessionDrivers = (sessionKey: number) => cached<OF1Driver[]>(`drivers?session_key=${sessionKey}`)

/** Cały wyścig z OpenF1 (kierowcy, wyniki, okrążenia, pit stopy, pole startowe) – zapas, gdy Jolpica jeszcze nie ma danych. */
export async function getRaceBundle(session: OF1Session) {
  const k = session.session_key
  const drivers = await cached<OF1Driver[]>(`drivers?session_key=${k}`)
  const results = await cached<OF1Result[]>(`session_result?session_key=${k}`)
  const laps = await cached<OF1RaceLap[]>(`laps?session_key=${k}`)
  const pits = await cached<OF1Pit[]>(`pit?session_key=${k}`).catch(() => [] as OF1Pit[])
  // pierwsze wpisy pozycji przed startem = kolejność na polu startowym
  const grid = await cached<{ driver_number: number; position: number; date: string }[]>(
    `position?session_key=${k}&date<${session.date_start.slice(0, 19)}`,
  ).catch(() => [])
  return { drivers, results, laps, pits, grid: [...grid].sort((a, b) => a.date.localeCompare(b.date)) }
}
