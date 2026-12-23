import type { MRData, Race } from '../src/api/types'
import {
  cancelMessage,
  changeMessage,
  dueSessions,
  isLead,
  isTimeZone,
  LEAD_MIN,
  LEADS,
  PUSH_KINDS,
  pushMessage,
  pushSessions,
  type Lead,
  type PushKind,
  type PushMessage,
  type PushSession,
} from '../src/lib/pushSchedule'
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
  /** wyprzedzenie przypomnienia w minutach; brak (starsze subskrypcje) = 15 */
  lead?: Lead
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

/**
 * Ile powiadomień maksymalnie na jedno uruchomienie crona. Darmowy plan Cloudflare: 10 ms CPU
 * i 50 subrequestów (fetch + KV) na wywołanie. Jedno powiadomienie to ok. 0,35 ms CPU w Node
 * (szyfrowanie ECDH + AES-GCM; podpis VAPID jest w pamięci), na serwerach Cloudflare przyjmujemy
 * z zapasem ~0,7 ms → 10 sztuk ≈ 7 ms. Subrequesty: ≤ 10 wysyłek + ≤ 10 usunięć wygasłych
 * + odczyt/zapis stanu, lista subskrypcji i plik harmonogramu ≈ 25 < 50.
 */
export const BATCH = 10
/** Twardy limit subrequestów, który sami sobie liczymy (Cloudflare: 50). */
const SUBREQ = 45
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
    const lead: Lead = isLead(body.lead) ? body.lead : LEAD_MIN
    const rec: Stored = { sub, kinds, tz, site, lead }
    const raw = JSON.stringify(rec)
    // metadane (≤ 1024 B) pozwalają czytać subskrypcje jednym list() zamiast get() dla każdej
    await env.PUSH.put(await subKey(sub.endpoint), raw, raw.length < 1000 ? { metadata: rec } : undefined)
    return json({ ok: true, kinds, tz, lead }, 200, origin)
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
    const msg = { title: 'PitWall: powiadomienia działają', body: `Tak będzie wyglądać przypomnienie ${rec.lead ?? LEAD_MIN} minut przed sesją.`, url: rec.site, tag: 'test' }
    const r = await sendPush(rec.sub, JSON.stringify(msg), v, { ttl: 300 }, fetcher)
    if (r.gone) await env.PUSH.delete(key)
    return json({ ok: r.status < 300, status: r.status }, r.status < 300 ? 200 : 502, origin)
  }

  return json({ error: 'Nie ma takiego adresu' }, 404, origin)
}

// --- harmonogram ---
// Główne źródło: data/push-sessions.json z tej samej publikacji co strona (godziny uzgodnione
// z F1DB, Jolpica i sportstimes – scripts/schedule_sources.py). Zmiana godziny dociera do Workera
// z kolejną publikacją. Harmonogram w deploy.yml zakłada 20 min, ale crony GitHuba się spóźniają:
// zmierzone w grudniu 2026 odstępy w weekendy to średnio 45–130 min, a w dniu wyścigu nawet do 6 h.
// Gdy pliku nie ma (np. lokalnie), przypomnienia liczymy z Jolpica, ale tylko na podstawie takich
// danych NIE wykrywamy zmian ani odwołań (inne identyfikatory torów = ryzyko fałszywych alarmów).

const JOLPICA = 'https://api.jolpi.ca/ergast/f1'
const SCHED_KEY = 'cache:sessions'
const STATE_KEY = 'state:v2'
/** O zmianach i odwołaniach informujemy tylko w sprawie sesji z najbliższych 14 dni. */
const NOTIFY_AHEAD = 14 * 86400_000
/** Odwołanie = brak sesji w dwóch kolejnych publikacjach, w odstępie co najmniej 30 min. */
const CANCEL_CONFIRM = 30 * 60_000

export interface Schedule {
  generated: string
  complete: string[]
  sessions: PushSession[]
  /** ile źródeł potwierdza godzinę danej sesji */
  n: Record<string, number>
}

export function parseSchedule(x: unknown, now: number): Schedule | null {
  if (!x || typeof x !== 'object') return null
  const d = x as Record<string, unknown>
  if (d.v !== 1 || typeof d.generated !== 'string' || !Array.isArray(d.sessions) || d.sessions.length > 500) return null
  const sessions: PushSession[] = []
  const n: Record<string, number> = {}
  for (const raw of d.sessions as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object') return null
    const { id, kind, season, round, gp, start } = raw
    if (typeof id !== 'string' || !/^[a-z0-9_-]{3,80}$/.test(id)) return null
    if (!PUSH_KINDS.includes(kind as PushKind) || typeof start !== 'number' || !Number.isFinite(start)) return null
    if (typeof season !== 'string' || !/^\d{4}$/.test(season) || typeof round !== 'string' || !/^\d{1,2}$/.test(round)) return null
    if (typeof gp !== 'string' || gp.length > 120) return null
    if (Math.abs(start - now) > 800 * 86400_000) return null
    sessions.push({ id, kind: kind as PushKind, season, round, gp: [...gp].filter((c) => c >= ' ' && c !== '<' && c !== '>').join(''), start })
    n[id] = typeof raw.n === 'number' ? raw.n : 1
  }
  const complete = Array.isArray(d.complete) ? d.complete.filter((y): y is string => typeof y === 'string') : []
  return { generated: d.generated, complete, sessions: sessions.sort((a, b) => a.start - b.start), n }
}

async function assetsSchedule(env: Env, now: number): Promise<Schedule | null> {
  if (!env.ASSETS) return null
  try {
    const r = await env.ASSETS.fetch('https://assets.local/data/push-sessions.json')
    if (!r.ok) return null
    return parseSchedule(await r.json(), now)
  } catch {
    return null
  }
}

async function seasonRaces(season: number, fetcher: typeof fetch): Promise<Race[]> {
  try {
    const r = await fetcher(`${JOLPICA}/${season}.json?limit=100`)
    if (r.ok) {
      const d = (await r.json()) as { MRData?: MRData }
      return d.MRData?.RaceTable?.Races ?? []
    }
  } catch {
    /* brak danych */
  }
  return []
}

/** Zapasowo (bez pliku z publikacji): Jolpica, w KV na 30 min. */
export async function loadSessions(env: Env, now: number, fetcher: typeof fetch = fetch): Promise<PushSession[]> {
  const cached = await env.PUSH.get(SCHED_KEY)
  if (cached) return JSON.parse(cached) as PushSession[]
  const y = new Date(now).getUTCFullYear()
  const sessions = pushSessions([...(await seasonRaces(y, fetcher)), ...(await seasonRaces(y + 1, fetcher))])
  await env.PUSH.put(SCHED_KEY, JSON.stringify(sessions), { expirationTtl: sessions.length ? 1800 : 300 })
  return sessions
}

type JobType = 'remind' | 'change' | 'cancel'
export interface Job {
  key: string
  type: JobType
  s: PushSession
  lead?: Lead
  old?: number
  /** nazwa ostatniego obsłużonego klucza subskrypcji (wznawiamy od następnego) */
  after?: string
  /** po tym czasie zadanie traci sens i jest usuwane */
  until: number
}
interface Pending {
  /** nowa godzina albo null = sesji brak w danych */
  s: number | null
  gen: string
  at: number
}
export interface State {
  gen?: string
  known: Record<string, PushSession>
  pend: Record<string, Pending>
  jobs: Job[]
  /** klucze zadań już utworzonych (bez dubli) → kiedy można zapomnieć */
  done: Record<string, number>
}

const emptyState = (): State => ({ known: {}, pend: {}, jobs: [], done: {} })

function enqueue(st: State, job: Job, forget: number) {
  if (st.done[job.key]) return false
  st.done[job.key] = forget
  st.jobs.push(job)
  return true
}

/**
 * Porównuje nową publikację harmonogramu z tym, co Worker już zna.
 * Zmiana godziny: od razu, gdy potwierdzają ją ≥ 2 źródła; przy jednym źródle – dopiero gdy ta sama
 * nowa godzina jest w dwóch kolejnych publikacjach. Odwołanie: brak w dwóch kolejnych publikacjach
 * (≥ 30 min odstępu) i tylko w sezonie, w którym głosowały wszystkie źródła – chwilowy brak danych
 * albo awaria źródła nie jest odwołaniem.
 */
export function applySchedule(st: State, sch: Schedule, now: number): void {
  if (st.gen === sch.generated) return
  const first = !st.gen
  const fresh = new Map(sch.sessions.map((s) => [s.id, s]))
  for (const s of sch.sessions) {
    const k = st.known[s.id]
    if (!k || first) {
      st.known[s.id] = s
      delete st.pend[s.id]
      continue
    }
    if (k.start === s.start) {
      st.known[s.id] = s
      delete st.pend[s.id]
      continue
    }
    const p = st.pend[s.id]
    const confirmed = (sch.n[s.id] ?? 1) >= 2 || (p && p.s === s.start && p.gen !== sch.generated)
    if (!confirmed) {
      st.pend[s.id] = { s: s.start, gen: sch.generated, at: now }
      continue
    }
    delete st.pend[s.id]
    st.known[s.id] = s
    if (k.start > now && s.start > now && Math.min(k.start, s.start) - now <= NOTIFY_AHEAD) {
      enqueue(st, { key: `c:${s.id}:${s.start}`, type: 'change', s, old: k.start, until: s.start }, s.start + 86400_000)
    }
  }
  for (const [id, k] of Object.entries(st.known)) {
    if (fresh.has(id)) continue
    if (k.start < now - 86400_000) {
      delete st.known[id]
      delete st.pend[id]
      continue
    }
    if (first || !sch.complete.includes(k.season)) continue
    const p = st.pend[id]
    if (p && p.s === null && p.gen !== sch.generated && now - p.at >= CANCEL_CONFIRM) {
      delete st.pend[id]
      delete st.known[id]
      if (k.start > now && k.start - now <= NOTIFY_AHEAD) {
        enqueue(st, { key: `x:${id}`, type: 'cancel', s: k, until: k.start }, k.start + 86400_000)
      }
    } else if (!p || p.s !== null) {
      st.pend[id] = { s: null, gen: sch.generated, at: now }
    }
  }
  st.gen = sch.generated
}

/** Przypomnienia do wysłania teraz (dla każdego wyprzedzenia osobno). Klucz zawiera godzinę startu,
 * więc po zmianie godziny przypomnienie przyjdzie ponownie, o nowym czasie. */
export function addReminders(st: State, sessions: PushSession[], now: number): void {
  for (const lead of LEADS) {
    for (const s of dueSessions(sessions, now, new Set(), lead)) {
      enqueue(st, { key: `r:${s.season}:${s.kind}:${s.start}:${lead}`, type: 'remind', s, lead, until: s.start }, s.start + 86400_000)
    }
  }
}

function prune(st: State, now: number) {
  st.jobs = st.jobs.filter((j) => j.until > now)
  for (const [k, t] of Object.entries(st.done)) if (t < now) delete st.done[k]
  for (const [k, p] of Object.entries(st.pend)) if (now - p.at > 7 * 86400_000) delete st.pend[k]
}

function wants(rec: Stored, job: Job): boolean {
  if (!rec?.sub || !rec.kinds?.includes(job.s.kind)) return false
  return job.type !== 'remind' || (rec.lead ?? LEAD_MIN) === job.lead
}

function messageFor(job: Job, rec: Stored, now: number): PushMessage {
  if (job.type === 'change') return changeMessage(job.s, job.old ?? job.s.start, rec.tz)
  if (job.type === 'cancel') return cancelMessage(job.s, rec.tz)
  return pushMessage(job.s, now, rec.tz)
}

/**
 * Jedno uruchomienie crona (co minutę).
 * Bez dubli: postęp zadania (kursor + przesunięcie) zapisujemy w KV PRZED wysłaniem danej porcji.
 * Najwyżej BATCH powiadomień na uruchomienie; reszta w kolejnych minutach.
 */
export async function runCron(env: Env, now = Date.now(), fetcher: typeof fetch = fetch) {
  const v = vapid(env)
  if (!v) return { sent: 0, sessions: [] as string[] }
  let sub = SUBREQ
  const raw = await env.PUSH.get(STATE_KEY)
  sub--
  let st: State = emptyState()
  try {
    if (raw) st = { ...emptyState(), ...(JSON.parse(raw) as State) }
  } catch {
    /* uszkodzony stan – zaczynamy od nowa (bez powiadomień o zmianach w tym przebiegu) */
  }
  const before = JSON.stringify(st)
  const sch = await assetsSchedule(env, now)
  sub--
  if (sch) applySchedule(st, sch, now)
  let sessions = Object.values(st.known)
  if (!sch && !sessions.length) {
    sessions = await loadSessions(env, now, fetcher)
    sub -= 3
  }
  addReminders(st, sessions, now)
  prune(st, now)
  st.jobs.sort((a, b) => a.until - b.until)

  let pushes = BATCH
  let sent = 0
  const done: string[] = []
  let saved = before
  const save = async () => {
    const txt = JSON.stringify(st)
    if (txt === saved) return
    await env.PUSH.put(STATE_KEY, txt)
    sub--
    saved = txt
  }

  // wygasłe subskrypcje usuwamy dopiero po przejściu list, żeby usunięcie nie przesuwało stron KV w trakcie
  const gone: string[] = []
  for (const job of [...st.jobs]) {
    // Postęp = nazwa ostatniego obsłużonego klucza (lista KV jest posortowana po nazwie). Wznawiamy od
    // pierwszego klucza większego od niej – usunięcia, wypisania i nowe zapisy między uruchomieniami
    // nie przesuwają nikogo. Kursorów KV nie zapisujemy (w obrębie jednego uruchomienia przechodzimy
    // strony od początku). Opóźniona spójność KV: usunięty klucz może się jeszcze pojawić (wysyłka
    // dostanie 410 – bez szkody), nowy może się jeszcze nie pojawić (dostanie następne powiadomienia).
    let cursor: string | undefined
    let finished = false
    while (pushes > 0 && sub > 4) {
      const page = await env.PUSH.list<Stored>({ prefix: 's:', limit: 1000, cursor })
      sub--
      const keys = job.after ? page.keys.filter((k) => k.name > job.after!) : page.keys
      const take: { name: string; rec: Stored }[] = []
      let i = 0
      for (; i < keys.length; i++) {
        // porcja mieści się w limicie wysyłek i subrequestów (wysyłka + ew. usunięcie)
        if (take.length >= pushes || sub - 2 * (take.length + 1) < 3) break
        const k = keys[i]
        let rec = k.metadata
        if (!rec?.sub) {
          if (sub - 2 * take.length < 5) break
          const r = await env.PUSH.get(k.name)
          sub--
          rec = r ? (JSON.parse(r) as Stored) : undefined
        }
        if (rec && wants(rec, job)) take.push({ name: k.name, rec })
      }
      if (i > 0) job.after = keys[i - 1].name
      const pageDone = i >= keys.length
      const last = pageDone && (page.list_complete || !page.cursor)
      if (last) {
        finished = true
        st.jobs = st.jobs.filter((j) => j !== job)
      }
      // zapis postępu PRZED wysyłką: przerwanie w trakcie = najwyżej brak powiadomienia, nigdy dubel
      await save()
      for (const { name, rec } of take) {
        const msg = messageFor(job, rec, now)
        msg.url = `${rec.site}${msg.url}`
        sub--
        pushes--
        try {
          const ttl = job.type === 'remind' ? job.s.start - now : Math.max(job.s.start, now + 3600_000) - now
          const r = await sendPush(rec.sub, JSON.stringify(msg), v, { ttl: Math.max(60, Math.round(ttl / 1000)), topic: `${job.type[0]}${job.s.id}` }, fetcher)
          if (r.gone) gone.push(name)
          else if (r.status < 300) sent++
        } catch {
          /* błąd sieci: bez ponawiania (postęp już zapisany) – jedna zła wysyłka nie zatrzymuje reszty */
        }
      }
      if (last) break
      if (!pageDone) break // limit w środku strony – dokończymy w kolejnym uruchomieniu
      cursor = page.cursor
    }
    if (finished && job.type === 'remind' && job.lead === LEAD_MIN) done.push(job.s.id)
    if (pushes <= 0 || sub <= 4) break
  }
  for (const name of new Set(gone)) await env.PUSH.delete(name)
  await save()
  return { sent, sessions: done }
}
