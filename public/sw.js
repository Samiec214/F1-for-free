/* PitWall – service worker: powłoka aplikacji offline + powiadomienia push. */
const VERSION = 'pitwall-v1'
const SHELL = `${VERSION}-shell`
const RUNTIME = `${VERSION}-runtime`
const BASE = new URL('./', self.location).href
const CORE = ['./', './manifest.webmanifest', './favicon.svg', './icons/icon-192.png', './icons/badge-96.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL)
      await cache.addAll(CORE)
      // główne pliki JS/CSS z index.html (nazwy z hashem zmieniają się przy każdej publikacji)
      try {
        const html = await (await fetch('./', { cache: 'no-store' })).text()
        const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1])
        await cache.addAll([...new Set(assets)])
      } catch {
        /* uzupełni się przy pierwszym użyciu */
      }
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (!key.startsWith(VERSION) && key !== 'pitwall-prefs') await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

async function trim(cache, max) {
  const keys = await cache.keys()
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i])
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || !url.href.startsWith(BASE)) return
  if (url.pathname.includes('/api/')) return

  // strona (HashRouter: zawsze index.html) – najpierw sieć, offline z pamięci
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req)
          if (res.ok) (await caches.open(SHELL)).put('./', res.clone())
          return res
        } catch {
          return (await caches.match('./')) || Response.error()
        }
      })(),
    )
    return
  }

  // pliki z hashem w nazwie nigdy się nie zmieniają – najpierw pamięć
  if (url.pathname.includes('/assets/') || url.pathname.includes('/icons/')) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok) {
          const c = await caches.open(SHELL)
          c.put(req, res.clone())
        }
        return res
      })(),
    )
    return
  }

  // dane (data/*.json, obrazy tła) – sieć, a bez sieci ostatnia kopia
  if (url.pathname.includes('/data/') || url.pathname.includes('/media/')) {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req)
          if (res.ok && !url.pathname.endsWith('.mp4') && !url.pathname.endsWith('.webm')) {
            const c = await caches.open(RUNTIME)
            await c.put(req, res.clone())
            trim(c, 200)
          }
          return res
        } catch {
          return (await caches.match(req)) || Response.error()
        }
      })(),
    )
  }
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'PitWall'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || 'pitwall',
      icon: new URL('icons/icon-192.png', BASE).href,
      badge: new URL('icons/badge-96.png', BASE).href,
      data: { url: data.url || BASE },
      lang: 'pl',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || BASE, BASE).href
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const c of all) {
        if (c.url.startsWith(BASE) && 'focus' in c) {
          await c.focus()
          if ('navigate' in c) await c.navigate(target).catch(() => undefined)
          return
        }
      }
      await self.clients.openWindow(target)
    })(),
  )
})

// przeglądarka odnowiła subskrypcję – zapisujemy nową na serwerze
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription
      const sub = event.newSubscription || (await self.registration.pushManager.subscribe(old ? old.options : { userVisibleOnly: true }))
      const prefs = await (await caches.open('pitwall-prefs')).match('prefs')
      const p = prefs ? await prefs.json() : { kinds: ['quali', 'race'], tz: 'Europe/Warsaw', lead: 15, api: '' }
      if (!p.api) return
      await fetch(`${p.api}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), kinds: p.kinds, tz: p.tz, lead: p.lead || 15 }),
      })
    })(),
  )
})
