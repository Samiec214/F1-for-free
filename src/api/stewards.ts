/**
 * Decyzje sędziów po wyścigu. Kary nakładane po mecie (np. +5 s) Jolpica nanosi czasem
 * z opóźnieniem, a OpenF1 ma już poprawioną kolejność. Przez kilka dni po wyścigu
 * porównujemy obie listy i – gdy się różnią – pokazujemy kolejność i punkty po karach,
 * oznaczone jako wstępne. Gdy Jolpica się zaktualizuje, różnic nie ma i nic się nie zmienia.
 */
import { resolver } from './fresh'
import { findRaceSession, getSessionDrivers, getSessionResult, OPENF1_FIRST_SEASON } from './openf1'
import { pointsFor } from '../lib/of1race'
import type { ConstructorStanding, DriverStanding, Race, RaceResult, StandingsList } from './types'

/** Tyle dni po wyścigu sprawdzamy, czy sędziowie czegoś nie zmienili. */
const WINDOW_MS = 7 * 86400e3

interface Final {
  position: number | null
  points: number
  dsq: boolean
}

const memo = new Map<string, Promise<Map<string, Final> | null>>()

async function load(race: Race): Promise<Map<string, Final> | null> {
  const session = await findRaceSession(race.season, race.date)
  if (!session) return null
  const [results, drivers, resolve] = await Promise.all([
    getSessionResult(session.session_key),
    getSessionDrivers(session.session_key),
    resolver(race.season),
  ])
  if (!results?.length) return null
  const info = new Map(drivers.map((d) => [d.driver_number, d]))
  const out = new Map<string, Final>()
  for (const r of results) {
    const d = info.get(r.driver_number) ?? { driver_number: r.driver_number }
    const who = resolve(d)
    if (!who) return null // nie wszystkich da się dopasować – nie ryzykujemy błędnej poprawki
    const classified = !!r.position && !r.dsq && !r.dns
    out.set(who.Driver.driverId, {
      position: classified ? r.position : null,
      points: r.dsq ? 0 : (r.points ?? pointsFor(classified ? r.position : null)),
      dsq: !!r.dsq,
    })
  }
  return out
}

function finals(race: Race): Promise<Map<string, Final> | null> {
  const key = `${race.season}/${race.round}`
  let p = memo.get(key)
  if (!p) {
    p = load(race).catch(() => null)
    memo.set(key, p)
  }
  return p
}

const recent = (race: Race) => {
  const t = new Date(`${race.date}T${race.time ?? '12:00:00Z'}`).getTime()
  return Number(race.season) >= OPENF1_FIRST_SEASON && Date.now() - t < WINDOW_MS && Date.now() > t
}

export interface Correction {
  race: Race
  /** zmiana punktów wg kierowcy / zespołu (tylko niezerowe) */
  drivers: Map<string, number>
  teams: Map<string, number>
  winner?: { from: RaceResult; to: RaceResult }
}

/**
 * Wynik wyścigu z Jolpica poprawiony o decyzje sędziów z OpenF1 albo null, gdy nie ma czego poprawiać.
 * Zachowujemy dane z Jolpica (czasy, okrążenia, pole startowe); zmieniamy miejsca i punkty.
 */
export async function stewardsCorrection(race: Race | null): Promise<Correction | null> {
  if (!race?.Results?.length || race.provisional || !recent(race)) return null
  const f = await finals(race)
  if (!f || f.size !== race.Results.length) return null
  if (race.Results.some((r) => !f.has(r.Driver.driverId))) return null
  const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  // ten sam zestaw punktów, tylko inaczej rozdzielony – inaczej to raczej błąd danych niż kara
  if (total(race.Results.map((r) => Number(r.points) || 0)) !== total([...f.values()].map((x) => x.points))) return null

  const drivers = new Map<string, number>()
  const teams = new Map<string, number>()
  let changed = false
  const rows = race.Results.map((r) => {
    const x = f.get(r.Driver.driverId)!
    const before = Number(r.points) || 0
    const diff = x.points - before
    const posText = x.position ? String(x.position) : x.dsq ? 'D' : r.positionText
    if (diff || posText !== r.positionText) changed = true
    if (diff) {
      drivers.set(r.Driver.driverId, (drivers.get(r.Driver.driverId) ?? 0) + diff)
      teams.set(r.Constructor.constructorId, (teams.get(r.Constructor.constructorId) ?? 0) + diff)
    }
    const moved = posText !== r.positionText
    return {
      ...r,
      positionText: posText,
      points: String(x.points),
      // czas po karze nie jest znany z Jolpica – nie pokazujemy nieaktualnego
      ...(moved && r.positionText !== '1' ? { Time: undefined } : {}),
      ...(x.dsq ? { status: 'Disqualified' } : {}),
    }
  })
  if (!changed) return null
  const rank = (r: RaceResult) => (/^\d+$/.test(r.positionText) ? Number(r.positionText) : 1000 + Number(r.position))
  rows.sort((a, b) => rank(a) - rank(b))
  const Results = rows.map((r, i) => ({ ...r, position: String(i + 1) }))
  const oldWinner = race.Results.find((r) => r.positionText === '1')
  const newWinner = Results.find((r) => r.positionText === '1')
  return {
    race: { ...race, Results, provisional: true },
    drivers,
    teams,
    ...(oldWinner && newWinner && oldWinner.Driver.driverId !== newWinner.Driver.driverId
      ? { winner: { from: oldWinner, to: newWinner } }
      : {}),
  }
}

const fmt = (n: number) => String(Math.round(n * 10) / 10)

function rerank<T extends { points: string; wins: string; position?: string; positionText: string }>(rows: T[]): T[] {
  const before = new Map(rows.map((r, i) => [r, i]))
  return [...rows]
    .sort((a, b) => Number(b.points) - Number(a.points) || Number(b.wins) - Number(a.wins) || before.get(a)! - before.get(b)!)
    .map((r, i) => ({ ...r, position: String(i + 1), positionText: String(i + 1) }))
}

/** Klasyfikacja kierowców po uwzględnieniu poprawki. */
export function correctDrivers(list: StandingsList, c: Correction): StandingsList {
  const rows: DriverStanding[] = (list.DriverStandings ?? []).map((d) => {
    const id = d.Driver.driverId
    let wins = Number(d.wins)
    if (c.winner?.from.Driver.driverId === id) wins--
    if (c.winner?.to.Driver.driverId === id) wins++
    return { ...d, points: fmt(Number(d.points) + (c.drivers.get(id) ?? 0)), wins: String(wins) }
  })
  return { ...list, DriverStandings: rerank(rows), provisional: [...(list.provisional ?? []), c.race.raceName] }
}

/** Klasyfikacja konstruktorów po uwzględnieniu poprawki. */
export function correctConstructors(list: StandingsList, c: Correction): StandingsList {
  const rows: ConstructorStanding[] = (list.ConstructorStandings ?? []).map((t) => {
    const id = t.Constructor.constructorId
    let wins = Number(t.wins)
    if (c.winner?.from.Constructor.constructorId === id) wins--
    if (c.winner?.to.Constructor.constructorId === id) wins++
    return { ...t, points: fmt(Number(t.points) + (c.teams.get(id) ?? 0)), wins: String(wins) }
  })
  return { ...list, ConstructorStandings: rerank(rows), provisional: [...(list.provisional ?? []), c.race.raceName] }
}
