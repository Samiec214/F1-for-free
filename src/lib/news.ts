import type { Constructor, Driver } from '../api/types'

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

export interface Mention {
  kind: 'driver' | 'team'
  id: string
  label: string
}

/** Nazwy zespołów, pod jakimi występują w tekstach (np. „RB” to „Racing Bulls”). */
const TEAM_ALIASES: Record<string, string[]> = {
  red_bull: ['red bull racing', 'red bull'],
  rb: ['racing bulls', 'visa cash app rb', 'vcarb'],
  aston_martin: ['aston martin'],
  haas: ['haas'],
  sauber: ['sauber', 'kick sauber'],
  audi: ['audi'],
  cadillac: ['cadillac'],
  mclaren: ['mclaren'],
  ferrari: ['ferrari'],
  mercedes: ['mercedes'],
  williams: ['williams'],
  alpine: ['alpine'],
}

/**
 * Kogo dotyczy news: kierowcy (po nazwisku, jednoznacznie) i zespoły sezonu.
 * Nazwiska wspólne dla dwóch kierowców pomijamy, żeby nie podpiąć złej osoby.
 */
export function findMentions(text: string, drivers: Driver[], teams: Constructor[]): Mention[] {
  const t = ` ${norm(text).replace(/[^a-z0-9]+/g, ' ')} `
  const out: Mention[] = []
  const counts = new Map<string, number>()
  for (const d of drivers) counts.set(norm(d.familyName), (counts.get(norm(d.familyName)) ?? 0) + 1)
  for (const d of drivers) {
    const last = norm(d.familyName).replace(/[^a-z0-9]+/g, ' ')
    if (counts.get(norm(d.familyName))! > 1 || last.length < 3) continue
    if (t.includes(` ${last} `)) out.push({ kind: 'driver', id: d.driverId, label: d.familyName })
  }
  // „Red Bull” nie może trafić przy „Racing Bulls”, a zespół nie może się powtórzyć
  const taken: string[] = []
  const sorted = [...teams].sort((a, b) => longest(b) - longest(a))
  for (const c of sorted) {
    const names = TEAM_ALIASES[c.constructorId] ?? [norm(c.name)]
    const hit = names.find((n) => t.includes(` ${n} `) && !taken.some((x) => x.includes(n)))
    if (hit) {
      taken.push(hit)
      out.push({ kind: 'team', id: c.constructorId, label: c.name })
    }
  }
  return out

  function longest(c: Constructor) {
    return Math.max(...(TEAM_ALIASES[c.constructorId] ?? [c.name]).map((n) => n.length))
  }
}

/** „5 min temu”, „3 godz. temu”, „wczoraj, 18:40”, „4 gru, 12:05”. */
export function timeAgo(iso: string, now = Date.now()) {
  const d = new Date(iso)
  const diff = Math.max(0, now - d.getTime())
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'przed chwilą'
  if (min < 60) return `${min} min temu`
  const h = Math.floor(min / 60)
  if (h < 24 && new Date(now).getDate() === d.getDate()) return `${h} godz. temu`
  const time = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })
  const yesterday = new Date(now - 86400000)
  if (yesterday.toDateString() === d.toDateString()) return `wczoraj, ${time}`
  return `${d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' })}, ${time}`
}
