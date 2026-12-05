import { api, apiAll } from './client'
import type {
  ConstructorStanding,
  Driver,
  DriverStanding,
  Lap,
  MRData,
  PitStop,
  Race,
  StandingsList,
} from './types'

type RowKey = 'Results' | 'SprintResults' | 'QualifyingResults' | 'Laps' | 'PitStops'

/** API dzieli wiersze na strony, więc jeden wyścig może pojawić się na kilku stronach. */
function mergeRaces(pages: MRData[], key: RowKey): Race[] {
  const byRound = new Map<string, Race>()
  for (const page of pages) {
    for (const race of page.RaceTable?.Races ?? []) {
      const id = `${race.season}-${race.round}`
      const existing = byRound.get(id)
      if (!existing) {
        byRound.set(id, { ...race, [key]: [...((race[key] as unknown[]) ?? [])] })
      } else {
        ;(existing[key] as unknown[]).push(...((race[key] as unknown[]) ?? []))
      }
    }
  }
  return [...byRound.values()].sort(
    (a, b) => Number(a.season) - Number(b.season) || Number(a.round) - Number(b.round),
  )
}

export async function getSeasons(): Promise<string[]> {
  const data = await api('/seasons', { limit: 100 })
  return (data.SeasonTable?.Seasons ?? []).map((s) => s.season).reverse()
}

export async function getSchedule(season: string): Promise<Race[]> {
  const data = await api(`/${season}`, { limit: 100 })
  return data.RaceTable?.Races ?? []
}

export async function getRaceResults(season: string, round: string): Promise<Race | null> {
  const data = await api(`/${season}/${round}/results`, { limit: 100 })
  return data.RaceTable?.Races[0] ?? null
}

export async function getQualifying(season: string, round: string): Promise<Race | null> {
  const data = await api(`/${season}/${round}/qualifying`, { limit: 100 })
  return data.RaceTable?.Races[0] ?? null
}

export async function getSprint(season: string, round: string): Promise<Race | null> {
  const data = await api(`/${season}/${round}/sprint`, { limit: 100 })
  return data.RaceTable?.Races[0] ?? null
}

export async function getLastRace(): Promise<Race | null> {
  const data = await api('/current/last/results', { limit: 100 })
  return data.RaceTable?.Races[0] ?? null
}

export async function getDriverStandings(season: string, round?: string): Promise<StandingsList | null> {
  const path = round ? `/${season}/${round}/driverStandings` : `/${season}/driverStandings`
  const data = await api(path, { limit: 100 })
  return data.StandingsTable?.StandingsLists[0] ?? null
}

export async function getConstructorStandings(season: string): Promise<ConstructorStanding[]> {
  const data = await api(`/${season}/constructorStandings`, { limit: 100 })
  return data.StandingsTable?.StandingsLists[0]?.ConstructorStandings ?? []
}

export async function getSeasonDrivers(season: string): Promise<Driver[]> {
  const data = await api(`/${season}/drivers`, { limit: 100 })
  return data.DriverTable?.Drivers ?? []
}

/** Wszystkie wyniki wyścigów i sprintów sezonu – do wykresu punktów runda po rundzie. */
export async function getSeasonResults(season: string): Promise<{ races: Race[]; sprints: Race[] }> {
  const [racePages, sprintPages] = await Promise.all([
    apiAll(`/${season}/results`),
    apiAll(`/${season}/sprint`).catch(() => [] as MRData[]),
  ])
  return { races: mergeRaces(racePages, 'Results'), sprints: mergeRaces(sprintPages, 'SprintResults') }
}

export async function getDriver(driverId: string): Promise<Driver | null> {
  const data = await api(`/drivers/${driverId}`)
  return data.DriverTable?.Drivers[0] ?? null
}

export async function getDriverCareerResults(driverId: string): Promise<Race[]> {
  return mergeRaces(await apiAll(`/drivers/${driverId}/results`), 'Results')
}

/**
 * Końcowa klasyfikacja kierowcy w każdym z podanych sezonów.
 * Jolpica nie obsługuje już `/drivers/{id}/driverStandings` bez sezonu (400),
 * więc pytamy osobno o każdy sezon – stare sezony trafiają do cache na 30 dni.
 */
export async function getDriverSeasonStandings(driverId: string, seasons: string[]): Promise<StandingsList[]> {
  const unique = [...new Set(seasons)].sort()
  // Pojedynczy sezon, którego nie udało się pobrać (np. limit zapytań), pomijamy –
  // profil uzupełni go wtedy danymi policzonymi z wyników wyścigów.
  const lists = await Promise.all(
    unique.map(async (season) => {
      try {
        const data = await api(`/${season}/drivers/${driverId}/driverStandings`)
        return data.StandingsTable?.StandingsLists?.[0]
      } catch {
        return undefined
      }
    }),
  )
  return lists.filter((l): l is StandingsList => !!l?.DriverStandings?.length)
}

export async function getLaps(
  season: string,
  round: string,
  onProgress?: (done: number, total: number) => void,
): Promise<Lap[]> {
  const pages = await apiAll(`/${season}/${round}/laps`, onProgress)
  const byLap = new Map<number, Lap>()
  for (const page of pages) {
    for (const lap of page.RaceTable?.Races[0]?.Laps ?? []) {
      const n = Number(lap.number)
      const existing = byLap.get(n)
      if (existing) existing.Timings.push(...lap.Timings)
      else byLap.set(n, { number: lap.number, Timings: [...lap.Timings] })
    }
  }
  return [...byLap.values()].sort((a, b) => Number(a.number) - Number(b.number))
}

export async function getPitStops(season: string, round: string): Promise<PitStop[]> {
  const pages = await apiAll(`/${season}/${round}/pitstops`).catch(() => [] as MRData[])
  return pages.flatMap((p) => p.RaceTable?.Races[0]?.PitStops ?? [])
}

export type { DriverStanding, ConstructorStanding }
