import { Link } from 'react-router-dom'
import { getNews, shown } from '../api/news'
import { useAsync, useNow } from '../hooks/useAsync'
import { timeAgo } from '../lib/news'

/** Skrót newsów na stronę główną. */
export function NewsTeaser() {
  const { data } = useAsync(() => getNews(), [])
  const now = useNow(60_000)
  const items = (data?.items ?? []).slice(0, 5)
  if (!items.length) return null
  return (
    <section className="card">
      <div className="card-head">
        <h2>Najnowsze newsy</h2>
        <Link to="/newsy">Wszystkie newsy →</Link>
      </div>
      <ul className="news-teaser">
        {items.map((n) => (
          <li key={n.id}>
            <a href={n.url} target="_blank" rel="noopener noreferrer">
              {shown(n).title}
            </a>
            <span className="muted small">
              {n.sourceName} · {timeAgo(n.date, now)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
