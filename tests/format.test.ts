import { describe, expect, it } from 'vitest'
import { fmtGap, fmtLap, parseLapTime, plural, raceSessions, statusPl } from '../src/lib/format'
import type { Race } from '../src/api/types'

describe('formatowanie', () => {
  it('parsuje czasy okrążeń', () => {
    expect(parseLapTime('1:23.456')).toBeCloseTo(83.456)
    expect(parseLapTime('59.001')).toBeCloseTo(59.001)
    expect(parseLapTime('1:02:03.5')).toBeCloseTo(3723.5)
    expect(parseLapTime(undefined)).toBeNull()
    expect(parseLapTime('abc')).toBeNull()
  })

  it('formatuje odstępy i okrążenia', () => {
    expect(fmtGap(1.2345)).toBe('+1.234')
    expect(fmtGap(75.5)).toBe('+1:15.500')
    expect(fmtLap(83.456)).toBe('1:23.456')
    expect(fmtLap(null)).toBe('–')
  })

  it('odmienia po polsku', () => {
    expect(plural(1, 'sezon', 'sezony', 'sezonów')).toBe('sezon')
    expect(plural(3, 'sezon', 'sezony', 'sezonów')).toBe('sezony')
    expect(plural(5, 'sezon', 'sezony', 'sezonów')).toBe('sezonów')
    expect(plural(12, 'sezon', 'sezony', 'sezonów')).toBe('sezonów')
    expect(plural(22, 'sezon', 'sezony', 'sezonów')).toBe('sezony')
  })

  it('tłumaczy statusy', () => {
    expect(statusPl('Finished')).toBe('Ukończył')
    expect(statusPl('+1 Lap')).toBe('+1 okr.')
    expect(statusPl('+3 Laps')).toBe('+3 okr.')
    expect(statusPl('Something new')).toBe('Something new')
  })

  it('układa sesje weekendu chronologicznie, ze sprintem', () => {
    const race = {
      date: '2025-05-04', time: '20:00:00Z',
      FirstPractice: { date: '2025-05-02', time: '16:30:00Z' },
      SprintQualifying: { date: '2025-05-02', time: '20:30:00Z' },
      Sprint: { date: '2025-05-03', time: '16:00:00Z' },
      Qualifying: { date: '2025-05-03', time: '20:00:00Z' },
    } as Race
    expect(raceSessions(race).map((s) => s.key)).toEqual(['fp1', 'sq', 'sprint', 'quali', 'race'])
  })
})
