/**
 * Źródło danych dla widoku 3D (bez zależności od three.js): linia toru z wysokościami
 * i położenie bolidu w dowolnej chwili. Trzy warianty – prawdziwe pozycje z OpenF1 (z wysokością),
 * mapa toru (płasko) i schematyczny owal.
 */
import { pointAt, type TrackGeometry } from './circuits'
import type { LiveSetup } from './livepos'
import type { ReplayDriver } from './replay'

export type P3 = [number, number, number]

export interface Scene3DSource {
  kind: 'live' | 'map' | 'oval'
  /** linia środkowa toru w układzie mapy (x w prawo, y w dół, h w górę) – zamknięta pętla */
  path: P3[]
  /** położenie bolidu w chwili t (s od startu) albo null, gdy go nie pokazujemy */
  carAt(d: ReplayDriver, t: number): P3 | null
  /** przelicza punkty z OpenF1 (aleja serwisowa) na układ mapy */
  fromRaw?(p: { x: number; y: number; z: number }): P3
}

/** Przewyższenia są małe względem długości toru – lekko je uwypuklamy, żeby były widoczne. */
export const HEIGHT_EXAGGERATION = 1.6

/** Ułamek okrążenia i numer ukończonego okrążenia jednego kierowcy w chwili t. */
export function progressAt(d: ReplayDriver, t: number): { lap: number; frac: number; done: boolean } {
  const last = d.cum.length - 1
  let lo = 0
  let hi = last
  let k = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (d.cum[mid] <= t) {
      k = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  if (k >= last) return { lap: last, frac: 0, done: true }
  return { lap: k, frac: (t - d.cum[k]) / (d.cum[k + 1] - d.cum[k] || 1), done: false }
}

/** Czy bolid wciąż jest na torze (nie odpadł, nie stoi od dawna za metą). */
function visible(d: ReplayDriver, t: number, totalLaps: number) {
  const last = d.cum.length - 1
  const end = d.cum[last]
  if (t < end) return true
  const out = !d.finished && last < totalLaps
  return !out && t < end + 60
}

export function liveSource(setup: LiveSetup, totalLaps: number): Scene3DSource | null {
  const { live, outline } = setup
  const tr = live.track
  if (!tr) return null
  const zMin = Math.min(...tr.z)
  const toMap = (x: number, y: number, z: number): P3 => {
    const [mx, my] = outline.toSvg(x, y)
    return [mx, my, (z - zMin) * outline.scale * HEIGHT_EXAGGERATION]
  }
  return {
    kind: 'live',
    path: tr.x.map((x, i) => toMap(x, tr.y[i], tr.z[i])),
    carAt(d, t) {
      if (!d.number || !visible(d, t, totalLaps)) return null
      const p = live.positionAt3(d.number, live.startMs + t * 1000)
      return p ? toMap(p[0], p[1], p[2]) : null
    },
    fromRaw: (p) => toMap(p.x, p.y, p.z),
  }
}

export function mapSource(track: TrackGeometry, totalLaps: number): Scene3DSource {
  return {
    kind: 'map',
    path: track.shape.path.map(([x, y]) => [x, y, 0]),
    carAt(d, t) {
      if (!visible(d, t, totalLaps)) return null
      const { frac, done } = progressAt(d, t)
      const [x, y] = pointAt(track, done ? 0 : frac)
      return [x, y, 0]
    },
  }
}

export function ovalSource(totalLaps: number): Scene3DSource {
  const N = 160
  const at = (f: number): P3 => {
    const a = f * Math.PI * 2 - Math.PI / 2
    return [500 + Math.cos(a) * 420, 500 + Math.sin(a) * 260, 0]
  }
  return {
    kind: 'oval',
    path: Array.from({ length: N }, (_, i) => at(i / N)),
    carAt(d, t) {
      if (!visible(d, t, totalLaps)) return null
      const { frac, done } = progressAt(d, t)
      return at(done ? 0 : frac)
    },
  }
}
