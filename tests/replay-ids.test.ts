import { describe, expect, it } from 'vitest'
import type { Lap, PitStop, RaceResult } from '../src/api/types'
import { buildReplay, driverMatcher } from '../src/lib/replay'

describe('dopasowanie kierowców Jolpica ↔ F1DB', () => {
  const ids = ['kimi_antonelli', 'max_verstappen', 'carlos_sainz_jr', 'nyck_de_vries', 'michael_schumacher', 'ralf_schumacher']
  const find = driverMatcher(ids)
  it('dopasowuje po członach nazwy', () => {
    expect(find('antonelli')).toBe('kimi_antonelli')
    expect(find('max_verstappen')).toBe('max_verstappen')
    expect(find('sainz')).toBe('carlos_sainz_jr')
    expect(find('de_vries')).toBe('nyck_de_vries')
    expect(find('michael_schumacher')).toBe('michael_schumacher')
  })
  it('nie zgaduje przy niejednoznaczności ani częściowym słowie', () => {
    expect(find('schumacher')).toBeUndefined()
    expect(find('sain')).toBeUndefined()
  })

  it('wszyscy kierowcy dostają okrążenia i postoje', () => {
    const res = (id: string, n: string, pos: string) =>
      ({
        number: n,
        position: pos,
        positionText: pos,
        grid: pos,
        status: 'Finished',
        Driver: { driverId: id, code: id.slice(0, 3).toUpperCase(), givenName: 'A', familyName: id },
        Constructor: { constructorId: 'x', name: 'X' },
      }) as unknown as RaceResult
    const results = [res('kimi_antonelli', '12', '1'), res('george_russell', '63', '2'), res('carlos_sainz_jr', '55', '3')]
    const laps: Lap[] = [1, 2, 3].map((n) => ({
      number: String(n),
      Timings: [
        { driverId: 'antonelli', position: '1', time: '1:30.000' },
        { driverId: 'russell', position: '2', time: '1:30.500' },
        { driverId: 'sainz', position: '3', time: '1:31.000' },
      ],
    }))
    const pits = [{ driverId: 'russell', lap: '2', stop: '1', time: '', duration: '22.1' }] as PitStop[]
    const m = buildReplay(laps, pits, results, () => '#fff')
    expect(m.drivers.map((d) => d.cum.length - 1)).toEqual([3, 3, 3])
    expect(m.drivers.find((d) => d.id === 'george_russell')!.pits).toHaveLength(1)
  })
})
