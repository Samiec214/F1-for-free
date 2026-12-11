/** Grafiki i wideo w tle (wygenerowane w Higgsfield, bez logo i prawdziwych zespołów) – pliki w public/media. */
const base = (import.meta.env?.BASE_URL as string | undefined) ?? './'
export const media = (file: string) => `${base}media/${file}`

export type BannerName = 'kalendarz' | 'klasyfikacje' | 'kierowcy' | 'newsy' | 'symulacja'
