import { describe, expect, it } from 'vitest'
import { findCircuit, pointAt } from '../src/lib/circuits'

describe('mapy torów', () => {
  it('dopasowuje tor po współrzędnych z API', () => {
    expect(findCircuit('43.7347', '7.42056')?.shape.id).toBe('mc-1929') // Monaco
    expect(findCircuit('52.0786', '-1.01694')?.shape.id).toBe('gb-1948') // Silverstone
    expect(findCircuit('45.6156', '9.28111')?.shape.id).toBe('it-1922') // Monza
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
