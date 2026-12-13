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
export const LEAD_MIN = 15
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

export function pushSessions(races: Race[]): PushSession[] {
  const out: PushSession[] = []
  for (const r of races) {
    const list: [PushKind, SessionTime | undefined][] = [
      ['quali', r.Qualifying],
      ['sprint', r.Sprint],
      ['race', { date: r.date, time: r.time }],
    ]
    for (const [kind, s] of list) {
      const start = at(s)
      if (start == null) continue
      out.push({ id: `${r.season}-${r.round}-${kind}`, kind, season: r.season, round: r.round, gp: raceNamePl(r.raceName), start })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Sesje, dla których właśnie teraz trzeba wysłać powiadomienie (i których jeszcze nie wysłano). */
export function dueSessions(sessions: PushSession[], now: number, sent: Set<string> = new Set()): PushSession[] {
  const lead = (LEAD_MIN + CRON_MIN / 2) * 60_000
  return sessions.filter((s) => !sent.has(s.id) && s.start > now && s.start - now <= lead)
}

/** Godzina startu w strefie użytkownika (np. „06:00”); zła strefa → UTC. */
export function timeIn(start: number, tz?: string): string {
  const fmt = (zone: string) =>
    new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(new Date(start))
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
