import { describe, expect, it } from 'vitest'
import { buildOutline, sectorFractions } from '../src/lib/livepos'
import { neutralAt, neutralWindows } from '../src/lib/strategy'
import type { OF1RaceControl } from '../src/api/openf1'

const rc = (date: string, message: string, extra: Partial<OF1RaceControl> = {}): OF1RaceControl => ({
  date,
  lap_number: null,
  category: 'Other',
  flag: null,
  scope: null,
  sector: null,
  driver_number: null,
  message,
  ...extra,
})
const ms = (s: string) => new Date(s).getTime()

describe('neutralWindows', () => {
  const msgs = [
    rc('2026-01-01T14:10:00Z', 'SAFETY CAR DEPLOYED'),
    rc('2026-01-01T14:15:00Z', 'SAFETY CAR IN THIS LAP'),
    rc('2026-01-01T14:30:00Z', 'VIRTUAL SAFETY CAR DEPLOYED'),
    rc('2026-01-01T14:32:00Z', 'VIRTUAL SAFETY CAR ENDING'),
    rc('2026-01-01T14:40:00Z', 'RED FLAG', { flag: 'RED', scope: 'Track' }),
    rc('2026-01-01T15:00:00Z', 'TRACK CLEAR', { flag: 'CLEAR', scope: 'Track' }),
  ]
  const w = neutralWindows(msgs)
  it('liczy okresy w czasie rzeczywistym', () => {
    expect(w.map((x) => x.kind)).toEqual(['SC', 'VSC', 'RED'])
    expect(w[0]).toMatchObject({ from: ms('2026-01-01T14:10:00Z'), to: ms('2026-01-01T14:15:00Z') })
  })
  it('mówi, co trwa w danej chwili', () => {
    expect(neutralAt(w, ms('2026-01-01T14:12:00Z'))).toBe('SC')
    expect(neutralAt(w, ms('2026-01-01T14:20:00Z'))).toBeNull()
    expect(neutralAt(w, ms('2026-01-01T14:31:00Z'))).toBe('VSC')
    expect(neutralAt(w, ms('2026-01-01T14:50:00Z'))).toBe('RED')
  })
  it('niezamknięty SC trwa do końca', () => {
    const open = neutralWindows([rc('2026-01-01T14:10:00Z', 'SAFETY CAR DEPLOYED')], ms('2026-01-01T16:00:00Z'))
    expect(neutralAt(open, ms('2026-01-01T15:59:00Z'))).toBe('SC')
  })
})

describe('sektory toru', () => {
  it('liczy ułamki z czasów sektorów', () => {
    expect(sectorFractions({ duration_sector_1: 30, duration_sector_2: 40, duration_sector_3: 30 })).toEqual([0.3, 0.7])
    expect(sectorFractions({ duration_sector_1: 30, duration_sector_2: null, duration_sector_3: 30 })).toBeUndefined()
  })
  it('dzieli kształt toru na 3 ścieżki', () => {
    const t0 = ms('2026-01-01T14:00:00Z')
    const pts = Array.from({ length: 100 }, (_, i) => {
      const a = (i / 100) * Math.PI * 2
      return { date: new Date(t0 + i * 1000).toISOString(), driver_number: 1, x: Math.cos(a) * 1000, y: Math.sin(a) * 1000, z: 0 }
    })
    const o = buildOutline(pts, [0.3, 0.7])!
    expect(o.sectors).toHaveLength(3)
    expect(buildOutline(pts)!.sectors).toBeUndefined()
  })
})
