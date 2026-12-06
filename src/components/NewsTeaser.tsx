import { Link } from 'react-router-dom'
import { useState } from 'react'
import { getNews, shown, type NewsItem } from '../api/news'
import { useAsync, useNow } from '../hooks/useAsync'
import { timeAgo } from '../lib/news'

/**
 * Newsy na stronie głównej: duża karta z najświeższym tematem i kilka mniejszych.
 * Zdjęcia to miniatury, które wydawcy sami dołączają do kanałów RSS – zawsze z nazwą źródła
 * i linkiem do pełnego artykułu u wydawcy.
 */
export function NewsTeaser() {
  const { data } = useAsync(() => getNews(), [])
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
        <NewsTile n={lead} now={now} lead />
        <div className="news-home-side">
          {rest.map((n) => (
            <NewsTile key={n.id} n={n} now={now} />
          ))}
        </div>
      </div>
    </section>
  )
}

function NewsTile({ n, now, lead }: { n: NewsItem; now: number; lead?: boolean }) {
  const [broken, setBroken] = useState(false)
  const t = shown(n)
  const img = n.image && !broken ? n.image : null
  return (
    <a className={`news-tile${lead ? ' lead' : ''}${img ? '' : ' no-img'}`} href={n.url} target="_blank" rel="noopener noreferrer">
      <div className={`news-tile-img src-${n.source}`}>
        {img && (
          <img src={img} alt="" loading={lead ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        )}
        <span className="news-tile-credit">{img ? `Fot. ${n.sourceName}` : n.sourceName}</span>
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
