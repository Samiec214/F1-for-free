import { resolveLocal } from './local'
import type { MRData } from './types'

/**
 * Publiczne, darmowe API z wynikami F1 (Jolpica – następca Ergast).
 * https://github.com/jolpica/jolpica-f1
 * Limity: ~4 zapytania/s, ~500 zapytań/godz. – dlatego kolejkujemy i cache'ujemy.
 */
export const API_BASE = 'https://api.jolpi.ca/ergast/f1'

const MIN_GAP_MS = 280
// Jolpica: ~4 zapytania/s i ~500/h. Po wyczerpaniu limitu czekamy coraz dłużej
// (2,5 + 5 + … + 15 s ≈ 52 s łącznie), zanim pokażemy błąd.
const MAX_RETRIES = 6
const RETRY_STEP_MS = 2500
// v2: od przejścia na F1DB identyfikatory kierowców/zespołów są inne – stary cache usuwamy.
const CACHE_PREFIX = 'f1cache:v2:'
try {
  Object.keys(localStorage)
    .filter((k) => k.startsWith('f1cache:v1:'))
    .forEach((k) => localStorage.removeItem(k))
} catch {
  /* brak localStorage */
}
const memory = new Map<string, Promise<MRData>>()

let lastRequestAt = 0
let chain: Promise<unknown> = Promise.resolve()

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

/** Prosta kolejka – zapytania idą jedno po drugim z odstępem MIN_GAP_MS. */
function schedule<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = lastRequestAt + MIN_GAP_MS - Date.now()
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
    return task()
  })
  chain = run.catch(() => undefined)
  return run
}

function currentYear() {
  return new Date().getFullYear()
}

/** Jak długo trzymać odpowiedź w cache (ms). Stare sezony się nie zmieniają. */
function ttlFor(path: string): number {
  const m = path.match(/^\/(\d{4})/)
  if (m && Number(m[1]) < currentYear() - 1) return 1000 * 60 * 60 * 24 * 30
  if (path.startsWith('/drivers/') || path.startsWith('/seasons')) return 1000 * 60 * 60 * 12
  // bieżący sezon: krótko, żeby świeże wyniki z Jolpica pojawiały się szybko
  return 1000 * 60 * 5
}

function readCache(key: string): MRData | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return null
    const { at, ttl, data } = JSON.parse(raw)
    if (Date.now() - at > ttl) return null
    return data as MRData
  } catch {
    return null
  }
}

function writeCache(key: string, data: MRData, ttl: number) {
  const payload = JSON.stringify({ at: Date.now(), ttl, data })
  try {
    localStorage.setItem(CACHE_PREFIX + key, payload)
  } catch {
    // Pełny localStorage – czyścimy nasz cache i próbujemy raz jeszcze.
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith(CACHE_PREFIX))
        .forEach((k) => localStorage.removeItem(k))
      localStorage.setItem(CACHE_PREFIX + key, payload)
    } catch {
      /* trudno – działamy bez cache */
    }
  }
}

async function doFetch(url: string, attempt = 0): Promise<MRData> {
  let res: Response
  try {
    res = await schedule(() => fetch(url))
  } catch (e) {
    // Przy przekroczeniu limitu serwer odpowiada 429 bez nagłówków CORS,
    // więc przeglądarka zgłasza zwykły błąd sieci – ponawiamy z rosnącą przerwą.
    if (attempt < MAX_RETRIES) {
      await sleep(RETRY_STEP_MS * (attempt + 1))
      return doFetch(url, attempt + 1)
    }
    throw new Error('Brak połączenia z serwerem wyników albo przekroczony limit zapytań', { cause: e })
  }
  if (res.status === 429 && attempt < MAX_RETRIES) {
    await sleep(RETRY_STEP_MS * (attempt + 1))
    return doFetch(url, attempt + 1)
  }
  if (!res.ok) throw new Error(`Błąd API (${res.status})`)
  const json = await res.json()
  return json.MRData as MRData
}

/** Pobiera ścieżkę, np. "/2024/5/results" (bez .json). */
export function api(path: string, params: Record<string, string | number> = {}): Promise<MRData> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
  const key = path + (qs ? `?${qs}` : '')
  const hit = memory.get(key)
  if (hit) return hit
  const cached = readCache(key)
  if (cached) {
    const p = Promise.resolve(cached)
    memory.set(key, p)
    return p
  }
  // Najpierw statyczne pliki z F1DB (bez limitów), dopiero gdy ich brak – Jolpica.
  // Pliki lokalne nie mają stron, więc parametry limit/offset ich nie dotyczą.
  const offset = Number(params.offset ?? 0)
  const p = (offset === 0 ? resolveLocal(path) : Promise.resolve(null)).then(
    (local) =>
      local ??
      doFetch(`${API_BASE}${path}.json${qs ? `?${qs}` : ''}`).then((data) => {
        writeCache(key, data, ttlFor(path))
        return data
      }),
  )
  memory.set(key, p)
  p.catch(() => memory.delete(key))
  return p
}

/** Pobiera wszystkie strony wyników (API zwraca max 100 rekordów na raz). */
export async function apiAll(
  path: string,
  onProgress?: (done: number, total: number) => void,
): Promise<MRData[]> {
  const limit = 100
  const first = await api(path, { limit, offset: 0 })
  // Odpowiedź z plików statycznych ma wszystko na raz (total = 0).
  const total = Number(first.total)
  if (!total) return [first]
  const pages = [first]
  onProgress?.(Math.min(limit, total), total)
  for (let offset = limit; offset < total; offset += limit) {
    pages.push(await api(path, { limit, offset }))
    onProgress?.(Math.min(offset + limit, total), total)
  }
  return pages
}
