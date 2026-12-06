import type { Lap, PitStop, RaceResult } from '../api/types'
import { parseLapTime } from './format'

export interface ReplayDriver {
  id: string
  /** numer startowy w tym wyścigu (do łączenia z OpenF1) */
  number: number
  code: string
  name: string
  color: string
  teamName: string
  grid: number
  finalPos: string
  status: string
  finished: boolean
  /** cum[k] = czas (s) od startu do końca okrążenia k; cum[0] = 0 */
  cum: number[]
  lapTimes: (number | null)[]
  lapPos: number[]
  pits: { lap: number; duration: string }[]
}

export interface ReplayEvent {
  t: number
  lap: number
  kind: 'pit' | 'out' | 'lead' | 'fastest' | 'pass' | 'finish'
  text: string
  color?: string
}

export interface ReplayModel {
  drivers: ReplayDriver[]
  totalLaps: number
  duration: number
  events: ReplayEvent[]
}

const isFinisher = (status: string) => status === 'Finished' || /^\+\d+ Laps?$/.test(status) || status === 'Lapped'

export function buildReplay(
  laps: Lap[],
  pitStops: PitStop[],
  results: RaceResult[],
  colorOf: (constructorId: string) => string,
): ReplayModel {
  const byId = new Map<string, ReplayDriver>()
  for (const r of results) {
    byId.set(r.Driver.driverId, {
      id: r.Driver.driverId,
      number: Number(r.number),
      code: r.Driver.code ?? r.Driver.familyName.slice(0, 3).toUpperCase(),
      name: `${r.Driver.givenName} ${r.Driver.familyName}`,
      color: colorOf(r.Constructor.constructorId),
      teamName: r.Constructor.name,
      grid: Number(r.grid) || 99,
      finalPos: r.positionText,
      status: r.status,
      finished: isFinisher(r.status),
      cum: [0],
      lapTimes: [null],
      lapPos: [Number(r.grid) || 99],
      pits: [],
    })
  }

  // Okrążenia i postoje pochodzą z Jolpica, a wyniki (od 1950) z F1DB – identyfikatory kierowców
  // bywają różne (np. „antonelli” vs „kimi_antonelli”, „sainz” vs „carlos_sainz_jr”).
  const find = driverMatcher([...byId.keys()])

  // Mediana czasu okrążenia – zapas, gdy w danych brakuje pojedynczego czasu.
  const allTimes = laps.flatMap((l) => l.Timings.map((t) => parseLapTime(t.time))).filter((x): x is number => x != null)
  allTimes.sort((a, b) => a - b)
  const median = allTimes[Math.floor(allTimes.length / 2)] ?? 90

  for (const lap of laps) {
    const n = Number(lap.number)
    for (const t of lap.Timings) {
      const d = byId.get(find(t.driverId) ?? '')
      if (!d) continue
      const time = parseLapTime(t.time)
      while (d.cum.length < n) {
        d.cum.push(d.cum[d.cum.length - 1] + median)
        d.lapTimes.push(null)
        d.lapPos.push(d.lapPos[d.lapPos.length - 1])
      }
      d.cum[n] = d.cum[n - 1] + (time ?? median)
      d.lapTimes[n] = time
      d.lapPos[n] = Number(t.position)
    }
  }

  for (const p of pitStops) byId.get(find(p.driverId) ?? '')?.pits.push({ lap: Number(p.lap), duration: p.duration })

  const drivers = [...byId.values()].filter((d) => d.cum.length > 1 || d.grid !== 99)
  const totalLaps = Math.max(0, ...drivers.map((d) => d.cum.length - 1))
  const duration = Math.max(0, ...drivers.map((d) => d.cum[d.cum.length - 1]))

  // Zdarzenia do „komentarza”.
  const events: ReplayEvent[] = []
  for (const d of drivers) {
    for (const p of d.pits) {
      events.push({
        t: d.cum[Math.min(p.lap, d.cum.length - 1)] ?? 0,
        lap: p.lap,
        kind: 'pit',
        text: `${d.code} zjeżdża do boksu (postój ${p.duration} s)`,
        color: d.color,
      })
    }
    const last = d.cum.length - 1
    if (!d.finished && last < totalLaps) {
      events.push({
        t: d.cum[last] + 1,
        lap: last + 1,
        kind: 'out',
        text: `${d.code} odpada z wyścigu – ${d.status}`,
        color: d.color,
      })
    }
  }

  let leader = ''
  let bestLap = Infinity
  for (let n = 1; n <= totalLaps; n++) {
    const onLap = drivers.filter((d) => d.lapPos[n] != null && d.cum.length > n)
    const lead = onLap.find((d) => d.lapPos[n] === 1)
    if (lead && lead.id !== leader) {
      events.push({
        t: lead.cum[n],
        lap: n,
        kind: 'lead',
        text: n === 1 ? `${lead.code} prowadzi po pierwszym okrążeniu` : `${lead.code} obejmuje prowadzenie!`,
        color: lead.color,
      })
      leader = lead.id
    }
    for (const d of onLap) {
      const lt = d.lapTimes[n]
      if (lt != null && lt < bestLap && n > 1) {
        bestLap = lt
        events.push({
          t: d.cum[n],
          lap: n,
          kind: 'fastest',
          text: `${d.code} – najszybsze okrążenie: ${formatLap(lt)}`,
          color: d.color,
        })
      }
      const prev = d.lapPos[n - 1]
      const now = d.lapPos[n]
      const pittedNow = d.pits.some((p) => p.lap === n || p.lap === n - 1)
      if (n > 1 && prev && now && now < prev && now <= 5 && !pittedNow) {
        events.push({
          t: d.cum[n],
          lap: n,
          kind: 'pass',
          text: `${d.code} awansuje na P${now}`,
          color: d.color,
        })
      }
    }
  }
  const winner = drivers.find((d) => d.finalPos === '1')
  if (winner) {
    events.push({
      t: winner.cum[winner.cum.length - 1],
      lap: totalLaps,
      kind: 'finish',
      text: `🏁 ${winner.name} wygrywa wyścig!`,
      color: winner.color,
    })
  }
  events.sort((a, b) => a.t - b.t)

  return { drivers, totalLaps, duration, events }
}

function formatLap(s: number) {
  const m = Math.floor(s / 60)
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, '0')}`
}

export interface CarState {
  d: ReplayDriver
  /** okrążenia ukończone + ułamek bieżącego */
  progress: number
  lap: number
  out: boolean
  done: boolean
  inPit: boolean
  gap: string
  lastLap: number | null
}

/** Stan wszystkich bolidów w chwili t (sekundy od startu). */
export function stateAt(model: ReplayModel, t: number): CarState[] {
  const cars = model.drivers.map((d) => {
    const last = d.cum.length - 1
    let k = 0
    // wyszukiwanie binarne: ostatnie ukończone okrążenie
    let lo = 0
    let hi = last
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (d.cum[mid] <= t) {
        k = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    const done = k >= last
    const out = done && !d.finished && last < model.totalLaps
    const frac = done ? 0 : (t - d.cum[k]) / (d.cum[k + 1] - d.cum[k] || 1)
    const inPit = !done && d.pits.some((p) => p.lap === k + 1) && frac > 0.85
    return {
      d,
      progress: out ? -1 + k / 1000 : k + Math.min(frac, 0.999),
      lap: k,
      out,
      done,
      inPit: inPit || (!done && k > 0 && d.pits.some((p) => p.lap === k) && frac < 0.12),
      gap: '',
      lastLap: d.lapTimes[k] ?? null,
    }
  })

  cars.sort((a, b) => {
    if (a.out !== b.out) return a.out ? 1 : -1
    if (t <= 0) return a.d.grid - b.d.grid
    // Kolejność jak na wieży czasowej: kto przejechał więcej okrążeń, a przy równej liczbie – kto pierwszy minął linię.
    if (a.lap !== b.lap) return b.lap - a.lap
    if (a.lap === 0) return a.d.grid - b.d.grid
    return a.d.cum[a.lap] - b.d.cum[b.lap]
  })

  const leader = cars[0]
  for (const c of cars) {
    if (c === leader) c.gap = t <= 0 ? 'Start' : leader.done ? '🏁' : `Okr. ${Math.min(leader.lap + 1, model.totalLaps)}`
    else if (c.out) c.gap = 'OUT'
    else if (c.lap === 0) c.gap = '–'
    else {
      const lapDown = leader.lap - c.lap
      const ref = leader.d.cum[c.lap]
      if (lapDown >= 1 && (c.lap + 1 >= leader.d.cum.length || leader.d.cum[c.lap + 1] < c.d.cum[c.lap])) {
        const behind = leader.d.cum.filter((x) => x < c.d.cum[c.lap]).length - 1 - c.lap
        c.gap = behind >= 1 ? `+${behind} okr.` : `+${(c.d.cum[c.lap] - ref).toFixed(1)}`
      } else {
        const g = c.d.cum[c.lap] - ref
        c.gap = g >= 60 ? `+${Math.floor(g / 60)}:${(g % 60).toFixed(1).padStart(4, '0')}` : `+${g.toFixed(3)}`
      }
    }
  }
  return cars
}

/**
 * Dopasowuje identyfikator kierowcy z Jolpica do identyfikatora z wyników (F1DB):
 * najpierw dokładnie, potem po całych członach nazwy („sainz” ⊂ „carlos_sainz_jr”).
 */
export function driverMatcher(ids: string[]) {
  const set = new Set(ids)
  const cache = new Map<string, string | undefined>()
  return (jid: string): string | undefined => {
    if (set.has(jid)) return jid
    if (cache.has(jid)) return cache.get(jid)
    const needle = `_${jid.replace(/-/g, '_')}_`
    const hits = ids.filter((id) => `_${id}_`.includes(needle))
    const hit = hits.length === 1 ? hits[0] : undefined
    cache.set(jid, hit)
    return hit
  }
}
