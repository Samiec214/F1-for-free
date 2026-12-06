import { describe, expect, it } from 'vitest'
import type { Race, RaceResult, StandingsList } from '../src/api/types'
import { addConstructorRounds, addDriverRounds } from '../src/lib/standings'

const drv = (id: string) => ({ driverId: id, givenName: id, familyName: id })
const team = (id: string) => ({ constructorId: id, name: id })
const res = (id: string, t: string, pos: string, points: string): RaceResult => ({
  number: '1', position: pos, positionText: pos, points, Driver: drv(id), Constructor: team(t), grid: '1', laps: '58', status: 'Finished',
})
const race = (round: string, results: RaceResult[], provisional = true): Race =>
  ({ season: '2026', round, raceName: 'Abu Dhabi Grand Prix', date: '2026-12-06', Circuit: {} as Race['Circuit'], Results: results, provisional })

const base: StandingsList = {
  season: '2026',
  round: '22',
  DriverStandings: [
    { position: '1', positionText: '1', points: '400', wins: '8', Driver: drv('norris'), Constructors: [team('mclaren')] },
    { position: '2', positionText: '2', points: '390', wins: '9', Driver: drv('verstappen'), Constructors: [team('red_bull')] },
  ],
}

describe('doliczanie świeżych rund do klasyfikacji', () => {
  it('kierowcy: punkty, zwycięstwa, nowa kolejność i oznaczenie wstępnych', () => {
    const out = addDriverRounds(base, [{ race: race('23', [res('verstappen', 'red_bull', '1', '25'), res('norris', 'mclaren', '2', '18'), res('rookie', 'audi', '3', '15')]), sprint: null }], '2026')!
    expect(out.round).toBe('23')
    expect(out.DriverStandings!.map((d) => [d.position, d.Driver.driverId, d.points, d.wins])).toEqual([
      ['1', 'norris', '418', '8'],
      ['2', 'verstappen', '415', '10'],
      ['3', 'rookie', '15', '0'],
    ])
    expect(out.provisional).toEqual(['Abu Dhabi Grand Prix'])
  })
  it('remis punktowy rozstrzygają zwycięstwa', () => {
    const out = addDriverRounds(base, [{ race: race('23', [res('verstappen', 'red_bull', '1', '10')]), sprint: null }], '2026')!
    expect(out.DriverStandings!.map((d) => d.Driver.driverId)).toEqual(['verstappen', 'norris'])
  })
  it('sprint dolicza punkty, ale nie zwycięstwa; konstruktorzy sumują kierowców', () => {
    const sprint = { ...race('23', []), Results: undefined, SprintResults: [res('norris', 'mclaren', '1', '8')] }
    const out = addDriverRounds(base, [{ race: null, sprint }], '2026')!
    expect(out.DriverStandings![0]).toMatchObject({ points: '408', wins: '8' })
    const cons = addConstructorRounds(null, [{ race: race('23', [res('verstappen', 'red_bull', '1', '25'), res('x', 'red_bull', '5', '10')]), sprint }], '2026')!
    expect(cons.ConstructorStandings!.map((c) => [c.Constructor.constructorId, c.points, c.wins])).toEqual([
      ['red_bull', '35', '1'],
      ['mclaren', '8', '0'],
    ])
  })
  it('bez nowych wyników zwraca to samo', () => {
    expect(addDriverRounds(base, [{ race: null, sprint: null }], '2026')).toBe(base)
  })
})
