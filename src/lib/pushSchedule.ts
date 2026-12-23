import type { Race, SessionTime } from '../api/types'
import { raceNamePl } from './pl'

/**
 * Harmonogram powiadomień push (wspólny dla strony i Workera; bez DOM).
 * Powiadomienie idzie LEAD_MIN minut przed startem sesji z ogłoszoną godziną.
 */

export type PushKind = 'quali' | 'race' | 'sprint'
export const PUSH_KINDS: PushKind[] = ['quali', 'race', 'sprint']
export const DEFAULT_KINDS: PushKind[] = ['quali', 'race']
export const KIND_LABEL: Record<PushKind, string> = { quali: 'Kwalifikacje', race: 'Wyścig', sprint: 'Sprint' }
/** Domyślne wyprzedzenie (też dla subskrypcji zapisanych przed wprowadzeniem wyboru). */
export const LEAD_MIN = 15
export type Lead = 15 | 30 | 60
export const LEADS: Lead[] = [15, 30, 60]
export const isLead = (x: unknown): x is Lead => LEADS.includes(x as Lead)
/** Cron uruchamia się co CRON_MIN minut – wysyłamy, gdy do startu zostało ≤ LEAD_MIN + CRON_MIN/2. */
export const CRON_MIN = 1

export interface PushSession {
  /** stały identyfikator do zapisu „wysłane” (bez dubli) */
  id: string
  kind: PushKind
  season: string
  round: string
  gp: string
  start: number
}

function at(s?: SessionTime): number | null {
  if (!s?.date || !s.time) return null // bez godziny nie wiemy, kiedy wysłać
  const t = Date.parse(`${s.date}T${s.time.endsWith('Z') ? s.time : `${s.time}Z`}`)
  return Number.isFinite(t) ? t : null
}

/**
 * Stały identyfikator weekendu: sezon + tor (bez numeru rundy, który zmienia się, gdy inny wyścig
 * zostanie odwołany). Ten sam format tworzy scripts/schedule_outputs.py (UID w kalendarzu).
 */
export function raceIds(races: Race[]): string[] {
  const seen = new Map<string, number>()
  return races.map((r) => {
    const cid = (r.Circuit?.circuitId ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '') || `r${r.round}`
    const n = (seen.get(`${r.season}-${cid}`) ?? 0) + 1
    seen.set(`${r.season}-${cid}`, n)
    return `${r.season}-${cid}${n > 1 ? `-${n}` : ''}`
  })
}

export function pushSessions(races: Race[]): PushSession[] {
  const out: PushSession[] = []
  const ids = raceIds(races)
  for (const [i, r] of races.entries()) {
    if (r.cancelled) continue
    const list: [PushKind, SessionTime | undefined][] = [
      ['quali', r.Qualifying],
      ['sprint', r.Sprint],
      ['race', { date: r.date, time: r.time }],
    ]
    for (const [kind, s] of list) {
      const start = at(s)
      if (start == null) continue
      out.push({ id: `${ids[i]}-${kind}`, kind, season: r.season, round: r.round, gp: raceNamePl(r.raceName), start })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Sesje, dla których właśnie teraz trzeba wysłać przypomnienie z danym wyprzedzeniem (i których jeszcze nie wysłano). */
export function dueSessions(sessions: PushSession[], now: number, sent: Set<string> = new Set(), leadMin: number = LEAD_MIN): PushSession[] {
  const lead = (leadMin + CRON_MIN / 2) * 60_000
  return sessions.filter((s) => !sent.has(s.id) && s.start > now && s.start - now <= lead)
}

/** Godzina startu w strefie użytkownika (np. „06:00” albo „sob. 06:00”); zła strefa → UTC. */
export function timeIn(start: number, tz?: string, withDay = false): string {
  const fmt = (zone: string) =>
    new Intl.DateTimeFormat('pl-PL', { ...(withDay ? { weekday: 'short', day: 'numeric', month: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', timeZone: zone }).format(new Date(start))
  try {
    return fmt(tz || 'UTC')
  } catch {
    return `${fmt('UTC')} UTC`
  }
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export interface PushMessage {
  title: string
  body: string
  url: string
  tag: string
}

export function pushMessage(s: PushSession, now: number, tz?: string): PushMessage {
  const min = Math.max(1, Math.round((s.start - now) / 60_000))
  return {
    title: `${KIND_LABEL[s.kind]} – ${s.gp}`,
    body: `Start za ${min} min, o ${timeIn(s.start, tz)}. Kliknij, żeby zobaczyć program weekendu.`,
    url: `#/${s.season}/wyscig/${s.round}?tab=program`,
    tag: s.id,
  }
}

/** Zmiana godziny sesji (także gdy przypomnienie już poszło). */
export function changeMessage(s: PushSession, oldStart: number, tz?: string): PushMessage {
  return {
    title: `Zmiana godziny: ${KIND_LABEL[s.kind]} – ${s.gp}`,
    body: `Nowy start: ${timeIn(s.start, tz, true)} (było: ${timeIn(oldStart, tz, true)}).`,
    url: `#/${s.season}/wyscig/${s.round}?tab=program`,
    tag: `${s.id}-zmiana`,
  }
}

/** Odwołanie sesji – wysyłane dopiero po potwierdzeniu w dwóch kolejnych publikacjach danych. */
export function cancelMessage(s: PushSession, tz?: string): PushMessage {
  return {
    title: `Odwołano: ${KIND_LABEL[s.kind]} – ${s.gp}`,
    body: `Sesja planowana na ${timeIn(s.start, tz, true)} nie odbędzie się według aktualnego kalendarza.`,
    url: `#/${s.season}/wyscig/${s.round}?tab=program`,
    tag: `${s.id}-odwolanie`,
  }
}
