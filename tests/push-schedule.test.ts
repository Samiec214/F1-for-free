import { describe, expect, it } from 'vitest'
import type { Race } from '../src/api/types'
import { dueSessions, isTimeZone, pushMessage, pushSessions, timeIn } from '../src/lib/pushSchedule'

const race = (o: Partial<Race>): Race =>
  ({
    season: '2026',
    round: '1',
    raceName: 'Australian Grand Prix',
    Circuit: { circuitId: 'albert_park', circuitName: 'Albert Park', Location: { lat: '0', long: '0', locality: '', country: 'Australia' } },
    date: '2026-03-08',
    time: '04:00:00Z',
    Qualifying: { date: '2026-03-07', time: '05:00:00Z' },
    ...o,
  }) as Race

describe('harmonogram powiadomień', () => {
  const sessions = pushSessions([
    race({}),
    race({ round: '2', raceName: 'Chinese Grand Prix', date: '2026-03-15', time: '07:00:00Z', Sprint: { date: '2026-03-14', time: '03:00:00Z' }, Qualifying: { date: '2026-03-14', time: '07:00:00Z' } }),
    race({ round: '3', date: '2026-03-29', time: undefined, Qualifying: { date: '2026-03-28' } }),
  ])

  it('wylicza kwalifikacje, sprint i wyścig; pomija sesje bez godziny', () => {
    expect(sessions.map((s) => s.id)).toEqual(['2026-1-quali', '2026-1-race', '2026-2-sprint', '2026-2-quali', '2026-2-race'])
  })

  it('wysyła 15 min przed startem (okno crona co minutę), nie wcześniej i nie po starcie', () => {
    const start = Date.parse('2026-03-08T04:00:00Z')
    const ids = (t: number) => dueSessions(sessions, t).map((s) => s.id)
    expect(ids(start - 16 * 60e3)).toEqual([])
    expect(ids(start - 15.4 * 60e3)).toEqual(['2026-1-race'])
    expect(ids(start - 14 * 60e3)).toEqual(['2026-1-race'])
    expect(ids(start)).toEqual([])
    expect(ids(start + 60e3)).toEqual([])
  })

  it('każde uruchomienie crona w oknie trafia, ale bez dubli po zapisaniu „wysłane”', () => {
    const start = Date.parse('2026-03-08T04:00:00Z')
    const sent = new Set<string>()
    let count = 0
    // cron co minutę, z dowolnym przesunięciem
    for (let t = start - 30 * 60e3 + 37e3; t < start + 5 * 60e3; t += 60e3) {
      for (const s of dueSessions(sessions, t, sent)) {
        if (s.id !== '2026-1-race') continue
        count++
        sent.add(s.id)
        expect(start - t).toBeGreaterThanOrEqual(14.5 * 60e3)
        expect(start - t).toBeLessThanOrEqual(15.5 * 60e3)
      }
    }
    expect(count).toBe(1)
  })

  it('godzina w strefie użytkownika', () => {
    const t = Date.parse('2026-03-08T04:00:00Z')
    expect(timeIn(t, 'Europe/Warsaw')).toBe('05:00')
    expect(timeIn(t, 'Australia/Melbourne')).toBe('15:00')
    expect(timeIn(t, 'America/New_York')).toBe('23:00')
    // zmiana czasu w Polsce (29.03.2026): wyścig 07:00 UTC = 09:00 CEST
    expect(timeIn(Date.parse('2026-03-29T07:00:00Z'), 'Europe/Warsaw')).toBe('09:00')
    expect(timeIn(t, 'Nie/Ma')).toBe('04:00 UTC')
    expect(isTimeZone('Europe/Warsaw')).toBe(true)
    expect(isTimeZone('Nie/Ma')).toBe(false)
  })

  it('treść: nazwa GP i sesji po polsku, link do programu', () => {
    const s = sessions[0]
    const m = pushMessage(s, s.start - 15 * 60e3, 'Europe/Warsaw')
    expect(m.title).toMatch(/^Kwalifikacje – Grand Prix Australii$/)
    expect(m.body).toContain('za 15 min, o 06:00')
    expect(m.url).toBe('#/2026/wyscig/1?tab=program')
  })
})

describe('adres serwera powiadomień', () => {
  it('GitHub Pages → Worker przez CORS, workers.dev → ten sam adres', async () => {
    const { apiBase } = await import('../src/lib/push')
    expect(apiBase({ hostname: 'samiec214.github.io', origin: 'https://samiec214.github.io' })).toBe('https://app.pitwall-f1.workers.dev/api/push')
    expect(apiBase({ hostname: 'app.pitwall-f1.workers.dev', origin: 'https://app.pitwall-f1.workers.dev' })).toBe('https://app.pitwall-f1.workers.dev/api/push')
  })
})
