import { describe, expect, it } from 'vitest'
import type { Env, KV } from '../worker/push'
import { BATCH, handleApi, runCron, subKey, validSubscription } from '../worker/push'
import { b64u } from '../worker/webpush'

class MemKV implements KV {
  m = new Map<string, { v: string; meta?: unknown }>()
  async get(k: string) {
    return this.m.get(k)?.v ?? null
  }
  async put(k: string, v: string, o?: { metadata?: unknown }) {
    this.m.set(k, { v, meta: o?.metadata })
  }
  async delete(k: string) {
    this.m.delete(k)
  }
  async list<M>({ prefix, limit = 1000, cursor }: { prefix: string; limit?: number; cursor?: string }) {
    const all = [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort()
    const start = cursor ? Number(cursor) : 0
    const keys = all.slice(start, start + limit).map((name) => ({ name, metadata: this.m.get(name)!.meta as M }))
    const end = start + keys.length
    return { keys, list_complete: end >= all.length, cursor: end >= all.length ? undefined : String(end) }
  }
}

async function makeEnv(): Promise<Env> {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer)
  const d = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d!
  return { PUSH: new MemKV(), VAPID_PUBLIC_KEY: b64u(pub), VAPID_PRIVATE_KEY: d }
}

async function browserSub(i = 0) {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer)
  return { endpoint: `https://fcm.googleapis.com/fcm/send/dev-${i}`, keys: { p256dh: b64u(pub), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) } }
}

const post = (path: string, body: unknown, origin = 'https://samiec214.github.io') =>
  new Request(`https://app.pitwall-f1.workers.dev/api/push/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'cf-connecting-ip': `10.0.0.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify(body),
  })

const SCHEDULE = {
  MRData: {
    RaceTable: {
      Races: [
        {
          season: '2027',
          round: '1',
          raceName: 'Australian Grand Prix',
          Circuit: { circuitId: 'albert_park', circuitName: 'Albert Park', Location: { lat: '0', long: '0', locality: '', country: 'Australia' } },
          date: '2027-03-07',
          time: '04:00:00Z',
          Qualifying: { date: '2027-03-06', time: '05:00:00Z' },
          Sprint: { date: '2027-03-06', time: '01:00:00Z' },
        },
      ],
    },
  },
}

function fakeNet() {
  const pushes: string[] = []
  const f = (async (url: string) => {
    if (String(url).includes('jolpi.ca')) {
      return new Response(JSON.stringify(String(url).includes('/2027.') ? SCHEDULE : { MRData: { RaceTable: { Races: [] } } }), { status: 200 })
    }
    pushes.push(String(url))
    return new Response(null, { status: String(url).endsWith('dev-gone') ? 410 : 201 })
  }) as unknown as typeof fetch
  return { f, pushes }
}

describe('serwer powiadomień (Worker)', () => {
  it('przyjmuje tylko usługi push przeglądarek i poprawne klucze', async () => {
    const s = await browserSub()
    expect(validSubscription(s)).toBeTruthy()
    expect(validSubscription({ ...s, endpoint: 'https://evil.example.com/x' })).toBeNull()
    expect(validSubscription({ ...s, endpoint: 'http://fcm.googleapis.com/x' })).toBeNull()
    expect(validSubscription({ ...s, keys: { ...s.keys, auth: 'abc' } })).toBeNull()
    expect(validSubscription({ ...s, endpoint: 'https://web.push.apple.com/QWERTY' })).toBeTruthy()
  })

  it('CORS: GitHub Pages i workers.dev tak, obce strony nie', async () => {
    const env = await makeEnv()
    const s = await browserSub()
    const ok = await handleApi(post('subscribe', { subscription: s, kinds: ['quali', 'race'], tz: 'Europe/Warsaw' }), env)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://samiec214.github.io')
    const ok2 = await handleApi(post('subscribe', { subscription: await browserSub(2), kinds: ['race'] }, 'https://app.pitwall-f1.workers.dev'), env)
    expect(ok2.status).toBe(200)
    const bad = await handleApi(post('subscribe', { subscription: s, kinds: ['race'] }, 'https://evil.example.com'), env)
    expect(bad.status).toBe(403)
    const pre = await handleApi(new Request('https://x/api/push/subscribe', { method: 'OPTIONS', headers: { origin: 'https://samiec214.github.io' } }), env)
    expect(pre.status).toBe(204)
    expect((await handleApi(post('subscribe', { subscription: s, kinds: ['fp1'] }), env)).status).toBe(400)
    expect((await handleApi(post('subscribe', { subscription: s, kinds: ['race'], x: 'a'.repeat(5000) }), env)).status).toBe(400)
  })

  it('wypisanie usuwa subskrypcję', async () => {
    const env = await makeEnv()
    const s = await browserSub()
    await handleApi(post('subscribe', { subscription: s, kinds: ['race'] }), env)
    expect(await env.PUSH.get(await subKey(s.endpoint))).toBeTruthy()
    expect((await handleApi(post('unsubscribe', { endpoint: s.endpoint }), env)).status).toBe(200)
    expect(await env.PUSH.get(await subKey(s.endpoint))).toBeNull()
  })

  it('cron: wysyła raz, tylko wybrane sesje, link do właściwej strony, usuwa wygasłe', async () => {
    const env = await makeEnv()
    const a = await browserSub(1) // kwalifikacje + wyścig
    const b = await browserSub(2) // tylko sprint
    const gone = { ...(await browserSub(3)), endpoint: 'https://fcm.googleapis.com/fcm/send/dev-gone' }
    await handleApi(post('subscribe', { subscription: a, kinds: ['quali', 'race'] }), env)
    await handleApi(post('subscribe', { subscription: b, kinds: ['sprint'] }, 'https://app.pitwall-f1.workers.dev'), env)
    await handleApi(post('subscribe', { subscription: gone, kinds: ['race'] }), env)
    const race = Date.parse('2027-03-07T04:00:00Z')
    const net = fakeNet()
    // wcześniej – nic
    expect((await runCron(env, race - 40 * 60e3, net.f)).sent).toBe(0)
    // 15 minut przed wyścigiem – jedno powiadomienie (a), wygasła subskrypcja usunięta
    const r = await runCron(env, race - 15 * 60e3, net.f)
    expect(r.sent).toBe(1)
    expect(r.sessions).toEqual(['2027-1-race'])
    expect(await env.PUSH.get(await subKey(gone.endpoint))).toBeNull()
    // kolejne uruchomienie crona minutę później – bez dubli
    const before = net.pushes.length
    expect((await runCron(env, race - 14.6 * 60e3, net.f)).sent).toBe(0)
    expect(net.pushes.length).toBe(before)
    // sprint – tylko b
    const sprint = Date.parse('2027-03-06T01:00:00Z')
    const net2 = fakeNet()
    expect((await runCron(env, sprint - 15 * 60e3, net2.f)).sent).toBe(1)
    expect(net2.pushes).toEqual([b.endpoint])
  })

  it(`cron: więcej niż ${BATCH} subskrybentów – kontynuacja w kolejnym uruchomieniu`, async () => {
    const env = await makeEnv()
    for (let i = 0; i < BATCH + 5; i++) {
      const s = await browserSub(100 + i)
      await env.PUSH.put(await subKey(s.endpoint), JSON.stringify({ sub: s, kinds: ['race'], tz: 'UTC', site: 'https://x/' }))
    }
    const race = Date.parse('2027-03-07T04:00:00Z')
    const net = fakeNet()
    const r1 = await runCron(env, race - 15.3 * 60e3, net.f)
    const r2 = await runCron(env, race - 14.3 * 60e3, net.f)
    const r3 = await runCron(env, race - 13.3 * 60e3, net.f)
    expect(r1.sent + r2.sent + r3.sent).toBe(BATCH + 5)
    expect(new Set(net.pushes).size).toBe(BATCH + 5)
  })
})
