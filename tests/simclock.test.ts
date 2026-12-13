import { describe, expect, it, vi } from 'vitest'
import type { OF1Location } from '../src/api/openf1'
import { MAX_STEP_MS, adaptPixelRatio, advanceClock, hermite } from '../src/lib/simclock'

let rows: OF1Location[] = []
vi.mock('../src/api/openf1', () => ({
  findRaceSession: vi.fn(),
  getDriverLaps: vi.fn(),
  getLocations: vi.fn(async (_k: number, from: number) => (from === START ? rows : [])),
}))
const START = Date.UTC(2026, 0, 1)
const { LivePositions, TrackPath } = await import('../src/lib/livepos')

describe('zegar symulacji', () => {
  it('przesuwa czas o rzeczywisty upływ × prędkość, bez kwantowania', () => {
    expect(advanceClock(10, 16.7, 1, 100).t).toBeCloseTo(10.0167, 4)
    expect(advanceClock(10, 8.3, 120, 100).t).toBeCloseTo(10.996, 3)
    // klatki o różnej długości dają ten sam czas co jedna długa
    let t = 0
    for (const dt of [7, 9, 8.3, 16.7, 8.4]) t = advanceClock(t, dt, 30, 1e9).t
    expect(t).toBeCloseTo((49.4 / 1000) * 30, 6)
  })
  it('zatrzymuje się na końcu i nie skacze po powrocie do karty', () => {
    expect(advanceClock(99, 1000, 30, 100)).toEqual({ t: 100, ended: true })
    expect(advanceClock(0, 60_000, 1, 1e9).t).toBeCloseTo(MAX_STEP_MS / 1000, 6)
    expect(advanceClock(5, -3, 1, 100).t).toBe(5)
  })
})

describe('interpolacja Hermite', () => {
  it('przechodzi przez próbki i przy stałej prędkości jest liniowa', () => {
    expect(hermite(0, 10, 20, 30, 0, 1, 2, 3, 1)).toBe(10)
    expect(hermite(0, 10, 20, 30, 0, 1, 2, 3, 2)).toBe(20)
    expect(hermite(0, 10, 20, 30, 0, 1, 2, 3, 1.5)).toBeCloseTo(15, 9)
  })
  it('prędkość jest ciągła na granicy próbek (brak szarpnięć)', () => {
    // przyspieszanie: próbki 0, 10, 30, 60 co 1 s
    const e = 1e-4
    const vLeft = (hermite(0, 10, 30, 60, 0, 1, 2, 3, 2) - hermite(0, 10, 30, 60, 0, 1, 2, 3, 2 - e)) / e
    const vRight = (hermite(10, 30, 60, 100, 1, 2, 3, 4, 2 + e) - hermite(10, 30, 60, 100, 1, 2, 3, 4, 2)) / e
    expect(Math.abs(vLeft - vRight)).toBeLessThan(0.01)
  })
  it('nie cofa się i nie wyprzedza próbki przy postoju', () => {
    for (let k = 0; k <= 10; k++) {
      const v = hermite(0, 50, 50, 50, 0, 1, 2, 3, 1 + k / 10)
      expect(v).toBeGreaterThanOrEqual(50 - 1e-9)
      expect(v).toBeLessThanOrEqual(50 + 1e-9)
    }
  })
})

const ring = Array.from({ length: 360 }, (_, i) => ({ x: 1000 * Math.cos((i * Math.PI) / 180), y: 1000 * Math.sin((i * Math.PI) / 180) }))

describe('rzut na tor przy wczytywaniu', () => {
  it('projectNear daje to samo co pełne project', () => {
    const tr = new TrackPath(ring)
    let hint = -1
    for (let deg = 0; deg < 720; deg += 3.7) {
      const r = 1000 + 40 * Math.sin(deg)
      const x = r * Math.cos((deg * Math.PI) / 180)
      const y = r * Math.sin((deg * Math.PI) / 180)
      const [s, off, seg] = tr.projectNear(x, y, hint)
      const [s2, off2] = tr.project(x, y)
      expect(s).toBeCloseTo(s2, 6)
      expect(off).toBeCloseTo(off2, 6)
      hint = seg
    }
    // zła podpowiedź – i tak znajduje właściwe miejsce
    const [s, off] = tr.projectNear(-1000, 0, 0)
    expect(off).toBeLessThan(1)
    expect(s).toBeCloseTo(tr.project(-1000, 0)[0], 6)
  })
})

describe('ruch bolidu między próbkami OpenF1', () => {
  it('jedzie płynnie: prędkość w kolejnych klatkach nie skacze na próbkach', async () => {
    // bolid przyspiesza po okręgu; próbki co ~270 ms jak w OpenF1
    const deg = (ms: number) => 10 + 0.000008 * ms * ms
    rows = []
    for (let ms = 0; ms <= 4000; ms += 270) {
      const a = (deg(ms) * Math.PI) / 180
      rows.push({ date: new Date(START + ms).toISOString(), driver_number: 1, x: 1000 * Math.cos(a), y: 1000 * Math.sin(a), z: 0 })
    }
    const live = new LivePositions(1, START, new TrackPath(ring))
    live.ensure(START)
    await new Promise((r) => setTimeout(r, 0))
    const ang = (ms: number) => {
      const [x, y] = live.positionAt(1, START + ms)!
      return (Math.atan2(y, x) * 180) / Math.PI
    }
    // klatki 120 Hz – największa zmiana prędkości między klatkami musi być mała
    let maxJump = 0
    let prevV: number | null = null
    for (let ms = 600; ms < 3400; ms += 8.33) {
      const v = (ang(ms + 8.33) - ang(ms)) / 8.33
      if (prevV != null) maxJump = Math.max(maxJump, Math.abs(v - prevV))
      prevV = v
    }
    const vTypical = (ang(2000 + 8.33) - ang(2000)) / 8.33
    expect(maxJump / vTypical).toBeLessThan(0.05)
    // i przechodzi przez próbki
    expect(ang(1350)).toBeCloseTo(deg(1350), 0)
  })
})

describe('dynamiczna rozdzielczość', () => {
  it('przy płynnych klatkach nie zmienia rozdzielczości', () => {
    const p = adaptPixelRatio(10, 5)
    let r = 2
    for (let i = 0; i < 500; i++) r = p.push(1 / 60, r)
    expect(r).toBe(2)
  })
  it('na słabym GPU obniża stopniowo, ale nie poniżej 1', () => {
    const p = adaptPixelRatio(10, 5)
    let r = 2
    const seen: number[] = []
    for (let i = 0; i < 500; i++) {
      r = p.push(1 / 20, r)
      if (seen[seen.length - 1] !== r) seen.push(r)
    }
    expect(seen).toEqual([2, 1.75, 1.5, 1.25, 1])
  })
  it('pomija rozruch i pojedyncze wolne okno', () => {
    const p = adaptPixelRatio(10, 20)
    let r = 2
    for (let i = 0; i < 20; i++) r = p.push(0.1, r)
    for (let i = 0; i < 10; i++) r = p.push(0.1, r)
    for (let i = 0; i < 10; i++) r = p.push(1 / 60, r)
    expect(r).toBe(2)
  })
})
