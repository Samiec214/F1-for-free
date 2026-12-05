import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getDriver, getDriverCareerResults, getDriverSeasonStandings } from '../api/f1'
import { commonsPage, getCredit, getPhoto, type PhotoCredit } from '../api/photos'
import { articleUrl, getDriverBio } from '../api/wiki'
import type { Constructor, StandingsList } from '../api/types'
import { DriverAvatar, Empty, ErrorBox, Flag, Loader, PageHeader, PosBadge, Stat, TeamTag } from '../components/ui'
import { useAsync } from '../hooks/useAsync'
import { driverName, fmtDate, plural, statusPl } from '../lib/format'
import { mergeSeasons } from '../lib/seasons'
import { teamColor } from '../lib/teams'
import { countN, nationalityPl, raceNamePl } from '../lib/pl'

async function load(id: string) {
  const [driver, races] = await Promise.all([getDriver(id), getDriverCareerResults(id)])
  return { driver, races }
}

function age(dob?: string, dod?: string) {
  if (!dob) return null
  const d = new Date(dob)
  const now = dod ? new Date(dod) : new Date()
  let a = now.getFullYear() - d.getFullYear()
  if (now < new Date(now.getFullYear(), d.getMonth(), d.getDate())) a--
  return a
}

function PhotoCredit({ driverId, name }: { driverId: string; name: string }) {
  const { data } = useAsync(
    () =>
      getPhoto(driverId, name).then(async (p) => (p?.src && p.file ? { p, c: await getCredit(p.file).catch(() => ({}) as PhotoCredit) } : null)),
    [driverId, name],
  )
  if (!data) return null
  const { p, c } = data
  return (
    <p className="photo-credit">
      Fot.{' '}
      <a href={commonsPage(p)} target="_blank" rel="noreferrer">
        {c.artist || 'Wikimedia Commons'}
      </a>
      {c.license && (
        <>
          ,{' '}
          {c.licenseUrl ? (
            <a href={c.licenseUrl} target="_blank" rel="noreferrer">
              {c.license}
            </a>
          ) : (
            c.license
          )}
        </>
      )}
    </p>
  )
}

function Biography({ id, url, name }: { id: string; url?: string; name: string }) {
  // Tytuł artykułu znaleziony razem ze zdjęciem (sprawdzony opis „racing driver”) – pewniejszy niż samo wyszukiwanie.
  const { data: bio, loading } = useAsync(
    () =>
      getPhoto(id, name).then((p) => getDriverBio(url ?? (p?.title ? articleUrl('en', p.title) : undefined), name)),
    [id, url, name],
  )
  if (loading)
    return (
      <section className="card bio">
        <h2>Biografia</h2>
        <p className="muted">Wczytuję biografię z Wikipedii…</p>
      </section>
    )
  if (!bio) return null
  return (
    <section className="card bio" lang={bio.lang}>
      <div className="card-head">
        <h2>Biografia</h2>
        {bio.lang === 'en' && <span className="muted small">Brak artykułu po polsku – wersja angielska</span>}
      </div>
      {bio.paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      <p className="muted small bio-source">
        Źródło:{' '}
        <a href={bio.url} target="_blank" rel="noreferrer">
          Wikipedia – „{bio.title}”
        </a>
        , licencja{' '}
        <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.pl" target="_blank" rel="noreferrer">
          CC BY-SA 4.0
        </a>
        . Tekst skrócony do wstępu artykułu.
      </p>
    </section>
  )
}

const RETRY_DELAYS_MS = [15000, 30000, 60000]

/**
 * Oficjalne klasyfikacje sezonów, dociągane w tle. Sezony, które odpadły na
 * limicie API, ponawiamy kilka razy z przerwą (udane są już w cache), nie
 * gubiąc tego, co już mamy.
 */
function useSeasonStandings(driverId: string, seasons: string[] | undefined) {
  const key = seasons ? `${driverId}:${[...new Set(seasons)].join(',')}` : ''
  const [state, setState] = useState<{ key: string; data?: StandingsList[]; loading: boolean; attempt: number }>({
    key: '',
    loading: true,
    attempt: 0,
  })
  const current = state.key === key ? state : { key, data: undefined, loading: true, attempt: 0 }
  const { attempt } = current
  useEffect(() => {
    if (!key || !seasons) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () =>
      getDriverSeasonStandings(driverId, seasons).then((data) => {
        if (!alive) return
        const missing = new Set(seasons).size - data.length
        setState({ key, data, loading: false, attempt })
        if (missing > 0 && attempt < RETRY_DELAYS_MS.length)
          timer = setTimeout(() => alive && setState((s) => ({ ...s, loading: true, attempt: attempt + 1 })), RETRY_DELAYS_MS[attempt])
      })
    run()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])
  return current
}

export default function DriverProfile() {
  const { driverId = '' } = useParams()
  const { data, error, loading } = useAsync(() => load(driverId), [driverId])
  const official = useSeasonStandings(driverId, data?.races.map((r) => r.season))
  if (loading) return <Loader label="Zbieram całą karierę kierowcy…" />
  if (error || !data) return <ErrorBox error={error} />
  const { driver, races } = data
  if (!driver) return <Empty>Nie znaleziono kierowcy.</Empty>
  const { lists: seasons, estimated } = mergeSeasons(races, official.data)

  const results = races.flatMap((r) => (r.Results ?? []).map((res) => ({ race: r, res })))
  const starts = results.length
  const wins = results.filter((x) => x.res.position === '1').length
  const podiums = results.filter((x) => Number(x.res.position) <= 3).length
  const poles = results.filter((x) => x.res.grid === '1').length
  const fastest = results.filter((x) => x.res.FastestLap?.rank === '1').length
  const points = seasons.reduce((s, l) => s + Number(l.DriverStandings?.[0]?.points ?? 0), 0)
  const titles = seasons.filter((l) => l.DriverStandings?.[0]?.position === '1')
  const best = results.reduce((b, x) => Math.min(b, Number(x.res.position) || 99), 99)
  const latestTeam: Constructor | undefined = results.at(-1)?.res.Constructor
  const teams = [...new Map(results.map((x) => [x.res.Constructor.constructorId, x.res.Constructor])).values()]
  const first = results[0]
  const recent = results.slice(-10).reverse()

  const chart = seasons.map((l) => {
    const s = l.DriverStandings?.[0]
    return {
      season: l.season,
      points: Number(s?.points ?? 0),
      position: s?.positionText,
      color: teamColor(s?.Constructors.at(-1)?.constructorId),
    }
  })

  return (
    <>
      <div className="profile-hero" style={{ ['--team' as string]: teamColor(latestTeam?.constructorId) }}>
        <div className="profile-number">{driver.permanentNumber ?? ''}</div>
        <div className="profile-photo">
          <DriverAvatar driver={driver} team={latestTeam} size={150} number={driver.permanentNumber} />
          <PhotoCredit driverId={driver.driverId} name={`${driver.givenName} ${driver.familyName}`} />
        </div>
        <PageHeader
          kicker={
            <>
              <Flag nationality={driver.nationality} size={22} /> {nationalityPl(driver.nationality)}
              {driver.dateOfBirth &&
                (driver.dateOfDeath
                  ? ` · ur. ${fmtDate(new Date(driver.dateOfBirth), { day: 'numeric', month: 'long', year: 'numeric' })} · zm. ${fmtDate(new Date(driver.dateOfDeath), { day: 'numeric', month: 'long', year: 'numeric' })} (w wieku ${countN(age(driver.dateOfBirth, driver.dateOfDeath) ?? 0, 'rok', 'lata', 'lat')})`
                  : ` · ur. ${fmtDate(new Date(driver.dateOfBirth), { day: 'numeric', month: 'long', year: 'numeric' })} (${countN(age(driver.dateOfBirth) ?? 0, 'rok', 'lata', 'lat')})`)}
            </>
          }
          title={driverName(driver)}
        >
          <div className="team-list">
            {teams.map((t) => (
              <TeamTag key={t.constructorId} team={t} />
            ))}
          </div>
          {titles.length > 0 && (
            <div className="titles">
              🏆 {titles.length}× mistrz świata ({titles.map((t) => t.season).join(', ')})
            </div>
          )}
        </PageHeader>
      </div>

      <div className="stats-row">
        <Stat label="Starty" value={starts} />
        <Stat label="Zwycięstwa" value={wins} accent />
        <Stat label="Podia" value={podiums} />
        <Stat label="Pole position*" value={poles} />
        <Stat label="Najszybsze okrążenia" value={fastest} />
        <Stat label="Punkty" value={Math.round(points * 10) / 10} />
        <Stat label="Najlepszy wynik" value={best === 99 ? '–' : `P${best}`} />
        <Stat label={plural(seasons.length, 'Sezon', 'Sezony', 'Sezonów')} value={seasons.length} />
      </div>
      <p className="muted small">
        * Pole position liczone jako start z pierwszego pola.
        {first && ` Debiut: ${raceNamePl(first.race.raceName)} ${first.race.season}.`}
        {estimated > 0 &&
          (official.loading
            ? official.attempt > 0
              ? ` Ponawiam pobieranie oficjalnej klasyfikacji dla ${estimated} ${plural(estimated, 'sezonu', 'sezonów', 'sezonów')}…`
              : ' Wczytuję oficjalne klasyfikacje sezonów…'
            : ` Dla ${estimated} ${plural(estimated, 'sezonu', 'sezonów', 'sezonów')} serwer wyników odmówił (limit zapytań) – punkty policzone z wyników wyścigów (bez sprintów), odśwież stronę później.`)}
      </p>

      <Biography id={driver.driverId} url={driver.url} name={`${driver.givenName} ${driver.familyName}`} />

      {chart.length > 1 && (
        <section className="card">
          <div className="card-head">
            <h2>Punkty w każdym sezonie</h2>
            <span className="muted small">Kolor = zespół</span>
          </div>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={chart} margin={{ top: 10, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis dataKey="season" stroke="#7d828c" tickLine={false} fontSize={12} />
              <YAxis stroke="#7d828c" tickLine={false} axisLine={false} fontSize={12} />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                contentStyle={{ background: '#15161c', border: '1px solid #2a2c35', borderRadius: 10 }}
                formatter={(v, _n, p) => [`${v} pkt · P${p.payload.position}`, 'Sezon']}
              />
              <Bar dataKey="points" radius={[6, 6, 0, 0]} maxBarSize={56}>
                {chart.map((c) => (
                  <Cell key={c.season} fill={c.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </section>
      )}

      <div className="grid-2">
        <section className="card flush">
          <div className="card-head pad">
            <h2>Sezon po sezonie</h2>
          </div>
          <div className="table-wrap">
            <table className="results">
              <thead>
                <tr>
                  <th>Sezon</th>
                  <th>Zespół</th>
                  <th className="num">Poz.</th>
                  <th className="num">Wygr.</th>
                  <th className="num">Pkt</th>
                </tr>
              </thead>
              <tbody>
                {[...seasons].reverse().map((l) => {
                  const s = l.DriverStandings?.[0]
                  return (
                    <tr key={l.season} style={{ ['--team' as string]: teamColor(s?.Constructors.at(-1)?.constructorId) }}>
                      <td>
                        <Link to={`/${l.season}/klasyfikacja`}>{l.season}</Link>
                      </td>
                      <td>{s?.Constructors.map((c) => <TeamTag key={c.constructorId} team={c} />)}</td>
                      <td className="num">{s && <PosBadge pos={s.positionText} />}</td>
                      <td className="num">{s?.wins}</td>
                      <td className="num">
                        <b>{s?.points}</b>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card flush">
          <div className="card-head pad">
            <h2>Ostatnie wyścigi</h2>
          </div>
          <ul className="recent">
            {recent.map(({ race, res }) => (
              <li key={`${race.season}-${race.round}`}>
                <PosBadge pos={res.positionText} />
                <Link to={`/${race.season}/wyscig/${race.round}`}>
                  <Flag country={race.Circuit.Location.country} /> {raceNamePl(race.raceName)} {race.season}
                </Link>
                <span className="muted small">
                  {/^\d+$/.test(res.positionText) ? `start P${res.grid}` : statusPl(res.status)}
                </span>
                <b>{res.points} pkt</b>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {driver.url && (
        <p className="muted small">
          Więcej: <a href={driver.url} target="_blank" rel="noreferrer">Wikipedia</a>
        </p>
      )}
    </>
  )
}
