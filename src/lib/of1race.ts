import type { Constructor, Driver, Lap, PitStop, RaceResult } from '../api/types'

/** Surowe dane wyścigu z OpenF1 – używane, gdy Jolpica jeszcze nie opublikowała wyników (kilka godzin po mecie). */
export interface OF1Driver {
  driver_number: number
  name_acronym?: string | null
  first_name?: string | null
  last_name?: string | null
  full_name?: string | null
  team_name?: string | null
  team_colour?: string | null
}
export interface OF1Result {
  position: number | null
  driver_number: number
  number_of_laps?: number | null
  points?: number | null
  dnf?: boolean | null
  dns?: boolean | null
  dsq?: boolean | null
  duration?: number | number[] | null
  gap_to_leader?: number | string | number[] | null
}
export interface OF1RaceLap {
  driver_number: number
  lap_number: number
  date_start: string | null
  lap_duration: number | null
}
export interface OF1Pit {
  driver_number: number
  lap_number: number
  pit_duration?: number | null
  stop_duration?: number | null
  lane_duration?: number | null
}

export interface OF1RaceInput {
  drivers: OF1Driver[]
  results: OF1Result[]
  laps: OF1RaceLap[]
  pits: OF1Pit[]
  /** pozycje przed startem (pole startowe) z /position */
  grid?: { driver_number: number; position: number }[]
}

/** Dopasowanie numeru startowego z OpenF1 do kierowcy i zespołu z Jolpica (żeby działały linki i kolory). */
export type Resolve = (d: OF1Driver) => { Driver: Driver; Constructor: Constructor } | undefined

const RACE_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]
const SPRINT_POINTS = [8, 7, 6, 5, 4, 3, 2, 1]
/** Punkty wg miejsca – gdy OpenF1 nie poda punktów. */
export const pointsFor = (pos: number | null | undefined, sprint = false) =>
  pos ? ((sprint ? SPRINT_POINTS : RACE_POINTS)[pos - 1] ?? 0) : 0

const num = (v: number | number[] | string | null | undefined) =>
  typeof v === 'number' ? v : Array.isArray(v) ? (v[v.length - 1] ?? null) : null

const fmtRaceTime = (sec: number) => {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = (sec % 60).toFixed(3).padStart(6, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** Identyfikator zespołu z kolorem z OpenF1 (np. „of1:3671C6”) – kolor czyta `of1Color`. */
export const of1Color = (constructorId: string) =>
  constructorId.startsWith('of1:') && /^[0-9a-f]{6}$/i.test(constructorId.slice(4)) ? `#${constructorId.slice(4)}` : null

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')

const fmtTime = (sec: number) => {
  const m = Math.floor(sec / 60)
  return `${m}:${(sec - m * 60).toFixed(3).padStart(6, '0')}`
}

/**
 * Zamienia dane z OpenF1 na kształt Jolpica (wyniki, okrążenia z pozycjami, pit stopy),
 * żeby symulacja mogła działać od razu po wyścigu.
 */
export function fromOpenF1(
  input: OF1RaceInput,
  opts: { resolve?: Resolve; sprint?: boolean } = {},
): { results: RaceResult[]; laps: Lap[]; pits: PitStop[] } | null {
  const info = new Map(input.drivers.map((d) => [d.driver_number, d]))
  const resolved = new Map<number, ReturnType<Resolve>>()
  const who = (n: number) => {
    if (!resolved.has(n)) resolved.set(n, opts.resolve?.(info.get(n) ?? { driver_number: n }))
    return resolved.get(n)
  }
  const idOf = (n: number) => {
    const r = who(n)
    if (r) return r.Driver.driverId
    const d = info.get(n)
    return d?.last_name ? slug(`${d.first_name ?? ''} ${d.last_name}`) : `nr_${n}`
  }

  // Czas na końcu każdego okrążenia liczymy z chwil startu kolejnych okrążeń (wspólny zegar),
  // a ostatnie okrążenie – z jego długości.
  const byDriver = new Map<number, OF1RaceLap[]>()
  for (const l of input.laps) {
    if (!byDriver.has(l.driver_number)) byDriver.set(l.driver_number, [])
    byDriver.get(l.driver_number)!.push(l)
  }
  const starts = input.laps.filter((l) => l.lap_number === 1 && l.date_start).map((l) => new Date(l.date_start!).getTime())
  const lap2 = input.laps.filter((l) => l.lap_number === 2 && l.date_start).map((l) => new Date(l.date_start!).getTime())
  if (!lap2.length) return null
  const durations = input.laps.map((l) => l.lap_duration).filter((x): x is number => !!x).sort((a, b) => a - b)
  const median = durations[Math.floor(durations.length / 2)] ?? 90
  // Start wyścigu: najlepiej „początek okr. 2 minus czas okr. 1” (OpenF1 zwykle nie podaje startu okr. 1).
  const first = new Map(input.laps.filter((l) => l.lap_number === 1).map((l) => [l.driver_number, l]))
  const fromLap1 = input.laps
    .filter((l) => l.lap_number === 2 && l.date_start && first.get(l.driver_number)?.lap_duration)
    .map((l) => new Date(l.date_start!).getTime() - first.get(l.driver_number)!.lap_duration! * 1000)
  const t0 = fromLap1.length
    ? Math.min(...fromLap1)
    : starts.length
      ? Math.min(...starts)
      : Math.min(...lap2) - median * 1.1 * 1000

  const endAt = new Map<number, number[]>() // driver -> [_, koniec okr. 1, koniec okr. 2, ...] w s od startu
  for (const [num, list] of byDriver) {
    list.sort((a, b) => a.lap_number - b.lap_number)
    const at = new Map(list.map((l) => [l.lap_number, l]))
    const cum: number[] = [0]
    const last = Math.max(...list.map((l) => l.lap_number))
    for (let n = 1; n <= last; n++) {
      const next = at.get(n + 1)?.date_start
      const own = at.get(n)
      let end: number | undefined
      if (next) end = (new Date(next).getTime() - t0) / 1000
      else if (own?.lap_duration) end = cum[n - 1] + own.lap_duration
      if (end == null && n === last) break // nieukończone ostatnie okrążenie (np. awaria) – pomijamy
      cum.push(end != null && end > cum[n - 1] ? end : cum[n - 1] + median)
    }
    endAt.set(num, cum)
  }

  const maxLap = Math.max(0, ...[...endAt.values()].map((c) => c.length - 1))
  const laps: Lap[] = []
  for (let n = 1; n <= maxLap; n++) {
    const done = [...endAt.entries()].filter(([, c]) => c.length > n).sort((a, b) => a[1][n] - b[1][n])
    laps.push({
      number: String(n),
      Timings: done.map(([num, c], i) => ({ driverId: idOf(num), position: String(i + 1), time: fmtTime(c[n] - c[n - 1]) })),
    })
  }

  const firstPos = new Map(laps[0]?.Timings.map((t) => [t.driverId, t.position]) ?? [])
  const gridPos = new Map<number, number>()
  for (const g of input.grid ?? []) if (!gridPos.has(g.driver_number)) gridPos.set(g.driver_number, g.position)
  const winnerLaps = Math.max(0, ...input.results.filter((r) => r.position === 1).map((r) => r.number_of_laps ?? 0))

  // Najszybsze okrążenie każdego kierowcy (do kolumny i rankingu).
  const best = new Map<number, { lap: number; time: number }>()
  for (const l of input.laps) {
    if (!l.lap_duration || l.lap_number < 2) continue
    const b = best.get(l.driver_number)
    if (!b || l.lap_duration < b.time) best.set(l.driver_number, { lap: l.lap_number, time: l.lap_duration })
  }
  const bestRank = new Map([...best.entries()].sort((a, b) => a[1].time - b[1].time).map(([n], i) => [n, i + 1]))

  const ordered = [...input.results].sort((a, b) => {
    // sklasyfikowani wg miejsca, potem niesklasyfikowani wg liczby okrążeń, na końcu DSQ/DNS
    const rank = (r: OF1Result) => (r.dsq ? 3 : r.dns ? 2 : r.position ? 0 : 1)
    return rank(a) - rank(b) || (a.position ?? 99) - (b.position ?? 99) || (b.number_of_laps ?? 0) - (a.number_of_laps ?? 0)
  })
  const results: RaceResult[] = ordered.map((r, i) => {
    const d = info.get(r.driver_number)
    const id = idOf(r.driver_number)
    const known = who(r.driver_number)
    const lapsDone = r.number_of_laps ?? (endAt.get(r.driver_number)?.length ?? 1) - 1
    const classified = !!r.position && !r.dsq && !r.dns
    const status = r.dsq
      ? 'Disqualified'
      : r.dns
        ? 'Did not start'
        : r.dnf || !r.position
          ? 'Retired'
          : winnerLaps && lapsDone < winnerLaps
            ? `+${winnerLaps - lapsDone} Lap${winnerLaps - lapsDone > 1 ? 's' : ''}`
            : 'Finished'
    const colour = d?.team_colour?.replace('#', '') ?? ''
    const total = num(r.duration)
    const gap = r.gap_to_leader
    const time =
      r.position === 1 && total
        ? { millis: String(Math.round(total * 1000)), time: fmtRaceTime(total) }
        : classified && typeof gap === 'number' && gap > 0 && status === 'Finished'
          ? { time: `+${gap.toFixed(3)}` }
          : undefined
    const b = best.get(r.driver_number)
    return {
      number: String(r.driver_number),
      position: String(i + 1),
      positionText: classified ? String(r.position) : r.dsq ? 'D' : r.dns ? 'W' : 'R',
      points: String(r.dsq ? 0 : (r.points ?? pointsFor(classified ? r.position : null, opts.sprint))),
      Driver: known?.Driver ?? {
        driverId: id,
        code: d?.name_acronym ?? undefined,
        givenName: d?.first_name ?? '',
        familyName: d?.last_name ?? d?.full_name ?? `#${r.driver_number}`,
      },
      Constructor: known?.Constructor ?? { constructorId: `of1:${colour}`, name: d?.team_name ?? '' },
      grid: String(gridPos.get(r.driver_number) ?? firstPos.get(id) ?? input.results.length),
      laps: String(lapsDone),
      status,
      ...(time ? { Time: time } : {}),
      ...(b ? { FastestLap: { rank: String(bestRank.get(r.driver_number)), lap: String(b.lap), Time: { time: fmtTime(b.time) } } } : {}),
    }
  })

  const count = new Map<number, number>()
  const pits: PitStop[] = input.pits.map((p) => {
    const k = (count.get(p.driver_number) ?? 0) + 1
    count.set(p.driver_number, k)
    const dur = p.stop_duration ?? p.pit_duration ?? p.lane_duration
    return { driverId: idOf(p.driver_number), lap: String(p.lap_number), stop: String(k), time: '', duration: dur ? dur.toFixed(1) : '' }
  })

  return results.length ? { results, laps, pits } : null
}
