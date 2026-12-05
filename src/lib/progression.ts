import type { Race } from '../api/types'

export interface Series {
  id: string
  name: string
  color: string
}

/** Narastające punkty po każdej rundzie (wyścig + sprint). */
export function pointsProgression(
  races: Race[],
  sprints: Race[],
  by: 'driver' | 'constructor',
  colorOf: (constructorId: string) => string,
  top = 10,
): { rows: Record<string, number | string>[]; series: Series[] } {
  const sprintByRound = new Map(sprints.map((s) => [s.round, s.SprintResults ?? []]))
  const totals = new Map<string, number>()
  const meta = new Map<string, Series>()
  const rows: Record<string, number | string>[] = []

  for (const race of races) {
    const all = [...(race.Results ?? []), ...(sprintByRound.get(race.round) ?? [])]
    for (const r of all) {
      const id = by === 'driver' ? r.Driver.driverId : r.Constructor.constructorId
      totals.set(id, (totals.get(id) ?? 0) + Number(r.points))
      if (!meta.has(id) || by === 'driver') {
        meta.set(id, {
          id,
          name: by === 'driver' ? r.Driver.code ?? r.Driver.familyName : r.Constructor.name,
          color: colorOf(r.Constructor.constructorId),
        })
      }
    }
    const row: Record<string, number | string> = {
      round: Number(race.round),
      label: race.raceName.replace(' Grand Prix', ''),
    }
    totals.forEach((v, k) => (row[k] = v))
    rows.push(row)
  }

  const series = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)
    .map(([id]) => meta.get(id)!)

  return { rows, series }
}
