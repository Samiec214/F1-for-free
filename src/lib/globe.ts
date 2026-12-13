/**
 * Matematyka globusa w kalendarzu (bez WebGL – testowalna).
 * Układ: x w prawo, y w górę, z do widza. Widok = obrót o długość (yaw) i szerokość (pitch) środka.
 */
export type Vec3 = [number, number, number]

const RAD = Math.PI / 180

export function latLonToVec(lat: number, lon: number, r = 1): Vec3 {
  const la = lat * RAD
  const lo = lon * RAD
  return [r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo)]
}

/** Macierz 3×3 (kolumnami, jak w WebGL) obracająca punkt (pitch, yaw) do środka widoku. */
export function viewMatrix(yaw: number, pitch: number): Float32Array {
  const cy = Math.cos(-yaw * RAD)
  const sy = Math.sin(-yaw * RAD)
  const cp = Math.cos(pitch * RAD)
  const sp = Math.sin(pitch * RAD)
  // Rx(pitch) · Ry(-yaw)
  // Ry: [cy 0 sy; 0 1 0; -sy 0 cy]; Rx: [1 0 0; 0 cp -sp; 0 sp cp]
  const m = [
    [cy, 0, sy],
    [sp * sy, cp, -sp * cy],
    [-cp * sy, sp, cp * cy],
  ]
  return new Float32Array([m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]])
}

export function rotate(m: Float32Array, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ]
}

/** Punkty łuku po kole wielkim, lekko uniesionego nad powierzchnię (trasa sezonu). */
export function arc(a: Vec3, b: Vec3, lift = 0.08, steps?: number): Vec3[] {
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  const omega = Math.acos(dot)
  const n = steps ?? Math.max(2, Math.ceil(omega * 24))
  const out: Vec3[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    let p: Vec3
    if (omega < 1e-6) p = [...a] as Vec3
    else {
      const s = Math.sin(omega)
      const k1 = Math.sin((1 - t) * omega) / s
      const k2 = Math.sin(t * omega) / s
      p = [a[0] * k1 + b[0] * k2, a[1] * k1 + b[1] * k2, a[2] * k1 + b[2] * k2]
    }
    const len = Math.hypot(p[0], p[1], p[2]) || 1
    const r = 1 + lift * Math.min(1, omega) * Math.sin(Math.PI * t)
    out.push([(p[0] / len) * r, (p[1] / len) * r, (p[2] / len) * r])
  }
  return out
}

/** Punkty lądów z maski: spirala Fibonacciego, bit = ląd. */
export function decodeLand(mask: string, n: number): Float32Array {
  const bin = atob(mask)
  const golden = Math.PI * (3 - Math.sqrt(5))
  const pts: number[] = []
  for (let i = 0; i < n; i++) {
    if (!(bin.charCodeAt(i >> 3) & (1 << (i & 7)))) continue
    const y = 1 - (2 * (i + 0.5)) / n
    const r = Math.sqrt(1 - y * y)
    const th = golden * i
    pts.push(r * Math.sin(th), y, r * Math.cos(th))
  }
  return new Float32Array(pts)
}

/** Najkrótsza zmiana kąta (stopnie), żeby obrót do toru szedł krótszą drogą. */
export function shortestDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180
}

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
