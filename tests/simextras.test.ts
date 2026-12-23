import { describe, expect, it } from 'vitest'
import { TrackPath } from '../src/lib/livepos'
import {
  compoundAt,
  drsState,
  drsZonesFromLap,
  fastestLapBonus,
  liveChampionship,
  pointsMultiplier,
  racePointsNow,
  racePointsTable,
  safetyCarPoint,
  sampleAt,
  seasonHasDrs,
  stintIndex,
  type ChampInput,
} from '../src/lib/simextras'
import type { OF1CarData, OF1Location, OF1Stint } from '../src/api/openf1'
import type { ConstructorStanding, DriverStanding, RaceResult } from '../src/api/types'

// prosty tor: kwadrat 10 000 × 10 000 (obwód 40 000)
const square = new TrackPath([
  { x: 0, y: 0 },
  { x: 10000, y: 0 },
  { x: 10000, y: 10000 },
  { x: 0, y: 10000 },
])

describe('samochód bezpieczeństwa', () => {
  it('stoi na linii toru o zadany dystans przed liderem', () => {
    const [x, y] = safetyCarPoint(square, [1000, 30], 1200)
    expect(x).toBeCloseTo(2200)
    expect(y).toBeCloseTo(0)
  })
  it('zawija się przez linię mety', () => {
    // lewa krawędź prowadzi z (0, 10000) do startu (0, 0)
    const [x, y] = safetyCarPoint(square, [30, 500], 1000)
    expect(x).toBeCloseTo(500)
    expect(y).toBeCloseTo(0)
  })
})

describe('opony', () => {
  const st = (n: number, from: number, to: number | null, c: OF1Stint['compound']): OF1Stint => ({
    driver_number: 1, stint_number: n, lap_start: from, lap_end: to, compound: c, tyre_age_at_start: 0,
  })
  const idx = stintIndex([st(2, 11, 33, 'HARD'), st(1, 1, 10, 'MEDIUM'), st(3, 34, 58, 'SOFT')])
  it('zmienia mieszankę po pit stopie', () => {
    const s = idx.get(1)
    expect(compoundAt(s, 0)).toBe('MEDIUM')
    expect(compoundAt(s, 10)).toBe('MEDIUM')
    expect(compoundAt(s, 11)).toBe('HARD')
    expect(compoundAt(s, 40)).toBe('SOFT')
  })
  it('bez danych lub z nieznaną mieszanką – null (nic nie zmyślamy)', () => {
    expect(compoundAt(undefined, 5)).toBeNull()
    expect(compoundAt([st(1, 1, 10, 'UNKNOWN')], 5)).toBeNull()
    expect(compoundAt([st(1, 1, 10, 'SOFT')], 14)).toBeNull()
  })
})

describe('DRS', () => {
  it('od 2026 r. DRS nie istnieje', () => {
    expect(seasonHasDrs('2025')).toBe(true)
    expect(seasonHasDrs('2026')).toBe(false)
  })
  it('odczytuje stan klapy z kodów OpenF1', () => {
    expect(drsState(12)).toBe('open')
    expect(drsState(14)).toBe('open')
    expect(drsState(8)).toBe('eligible')
    expect(drsState(1)).toBe('closed')
    expect(drsState(null)).toBeNull()
  })
  it('wyznacza strefy z okrążenia z otwartym DRS', () => {
    const t0 = Date.parse('2024-01-01T12:00:00Z')
    const iso = (ms: number) => new Date(ms).toISOString()
    // jazda po dolnej krawędzi kwadratu: 100 jednostek na 100 ms
    const loc: OF1Location[] = []
    const car: OF1CarData[] = []
    for (let i = 0; i <= 100; i++) {
      loc.push({ date: iso(t0 + i * 100), driver_number: 1, x: i * 100, y: 0, z: 0 })
      const open = i >= 20 && i <= 60
      car.push({ date: iso(t0 + i * 100 + 5), driver_number: 1, speed: 300, rpm: 0, n_gear: 8, throttle: 100, brake: 0, drs: open ? 12 : 0 })
    }
    const zones = drsZonesFromLap(car, loc, square)
    expect(zones).toHaveLength(1)
    expect(zones[0][0]).toBeCloseTo(2005, -1)
    expect(zones[0][1]).toBeCloseTo(6005, -1)
  })
  it('bez otwartego DRS (np. mokre kwalifikacje) – brak stref', () => {
    const loc = Array.from({ length: 30 }, (_, i) => ({ date: new Date(1e12 + i * 100).toISOString(), driver_number: 1, x: i * 100, y: 0, z: 0 }))
    const car = loc.map((l) => ({ date: l.date, driver_number: 1, speed: 1, rpm: 0, n_gear: 1, throttle: 0, brake: 0, drs: 0 }))
    expect(drsZonesFromLap(car, loc, square)).toEqual([])
  })
})

describe('telemetria', () => {
  const row = (t: number, drs: number | null) => ({ t, d: { date: '', driver_number: 1, speed: 250 + t, rpm: 0, n_gear: 7, throttle: 104, brake: 0, drs } })
  const rows = [row(0, 12), row(300, 12), row(600, 0)]
  it('bierze najbliższą wcześniejszą próbkę', () => {
    expect(sampleAt(rows, 450, '2024')).toMatchObject({ speed: 550, gear: 7, throttle: 100, drs: 'open' })
  })
  it('przy dziurze w danych zwraca null', () => {
    expect(sampleAt(rows, 5000, '2024')).toBeNull()
    expect(sampleAt(rows, -1, '2024')).toBeNull()
  })
  it('w 2026 nie pokazuje DRS', () => {
    expect(sampleAt([row(0, null)], 10, '2026')?.drs).toBeNull()
    expect(sampleAt([row(0, 12)], 10, '2026')?.drs).toBeNull()
  })
})

const res = (id: string, team: string, num: number, pos: string, points: string, fl = false): RaceResult =>
  ({
    number: String(num), position: pos, positionText: pos, points, grid: '1', laps: '50', status: 'Finished',
    Driver: { driverId: id, code: id.toUpperCase(), givenName: id, familyName: id },
    Constructor: { constructorId: team, name: team.toUpperCase() },
    FastestLap: fl ? { rank: '1', lap: '40' } : undefined,
  }) as RaceResult

describe('punktacja', () => {
  it('tabele punktów wg sezonu', () => {
    expect(racePointsTable(1998)).toEqual([10, 6, 4, 3, 2, 1])
    expect(racePointsTable(2005)[1]).toBe(8)
    expect(racePointsTable(2023)[0]).toBe(25)
    expect(fastestLapBonus(2018)).toBe(false)
    expect(fastestLapBonus(2019)).toBe(true)
    expect(fastestLapBonus(2024)).toBe(true)
    expect(fastestLapBonus(2025)).toBe(false)
  })
  it('wykrywa podwójne i połówkowe punkty z oficjalnych wyników', () => {
    expect(pointsMultiplier([res('a', 't', 1, '1', '50')], 2014)).toBe(2)
    expect(pointsMultiplier([res('a', 't', 1, '1', '12.5')], 2021)).toBe(0.5)
    expect(pointsMultiplier([res('a', 't', 1, '1', '26', true)], 2023)).toBe(1)
  })
})

describe('mistrzostwa na żywo', () => {
  const ds = (id: string, team: string, pos: number, pts: number): DriverStanding => ({
    position: String(pos), positionText: String(pos), points: String(pts), wins: '0',
    Driver: { driverId: id, code: id.toUpperCase(), givenName: id, familyName: id } as DriverStanding['Driver'],
    Constructors: [{ constructorId: team, name: team.toUpperCase() } as DriverStanding['Constructors'][number]],
  })
  const cs = (team: string, pos: number, pts: number): ConstructorStanding => ({
    position: String(pos), positionText: String(pos), points: String(pts), wins: '0',
    Constructor: { constructorId: team, name: team.toUpperCase() } as ConstructorStanding['Constructor'],
  })
  const input: ChampInput = {
    season: '2024',
    drivers: [ds('a', 'x', 1, 100), ds('b', 'y', 2, 90), ds('c', 'x', 3, 10)],
    constructors: [cs('x', 1, 110), cs('y', 2, 90)],
    sprint: [res('b', 'y', 2, '1', '8'), res('a', 'x', 1, '2', '7')],
    race: [res('b', 'y', 2, '1', '26', true), res('a', 'x', 1, '2', '18'), res('c', 'x', 3, '3', '15')],
  }
  it('dolicza sprint i bieżące miejsca, z bonusem za najszybsze okrążenie', () => {
    const pts = racePointsNow(input, ['b', 'a', 'c'], 'a', false)
    expect(pts.get('b')).toBe(25)
    expect(pts.get('a')).toBe(19)
    const { drivers, constructors } = liveChampionship(input, pts, () => '#fff')
    expect(drivers.map((d) => [d.id, d.points])).toEqual([['a', 126], ['b', 123], ['c', 25]])
    expect(constructors.map((c) => [c.id, c.points])).toEqual([['x', 151], ['y', 123]])
  })
  it('zmienia lidera mistrzostw, gdy zmienia się kolejność w wyścigu', () => {
    const pts = racePointsNow(input, ['b', 'c', 'a'], null, false)
    const { drivers } = liveChampionship(input, pts, () => '#fff')
    expect(drivers[0].id).toBe('b')
  })
  it('po mecie używa oficjalnych punktów', () => {
    const pts = racePointsNow(input, [], null, true)
    expect(pts.get('b')).toBe(26)
    const { drivers } = liveChampionship(input, pts, () => '#fff')
    expect(drivers.find((d) => d.id === 'b')?.gained).toBe(34)
  })
})
