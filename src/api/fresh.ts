/**
 * Świeże wyniki: Jolpica publikuje wyniki kilka godzin po wyścigu (czasem później),
 * a OpenF1 ma je zaraz po mecie. Gdy Jolpica nie ma jeszcze danej rundy, bierzemy
 * wstępny wynik z OpenF1 i dopasowujemy kierowców i zespoły do identyfikatorów z Jolpica.
 * Gdy Jolpica dane opublikuje, wszystko przełącza się samo (wstępnych danych nie zapisujemy na stałe).
 */
import { fromOpenF1, type OF1Driver, type Resolve } from '../lib/of1race'
import { api } from './client'
import { findRaceSession, getRaceBundle, OPENF1_FIRST_SEASON } from './openf1'
import type { Constructor, Driver, Lap, PitStop, Race, RaceResult } from './types'

export type SessionKind = 'race' | 'sprint'

export interface FreshBundle {
  race: Race
  results: RaceResult[]
  laps: Lap[]
  pits: PitStop[]
}

/** Po tylu minutach od końca sesji OpenF1 ma już komplet wyników. */
const SETTLE_MS = 10 * 60 * 1000
/** Wstępne dane trzymamy w pamięci krótko – OpenF1 i sędziowie mogą je jeszcze poprawić. */
const MEMO_MS = 5 * 60 * 1000

const memo = new Map<string, { at: number; p: Promise<FreshBundle | null> }>()

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(f1|team|racing|formula|one|scuderia)\b/g, '')
    .replace(/[^a-z0-9]/g, '')

async function scheduleRace(season: string, round: string): Promise<Race | undefined> {
  const data = await api(`/${season}`, { limit: 100 })
  return data.RaceTable?.Races.find((r) => r.round === round)
}

/** Kierowcy i ich zespoły z Jolpica – do przypięcia wyników z OpenF1 do właściwych profili. */
export async function resolver(season: string): Promise<Resolve> {
  const [driversData, lastData, consData] = await Promise.all([
    api(`/${season}/drivers`, { limit: 100 }).catch(() => null),
    api(`/${season}/last/results`, { limit: 100 }).catch(() => null),
    api(`/${season}/constructors`, { limit: 100 }).catch(() => null),
  ])
  const drivers = driversData?.DriverTable?.Drivers ?? []
  const lastTeam = new Map<string, Constructor>()
  for (const r of lastData?.RaceTable?.Races[0]?.Results ?? []) lastTeam.set(r.Driver.driverId, r.Constructor)
  const constructors = consData?.ConstructorTable?.Constructors ?? []

  const teamByName = (name?: string | null): Constructor | undefined => {
    if (!name) return undefined
    const n = norm(name)
    return (
      constructors.find((c) => norm(c.name) === n) ??
      constructors.find((c) => {
        const m = norm(c.name)
        return n.length >= 4 && m.length >= 4 && (m.includes(n) || n.includes(m))
      })
    )
  }
  const findDriver = (d: OF1Driver): Driver | undefined => {
    const byCode = d.name_acronym ? drivers.filter((x) => x.code === d.name_acronym) : []
    if (byCode.length === 1) return byCode[0]
    const byNumber = drivers.filter((x) => x.permanentNumber === String(d.driver_number))
    if (byNumber.length === 1) return byNumber[0]
    const last = d.last_name ? norm(d.last_name) : ''
    const byName = last ? drivers.filter((x) => norm(x.familyName) === last) : []
    return byName.length === 1 ? byName[0] : undefined
  }
  return (d) => {
    const driver = findDriver(d)
    if (!driver) return undefined
    // zespół z nazwy w OpenF1 (aktualny), a gdy się nie da – z ostatniego wyścigu w Jolpica
    const team = teamByName(d.team_name) ?? lastTeam.get(driver.driverId)
    return team ? { Driver: driver, Constructor: team } : undefined
  }
}

async function load(season: string, round: string, kind: SessionKind): Promise<FreshBundle | null> {
  if (Number(season) < OPENF1_FIRST_SEASON) return null
  const info = await scheduleRace(season, round)
  if (!info) return null
  const sprint = kind === 'sprint'
  if (sprint && !info.Sprint) return null
  const date = sprint ? info.Sprint!.date : info.date
  const session = await findRaceSession(season, date, sprint)
  if (!session || session.is_cancelled) return null
  const end = new Date(session.date_end ?? session.date_start).getTime()
  if (end + SETTLE_MS > Date.now()) return null
  const [bundle, resolve] = await Promise.all([getRaceBundle(session), resolver(season)])
  if (!bundle.results?.length) return null
  const data = fromOpenF1(bundle, { resolve, sprint })
  if (!data?.results.length) return null
  const race: Race = { ...info, provisional: true, ...(sprint ? { SprintResults: data.results } : { Results: data.results }) }
  return { race, ...data }
}

/** Wstępny wynik wyścigu (lub sprintu) z OpenF1 albo null, gdy go nie ma / jeszcze za wcześnie. */
export function freshBundle(season: string, round: string, kind: SessionKind = 'race'): Promise<FreshBundle | null> {
  const key = `${season}/${round}/${kind}`
  const hit = memo.get(key)
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.p
  const p = load(season, round, kind).catch(() => null)
  memo.set(key, { at: Date.now(), p })
  return p
}

export async function freshRace(season: string, round: string, kind: SessionKind = 'race'): Promise<Race | null> {
  return (await freshBundle(season, round, kind))?.race ?? null
}
