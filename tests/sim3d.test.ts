import { describe, expect, it, vi } from 'vitest'
import type { OF1Location } from '../src/api/openf1'
import {
  BATTLE_GAP,
  MAX_SHOT_S,
  MIN_SHOT_S,
  canRun3D,
  clipFileName,
  clipSize,
  damp,
  directShot,
  directorCars,
  eventsBetween,
  initialDirector,
  layoutLabels,
  lerpSample,
  pickRecorderFormat,
  youtubeHighlightsUrl,
  type DirectorCar,
  type DirectorState,
} from '../src/lib/broadcast'
import { buildReplay, stateAt, type ReplayDriver } from '../src/lib/replay'
import { progressAt } from '../src/lib/scene3d'

let rows: OF1Location[] = []
vi.mock('../src/api/openf1', () => ({
  findRaceSession: vi.fn(),
  getDriverLaps: vi.fn(),
  getLocations: vi.fn(async () => rows),
}))
const { LivePositions, TrackPath, extractPitLane } = await import('../src/lib/livepos')

const car = (id: string, pos: number, extra: Partial<DirectorCar> = {}): DirectorCar => ({
  id,
  pos,
  inPit: false,
  out: false,
  gapAhead: pos === 1 ? Infinity : 3,
  ...extra,
})
const field = (over: Record<string, Partial<DirectorCar>> = {}) =>
  ['VER', 'NOR', 'LEC', 'HAM', 'PIA'].map((id, i) => car(id, i + 1, over[id]))

/** Kilka kroków reżysera co `step` s. */
function run(state: DirectorState, cars: DirectorCar[], from: number, to: number, step = 0.5) {
  let s = state
  for (let t = from; t <= to; t += step) s = directShot(s, cars, [], t)
  return s
}

describe('kamera Transmisja – reżyser', () => {
  it('bez akcji pokazuje lidera', () => {
    const s = directShot(initialDirector(), field(), [], 0)
    expect(s.shot).toMatchObject({ kind: 'leader', driverId: 'VER' })
  })

  it('walka w odstępie < 1 s wygrywa z liderem (najwyżej w stawce)', () => {
    const cars = field({ HAM: { gapAhead: 0.6 }, NOR: { gapAhead: 0.8 } })
    const s = directShot(initialDirector(), cars, [], 0)
    expect(s.shot).toMatchObject({ kind: 'battle', driverId: 'NOR' })
    expect(BATTLE_GAP).toBe(1)
  })

  it('odstęp 1,2 s to jeszcze nie walka', () => {
    const s = directShot(initialDirector(), field({ NOR: { gapAhead: 1.2 } }), [], 0)
    expect(s.shot?.kind).toBe('leader')
  })

  it('trzyma ujęcie co najmniej MIN_SHOT_S – bez szarpania', () => {
    let s = directShot(initialDirector(), field(), [], 0)
    // po 2 s pojawia się walka – za wcześnie na cięcie
    s = directShot(s, field({ LEC: { gapAhead: 0.5 } }), [], 2)
    expect(s.shot?.kind).toBe('leader')
    s = directShot(s, field({ LEC: { gapAhead: 0.5 } }), [], MIN_SHOT_S + 0.1)
    expect(s.shot).toMatchObject({ kind: 'battle', driverId: 'LEC' })
  })

  it('wyprzedzenie ma pierwszeństwo przed walką, zjazd do boksu przed walką', () => {
    let s = directShot(initialDirector(), field({ LEC: { gapAhead: 0.5 } }), [], 0)
    expect(s.shot?.kind).toBe('battle')
    s = directShot(s, field({ LEC: { gapAhead: 0.5 }, PIA: { inPit: true } }), [], MIN_SHOT_S + 1)
    expect(s.shot).toMatchObject({ kind: 'pit', driverId: 'PIA' })
    s = directShot(s, field({ PIA: { inPit: true } }), [{ kind: 'pass', driverId: 'HAM' }], MIN_SHOT_S + 2)
    expect(s.shot?.kind).toBe('pit') // wciąż minimum czasu ujęcia
    s = directShot(s, field({ PIA: { inPit: true } }), [], 2 * MIN_SHOT_S + 1.5)
    expect(s.shot).toMatchObject({ kind: 'pass', driverId: 'HAM' })
  })

  it('nie wraca co chwilę do tego samego zjazdu do boksu', () => {
    const cars = field({ PIA: { inPit: true } })
    let s = directShot(initialDirector(), cars, [], 0)
    expect(s.shot?.kind).toBe('pit')
    s = run(s, cars, 0.5, MAX_SHOT_S + 1)
    expect(s.shot?.kind).not.toBe('pit')
  })

  it('po MAX_SHOT_S zmienia ujęcie, a w ciągu ~minuty nie przełącza częściej niż co MIN_SHOT_S', () => {
    const cars = field({ NOR: { gapAhead: 0.4 }, HAM: { gapAhead: 0.7 } })
    let s = initialDirector()
    const cuts: number[] = []
    let last = ''
    for (let t = 0; t <= 60; t += 0.25) {
      s = directShot(s, cars, [], t)
      const key = `${s.shot?.kind}:${s.shot?.driverId}`
      if (key !== last) cuts.push(t)
      last = key
    }
    expect(cuts.length).toBeGreaterThan(2)
    for (let i = 1; i < cuts.length; i++) expect(cuts[i] - cuts[i - 1]).toBeGreaterThanOrEqual(MIN_SHOT_S)
  })

  it('gdy bolid z ujęcia odpada, od razu tnie', () => {
    let s = directShot(initialDirector(), field({ LEC: { gapAhead: 0.5 } }), [], 0)
    s = directShot(s, field({ LEC: { out: true } }), [], 1)
    expect(s.shot?.driverId).toBe('VER')
  })
})

/* ---------- dane z modelu ---------- */

const drv = (id: string, code: string, lapTimes: number[], extra: Partial<ReplayDriver> = {}): ReplayDriver => {
  const cum = [0]
  for (const l of lapTimes) cum.push(cum[cum.length - 1] + l)
  return {
    id,
    number: 1,
    code,
    name: code,
    color: '#fff',
    teamName: '',
    grid: 1,
    finalPos: '1',
    status: 'Finished',
    finished: true,
    cum,
    lapTimes: [null, ...lapTimes],
    lapPos: [1, ...lapTimes.map(() => 1)],
    pits: [],
    ...extra,
  }
}

describe('dane dla reżysera z symulacji', () => {
  const lap = (n: number, list: [string, number, string][]) => ({
    number: String(n),
    Timings: list.map(([driverId, position, time]) => ({ driverId, position: String(position), time })),
  })
  const res = (id: string, code: string, pos: number) => ({
    number: String(pos),
    position: String(pos),
    positionText: String(pos),
    points: '0',
    Driver: { driverId: id, code, givenName: code, familyName: code },
    Constructor: { constructorId: 'x', name: 'X' },
    grid: String(pos),
    laps: '3',
    status: 'Finished',
  })
  const model = buildReplay(
    [
      lap(1, [['a', 1, '1:30.000'], ['b', 2, '1:30.500']]),
      lap(2, [['b', 1, '1:28.000'], ['a', 2, '1:30.000']]),
      lap(3, [['b', 1, '1:30.000'], ['a', 2, '1:30.000']]),
    ],
    [],
    [res('a', 'AAA', 2), res('b', 'BBB', 1)],
    () => '#fff',
  )

  it('liczy odstęp do bolidu przed w sekundach', () => {
    const cars = directorCars(model, stateAt(model, 100))
    expect(cars[0]).toMatchObject({ id: 'a', pos: 1, gapAhead: Infinity })
    expect(cars[1].gapAhead).toBeGreaterThan(0)
    expect(cars[1].gapAhead).toBeLessThan(1)
  })

  it('zdarzenia z przedziału czasu z kierowcą; przewijanie nie generuje akcji', () => {
    const ev = eventsBetween(model, 0, 200)
    expect(ev.some((e) => e.kind === 'lead' && e.driverId === 'b')).toBe(true)
    expect(eventsBetween(model, 0, 5000)).toEqual([])
    expect(eventsBetween(model, 100, 50)).toEqual([])
  })
})

describe('interpolacja ruchu', () => {
  it('damp zbliża się wykładniczo i nie zależy od liczby klatek', () => {
    expect(damp(0, 10, 5, 0)).toBe(0)
    const one = damp(0, 10, 2, 0.5)
    let many = 0
    for (let i = 0; i < 30; i++) many = damp(many, 10, 2, 0.5 / 30)
    expect(many).toBeCloseTo(one, 6)
    expect(damp(0, 10, 2, 100)).toBeCloseTo(10, 6)
  })

  it('lerpSample interpoluje i obcina do odcinka', () => {
    expect(lerpSample(0, [0, 0, 0], 10, [10, 20, 30], 5)).toEqual([5, 10, 15])
    expect(lerpSample(0, [0], 10, [10], 20)).toEqual([10])
    expect(lerpSample(5, [1], 5, [9], 5)).toEqual([1])
  })

  it('progressAt: ułamek okrążenia i meta', () => {
    const d = drv('a', 'AAA', [90, 90])
    expect(progressAt(d, 45)).toEqual({ lap: 0, frac: 0.5, done: false })
    expect(progressAt(d, 135)).toEqual({ lap: 1, frac: 0.5, done: false })
    expect(progressAt(d, 500).done).toBe(true)
  })

  it('positionAt3 interpoluje wysokość z OpenF1', async () => {
    const S = Date.UTC(2025, 0, 1)
    rows = [
      { date: new Date(S).toISOString(), driver_number: 7, x: 0, y: 10, z: 100 },
      { date: new Date(S + 1000).toISOString(), driver_number: 7, x: 100, y: 10, z: 200 },
    ]
    const live = new LivePositions(1, S)
    live.ensure(S)
    await new Promise((r) => setTimeout(r, 0))
    expect(live.positionAt3(7, S + 500)).toEqual([50, 10, 150])
    expect(live.positionAt(7, S + 500)).toEqual([50, 10])
  })

  it('TrackPath.heightAt interpoluje wysokość wzdłuż toru', () => {
    const tr = new TrackPath([
      { x: 0, y: 0, z: 0 },
      { x: 100, y: 0, z: 10 },
      { x: 100, y: 100, z: 20 },
      { x: 0, y: 100, z: 10 },
    ])
    expect(tr.heightAt(50)).toBeCloseTo(5)
    expect(tr.heightAt(150)).toBeCloseTo(15)
  })
})

describe('aleja serwisowa', () => {
  const track = new TrackPath(Array.from({ length: 100 }, (_, i) => ({ x: i * 100, y: 0 })).concat(
    Array.from({ length: 100 }, (_, i) => ({ x: 9900 - i * 100, y: 3000 })),
  ))
  it('wyznacza równoległy odcinek obok toru', () => {
    const pts = [
      ...Array.from({ length: 10 }, (_, i) => ({ x: i * 100, y: 0 })),
      ...Array.from({ length: 30 }, (_, i) => ({ x: 1000 + i * 100, y: -150, z: 3 })),
      ...Array.from({ length: 10 }, (_, i) => ({ x: 4000 + i * 100, y: 0 })),
    ]
    const lane = extractPitLane(pts, track)
    expect(lane).not.toBeNull()
    expect(lane!.length).toBe(30)
    expect(lane![0]).toEqual({ x: 1000, y: -150, z: 3 })
  })
  it('bez zjazdu – brak alei', () => {
    expect(extractPitLane(Array.from({ length: 50 }, (_, i) => ({ x: i * 100, y: 0 })), track)).toBeNull()
  })
})

describe('link do skrótu na YouTube', () => {
  it('prowadzi do wyszukiwania na oficjalnym kanale F1', () => {
    const url = youtubeHighlightsUrl('2024', 'Monaco Grand Prix')
    expect(url).toBe('https://www.youtube.com/@Formula1/search?query=2024%20Monaco%20Grand%20Prix%20highlights')
    expect(new URL(url).searchParams.get('query')).toBe('2024 Monaco Grand Prix highlights')
  })
  it('koduje znaki specjalne', () => {
    expect(new URL(youtubeHighlightsUrl(2023, 'São Paulo  Grand Prix')).searchParams.get('query')).toBe('2023 São Paulo Grand Prix highlights')
  })
})

describe('nagrywanie klipu', () => {
  it('woli MP4, gdy przeglądarka je wspiera (Safari, nowy Chrome)', () => {
    expect(pickRecorderFormat((m) => m.startsWith('video/mp4'))).toMatchObject({ ext: 'mp4' })
  })
  it('w przeciwnym razie WebM (VP9, potem VP8)', () => {
    expect(pickRecorderFormat((m) => m.startsWith('video/webm'))).toEqual({ mime: 'video/webm;codecs=vp9', ext: 'webm' })
    expect(pickRecorderFormat((m) => m === 'video/webm;codecs=vp8')).toEqual({ mime: 'video/webm;codecs=vp8', ext: 'webm' })
  })
  it('brak MediaRecorder albo formatów = nagrywanie niedostępne', () => {
    expect(pickRecorderFormat(undefined)).toBeNull()
    expect(pickRecorderFormat(() => false)).toBeNull()
    expect(
      pickRecorderFormat(() => {
        throw new Error('x')
      }),
    ).toBeNull()
  })
  it('rozmiar klatki dla poziomego i pionowego klipu', () => {
    expect(clipSize('16:9')).toEqual({ w: 1280, h: 720 })
    expect(clipSize('9:16')).toEqual({ w: 720, h: 1280 })
  })
  it('nazwa pliku', () => {
    expect(clipFileName('2024', 'São Paulo Grand Prix', 12, '9:16', 'mp4')).toBe('PitWall-2024-sao-paulo-grand-prix-okr12-9x16.mp4')
  })
})

describe('wybór 3D/2D', () => {
  it('bez WebGL albo na słabym urządzeniu – mapa 2D', () => {
    expect(canRun3D({ webgl: false })).toBe(false)
    expect(canRun3D({ webgl: true, cores: 2 })).toBe(false)
    expect(canRun3D({ webgl: true, memoryGb: 2 })).toBe(false)
    expect(canRun3D({ webgl: true, saveData: true })).toBe(false)
    expect(canRun3D({ webgl: true, cores: 8, memoryGb: 8 })).toBe(true)
  })
})

describe('podpisy bolidów bez nakładania', () => {
  const W = 60
  const H = 20
  const overlap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < W && Math.abs(a.y - b.y) < H
  it('oddalone podpisy zostają na miejscu', () => {
    const r = layoutLabels([{ id: 'A', x: 0, y: 100, rank: 1 }, { id: 'B', x: 200, y: 100, rank: 2 }], W, H)
    expect(r.every((l) => l.lift === 0 && l.mode === 'full')).toBe(true)
  })
  it('bliskie bolidy: ważniejszy na miejscu, reszta wyżej i bez nakładania', () => {
    const items = [
      { id: 'RUS', x: 100, y: 100, rank: 2 },
      { id: 'VER', x: 105, y: 102, rank: 1 },
      { id: 'PER', x: 110, y: 98, rank: 3 },
    ]
    const r = layoutLabels(items, W, H)
    const by = Object.fromEntries(r.map((l) => [l.id, l]))
    expect(by.VER.lift).toBe(0)
    const boxes = items.map((it) => ({ x: it.x, y: it.y - by[it.id].lift * (H + 2) }))
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j])).toBe(false)
  })
  it('duży tłok: pełny podpis dla ważniejszych, znacznik dla pozostałych', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `C${i}`, x: 100, y: 100, rank: i }))
    const r = layoutLabels(items, W, H, 3)
    expect(r.filter((l) => l.mode === 'full').map((l) => l.id)).toEqual(['C0', 'C1', 'C2', 'C3'])
    expect(r.filter((l) => l.mode === 'short')).toHaveLength(4)
  })
})
