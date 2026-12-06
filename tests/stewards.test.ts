import { describe, expect, it, vi } from 'vitest'
import type { Race } from '../src/api/types'

// Abu Zabi 2026: Norris (P4) dostał po wyścigu +5 s i spadł za Russella.
vi.mock('../src/api/openf1', () => ({
  OPENF1_FIRST_SEASON: 2023,
  findRaceSession: async () => ({ session_key: 1, date_start: '2026-12-06T13:00:00Z' }),
  getSessionDrivers: async () => [1, 63, 3].map((n) => ({ driver_number: n })),
  getSessionResult: async () => [
    { position: 1, driver_number: 3, points: 25 },
    { position: 2, driver_number: 63, points: 18 },
    { position: 3, driver_number: 1, points: 15 },
  ],
}))
vi.mock('../src/api/fresh', () => ({
  resolver: async () => (d: { driver_number: number }) => {
    const map: Record<number, [string, string]> = { 3: ['max_verstappen', 'red_bull'], 63: ['russell', 'mercedes'], 1: ['norris', 'mclaren'] }
    const [driverId, constructorId] = map[d.driver_number]
    return { Driver: { driverId }, Constructor: { constructorId } }
  },
}))

const { stewardsCorrection, correctConstructors } = await import('../src/api/stewards')

const row = (pos: number, driverId: string, constructorId: string, points: number) => ({
  number: '0',
  position: String(pos),
  positionText: String(pos),
  points: String(points),
  Driver: { driverId, givenName: '', familyName: driverId },
  Constructor: { constructorId, name: constructorId },
  grid: '1',
  laps: '58',
  status: 'Finished',
  Time: { time: `+${pos}.000` },
})

const race = {
  season: '2026',
  round: '23',
  raceName: 'Abu Dhabi Grand Prix',
  date: new Date(Date.now() - 86400e3).toISOString().slice(0, 10),
  Circuit: { circuitId: 'yas_marina', circuitName: '', Location: { lat: '0', long: '0', locality: '', country: '' } },
  Results: [row(1, 'max_verstappen', 'red_bull', 25), row(2, 'norris', 'mclaren', 18), row(3, 'russell', 'mercedes', 15)],
} as unknown as Race

describe('decyzje sędziów po wyścigu', () => {
  it('przestawia kierowców i punkty wg OpenF1', async () => {
    const c = await stewardsCorrection(race)
    expect(c?.race.Results?.map((r) => `${r.positionText} ${r.Driver.driverId} ${r.points}`)).toEqual([
      '1 max_verstappen 25',
      '2 russell 18',
      '3 norris 15',
    ])
    expect(c?.race.provisional).toBe(true)
    expect(c?.teams.get('mclaren')).toBe(-3)

    const list = {
      season: '2026',
      round: '23',
      ConstructorStandings: [
        { position: '3', positionText: '3', points: '486', wins: '3', Constructor: { constructorId: 'mclaren', name: 'McLaren' } },
        { position: '4', positionText: '4', points: '485', wins: '4', Constructor: { constructorId: 'red_bull', name: 'Red Bull' } },
      ],
    }
    const fixed = correctConstructors(list as never, c!)
    expect(fixed.ConstructorStandings?.map((t) => `${t.position} ${t.Constructor.constructorId} ${t.points}`)).toEqual([
      '1 red_bull 485',
      '2 mclaren 483',
    ])
  })

  it('nic nie zmienia, gdy Jolpica ma już ten sam wynik', async () => {
    const same = { ...race, round: '22', Results: [row(1, 'max_verstappen', 'red_bull', 25), row(2, 'russell', 'mercedes', 18), row(3, 'norris', 'mclaren', 15)] } as Race
    expect(await stewardsCorrection(same)).toBeNull()
  })
})
