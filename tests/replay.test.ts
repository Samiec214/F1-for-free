import { describe, expect, it } from 'vitest'
import { buildReplay, stateAt } from '../src/lib/replay'
import type { Lap, PitStop, RaceResult } from '../src/api/types'

const drv = (id: string, grid: number, pos: string, status = 'Finished') =>
  ({
    Driver: { driverId: id, code: id.toUpperCase(), givenName: id, familyName: id },
    Constructor: { constructorId: 'team_' + id, name: 'Team ' + id },
    grid: String(grid), position: pos, positionText: pos, status, points: '0', number: '1', laps: '3',
  }) as RaceResult

// A startuje z P2, wyprzedza B na 2. okrążeniu; C odpada po 1. okrążeniu.
const results = [drv('a', 2, '1'), drv('b', 1, '2'), drv('c', 3, 'R', 'Engine')]
const lap = (n: number, rows: [string, number, string][]): Lap => ({
  number: String(n),
  Timings: rows.map(([driverId, position, time]) => ({ driverId, position: String(position), time })),
})
const laps = [
  lap(1, [['b', 1, '1:40.000'], ['a', 2, '1:40.500'], ['c', 3, '1:41.000']]),
  lap(2, [['a', 1, '1:30.000'], ['b', 2, '1:31.000']]),
  lap(3, [['a', 1, '1:30.000'], ['b', 2, '1:30.200']]),
]
const pits: PitStop[] = [{ driverId: 'b', lap: '2', stop: '1', time: '', duration: '2.5' }]
const model = buildReplay(laps, pits, results, () => '#fff')

describe('symulacja wyścigu', () => {
  it('liczy okrążenia i czas wyścigu', () => {
    expect(model.totalLaps).toBe(3)
    // czas trwania = do mety ostatniego klasyfikowanego (B)
    expect(model.duration).toBeCloseTo(100 + 91 + 90.2)
    const a = model.drivers.find((d) => d.id === 'a')!
    expect(a.cum).toEqual([0, 100.5, 190.5, 280.5])
  })

  it('przed startem kolejność = pola startowe', () => {
    expect(stateAt(model, 0).map((c) => c.d.id)).toEqual(['b', 'a', 'c'])
  })

  it('po 1. okrążeniu prowadzi B, odstęp A = 0.5 s', () => {
    const s = stateAt(model, 101)
    expect(s.map((c) => c.d.id)).toEqual(['b', 'a', 'c'])
    expect(s[1].gap).toBe('+0.500')
  })

  it('po 2. okrążeniu prowadzi A, C jest poza wyścigiem', () => {
    const s = stateAt(model, 192)
    expect(s[0].d.id).toBe('a')
    expect(s[1].gap).toBe('+0.500')
    expect(s[2].d.id).toBe('c')
    expect(s[2].out).toBe(true)
    expect(s[2].gap).toBe('OUT')
  })

  it('na mecie lider ma flagę w szachownicę', () => {
    const s = stateAt(model, model.duration + 1)
    expect(s[0].d.id).toBe('a')
    expect(s[0].gap).toBe('🏁')
    expect(s[1].gap).toBe('+0.700')
  })

  it('generuje komentarz: zmiana lidera, pit stop, awaria, meta', () => {
    const texts = model.events.map((e) => e.text)
    expect(texts).toContain('B prowadzi po pierwszym okrążeniu')
    expect(texts).toContain('A obejmuje prowadzenie!')
    expect(texts.some((t) => t.startsWith('B zjeżdża do boksu'))).toBe(true)
    expect(texts.some((t) => t.startsWith('C odpada'))).toBe(true)
    expect(texts.at(-1)).toContain('wygrywa')
    // zdarzenia posortowane w czasie
    const ts = model.events.map((e) => e.t)
    expect([...ts].sort((x, y) => x - y)).toEqual(ts)
  })

  it('uzupełnia brakujący czas okrążenia medianą', () => {
    const gap = buildReplay(
      [lap(1, [['a', 1, '1:30.000']]), lap(2, [['a', 1, '']]), lap(3, [['a', 1, '1:30.000']])],
      [],
      [drv('a', 1, '1')],
      () => '#fff',
    )
    expect(gap.drivers[0].cum[3]).toBeCloseTo(270)
  })
})
