import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getConstructorStandings, getSeasonDrivers } from '../api/f1'
import { getNews, shown, type NewsItem } from '../api/news'
import { Empty, ErrorBox, Loader, PageHeader } from '../components/ui'
import { useAsync, useNow } from '../hooks/useAsync'
import { findMentions, timeAgo, type Mention } from '../lib/news'
import { teamColor } from '../lib/teams'
import { useCurrentSeason } from '../season'

/** Kierowcy i zespoły sezonu – do oznaczania, kogo dotyczy news. Newsy nie czekają na te dane. */
async function loadWho(season: string) {
  const [drivers, teams] = await Promise.all([
    getSeasonDrivers(season).catch(() => []),
    getConstructorStandings(season)
      .then((s) => s.map((c) => c.Constructor))
      .catch(() => []),
  ])
  return { drivers, teams }
}

type Item = NewsItem & { mentions: Mention[] }

const PAGE = 30

export default function News() {
  const season = useCurrentSeason()
  const feed = useAsync(() => getNews(), [])
  const who_ = useAsync(() => loadWho(season), [season])
  const { error, loading } = feed
  const data = useMemo(() => {
    if (!feed.data) return feed.data
    const { drivers = [], teams = [] } = who_.data ?? {}
    const items: Item[] = feed.data.items.map((n) => ({ ...n, mentions: findMentions(`${n.title} ${n.excerpt}`, drivers, teams) }))
    return { ...feed.data, items }
  }, [feed.data, who_.data])
  const [cat, setCat] = useState('all')
  const [source, setSource] = useState('all')
  const [who, setWho] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const now = useNow(60_000)

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase()
    return (data?.items ?? []).filter(
      (n) =>
        (cat === 'all' || n.tags.includes(cat)) &&
        (source === 'all' || n.source === source) &&
        (!who || n.mentions.some((m) => m.id === who)) &&
        (!query || `${n.title} ${n.excerpt} ${n.pl?.title ?? ''} ${n.pl?.excerpt ?? ''}`.toLowerCase().includes(query)),
    )
  }, [data, cat, source, who, q])

  if (loading) return <Loader label="Wczytuję newsy…" />
  if (error) return <ErrorBox error={error} />
  if (!data?.items.length) return <Empty>Newsy pojawią się po najbliższej aktualizacji strony.</Empty>

  const whoLabel = who ? data.items.flatMap((n) => n.mentions).find((m) => m.id === who)?.label : null
  const catName = (id: string) => data.categories.find((c) => c.id === id)?.name ?? id

  return (
    <>
      <PageHeader kicker="Z padoku" title="Newsy F1" banner="newsy">
        <p className="muted">
          Najświeższe wiadomości z czołowych redakcji F1: transfery i kontrakty, zmiany w zespołach, decyzje FIA. Nagłówki
          i zajawki po polsku, pełne artykuły u źródła. Aktualizacja: {timeAgo(data.updated, now)}.
        </p>
      </PageHeader>

      <div className="news-filters">
        <div className="seg" role="tablist" aria-label="Kategoria">
          <button className={cat === 'all' ? 'active' : ''} onClick={() => setCat('all')}>
            Wszystko
          </button>
          {data.categories.map((c) => (
            <button key={c.id} className={cat === c.id ? 'active' : ''} onClick={() => setCat(c.id)}>
              {c.name}
            </button>
          ))}
        </div>
        <div className="news-filters-row">
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Źródło">
            <option value="all">Wszystkie źródła</option>
            {data.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <input type="search" placeholder="Szukaj, np. Hamilton, kontrakt…" value={q} onChange={(e) => setQ(e.target.value)} />
          {whoLabel && (
            <button className="chip-btn active" onClick={() => setWho(null)}>
              {whoLabel} ✕
            </button>
          )}
        </div>
      </div>

      {!filtered.length ? (
        <Empty>Brak newsów dla wybranych filtrów.</Empty>
      ) : (
        <div className="news-list">
          {filtered.slice(0, limit).map((n, i) => (
            <NewsCard key={n.id} n={n} lead={i === 0 && cat === 'all' && !who && !q} now={now} catName={catName} onWho={setWho} />
          ))}
        </div>
      )}
      {filtered.length > limit && (
        <div className="center">
          <button className="btn" onClick={() => setLimit((l) => l + PAGE)}>
            Pokaż więcej
          </button>
        </div>
      )}
      <p className="muted small center news-credits">
        Nagłówki i krótkie zajawki z kanałów RSS: {data.sources.map((s) => s.name).join(', ')}. Prawa do treści należą do
        wydawców. Polskie wersje to automatyczne tłumaczenie z korektą (model Gemma 4 w Cloudflare Workers AI), oryginał zawsze pod linkiem. Ten sam temat z kilku serwisów pokazujemy raz, a drobne wiadomości pomijamy.
      </p>
    </>
  )
}

function NewsCard({
  n,
  lead,
  now,
  catName,
  onWho,
}: {
  n: Item
  lead: boolean
  now: number
  catName: (id: string) => string
  onWho: (id: string) => void
}) {
  const t = shown(n)
  return (
    <article className={`news-card${lead ? ' lead' : ''}`}>
      <div className="news-meta">
        <span className={`news-source src-${n.source}`}>{n.sourceName}</span>
        <time dateTime={n.date}>{timeAgo(n.date, now)}</time>
        {n.tags.map((t) => (
          <span key={t} className={`news-tag tag-${t}`}>
            {catName(t)}
          </span>
        ))}
      </div>
      <h3 lang={t.translated ? 'pl' : 'en'}>
        <a href={n.url} target="_blank" rel="noopener noreferrer">
          {t.title}
        </a>
      </h3>
      {t.translated && (
        <p className="news-original" lang="en">
          {n.title}
        </p>
      )}
      {t.excerpt && (
        <p className="news-excerpt" lang={t.translated ? 'pl' : 'en'}>
          {t.excerpt}
        </p>
      )}
      <a className="news-read" href={n.url} target="_blank" rel="noopener noreferrer">
        Czytaj całość: {n.sourceName} (EN) ↗
      </a>
      {!!n.also?.length && (
        <p className="news-also small muted">
          Piszą też:{' '}
          {n.also.map((a, i) => (
            <span key={a.url}>
              {i > 0 && ', '}
              <a href={a.url} target="_blank" rel="noopener noreferrer">
                {a.sourceName}
              </a>
            </span>
          ))}
        </p>
      )}
      {!!n.mentions.length && (
        <div className="news-mentions">
          {n.mentions.map((m) =>
            m.kind === 'driver' ? (
              <span key={m.id} className="mention">
                <Link to={`/kierowca/${m.id}`}>{m.label}</Link>
                <button title={`Pokaż newsy: ${m.label}`} onClick={() => onWho(m.id)}>
                  ⌕
                </button>
              </span>
            ) : (
              <button
                key={m.id}
                className="mention team"
                style={{ ['--team' as string]: teamColor(m.id) }}
                onClick={() => onWho(m.id)}
                title={`Pokaż newsy: ${m.label}`}
              >
                {m.label}
              </button>
            ),
          )}
        </div>
      )}
    </article>
  )
}
