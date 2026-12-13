import { describe, expect, it } from 'vitest'
import { BEST_KEY, STATS_KEY, average, emptyStats, isJumpStart, loadStats, randomHold, recordJump, recordTime, saveStats, scalePos, verdict } from '../src/lib/reaction'

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}

describe('falstart', () => {
  it('reakcja przed zgaśnięciem to falstart', () => {
    expect(isJumpStart(100, null)).toBe(true)
    expect(isJumpStart(999, 1000)).toBe(true)
    expect(isJumpStart(1000, 1000)).toBe(false)
    expect(isJumpStart(1200, 1000)).toBe(false)
  })
  it('falstart liczy się osobno i nie zapisuje czasu', () => {
    const s = recordJump(recordTime(emptyStats(), 250))
    expect(s).toEqual({ best: 250, recent: [250], attempts: 1, jumps: 1 })
  })
  it('losowy czas 0,2–3 s', () => {
    expect(randomHold(() => 0)).toBe(200)
    expect(randomHold(() => 0.999999)).toBe(3000)
  })
})

describe('wyniki i średnia', () => {
  it('rekord to najmniejszy czas, średnia z ostatnich 5', () => {
    let s = emptyStats()
    for (const t of [300, 200, 400, 250, 350, 150]) s = recordTime(s, t)
    expect(s.best).toBe(150)
    expect(s.recent).toEqual([200, 400, 250, 350, 150])
    expect(average(s.recent)).toBe(270)
    expect(s.attempts).toBe(6)
    expect(average([])).toBeNull()
  })
  it('zapis i odczyt, zgodność ze starym kluczem', () => {
    const st = mem({ [BEST_KEY]: '231' })
    expect(loadStats(st).best).toBe(231)
    saveStats(recordTime(loadStats(st), 199), st)
    expect(st.m.get(BEST_KEY)).toBe('199')
    expect(loadStats(st)).toEqual({ best: 199, recent: [199], attempts: 1, jumps: 0 })
    saveStats(emptyStats(), st)
    expect(st.m.has(BEST_KEY)).toBe(false)
    expect(loadStats(st)).toEqual(emptyStats())
  })
  it('uszkodzone dane nie psują strony', () => {
    expect(loadStats(mem({ [STATS_KEY]: '{oops', [BEST_KEY]: 'abc' }))).toEqual(emptyStats())
  })
  it('ocena i skala', () => {
    expect(verdict(160)).toMatch(/najlepszych/)
    expect(verdict(220)).toMatch(/typowy/)
    expect(scalePos(50)).toBe(0)
    expect(scalePos(300)).toBe(50)
    expect(scalePos(900)).toBe(100)
  })
})
