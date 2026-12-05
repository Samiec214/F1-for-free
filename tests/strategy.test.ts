import { describe, expect, it } from 'vitest'
import type { OF1CarData, OF1LapFull, OF1RaceControl } from '../src/api/openf1'
import { fastestLap, fmtLap, keyEvents, mergeTraces, neutralPeriods, stintsByDriver, toTrace, weatherSummary } from '../src/lib/strategy'

const rc = (lap: number, message: string, extra: Partial<OF1RaceControl> = {}): OF1RaceControl => ({
  date: `2026-03-08T04:${String(lap).padStart(2, '0')}:00+00:00`,
  lap_number: lap,
  category: 'Other',
  flag: null,
  scope: null,
  sector: null,
  driver_number: null,
  message,
  ...extra,
})

describe('strategia', () => {
  it('uzupełnia brakujące okrążenia stintów', () => {
    const m = stintsByDriver(
      [
        { driver_number: 1, stint_number: 2, lap_start: 21, lap_end: null, compound: 'HARD', tyre_age_at_start: 0 },
        { driver_number: 1, stint_number: 1, lap_start: 1, lap_end: 20, compound: null, tyre_age_at_start: null },
      ],
      58,
    )
    expect(m.get(1)!.map((s) => [s.lap_start, s.lap_end, s.compound])).toEqual([
      [1, 20, 'UNKNOWN'],
      [21, 58, 'HARD'],
    ])
  })

  it('wyznacza okresy SC, VSC i czerwonej flagi', () => {
    const list = [
      rc(3, 'SAFETY CAR DEPLOYED'),
      rc(6, 'SAFETY CAR IN THIS LAP'),
      rc(20, 'VIRTUAL SAFETY CAR DEPLOYED'),
      rc(21, 'VIRTUAL SAFETY CAR ENDING'),
      rc(30, 'RED FLAG', { flag: 'RED', scope: 'Track' }),
      rc(31, 'GREEN', { flag: 'GREEN', scope: 'Track' }),
      rc(50, 'SAFETY CAR DEPLOYED'),
    ]
    expect(neutralPeriods(list, 58)).toEqual([
      { kind: 'SC', from: 3, to: 6 },
      { kind: 'VSC', from: 20, to: 21 },
      { kind: 'RED', from: 30, to: 31 },
      { kind: 'SC', from: 50, to: 58 },
    ])
  })

  it('wybiera ważne komunikaty i kary', () => {
    const ev = keyEvents([
      rc(1, 'DRS ENABLED'),
      rc(10, 'FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 44 - CAUSING A COLLISION', { driver_number: 44 }),
      rc(11, 'FIA STEWARDS: NO FURTHER ACTION'),
      rc(12, 'PENALTY SERVED'),
      rc(58, 'CHEQUERED FLAG', { flag: 'CHEQUERED' }),
      rc(58, 'CHEQUERED FLAG', { flag: 'CHEQUERED' }),
    ])
    expect(ev.map((e) => e.kind)).toEqual(['penalty', 'finish'])
    expect(ev[0].driver).toBe(44)
  })

  it('podsumowuje pogodę', () => {
    const w = [20, 22, 21].map((a, i) => ({
      date: `2026-03-08T04:0${i}:00Z`,
      air_temperature: a,
      track_temperature: a + 10,
      humidity: 50,
      rainfall: i === 2 ? 1 : 0,
      wind_speed: 2 + i,
      wind_direction: 0,
    }))
    const s = weatherSummary(w)!
    expect(s.air).toEqual([20, 22])
    expect(s.rain).toBe(true)
    expect(s.wind).toBe(4)
    expect(weatherSummary([])).toBeNull()
  })
})

describe('telemetria', () => {
  it('pomija okrążenie wyjazdowe i puste czasy', () => {
    const lap = (n: number, d: number | null, out = false) =>
      ({ lap_number: n, lap_duration: d, date_start: '2026-01-01T00:00:00', is_pit_out_lap: out }) as OF1LapFull
    expect(fastestLap([lap(1, null), lap(2, 80, true), lap(3, 81), lap(4, 82)])!.lap_number).toBe(3)
    expect(fastestLap([])).toBeNull()
  })

  it('liczy dystans z prędkości i różnicę czasu', () => {
    const mk = (speed: number) =>
      Array.from({ length: 11 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
        driver_number: 1,
        speed,
        rpm: 0,
        n_gear: 7,
        throttle: 100,
        brake: 0,
        drs: 0,
      })) as OF1CarData[]
    const a = toTrace(mk(360)) // 100 m/s
    const b = toTrace(mk(180)) // 50 m/s
    expect(a.at(-1)!.d).toBe(1000)
    const rows = mergeTraces(a, b, 100)
    const at500 = rows.find((r) => r.d === 500)!
    expect(at500.delta).toBeCloseTo(-5, 1) // A jest 5 s przed B
  })

  it('formatuje czas okrążenia', () => {
    expect(fmtLap(81.234)).toBe('1:21.234')
    expect(fmtLap(59.5)).toBe('59.500')
    expect(fmtLap(null)).toBe('–')
  })
})
