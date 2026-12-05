import { describe, expect, it } from 'vitest'
import { findCircuit, pointAt } from '../src/lib/circuits'

describe('mapy torów', () => {
  it('dopasowuje tor po współrzędnych z API', () => {
    expect(findCircuit('43.7347', '7.42056')?.shape.id).toBe('mc-1929') // Monaco
    expect(findCircuit('52.0786', '-1.01694')?.shape.id).toBe('gb-1948') // Silverstone
    expect(findCircuit('45.6156', '9.28111')?.shape.id).toBe('it-1922') // Monza
  })

  it('mapa tylko dla sezonów z tym samym układem toru', () => {
    expect(findCircuit('52.0786', '-1.01694', 2023)?.shape.id).toBe('gb-1948')
    expect(findCircuit('52.0786', '-1.01694', 2005)).toBeNull() // Silverstone przed układem Arena
    expect(findCircuit('24.4672', '54.6031', 2019)).toBeNull() // Abu Zabi przed przebudową 2021
    expect(findCircuit('24.4672', '54.6031', 2021)?.shape.id).toBe('ae-2009')
    expect(findCircuit('26.0325', '50.5106', 2020, 'Sakhir Grand Prix')).toBeNull()
    expect(findCircuit('26.0325', '50.5106', 2020, 'Bahrain Grand Prix')?.shape.id).toBe('bh-2002')
    expect(findCircuit('36.1147', '-115.173', 1982)).toBeNull() // Caesars Palace, nie Las Vegas Strip
  })

  it('kierunek jazdy: Interlagos i Yas Marina przeciwnie do ruchu wskazówek zegara, Monza zgodnie', () => {
    const area = (id: [number, string, string]) => {
      const g = findCircuit(id[1], id[2], id[0])!
      const p = g.shape.path
      let a = 0
      for (let i = 0; i < p.length - 1; i++) a += p[i][0] * p[i + 1][1] - p[i + 1][0] * p[i][1]
      return a
    }
    expect(area([2023, '-23.7036', '-46.6997'])).toBeLessThan(0)
    expect(area([2023, '24.4672', '54.6031'])).toBeLessThan(0)
    expect(area([2023, '45.6156', '9.28111'])).toBeGreaterThan(0)
  })

  it('zwraca null, gdy toru nie ma w danych lub brak współrzędnych', () => {
    expect(findCircuit('0', '0')).toBeNull()
    expect(findCircuit(undefined, undefined)).toBeNull()
    expect(findCircuit('-23.3', '-60.0')).toBeNull()
  })

  it('pozycja na torze: start = koniec okrążenia, punkty leżą w obrysie', () => {
    const g = findCircuit('43.7347', '7.42056')!
    const [x0, y0] = pointAt(g, 0)
    const [x1, y1] = pointAt(g, 0.9999)
    expect(Math.hypot(x1 - x0, y1 - y0)).toBeLessThan(5)
    for (const f of [0.1, 0.33, 0.5, 0.77]) {
      const [x, y] = pointAt(g, f)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(g.shape.w + 0.5)
      expect(y).toBeLessThanOrEqual(g.shape.h + 0.5)
    }
  })
})
