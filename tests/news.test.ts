import { describe, expect, it } from 'vitest'
import { important, shown } from '../src/api/news'
import { findMentions, timeAgo } from '../src/lib/news'

const d = (driverId: string, givenName: string, familyName: string) => ({ driverId, givenName, familyName })
const c = (constructorId: string, name: string) => ({ constructorId, name })
const drivers = [d('hamilton', 'Lewis', 'Hamilton'), d('max_verstappen', 'Max', 'Verstappen'), d('hulkenberg', 'Nico', 'Hülkenberg'), d('a', 'A', 'Smith'), d('b', 'B', 'Smith')]
const teams = [c('red_bull', 'Red Bull'), c('rb', 'RB F1 Team'), c('ferrari', 'Ferrari'), c('audi', 'Audi')]

describe('findMentions', () => {
  it('znajduje kierowców i zespoły, także bez polskich/niemieckich znaków', () => {
    const m = findMentions('Hulkenberg and Hamilton: Ferrari confirms Racing Bulls talks', drivers, teams)
    expect(m.map((x) => x.id).sort()).toEqual(['ferrari', 'hamilton', 'hulkenberg', 'rb'])
  })
  it('nie myli Racing Bulls z Red Bullem i pomija niejednoznaczne nazwiska', () => {
    expect(findMentions('Racing Bulls and Smith', drivers, teams).map((x) => x.id)).toEqual(['rb'])
    expect(findMentions('Red Bull Racing upgrade for Verstappen', drivers, teams).map((x) => x.id).sort()).toEqual(['max_verstappen', 'red_bull'])
  })
  it('nie łapie fragmentów słów', () => {
    expect(findMentions('Audience records broken', drivers, teams)).toEqual([])
  })
})

describe('timeAgo', () => {
  const now = new Date('2026-12-06T18:00:00Z').getTime()
  it('po polsku', () => {
    expect(timeAgo('2026-12-06T17:59:40Z', now)).toBe('przed chwilą')
    expect(timeAgo('2026-12-06T17:35:00Z', now)).toBe('25 min temu')
    expect(timeAgo('2026-12-06T15:00:00Z', now)).toBe('3 godz. temu')
  })
})

describe('shown – polska wersja newsa', () => {
  const base = { id: 'a', title: 'Norris signs new deal', url: 'https://x', source: 'bbc', sourceName: 'BBC', date: '2026-12-01T10:00:00Z', excerpt: 'McLaren confirms.', tags: [] }
  it('pokazuje tłumaczenie, gdy jest', () => {
    expect(shown({ ...base, pl: { title: 'Norris podpisuje nowy kontrakt', excerpt: 'McLaren potwierdza.' } })).toEqual({
      title: 'Norris podpisuje nowy kontrakt',
      excerpt: 'McLaren potwierdza.',
      translated: true,
    })
  })
  it('bez tłumaczenia zostaje oryginał', () => {
    expect(shown(base)).toEqual({ title: base.title, excerpt: base.excerpt, translated: false })
  })
})

describe('important', () => {
  const base = { id: 'x', title: 'T', url: 'u', source: 'f1', sourceName: 'F1', date: '2026-12-10T00:00:00Z', excerpt: '', tags: [] }
  it('pokazuje tylko newsy z oceną co najmniej 4 albo bez oceny', () => {
    expect(important({ ...base, pl: { title: 'a', excerpt: '', imp: 5 } })).toBe(true)
    expect(important({ ...base, pl: { title: 'a', excerpt: '', imp: 4 } })).toBe(true)
    expect(important({ ...base, pl: { title: 'a', excerpt: '', imp: 2 } })).toBe(false)
    expect(important({ ...base, pl: { title: 'a', excerpt: '' } })).toBe(true)
    expect(important(base)).toBe(true)
  })
})
