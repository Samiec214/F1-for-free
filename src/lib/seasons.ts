import type { Race, StandingsList } from '../api/types'

/**
 * Sezony kariery: oficjalna klasyfikacja tam, gdzie ją mamy, a dla brakujących
 * sezonów (jeszcze się wczytują albo API odmówiło) – suma z wyników wyścigów.
 */
export function mergeSeasons(races: Race[], official: StandingsList[] | undefined) {
  const bySeason = new Map((official ?? []).map((l) => [l.season, l]))
  const seasons = [...new Set(races.map((r) => r.season))].sort()
  let estimated = 0
  const lists = seasons.map((season): StandingsList => {
    const real = bySeason.get(season)
    if (real) return real
    estimated++
    const rows = races.filter((r) => r.season === season).flatMap((r) => r.Results ?? [])
    const teams = [...new Map(rows.map((x) => [x.Constructor.constructorId, x.Constructor])).values()]
    return {
      season,
      round: '',
      DriverStandings: rows.length
        ? [
            {
              position: '',
              positionText: '–',
              points: String(Math.round(rows.reduce((a, x) => a + Number(x.points || 0), 0) * 10) / 10),
              wins: String(rows.filter((x) => x.position === '1').length),
              Driver: rows[0].Driver,
              Constructors: teams,
            },
          ]
        : [],
    }
  })
  return { lists, estimated }
}
