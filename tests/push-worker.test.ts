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
    expect(r.sessions).toEqual(['2027-albert_park-race'])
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

  // --- harmonogram z publikacji (data/push-sessions.json): wyprzedzenie, zmiany godzin, odwołania ---
  const RACE = Date.parse('2027-03-07T04:00:00Z')
  const QUALI = Date.parse('2027-03-06T05:00:00Z')
  const sess = (o: Record<string, unknown> = {}) => ({ id: '2027-albert_park-race', kind: 'race', season: '2027', round: '1', gp: 'Grand Prix Australii', start: RACE, n: 2, ...o })
  function withAssets(env: Env, file: { current: unknown }) {
    env.ASSETS = { fetch: async () => new Response(JSON.stringify(file.current), { status: 200 }) }
    return env
  }
  const pub = (generated: string, sessions: unknown[], complete = ['2027']) => ({ v: 1, generated, complete, sessions })
  function pushNet() {
    const bodies: string[] = []
    const f = (async (url: string) => {
      bodies.push(String(url))
      return new Response(null, { status: 201 })
    }) as unknown as typeof fetch
    return { f, bodies }
  }

  it('wyprzedzenie 15/30/60 min; stare subskrypcje bez wyboru dostają 15 min', async () => {
    const file = { current: pub('g1', [sess()]) }
    const env = withAssets(await makeEnv(), file)
    const legacy = await browserSub(1)
    await env.PUSH.put(await subKey(legacy.endpoint), JSON.stringify({ sub: legacy, kinds: ['race'], tz: 'UTC', site: 'https://x/' }), {
      metadata: { sub: legacy, kinds: ['race'], tz: 'UTC', site: 'https://x/' },
    })
    const s60 = await browserSub(2)
    const res = await handleApi(post('subscribe', { subscription: s60, kinds: ['race'], lead: 60 }), env)
    expect(((await res.json()) as { lead: number }).lead).toBe(60)
    const bad = await handleApi(post('subscribe', { subscription: await browserSub(3), kinds: ['race'], lead: 45 }), env)
    expect(((await bad.json()) as { lead: number }).lead).toBe(15)
    const net = pushNet()
    await runCron(env, RACE - 120 * 60e3, net.f) // pierwsze uruchomienie: poznaje harmonogram
    expect((await runCron(env, RACE - 60 * 60e3, net.f)).sent).toBe(1)
    expect(net.bodies).toEqual([s60.endpoint])
    expect((await runCron(env, RACE - 59 * 60e3, net.f)).sent).toBe(0)
    const r15 = await runCron(env, RACE - 15 * 60e3, net.f)
    expect(r15.sent).toBe(2) // stara subskrypcja + ta z błędnym wyborem (45 → 15)
    expect(net.bodies.slice(1).sort()).toContain(legacy.endpoint)
  })

  it('zmiana godziny po wysłanym przypomnieniu: powiadomienie o zmianie i nowe przypomnienie, bez dubli', async () => {
    const file = { current: pub('g1', [sess()]) }
    const env = withAssets(await makeEnv(), file)
    const a = await browserSub(1)
    await handleApi(post('subscribe', { subscription: a, kinds: ['race'] }), env)
    const net = pushNet()
    await runCron(env, RACE - 60 * 60e3, net.f)
    expect((await runCron(env, RACE - 15 * 60e3, net.f)).sent).toBe(1) // przypomnienie
    // start przesunięty o 2 h (potwierdzają 2 źródła) – informujemy od razu
    const later = RACE + 2 * 3600e3
    file.current = pub('g2', [sess({ start: later })])
    expect((await runCron(env, RACE - 14 * 60e3, net.f)).sent).toBe(1)
    expect((await runCron(env, RACE - 13 * 60e3, net.f)).sent).toBe(0) // bez dubli
    // stara godzina mija bez kolejnych powiadomień, nowe przypomnienie 15 min przed nowym startem
    expect((await runCron(env, RACE - 1 * 60e3, net.f)).sent).toBe(0)
    expect((await runCron(env, later - 15 * 60e3, net.f)).sent).toBe(1)
    expect(net.bodies.length).toBe(3)
  })

  it('zmiana potwierdzona tylko przez jedno źródło czeka na kolejną publikację', async () => {
    const file = { current: pub('g1', [sess()]) }
    const env = withAssets(await makeEnv(), file)
    await handleApi(post('subscribe', { subscription: await browserSub(1), kinds: ['race'] }), env)
    const net = pushNet()
    const t0 = RACE - 2 * 86400e3
    await runCron(env, t0, net.f)
    file.current = pub('g2', [sess({ start: RACE + 3600e3, n: 1 })])
    expect((await runCron(env, t0 + 60e3, net.f)).sent).toBe(0)
    // chwilowa zmiana źródła – w kolejnej publikacji wraca stara godzina: brak alarmu
    file.current = pub('g3', [sess()])
    expect((await runCron(env, t0 + 20 * 60e3, net.f)).sent).toBe(0)
    file.current = pub('g4', [sess({ start: RACE + 3600e3, n: 1 })])
    expect((await runCron(env, t0 + 40 * 60e3, net.f)).sent).toBe(0)
    file.current = pub('g5', [sess({ start: RACE + 3600e3, n: 1 })])
    expect((await runCron(env, t0 + 60 * 60e3, net.f)).sent).toBe(1)
  })

  it('odwołanie: dopiero po dwóch publikacjach bez sesji, nie przy niepełnych źródłach ani przy błędzie pliku', async () => {
    const quali = sess({ id: '2027-albert_park-quali', kind: 'quali', start: QUALI })
    const file: { current: unknown } = { current: pub('g1', [sess(), quali]) }
    const env = withAssets(await makeEnv(), file)
    const a = await browserSub(1)
    await handleApi(post('subscribe', { subscription: a, kinds: ['race'] }), env)
    const net = pushNet()
    const t0 = RACE - 3 * 86400e3
    await runCron(env, t0, net.f)
    // sezon bez kompletu źródeł – brak sesji nic nie znaczy
    file.current = pub('g2', [quali], [])
    await runCron(env, t0 + 60e3, net.f)
    file.current = pub('g3', [quali], [])
    expect((await runCron(env, t0 + 60 * 60e3, net.f)).sent).toBe(0)
    // uszkodzony plik – ignorowany
    file.current = { v: 1, generated: 'zly', sessions: [{ id: 'X' }] }
    expect((await runCron(env, t0 + 61 * 60e3, net.f)).sent).toBe(0)
    // komplet źródeł: pierwszy brak – czekamy; drugi po ≥ 30 min – odwołanie
    file.current = pub('g4', [quali])
    expect((await runCron(env, t0 + 62 * 60e3, net.f)).sent).toBe(0)
    file.current = pub('g5', [quali])
    expect((await runCron(env, t0 + 70 * 60e3, net.f)).sent).toBe(0) // za wcześnie
    file.current = pub('g6', [quali])
    expect((await runCron(env, t0 + 95 * 60e3, net.f)).sent).toBe(1)
    file.current = pub('g7', [quali])
    expect((await runCron(env, t0 + 120 * 60e3, net.f)).sent).toBe(0) // bez dubli
    // odwołany wyścig nie dostaje przypomnienia
    expect((await runCron(env, RACE - 15 * 60e3, net.f)).sent).toBe(0)
    expect(net.bodies.length).toBe(1)
  })

  it('sesja, która wróciła przed potwierdzeniem, nie jest odwołana', async () => {
    const file = { current: pub('g1', [sess()]) }
    const env = withAssets(await makeEnv(), file)
    await handleApi(post('subscribe', { subscription: await browserSub(1), kinds: ['race'] }), env)
    const net = pushNet()
    const t0 = RACE - 3 * 86400e3
    await runCron(env, t0, net.f)
    file.current = pub('g2', [])
    await runCron(env, t0 + 60e3, net.f)
    file.current = pub('g3', [sess()])
    await runCron(env, t0 + 40 * 60e3, net.f)
    file.current = pub('g4', [])
    expect((await runCron(env, t0 + 80 * 60e3, net.f)).sent).toBe(0)
    file.current = pub('g5', [sess()])
    await runCron(env, t0 + 120 * 60e3, net.f)
    expect((await runCron(env, RACE - 15 * 60e3, net.f)).sent).toBe(1) // przypomnienie normalnie
  })

  it(`limity: najwyżej ${BATCH} powiadomień i < 50 subrequestów na uruchomienie`, async () => {
    const file = { current: pub('g1', [sess()]) }
    const env = withAssets(await makeEnv(), file)
    const ops = { n: 0 }
    const kv = env.PUSH
    env.PUSH = {
      get: (k) => (ops.n++, kv.get(k)),
      put: (k, v, o) => (ops.n++, kv.put(k, v, o)),
      delete: (k) => (ops.n++, kv.delete(k)),
      list: (o) => (ops.n++, kv.list(o)),
    } as KV
    for (let i = 0; i < 35; i++) {
      const s = await browserSub(200 + i)
      const rec = { sub: s, kinds: ['race'], tz: 'UTC', site: 'https://x/' }
      await kv.put(await subKey(s.endpoint), JSON.stringify(rec), i % 5 ? { metadata: rec } : undefined) // część bez metadanych
    }
    const net = pushNet()
    await runCron(env, RACE - 60 * 60e3, net.f)
    let total = 0
    for (let m = 0; m < 5; m++) {
      ops.n = 0
      const before = net.bodies.length
      const r = await runCron(env, RACE - (15 - m) * 60e3, net.f)
      const fetches = net.bodies.length - before
      expect(r.sent).toBeLessThanOrEqual(BATCH)
      expect(ops.n + fetches + 1).toBeLessThan(50) // +1 = plik harmonogramu
      total += r.sent
    }
    expect(total).toBe(35)
    expect(new Set(net.bodies).size).toBe(35)
  })

  // --- postęp wysyłki odporny na usuwanie i dopisywanie subskrypcji między uruchomieniami ---
  async function many(env: Env, n: number, from = 300) {
    const subs = []
    for (let i = 0; i < n; i++) {
      const s = await browserSub(from + i)
      const rec = { sub: s, kinds: ['race'], tz: 'UTC', site: 'https://x/' }
      await env.PUSH.put(await subKey(s.endpoint), JSON.stringify(rec), { metadata: rec })
      subs.push(s)
    }
    return subs
  }
  function countingNet(gone: Set<string>) {
    const hits = new Map<string, number>()
    const f = (async (url: string) => {
      hits.set(String(url), (hits.get(String(url)) ?? 0) + 1)
      return new Response(null, { status: gone.has(String(url)) ? 410 : 201 })
    }) as unknown as typeof fetch
    return { f, hits }
  }

  it('wygasłe subskrypcje w pierwszej paczce nie powodują pominięcia innych (każdy dokładnie raz)', async () => {
    const env = withAssets(await makeEnv(), { current: pub('g1', [sess()]) })
    const subs = await many(env, 25)
    // wygasłe = pierwsze klucze w kolejności listy KV (trafią do pierwszej paczki)
    const keyed = await Promise.all(subs.map(async (s) => ({ s, k: await subKey(s.endpoint) })))
    keyed.sort((a, b) => (a.k < b.k ? -1 : 1))
    const gone = new Set(keyed.slice(0, 4).map((x) => x.s.endpoint))
    const net = countingNet(gone)
    await runCron(env, RACE - 60 * 60e3, net.f)
    for (let m = 0; m < 6; m++) await runCron(env, RACE - (15 - m) * 60e3, net.f)
    for (const { s } of keyed) expect(net.hits.get(s.endpoint) ?? 0, s.endpoint).toBe(1)
  })

  it('wypisanie i nowy zapis między uruchomieniami: nikt pominięty, bez dubli', async () => {
    const env = withAssets(await makeEnv(), { current: pub('g1', [sess()]) })
    const subs = await many(env, 25)
    const keyed = await Promise.all(subs.map(async (s) => ({ s, k: await subKey(s.endpoint) })))
    keyed.sort((a, b) => (a.k < b.k ? -1 : 1))
    const net = countingNet(new Set())
    await runCron(env, RACE - 60 * 60e3, net.f)
    await runCron(env, RACE - 15 * 60e3, net.f) // pierwsza paczka
    const served = keyed.filter(({ s }) => net.hits.has(s.endpoint))
    expect(served.length).toBe(BATCH)
    // dwie osoby z pierwszej paczki się wypisują, jedna z nich zapisuje się ponownie
    await handleApi(post('unsubscribe', { endpoint: served[0].s.endpoint }), env)
    await handleApi(post('unsubscribe', { endpoint: served[1].s.endpoint }), env)
    await handleApi(post('subscribe', { subscription: served[1].s, kinds: ['race'] }), env)
    for (let m = 1; m < 6; m++) await runCron(env, RACE - (15 - m) * 60e3, net.f)
    for (const { s } of keyed) expect(net.hits.get(s.endpoint) ?? 0, s.endpoint).toBe(1)
  })

  it('kilka zadań naraz i błąd sieci: każde zadanie wznawia od swojego miejsca', async () => {
    const quali = sess({ id: '2027-albert_park-quali', kind: 'quali', start: RACE })
    const env = withAssets(await makeEnv(), { current: pub('g1', [sess(), quali]) })
    const subs = []
    for (let i = 0; i < 14; i++) {
      const s = await browserSub(500 + i)
      const rec = { sub: s, kinds: ['race', 'quali'], tz: 'UTC', site: 'https://x/' }
      await env.PUSH.put(await subKey(s.endpoint), JSON.stringify(rec), { metadata: rec })
      subs.push(s)
    }
    const hits = new Map<string, number>()
    let fail = 3
    const f = (async (url: string) => {
      if (fail-- > 0) throw new Error('sieć')
      hits.set(String(url), (hits.get(String(url)) ?? 0) + 1)
      return new Response(null, { status: 201 })
    }) as unknown as typeof fetch
    await runCron(env, RACE - 60 * 60e3, f)
    for (let m = 0; m < 6; m++) await runCron(env, RACE - (15 - m) * 60e3, f)
    // 2 zadania × 14 osób; 3 wysyłki padły (bez ponawiania – najwyżej raz), reszta dokładnie raz
    const total = [...hits.values()].reduce((a, b) => a + b, 0)
    expect(total).toBe(28 - 3)
    expect(Math.max(...hits.values())).toBe(2)
  })

  it('granica stron listy KV (małe strony) i usunięcia po drodze: każdy dokładnie raz', async () => {
    const env = withAssets(await makeEnv(), { current: pub('g1', [sess()]) })
    const subs = await many(env, 23, 700)
    const kv = env.PUSH
    env.PUSH = { get: (k) => kv.get(k), put: (k, v, o) => kv.put(k, v, o), delete: (k) => kv.delete(k), list: (o) => kv.list({ ...o, limit: 7 }) } as KV
    const gone = new Set([subs[0].endpoint, subs[5].endpoint, subs[12].endpoint])
    const net = countingNet(gone)
    await runCron(env, RACE - 60 * 60e3, net.f)
    for (let m = 0; m < 6; m++) await runCron(env, RACE - (15 - m) * 60e3, net.f)
    for (const s of subs) expect(net.hits.get(s.endpoint) ?? 0).toBe(1)
  })
})
