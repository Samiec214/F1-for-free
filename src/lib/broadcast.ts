/**
 * Logika symulacji 3D niezależna od WebGL: reżyser kamery „Transmisja”, wygładzanie ruchu kamery,
 * link do skrótu na YouTube i wybór formatu nagrania. Wszystko tu jest czyste i testowalne.
 */
import type { CarState, ReplayEvent, ReplayModel } from './replay'

/* ---------- reżyser „Transmisji” ---------- */

export type ShotKind = 'pass' | 'pit' | 'battle' | 'leader'

/** Wyżej = ważniejsze ujęcie. */
export const SHOT_PRIORITY: Record<ShotKind, number> = { leader: 0, battle: 1, pit: 2, pass: 3 }

export interface Shot {
  kind: ShotKind
  /** kierowca w centrum ujęcia */
  driverId: string
  /** chwila przełączenia (czas zegara ściennego, s) */
  since: number
}

export interface DirectorState {
  shot: Shot | null
  /** świeże zdarzenia (wyprzedzenia, zmiany lidera) czekające na pokazanie, z chwilą zgłoszenia */
  recent: { driverId: string; at: number }[]
  /** kiedy ostatnio pokazaliśmy zjazd danego kierowcy – nie powtarzamy co chwilę */
  pitShown: Record<string, number>
}

export interface DirectorCar {
  id: string
  pos: number
  inPit: boolean
  out: boolean
  /** odstęp do bolidu przed nim w sekundach (Infinity dla lidera) */
  gapAhead: number
}

/** Najkrótszy czas ujęcia – krótsze cięcia męczą oko. */
export const MIN_SHOT_S = 5
/** Po tym czasie zmieniamy ujęcie nawet, gdy wciąż jest aktualne. */
export const MAX_SHOT_S = 14
/** Jak długo świeże wyprzedzenie czeka na pokazanie. */
const PASS_TTL_S = 8
/** Walka = odstęp poniżej 1 s (z małym zapasem, żeby ujęcie nie migało na granicy). */
export const BATTLE_GAP = 1
const BATTLE_KEEP = 1.3

export const initialDirector = (): DirectorState => ({ shot: null, recent: [], pitShown: {} })

/**
 * Jeden krok reżysera: dostaje bieżący stan bolidów, nowe zdarzenia od poprzedniego kroku
 * i zegar ścienny `now` (s). Zwraca nowy stan – z ujęciem, które trzeba pokazać.
 */
export function directShot(
  prev: DirectorState,
  cars: DirectorCar[],
  newEvents: { kind: ReplayEvent['kind']; driverId?: string }[],
  now: number,
): DirectorState {
  const byId = new Map(cars.map((c) => [c.id, c]))
  const running = cars.filter((c) => !c.out)
  const recent = [
    ...prev.recent.filter((r) => now - r.at < PASS_TTL_S),
    ...newEvents
      .filter((e) => (e.kind === 'pass' || e.kind === 'lead') && e.driverId && byId.has(e.driverId))
      .map((e) => ({ driverId: e.driverId!, at: now })),
  ]
  const pitShown = { ...prev.pitShown }

  const valid = (s: Shot): boolean => {
    const c = byId.get(s.driverId)
    if (!c || c.out) return false
    switch (s.kind) {
      case 'leader':
        return c.pos === 1
      case 'pit':
        return c.inPit
      case 'battle':
        return c.gapAhead < BATTLE_KEEP
      case 'pass':
        return now - s.since < PASS_TTL_S
    }
  }

  // kandydaci od najważniejszego
  const candidates: Shot[] = []
  const pass = [...recent].sort((a, b) => (byId.get(a.driverId)?.pos ?? 99) - (byId.get(b.driverId)?.pos ?? 99))[0]
  if (pass) candidates.push({ kind: 'pass', driverId: pass.driverId, since: now })
  const pit = running
    .filter((c) => c.inPit && now - (pitShown[c.id] ?? -Infinity) > 30)
    .sort((a, b) => a.pos - b.pos)[0]
  if (pit) candidates.push({ kind: 'pit', driverId: pit.id, since: now })
  const battles = running.filter((c) => c.pos > 1 && c.gapAhead < BATTLE_GAP).sort((a, b) => a.pos - b.pos)
  for (const b of battles) candidates.push({ kind: 'battle', driverId: b.id, since: now })
  const leader = running.find((c) => c.pos === 1) ?? running[0]
  if (leader) candidates.push({ kind: 'leader', driverId: leader.id, since: now })

  const cur = prev.shot
  const take = (s: Shot | undefined): DirectorState => {
    if (!s) return { shot: cur && valid(cur) ? cur : null, recent, pitShown }
    if (s.kind === 'pit') pitShown[s.driverId] = now
    const rest = s.kind === 'pass' ? recent.filter((r) => r.driverId !== s.driverId) : recent
    return { shot: s, recent: rest, pitShown }
  }
  const keep = (): DirectorState => ({ shot: cur, recent, pitShown })

  if (!cur || !valid(cur)) {
    // bieżące ujęcie straciło sens – ale bez szarpania: czekamy do minimum, chyba że bolid zniknął
    if (cur && byId.get(cur.driverId) && !byId.get(cur.driverId)!.out && now - cur.since < MIN_SHOT_S) return keep()
    return take(candidates[0])
  }
  const age = now - cur.since
  if (age < MIN_SHOT_S) return keep()
  const best = candidates.find((c) => !(c.kind === cur.kind && c.driverId === cur.driverId))
  if (best && SHOT_PRIORITY[best.kind] > SHOT_PRIORITY[cur.kind]) return take(best)
  if (age < MAX_SHOT_S) return keep()
  // ujęcie trwa długo – przechodzimy do innego (najlepiej innego kierowcy)
  const other = candidates.find((c) => c.driverId !== cur.driverId) ?? best
  return other ? take(other) : { shot: { ...cur, since: now }, recent, pitShown }
}

/** Dane wejściowe reżysera z modelu symulacji (odstępy w sekundach liczone z postępu na okrążeniu). */
export function directorCars(model: ReplayModel, cars: CarState[]): DirectorCar[] {
  const median = medianLap(model)
  return cars.map((c, i) => {
    const ahead = i > 0 ? cars[i - 1] : null
    const lapT = c.lastLap ?? median
    const gapAhead = !ahead || c.out || ahead.out || c.done ? Infinity : Math.max(0, (ahead.progress - c.progress) * lapT)
    return { id: c.d.id, pos: i + 1, inPit: c.inPit, out: c.out, gapAhead }
  })
}

const medianCache = new WeakMap<ReplayModel, number>()
function medianLap(model: ReplayModel) {
  let m = medianCache.get(model)
  if (m == null) {
    const all = model.drivers.flatMap((d) => d.lapTimes.filter((x): x is number => x != null)).sort((a, b) => a - b)
    m = all[Math.floor(all.length / 2)] ?? 90
    medianCache.set(model, m)
  }
  return m
}

/** Zdarzenia z przedziału (from, to] czasu wyścigu – z kierowcą rozpoznanym po kodzie w tekście. */
export function eventsBetween(model: ReplayModel, from: number, to: number) {
  if (to <= from || to - from > 600) return [] // przewijanie – nie robimy z tego „akcji”
  const byCode = new Map(model.drivers.map((d) => [d.code, d.id]))
  return model.events
    .filter((e) => e.t > from && e.t <= to)
    .map((e) => ({ ...e, driverId: byCode.get(e.text.match(/^(\S+)/)?.[1] ?? '') }))
}

/* ---------- wygładzanie ruchu ---------- */

/**
 * Wygładzanie wykładnicze niezależne od liczby klatek: po czasie 1/lambda pokonujemy ~63% drogi.
 * Ta sama płynność przy 30 i 144 fps.
 */
export function damp(current: number, target: number, lambda: number, dt: number) {
  if (!Number.isFinite(dt) || dt <= 0) return current
  return target + (current - target) * Math.exp(-lambda * dt)
}

export function dampVec(current: number[], target: number[], lambda: number, dt: number) {
  return current.map((c, i) => damp(c, target[i], lambda, dt))
}

/** Liniowa interpolacja między dwiema próbkami czasowymi (z obcięciem do odcinka). */
export function lerpSample(t0: number, a: number[], t1: number, b: number[], t: number) {
  const k = t1 === t0 ? 0 : Math.max(0, Math.min(1, (t - t0) / (t1 - t0)))
  return a.map((v, i) => v + (b[i] - v) * k)
}

/* ---------- YouTube ---------- */

/** Wyszukiwanie skrótu wyścigu na oficjalnym kanale F1 (link, bez osadzania). */
export function youtubeHighlightsUrl(season: string | number, raceName: string) {
  const q = `${season} ${raceName} highlights`.replace(/\s+/g, ' ').trim()
  return `https://www.youtube.com/@Formula1/search?query=${encodeURIComponent(q)}`
}

/* ---------- nagrywanie ---------- */

export type ClipAspect = '16:9' | '9:16'

/** Rozmiar klatki nagrania: 720p wystarcza pod rolki i nie obciąża słabszych laptopów. */
export function clipSize(aspect: ClipAspect): { w: number; h: number } {
  return aspect === '16:9' ? { w: 1280, h: 720 } : { w: 720, h: 1280 }
}

export const CLIP_LENGTHS = [10, 20, 30, 60] as const

const MIME_CANDIDATES: { mime: string; ext: 'mp4' | 'webm' }[] = [
  { mime: 'video/mp4;codecs=avc1.42E01F', ext: 'mp4' },
  { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
]

/** MP4, gdy przeglądarka umie je nagrać, inaczej WebM. null = nagrywanie niedostępne. */
export function pickRecorderFormat(isTypeSupported: ((mime: string) => boolean) | undefined) {
  if (!isTypeSupported) return null
  return MIME_CANDIDATES.find((c) => {
    try {
      return isTypeSupported(c.mime)
    } catch {
      return false
    }
  }) ?? null
}

/** Nazwa pliku klipu, np. „PitWall-2024-monaco-grand-prix-okr12-16x9.mp4”. */
export function clipFileName(season: string, raceName: string, lap: number, aspect: ClipAspect, ext: string) {
  const slug = raceName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `PitWall-${season}-${slug}-okr${lap}-${aspect.replace(':', 'x')}.${ext}`
}

/* ---------- czy próbować 3D ---------- */

export function canRun3D(env: {
  webgl: boolean
  cores?: number
  memoryGb?: number
  saveData?: boolean
}) {
  if (!env.webgl) return false
  if (env.saveData) return false
  if (env.cores != null && env.cores <= 2) return false
  if (env.memoryGb != null && env.memoryGb <= 2) return false
  return true
}

/* ---------- podpisy bolidów bez nakładania ---------- */

export interface LabelIn {
  id: string
  /** punkt zaczepienia podpisu na ekranie (px, y w dół) */
  x: number
  y: number
  /** mniejsza = ważniejszy (np. bolid w ujęciu, potem pozycja w wyścigu) */
  rank: number
}
export interface LabelOut {
  id: string
  /** o ile wysokości podpisu przesunąć go w górę (0 = nad bolidem) */
  lift: number
  /** pełny podpis, krótki znacznik albo nic (poza ekranem) */
  mode: 'full' | 'short'
}

/**
 * Rozkłada podpisy w przestrzeni ekranu: ważniejsze najpierw, kolejne przesuwamy w górę
 * (o całe wysokości podpisu), aż przestaną nachodzić. Gdy po `maxLift` przesunięciach dalej
 * jest tłok – zamiast pełnego podpisu sam znacznik. Złożoność O(n²) dla ~20 bolidów – pomijalna.
 */
export function layoutLabels(items: LabelIn[], w: number, h: number, maxLift = 3, gap = 2): LabelOut[] {
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = []
  const hits = (b: { x0: number; x1: number; y0: number; y1: number }) =>
    placed.some((p) => b.x0 < p.x1 + gap && b.x1 + gap > p.x0 && b.y0 < p.y1 + gap && b.y1 + gap > p.y0)
  const out: LabelOut[] = []
  for (const it of [...items].sort((a, b) => a.rank - b.rank)) {
    let done = false
    for (let lift = 0; lift <= maxLift; lift++) {
      const y1 = it.y - lift * (h + gap)
      const box = { x0: it.x - w / 2, x1: it.x + w / 2, y0: y1 - h, y1 }
      if (!hits(box)) {
        placed.push(box)
        out.push({ id: it.id, lift, mode: 'full' })
        done = true
        break
      }
    }
    if (!done) out.push({ id: it.id, lift: 0, mode: 'short' })
  }
  return out
}
