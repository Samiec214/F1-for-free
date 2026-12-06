import { Link } from 'react-router-dom'
import { useState } from 'react'
import { getNews, shown, type NewsItem } from '../api/news'
import { useAsync, useNow } from '../hooks/useAsync'
import { timeAgo } from '../lib/news'
import { getSeasonDrivers } from '../api/f1'
import { getCommonsFile, getCredit, getPhoto } from '../api/photos'
import { CIRCUIT_PHOTOS, circuitInText } from '../data/circuits'
import type { Driver } from '../api/types'

interface Fallback {
  src: string
  credit: string
  portrait?: boolean
}

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7) >>> 0

/**
 * Zdjęcie zastępcze dla newsa bez miniatury od wydawcy – zawsze z Wikimedia Commons, na wolnej licencji:
 * kierowca wymieniony w tytule, a gdy go nie ma – tor, o którym mowa, a na końcu jeden z torów kalendarza.
 */
async function fallbackPhoto(n: NewsItem, drivers: Driver[], width: number): Promise<Fallback | null> {
  const text = `${n.title} ${n.excerpt}`
  const title = n.title
  const d =
    drivers.find((x) => new RegExp(`\\b${x.familyName}\\b`).test(title)) ??
    drivers.find((x) => new RegExp(`\\b${x.familyName}\\b`).test(text))
  if (d) {
    const p = await getPhoto(d.driverId, `${d.givenName} ${d.familyName}`).catch(() => null)
    if (p?.src && p.file) {
      const c = await getCredit(p.file).catch(() => ({}) as Awaited<ReturnType<typeof getCredit>>)
      return { src: p.src, credit: credit(c.artist, c.license), portrait: true }
    }
  }
  const file = circuitInText(title)?.photo ?? circuitInText(text)?.photo ?? CIRCUIT_PHOTOS[hash(n.id) % CIRCUIT_PHOTOS.length]
  const f = await getCommonsFile(file, width).catch(() => null)
  return f ? { src: f.src, credit: credit(f.artist, f.license) } : null
}

const credit = (artist?: string, license?: string) =>
  `Fot. ${artist ?? 'Wikimedia Commons'}${license ? `, ${license}` : ''} · Wikimedia Commons`

/**
 * Newsy na stronie głównej: duża karta z najświeższym tematem i kilka mniejszych.
 * Zdjęcia to miniatury, które wydawcy sami dołączają do kanałów RSS – zawsze z nazwą źródła
 * i linkiem do pełnego artykułu u wydawcy. Gdy wydawca miniatury nie dał, pokazujemy zdjęcie
 * zastępcze z Wikimedia Commons (kierowca lub tor z tytułu) z podpisem autora i licencji.
 */
export function NewsTeaser() {
  const { data } = useAsync(() => getNews(), [])
  const { data: drivers } = useAsync(() => getSeasonDrivers('current').catch(() => [] as Driver[]), [])
  const now = useNow(60_000)
  const all = data?.items ?? []
  if (!all.length) return null
  // na górę news ze zdjęciem (z ostatnich 12 godzin), potem reszta po dacie
  const fresh = all.slice(0, 12)
  const lead = fresh.find((n) => n.image) ?? fresh[0]
  const rest = all.filter((n) => n !== lead).slice(0, 4)
  return (
    <section className="news-home">
      <div className="card-head">
        <h2>Z padoku</h2>
        <Link to="/newsy">Wszystkie newsy →</Link>
      </div>
      <div className="news-home-grid">
        <NewsTile n={lead} now={now} drivers={drivers} lead />
        <div className="news-home-side">
          {rest.map((n) => (
            <NewsTile key={n.id} n={n} now={now} drivers={drivers} />
          ))}
        </div>
      </div>
    </section>
  )
}

function NewsTile({ n, now, lead, drivers }: { n: NewsItem; now: number; lead?: boolean; drivers?: Driver[] | null }) {
  const [broken, setBroken] = useState(false)
  const t = shown(n)
  const own = n.image && !broken ? n.image : null
  const { data: fb } = useAsync(
    async () => (own || !drivers ? null : fallbackPhoto(n, drivers, lead ? 1280 : 640)),
    [n.id, !!own, !!drivers],
  )
  const img = own ?? fb?.src ?? null
  return (
    <a className={`news-tile${lead ? ' lead' : ''}${img ? '' : ' no-img'}`} href={n.url} target="_blank" rel="noopener noreferrer">
      <div className={`news-tile-img src-${n.source}${!own && fb?.portrait ? ' portrait' : ''}`}>
        {img && (
          <img
            src={img}
            alt=""
            loading={lead ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => own && setBroken(true)}
          />
        )}
        {own || !fb ? (
          <span className="news-tile-credit">{own ? `Fot. ${n.sourceName}` : n.sourceName}</span>
        ) : (
          <span className="news-tile-credit stock" title={fb.credit}>
            {fb.credit}
          </span>
        )}
      </div>
      <div className="news-tile-body">
        <span className="news-tile-meta">
          {n.sourceName} · {timeAgo(n.date, now)}
        </span>
        <h3 lang={t.translated ? 'pl' : 'en'}>{t.title}</h3>
        {lead && t.excerpt && <p>{t.excerpt}</p>}
      </div>
    </a>
  )
}
