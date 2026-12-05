// Krótka biografia kierowcy z Wikipedii (treść na licencji CC BY-SA 4.0).
// Najpierw szukamy polskiego artykułu (przez link językowy z angielskiej
// Wikipedii, do której prowadzi pole `url` z Jolpiki), a gdy go nie ma,
// bierzemy wstęp z wersji angielskiej.

export interface WikiBio {
  lang: 'pl' | 'en'
  title: string
  paragraphs: string[]
  url: string
}

interface WikiPage {
  title: string
  missing?: boolean
  extract?: string
  langlinks?: { lang: string; title: string }[]
}

const CACHE_PREFIX = 'f1wiki:v2:'
const TTL = 7 * 24 * 3600 * 1000
const MAX_PARAGRAPHS = 4
const memory = new Map<string, Promise<WikiBio | null>>()

export function titleFromUrl(url?: string): { lang: string; title: string } | null {
  if (!url) return null
  const m = url.match(/^https?:\/\/([a-z-]+)\.wikipedia\.org\/wiki\/([^#?]+)/i)
  if (!m) return null
  let title = m[2]
  try {
    title = decodeURIComponent(title)
  } catch {
    // zostawiamy surowy tytuł
  }
  return { lang: m[1].toLowerCase(), title: title.replace(/_/g, ' ') }
}

export function articleUrl(lang: string, title: string) {
  return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`
}

export function toParagraphs(extract: string | undefined): string[] {
  if (!extract) return []
  return extract
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 40)
    .slice(0, MAX_PARAGRAPHS)
}

async function query(lang: string, title: string, withLangLinks: boolean): Promise<WikiPage | null> {
  const params = new URLSearchParams({
    action: 'query',
    titles: title,
    prop: withLangLinks ? 'extracts|langlinks' : 'extracts',
    exintro: '1',
    explaintext: '1',
    redirects: '1',
    format: 'json',
    formatversion: '2',
    origin: '*',
  })
  if (withLangLinks) params.set('lllang', 'pl')
  const res = await fetch(`https://${lang}.wikipedia.org/w/api.php?${params}`)
  if (!res.ok) throw new Error(`Wikipedia ${res.status}`)
  const json = (await res.json()) as { query?: { pages?: WikiPage[] } }
  const page = json.query?.pages?.[0]
  return page && !page.missing ? page : null
}

function readCache(key: string): WikiBio | null | undefined {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return undefined
    const { t, v } = JSON.parse(raw) as { t: number; v: WikiBio | null }
    return Date.now() - t < TTL ? v : undefined
  } catch {
    return undefined
  }
}

function writeCache(key: string, v: WikiBio | null) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), v }))
  } catch {
    // brak miejsca – trudno, pobierzemy ponownie następnym razem
  }
}

async function fetchBio(src: { lang: string; title: string }): Promise<WikiBio | null> {
  const base = await query(src.lang, src.title, src.lang !== 'pl')
  if (!base) return null
  if (src.lang === 'pl') {
    const paragraphs = toParagraphs(base.extract)
    return paragraphs.length ? { lang: 'pl', title: base.title, paragraphs, url: articleUrl('pl', base.title) } : null
  }
  const plTitle = base.langlinks?.find((l) => l.lang === 'pl')?.title
  if (plTitle) {
    try {
      const pl = await query('pl', plTitle, false)
      const paragraphs = toParagraphs(pl?.extract)
      if (pl && paragraphs.length) return { lang: 'pl', title: pl.title, paragraphs, url: articleUrl('pl', pl.title) }
    } catch {
      // polska wersja niedostępna – spadamy na angielską
    }
  }
  const paragraphs = toParagraphs(base.extract)
  return paragraphs.length ? { lang: 'en', title: base.title, paragraphs, url: articleUrl('en', base.title) } : null
}

const RACING = /racing driver|Formula One|Formula 1|motor racing|racecar|Grand Prix/i

async function wikiGet<T>(params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params })
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${qs}`)
  if (!res.ok) throw new Error(`Wikipedia ${res.status}`)
  return (await res.json()) as T
}

/**
 * Tytuł angielskiego artykułu o kierowcy, gdy nie mamy linku (dane z F1DB go nie zawierają).
 * Najpierw artykuł o dokładnie tej nazwie (jeśli to nie strona ujednoznaczniająca i mówi o wyścigach),
 * potem wyszukiwarka – ale tylko wynik, którego tytuł zawiera nazwisko.
 */
export async function searchTitle(name: string): Promise<string | null> {
  const direct = await wikiGet<{ query?: { pages?: (WikiPage & { pageprops?: Record<string, string> })[] } }>({
    action: 'query',
    titles: name,
    redirects: '1',
    prop: 'extracts|pageprops',
    exintro: '1',
    explaintext: '1',
    exsentences: '3',
  })
  const page = direct.query?.pages?.[0]
  if (page && !page.missing && !page.pageprops?.disambiguation && RACING.test(page.extract ?? '')) return page.title

  const family = name.split(' ').at(-1)!.toLowerCase()
  const found = await wikiGet<{ query?: { search?: { title: string; snippet: string }[] } }>({
    action: 'query',
    list: 'search',
    srsearch: `${name} racing driver`,
    srlimit: '5',
  })
  const hit = found.query?.search?.find((r) => r.title.toLowerCase().includes(family) && RACING.test(r.snippet.replace(/<[^>]+>/g, '')))
  return hit?.title ?? null
}

export function getDriverBio(wikiUrl?: string, name?: string): Promise<WikiBio | null> {
  const fromUrl = titleFromUrl(wikiUrl)
  if (!fromUrl && !name) return Promise.resolve(null)
  const key = fromUrl ? `${fromUrl.lang}:${fromUrl.title}` : `search:${name}`
  const cached = readCache(key)
  if (cached !== undefined) return Promise.resolve(cached)
  let p = memory.get(key)
  if (!p) {
    p = (async () => {
      const src = fromUrl ?? (await searchTitle(name!).then((t) => (t ? { lang: 'en', title: t } : null)))
      return src ? fetchBio(src) : null
    })().then((bio) => {
      writeCache(key, bio)
      return bio
    })
    p.catch(() => memory.delete(key))
    memory.set(key, p)
  }
  return p
}
