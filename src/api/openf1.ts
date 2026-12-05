/**
 * OpenF1 (https://openf1.org) – darmowe, nieoficjalne API z danymi F1 od sezonu 2023,
 * m.in. pozycje bolidów na torze (x, y) ok. 3,7 razy na sekundę.
 * Darmowy limit: 3 zapytania/s i 30/min – zapytania idą w kolejce z odstępem.
 */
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
}

export interface OF1Lap {
  driver_number: number
  lap_number: number
  date_start: string | null
  lap_duration: number | null
  is_pit_out_lap: boolean | null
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
  const sessions = await cached<OF1Session[]>(`sessions?year=${season}&session_name=${sprint ? 'Sprint' : 'Race'}`)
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
