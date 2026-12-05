import { describe, expect, it, vi } from 'vitest'
import { buildOutline } from '../src/lib/livepos'

const iso = (ms: number) => new Date(ms).toISOString()

describe('OpenF1: prawdziwe pozycje', () => {
  it('rysuje tor z przejazdu i przelicza współrzędne', () => {
    const pts = Array.from({ length: 100 }, (_, i) => {
      const a = (i / 100) * Math.PI * 2
      return { date: iso(i * 270), driver_number: 1, x: Math.cos(a) * 5000, y: Math.sin(a) * 2500, z: 0 }
    })
    const o = buildOutline(pts)!
    expect(o.w).toBeCloseTo(1000, 0)
    expect(o.h).toBeCloseTo(500, 0)
    expect(o.toSvg(5000, 0)[0]).toBeCloseTo(1000, 0)
    expect(o.toSvg(0, 2500)[1]).toBeCloseTo(0, 0) // oś y odwrócona (SVG rośnie w dół)
    expect(buildOutline(pts.slice(0, 10))).toBeNull()
  })

  it('wczytuje kawałki danych i interpoluje pozycję bolidu', async () => {
    vi.resetModules()
    const start = Date.UTC(2024, 2, 2, 15, 3, 0)
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url)
        const rows = [
          { date: iso(start + 1000), driver_number: 1, x: 0, y: 100, z: 0 },
          { date: iso(start + 2000), driver_number: 1, x: 100, y: 100, z: 0 },
          { date: iso(start + 1000), driver_number: 16, x: 50, y: 50, z: 0 },
        ]
        return new Response(JSON.stringify(url.includes('date>=') && url.includes('15:03:00') ? rows : []))
      }),
    )
    const { LivePositions } = await import('../src/lib/livepos')
    const live = new LivePositions(9472, start)
    expect(live.positionAt(1, start + 1500)).toBeNull()
    const changed = new Promise<void>((r) => live.onChange(r))
    live.ensure(start + 1500)
    await changed
    expect(live.isLoaded(start + 1500)).toBe(true)
    expect(live.positionAt(1, start + 1500)).toEqual([50, 100])
    expect(live.positionAt(16, start + 1500)).toEqual([50, 50])
    expect(live.positionAt(44, start + 1500)).toBeNull()
    expect(urls[0]).toContain('location?session_key=9472&date>=2024-03-02T15:03:00')
  }, 15000)
})
