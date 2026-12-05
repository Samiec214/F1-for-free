import { describe, expect, it } from 'vitest'
import { countN, nationalityPl, raceNamePl, raceShortPl } from '../src/lib/pl'
import { statusPl } from '../src/lib/format'

describe('polskie nazwy', () => {
  it('odmienia liczebniki', () => {
    expect(countN(1, 'runda', 'rundy', 'rund')).toBe('1 runda')
    expect(countN(23, 'runda', 'rundy', 'rund')).toBe('23 rundy')
    expect(countN(24, 'runda', 'rundy', 'rund')).toBe('24 rundy')
    expect(countN(12, 'runda', 'rundy', 'rund')).toBe('12 rund')
    expect(countN(84, 'rok', 'lata', 'lat')).toBe('84 lata')
    expect(countN(41, 'rok', 'lata', 'lat')).toBe('41 lat')
  })
  it('tłumaczy nazwy Grand Prix', () => {
    expect(raceNamePl('Australian Grand Prix')).toBe('Grand Prix Australii')
    expect(raceShortPl('United States Grand Prix')).toBe('USA')
    expect(raceNamePl('Mexico City Grand Prix')).toBe('Grand Prix Meksyku')
    expect(raceNamePl('Nieznane Grand Prix')).toBe('Nieznane Grand Prix')
  })
  it('tłumaczy narodowości i statusy', () => {
    expect(nationalityPl('British')).toBe('Wielka Brytania')
    expect(nationalityPl(undefined)).toBe('')
    expect(statusPl('Not classified')).toBe('Niesklasyfikowany')
    expect(statusPl('Car raced by Hobbs')).toBe('Auto prowadził Hobbs')
  })
})
