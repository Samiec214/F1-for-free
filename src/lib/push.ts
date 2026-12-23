import { DEFAULT_KINDS, isLead, LEAD_MIN, PUSH_KINDS, type Lead, type PushKind } from './pushSchedule'

/**
 * Powiadomienia push w przeglądarce: rejestracja service workera, zapis subskrypcji
 * na serwerze (Cloudflare Worker „app”) i wypisanie.
 */

/** Klucz publiczny VAPID (jawny; prywatny jest tylko sekretem Workera). */
export const VAPID_PUBLIC_KEY = 'BKYprLMsdvyyLhxG_986JQwmA30UC02d7OdgEF9bjPYQZOjqUbNwMCqoqt9HZFjXJaTobenlt7E4GV0KvFh5kvw'
const WORKER = 'https://app.pitwall-f1.workers.dev'
const PREFS_KEY = 'f1:push-kinds'
const LEAD_KEY = 'f1:push-lead'

/** Adres API: na workers.dev (i lokalnie pod `wrangler dev`) ten sam serwer, z GitHub Pages – Worker przez CORS. */
export function apiBase(loc: { hostname: string; origin: string; port?: string } = location): string {
  const same = loc.hostname.endsWith('.workers.dev') || (loc.hostname === 'localhost' && loc.port === '8787')
  return same ? `${loc.origin}/api/push` : `${WORKER}/api/push`
}

export type PushSupport = 'ok' | 'ios-install' | 'unsupported'

export function isIOS(nav: Navigator = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}

export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function pushSupport(): PushSupport {
  const has = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  // iPhone/iPad: push działa (iOS 16.4+) tylko w aplikacji dodanej do ekranu początkowego
  if (isIOS() && !isStandalone()) return 'ios-install'
  return has ? 'ok' : 'unsupported'
}

export function savedKinds(): PushKind[] {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')
    if (Array.isArray(v) && v.length && v.every((k) => PUSH_KINDS.includes(k))) return v
  } catch {
    /* brak */
  }
  return DEFAULT_KINDS
}

export function savedLead(): Lead {
  try {
    const v = Number(localStorage.getItem(LEAD_KEY))
    if (isLead(v)) return v
  } catch {
    /* brak */
  }
  return LEAD_MIN
}

function urlKey(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

export async function registerSW(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  return navigator.serviceWorker.register('./sw.js', { scope: './' })
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null
  const reg = await navigator.serviceWorker.getRegistration('./')
  return (await reg?.pushManager.getSubscription()) ?? null
}

async function post(path: string, body: unknown) {
  const res = await fetch(`${apiBase()}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new Error(data.error ?? `Serwer odpowiedział ${res.status}`)
  return data
}

/** Prosi o zgodę, subskrybuje i zapisuje wybór na serwerze. */
export async function enablePush(kinds: PushKind[], lead: Lead = LEAD_MIN): Promise<PushSubscription> {
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Powiadomienia są zablokowane w ustawieniach przeglądarki.')
  const reg = (await registerSW()) ?? (() => { throw new Error('Brak service workera') })()
  await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(VAPID_PUBLIC_KEY) }))
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  await post('subscribe', { subscription: sub.toJSON(), kinds, tz, lead })
  localStorage.setItem(PREFS_KEY, JSON.stringify(kinds))
  localStorage.setItem(LEAD_KEY, String(lead))
  // service worker potrzebuje tych danych, gdy przeglądarka sama odnowi subskrypcję
  try {
    const c = await caches.open('pitwall-prefs')
    await c.put('prefs', new Response(JSON.stringify({ kinds, tz, lead, api: apiBase() })))
  } catch {
    /* brak Cache API */
  }
  return sub
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  await post('unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined)
  await sub.unsubscribe()
}

export async function testPush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) throw new Error('Najpierw włącz powiadomienia.')
  await post('test', { endpoint: sub.endpoint })
}
