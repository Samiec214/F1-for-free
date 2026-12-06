import { searchTitle, titleFromUrl } from './wiki'

/**
 * Zdjęcia kierowców z Wikipedii / Wikimedia Commons – tylko zdjęcia na wolnych licencjach
 * (`pilicense=free`). Pobierane w przeglądarce, zbiorczo (do 50 kierowców jednym zapytaniem),
 * i zapamiętywane na 30 dni, więc kolejne wizyty nie pytają już Wikipedii.
 */
export interface Photo {
  title: string
  src?: string
  file?: string
}

export interface PhotoCredit {
  artist?: string
  license?: string
  licenseUrl?: string
}

const API = 'https://en.wikipedia.org/w/api.php'
const CACHE_PREFIX = 'f1photo:v1:'
const TTL = 30 * 24 * 3600 * 1000
const SIZE = 960
const DESC = /(racing|racecar|race car|motor|rally|Formula|sports car)[\w -]{0,20}driver|Formula One|Formula 1|Grand Prix/i

interface WikiPage {
  title: string
  missing?: boolean
  description?: string
  pageprops?: { disambiguation?: string }
  pageimage?: string
  thumbnail?: { source: string }
}

const memory = new Map<string, Promise<Photo | null>>()

function readCache(id: string): Photo | null | undefined {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + id)
    if (!raw) return undefined
    const { t, v } = JSON.parse(raw) as { t: number; v: Photo | null }
    return Date.now() - t < TTL ? v : undefined
  } catch {
    return undefined
  }
}

function writeCache(id: string, v: Photo | null) {
  try {
    localStorage.setItem(CACHE_PREFIX + id, JSON.stringify({ t: Date.now(), v }))
  } catch {
    /* brak miejsca */
  }
}

async function query(titles: string[]) {
  const qs = new URLSearchParams({
    action: 'query',
    titles: titles.join('|'),
    redirects: '1',
    prop: 'pageimages|pageprops|description',
    piprop: 'thumbnail|name',
    pithumbsize: String(SIZE),
    pilicense: 'free',
    ppprop: 'disambiguation',
    format: 'json',
    formatversion: '2',
    origin: '*',
  })
  const res = await fetch(`${API}?${qs}`)
  if (!res.ok) throw new Error(`Wikipedia ${res.status}`)
  const json = (await res.json()) as {
    query?: { pages?: WikiPage[]; normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[] }
  }
  const alias = new Map<string, string>()
  for (const m of [...(json.query?.normalized ?? []), ...(json.query?.redirects ?? [])]) alias.set(m.from, m.to)
  const pages = new Map((json.query?.pages ?? []).map((p) => [p.title, p]))
  const out = new Map<string, WikiPage>()
  for (const t of titles) {
    let final = t
    for (let i = 0; i < 3 && alias.has(final); i++) final = alias.get(final)!
    const p = pages.get(final)
    if (p) out.set(t, p)
  }
  return out
}

const toPhoto = (p: WikiPage): Photo => ({
  title: p.title,
  ...(p.thumbnail ? { src: p.thumbnail.source, file: p.pageimage } : {}),
})

const isDriverPage = (p?: WikiPage) => !!p && !p.missing && !p.pageprops?.disambiguation && DESC.test(p.description ?? '')

// Zapytania z jednej chwili (np. 20 awatarów w tabeli) łączymy w jedno.
let pending: { id: string; name: string; resolve: (p: Photo | null) => void }[] = []
let timer: ReturnType<typeof setTimeout> | undefined

async function flush() {
  const batch = pending
  pending = []
  timer = undefined
  for (let i = 0; i < batch.length; i += 50) {
    const part = batch.slice(i, i + 50)
    let found = new Map<string, WikiPage>()
    try {
      found = await query([...new Set(part.map((x) => x.name))])
    } catch {
      part.forEach((x) => x.resolve(null))
      continue
    }
    for (const x of part) {
      const page = found.get(x.name)
      if (isDriverPage(page)) {
        const photo = toPhoto(page!)
        writeCache(x.id, photo)
        x.resolve(photo)
        continue
      }
      // Strona ujednoznaczniająca albo inna osoba – szukamy artykułu o kierowcy.
      try {
        const title = await searchTitle(x.name)
        const p = title ? (await query([title])).get(title) : undefined
        const photo = p ? toPhoto(p) : null
        writeCache(x.id, photo)
        x.resolve(photo)
      } catch {
        x.resolve(null)
      }
    }
  }
}

/** Zdjęcie (i tytuł artykułu w Wikipedii) kierowcy; `null`, gdy nie ma wolnego zdjęcia. */
export function getPhoto(driverId: string, name: string): Promise<Photo | null> {
  const cached = readCache(driverId)
  if (cached !== undefined) return Promise.resolve(cached)
  let p = memory.get(driverId)
  if (!p) {
    p = new Promise<Photo | null>((resolve) => {
      pending.push({ id: driverId, name, resolve })
      timer ??= setTimeout(flush, 30)
    })
    memory.set(driverId, p)
  }
  return p
}

/** Synchronicznie z cache – bez migania inicjałów przy ponownym wejściu na stronę. */
export function photoNow(driverId: string): Photo | null | undefined {
  return readCache(driverId)
}

/**
 * Adres miniatury w rozmiarze pasującym do wyświetlanego (Wikimedia ma stałe rozmiary miniatur).
 * `px` to szerokość na ekranie w pikselach CSS – bierzemy ok. 2× dla ekranów retina.
 */
const STEPS = [120, 250, 330, 500, 960]
export function photoUrl(photo: Photo, px: number): string | undefined {
  if (!photo.src) return undefined
  const want = STEPS.find((s) => s >= px * 2) ?? 960
  const m = photo.src.match(/\/(\d+)px-[^/]+$/)
  if (!m || Number(m[1]) <= want) return photo.src
  return photo.src.replace(/\/\d+px-([^/]+)$/, `/${want}px-$1`)
}

export function commonsPage(photo: Photo) {
  return photo.file ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(photo.file)}` : undefined
}

const strip = (s?: string) => (s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

/** Autor i licencja zdjęcia (z Commons) – do podpisu w profilu. */
export async function getCredit(file: string): Promise<PhotoCredit> {
  const qs = new URLSearchParams({
    action: 'query',
    titles: `File:${file}`,
    prop: 'imageinfo',
    iiprop: 'extmetadata',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
    format: 'json',
    formatversion: '2',
    origin: '*',
  })
  const res = await fetch(`${API}?${qs}`)
  if (!res.ok) return {}
  const json = (await res.json()) as {
    query?: { pages?: { imageinfo?: { extmetadata?: Record<string, { value: string }> }[] }[] }
  }
  const meta = json.query?.pages?.[0]?.imageinfo?.[0]?.extmetadata ?? {}
  return {
    artist: strip(meta.Artist?.value).slice(0, 120) || undefined,
    license: strip(meta.LicenseShortName?.value) || undefined,
    licenseUrl: meta.LicenseUrl?.value || undefined,
  }
}

/**
 * Wolne zdjęcie (nie schemat/logo) z pierwszego pasującego artykułu Wikipedii – tło nagłówka strony głównej.
 * Kandydatów (np. Grand Prix, tor, miasto) sprawdzamy jednym zapytaniem. Tylko `pilicense=free`;
 * podpis (autor, licencja) pobiera getCredit.
 */
export async function getArticlePhoto(urls: (string | undefined)[], width = 1600): Promise<Photo | null> {
  const titles = [...new Set(urls.map((u) => titleFromUrl(u)).filter((t) => t?.lang === 'en').map((t) => t!.title))]
  if (!titles.length) return null
  const key = `${CACHE_PREFIX}hero:${titles.join('|')}`
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const { t: at, v } = JSON.parse(raw) as { t: number; v: Photo | null }
      if (Date.now() - at < TTL) return v
    }
  } catch {
    /* brak localStorage */
  }
  const qs = new URLSearchParams({
    action: 'query',
    titles: titles.join('|'),
    redirects: '1',
    prop: 'pageimages',
    piprop: 'thumbnail|name',
    pithumbsize: String(width),
    pilicense: 'free',
    format: 'json',
    formatversion: '2',
    origin: '*',
  })
  const res = await fetch(`${API}?${qs}`)
  if (!res.ok) return null
  const json = (await res.json()) as {
    query?: { pages?: WikiPage[]; normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[] }
  }
  const alias = new Map<string, string>()
  for (const m of [...(json.query?.normalized ?? []), ...(json.query?.redirects ?? [])]) alias.set(m.from, m.to)
  const pages = new Map((json.query?.pages ?? []).map((p) => [p.title, p]))
  let photo: Photo | null = null
  for (const t of titles) {
    let final = t
    for (let i = 0; i < 3 && alias.has(final); i++) final = alias.get(final)!
    const p = pages.get(final)
    // schematy torów, mapy i logotypy to zwykle SVG/PNG – szukamy zdjęcia (JPG)
    if (p?.thumbnail && p.pageimage && /\.jpe?g$/i.test(p.pageimage)) {
      photo = { title: p.title, src: p.thumbnail.source, file: p.pageimage }
      break
    }
  }
  try {
    localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: photo }))
  } catch {
    /* brak miejsca */
  }
  return photo
}

export interface CommonsFile extends PhotoCredit {
  src: string
  file: string
}

/** Konkretny plik z Wikimedia Commons: miniatura w danej szerokości oraz autor i licencja (jedno zapytanie). */
export async function getCommonsFile(file: string, width = 1600): Promise<CommonsFile | null> {
  const key = `${CACHE_PREFIX}file:${width}:${file}`
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const { t: at, v } = JSON.parse(raw) as { t: number; v: CommonsFile | null }
      if (Date.now() - at < TTL) return v
    }
  } catch {
    /* brak localStorage */
  }
  const qs = new URLSearchParams({
    action: 'query',
    titles: `File:${file}`,
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: String(width),
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
    format: 'json',
    formatversion: '2',
    origin: '*',
  })
  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${qs}`)
  if (!res.ok) return null
  const json = (await res.json()) as {
    query?: { pages?: { imageinfo?: { thumburl?: string; url?: string; extmetadata?: Record<string, { value: string }> }[] }[] }
  }
  const info = json.query?.pages?.[0]?.imageinfo?.[0]
  const src = info?.thumburl ?? info?.url
  const meta = info?.extmetadata ?? {}
  const v: CommonsFile | null = src
    ? {
        src,
        file,
        artist: strip(meta.Artist?.value).slice(0, 120) || undefined,
        license: strip(meta.LicenseShortName?.value) || undefined,
        licenseUrl: meta.LicenseUrl?.value || undefined,
      }
    : null
  try {
    localStorage.setItem(key, JSON.stringify({ t: Date.now(), v }))
  } catch {
    /* brak miejsca */
  }
  return v
}
