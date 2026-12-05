import { describe, expect, it, vi } from 'vitest'
import type { OF1Location } from '../src/api/openf1'

// okrągły tor o promieniu 1000, środek (0,0); 360 punktów
const ring = Array.from({ length: 360 }, (_, i) => ({ x: 1000 * Math.cos((i * Math.PI) / 180), y: 1000 * Math.sin((i * Math.PI) / 180) }))
const START = Date.UTC(2026, 0, 1)
let rows: OF1Location[] = []
vi.mock('../src/api/openf1', () => ({
  findRaceSession: vi.fn(),
  getDriverLaps: vi.fn(),
  getLocations: vi.fn(async () => rows),
}))

const { LivePositions, TrackPath } = await import('../src/lib/livepos')

const at = (ms: number, deg: number, r = 1000): OF1Location => ({
  date: new Date(START + ms).toISOString(),
  driver_number: 1,
  x: r * Math.cos((deg * Math.PI) / 180),
  y: r * Math.sin((deg * Math.PI) / 180),
  z: 0,
})

describe('ruch kropek po torze', () => {
  it('rzutuje punkt na tor i odtwarza go z położenia', () => {
    const tr = new TrackPath(ring)
    const [s, off] = tr.project(0, 1100) // 90°, 100 poza linią
    expect(off).toBeCloseTo(100, 0)
    const [x, y] = tr.pointAt(s)
    expect(x).toBeCloseTo(0, 0)
    expect(y).toBeCloseTo(1000, 0)
  })

  it('między odległymi próbkami jedzie łukiem, nie na skróty przez środek', async () => {
    rows = [at(0, 0), at(1000, 90)] // ćwierć okrążenia w 1 s
    const live = new LivePositions(1, START, new TrackPath(ring))
    live.ensure(START)
    await new Promise((r) => setTimeout(r, 0))
    const [x, y] = live.positionAt(1, START + 500)!
    // w połowie: ok. 45°, czyli w odległości ~1000 od środka (prosta dałaby ~707)
    expect(Math.hypot(x, y)).toBeGreaterThan(990)
    expect((Math.atan2(y, x) * 180) / Math.PI).toBeCloseTo(45, 0)
  })

  it('przechodzi przez linię startu w dobrą stronę', async () => {
    rows = [at(0, 350), at(1000, 10)]
    const live = new LivePositions(1, START, new TrackPath(ring))
    live.ensure(START)
    await new Promise((r) => setTimeout(r, 0))
    const [x, y] = live.positionAt(1, START + 500)!
    expect(Math.abs((Math.atan2(y, x) * 180) / Math.PI)).toBeLessThan(1)
    expect(x).toBeGreaterThan(990)
  })

  it('w alei serwisowej (daleko od toru) nie przyciąga do toru', async () => {
    rows = [at(0, 0, 1500), at(1000, 0, 1500)]
    const live = new LivePositions(1, START, new TrackPath(ring))
    live.ensure(START)
    await new Promise((r) => setTimeout(r, 0))
    expect(live.positionAt(1, START + 500)![0]).toBeCloseTo(1500, 0)
  })
})
