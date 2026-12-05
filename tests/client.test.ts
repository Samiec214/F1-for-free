import { describe, expect, it, vi } from 'vitest'

async function freshApi() {
  vi.resetModules()
  return import('../src/api/f1')
}

describe('klient API', () => {
  it('pobiera wszystkie strony i skleja wyścig rozdzielony między strony', async () => {
    const { mockApi } = await import('./mock/fetch')
    const calls = mockApi()
    const { getSeasonResults } = await freshApi()
    const { races } = await getSeasonResults('2025')
    expect(races).toHaveLength(11)
    for (const r of races) expect(r.Results).toHaveLength(20)
    expect(calls.filter((c) => c.includes('/2025/results')).length).toBe(3) // 220 wierszy / 100
  })

  it('składa okrążenia z wielu stron i raportuje postęp', async () => {
    const { mockApi } = await import('./mock/fetch')
    mockApi()
    const { getLaps } = await freshApi()
    const progress: number[] = []
    const laps = await getLaps('2025', '5', (d, t) => progress.push(d / t))
    expect(laps).toHaveLength(57)
    expect(laps.map((l) => Number(l.number))).toEqual(Array.from({ length: 57 }, (_, i) => i + 1))
    expect(laps[0].Timings).toHaveLength(20)
    expect(progress.at(-1)).toBe(1)
  })

  it('zapisuje odpowiedzi w cache i nie pyta drugi raz', async () => {
    const { mockApi } = await import('./mock/fetch')
    const calls = mockApi()
    let api = await freshApi()
    await api.getSchedule('2019')
    vi.resetModules() // nowa „sesja” – pamięć wyczyszczona, zostaje localStorage
    api = await import('../src/api/f1')
    await api.getSchedule('2019')
    expect(calls.filter((c) => c.includes('/2019.json')).length).toBe(1)
  })

  it('ponawia zapytanie po błędzie 429 (limit API)', async () => {
    let n = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n++
        if (n === 1) return new Response('', { status: 429 })
        return new Response(JSON.stringify({ MRData: { total: '0', limit: '30', offset: '0', SeasonTable: { Seasons: [{ season: '2024' }] } } }))
      }),
    )
    const { getSeasons } = await freshApi()
    expect(await getSeasons()).toEqual(['2024'])
    expect(n).toBe(2)
  })

  it('ponawia po błędzie sieci (limit bez nagłówków CORS)', async () => {
    let n = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n++
        if (n === 1) throw new TypeError('Failed to fetch')
        return new Response(JSON.stringify({ MRData: { total: '0', limit: '30', offset: '0', SeasonTable: { Seasons: [{ season: '2020' }] } } }))
      }),
    )
    const { getSeasons } = await freshApi()
    expect(await getSeasons()).toEqual(['2020'])
    expect(n).toBe(2)
  })

  it('zgłasza czytelny błąd przy awarii serwera', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
    const { getSeasons } = await freshApi()
    await expect(getSeasons()).rejects.toThrow('Błąd API (500)')
  })
})
