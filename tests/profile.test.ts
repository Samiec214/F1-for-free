import { describe, expect, it } from 'vitest'
import type { Race, StandingsList } from '../src/api/types'
import { mergeSeasons } from '../src/lib/seasons'

const drv = { driverId: 'x', givenName: 'A', familyName: 'B', nationality: 'Polish' }
const team = { constructorId: 'mclaren', name: 'McLaren', nationality: 'British' }
const race = (season: string, round: string, position: string, points: string) =>
  ({ season, round, raceName: 'GP', date: `${season}-01-01`, Circuit: {}, Results: [{ position, positionText: position, points, grid: '2', laps: '50', status: 'Finished', Driver: drv, Constructor: team }] }) as unknown as Race

describe('mergeSeasons', () => {
  const races = [race('2023', '1', '1', '25'), race('2023', '2', '3', '15'), race('2024', '1', '2', '18')]

  it('bierze oficjalną klasyfikację, gdy jest', () => {
    const official = [{ season: '2023', round: '22', DriverStandings: [{ position: '4', positionText: '4', points: '205', wins: '1', Driver: drv, Constructors: [team] }] }] as StandingsList[]
    const { lists, estimated } = mergeSeasons(races, official)
    expect(lists.map((l) => l.season)).toEqual(['2023', '2024'])
    expect(lists[0].DriverStandings?.[0].points).toBe('205')
    expect(estimated).toBe(1)
    // 2024 policzony z wyników
    expect(lists[1].DriverStandings?.[0]).toMatchObject({ points: '18', wins: '0', positionText: '–' })
  })

  it('bez oficjalnych danych liczy punkty i zwycięstwa z wyników', () => {
    const { lists, estimated } = mergeSeasons(races, undefined)
    expect(estimated).toBe(2)
    expect(lists[0].DriverStandings?.[0]).toMatchObject({ points: '40', wins: '1' })
  })
})
