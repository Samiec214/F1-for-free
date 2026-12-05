import { describe, expect, it } from 'vitest'
import { fmtSession, raceSessions } from '../src/lib/format'
import type { Race } from '../src/api/types'

describe('sesje bez ogłoszonych godzin', () => {
  const race = {
    season: '2027',
    round: '1',
    raceName: 'Bahrain Grand Prix',
    date: '2027-03-14',
    FirstPractice: { date: '2027-03-12' },
    Sprint: { date: '2027-03-13' },
    Circuit: { circuitId: 'bahrain', circuitName: 'Bahrain International Circuit', Location: { country: 'Bahrain', locality: 'Sakhir' } },
  } as unknown as Race

  it('nie pokazuje wymyślonej godziny', () => {
    const sessions = raceSessions(race)
    expect(sessions.map((s) => s.key)).toEqual(['fp1', 'sprint', 'race'])
    for (const s of sessions) {
      expect(s.hasTime).toBe(false)
      expect(fmtSession(s)).toMatch(/godz\. TBA$/)
    }
  })

  it('pokazuje godzinę, gdy jest znana', () => {
    const s = raceSessions({ ...race, time: '15:00:00Z' }).find((x) => x.key === 'race')!
    expect(fmtSession(s)).not.toMatch(/TBA/)
  })
})
