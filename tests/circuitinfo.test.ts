import { describe, expect, it } from 'vitest'
import { circuitInfo } from '../src/data/circuits'

// Tory kalendarza 2027: identyfikatory z F1DB (przyszły sezon) i z Jolpica (gdy sezon stanie się bieżący).
const F1DB = 'bahrain jeddah melbourne suzuka shanghai miami montreal monaco portimao silverstone spielberg spa-francorchamps hungaroring monza madring baku istanbul marina-bay austin mexico-city interlagos las-vegas lusail yas-marina'
const JOLPICA = 'bahrain jeddah albert_park suzuka shanghai miami villeneuve monaco portimao silverstone red_bull_ring spa hungaroring monza madring baku istanbul marina_bay americas rodriguez interlagos vegas losail yas_marina'

describe('nagłówek strony głównej: zdjęcie i opis dla każdej rundy 2027', () => {
  it.each([...F1DB.split(' '), ...JOLPICA.split(' ')])('%s', (id) => {
    const info = circuitInfo(id)
    expect(info?.photo).toMatch(/\.jpe?g$/i)
    expect(info?.about.length).toBeGreaterThan(60)
  })
})
