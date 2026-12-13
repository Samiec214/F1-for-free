import { describe, expect, it } from 'vitest'
import { b64u, deriveKeys, sendPush, unb64u, vapidAuth } from '../worker/webpush'

async function keyPair(alg: 'ECDH' | 'ECDSA') {
  const usages: KeyUsage[] = alg === 'ECDH' ? ['deriveBits'] : ['sign', 'verify']
  const kp = (await crypto.subtle.generateKey({ name: alg, namedCurve: 'P-256' }, true, usages)) as CryptoKeyPair
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer)
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey)
  return { kp, pub, d: jwk.d! }
}

describe('Web Push (VAPID + aes128gcm)', () => {
  it('przeglądarka odszyfrowuje treść wysłaną przez serwer', async () => {
    const ua = await keyPair('ECDH')
    const auth = crypto.getRandomValues(new Uint8Array(16))
    const vapid = await keyPair('ECDSA')
    const v = { publicKey: b64u(vapid.pub), privateKey: vapid.d, subject: 'https://example.org/' }
    let captured: { headers: Record<string, string>; body: Uint8Array } | null = null
    const fake = (async (_url: string, init: RequestInit) => {
      captured = { headers: init.headers as Record<string, string>, body: init.body as Uint8Array }
      return new Response(null, { status: 201 })
    }) as unknown as typeof fetch
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: b64u(ua.pub), auth: b64u(auth) } }
    const res = await sendPush(sub, '{"title":"Wyścig – Grand Prix Polski"}', v, { topic: '2026-1-race' }, fake)
    expect(res).toEqual({ status: 201, gone: false })
    const { headers, body } = captured!
    expect(headers['Content-Encoding']).toBe('aes128gcm')
    expect(headers.TTL).toBe('900')

    // strona przeglądarki (RFC 8291)
    const salt = body.slice(0, 16)
    const rs = new DataView(body.buffer, body.byteOffset).getUint32(16)
    expect(rs).toBe(4096)
    const idlen = body[20]
    const asPublic = body.slice(21, 21 + idlen)
    const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.kp.privateKey, 256))
    const { cek, nonce } = await deriveKeys(shared, auth, ua.pub, asPublic, salt)
    const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt'])
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + idlen)))
    expect(plain.at(-1)).toBe(2)
    expect(new TextDecoder().decode(plain.slice(0, -1))).toBe('{"title":"Wyścig – Grand Prix Polski"}')

    // podpis VAPID weryfikuje się kluczem publicznym
    const m = headers.Authorization.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!
    expect(m[4]).toBe(v.publicKey)
    const claims = JSON.parse(new TextDecoder().decode(unb64u(m[2])))
    expect(claims.aud).toBe('https://fcm.googleapis.com')
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      vapid.kp.publicKey,
      unb64u(m[3]),
      new TextEncoder().encode(`${m[1]}.${m[2]}`),
    )
    expect(ok).toBe(true)
  })

  it('410 oznacza subskrypcję do usunięcia', async () => {
    const ua = await keyPair('ECDH')
    const vapid = await keyPair('ECDSA')
    const v = { publicKey: b64u(vapid.pub), privateKey: vapid.d, subject: 'https://example.org/' }
    const sub = { endpoint: 'https://web.push.apple.com/x', keys: { p256dh: b64u(ua.pub), auth: b64u(new Uint8Array(16)) } }
    const res = await sendPush(sub, 'x', v, {}, (async () => new Response(null, { status: 410 })) as unknown as typeof fetch)
    expect(res.gone).toBe(true)
    expect(await vapidAuth(sub.endpoint, v)).toContain('vapid t=')
  })
})
