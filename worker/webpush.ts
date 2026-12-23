/**
 * Web Push bez bibliotek (WebCrypto): podpis VAPID (RFC 8292, ES256) i szyfrowanie
 * treści aes128gcm (RFC 8291 / RFC 8188). Działa w Cloudflare Workers i w Node (testy).
 */

export interface PushSubscriptionJSON {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export interface Vapid {
  /** klucz publiczny P-256, nieskompresowany (65 B), base64url */
  publicKey: string
  /** klucz prywatny (32 B, „d”), base64url – tylko jako sekret */
  privateKey: string
  /** kontakt dla usług push: https://… albo mailto: */
  subject: string
}

const enc = new TextEncoder()

export function b64u(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function unb64u(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data))
}

/** Klucze z RFC 8291: CEK i nonce dla pary (sekret ECDH, auth, klucze, sól). */
export async function deriveKeys(
  shared: Uint8Array<ArrayBuffer>,
  auth: Uint8Array<ArrayBuffer>,
  uaPublic: Uint8Array,
  asPublic: Uint8Array,
  salt: Uint8Array<ArrayBuffer>,
) {
  const prkKey = await hmac(auth, shared)
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])))
  const prk = await hmac(salt, ikm)
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16)
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12)
  return { cek, nonce }
}

/** Szyfruje treść dla jednej subskrypcji (jeden rekord aes128gcm). */
export async function encryptPayload(sub: PushSubscriptionJSON, payload: string): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = unb64u(sub.keys.p256dh)
  const auth = unb64u(sub.keys.auth)
  const as = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
  const asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', as.publicKey)) as ArrayBuffer)
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256))
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const { cek, nonce } = await deriveKeys(shared, auth, uaPublic, asPublic, salt)
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const plain = concat(enc.encode(payload), new Uint8Array([2]))
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain))
  const header = new Uint8Array(21)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, 4096)
  header[20] = asPublic.length
  return concat(header, asPublic, cipher)
}

async function signingKey(v: Vapid): Promise<CryptoKey> {
  const pub = unb64u(v.publicKey)
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: b64u(pub.slice(1, 33)),
    y: b64u(pub.slice(33, 65)),
    d: v.privateKey,
    ext: true,
  }
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
}

/**
 * Podpisane nagłówki VAPID w pamięci izolatu (klucz: usługa push + klucz publiczny).
 * Jeden podpis ES256 na usługę (FCM, Mozilla, Apple…) zamiast na każde powiadomienie
 * – to główna oszczędność CPU przy wysyłce paczek w cronie.
 */
const jwtCache = new Map<string, { value: string; exp: number }>()
const JWT_LIFE = 12 * 3600
const JWT_REUSE = 3600

/** Nagłówek Authorization (VAPID) dla danej usługi push. */
export async function vapidAuth(endpoint: string, v: Vapid, now = Date.now()): Promise<string> {
  const aud = new URL(endpoint).origin
  const ck = `${aud}|${v.publicKey}|${v.subject}`
  const hit = jwtCache.get(ck)
  if (hit && hit.exp - now / 1000 > JWT_REUSE) return hit.value
  const exp = Math.floor(now / 1000) + JWT_LIFE
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const body = b64u(enc.encode(JSON.stringify({ aud, exp, sub: v.subject })))
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signingKey(v), enc.encode(`${head}.${body}`))
  const value = `vapid t=${head}.${body}.${b64u(sig)}, k=${v.publicKey}`
  if (jwtCache.size > 32) jwtCache.clear()
  jwtCache.set(ck, { value, exp })
  return value
}

export interface SendResult {
  status: number
  /** subskrypcja wygasła albo została cofnięta – do usunięcia */
  gone: boolean
}

export async function sendPush(
  sub: PushSubscriptionJSON,
  payload: string,
  v: Vapid,
  opts: { ttl?: number; urgency?: 'normal' | 'high'; topic?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<SendResult> {
  const body = await encryptPayload(sub, payload)
  const headers: Record<string, string> = {
    Authorization: await vapidAuth(sub.endpoint, v),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(opts.ttl ?? 900),
    Urgency: opts.urgency ?? 'high',
  }
  if (opts.topic) headers.Topic = opts.topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)
  const res = await fetcher(sub.endpoint, { method: 'POST', headers, body })
  return { status: res.status, gone: res.status === 404 || res.status === 410 }
}
