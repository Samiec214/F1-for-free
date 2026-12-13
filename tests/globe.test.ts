import { describe, expect, it } from 'vitest'
import { arc, decodeLand, latLonToVec, rotate, shortestDelta, viewMatrix } from '../src/lib/globe'
import { LAND_MASK, LAND_N } from '../src/lib/globeLand'

describe('globus', () => {
  it('punkt (pitch, yaw) trafia na środek widoku', () => {
    for (const [lat, lon] of [[0, 0], [45.6, 9.28], [-37.8, 144.97], [25.5, -80.2]]) {
      const p = rotate(viewMatrix(lon, lat), latLonToVec(lat, lon))
      expect(p[0]).toBeCloseTo(0, 5)
      expect(p[1]).toBeCloseTo(0, 5)
      expect(p[2]).toBeCloseTo(1, 5)
    }
  })
  it('północ jest u góry, wschód po prawej', () => {
    const m = viewMatrix(0, 0)
    expect(rotate(m, latLonToVec(10, 0))[1]).toBeGreaterThan(0)
    expect(rotate(m, latLonToVec(0, 10))[0]).toBeGreaterThan(0)
  })
  it('łuk zaczyna się i kończy w torach i jest nad powierzchnią', () => {
    const a = latLonToVec(51.5, 0)
    const b = latLonToVec(40.7, -74)
    const pts = arc(a, b)
    expect(pts[0][0]).toBeCloseTo(a[0], 5)
    expect(pts.at(-1)![2]).toBeCloseTo(b[2], 5)
    expect(Math.max(...pts.map((p) => Math.hypot(...p)))).toBeGreaterThan(1.01)
  })
  it('maska lądów: mniej więcej 29% powierzchni', () => {
    const pts = decodeLand(LAND_MASK, LAND_N)
    const share = pts.length / 3 / LAND_N
    expect(share).toBeGreaterThan(0.25)
    expect(share).toBeLessThan(0.33)
  })
  it('obrót do toru idzie krótszą drogą', () => {
    expect(shortestDelta(170, -170)).toBe(20)
    expect(shortestDelta(-170, 170)).toBe(-20)
  })
})
