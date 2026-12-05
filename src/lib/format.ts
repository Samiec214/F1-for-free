import type { Race, SessionTime } from '../api/types'

export const LOCALE = 'pl-PL'

export function sessionDate(s?: SessionTime): Date | null {
  if (!s?.date) return null
  return new Date(`${s.date}T${s.time ?? '12:00:00Z'}`)
}

export function raceDate(r: Race): Date {
  return sessionDate({ date: r.date, time: r.time }) as Date
}

export function fmtDate(d: Date | null, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) {
  return d ? d.toLocaleDateString(LOCALE, opts) : '–'
}

export function fmtDateTime(d: Date | null) {
  if (!d) return '–'
  return d.toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function fmtTime(d: Date | null) {
  return d ? d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : '–'
}

/** Data sesji; bez godziny, gdy ta nie jest jeszcze ogłoszona. */
export function fmtSession(s: { date: Date | null; hasTime: boolean }) {
  if (!s.hasTime) return `${fmtDate(s.date, { weekday: 'short', day: 'numeric', month: 'short' })} · godz. TBA`
  return fmtDateTime(s.date)
}

export interface SessionInfo {
  key: string
  label: string
  date: Date | null
  hasTime: boolean
}

export function raceSessions(r: Race): SessionInfo[] {
  const list: [string, string, SessionTime | undefined][] = [
    ['fp1', 'Trening 1', r.FirstPractice],
    ['fp2', 'Trening 2', r.SecondPractice],
    ['fp3', 'Trening 3', r.ThirdPractice],
    ['sq', 'Kwalifikacje do sprintu', r.SprintQualifying ?? r.SprintShootout],
    ['sprint', 'Sprint', r.Sprint],
    ['quali', 'Kwalifikacje', r.Qualifying],
    ['race', 'Wyścig', { date: r.date, time: r.time }],
  ]
  return list
    .filter(([, , s]) => s?.date)
    .map(([key, label, s]) => ({ key, label, date: sessionDate(s), hasTime: !!s?.time }))
    .sort((a, b) => (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0))
}

export function weekendRange(r: Race): string {
  const sessions = raceSessions(r)
  const first = sessions[0]?.date ?? raceDate(r)
  const last = raceDate(r)
  if (first.getMonth() === last.getMonth()) {
    return `${first.getDate()}–${fmtDate(last, { day: 'numeric', month: 'short' })}`
  }
  return `${fmtDate(first)} – ${fmtDate(last)}`
}

export function driverName(d: { givenName: string; familyName: string }) {
  return `${d.givenName} ${d.familyName}`
}

/** "1:23.456" -> sekundy */
export function parseLapTime(t?: string): number | null {
  if (!t) return null
  const parts = t.split(':').map(Number)
  if (parts.some(Number.isNaN)) return null
  return parts.reduce((acc, p) => acc * 60 + p, 0)
}

export function fmtGap(seconds: number): string {
  if (seconds < 60) return `+${seconds.toFixed(3)}`
  const m = Math.floor(seconds / 60)
  const s = (seconds - m * 60).toFixed(3).padStart(6, '0')
  return `+${m}:${s}`
}

export function fmtLap(seconds: number | null): string {
  if (seconds == null) return '–'
  const m = Math.floor(seconds / 60)
  const s = (seconds - m * 60).toFixed(3).padStart(6, '0')
  return `${m}:${s}`
}

export function plural(n: number, one: string, few: string, many: string) {
  if (n === 1) return one
  const d = n % 10
  const t = n % 100
  if (d >= 2 && d <= 4 && (t < 12 || t > 14)) return few
  return many
}

export function statusPl(status: string): string {
  const map: Record<string, string> = {
    Finished: 'Ukończył',
    Lapped: 'Zdublowany',
    Retired: 'Wycofany',
    Accident: 'Wypadek',
    Collision: 'Kolizja',
    Disqualified: 'Dyskwalifikacja',
    'Did not start': 'Nie wystartował',
    Engine: 'Silnik',
    Gearbox: 'Skrzynia biegów',
    Hydraulics: 'Hydraulika',
    Brakes: 'Hamulce',
    'Power Unit': 'Jednostka napędowa',
    Withdrew: 'Wycofany',
  }
  if (map[status]) return map[status]
  const lapped = status.match(/^\+(\d+) Laps?$/)
  if (lapped) return `+${lapped[1]} okr.`
  return status
}
