/** Logika testu świateł startowych: wyniki, falstarty, statystyki w localStorage. */

export const BEST_KEY = 'pitwall-best-reaction' // stary klucz – zostaje, żeby rekord się nie zgubił
export const STATS_KEY = 'pitwall-reaction-stats'

export interface ReactionStats {
  best: number | null
  recent: number[] // ostatnie wyniki w ms, najnowszy na końcu (max 5)
  attempts: number // udane próby (z czasem)
  jumps: number // falstarty
}

export const emptyStats = (): ReactionStats => ({ best: null, recent: [], attempts: 0, jumps: 0 })

/** Gdy kliknięto przed zgaśnięciem świateł – falstart. */
export function isJumpStart(pressAt: number, lightsOutAt: number | null): boolean {
  return lightsOutAt === null || pressAt < lightsOutAt
}

/** Losowy czas od zapalenia piątego światła do zgaśnięcia: 0,2–3 s. */
export const randomHold = (rnd: () => number = Math.random) => Math.round(200 + rnd() * 2800)

export function average(xs: number[]): number | null {
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null
}

export function recordTime(s: ReactionStats, ms: number): ReactionStats {
  return {
    best: s.best === null || ms < s.best ? ms : s.best,
    recent: [...s.recent, ms].slice(-5),
    attempts: s.attempts + 1,
    jumps: s.jumps,
  }
}

export const recordJump = (s: ReactionStats): ReactionStats => ({ ...s, jumps: s.jumps + 1 })

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

export function loadStats(store: Pick<Storage, 'getItem'> | undefined = safeStorage()): ReactionStats {
  const s = emptyStats()
  if (!store) return s
  try {
    const raw = JSON.parse(store.getItem(STATS_KEY) || 'null')
    if (raw && typeof raw === 'object') {
      s.best = num(raw.best)
      s.recent = Array.isArray(raw.recent) ? raw.recent.filter((x: unknown) => num(x) !== null).slice(-5) : []
      s.attempts = Math.max(0, Math.floor(Number(raw.attempts) || 0))
      s.jumps = Math.max(0, Math.floor(Number(raw.jumps) || 0))
    }
  } catch {
    /* uszkodzone dane – zaczynamy od zera */
  }
  const legacy = num(Number(store.getItem(BEST_KEY)))
  if (legacy !== null && (s.best === null || legacy < s.best)) s.best = legacy
  return s
}

export function saveStats(s: ReactionStats, store: Pick<Storage, 'setItem' | 'removeItem'> | undefined = safeStorage()) {
  if (!store) return
  try {
    store.setItem(STATS_KEY, JSON.stringify(s))
    if (s.best === null) store.removeItem(BEST_KEY)
    else store.setItem(BEST_KEY, String(s.best))
  } catch {
    /* brak miejsca / tryb prywatny */
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined
  } catch {
    return undefined
  }
}

/** Przybliżone, szacunkowe czasy reakcji na starcie – typowy zakres w F1, nie pomiary konkretnych osób. */
export const DRIVER_BENCHMARKS: { label: string; ms: number }[] = [
  { label: 'Najlepsze starty w F1', ms: 170 },
  { label: 'Typowy kierowca F1', ms: 220 },
  { label: 'Słabszy start w F1', ms: 280 },
  { label: 'Przeciętny człowiek', ms: 300 },
]

/** Słowna ocena wyniku na tle kierowców (przybliżonej skali). */
export function verdict(ms: number): string {
  if (ms < 100) return 'Podejrzanie szybko – to raczej zgadywanie niż refleks!'
  if (ms <= 180) return 'Poziom najlepszych startów w F1!'
  if (ms <= 240) return 'Jak typowy kierowca F1.'
  if (ms <= 300) return 'Blisko stawki F1 – jeszcze trochę!'
  if (ms <= 400) return 'Jak przeciętny człowiek. Stawka F1 już odjechała.'
  return 'Zaspany start – spróbuj jeszcze raz.'
}

/** Pozycja (0–100%) na skali 100–500 ms. */
export const scalePos = (ms: number) => Math.max(0, Math.min(100, ((ms - 100) / 400) * 100))

export const fmt = (ms: number) => `${(ms / 1000).toFixed(3)} s`
