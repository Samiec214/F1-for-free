import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  getDriverCareerResults,
  getDriverSeasonStandings,
  getLaps,
  getPitStops,
  getQualifying,
  getRaceResults,
  getSchedule,
  getSeasonResults,
  getDriverStandings,
} from '../../src/api/f1'
import { findCircuit } from '../../src/lib/circuits'
import { buildReplay, stateAt } from '../../src/lib/replay'
import { teamColor } from '../../src/lib/teams'

/** Sprawdza, że prawdziwe API zwraca dane w formacie, którego oczekuje aplikacja. */
describe('prawdziwe dane z API Jolpica', () => {
  it('bieżący sezon ma kalendarz', async () => {
    const races = await getSchedule('current')
    expect(races.length).toBeGreaterThan(15)
    expect(races[0].Circuit.Location.country).toBeTruthy()
  })

  it('sezon 2021: 22 wyścigi, mistrzem Verstappen', async () => {
    expect(await getSchedule('2021')).toHaveLength(22)
    const st = await getDriverStandings('2021')
    expect(st?.DriverStandings?.[0].Driver.driverId).toBe('max_verstappen')
    expect(st?.DriverStandings?.[0].points).toBe('395.5')
  })

  it('wyniki, kwalifikacje i punkty sezonu 2023 się zgadzają', async () => {
    const monaco = await getRaceResults('2023', '6')
    expect(monaco?.raceName).toBe('Monaco Grand Prix')
    expect(monaco?.Results?.[0].Driver.driverId).toBe('max_verstappen')
    const q = await getQualifying('2023', '6')
    expect(q?.QualifyingResults?.[0].Q3).toMatch(/^1:\d\d\.\d{3}$/)
    const { races, sprints } = await getSeasonResults('2023')
    expect(races).toHaveLength(22)
    expect(sprints).toHaveLength(6)
    const ver = [...races, ...sprints]
      .flatMap((r) => [...(r.Results ?? []), ...(r.SprintResults ?? [])])
      .filter((x) => x.Driver.driverId === 'max_verstappen')
      .reduce((s, x) => s + Number(x.points), 0)
    expect(ver).toBe(575) // oficjalny wynik Verstappena w 2023
  })

  it('symulacja GP Bahrajnu 2023 odtwarza wynik', async () => {
    const race = await getRaceResults('2023', '1')
    const [laps, pits] = await Promise.all([getLaps('2023', '1'), getPitStops('2023', '1')])
    expect(laps).toHaveLength(57)
    expect(pits.length).toBeGreaterThan(20)
    const model = buildReplay(laps, pits, race!.Results!, teamColor)
    const end = stateAt(model, model.duration + 1)
    expect(end.slice(0, 3).map((c) => c.d.id)).toEqual(['max_verstappen', 'perez', 'alonso'])
    expect(model.events.some((e) => e.kind === 'pit')).toBe(true)
  })

  it('każdy tor sezonu 2023 ma mapę', async () => {
    const races = await getSchedule('2023')
    const missing = races.filter((r) => !findCircuit(r.Circuit.Location.lat, r.Circuit.Location.long, 2023, r.raceName)).map((r) => r.Circuit.circuitId)
    expect(missing).toEqual([])
  })

  it('profil: Hamilton ma 7 tytułów', async () => {
    const races = await getDriverCareerResults('hamilton')
    const lists = await getDriverSeasonStandings('hamilton', races.map((r) => r.season))
    expect(lists.filter((l) => l.DriverStandings?.[0].position === '1')).toHaveLength(7)
  })

  it('fakty historyczne z różnych epok się zgadzają', async () => {
    // 1950: pierwszy wyścig MŚ – Silverstone, 13 maja, wygrał Farina
    const r1950 = await getRaceResults('1950', '1')
    expect(r1950?.date).toBe('1950-05-13')
    expect(r1950?.Circuit.circuitId).toBe('silverstone')
    expect(r1950?.Results?.[0].Driver.driverId).toBe('farina')
    // 1976: Hunt mistrzem o 1 punkt przed Laudą
    const s1976 = (await getDriverStandings('1976'))!.DriverStandings!
    expect(s1976[0].Driver.driverId).toBe('hunt')
    expect(Number(s1976[0].points) - Number(s1976[1].points)).toBe(1)
    // 1994: Schumacher 92, Hill 91
    const s1994 = (await getDriverStandings('1994'))!.DriverStandings!
    expect([s1994[0].Driver.driverId, s1994[0].points, s1994[1].points]).toEqual(['michael_schumacher', '92', '91'])
    // 2008: Hamilton 98, Massa 97
    const s2008 = (await getDriverStandings('2008'))!.DriverStandings!
    expect([s2008[0].Driver.driverId, s2008[0].points, s2008[1].points]).toEqual(['hamilton', '98', '97'])
    // 2021: finał w Abu Zabi 12 grudnia, wygrał Verstappen
    const abu = await getRaceResults('2021', '22')
    expect(abu?.date).toBe('2021-12-12')
    expect(abu?.Results?.[0].Driver.driverId).toBe('max_verstappen')
  })

  it('mapa w symulacji: prawdziwa dla aktualnych układów, schemat dla starych', async () => {
    const s2023 = await getSchedule('2023')
    const s2005 = await getSchedule('2005')
    const silver23 = s2023.find((r) => r.Circuit.circuitId === 'silverstone')!
    const silver05 = s2005.find((r) => r.Circuit.circuitId === 'silverstone')!
    expect(findCircuit(silver23.Circuit.Location.lat, silver23.Circuit.Location.long, 2023)?.shape.id).toBe('gb-1948')
    expect(findCircuit(silver05.Circuit.Location.lat, silver05.Circuit.Location.long, 2005)).toBeNull()
  })

  it('ekran klasyfikacji 2021 renderuje prawdziwe dane', async () => {
    window.location.hash = '#/2021/klasyfikacja'
    const { default: App } = await import('../../src/App')
    render(<App />)
    expect(await screen.findByText('395.5', {}, { timeout: 60000 })).toBeInTheDocument()
  })
})
