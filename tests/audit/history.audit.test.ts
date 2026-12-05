import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { api } from '../../src/api/client'
import { getDriverStandings, getSchedule } from '../../src/api/f1'
import { findCircuit } from '../../src/lib/circuits'

/**
 * Pełny audyt historyczny na prawdziwym API: każdy sezon od 1950.
 * Sprawdza kalendarz (kolejność rund, daty), zwycięzców, mistrzów i dostępność map torów.
 * Wynik zapisuje do audit-report.md.
 */
const FIRST = 1950
const LAST = new Date().getFullYear()

interface SeasonReport {
  season: number
  races: number
  finished: number
  winners: number
  champion: string
  errors: string[]
  warnings: string[]
  maps: { real: number; schematic: string[] }
}

describe('audyt historyczny 1950–dziś', () => {
  it('kalendarze, daty, zwycięzcy, mistrzowie i mapy torów', async () => {
    const reports: SeasonReport[] = []
    const now = Date.now()

    for (let season = FIRST; season <= LAST; season++) {
      const r: SeasonReport = { season, races: 0, finished: 0, winners: 0, champion: '–', errors: [], warnings: [], maps: { real: 0, schematic: [] } }
      reports.push(r)
      const races = await getSchedule(String(season))
      r.races = races.length
      if (!races.length) {
        if (season < LAST) r.errors.push('brak kalendarza')
        continue
      }

      // 1. Kolejność rund i daty
      races.forEach((race, i) => {
        if (Number(race.round) !== i + 1) r.errors.push(`runda ${race.round} na pozycji ${i + 1}`)
        if (!race.date.startsWith(String(season))) r.errors.push(`${race.raceName}: data ${race.date} spoza sezonu`)
        if (i > 0 && race.date < races[i - 1].date) r.errors.push(`${race.raceName}: data wcześniejsza niż poprzedniej rundy`)
        const { lat, long } = race.Circuit.Location
        if (!Number(lat) && !Number(long)) r.errors.push(`${race.raceName}: brak współrzędnych toru`)
      })

      // 2. Zwycięzcy wszystkich rozegranych wyścigów
      const done = races.filter((x) => new Date(`${x.date}T23:59:59Z`).getTime() + 86400e3 < now)
      r.finished = done.length
      const winData = await api(`/${season}/results/1`, { limit: 100 })
      const winRaces = winData.RaceTable?.Races ?? []
      r.winners = winRaces.length
      for (const race of done) {
        const w = winRaces.filter((x) => x.round === race.round)
        if (!w.length) r.errors.push(`${race.raceName}: brak zwycięzcy`)
        else if (w[0].date !== race.date) r.errors.push(`${race.raceName}: data w wynikach ${w[0].date} ≠ kalendarz ${race.date}`)
        if (w.length && (w[0].Results?.length ?? 0) > 1) r.warnings.push(`${race.raceName}: wspólne zwycięstwo (${w[0].Results!.length} kierowców)`)
      }

      // 3. Mistrz i liczba jego zwycięstw
      if (done.length === races.length) {
        const st = await getDriverStandings(String(season))
        const champ = st?.DriverStandings?.[0]
        if (!champ) r.errors.push('brak klasyfikacji końcowej')
        else {
          r.champion = `${champ.Driver.givenName} ${champ.Driver.familyName} (${champ.points} pkt)`
          const wins = winRaces.filter((x) => x.Results?.some((res) => res.Driver.driverId === champ.Driver.driverId)).length
          if (wins !== Number(champ.wins)) r.warnings.push(`mistrz: ${champ.wins} zwycięstw w klasyfikacji, ${wins} w wynikach`)
        }
      }

      // 4. Mapy torów (symulacja działa od 1996)
      if (season >= 1996) {
        for (const race of races) {
          const g = findCircuit(race.Circuit.Location.lat, race.Circuit.Location.long, season, race.raceName)
          if (g) r.maps.real++
          else r.maps.schematic.push(race.Circuit.circuitName)
        }
      }
    }

    // Raport
    const lines = [
      '# Audyt danych F1 (prawdziwe API Jolpica)',
      '',
      `Sezony ${FIRST}–${LAST}. Wygenerowano: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
      '',
      `- Sezonów: ${reports.length}, wyścigów w kalendarzach: ${reports.reduce((s, x) => s + x.races, 0)}`,
      `- Błędów: ${reports.reduce((s, x) => s + x.errors.length, 0)}, ostrzeżeń: ${reports.reduce((s, x) => s + x.warnings.length, 0)}`,
      `- Mapy w symulacji (1996+): prawdziwa mapa w ${reports.reduce((s, x) => s + x.maps.real, 0)} wyścigach, schemat w ${reports.reduce((s, x) => s + x.maps.schematic.length, 0)}`,
      '',
      '| Sezon | Rundy | Rozegrane | Ze zwycięzcą | Mistrz | Mapy (prawdziwe / schemat) | Uwagi |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...reports.map((x) =>
        `| ${x.season} | ${x.races} | ${x.finished} | ${x.winners} | ${x.champion} | ${x.season >= 1996 ? `${x.maps.real} / ${x.maps.schematic.length}` : '–'} | ${[...x.errors.map((e) => '❌ ' + e), ...x.warnings.map((w) => '⚠️ ' + w)].join('<br>')} |`,
      ),
      '',
      '## Tory bez dokładnej mapy (schemat w symulacji)',
      '',
      ...[...new Set(reports.flatMap((x) => x.maps.schematic.map((c) => `${c}`)))].sort().map((c) => {
        const years = reports.filter((x) => x.maps.schematic.includes(c)).map((x) => x.season)
        return `- ${c}: ${years.join(', ')}`
      }),
    ]
    writeFileSync('audit-report.md', lines.join('\n'))
    console.log(lines.slice(0, 8).join('\n'))

    const errors = reports.flatMap((x) => x.errors.map((e) => `${x.season}: ${e}`))
    expect(errors).toEqual([])
  }, 900_000)
})
