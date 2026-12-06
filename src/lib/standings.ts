import type { ConstructorStanding, DriverStanding, Race, RaceResult, StandingsList } from '../api/types'

export interface RoundResults {
  race: Race | null
  sprint: Race | null
}

const pts = (r: RaceResult) => Number(r.points) || 0

/** Kolejność jak w F1: punkty, potem liczba zwycięstw, a przy remisie – dotychczasowa kolejność. */
function rank<T extends { points: string; wins: string; position?: string; positionText: string }>(rows: T[]): T[] {
  const before = new Map(rows.map((r, i) => [r, i]))
  return [...rows]
    .sort((a, b) => Number(b.points) - Number(a.points) || Number(b.wins) - Number(a.wins) || before.get(a)! - before.get(b)!)
    .map((r, i) => ({ ...r, position: String(i + 1), positionText: String(i + 1) }))
}

const fmt = (n: number) => String(Math.round(n * 10) / 10)

function provisionalNames(base: StandingsList | null, rounds: RoundResults[]) {
  const names = rounds.filter((r) => r.race?.provisional || r.sprint?.provisional).map((r) => (r.race ?? r.sprint)!.raceName)
  return [...(base?.provisional ?? []), ...names]
}

function lastRound(base: StandingsList | null, rounds: RoundResults[]) {
  const done = rounds.filter((r) => r.race?.Results?.length || r.sprint?.SprintResults?.length)
  return done.length ? (done[done.length - 1].race ?? done[done.length - 1].sprint)!.round : (base?.round ?? '0')
}

/** Dolicza do klasyfikacji kierowców rundy, których w niej jeszcze nie ma. */
export function addDriverRounds(base: StandingsList | null, rounds: RoundResults[], season: string): StandingsList | null {
  const rows = new Map<string, DriverStanding>()
  for (const d of base?.DriverStandings ?? []) rows.set(d.Driver.driverId, { ...d })
  let changed = false
  for (const { race, sprint } of rounds) {
    for (const r of [...(race?.Results ?? []), ...(sprint?.SprintResults ?? [])]) {
      const id = r.Driver.driverId
      const row = rows.get(id) ?? { positionText: '-', points: '0', wins: '0', Driver: r.Driver, Constructors: [r.Constructor] }
      row.points = fmt(Number(row.points) + pts(r))
      if (race?.Results?.includes(r) && r.positionText === '1') row.wins = String(Number(row.wins) + 1)
      if (!row.Constructors.some((c) => c.constructorId === r.Constructor.constructorId)) row.Constructors = [...row.Constructors, r.Constructor]
      rows.set(id, row)
      changed = true
    }
  }
  if (!changed) return base
  return {
    season: base?.season ?? season,
    round: lastRound(base, rounds),
    DriverStandings: rank([...rows.values()]),
    provisional: provisionalNames(base, rounds),
  }
}

/** Dolicza do klasyfikacji konstruktorów rundy, których w niej jeszcze nie ma. */
export function addConstructorRounds(base: StandingsList | null, rounds: RoundResults[], season: string): StandingsList | null {
  const rows = new Map<string, ConstructorStanding>()
  for (const c of base?.ConstructorStandings ?? []) rows.set(c.Constructor.constructorId, { ...c })
  let changed = false
  for (const { race, sprint } of rounds) {
    for (const r of [...(race?.Results ?? []), ...(sprint?.SprintResults ?? [])]) {
      const id = r.Constructor.constructorId
      const row = rows.get(id) ?? { positionText: '-', points: '0', wins: '0', Constructor: r.Constructor }
      row.points = fmt(Number(row.points) + pts(r))
      if (race?.Results?.includes(r) && r.positionText === '1') row.wins = String(Number(row.wins) + 1)
      rows.set(id, row)
      changed = true
    }
  }
  if (!changed) return base
  return {
    season: base?.season ?? season,
    round: lastRound(base, rounds),
    ConstructorStandings: rank([...rows.values()]),
    provisional: provisionalNames(base, rounds),
  }
}
