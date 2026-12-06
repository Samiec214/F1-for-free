import { describe, expect, it } from 'vitest'
import { fromOpenF1, of1Color } from '../src/lib/of1race'
import { buildReplay } from '../src/lib/replay'

const T = (s: number) => new Date(Date.UTC(2026, 11, 6, 13, 0, 0) + s * 1000).toISOString()
const lap = (n: number, k: number, start: number, dur: number | null) => ({ driver_number: n, lap_number: k, date_start: T(start), lap_duration: dur })

describe('fromOpenF1', () => {
  const input = {
    drivers: [
      { driver_number: 1, name_acronym: 'VER', first_name: 'Max', last_name: 'Verstappen', team_name: 'Red Bull Racing', team_colour: '3671C6' },
      { driver_number: 12, name_acronym: 'ANT', first_name: 'Andrea Kimi', last_name: 'Antonelli', team_name: 'Mercedes', team_colour: '27F4D2' },
      { driver_number: 44, name_acronym: 'HAM', first_name: 'Lewis', last_name: 'Hamilton', team_name: 'Ferrari', team_colour: 'E80020' },
    ],
    results: [
      { position: 1, driver_number: 12, number_of_laps: 3, points: 25 },
      { position: 2, driver_number: 1, number_of_laps: 3, points: 18 },
      { position: null, driver_number: 44, number_of_laps: 1, dnf: true },
    ],
    laps: [
      lap(12, 1, 0, null), lap(12, 2, 100, 90), lap(12, 3, 190, 91),
      lap(1, 1, 0.5, null), lap(1, 2, 101, 92), lap(1, 3, 193, 90),
      lap(44, 1, 1, null),
    ],
    pits: [{ driver_number: 1, lap_number: 2, stop_duration: 2.4 }],
  }
  const out = fromOpenF1(input)!

  it('buduje wyniki, okrążenia z pozycjami i postoje', () => {
    expect(out.results.map((r) => [r.positionText, r.Driver.code, r.status])).toEqual([
      ['1', 'ANT', 'Finished'],
      ['2', 'VER', 'Finished'],
      ['R', 'HAM', 'Retired'],
    ])
    expect(out.laps).toHaveLength(3)
    expect(out.laps[1].Timings.map((t) => [t.driverId, t.position])).toEqual([
      ['andrea_kimi_antonelli', '1'],
      ['max_verstappen', '2'],
    ])
    expect(out.laps[0].Timings[0].time).toBe('1:40.000')
    expect(out.pits[0]).toMatchObject({ driverId: 'max_verstappen', lap: '2', duration: '2.4' })
    expect(of1Color(out.results[0].Constructor.constructorId)).toBe('#27F4D2')
  })

  it('działa z modelem symulacji', () => {
    const m = buildReplay(out.laps, out.pits, out.results, (id) => of1Color(id) ?? '#888')
    expect(m.drivers).toHaveLength(3)
    expect(m.totalLaps).toBe(3)
    expect(m.drivers.find((d) => d.code === 'ANT')!.cum[3]).toBeCloseTo(281)
  })
})

describe('fromOpenF1 – przypadki brzegowe', () => {
  const base = {
    drivers: [
      { driver_number: 1, name_acronym: 'NOR', first_name: 'Lando', last_name: 'Norris', team_name: 'McLaren', team_colour: 'F47600' },
      { driver_number: 3, name_acronym: 'VER', first_name: 'Max', last_name: 'Verstappen', team_name: 'Red Bull Racing', team_colour: '3671C6' },
      { driver_number: 44, name_acronym: 'HAM', first_name: 'Lewis', last_name: 'Hamilton', team_name: 'Ferrari', team_colour: 'E80020' },
      { driver_number: 5, name_acronym: 'BOR', first_name: 'Gabriel', last_name: 'Bortoleto', team_name: 'Audi', team_colour: '00e701' },
    ],
    results: [
      { position: 1, driver_number: 3, number_of_laps: 2, points: null, duration: 5256.635, gap_to_leader: 0 },
      { position: 2, driver_number: 1, number_of_laps: 2, points: null, gap_to_leader: 1.672 },
      { position: null, driver_number: 44, number_of_laps: 2, dsq: true },
      { position: null, driver_number: 5, number_of_laps: 1, dnf: true },
    ],
    laps: [
      lap(3, 1, 0, 90), lap(3, 2, 90, 88),
      lap(1, 1, 0, 90.5), lap(1, 2, 90.5, 89),
      lap(44, 1, 0, 91), lap(44, 2, 91, 87),
      lap(5, 1, 0, 93), lap(5, 2, 93, null),
    ],
    pits: [],
    grid: [
      { driver_number: 1, position: 1 },
      { driver_number: 3, position: 2 },
      { driver_number: 1, position: 2 },
    ],
  }
  const resolve = (d: { driver_number: number; name_acronym?: string | null }) =>
    d.name_acronym === 'VER'
      ? { Driver: { driverId: 'max_verstappen', code: 'VER', givenName: 'Max', familyName: 'Verstappen' }, Constructor: { constructorId: 'red_bull', name: 'Red Bull' } }
      : undefined

  it('kolejność, statusy, punkty z tabeli, czasy, DSQ i pole startowe', () => {
    const out = fromOpenF1(base, { resolve })!
    expect(out.results.map((r) => [r.positionText, r.Driver.code, r.status, r.points])).toEqual([
      ['1', 'VER', 'Finished', '25'],
      ['2', 'NOR', 'Finished', '18'],
      ['R', 'BOR', 'Retired', '0'],
      ['D', 'HAM', 'Disqualified', '0'],
    ])
    expect(out.results[0].Driver.driverId).toBe('max_verstappen')
    expect(out.results[0].Constructor.constructorId).toBe('red_bull')
    expect(out.results[0].Time?.time).toBe('1:27:36.635')
    expect(out.results[1].Time?.time).toBe('+1.672')
    expect(out.results.map((r) => r.grid).slice(0, 2)).toEqual(['2', '1'])
    expect(out.results.find((r) => r.Driver.code === 'HAM')!.FastestLap?.rank).toBe('1')
    // okrążenia używają tych samych identyfikatorów co wyniki
    expect(out.laps[0].Timings.some((t) => t.driverId === 'max_verstappen')).toBe(true)
  })

  it('sprint: punkty ze skali sprintu', () => {
    const out = fromOpenF1(base, { sprint: true })!
    expect(out.results.slice(0, 2).map((r) => r.points)).toEqual(['8', '7'])
  })
})
