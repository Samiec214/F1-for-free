import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const race = (round: string, date: string) => ({ season: '2026', round, raceName: `GP ${round}`, date, time: '13:00:00Z', Circuit: {} })
const files: Record<string, unknown> = {
  'meta.json': { source: 'F1DB', license: 'CC BY 4.0', url: '', lastRace: { season: '2026', round: '2', raceName: 'GP 2' } },
  '2026/schedule.json': { RaceTable: { Races: [race('1', '2026-03-01'), race('2', '2026-03-15'), race('3', '2026-03-29')] } },
  '2026/results.json': { RaceTable: { Races: [{ ...race('1', '2026-03-01'), Results: [{ position: '1' }] }, { ...race('2', '2026-03-15'), Results: [{ position: '1' }] }] } },
  '2026/driverStandings.json': { StandingsTable: { StandingsLists: [{ season: '2026', round: '2' }] } },
  '1988/driverStandings.json': { StandingsTable: { StandingsLists: [{ season: '1988', round: '16' }] } },
  'drivers/ayrton_senna.json': {
    Driver: { driverId: 'ayrton_senna', givenName: 'Ayrton', familyName: 'Senna' },
    Races: [{ season: '1988', round: '1', Results: [{}] }],
    StandingsLists: [{ season: '1988', round: '16', DriverStandings: [{ position: '1' }] }],
  },
}

let resolveLocal: typeof import('../src/api/local').resolveLocal
const before = Date.parse('2026-03-20T00:00:00Z') // po rundzie 2, przed rundą 3
const afterR3 = Date.parse('2026-03-29T18:00:00Z') // runda 3 się odbyła, F1DB jej jeszcze nie ma

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const key = url.replace(/^.*data\//, '')
      return key in files
        ? new Response(JSON.stringify(files[key]), { headers: { 'content-type': 'application/json' } })
        : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } })
    }),
  )
  resolveLocal = (await import('../src/api/local')).resolveLocal
})
afterEach(() => vi.unstubAllGlobals())

describe('resolveLocal (pliki F1DB)', () => {
  it('historia zawsze z plików', async () => {
    expect((await resolveLocal('/1988/driverStandings', afterR3))?.StandingsTable?.StandingsLists[0].round).toBe('16')
    const career = await resolveLocal('/drivers/ayrton_senna/results', afterR3)
    expect(career?.RaceTable?.Races).toHaveLength(1)
    expect(career?.total).toBe('0') // wszystko na raz, bez stron
    expect((await resolveLocal('/1988/drivers/ayrton_senna/driverStandings', afterR3))?.StandingsTable?.StandingsLists).toHaveLength(1)
  })

  it('wyścig z F1DB z plików, nowszy z API', async () => {
    const r2 = await resolveLocal('/2026/2/results', before)
    expect(r2?.RaceTable?.Races.map((r) => r.round)).toEqual(['2'])
    expect(await resolveLocal('/2026/3/results', afterR3)).toBeNull()
    // runda 3 jeszcze się nie odbyła – pusto, bez pytania API
    expect((await resolveLocal('/2026/3/results', before))?.RaceTable?.Races).toEqual([])
  })

  it('„current” to bieżący sezon z plików', async () => {
    expect((await resolveLocal('/current', before))?.RaceTable?.Races).toHaveLength(3)
  })

  it('klasyfikacja bieżącego sezonu: z plików, dopóki nie ma nowszego wyścigu', async () => {
    expect(await resolveLocal('/2026/driverStandings', before)).not.toBeNull()
    expect(await resolveLocal('/2026/driverStandings', afterR3)).toBeNull()
  })

  it('brak pliku lub nieznana ścieżka → API', async () => {
    expect(await resolveLocal('/drivers/hamilton', before)).toBeNull()
    expect(await resolveLocal('/2026/3/laps', before)).toBeNull()
    expect(await resolveLocal('/2027', before)).toBeNull()
  })
})
