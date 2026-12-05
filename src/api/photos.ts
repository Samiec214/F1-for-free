/**
 * Zdjęcia kierowców z Wikimedia Commons (wolne licencje), wybrane przy budowie strony
 * przez scripts/build_photos.py i zapisane w data/photos.json.
 */
export interface Photo {
  title: string
  src?: string
  w?: number
  h?: number
  file?: string
  artist?: string
  license?: string
  licenseUrl?: string
}

let all: Promise<Record<string, Photo>> | null = null
let ready: Record<string, Photo> | null = null

export function loadPhotos(): Promise<Record<string, Photo>> {
  if (!all) {
    const base = ((import.meta.env?.BASE_URL as string | undefined) ?? './').replace(/\/?$/, '/')
    all = fetch(`${base}data/photos.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : {}))
      .catch(() => ({}))
      .then((m: Record<string, Photo>) => (ready = m))
  }
  return all
}

/** Synchronicznie, jeśli mapa jest już wczytana (bez migania przy przełączaniu stron). */
export function photoNow(driverId: string): Photo | undefined {
  return ready?.[driverId]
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
