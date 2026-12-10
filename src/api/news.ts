/** Newsy F1 z kanałów RSS wydawców – plik budowany przy każdej publikacji strony (scripts/build_news.py). */
export interface NewsItem {
  id: string
  title: string
  url: string
  source: string
  sourceName: string
  date: string
  excerpt: string
  tags: string[]
  /** Polskie tłumaczenie tytułu i zajawki (scripts/translate_news.py); brak = jeszcze tylko oryginał. */
  pl?: { title: string; excerpt: string; imp?: number | null }
  /** miniatura dołączona przez wydawcę do wpisu RSS (pokazujemy z podpisem źródła i linkiem do artykułu) */
  image?: string | null
  /** ten sam temat w innych serwisach (łączymy je w jeden news) */
  also?: { source: string; sourceName: string; url: string }[]
}
export interface NewsFeed {
  updated: string
  sources: { id: string; name: string }[]
  categories: { id: string; name: string }[]
  items: NewsItem[]
}

let cache: { at: number; p: Promise<NewsFeed | null> } | null = null

export function getNews(): Promise<NewsFeed | null> {
  // plik zmienia się z każdą publikacją – trzymamy go w pamięci tylko 10 minut
  if (cache && Date.now() - cache.at < 10 * 60 * 1000) return cache.p
  const base = (import.meta.env?.BASE_URL as string | undefined) ?? './'
  const p = fetch(`${base.endsWith('/') ? base : `${base}/`}data/news.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<NewsFeed>) : null))
    .then((f) => (f ? { ...f, items: f.items.filter(important) } : null))
    .catch(() => null)
  cache = { at: Date.now(), p }
  return p
}

/** Pokazujemy tylko ważne newsy: AI ocenia je od 1 do 5, poniżej 4 to „lelum polelum”. Bez oceny – pokazujemy. */
export const MIN_IMPORTANCE = 4
export function important(n: NewsItem): boolean {
  const imp = n.pl?.imp
  return imp == null || imp >= MIN_IMPORTANCE
}

/** Tytuł i zajawka do pokazania: po polsku, gdy jest tłumaczenie, inaczej oryginał. */
export function shown(n: NewsItem): { title: string; excerpt: string; translated: boolean } {
  if (n.pl?.title) return { title: n.pl.title, excerpt: n.pl.excerpt || n.excerpt, translated: true }
  return { title: n.title, excerpt: n.excerpt, translated: false }
}
