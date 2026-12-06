import type { Lap, PitStop, RaceResult } from '../api/types'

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
export function fromOpenF1(input: OF1RaceInput): { results: RaceResult[]; laps: Lap[]; pits: PitStop[] } | null {
  const info = new Map(input.drivers.map((d) => [d.driver_number, d]))
  const idOf = (n: number) => {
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
  const winnerLaps = Math.max(0, ...input.results.filter((r) => r.position === 1).map((r) => r.number_of_laps ?? 0))
  const results: RaceResult[] = [...input.results]
    .sort((a, b) => (a.position ?? 99) - (b.position ?? 99))
    .map((r, i) => {
      const d = info.get(r.driver_number)
      const id = idOf(r.driver_number)
      const lapsDone = r.number_of_laps ?? (endAt.get(r.driver_number)?.length ?? 1) - 1
      const status = r.dsq
        ? 'Disqualified'
        : r.dns
          ? 'Did not start'
          : r.dnf
            ? 'Retired'
            : winnerLaps && lapsDone < winnerLaps
              ? `+${winnerLaps - lapsDone} Lap${winnerLaps - lapsDone > 1 ? 's' : ''}`
              : 'Finished'
      const colour = d?.team_colour?.replace('#', '') ?? ''
      return {
        number: String(r.driver_number),
        position: String(r.position ?? i + 1),
        positionText: r.position ? String(r.position) : r.dsq ? 'D' : 'R',
        points: String(r.points ?? 0),
        Driver: {
          driverId: id,
          code: d?.name_acronym ?? undefined,
          givenName: d?.first_name ?? '',
          familyName: d?.last_name ?? d?.full_name ?? `#${r.driver_number}`,
        },
        Constructor: { constructorId: `of1:${colour}`, name: d?.team_name ?? '' },
        grid: firstPos.get(id) ?? String(input.results.length),
        laps: String(lapsDone),
        status,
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
