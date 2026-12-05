import type { MRData, Race, StandingsList } from './types'

/**
 * Statyczne dane z F1DB (https://github.com/f1db/f1db, CC BY 4.0), budowane przez
 * scripts/build_data.py i publikowane razem ze stroną w katalogu data/.
 * Dzięki nim przeglądanie historii nie wysyła żadnych zapytań do zewnętrznych API.
 *
 * Zwracamy `null`, gdy plików nie ma albo gdy F1DB nie ma jeszcze najnowszego
 * wyścigu – wtedy klient pyta Jolpikę, tak jak wcześniej.
 */

export interface Meta {
  source: string
  license: string
  url: string
  lastRace: { season: string; round: string; raceName: string } | null
  /** Sezony spoza F1DB (np. ogłoszony kalendarz na kolejny rok) z notką do wyświetlenia. */
  upcoming?: Record<string, string>
}

/** Po tylu godzinach od startu wyścigu, którego nie ma w F1DB, bierzemy go z API. */
const FRESH_AFTER_HOURS = 2

function base() {
  const b = (import.meta.env?.BASE_URL as string | undefined) ?? './'
  return b.endsWith('/') ? b : `${b}/`
}

const files = new Map<string, Promise<unknown | null>>()

function file<T>(path: string): Promise<T | null> {
  let p = files.get(path)
  if (!p) {
    p = fetch(`${base()}data/${path}`)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .catch(() => null)
    files.set(path, p)
  }
  return p as Promise<T | null>
}

export function getMeta() {
  return file<Meta>('meta.json')
}

const after = (a: { season: string; round: string }, b: { season: string; round: string }) =>
  Number(a.season) > Number(b.season) || (a.season === b.season && Number(a.round) > Number(b.round))

function raceStart(r: Race) {
  return new Date(`${r.date}T${r.time ?? '12:00:00Z'}`).getTime()
}

/**
 * Czy w danym sezonie odbył się już wyścig, którego F1DB jeszcze nie ma?
 * Wtedy wyniki i klasyfikacje tego sezonu bierzemy z API (świeższe).
 */
export async function seasonIsStale(season: string, now = Date.now()): Promise<boolean> {
  const meta = await getMeta()
  if (!meta?.lastRace) return true
  if (Number(season) < Number(meta.lastRace.season)) return false
  const sched = await file<MRData>(`${season}/schedule.json`)
  const races = sched?.RaceTable?.Races ?? []
  const last = meta.lastRace
  return races.some((r) => after(r, last) && raceStart(r) + FRESH_AFTER_HOURS * 3600_000 < now)
}

const wrap = (data: Partial<MRData>): MRData => ({ limit: '1000', offset: '0', total: '0', ...data }) as MRData

interface DriverFile {
  Driver: NonNullable<MRData['DriverTable']>['Drivers'][number]
  Races: Race[]
  StandingsLists: StandingsList[]
}

/** Próbuje odpowiedzieć na zapytanie w stylu Jolpiki z plików statycznych. */
export async function resolveLocal(path: string, now = Date.now()): Promise<MRData | null> {
  const seg = path.split('/').filter(Boolean)
  if (seg.length === 1 && seg[0] === 'seasons') return file<MRData>('seasons.json')

  if (seg[0] === 'current' && seg[1] === 'last' && seg[2] === 'results') {
    const meta = await getMeta()
    if (!meta?.lastRace || (await seasonIsStale(meta.lastRace.season, now))) return null
    // Nowy sezon mógł się już zacząć, a F1DB go jeszcze nie ma.
    const next = await file<MRData>(`${Number(meta.lastRace.season) + 1}/schedule.json`)
    if (next?.RaceTable?.Races.some((r) => raceStart(r) + FRESH_AFTER_HOURS * 3600_000 < now)) return null
    return file<MRData>('last.json')
  }

  // „current” = bieżący sezon: rok kalendarzowy, jeśli F1DB ma już jego kalendarz.
  if (seg[0] === 'current' && seg[1] !== 'last') {
    const meta = await getMeta()
    const year = String(new Date(now).getUTCFullYear())
    const hasYear = !!(await file<MRData>(`${year}/schedule.json`))
    const season = hasYear ? year : meta?.lastRace?.season
    if (!season) return null
    return resolveLocal(['', season, ...seg.slice(1)].join('/'), now)
  }

  if (seg[0] === 'drivers' && seg[1]) {
    const d = await file<DriverFile>(`drivers/${seg[1]}.json`)
    if (!d) return null
    const meta = await getMeta()
    const current = meta?.lastRace?.season
    // Kariera obejmująca sezon z wyścigiem, którego F1DB jeszcze nie ma – bierzemy z API.
    if (seg[2] === 'results') {
      if (current && d.Races.some((r) => r.season === current) && (await seasonIsStale(current, now))) return null
      return wrap({ RaceTable: { Races: d.Races } })
    }
    if (seg.length === 2) return wrap({ DriverTable: { Drivers: [d.Driver] } })
    return null
  }

  if (!/^\d{4}$/.test(seg[0])) return null
  const season = seg[0]

  // Wyścig i jego sesje: /{sezon}/{runda}/results|qualifying|sprint
  if (seg.length === 3 && /^\d+$/.test(seg[1]) && ['results', 'qualifying', 'sprint'].includes(seg[2])) {
    const meta = await getMeta()
    if (!meta?.lastRace) return null
    if (after({ season, round: seg[1] }, meta.lastRace)) {
      // Wyścigu nie ma w F1DB. Jeśli już się odbył – pytamy API; jeśli nie – nie ma jeszcze wyników.
      const sched = await file<MRData>(`${season}/schedule.json`)
      const race = sched?.RaceTable?.Races.find((r) => r.round === seg[1])
      if (!race || raceStart(race) + FRESH_AFTER_HOURS * 3600_000 < now) return null
      return wrap({ RaceTable: { season, Races: [] } })
    }
    const all = await file<MRData>(`${season}/${seg[2]}.json`)
    if (!all) return null
    return wrap({ RaceTable: { season, Races: all.RaceTable?.Races.filter((r) => r.round === seg[1]) ?? [] } })
  }

  // Klasyfikacja kierowcy w sezonie: /{sezon}/drivers/{id}/driverStandings
  if (seg.length === 4 && seg[1] === 'drivers' && seg[3] === 'driverStandings') {
    if (await seasonIsStale(season, now)) return null
    const d = await file<DriverFile>(`drivers/${seg[2]}.json`)
    if (!d) return null
    return wrap({ StandingsTable: { season, StandingsLists: d.StandingsLists.filter((l) => l.season === season) } })
  }

  if (seg.length === 1) return file<MRData>(`${season}/schedule.json`)

  if (seg.length === 2 && ['results', 'sprint', 'qualifying', 'driverStandings', 'constructorStandings', 'drivers'].includes(seg[1])) {
    if (await seasonIsStale(season, now)) return null
    return file<MRData>(`${season}/${seg[1]}.json`)
  }

  return null
}
