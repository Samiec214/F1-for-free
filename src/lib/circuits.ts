import data from '../data/circuits.json'

/**
 * Kształty torów z projektu bacinger/f1-circuits (licencja MIT,
 * https://github.com/bacinger/f1-circuits), przeliczone na współrzędne SVG 0–1000.
 */
export interface CircuitShape {
  id: string
  name: string
  lat: number
  lon: number
  w: number
  h: number
  /** pierwszy i ostatni sezon F1 z tym samym układem toru (null = brak ograniczenia / brak pewności) */
  from: number | null
  to: number | null
  path: [number, number][]
}

export interface TrackGeometry {
  shape: CircuitShape
  /** skumulowana długość ścieżki dla każdego punktu */
  cum: number[]
  length: number
  d: string
}

const shapes = data as CircuitShape[]

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180
  const x = (lon2 - lon1) * r * Math.cos(((lat1 + lat2) / 2) * r)
  const y = (lat2 - lat1) * r
  return Math.sqrt(x * x + y * y) * 6371
}

/**
 * Dopasowuje tor po współrzędnych z API (najbliższy w promieniu 15 km).
 * Mapę zwracamy tylko, gdy w danym sezonie tor miał ten sam układ co mapa –
 * w innych latach lepiej pokazać schemat niż nieprawdziwy kształt.
 */
export function findCircuit(
  lat?: string | number,
  lon?: string | number,
  season?: string | number,
  raceName?: string,
): TrackGeometry | null {
  // Sakhir GP 2020 jechano na zewnętrznej pętli Bahrajnu – innym układzie niż mapa.
  if (raceName === 'Sakhir Grand Prix') return null
  const la = Number(lat)
  const lo = Number(lon)
  if (!Number.isFinite(la) || !Number.isFinite(lo) || (la === 0 && lo === 0)) return null
  let best: CircuitShape | null = null
  let bestD = 15
  for (const s of shapes) {
    const dist = distanceKm(la, lo, s.lat, s.lon)
    if (dist < bestD) {
      bestD = dist
      best = s
    }
  }
  if (!best) return null
  if (season != null) {
    const y = Number(season)
    if (best.from == null || y < best.from || (best.to != null && y > best.to)) return null
  }
  return geometry(best)
}

export function geometry(shape: CircuitShape): TrackGeometry {
  const cum = [0]
  for (let i = 1; i < shape.path.length; i++) {
    const [x1, y1] = shape.path[i - 1]
    const [x2, y2] = shape.path[i]
    cum.push(cum[i - 1] + Math.hypot(x2 - x1, y2 - y1))
  }
  const d = shape.path.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ') + ' Z'
  return { shape, cum, length: cum[cum.length - 1], d }
}

/** Punkt na torze dla ułamka okrążenia 0–1 (proporcjonalnie do długości). */
export function pointAt(g: TrackGeometry, frac: number): [number, number] {
  const target = (((frac % 1) + 1) % 1) * g.length
  let lo = 0
  let hi = g.cum.length - 1
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1
    if (g.cum[mid] <= target) lo = mid
    else hi = mid
  }
  const seg = g.cum[hi] - g.cum[lo] || 1
  const t = (target - g.cum[lo]) / seg
  const [x1, y1] = g.shape.path[lo]
  const [x2, y2] = g.shape.path[hi]
  return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]
}
