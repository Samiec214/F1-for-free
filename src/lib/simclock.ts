/**
 * Zegar symulacji: czas wyścigu przesuwamy w requestAnimationFrame o rzeczywisty upływ
 * czasu (performance.now) razy prędkość – ciągle, bez kwantowania. React dostaje tylko
 * rzadkie migawki (wieża, komentarz, zegar), a ruch bolidów czyta czas prosto z refa.
 */

/** Najdłuższy krok, jaki uznajemy (np. po powrocie do karty) – bez skoku o pół wyścigu. */
export const MAX_STEP_MS = 250
/** Jak często odświeżamy części strony w React (wieża czasowa, komentarz, zegar). */
export const UI_INTERVAL_MS = 100

export function advanceClock(t: number, dtMs: number, speed: number, end: number): { t: number; ended: boolean } {
  const dt = Math.max(0, Math.min(MAX_STEP_MS, dtMs)) / 1000
  const next = t + dt * speed
  return next >= end ? { t: end, ended: true } : { t: next, ended: false }
}

/** Interpolacja Hermite'a (Catmull-Rom dla nierównych odstępów czasu) – ruch bez skoków prędkości co próbkę. */
export function hermite(p0: number, p1: number, p2: number, p3: number, t0: number, t1: number, t2: number, t3: number, t: number) {
  const h = t2 - t1
  if (h <= 0) return p1
  const m1 = ((p2 - p0) / (t2 - t0 || 1)) * h
  const m2 = ((p3 - p1) / (t3 - t1 || 1)) * h
  const u = Math.max(0, Math.min(1, (t - t1) / h))
  const u2 = u * u
  const u3 = u2 * u
  const v = (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2
  // bez cofania się i wyprzedzania próbki (gwałtowne hamowanie, postój)
  return Math.max(Math.min(p1, p2), Math.min(Math.max(p1, p2), v))
}

/**
 * Dynamiczna rozdzielczość dla słabych GPU: gdy przez dwa kolejne okna (po ~1 s) średnia klatka
 * trwa dłużej niż SLOW_FRAME_S, obniżamy pixelRatio o 0,25 (nie niżej niż 1). Pierwsze ~2 s
 * (wczytywanie sceny) pomijamy, a w górę nie wracamy – bez migotania jakości.
 */
export const SLOW_FRAME_S = 1 / 45
export function adaptPixelRatio(windowFrames = 60, warmupFrames = 120) {
  let n = 0
  let sum = 0
  let seen = 0
  let slow = 0
  return {
    push(dt: number, ratio: number): number {
      if (++seen <= warmupFrames) return ratio
      sum += dt
      if (++n < windowFrames) return ratio
      const avg = sum / n
      n = 0
      sum = 0
      slow = avg > SLOW_FRAME_S ? slow + 1 : 0
      if (slow >= 2 && ratio > 1) {
        slow = 0
        return Math.max(1, ratio - 0.25)
      }
      return ratio
    },
  }
}
