import type { MRData, Race } from '../src/api/types'
import { dueSessions, isTimeZone, PUSH_KINDS, pushMessage, pushSessions, type PushKind, type PushSession } from '../src/lib/pushSchedule'
import { sendPush, unb64u, type PushSubscriptionJSON, type Vapid } from './webpush'

/** Minimalny interfejs Workers KV (bez zależności od @cloudflare/workers-types). */
export interface KV {
  get(key: string): Promise<string | null>
  put(key: string, value: string, opts?: { expirationTtl?: number; metadata?: unknown }): Promise<void>
  delete(key: string): Promise<void>
  list<M = unknown>(opts: { prefix: string; limit?: number; cursor?: string }): Promise<{
    keys: { name: string; metadata?: M }[]
    list_complete: boolean
    cursor?: string
  }>
}

export interface Env {
  PUSH: KV
  VAPID_PUBLIC_KEY: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
  ASSETS?: { fetch(req: Request | string): Promise<Response> }
  /** opcjonalny limiter Cloudflare (ratelimits w wrangler.jsonc) */
  PUSH_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> }
}

export interface Stored {
  sub: PushSubscriptionJSON
  kinds: PushKind[]
  tz: string
  /** strona, z której przyszła subskrypcja – tam prowadzi kliknięcie */
  site: string
}

/** Strony, z których wolno zapisywać się na powiadomienia (CORS). */
export const SITES: Record<string, string> = {
  'https://samiec214.github.io': 'https://samiec214.github.io/F1-for-free/',
  'https://app.pitwall-f1.workers.dev': 'https://app.pitwall-f1.workers.dev/',
}
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/

/** Usługi push przeglądarek – innych adresów nie przyjmujemy (żeby Worker nie był „proxy” do dowolnych URL-i). */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
]

/** Ile powiadomień maksymalnie na jedno uruchomienie crona (darmowy plan: 50 zapytań wychodzących). */
export const BATCH = 40
const MAX_BODY = 2048

export function siteFor(origin: string | null): string | null {
  if (!origin) return null
  if (SITES[origin]) return SITES[origin]
  if (LOCAL.test(origin)) return `${origin}/`
  return null
}

export function validSubscription(x: unknown): PushSubscriptionJSON | null {
  if (!x || typeof x !== 'object') return null
  const s = x as Record<string, unknown>
  const keys = s.keys as Record<string, unknown> | undefined
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 1024 || !keys) return null
  let url: URL
  try {
    url = new URL(s.endpoint)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.port || url.username || !PUSH_HOSTS.some((h) => h.test(url.hostname))) return null
  const { p256dh, auth } = keys
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return null
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(p256dh) || !/^[A-Za-z0-9_-]+={0,2}$/.test(auth)) return null
  try {
    const pk = unb64u(p256dh.replace(/=+$/, ''))
    if (pk.length !== 65 || pk[0] !== 4 || unb64u(auth.replace(/=+$/, '')).length !== 16) return null
  } catch {
    return null
  }
  return { endpoint: s.endpoint, keys: { p256dh: p256dh.replace(/=+$/, ''), auth: auth.replace(/=+$/, '') } }
}

export function validKinds(x: unknown): PushKind[] | null {
  if (!Array.isArray(x) || !x.length || x.length > PUSH_KINDS.length) return null
  if (!x.every((k) => PUSH_KINDS.includes(k))) return null
  return [...new Set(x as PushKind[])]
}

export async function subKey(endpoint: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)))
  return `s:${[...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

// --- limity zapytań: limiter Cloudflare (jeśli jest) + prosty licznik w pamięci izolatu ---
const hits = new Map<string, { n: number; reset: number }>()
export async function allowed(env: Env, key: string, max = 20, now = Date.now()): Promise<boolean> {
  const h = hits.get(key)
  if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + 60_000 })
  else if (++h.n > max) return false
  if (hits.size > 5000) hits.clear()
  if (env.PUSH_LIMIT) {
    try {
      return (await env.PUSH_LIMIT.limit({ key })).success
    } catch {
      return true
    }
  }
  return true
}

function vapid(env: Env): Vapid | null {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return null
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'https://samiec214.github.io/F1-for-free/' }
}

function json(data: unknown, status: number, origin: string | null): Response {
  const h: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  if (siteFor(origin)) {
    h['Access-Control-Allow-Origin'] = origin!
    h.Vary = 'Origin'
  }
  return new Response(JSON.stringify(data), { status, headers: h })
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return null
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > MAX_BODY) return null
  const text = await req.text()
  if (text.length > MAX_BODY) return null
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

/** /api/push/* – zapis, zmiana, wypisanie i test. */
export async function handleApi(req: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const url = new URL(req.url)
  const origin = req.headers.get('origin')
  const route = url.pathname.replace(/^\/api\/push\/?/, '')

  if (req.method === 'OPTIONS') {
    if (!siteFor(origin)) return new Response(null, { status: 403 })
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin!,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      },
    })
  }
  if (req.method === 'GET' && route === 'key') return json({ publicKey: env.VAPID_PUBLIC_KEY }, 200, origin)
  if (req.method !== 'POST') return json({ error: 'Nieobsługiwane zapytanie' }, 405, origin)

  // zapis tylko ze stron aplikacji (przeglądarka zawsze wysyła Origin przy POST z fetch)
  const site = siteFor(origin)
  if (!site) return json({ error: 'Niedozwolone źródło' }, 403, origin)
  const ip = req.headers.get('cf-connecting-ip') ?? 'local'
  if (!(await allowed(env, `ip:${ip}`))) return json({ error: 'Za dużo zapytań, spróbuj za minutę' }, 429, origin)
  const body = await readBody(req)
  if (!body) return json({ error: 'Złe dane' }, 400, origin)

  if (route === 'subscribe') {
    const sub = validSubscription(body.subscription)
    const kinds = validKinds(body.kinds)
    if (!sub || !kinds) return json({ error: 'Złe dane subskrypcji' }, 400, origin)
    const tz = isTimeZone(body.tz) ? body.tz : 'Europe/Warsaw'
    const rec: Stored = { sub, kinds, tz, site }
    const raw = JSON.stringify(rec)
    // metadane (≤ 1024 B) pozwalają czytać subskrypcje jednym list() zamiast get() dla każdej
    await env.PUSH.put(await subKey(sub.endpoint), raw, raw.length < 1000 ? { metadata: rec } : undefined)
    return json({ ok: true, kinds, tz }, 200, origin)
  }

  if (route === 'unsubscribe') {
    if (typeof body.endpoint !== 'string' || body.endpoint.length > 1024) return json({ error: 'Złe dane' }, 400, origin)
    await env.PUSH.delete(await subKey(body.endpoint))
    return json({ ok: true }, 200, origin)
  }

  if (route === 'test') {
    if (typeof body.endpoint !== 'string' || body.endpoint.length > 1024) return json({ error: 'Złe dane' }, 400, origin)
    const key = await subKey(body.endpoint)
    if (!(await allowed(env, `test:${key}`, 2))) return json({ error: 'Test można wysłać raz na minutę' }, 429, origin)
    const raw = await env.PUSH.get(key)
    if (!raw) return json({ error: 'Nie ma takiej subskrypcji' }, 404, origin)
    const v = vapid(env)
    if (!v) return json({ error: 'Serwer powiadomień nie ma jeszcze klucza VAPID' }, 503, origin)
    const rec = JSON.parse(raw) as Stored
    const msg = { title: 'PitWall: powiadomienia działają', body: 'Tak będzie wyglądać przypomnienie 15 minut przed sesją.', url: rec.site, tag: 'test' }
    const r = await sendPush(rec.sub, JSON.stringify(msg), v, { ttl: 300 }, fetcher)
    if (r.gone) await env.PUSH.delete(key)
    return json({ ok: r.status < 300, status: r.status }, r.status < 300 ? 200 : 502, origin)
  }

  return json({ error: 'Nie ma takiego adresu' }, 404, origin)
}

// --- harmonogram: te same źródła co strona (Jolpica, a gdy nie działa – pliki F1DB opublikowane ze stroną) ---
const JOLPICA = 'https://api.jolpi.ca/ergast/f1'

async function seasonRaces(season: number, env: Env, fetcher: typeof fetch): Promise<Race[]> {
  try {
    const r = await fetcher(`${JOLPICA}/${season}.json?limit=100`)
    if (r.ok) {
      const d = (await r.json()) as { MRData?: MRData }
      const races = d.MRData?.RaceTable?.Races
      if (races?.length) return races
    }
  } catch {
    /* spróbujemy plików statycznych */
  }
  if (!env.ASSETS) return []
  try {
    const r = await env.ASSETS.fetch(`https://assets.local/data/${season}/schedule.json`)
    if (!r.ok) return []
    const d = (await r.json()) as MRData
    return d.RaceTable?.Races ?? []
  } catch {
    return []
  }
}

const SCHED_KEY = 'cache:sessions'

export async function loadSessions(env: Env, now: number, fetcher: typeof fetch = fetch): Promise<PushSession[]> {
  const cached = await env.PUSH.get(SCHED_KEY)
  if (cached) return JSON.parse(cached) as PushSession[]
  const y = new Date(now).getUTCFullYear()
  const races = [...(await seasonRaces(y, env, fetcher)), ...(await seasonRaces(y + 1, env, fetcher))]
  const sessions = pushSessions(races)
  // pusta lista = chwilowa awaria źródeł: pamiętamy krócej
  await env.PUSH.put(SCHED_KEY, JSON.stringify(sessions), { expirationTtl: sessions.length ? 1800 : 300 })
  return sessions
}

/**
 * Jedno uruchomienie crona: wysyła powiadomienia dla sesji startujących za ~15 minut.
 * Bez dubli: znacznik `sent:<sesja>` zapisujemy PRZED wysyłką (z kursorem listy subskrypcji,
 * gdy subskrybentów jest więcej niż BATCH – kolejne uruchomienie kontynuuje od kursora).
 */
export async function runCron(env: Env, now = Date.now(), fetcher: typeof fetch = fetch) {
  const v = vapid(env)
  if (!v) return { sent: 0, sessions: [] as string[] }
  const sessions = await loadSessions(env, now, fetcher)
  // kontynuujemy też rozpoczęte wysyłki (kursor) aż do startu sesji
  const candidates = dueSessions(sessions, now)
  let budget = BATCH
  let sent = 0
  const done: string[] = []
  for (const s of candidates) {
    if (budget <= 0) break
    const mark = `sent:${s.id}`
    const state = await env.PUSH.get(mark)
    if (state === 'done') continue
    let cursor = state && state !== 'start' ? state : undefined
    await env.PUSH.put(mark, cursor ?? 'start', { expirationTtl: 7 * 86400 })
    while (budget > 0) {
      const page = await env.PUSH.list<Stored>({ prefix: 's:', limit: budget, cursor })
      for (const k of page.keys) {
        budget--
        let rec = k.metadata
        if (!rec?.sub) {
          const raw = await env.PUSH.get(k.name)
          rec = raw ? (JSON.parse(raw) as Stored) : undefined
        }
        if (!rec?.sub || !rec.kinds?.includes(s.kind)) continue
        const msg = pushMessage(s, now, rec.tz)
        msg.url = `${rec.site}${msg.url}`
        try {
          const r = await sendPush(rec.sub, JSON.stringify(msg), v, { ttl: Math.max(60, Math.round((s.start - now) / 1000)), topic: s.id }, fetcher)
          if (r.gone) await env.PUSH.delete(k.name)
          else if (r.status < 300) sent++
        } catch {
          /* jedna zła subskrypcja nie zatrzymuje reszty */
        }
      }
      cursor = page.list_complete ? undefined : page.cursor
      if (!cursor) break
    }
    await env.PUSH.put(mark, cursor ?? 'done', { expirationTtl: 7 * 86400 })
    if (!cursor) done.push(s.id)
  }
  return { sent, sessions: done }
}
